#!/usr/bin/env node
/**
 * board — the board lives in git, so it can be checked like anything else.
 *
 * A board kept in a tracker is somebody else's database and this gate has
 * nothing to say about it. A board kept as files has one failure mode worth a
 * gate: it drifts, silently, and then the printed board lies. The commonest
 * drift is a card moved with `mv` and not edited, which is why the folder and
 * the front matter are checked against each other.
 *
 * The WIP limit is the second reason. For a single agent working a queue, a
 * limit of one is the difference between a finished ticket and three
 * half-finished ones, and nothing but a gate enforces it.
 *
 * Three of the four measured repositories keep their board in a tracker, so
 * `board.dir: null` is the ordinary case and this gate then says it CANNOT RUN
 * — which is not the same as passing. The umbrella decides which gates a
 * repository runs; a gate asked to run without a board does not shrug.
 *
 * Usage:
 *   specgate board [--check] [--json] [--config <file>] [--root <dir>]
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXIT, say, loadConfig, ConfigError, parseArgv, ArgvError, splitFrontMatter, parseYamlSubset,
  VERSION, withVersion, ruled, verdict, hardenFrom, markOf,
} from './_core.mjs';

const NAME = 'board';

export async function board({ cwd = process.cwd(), configPath = null, root = null } = {}) {
  let config;
  try {
    config = await loadConfig({ startDir: cwd, path: configPath });
  } catch (err) {
    if (err instanceof ConfigError) return cannotRun(err.message);
    throw err;
  }
  if (root !== null) config = { ...config, root: resolve(cwd, root) };
  const b = config.board;
  if (b.dir === null) {
    return cannotRun(
      'no board.dir in the config — this repository keeps its board somewhere ' +
      'else, and that is not something this gate can check',
    );
  }
  const dir = resolve(config.root, b.dir);
  if (!existsSync(dir)) return cannotRun(`board.dir ${b.dir} does not exist (resolved to ${dir})`);

  const cards = readCards(dir, config.root, b);
  if (cards.length === 0) return cannotRun(`no cards under ${b.dir} — nothing to check`);

  const findings = [];
  const add = (code, card, message) =>
    findings.push({ code, level: 'fail', path: card?.path ?? b.dir, line: 1, message });

  const byId = new Map();
  for (const card of cards) {
    if (card.frontMatter === null) { add('BD01', card, 'no front matter'); continue; }
    const id = String(card.frontMatter[b.idKey] ?? '').trim();
    if (id === '') { add('BD02', card, `front matter has no \`${b.idKey}\``); continue; }
    card.id = id;
    if (byId.has(id)) add('BD03', card, `duplicate card id ${id} (also ${byId.get(id).path})`);
    else byId.set(id, card);
    if (!basename(card.path).startsWith(id)) {
      add('BD04', card, `the file name does not start with ${id}`);
    }
    const declared = String(card.frontMatter[b.columnKey] ?? '').trim();
    if (b.columnFrom === 'folder') {
      if (declared !== card.folder) {
        add('BD05', card,
          `front matter says \`${b.columnKey}: ${declared || '(unset)'}\` and the card sits in ` +
          `${card.folder}/ — a card is moved with \`git mv\` AND an edit`);
      }
    }
    card.column = b.columnFrom === 'folder' ? card.folder : declared;
    if (!b.columns.includes(card.column)) {
      add('BD06', card,
        `\`${b.columnKey}: ${card.column || '(unset)'}\` is not one of ${b.columns.join(', ')}`);
    }
  }

  const at = (column) => b.columns.indexOf(column);
  for (const card of cards) {
    if (!card.id) continue;
    const depends = card.frontMatter[b.dependsKey];
    for (const dep of listOf(depends)) {
      const target = byId.get(dep);
      if (!target) { add('BD07', card, `${card.id} depends on ${dep}, which is not a card`); continue; }
      if (at(card.column) > 0 && at(target.column) === 0) {
        add('BD08', card,
          `${card.id} is in ${card.column} but depends on ${dep}, still in ${target.column}`);
      }
    }
    if (b.specFromColumn !== null && at(card.column) >= at(b.specFromColumn)) {
      const spec = String(card.frontMatter[b.specKey] ?? '').trim();
      const waiver = String(card.frontMatter[b.specWaiverKey] ?? '').trim();
      if (spec === '' || spec === 'none') {
        // An escape hatch with a reason, like every other declaration here. A
        // card that waives its spec says why, in the card, where a reviewer
        // reads it — and a waiver too short to be a sentence is not a reason.
        if (waiver.length < 20) {
          add('BD10', card,
            `${card.id} is in ${card.column} with no \`${b.specKey}\` and no ` +
            `\`${b.specWaiverKey}\` explaining why (at least a sentence)`);
        }
      } else if (!existsSync(resolve(config.root, spec))) {
        add('BD10', card, `${card.id} is in ${card.column} but its \`${b.specKey}\` ${spec} does not exist`);
      }
    }
  }

  if (b.wipColumn !== null) {
    const wip = cards.filter((c) => c.column === b.wipColumn);
    if (wip.length > b.wipLimit) {
      findings.push({
        code: 'BD09', level: 'fail', path: b.dir, line: 1,
        message: `the WIP limit for ${b.wipColumn} is ${b.wipLimit}, found ${wip.length}: ` +
          `${wip.map((c) => c.id ?? basename(c.path)).join(', ')}`,
      });
    }
  }

  let trailers = 0;
  if (b.ticketTrailer !== null) {
    const seen = trailerIds(config.root, b.ticketTrailer);
    if (seen.error) {
      return cannotRun(`${seen.error} — board.ticketTrailer needs git`);
    }
    trailers = seen.ids.length;
    for (const { id, sha } of seen.ids) {
      if (!byId.has(id)) {
        findings.push({
          code: 'BD11', level: 'fail', path: b.dir, line: 1,
          message: `commit ${sha.slice(0, 8)} carries \`Ticket: ${id}\` and no such card exists`,
        });
      }
    }
  }

  const graded = ruled(findings, hardenFrom(config));
  return {
    status: verdict(graded),
    findings: graded,
    cards: cards.length,
    byColumn: Object.fromEntries(b.columns.map((c) => [c, cards.filter((x) => x.column === c).length])),
    trailers,
  };
}

function readCards(dir, root, b) {
  const out = [];
  const walk = (at, folder) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const path = join(at, entry.name);
      if (entry.isDirectory()) { walk(path, folder ?? entry.name); continue; }
      if (!entry.name.endsWith('.md')) continue;
      if (entry.name === 'README.md' || entry.name === 'index.md') continue;
      const fm = splitFrontMatter(readFileSync(path, 'utf8'));
      out.push({
        path: relative(root, path),
        folder: folder ?? '',
        frontMatter: fm.frontMatter === null ? null : parseYamlSubset(fm.frontMatter),
      });
    }
  };
  walk(dir, null);
  return out;
}

/** `depends_on: [A, B]`, `depends_on:` + list items, `depends_on: A`, or `—`. */
function listOf(value) {
  if (value === undefined || value === null) return [];
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  const text = String(value).trim();
  if (text === '' || text === '—' || text === '-' || text === 'none') return [];
  return text.replace(/^\[|\]$/g, '').split(',').map((v) => v.trim()).filter(Boolean);
}

