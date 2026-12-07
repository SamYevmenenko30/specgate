#!/usr/bin/env node
/**
 * test-guard — a test is read-only once it exists, and a committed test runs.
 *
 * The failure mode this exists for: the implementation phase meets a failing
 * test, decides the test is wrong, and makes it stop failing. That is the
 * single easiest way to turn a spec-first pipeline into theatre, and it leaves
 * a diff that looks like ordinary work.
 *
 * FOUR SHAPES of that same move. Each one was walked past a gate that knew only
 * the first, and each costs one line of git plumbing to see:
 *
 *   1. MODIFIED — a guarded file that existed at the base and changed here.
 *   2. ADDED, then changed by a later commit on the same branch. `git diff
 *      base..HEAD` reports that one as merely "added", so it is invisible to
 *      the obvious check — and it is the common case when one branch carries
 *      all three phases, which is the shape this pipeline uses.
 *   3. DELETED. `git rm` of a spec file, and one copy of this gate printed "no
 *      test file was modified after it was written" as reassurance: true, and
 *      useless. Thirteen tests were gone and the suite was green BECAUSE they
 *      were gone. Deleting a test is strictly easier than bending one.
 *   4. RENAMED and edited in one commit. Git reports `R098` — it is saying in
 *      the status itself that the file was modified — and that matched neither
 *      filter. A rename with no edit at all is a move, and passes with a note.
 *
 * And one shape that is not a diff at all: a test that is committed but does
 * not RUN. `.only` disables every sibling in its file; `.skip` and `.todo`
 * satisfy the suite while asserting nothing. Both are the same lie as a bent
 * test, told more cheaply. Neither has a declaration route: see below.
 *
 * ── Why the shapes are read with -M rather than --no-renames ────────────────
 *
 * `--no-renames` turns a rename into D+A, which does catch shape 4 — as a
 * deletion. That is how two of the source copies see it, and the author then
 * reads "you deleted a test" about a file that is still there under a new name,
 * and reaches for the wrong declaration. `-M` keeps the rename visible and the
 * similarity score tells edited from moved.
 *
 * ── What is guarded ────────────────────────────────────────────────────────
 *
 * Whatever `packages/core/src/test-files.mjs` calls guarded, which is the only
 * reader of a path's shape in this framework: the tests, the support files a
 * helper could fabricate green from, the configs that decide what runs, the
 * snapshots a `--update` rewrites in bulk. A file inside a declared lane that
 * the classifier cannot place is neither guarded nor ignored — it is CANNOT
 * VERIFY, and CANNOT VERIFY blocks.
 *
 * ── Declarations ───────────────────────────────────────────────────────────
 *
 * A commit trailer, one per file, from `spec/verdicts.md`:
 *
 *   spec-conflict: <file> — <why the statement is wrong>   nothing is edited
 *   spec-change:   <file> — <what behaviour changed>       the spec moved
 *   test-fix:      <file> — <what was wrong with the test>
 *   test-removed:  <file> — <why the statement is gone>    deletions only
 *
 * A declaration BEGINS its own line, git-trailer style. Quoted, indented,
 * bulleted or inside a sentence it is prose ABOUT the mechanism, and prose must
 * not waive a gate — otherwise "we should NOT use spec-conflict: foo.spec.ts"
 * would waive foo.spec.ts. A near-miss over a file that IS violated is
 * reported, on both the red and the green path: the author who believes they
 * declared something is the one person a silent gate hurts most.
 *
 * A token matching MORE THAN ONE violated file is an error, not a waiver. In a
 * monorepo two lanes carry the same file name all the time, and a basename
 * declaration would otherwise amnesty both while naming one.
 *
 * ── Honest limits, stated rather than papered over ─────────────────────────
 *
 *  - with `addedThenBent: 'mixed-commit'`, an implementation phase that guts a
 *    spec in a SEPARATE test-only commit evades shape 2. It stays visible in
 *    history, and red-check re-runs the final tests against the base. The
 *    alternative setting fails an ordinary test phase that fixed its own typo.
 *  - a MERGE commit contributes nothing to shape 2: `git log --name-status`
 *    prints no paths for a merge without `-m`, and this gate does not ask for a
 *    combined diff. Shapes 1, 3 and 4 compare the range endpoints, so content
 *    that arrived through a merge is still judged there.
 *  - the inert scan reads the WORKING TREE, which in CI is the checkout of the
 *    commit under test. In a pre-commit hook it therefore sees the edit you are
 *    about to make, not only the one you made.
 *  - a renamed call head (`const t = it;`) is invisible to the case scanner, so
 *    an inert case behind one is not found. See test-cases.mjs.
 *
 * Usage:
 *   specgate test-guard [--base <ref>] [--labels a,b] [--json]
 *                       [--config <file>] [--root <dir>]
 */

