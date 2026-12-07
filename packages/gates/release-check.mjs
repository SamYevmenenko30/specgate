#!/usr/bin/env node
/**
 * release-check — the version number is a promise, and this is the gate that
 * reads it back.
 *
 * Two halves, and they are two different subjects:
 *
 *   THE CHANGELOG — entries against the manifest, against each other's order,
 *     and against the tags. Any repository can point this half at its own
 *     files; nothing in it knows what specgate is.
 *   THE RULE LEDGER — every code a gate here can print, the version it arrived
 *     in, and the version at which it stops being a note. This half is about
 *     the COPY OF THE GATES YOU ARE RUNNING, so it runs whether or not the
 *     changelog half is configured, and a vendored copy with a hand-edited
 *     ledger is caught by it.
 *
 * WHY THE LEDGER EXISTS, measured on 2026-12-01 over this repository's own 39
 * commits: the manifest said `0.2.0` for 34 of them while the gates went from 4
 * to 18 and the refusal vocabulary from 39 codes to 139. **100 of 139 codes
 * arrived under one unchanged version number.** Pinning `0.2.0` could have got
 * you four gates or eighteen. The backlog card called four copies "the
 * no-versioning case"; the no-versioning case was here.
 *
 * WHAT IT CANNOT DO: it reads this tree, not two of them. "Did 0.4.0 tighten
 * anything that 0.3.0 allowed" is a question about two checkouts, and the
 * ledger is the answer to it — which is why the ledger is data in a file rather
 * than a diff somebody computes.
 *
 * Usage:
 *   specgate release-check [--json] [--write] [--config <file>] [--root <dir>]
 */

import { readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXIT, say, loadConfig, ConfigError, parseArgv, ArgvError, VERSION, withVersion,
  parseChangelog, changelogProblems, parseLedger, ledgerProblems, ledgerSummary, codeCensus,
  parseVersion, compareVersions, pendingNotes, ruled, verdict, markOf, LEDGER_PATH, ReleaseError,
} from './_core.mjs';

const NAME = 'release-check';

const GATES = dirname(fileURLToPath(import.meta.url));

function cannotRun(message) {
  return {
    status: EXIT.CANNOT_RUN,
    findings: [{ code: 'RL00', level: 'cannot-run', path: null, line: null, message }],
    rules: 0, entries: 0, notes: [], caveats: [], written: null,
  };
}

/**
 * The census of codes this copy can print: the gate files, and the core
 * reductions some of them print THROUGH.
 *
 * Reading the gates alone was the first version and it missed four codes — see
 * `codeCensus` in core for the measurement. `probes/coverage.mjs` reads this
 * same function now, so the ledger and the probe-coverage check cannot disagree
 * about what the vocabulary is.
 */
export function declaredCodes(dir = GATES, coreDir = resolve(dir, '..', 'core', 'src')) {
  const gates = readdirSync(dir)
    .filter((f) => f.endsWith('.mjs') && f !== '_core.mjs')
    .sort()
    .map((f) => ({ gate: f.replace(/\.mjs$/, ''), source: readFileSync(join(dir, f), 'utf8') }));
  let core = [];
  try {
    core = readdirSync(coreDir)
      .filter((f) => f.endsWith('.mjs'))
      .sort()
      .map((f) => ({ file: f, source: readFileSync(join(coreDir, f), 'utf8') }));
  } catch { core = []; }
  return codeCensus({ gates, core });
}

/** Tags, or `null` when they cannot be read — never an empty list standing in for one. */
function readTags(root) {
  const res = spawnSync('git', ['tag', '--list'], { cwd: root, encoding: 'utf8' });
  if (res.error !== undefined || res.status !== 0) return null;
  return res.stdout.split('\n').map((t) => t.trim()).filter((t) => t !== '');
}

/**
 * The first release that contains a commit — NOT the version in the manifest
 * when it was written.
 *
 * Those two differ in the ordinary case: a commit written the day after 0.3.0
 * ships sits in a tree whose manifest still says 0.3.0, and it reaches a
 * consumer in 0.4.0. Reading the manifest would have filed all 139 codes here
 * under versions nobody could install — which is the mistake RL07 exists to
 * catch, and it caught this one first.
 */
