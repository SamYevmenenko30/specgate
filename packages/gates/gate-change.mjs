#!/usr/bin/env node
/**
 * gate-change — a branch that can edit its own gates is not being judged.
 *
 * On a pull request, CI runs the workflows and the gate code FROM THE BRANCH.
 * So a branch that weakens a gate is checked by the weakened gate, and every
 * check is green by construction. No amount of probe coverage fixes that: the
 * probes run from the branch too. The only thing a machine can do here is
 * refuse to let it happen QUIETLY — the edit must be declared, by name, where
 * a human looking at the change will see it.
 *
 * Two ways to declare it, and the difference matters:
 *
 *   the `gate-change` LABEL     — what a reviewer sees on the pull request.
 *   a `Gate-change:` TRAILER    — the same decision with a reason, in the
 *                                 history for good. A label can be peeled off
 *                                 after the merge and the record is gone.
 *
 * Either satisfies the gate. The trailer must carry a reason, because it has
 * room for one (the same "at least a sentence" the board asks of a spec
 * waiver); a label has no room, which is why it is enough on its own.
 *
 * Three refusals rather than one, and the third is the one the source
 * implementation lacks:
 *
 *   GC01  gate files touched, nothing declared.
 *   GC02  something declared, no gate file touched — a stray exemption. An
 *         exemption that was not needed teaches people to attach it by
 *         default, and then it declares nothing.
 *   GC03  a trailer whose reason is not a reason.
 *
 * THIS GATE JUDGES THE BRANCH'S HISTORY, not the working tree: it reads the
 * commits between the merge base and HEAD. That is why it is not part of
 * `verify` — an uncommitted gate edit cannot carry a trailer yet, so a
 * tree-level version would be red for the whole time you were working and
 * green the moment you stopped looking. Working-tree modifications are
 * reported as a NOTE, never as a verdict. See docs/ci.md.
 *
 * Usage:
 *   specgate gate-change [--base <ref>] [--labels a,b] [--json]
 *                        [--config <file>] [--root <dir>]
 */

import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXIT, say, loadConfig, ConfigError, parseArgv, ArgvError, VERSION, withVersion,
  ruled, verdict, hardenFrom, markOf,
} from './_core.mjs';

const NAME = 'gate-change';

/** A trailer reason shorter than this is not a reason — the board asks the
 *  same of a spec waiver, and two thresholds for one idea would drift. */
const MIN_REASON = 20;