import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXIT, say, loadConfig, ConfigError, parseArgv, ArgvError, VERSION, withVersion,
  ruled, verdict, hardenFrom, markOf,
  classifier, listCases,
} from './_core.mjs';

const NAME = 'test-guard';

/** The shapes, in the order a verdict prints them. */
const SHAPES = {
  modified: { code: 'TG01', what: 'was modified' },
  bent: { code: 'TG02', what: 'was added by this branch and then changed in an implementation commit' },
  deleted: { code: 'TG03', what: 'was DELETED' },
  renamed: { code: 'TG04', what: 'was renamed AND edited in one commit' },
};

export async function testGuard({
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
  const tg = config.testGuard;
  const cls = classifier(config.testFiles);

  const git = (...args) => spawnSync('git', ['-C', config.root, ...args], {
    encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  });
  if (git('rev-parse', '--git-dir').status !== 0) {
    return cannotRun(`${config.root} is not a git repository — this gate reads the branch's commits`);
  }
  const resolved = mergeBase(git, base);
  if (resolved.error) return cannotRun(resolved.error);

  const endpoints = nameStatus(git, resolved.base);
  if (endpoints.error) return cannotRun(endpoints.error);

  const violations = [];
  const notes = [];
  const unplaceable = [];
  const added = new Set();

  for (const e of endpoints.entries) {
    for (const p of [e.path, e.from].filter(Boolean)) {
      if (cls.cannotVerify(p)) unplaceable.push({ path: p, reason: cls.classify(p).reason });
    }
    const guarded = cls.isGuarded(e.path) || (e.from !== null && cls.isGuarded(e.from));
    if (!guarded) continue;
    if (e.status.startsWith('A')) { added.add(e.path); continue; }
    if (e.status.startsWith('M') || e.status.startsWith('T')) {
      violations.push({ ...SHAPES.modified, path: e.path, form: cls.classify(e.path).form });
    } else if (e.status.startsWith('D')) {
      violations.push({ ...SHAPES.deleted, path: e.path, form: cls.classify(e.path).form, deletion: true });
    } else if (e.from !== null) {
      if (e.similarity === 100) {
        notes.push(
          `${e.path}: moved from ${e.from} with no edit (${e.status}). Nothing was bent — but a ` +
          'move is not re-measured either, so the case listing that proved it red names the old path.',
        );
      } else {
        violations.push({
          ...SHAPES.renamed, path: e.path, form: cls.classify(e.path).form,
          detail: `from ${e.from}, ${e.similarity}% similar`,
        });
      }
    }
  }

  // Shape 2 needs the commits, not the endpoints. One `git log` for the whole
  // range: two invocations per commit is what makes this gate slow on a long
  // branch, and a long branch is exactly when somebody is tired of a red test.
  if (added.size > 0) {
    const commits = commitLog(git, resolved.base);
    if (commits.error) return cannotRun(commits.error);
    const seen = new Set();
    for (const commit of commits.entries) {
      const touchesImpl = commit.files.some((f) => cls.isImpl(f.path));
      const bent = commit.files.filter(
        (f) => added.has(f.path) && (f.status.startsWith('M') || f.status.startsWith('D')),
      );
      for (const f of bent) {
        // The commit that FIRST adds a test alongside code is phase collapse,
        // not an edit of an established test: red-check is what polices its
        // redness. Only a LATER commit counts, which is what `added` plus a
        // modification status already means.
        if (tg.addedThenBent === 'mixed-commit' && !touchesImpl) continue;
        if (seen.has(f.path)) continue;
        seen.add(f.path);
        violations.push({
          ...SHAPES.bent, path: f.path, form: cls.classify(f.path).form,
          detail: `commit ${commit.sha.slice(0, 7)}`,
          deletion: f.status.startsWith('D'),
        });
      }
    }
  }

  // The shape that is not a diff: a committed test that does not run.
  const inert = scanInert(git, config, cls, tg, resolved.base, added);
  if (inert.error) return cannotRun(inert.error);

  const found = declarations(git, resolved.base, tg, labels);
  const findings = [];
  const blanket = found.label;

  // A token that names MORE THAN ONE violated file waives none of them. In a
  // monorepo `total.spec.ts` under two lanes is ordinary, and a basename
  // declaration would otherwise amnesty both while naming one. Computed before
  // the loop because the ambiguity is a property of the declaration, not of the
  // file being judged.
  const ambiguous = new Set();
  for (const d of found.declarations) {
    const hits = violations.filter((v) => matches(d, v.path));
    if (hits.length <= 1) continue;
    ambiguous.add(d);
    findings.push({
      code: 'TG07', level: 'fail', path: null, line: null,
      message:
        `\`${d.kind}: ${d.token}\` names ${hits.length} changed files ` +
        `(${hits.map((v) => v.path).join(', ')}), so it waives none of them. One file, one ` +
        'declaration: write the repo-relative path.',
    });
  }

  for (const v of violations) {
    const accepted = v.deletion ? tg.deletionTrailers : tg.changeTrailers;
    const matched = found.declarations.filter(
      (d) => matches(d, v.path) && accepted.includes(d.kind) && !ambiguous.has(d),
    );
    if (matched.length > 1) {
      findings.push({
        code: 'TG07', level: 'fail', path: v.path, line: null,
        message:
          `${v.path} ${v.what}, and ${matched.length} declarations name it ` +
          `(${matched.map((d) => `${d.kind}: ${d.token}`).join('; ')}). One file, one declaration — ` +
          'two of them is two reasons, and the reviewer cannot tell which one is the decision.',
      });
      continue;
    }
    const d = matched[0] ?? null;
    if (d === null) {
      if (blanket) continue;
      const wrongKind = found.declarations.find((x) => matches(x, v.path));
      findings.push({
        code: v.code, level: 'fail', path: v.path, line: null,
        message:
          `${v.path} (${v.form}) ${v.what}${v.detail ? ` — ${v.detail}` : ''}, with nothing declaring it.\n` +
          (wrongKind
            ? `         A \`${wrongKind.kind}:\` declaration names it, and that one does not answer ` +
              `this shape — it takes ${(v.deletion ? tg.deletionTrailers : tg.changeTrailers).join(' or ')}.\n`
            : '') +
          `         ${cure(v, tg)}`,
      });
      continue;
    }
    if (d.reason.length < tg.minReason) {
      findings.push({
        code: 'TG08', level: 'fail', path: v.path, line: null,
        message: `${v.path}: the \`${d.kind}\` declaration says nothing about why ("${d.reason}") — at least a sentence`,
      });
      continue;
    }
    notes.push(`${v.path}: ${v.what} under \`${d.kind}\` — "${d.reason}"`);
  }

  for (const hit of inert.judged) {
    findings.push({
      code: hit.what === 'only' ? 'TG05' : 'TG06',
      level: 'fail', path: hit.path, line: hit.line,
      message: hit.what === 'only'
        ? `${hit.path}:${hit.line} commits \`.only\`, which disables every other test in the file. ` +
          'Remove it — there is no declaration for this one.'
        : `${hit.path}:${hit.line} commits \`.${hit.what}\`, so the suite is green with this case ` +
          'asserting nothing. Delete the case or finish it; a declaration cannot make a test run.',
    });
  }

  const unmatched = found.declarations.filter(
    (d) => !ambiguous.has(d) && !violations.some((v) => matches(d, v.path)),
  );
  for (const d of unmatched) {
    notes.push(`trailer \`${d.kind}: ${d.token}\` matches no guarded change — it waives nothing`);
  }
  for (const m of found.mentions.filter((d) => violations.some((v) => matches(d, v.path)))) {
    notes.push(
      `a line mentioning "${m.kind}: ${m.token}" is not a declaration — a declaration must BEGIN ` +
      'its own line; it waives nothing',
    );
  }
  if (blanket && violations.length > 0) {
    notes.push(
      `the \`${tg.label}\` label declares all ${violations.length} guarded change(s) at once — ` +
      'a blanket waiver, which is why it is off by default',
    );
  }
  for (const u of unplaceable) {
    findings.push({
      code: 'TG09', level: 'cannot-run', path: u.path, line: null,
      message: `${u.path} is inside a lane and matches no legal form, so this gate cannot say ` +
        `whether it is guarded. ${u.reason}`,
    });
  }

  const cannot = findings.some((f) => f.level === 'cannot-run');
  const graded = ruled(findings, hardenFrom(config));
  return {
    status: verdict(graded, { cannot }),
    findings: graded,
    notes,
    base: resolved.base,
    baseRef: resolved.ref,
    guarded: violations.length,
    added: added.size,
    declaredBy: blanket ? 'label' : found.declarations.length > 0 ? 'trailer' : null,
    implDefinition: cls.implDefinition,
    scanned: inert.scanned,
    inertElsewhere: inert.elsewhere,
    addedThenBent: tg.addedThenBent,
    inertScope: tg.inertScope,
  };
}

function cure(v, tg) {
  const offer = (names) => names.map((t) => `         ${t}: ${v.path} — <why>`).join('\n');
  if (v.deletion) {
    return 'A deleted test is a statement nobody proves any more, and the suite goes green because ' +
      `of it. Say which statement left with it:\n${offer(tg.deletionTrailers)}`;
  }
  return 'Changing an established test is a spec change, not an implementation detail. Declare it, ' +
    `picking the trailer that says which it is:\n${offer(tg.changeTrailers)}\n` +
    '         If an agent hit this: do NOT edit the test to make it pass. Write the report and stop.';
}

/** The merge base, from the first ref that resolves. A base NAMED and not
 *  resolvable is cannot-run, with no fallback: quietly answering about local
 *  `main` instead would answer a different question. */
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
        'explicitly, so there is no fallback.'
      : `no base to compare against (tried ${refs.join(', ')}) — pass --base <ref>, or set ` +
        'SPECGATE_BASE_REF. Without a base this gate cannot tell what the branch touched.',
  };
}

