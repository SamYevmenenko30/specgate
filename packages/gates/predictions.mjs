#!/usr/bin/env node
/**
 * predictions — did the reviewer PREDICT the behaviour, and does the prediction
 * hold? (SG-D10, weak spot W13.)
 *
 * `review-present` certifies that a non-author owned the files this branch
 * changed. That is ownership, and its own documentation says findings are
 * advisory while the artifact's presence is not. This gate is the level above
 * it: on the paths where being wrong is expensive, the review names a
 * statement, a case it added, and what it expects — and a script runs that case
 * **at the head and at the merge base**.
 *
 *   pass at the head        the reviewer's model of the code is right
 *   NOT pass at the base    it is a prediction rather than a restatement
 *
 * The second half is what makes this more than another test: a case that
 * already passed before the branch existed describes behaviour somebody else
 * had built. That is red-check's rule, pointed at the reviewer instead of the
 * author.
 *
 * WHAT IT CANNOT DO, before anything else: a reviewer who read the
 * implementation first can derive a correct prediction from the code, and then
 * it proves reading rather than understanding of the intent. No gate can see
 * where anybody looked. What is held is the ORDER — the rows are fixed by a
 * digest in the artifact's marker, so a body edited to match a run no longer
 * matches its own marker — and the NOVELTY, by the base.
 *
 * THE STORE IS A FILE HERE, and that is a scope decision with a reason:
 * `review-present` and `audit-present` each carry ~90 lines of forge access
 * (repo, prView, comments, NDJSON, candidate selection), and a third copy is
 * the drift this repository exists to prevent. Extracting that acquisition into
 * core is its own card; until then this gate takes `--artifact FILE`, and a CI
 * job fetches the comment into one first.
 *
 * Usage:
 *   specgate predictions --artifact FILE [--base <ref>] [--json]
 */

import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXIT, say, loadConfig, ConfigError, parseArgv, ArgvError, VERSION, withVersion,
  parsePredictions, predictionProblems, predictionDecisions, predictionDigest, requiredPaths,
  parseMarker, globMatcher, touchedPaths, baseWorktree, WorktreeError, invocation,
  statementIndex, parseSpec, ticketOf, listCases, testTree,
  ruled, verdict, hardenFrom, markOf,
} from './_core.mjs';

const NAME = 'predictions';

function cannotRun(message, code = 'PD00') {
  return {
    status: EXIT.CANNOT_RUN,
    findings: [{ code, level: 'cannot-run', path: null, line: null, message }],
    rows: 0, required: [], verdicts: {}, notes: [],
  };
}