export async function gateChange({
  cwd = process.cwd(), configPath = null, root = null, base = null, labels = null,
} = {}) {
  let config;
  try {
    config = await loadConfig({ startDir: cwd, path: configPath });
  } catch (err) {
    if (err instanceof ConfigError) return cannotRun(err.message);
    throw err;
  }
  if (root !== null) config = { ...config, root: resolve(cwd, root) };
  const gc = config.gateChange;

  if (gc.paths.length === 0) {
    return cannotRun(
      'gateChange.paths is empty — nothing in this repository is declared to BE a gate, ' +
      'so this check would pass every branch. Name the gate files, or do not run it.',
    );
  }

  const git = (...args) => spawnSync('git', ['-C', config.root, ...args], { encoding: 'utf8' });
  if (git('rev-parse', '--git-dir').status !== 0) {
    return cannotRun(`${config.root} is not a git repository — this gate reads the branch's commits`);
  }

  const resolved = mergeBase(git, base);
  if (resolved.error) return cannotRun(resolved.error);

  // One `git diff` per glob, so the tally below can say which glob matched
  // what. That is the whole defence against an over-matching pathspec: a glob
  // quietly dragging in a directory of fixtures is invisible in a union and
  // obvious in a per-glob count.
  const excludes = gc.except.map((p) => `:(glob,exclude)${p}`);
  const perPath = [];
  const touched = new Set();
  for (const glob of gc.paths) {
    const res = git(
      'diff', '--name-only', '--no-renames', `${resolved.base}..HEAD`,
      '--', `:(glob)${glob}`, ...excludes,
    );
    if (res.status !== 0) {
      return cannotRun(`git diff failed for glob '${glob}': ${(res.stderr ?? '').trim()}`);
    }
    const files = lines(res.stdout);
    for (const f of files) touched.add(f);
    perPath.push({ glob, count: files.length, files });
  }

  const found = declaration(git, resolved.base, gc, labels);
  const findings = [];

  if (touched.size > 0 && found.by === null) {
    findings.push({
      code: 'GC01', level: 'fail', path: null, line: null,
      message:
        `this branch changes ${touched.size} file(s) that ARE the gates, with nothing declaring it:\n` +
        [...touched].sort().map((f) => `         - ${f}`).join('\n') + '\n' +
        `         Declare it — apply the \`${gc.label}\` label to the pull request, or add a ` +
        `\`${gc.trailer}: <why>\` trailer to a commit — and make sure the probes still cover ` +
        'what the gate now does.',
    });
  }
  if (touched.size === 0 && found.by !== null) {
    findings.push({
      code: 'GC02', level: 'fail', path: null, line: null,
      message:
        `${found.by === 'label' ? `the \`${gc.label}\` label is applied` : `a \`${gc.trailer}:\` trailer is present`}` +
        ' and this branch changes no gate file. Remove it: an exemption that was not needed is ' +
        'how an exemption stops meaning anything.',
    });
  }
  if (found.by === 'trailer' && found.reason.length < MIN_REASON) {
    findings.push({
      code: 'GC03', level: 'fail', path: null, line: null,
      message: `\`${gc.trailer}: ${found.reason}\` says nothing about why (at least a sentence)`,
    });
  }

  const graded = ruled(findings, hardenFrom(config));
  return {
    status: verdict(graded),
    findings: graded,
    base: resolved.base,
    baseRef: resolved.ref,
    perPath,
    touched: [...touched].sort(),
    declaredBy: found.by,
    reason: found.reason ?? null,
    dirty: dirtyGateFiles(git, gc, excludes),
  };
}

/** The merge base, from the first ref that resolves. Not `origin/main..HEAD`:
 *  on a branch behind its base that reads every commit main gained since, which
 *  is a different and much larger question.
 *
 *  A base NAMED and not resolvable is cannot-run, with no fallback. CI passes
 *  `--base origin/<base_ref>`; quietly answering about local `main` instead
 *  would be answering a different question in the one place nobody is reading
 *  the log. */
function mergeBase(git, explicit) {
  const named = explicit ?? process.env.SPECGATE_BASE_REF ?? null;
  const refs = named ? [named] : ['origin/main', 'origin/master', 'main', 'master'];
  for (const ref of refs) {
    const r = git('merge-base', ref, 'HEAD');
    if (r.status === 0 && r.stdout.trim()) return { base: r.stdout.trim(), ref };
  }
  return {
    error: named
      ? `'${named}' does not resolve to a commit this branch shares history with. It was named ` +
        'explicitly, so there is no fallback: a base quietly swapped for another one answers a ' +
        'different question.'
      : `no base to compare against (tried ${refs.join(', ')}) — pass --base <ref>, or set ` +
        'SPECGATE_BASE_REF. Without a base this gate cannot tell what the branch touched, and ' +
        'guessing would mean passing it.',
  };
}

/** The label from the environment (or `--labels`), else a commit trailer. */
function declaration(git, base, gc, labels) {
  const raw = labels ?? process.env[gc.labelsEnv] ?? '';
  const present = raw.split(',').map((l) => l.trim()).filter(Boolean);
  if (present.includes(gc.label)) return { by: 'label', reason: null };
  if (gc.trailer === null) return { by: null, reason: null };
  const log = git('log', `${base}..HEAD`, '--pretty=%B%x01');
  if (log.status !== 0) return { by: null, reason: null };
  const re = new RegExp(`^${gc.trailer}:[ \\t]*(.*)$`, 'im');
  for (const message of log.stdout.split('\u0001')) {
    const m = re.exec(message);
    if (m) return { by: 'trailer', reason: m[1].trim() };
  }
  return { by: null, reason: null };
}