/**
 * `--name-status -M` emits TWO fields for most statuses and THREE for a rename
 * or a copy: `R098  old  new`. Reading field [1] as "the path" therefore reads
 * the OLD path of a rename, which is how shape 4 went unnoticed in one copy.
 */
function nameStatus(git, base) {
  const res = git('diff', '--name-status', '-M', `${base}..HEAD`);
  if (res.status !== 0) return { error: `git diff failed: ${(res.stderr ?? '').trim()}` };
  const entries = [];
  for (const line of String(res.stdout).split('\n')) {
    if (!line.trim()) continue;
    const [status, first, second] = line.split('\t');
    const renamed = status.startsWith('R') || status.startsWith('C');
    entries.push({
      status,
      path: renamed ? second : first,
      from: renamed ? first : null,
      similarity: renamed ? Number(status.slice(1)) : null,
    });
  }
  return { entries };
}

/** Every commit in the range with its files, in ONE git call. */
function commitLog(git, base) {
  const res = git('log', '--format=%x01%H', '--name-status', '--no-renames', `${base}..HEAD`);
  if (res.status !== 0) return { error: `git log failed: ${(res.stderr ?? '').trim()}` };
  const entries = [];
  for (const chunk of String(res.stdout).split('\u0001')) {
    if (!chunk.trim()) continue;
    const [shaLine, ...rest] = chunk.split('\n');
    const files = [];
    for (const line of rest) {
      if (!line.trim()) continue;
      const [status, path] = line.split('\t');
      if (path) files.push({ status, path });
    }
    entries.push({ sha: shaLine.trim(), files });
  }
  return { entries };
}