const quote = (s) => `'${String(s).replaceAll("'", `'\\''`)}'`;
const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** One case, by name, in one checkout. `pass` · `fail` · `cannot verify`. */
function runOneCase(cwd, file, caseName, rc, inv) {
  const command = inv.runCase
    .replaceAll('{file}', file)
    .replaceAll('{caseTitle}', quote(escapeRe(caseName)))
    .replaceAll('{case}', quote(escapeRe(caseName)));
  const res = spawnSync(command, {
    cwd, shell: true, encoding: 'utf8', timeout: rc.timeoutMs,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, CI: '1', NO_COLOR: '1', SPECGATE_PREDICTIONS: '1' },
  });
  const out = `${res.stdout ?? ''}${res.stderr ?? ''}`;
  if (res.error?.code === 'ETIMEDOUT' || res.signal === 'SIGTERM') return { v: 'cannot verify', out };
  if (res.error) return { v: 'cannot verify', out: String(res.error.message) };
  // A filter matching NOTHING exits 0 on `node --test` and reports a passing
  // run — MEASURED in SG-D1, and the reason a green verdict is trusted only
  // when the case's own name is in the output. Without that, "the prediction
  // holds" and "the case does not exist" are the same answer.
  if (res.status === 0 && !out.includes(caseName)) return { v: 'cannot verify', out };
  return { v: res.status === 0 ? 'pass' : 'fail', out };
}

/** The case names one file holds, as the shared lister reads them. */
function casesAt(abs, config) {
  let text;
  try { text = readFileSync(abs, 'utf8'); } catch { return []; }
  const out = [];
  for (const c of listCases(text, config.testCases).cases ?? []) {
    out.push([...c.suites, c.title].join(config.redCheck.caseSeparator), c.title);
  }
  return out;
}

export async function predictions({
  cwd = process.cwd(), configPath = null, root = null, base = null, artifactFile = null,
} = {}) {
  let config;
  try {
    config = await loadConfig({ startDir: cwd, path: configPath });
  } catch (err) {
    if (err instanceof ConfigError) return cannotRun(err.message);
    throw err;
  }
  if (root !== null) config = { ...config, root: resolve(cwd, root) };
  const cfg = config.predictions;
  const rc = config.redCheck;
  const notes = [];

  if (artifactFile === null) {
    return cannotRun(
      'no artifact. The store is a pull request comment and this gate does not read one — '
      + '`review-present` and `audit-present` each carry their own forge access and a third copy '
      + 'is the drift this repository exists to prevent. Fetch the comment into a file and pass '
      + '--artifact FILE; the arithmetic is the same one branch protection would read.',
    );
  }
  let body;
  try {
    body = readFileSync(resolve(config.root, artifactFile), 'utf8');
  } catch (err) {
    return cannotRun(`--artifact ${artifactFile} could not be read: ${err.message}`);
  }

  const inv = invocation(rc);
  if (inv.runCase === null) {
    return cannotRun(
      `adapter '${inv.id}' has no command that runs ONE CASE — set \`redCheck.runCase\` (or an `
      + 'adapter with `runCase`). A prediction names a case, and a gate that cannot run one case '
      + 'can only report what the reviewer typed.',
      'PD00',
    );
  }

  const { rows, unreadable } = parsePredictions(body);
  const marker = parseMarker(body, { require: [] });
  const markerDigest = marker?.predicts ?? null;
  if (rows.length > 0 && markerDigest === null) {
    notes.push(
      'the marker carries no `predicts=` digest, so nothing holds the rows against being edited '
      + `after the run. Post it as \`predicts=${predictionDigest(rows)}\`.`,
    );
  }

  // ── which paths required a prediction at all ────────────────────────────
  const matcher = globMatcher(cfg.paths ?? []);
  // The base, resolved to a COMMIT before anything uses it: `baseWorktree`
  // takes a ref it can check out and `touchedPaths` takes one it can diff, and
  // passing `null` to the first one threw inside it rather than saying what was
  // missing. Same candidate list as red-check's, for the same reason — this
  // gate asks red-check's question of the reviewer.
  const git = (...args) => spawnSync('git', ['-C', config.root, ...args], { encoding: 'utf8' });
  const named = base ?? process.env.SPECGATE_BASE_REF ?? null;
  const refs = named ? [named] : ['origin/main', 'origin/master', 'main', 'master'];
  let resolved = null;
  let usedRef = null;
  for (const ref of refs) {
    const r = git('merge-base', ref, 'HEAD');
    if (r.status === 0 && (r.stdout ?? '').trim()) {
      resolved = r.stdout.trim();
      usedRef = ref;
      break;
    }
  }
  if (resolved === null) {
    return cannotRun(
      named
        ? `'${named}' does not resolve to a commit this branch shares history with. It was named `
          + 'explicitly, so there is no fallback.'
        : `no base to compare against (tried ${refs.join(', ')}) — pass --base <ref>, or set `
          + 'SPECGATE_BASE_REF. Without a base there is no "did this already hold", which is half '
          + 'of what a prediction is.',
    );
  }
  let touched = [];
  try {
    touched = touchedPaths(config.root, '.', usedRef);
  } catch (err) {
    return cannotRun(`the branch's own files could not be listed: ${err.message}`);
  }
  const required = requiredPaths(touched, { matcher });

  // ── the statements, and the cases at the head ──────────────────────────
  let index = null;
  if (config.specsDir !== null) {
    const specs = [];
    try {
      for (const name of readdirSync(join(config.root, config.specsDir))) {
        if (!name.endsWith('.md')) continue;
        const rel = `${config.specsDir}/${name}`;
        const raw = readFileSync(join(config.root, name === '' ? '' : rel), 'utf8');
        const parsed = parseSpec(raw, { path: rel });
        // `ticketOf` and not `parsed.ticket`: the index skips a spec whose
        // ticket is null, and a spec declares its id in front matter, in its
        // heading OR in its file name. The citations gate does this and the
        // first version of this one did not — so every statement was unknown.
        const ticket = ticketOf(parsed, { fallback: null });
        if (ticket === null) continue;
        specs.push({ path: rel, ticket, statements: parsed.statements, text: raw });
      }
      index = statementIndex(specs);
    } catch { index = null; }
  }
  // The same `testTree` every test-shaped gate uses, so "what is a test here"
  // is one answer and not this gate's guess.
  const { files, cls } = testTree(config);
  const caseNames = [];
  const caseFileOf = new Map();
  for (const { path: rel, abs } of files) {
    if (cls.classify(rel).form !== 'test') continue;
    let text;
    try { text = readFileSync(abs, 'utf8'); } catch { continue; }
    for (const c of listCases(text, config.testCases).cases ?? []) {
      const full = [...c.suites, c.title].join(rc.caseSeparator);
      caseNames.push(full);
      caseFileOf.set(full, rel);
      if (!caseFileOf.has(c.title)) { caseNames.push(c.title); caseFileOf.set(c.title, rel); }
    }
  }

  // ── run each named case, at the head and at the base ───────────────────
  const verdicts = {};
  let tree = null;
  if (rows.length > 0) {
    try {
      tree = baseWorktree({ root: config.root, base: resolved, borrow: rc.borrow });
    } catch (err) {
      if (!(err instanceof WorktreeError)) throw err;
      return cannotRun(`the merge base could not be checked out: ${err.message}`, 'PD00');
    }
  }
  try {
    for (const row of rows) {
      const file = caseFileOf.get(row.case);
      if (file === undefined) continue;                  // PD03 says it
      const head = runOneCase(config.root, file, row.case, rc, inv);
      // ASK THE BASE WHETHER THE CASE IS EVEN THERE before running it. A
      // reviewer who adds a case has added it to the branch, so `absent` is
      // the common answer and the strongest form of novelty — and the runner
      // cannot tell it from a broken harness, because a name filter matching
      // nothing exits 0. Measured on the first real run of this gate, which
      // refused its own best case.
      const atBase = casesAt(join(tree.dir, file), config).includes(row.case)
        ? runOneCase(tree.dir, file, row.case, rc, inv)
        : { v: 'absent', out: '' };
      verdicts[row.case] = { head: head.v, base: atBase.v, file };
    }
  } finally {
    if (tree !== null) tree.remove();
  }

  const findings = predictionProblems({
    rows,
    unreadable,
    index,
    cases: caseNames,
    verdicts,
    required: required.map((p) => p),
    dispositions: predictionDecisions(body),
    markerDigest,
  }).map((p) => ({ ...p, level: 'fail', path: artifactFile }));

  const graded = ruled(findings, hardenFrom(config));
  return {
    status: verdict(graded),
    findings: graded,
    rows: rows.length,
    required,
    verdicts,
    touched: touched.length,
    base: resolved,
    baseRef: usedRef,
    notes,
  };
}