/** Gate files modified in the working tree. A note, not a verdict: this gate's
 *  subject is what the branch has COMMITTED. */
function dirtyGateFiles(git, gc, excludes) {
  const out = new Set();
  for (const glob of gc.paths) {
    const res = git('status', '--porcelain', '--', `:(glob)${glob}`, ...excludes);
    if (res.status !== 0) return [];
    for (const line of lines(res.stdout)) out.add(line.slice(3).trim());
  }
  return [...out].sort();
}

const lines = (s) => String(s ?? '').split('\n').map((l) => l.trim()).filter(Boolean);

function cannotRun(message) {
  return {
    status: EXIT.CANNOT_RUN,
    findings: [{ code: 'GC00', level: 'cannot-run', path: null, line: null, message }],
    base: null, baseRef: null, perPath: [], touched: [], declaredBy: null, reason: null, dirty: [],
  };
}

export function render(result, { json = false } = {}) {
  if (json) return JSON.stringify({ ...result, version: VERSION }, null, 2);
  const out = [];
  for (const f of result.findings) {
    if (f.level === 'cannot-run') continue;
    out.push(`[${NAME}] ✗ ${f.code}  ${f.message}`);
  }
  if (result.status === EXIT.CANNOT_RUN) {
    out.push(`[${NAME}] ✗ ${result.findings[0].code}  CANNOT RUN — ${result.findings[0].message}`);
    return withVersion(out);
  }
  // The tally, whenever anything matched: an over-matching glob is invisible in
  // a union of file names and plain in a per-glob count.
  if (result.touched.length > 0) {
    for (const { glob, count } of result.perPath) {
      out.push(`[${NAME}]   ${glob.padEnd(34)} ${count} file(s)`);
    }
  }
  if (result.dirty.length > 0) {
    out.push(
      `[${NAME}]   note: ${result.dirty.length} gate file(s) modified in the working tree and not ` +
      'committed — this gate reads the branch\'s commits',
    );
  }
  if (result.findings.length > 0) {
    out.push(`[${NAME}] ✗ ${result.findings.length} finding(s) against ${shortBase(result)}`);
  } else if (result.touched.length === 0) {
    out.push(
      `[${NAME}] ✓ no gate file touched on this branch ` +
      `(${result.perPath.length} glob(s) checked against ${shortBase(result)})`,
    );
  } else {
    const how = result.declaredBy === 'label' ? 'the label' : `the \`${result.reason}\` trailer`;
    out.push(`[${NAME}] ✓ ${result.touched.length} gate file(s) touched, declared by ${how}`);
  }
  return withVersion(out);
}

const shortBase = (r) => (r.base ? `${r.baseRef} (${r.base.slice(0, 8)})` : 'the merge base');

// Real paths on both sides — see spec-gate.mjs for what the string compare did.
function isMain() {
  if (process.argv[1] === undefined) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

export const ARGV = { flags: ['json'], options: ['config', 'root', 'base', 'labels'] };

export function optionsFrom(parsed) {
  return {
    configPath: parsed.options.config ?? null,
    root: parsed.options.root ?? null,
    base: parsed.options.base ?? null,
    labels: parsed.options.labels ?? null,
  };
}

if (isMain()) {
  let argv;
  try {
    argv = parseArgv(process.argv.slice(2), ARGV);
  } catch (err) {
    if (!(err instanceof ArgvError)) throw err;
    process.stderr.write(`[${NAME}] ✗ GC00  CANNOT RUN — ${err.message}\n`);
    process.exit(EXIT.CANNOT_RUN);
  }
  const result = await gateChange(optionsFrom(argv));
  say(`${render(result, { json: argv.flags.json === true })}\n`, result.status);
}