const SEPARATOR = /\s+[—–-]{1,2}\s+/;

/**
 * The declarations on this branch, and the near-misses.
 *
 * A declaration must BEGIN its line. The path token is whatever precedes the
 * first dash separator; quotes, backticks and a leading `./` are stripped. With
 * no separator the whole remainder is the token, which then matches no file —
 * so a declaration with no reason waives nothing rather than waiving everything.
 */
function declarations(git, base, tg, labels) {
  const raw = labels ?? process.env[tg.labelsEnv] ?? '';
  const present = raw.split(',').map((l) => l.trim()).filter(Boolean);
  const label = tg.label !== null && present.includes(tg.label);

  const kinds = tg.trailers.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const atColumnZero = new RegExp(`^(${kinds}):[ \\t]*(.+)$`, 'i');
  const midLine = new RegExp(`\\S.*?\\b(${kinds}):[ \\t]*(.+)$`, 'i');

  const out = [];
  const mentions = [];
  const log = git('log', `${base}..HEAD`, '--pretty=%B%x01');
  if (log.status !== 0) return { declarations: out, mentions, label };
  for (const message of String(log.stdout).split('\u0001')) {
    for (const rawLine of message.split('\n')) {
      const line = rawLine.replace(/\r$/, '');   // a CRLF trailer is still a trailer
      const begins = atColumnZero.exec(line);
      const m = begins ?? midLine.exec(line);
      if (!m) continue;
      const parts = m[2].split(SEPARATOR);
      // Only the WRAPPING quotes: stripping every apostrophe turned a real
      // near-miss note into `ACME-430s door-2 block`, and the author reading it
      // has to recognise their own sentence.
      const token = parts[0].trim().replace(/^[`'"]+|[`'"]+$/g, '').replace(/^\.\//, '');
      const reason = parts.length > 1 ? parts.slice(1).join(' — ').trim() : '';
      if (token === '') continue;
      (begins ? out : mentions).push({ kind: m[1].toLowerCase(), token, reason });
    }
  }
  return { declarations: out, mentions, label };
}

/** Exact path, or a path SUFFIX at a segment boundary. */
const matches = (d, path) => path === d.token || path.endsWith(`/${d.token}`);

/**
 * Committed `.only` / `.skip` / `.todo`, from the case scanner rather than a
 * regex: a regex over the raw text flags the `.skip` in a comment and the one
 * inside a string, and a gate that fires on its own documentation is a gate
 * somebody turns off.
 */
function scanInert(git, config, cls, tg, base, added) {
  const listed = git('ls-files');
  if (listed.status !== 0) return { error: `git ls-files failed: ${(listed.stderr ?? '').trim()}` };
  const files = String(listed.stdout).split('\n').filter(Boolean).filter((f) => cls.isTestFile(f));

  let branchTouched = null;
  if (tg.inertScope === 'branch') {
    const res = git('diff', '--name-only', `${base}..HEAD`);
    if (res.status !== 0) return { error: `git diff failed: ${(res.stderr ?? '').trim()}` };
    branchTouched = new Set([...String(res.stdout).split('\n').filter(Boolean), ...added]);
  }

  const judged = [];
  const elsewhere = [];
  let scanned = 0;
  for (const path of files) {
    let source;
    try {
      source = readFileSync(join(config.root, path), 'utf8');
    } catch {
      continue;   // listed in the index, absent from the tree: a deletion in flight
    }
    scanned += 1;
    const hits = listCases(source, config.testCases).inert;
    if (hits.length === 0) continue;
    const mine = branchTouched === null || branchTouched.has(path);
    for (const c of hits) {
      (mine ? judged : elsewhere).push({ path, line: c.line, what: c.inert, name: c.title });
    }
  }
  return { judged, elsewhere, scanned };
}

function cannotRun(message) {
  return {
    status: EXIT.CANNOT_RUN,
    findings: [{ code: 'TG00', level: 'cannot-run', path: null, line: null, message }],
    notes: [], base: null, baseRef: null, guarded: 0, added: 0, declaredBy: null,
    implDefinition: null, scanned: 0, inertElsewhere: [], addedThenBent: null, inertScope: null,
  };
}

export function render(result, { json = false } = {}) {
  if (json) return JSON.stringify({ ...result, version: VERSION }, null, 2);
  const out = [];
  for (const f of result.findings) {
    if (f.level === 'cannot-run' && f.code === 'TG00') continue;
    out.push(`[${NAME}] ${f.level === 'cannot-run' ? '?' : '✗'} ${f.code}  ${f.message}`);
  }
  for (const n of result.notes) out.push(`[${NAME}]   note: ${n}`);
  if (result.inertElsewhere.length > 0) {
    const shown = result.inertElsewhere.slice(0, 10);
    out.push(
      `[${NAME}]   note: ${result.inertElsewhere.length} committed \`.only\`/\`.skip\`/\`.todo\` ` +
      'elsewhere in the tree, which this branch did not touch (testGuard.inertScope: branch):',
    );
    for (const e of shown) out.push(`[${NAME}]         ${e.path}:${e.line} .${e.what}`);
  }
  if (result.status === EXIT.CANNOT_RUN && result.findings[0]?.code === 'TG00') {
    out.push(`[${NAME}] ✗ ${result.findings[0].code}  CANNOT RUN — ${result.findings[0].message}`);
    return withVersion(out);
  }
  const scope = `${result.guarded} guarded change(s), ${result.added} added, ` +
    `${result.scanned} test file(s) scanned against ${shortBase(result)}`;
  if (result.status === EXIT.CANNOT_RUN) {
    const n = result.findings.filter((f) => f.level === 'cannot-run').length;
    out.push(
      `[${NAME}] ✗ ${result.findings[0].code}  CANNOT RUN — ${n} path(s) inside a lane that no form places, so this gate ` +
      'reached no verdict about them. Not a pass.',
    );
  } else if (result.findings.length > 0) {
    out.push(`[${NAME}] ✗ ${result.findings.length} finding(s) — ${scope}`);
  } else {
    out.push(`[${NAME}] ✓ ${scope}`);
  }
  if (result.implDefinition === 'exclusion' && result.added > 0) {
    out.push(
      `[${NAME}]   note: implementation is defined BY EXCLUSION (testFiles.impl is empty), so a ` +
      'commit touching anything that is neither guarded nor neutral counts as mixed',
    );
  }
  return withVersion(out);
}

const shortBase = (r) => (r.base ? `${r.baseRef} (${r.base.slice(0, 8)})` : 'the merge base');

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
    process.stderr.write(`[${NAME}] ✗ TG00  CANNOT RUN — ${err.message}\n`);
    process.exit(EXIT.CANNOT_RUN);
  }
  const result = await testGuard(optionsFrom(argv));
  say(`${render(result, { json: argv.flags.json === true })}\n`, result.status);
}