export function render(result, { json = false } = {}) {
  if (json) return JSON.stringify({ ...result, version: VERSION }, null, 2);
  const lines = [];
  for (const f of result.findings) {
    if (f.level === 'cannot-run') continue;
    const at = f.path ? `${f.path}${f.line ? `:${f.line}` : ''}  ` : '';
    lines.push(`[${NAME}] ${markOf(f.level)} ${at}${f.code}  ${f.message}`);
  }
  for (const [name, v] of Object.entries(result.verdicts ?? {})) {
    lines.push(`[${NAME}]   ${name}: ${v.head} at the head, ${v.base} at the base`);
  }
  for (const n of result.notes ?? []) lines.push(`[${NAME}]   note: ${n}`);
  if (result.status === EXIT.CANNOT_RUN) {
    lines.push(`[${NAME}] ✗ ${result.findings[0].code}  CANNOT RUN — ${result.findings[0].message}`);
  } else {
    const failed = result.findings.filter((f) => f.level === 'fail').length;
    lines.push(
      `[${NAME}] ${failed === 0 ? '✓' : '✗'} ${result.rows} prediction(s), `
      + `${(result.required ?? []).length} path(s) that required one`
      + (failed === 0 ? '' : ` · ${failed} problem(s)`),
    );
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

export const ARGV = { flags: ['json'], options: ['config', 'root', 'base', 'artifact'] };

export function optionsFrom(parsed) {
  return {
    configPath: parsed.options.config ?? null,
    root: parsed.options.root ?? null,
    base: parsed.options.base ?? null,
    artifactFile: parsed.options.artifact ?? null,
  };
}

if (isMain()) {
  let argv;
  try {
    argv = parseArgv(process.argv.slice(2), ARGV);
  } catch (err) {
    if (!(err instanceof ArgvError)) throw err;
    process.stderr.write(`[${NAME}] ✗ PD00  CANNOT RUN — ${err.message}\n`);
    process.exit(EXIT.CANNOT_RUN);
  }
  const result = await predictions(optionsFrom(argv));
  say(`${render(result, { json: argv.flags.json === true })}\n`, result.status);
}