function firstReleaseContaining(root, sha, tagPrefix, inFlight) {
  const res = spawnSync('git', ['tag', '--contains', sha], { cwd: root, encoding: 'utf8' });
  if (res.error !== undefined || res.status !== 0) return inFlight;
  const versions = res.stdout.split('\n')
    .map((t) => t.trim())
    .filter((t) => t.startsWith(tagPrefix))
    .map((t) => t.slice(tagPrefix.length))
    .filter((v) => parseVersion(v) !== null);
  if (versions.length === 0) return inFlight;
  return versions.sort(compareVersions)[0];
}

/** The commit that first mentioned this code, anywhere under the gates. */
function introducedIn(root, code) {
  // `-S'RL01'` WITH the quotes, and they are not a shell artefact: argv has no
  // shell, so git searches for the three-character-plus-quotes string — which is
  // exactly how a code appears in a gate's source, and is why this does not
  // match the same letters inside a sentence.
  const res = spawnSync(
    'git',
    ['log', '--reverse', '--format=%H', `-S'${code}'`, '--', 'packages/gates'],
    { cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 },
  );
  if (res.error !== undefined || res.status !== 0) return null;
  const first = res.stdout.split('\n').find((l) => l.trim() !== '');
  return first ?? null;
}

export async function releaseCheck({ configPath = null, root = null, write = false } = {}) {
  let config;
  try {
    config = await loadConfig({ configPath, root });
  } catch (err) {
    if (err instanceof ConfigError) return cannotRun(err.message);
    throw err;
  }
  const rel = config.releases;

  // ── the ledger half ───────────────────────────────────────────────────
  const ledgerPath = rel.ruleLedger === null ? LEDGER_PATH : resolve(config.root, rel.ruleLedger);
  let rules;
  try {
    rules = parseLedger(readFileSync(ledgerPath, 'utf8'));
  } catch (err) {
    if (!(err instanceof ReleaseError) && err.code !== 'ENOENT') throw err;
    rules = null;
  }
  const census = declaredCodes();
  const codes = census.codes;

  // ── the changelog half ────────────────────────────────────────────────
  let entries = [];
  let unreadable = [];
  let manifestVersion = null;
  const caveats = [];
  const notes = [];

  if (rel.changelog === null) {
    notes.push('no changelog configured, so only the rule ledger was checked — set '
      + '`releases.changelog` to check the entries, their order and their tags');
  } else {
    const file = resolve(config.root, rel.changelog);
    let text;
    try { text = readFileSync(file, 'utf8'); } catch {
      return cannotRun(`\`releases.changelog\` names ${rel.changelog} and it is not readable from `
        + `${config.root}. A configured changelog that is missing is CANNOT RUN rather than a `
        + 'pass: "there is nothing to check" and "nothing was checked" are different answers.');
    }
    ({ entries, unreadable } = parseChangelog(text));
    if (rel.manifest !== null) {
      try {
        manifestVersion = JSON.parse(readFileSync(resolve(config.root, rel.manifest), 'utf8')).version ?? null;
      } catch {
        return cannotRun(`\`releases.manifest\` names ${rel.manifest} and it could not be read as `
          + 'JSON, so there is nothing to compare the newest entry against.');
      }
    }
  }

  // ── --write: fill in rows for codes nobody has filed ──────────────────
  let written = null;
  if (write) {
    if (rules === null) return cannotRun('the ledger could not be read, so --write would overwrite it');
    const inFlight = entries.length > 0 ? entries[0].version : VERSION;
    const have = new Set(rules.map((r) => r.code));
    const added = [];
    for (const { code, gate } of codes) {
      if (have.has(code)) continue;
      const sha = introducedIn(config.root, code);
      const since = sha === null
        ? inFlight
        : firstReleaseContaining(config.root, sha, rel.tagPrefix, inFlight);
      added.push({ code, gate, since, hardens: since });
    }
    if (added.length > 0) {
      const all = [...rules, ...added].sort((a, b) => (a.code < b.code ? -1 : 1));
      writeFileSync(ledgerPath, `${renderLedger(all)}\n`);
      rules = all;
    }
    written = added;
  }

  const findings = [];
  if (rel.changelog !== null) {
    const { problems, caveats: cs } = changelogProblems({
      entries, unreadable, manifest: manifestVersion, tags: readTags(config.root),
    });
    for (const p of problems) findings.push({ ...p, level: 'fail', path: rel.changelog });
    caveats.push(...cs);
  }
  for (const p of ledgerProblems({
    rules,
    codes,
    shared: census.shared,
    orphans: census.orphans,
    entries: rel.framework ? entries : [],
    manifest: rel.framework ? VERSION : null,
  })) {
    findings.push({ ...p, level: 'fail', path: rel.ruleLedger ?? 'packages/core/rules.json' });
  }

  const judged = ruled(findings, { harden: config.rules.harden });
  return {
    status: verdict(judged),
    findings: judged,
    rules: rules === null ? null : rules.length,
    entries: entries.length,
    pending: pendingNotes({ rules, version: VERSION }),
    summary: ledgerSummary({ rules, version: VERSION }),
    notes, caveats, written,
  };
}