function trailerIds(root, pattern) {
  const git = (...args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  if (git('rev-parse', '--git-dir').status !== 0) return { error: `${root} is not a git repository` };
  let base = null;
  for (const ref of [process.env.SPECGATE_BASE_REF, 'origin/main', 'main', 'master'].filter(Boolean)) {
    const r = git('merge-base', ref, 'HEAD');
    if (r.status === 0 && r.stdout.trim()) { base = r.stdout.trim(); break; }
  }
  if (base === null) return { ids: [] };
  const log = git('log', `${base}..HEAD`, '--pretty=%H%x00%B%x01');
  if (log.status !== 0) return { error: 'git log failed' };
  const re = new RegExp(`^Ticket:\\s*(${pattern})\\s*$`, 'gm');
  const ids = [];
  for (const entry of log.stdout.split('\u0001')) {
    const [sha, message] = entry.split('\u0000');
    if (!sha || !message) continue;
    for (const m of message.matchAll(re)) ids.push({ id: m[1], sha: sha.trim() });
  }
  return { ids };
}

function cannotRun(message) {
  return {
    status: EXIT.CANNOT_RUN,
    findings: [{ code: 'BD00', level: 'cannot-run', path: null, line: null, message }],
    cards: 0, byColumn: {}, trailers: 0,
  };
}

export function render(result, { json = false } = {}) {
  if (json) return JSON.stringify({ ...result, version: VERSION }, null, 2);
  const lines = [];
  for (const f of result.findings) {
    if (f.level === 'cannot-run') continue;
    lines.push(`[${NAME}] ✗ ${f.path}  ${f.code}  ${f.message}`);
  }
  if (result.status === EXIT.CANNOT_RUN) {
    lines.push(`[${NAME}] ✗ ${result.findings[0].code}  CANNOT RUN — ${result.findings[0].message}`);
  } else {
    const spread = Object.entries(result.byColumn)
      .filter(([, n]) => n > 0).map(([c, n]) => `${c} ${n}`).join(' · ');
    const tail = `${result.cards} card(s)${spread ? ` — ${spread}` : ''}` +
      `${result.trailers ? `, ${result.trailers} ticket trailer(s) on this branch` : ''}`;
    lines.push(result.findings.length === 0
      ? `[${NAME}] ✓ ${tail}`
      : `[${NAME}] ✗ ${result.findings.length} finding(s) in ${tail}`);
  }
  return withVersion(lines);
}

function isMain() {
  if (process.argv[1] === undefined) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

export const ARGV = { flags: ['json', 'check'], options: ['config', 'root'] };

export function optionsFrom(parsed) {
  return {
    configPath: parsed.options.config ?? null,
    root: parsed.options.root ?? null,
  };
}

if (isMain()) {
  let argv;
  try {
    argv = parseArgv(process.argv.slice(2), ARGV);
  } catch (err) {
    if (!(err instanceof ArgvError)) throw err;
    process.stderr.write(`[${NAME}] ✗ BD00  CANNOT RUN — ${err.message}\n`);
    process.exit(EXIT.CANNOT_RUN);
  }
  const result = await board(optionsFrom(argv));
  say(`${render(result, { json: argv.flags.json === true })}\n`, result.status);
}