/** One row per line: a ledger nobody can read in a diff is a ledger nobody reviews. */
export function renderLedger(rules) {
  const body = rules.map((r) => {
    const parts = [`"code": ${JSON.stringify(r.code)}`, `"gate": ${JSON.stringify(r.gate)}`,
      `"since": ${JSON.stringify(r.since)}`, `"hardens": ${JSON.stringify(r.hardens)}`];
    if (r.why) parts.push(`"why": ${JSON.stringify(r.why)}`);
    return `    { ${parts.join(', ')} }`;
  }).join(',\n');
  return `{\n  "generated": "by \`specgate release-check --write\`; the `
    + `schedule is hand-written. See docs/releasing.md.",\n  "rules": [\n${body}\n  ]\n}`;
}

export function render(result, { json = false } = {}) {
  if (json) return JSON.stringify({ ...result, version: VERSION }, null, 2);
  const lines = [];
  for (const f of result.findings) {
    if (f.level === 'cannot-run') continue;
    const at = f.path ? `${f.path}${f.line ? `:${f.line}` : ''}  ` : '';
    lines.push(`[${NAME}] ${markOf(f.level)} ${at}${f.code}  ${f.message}`);
  }
  for (const n of result.notes) lines.push(`[${NAME}] · ${n}`);
  for (const c of result.caveats) lines.push(`[${NAME}] · not checked: ${c}`);
  for (const p of result.pending ?? []) {
    lines.push(`[${NAME}] · ${p.code} is a note${p.hardens === null ? ' and is not scheduled to harden'
      : ` until ${p.hardens}`}${p.why ? ` — ${p.why}` : ''}`);
  }
  if (result.written !== null && result.written.length > 0) {
    lines.push(`[${NAME}] · wrote ${result.written.length} new row(s): `
      + `${result.written.map((r) => `${r.code} since ${r.since}`).join(', ')}`);
  }
  if (result.status === EXIT.CANNOT_RUN) {
    lines.push(`[${NAME}] ✗ ${result.findings[0].code}  CANNOT RUN — ${result.findings[0].message}`);
  } else {
    const failed = result.findings.filter((f) => f.level === 'fail').length;
    const head = failed === 0 ? '✓' : '✗';
    lines.push(`[${NAME}] ${head} ${result.summary}`
      + (result.entries > 0 ? ` · ${result.entries} changelog entr${result.entries === 1 ? 'y' : 'ies'}` : '')
      + (failed === 0 ? '' : ` · ${failed} problem(s)`));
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

export const ARGV = { flags: ['json', 'write'], options: ['config', 'root'] };

export function optionsFrom(parsed) {
  return {
    configPath: parsed.options.config ?? null,
    root: parsed.options.root ?? null,
    write: parsed.flags.write === true,
  };
}

if (isMain()) {
  let argv;
  try {
    argv = parseArgv(process.argv.slice(2), ARGV);
  } catch (err) {
    if (!(err instanceof ArgvError)) throw err;
    process.stderr.write(`[${NAME}] ✗ RL00  CANNOT RUN — ${err.message}\n`);
    process.exit(EXIT.CANNOT_RUN);
  }
  const result = await releaseCheck(optionsFrom(argv));
  say(`${render(result, { json: argv.flags.json === true })}\n`, result.status);
}
