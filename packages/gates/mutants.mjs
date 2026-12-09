#!/usr/bin/env node
/**
 * mutants — does the test that cites this statement notice the defect?
 *
 * The one question the rest of this framework cannot answer. red-check proves a
 * test was red before the code existed; test-guard proves nobody bent it
 * afterwards; spec-gate proves every criterion cites a statement. None of them
 * proves the test is about the behaviour it names — W1, and its evidence is a
 * mutant that deleted a row lock from a money path and left **221 of 221 tests
 * green**.
 *
 * So: read the statement's own words, pick the defect classes they ask for,
 * plant one at a time in the code the citing test reaches, and run THAT TEST.
 * A test that passes with the defect in place is the finding.
 *
 * ── Five rules, and each one is a way of lying to yourself ────────────────
 *
 * 1. **THE BASELINE FIRST.** The cited test must be green unmutated. Without
 *    that check every mutant reads as caught, and the run proves nothing — I
 *    lived exactly this on 2026-11-30, when a killed harness left a gate
 *    half-written and eighteen mutations came back "caught" against a broken
 *    baseline. A statement whose test is not green at the start is
 *    `not measured`, with the reason.
 * 2. **A SURVIVOR NEEDS PROOF THAT THE TEST RAN.** A name filter matching
 *    nothing exits 0 (measured on `node --test`), so "the test passed with the
 *    defect in place" and "the filter selected nothing" look identical. The
 *    case's own title must appear in the output, which is the control red-check
 *    already measured, with its polarity reversed.
 * 3. **A CRASH IS NOT AN ASSERTION.** A mutant noticed only because something
 *    threw is `caught by a crash`, reported apart from `caught by an
 *    assertion`. A test that notices a crash has not pinned the behaviour
 *    down; the distinction is the whole reason this is not a score.
 * 4. **NOTHING IS MUTATED IN THE WORKING TREE.** The mutants are applied in a
 *    throwaway git worktree, which is removed even if this process is killed.
 *    A mutation harness that writes into the tree you are working in corrupts
 *    it the first time it dies, and then the next measurement reads the
 *    corruption as the baseline.
 * 5. **IT REPORTS, IT DOES NOT FAIL** — the card's third bullet. A survivor is
 *    a finding to read, not a branch to refuse, until a repository says
 *    otherwise with `mutants.failOnSurvivor`.
 *
 * ── What it costs, which is why bullet four exists ────────────────────────
 *
 * One mutant is one test run. The budget is wall clock and it stops the run
 * where it stands, reporting what it did not get to — a gate that quietly ran
 * for forty minutes in CI would be turned off within a week, and a gate that
 * silently measured a third of the statements would be worse than that.
 *
 * Usage:
 *   specgate mutants [--spec <file>] [--statement S4] [--budget <seconds>]
 *                    [--json] [--config <file>] [--root <dir>]
 */

import { spawnSync } from 'node:child_process';
import {
  copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXIT, say, loadConfig, ConfigError, parseArgv, ArgvError, VERSION, withVersion,
  parseSpec, classifier, globMatcher, listCases,
  invocation, invocationFault, classifyRun, baseWorktree, WorktreeError, touchedPaths, testTree,
  CATALOGUE, KINDS, kindsOf, classesFor, compileClasses, mutantsFor, applyMutant, verdictOf,
  summarise, MutantError,
  ruled, hardenFrom, markOf, levelOf,
} from './_core.mjs';

const NAME = 'mutants';

export async function mutants({
  cwd = process.cwd(), configPath = null, root = null,
  spec = null, statement = null, budgetSeconds = null, plan: planOnly = false,
  touched = false, base = null, json = false,
} = {}) {
  let config;
  try {
    config = await loadConfig({ startDir: cwd, path: configPath });
  } catch (err) {
    if (err instanceof ConfigError) return cannotRun('MU00', err.message);
    throw err;
  }
  if (root !== null) config = { ...config, root: resolve(cwd, root) };
  const mu = config.mutants;
  if (!existsSync(config.root)) return cannotRun('MU00', `${config.root} does not exist`);

  let declared;
  try {
    declared = compileClasses(mu.classes);
  } catch (err) {
    if (err instanceof MutantError) return cannotRun('MU00', err.message);
    throw err;
  }
  const catalogue = [...(mu.builtIn ? CATALOGUE : []), ...declared];
  if (catalogue.length === 0) {
    return cannotRun('MU00', 'mutants.builtIn is off and mutants.classes is empty — there is no '
      + 'defect class to plant, so nothing here could be measured');
  }

  const inv = invocation(config.redCheck);
  if (inv.runFile === null && inv.runCase === null) {
    return cannotRun('MU01', `adapter '${inv.id}' has no command that runs a test — set `
      + '`redCheck.run` (one file) or `redCheck.runCase` (one case). Without one, a mutant can be '
      + 'planted and nothing can be asked about it');
  }

  // THE PER-PR SCOPE, and the measurement is why it exists: planning the
  // largest corpus describes 9 027 mutants, which is 9 027 test runs and not
  // something any pull request can pay for. One spec there is 18.
  let specs;
  if (touched) {
    let changed;
    try {
      changed = touchedPaths(config.root, `${config.specsDir}/*.md`, base);
    } catch (err) {
      return cannotRun('MU02', `${err.message}`);
    }
    specs = changed.map((path) => ({ abs: resolve(config.root, path), path }))
      .filter((f) => existsSync(f.abs));
    if (specs.length === 0) {
      return {
        status: EXIT.OK, findings: [], notes: ['no spec touched on this branch — nothing to measure'],
        results: [], totals: summarise([]), statements: 0, wallMs: 0, failOnSurvivor: false,
      };
    }
  } else {
    specs = specFiles(config, spec);
  }
  if (specs.length === 0) {
    return cannotRun('MU02', spec === null
      ? `no spec files under ${config.specsDir} — there is no statement to generate a mutant from`
      : `${spec} is not a spec file`);
  }

  const tests = testTree(config);
  if (tests.files.length === 0) {
    return cannotRun('MU03', 'no test files found by `testFiles` — nothing cites a statement, so '
      + 'there is nothing to ask');
  }

  // ── what to measure, before anything is run ──────────────────────────────
  const notes = [];
  const cites = citationIndex(tests, inv, config.testCases);
  const plan = [];
  for (const file of specs) {
    const parsed = parseSpec(readFileSync(file.abs, 'utf8'), config);
    for (const st of parsed.statements) {
      if (statement !== null && st.id !== statement) continue;
      const kinds = kindsOf(st.text, mu.vocabulary);
      const cited = cites.get(st.id) ?? [];
      plan.push({
        spec: file.path,
        id: st.id,
        text: st.text.slice(0, 90),
        kinds,
        cited,
        classes: classesFor(kinds, catalogue),
      });
    }
  }
  if (plan.length === 0) {
    return cannotRun('MU02', statement === null
      ? 'the specs parsed and carry no statements'
      : `no spec defines ${statement}`);
  }

  // THE FOURTH BULLET: what this would cost, before it is turned on. One
  // mutant is one run of the citing test, so the only number a repository
  // needs is how many mutants its specs ask for — and that is computable
  // without running anything, without a worktree and without a database.
  if (planOnly) {
    const rows = [];
    for (const item of plan) {
      const subjects = item.cited.length === 0 || item.classes.length === 0
        ? [] : subjectsOf(item.cited, config, mu);
      const planted = subjects.flatMap((s) => describeMutants(s, item.classes, mu.maxPerClass));
      rows.push({
        spec: item.spec,
        id: item.id,
        kinds: item.kinds,
        citations: item.cited.length,
        grain: item.cited[0]?.grain ?? null,
        subjects: subjects.length,
        mutants: Math.min(planted.length, mu.maxPerStatement),
        capped: Math.max(0, planted.length - mu.maxPerStatement),
        classes: [...new Set(planted.map((m) => m.classId))],
      });
    }
    return {
      status: EXIT.OK, findings: [], notes: [], results: [], plan: rows,
      totals: summarise([]), statements: rows.length, wallMs: 0, failOnSurvivor: false,
    };
  }

  const results = [];
  const started = Date.now();
  const budgetMs = (budgetSeconds ?? mu.budgetSeconds) * 1000;
  let tree = null;
  try {
    for (const item of plan) {
      // Everything that can be said WITHOUT running anything is said first,
      // and each of these is a measured statement rather than a pass.
      if (item.kinds.length === 0) {
        results.push({ ...item, state: 'unclassified', mutants: [], why: 'its words match no '
          + `defect class. ${KINDS.join(', ')} are the kinds; \`mutants.vocabulary\` is where a `
          + 'repository adds its own words' });
        continue;
      }
      if (item.cited.length === 0) {
        results.push({ ...item, state: 'uncited', mutants: [], why: 'no test file names it, so '
          + 'there is no test to ask. That is spec-gate\'s finding to make, and this gate cannot '
          + 'measure relevance without a citation' });
        continue;
      }
      if (item.classes.length === 0) {
        results.push({ ...item, state: 'no-class', mutants: [], why: `nothing in the catalogue `
          + `covers ${item.kinds.map((k) => k.kind).join(', ')}` });
        continue;
      }

      if (tree === null) {
        try {
          tree = baseWorktree({ root: config.root, base: 'HEAD', borrow: config.redCheck.borrow,
            dir: join(config.root, '.specgate', `mutants-${process.pid}`) });
        } catch (err) {
          if (err instanceof WorktreeError) return cannotRun('MU04', `${err.message}. Nothing was `
            + 'mutated and nothing was measured: this gate never writes into the working tree');
          throw err;
        }
        const prepared = prepare(tree.dir, inv, config.redCheck);
        if (prepared !== null) return cannotRun('MU04', prepared);
      }

      const subjects = subjectsOf(item.cited, config, mu);
      if (subjects.length === 0) {
        // WAS THE SETTING THE REASON? `mutants.subjects` is a FILTER over what
        // following the relative imports found, so when it is set it can be the
        // whole cause of an empty result — and the gate used to answer that
        // case by recommending the same setting. Asked by following again with
        // the filter off, through `subjectsFor` and not `subjectsOf`, because
        // the memo is keyed on the citing files alone.
        const without = mu.subjects.length === 0
          ? [] : subjectsFor(item.cited, config, { ...mu, subjects: [] });
        results.push({ ...item, state: 'no-subject', mutants: [], why: without.length > 0
          ? '`mutants.subjects` is why: with the setting ignored, following this test\'s relative '
            + `imports reaches ${without.slice(0, 3).map((s) => s.path).join(', ')}`
            + `${without.length > 3 ? ` and ${without.length - 3} more` : ''}, and `
            + `\`${mu.subjects.join('`, `')}\` matches none of them. The setting NARROWS what `
            + 'following found — it cannot add a file'
          : 'the citing test imports no implementation file this gate could find. Relative '
            + `imports are followed ${mu.hops} hop(s), and a test that reaches its subject `
            + 'through a package name or a container cannot be followed at all.\n'
            + '           There is no setting that adds one: `mutants.subjects` only narrows what '
            + 'following found. What helps is a relative import from the citing test, or a higher '
            + '`mutants.hops` when the subject is further away than that' });
        continue;
      }

      // RULE 1: the baseline, before any mutant exists.
      const base = measureBaseline(tree, item.cited, config, inv);
      if (base.why !== null) {
        results.push({ ...item, state: 'baseline', mutants: [], why: base.why });
        continue;
      }

      const planted = subjects.flatMap((s) => describeMutants(s, item.classes, mu.maxPerClass));
      const capped = planted.slice(0, mu.maxPerStatement);
      const measured = [];
      let ranOut = false;
      for (const m of capped) {
        if (Date.now() - started > budgetMs) { ranOut = true; break; }
        measured.push(runMutant(tree, m, item.cited, config, inv, subjects));
      }
      results.push({
        ...item,
        state: 'measured',
        mutants: measured,
        // HOW MANY WERE PLANTED, which is not how many were measured: the
        // budget and the per-statement cap both leave planted mutants
        // unmeasured, and `MU05` asks whether anything was planted AT ALL. A
        // state that never reached planting carries no count.
        planted: planted.length,
        skipped: (capped.length - measured.length) + (planted.length - capped.length),
        ranOutOfBudget: ranOut,
        why: null,
      });
      if (ranOut) {
        notes.push(`the budget of ${Math.round(budgetMs / 1000)} s ran out at ${item.id} — `
          + `${plan.length - results.length} statement(s) after it were not measured at all. `
          + 'Raise `mutants.budgetSeconds` or narrow with --spec/--statement');
        break;
      }
    }
  } finally {
    if (tree !== null) tree.remove();
  }

  const findings = [];
  for (const r of results) {
    for (const m of r.mutants.filter((x) => x.verdict === 'survived')) {
      findings.push({
        code: 'MU10',
        level: 'survivor',
        path: m.path,
        line: m.line,
        message: `${r.id} — \`${m.classId}\` survived: ${m.why}. ${m.why2 ?? ''}`.trim(),
        statement: r.id,
        classId: m.classId,
        kind: m.kind,
      });
    }
  }
  const totals = summarise(results.flatMap((r) => r.mutants));
  // By LEVEL and not by count: this gate's findings are survivors, which is a
  // verdict of its own, so `verdict()` would read them as nothing to fail for.
  const graded = ruled(findings, hardenFrom(config));
  const failed = config.mutants.failOnSurvivor && graded.some((f) => f.level === 'survivor');
  // NOT ONE MUTANT PLANTED IS NOT A PASS (MU05).
  //
  // Five states reach this point without a mutant — `unclassified`, `uncited`,
  // `no-class`, `no-subject`, `baseline` — and each one prints a `?` line of
  // its own. MEASURED on 2026-12-09: when EVERY statement landed in one of
  // them the gate still signed off with
  // `✓ 1 statement(s), 0 mutant(s): 0 caught, 0 survived`, and the cheapest
  // way to see it is an ordinary UI statement ("the page shows a heading"),
  // which matches no defect class in the catalogue. A repository adopting this
  // gate on such specs would read a tick from the relevance gate forever.
  //
  // It is CANNOT RUN and not a failure, because nothing here is the author's
  // fault and the gate's card forbids it to fail for a survivor, let alone for
  // the absence of one. The precedent is two steps up the same funnel: an
  // empty catalogue (`MU00`) and a repository with no test files (`MU03`) both
  // exit 2 for exactly this reason — nothing to ask is not an answer.
  //
  // PLANTED, not measured — and the first version of this check read
  // `totals.total === 0`, which is the measured count. The probe set caught it
  // in one run: a statement whose two mutants were planted and left unmeasured
  // by the budget would have been reported as "not one mutant was planted",
  // which is false and hides the one note that explains the run.
  //
  // A NOTE UNTIL 0.5.0, and that was `release-check`'s call rather than mine:
  // `RL10` refused it at 0.4.0 the moment the rule was written — "a check being
  // added to a gate somebody already runs fails their build the moment they
  // take the upgrade". The refusal is obeyed, as RD03's was. What changes
  // today is what the output SAYS, which is the half that misleads a reader;
  // the exit code follows in 0.5.0, and `rules: { harden: ['MU05'] }` brings
  // it forward for anybody who wants it now.
  if (results.length > 0 && !results.some((r) => (r.planted ?? 0) > 0)) {
    const by = new Map();
    for (const r of results) {
      const why = r.state === 'measured'
        ? 'reached a subject and matched no region any class could mutate'
        : (r.why ?? `state ${r.state}, with no reason recorded — a defect in this gate`);
      by.set(why, (by.get(why) ?? 0) + 1);
    }
    const hard = levelOf('MU05', hardenFrom(config)) === 'fail';
    return {
      status: hard ? EXIT.CANNOT_RUN : (failed ? EXIT.FAIL : EXIT.OK),
      findings: [...graded, {
        code: 'MU05',
        level: hard ? 'cannot-run' : 'note',
        path: null,
        line: null,
        message: `${results.length} statement(s) were selected and not one mutant was planted, so `
          + 'the relevance of their tests was not measured. A tick over zero mutants reads as '
          + 'though it had been:\n'
          + [...by.entries()].sort((a, b) => b[1] - a[1])
            .map(([why, n]) => `           ${n} × ${why}`).join('\n')
          + (hard ? '' : '\n           A NOTE until 0.5.0, when it becomes CANNOT RUN. '
            + '`rules: { harden: [\'MU05\'] }` refuses this run today.'),
      }],
      notes,
      results,
      totals,
      nothingPlanted: true,
      statements: results.length,
      wallMs: Date.now() - started,
      failOnSurvivor: config.mutants.failOnSurvivor,
    };
  }
  return {
    status: failed ? EXIT.FAIL : EXIT.OK,
    findings: graded,
    notes,
    results,
    totals,
    statements: results.length,
    wallMs: Date.now() - started,
    failOnSurvivor: config.mutants.failOnSurvivor,
  };
}

/** Every spec, or the one asked for. */
function specFiles(config, one) {
  const dir = resolve(config.root, config.specsDir);
  if (one !== null) {
    const abs = resolve(config.root, one);
    return existsSync(abs) ? [{ abs, path: relative(config.root, abs) }] : [];
  }
  if (!existsSync(dir)) return [];
  const ignored = globMatcher(config.ignore);
  return readdirSync(dir)
    .filter((n) => n.endsWith('.md') && !ignored(n))
    .map((n) => ({ abs: join(dir, n), path: relative(config.root, join(dir, n)) }))
    .sort((a, b) => a.path.localeCompare(b.path));
}


/**
 * EVERY citation in the tree, indexed by statement id, in one pass.
 *
 * The first version asked this question per statement, which re-read every
 * test file once per statement. MEASURED on the largest corpus: 3 527
 * statements against 1 236 test files took **581 seconds to plan a run that
 * executes nothing.** Reading each file once and collecting the ids it names
 * is the same answer in one pass.
 *
 * A CASE whose title or enclosing suite carries the id is the best grain: the
 * gate runs that case alone, so a survivor means that case did not notice.
 * Falling back to the whole file is weaker and the report says which grain it
 * used — a file-level survivor still means no test in the file noticed, and a
 * file-level catch could be any test in it.
 *
 * Case grain needs a command that runs one case (`redCheck.runCase`, or
 * `runCase` on the adapter). Without one the finest grain that EXISTS here is
 * the file, and claiming otherwise would be a verdict about something coarser
 * than what was asked — SG-B3's rule.
 */
const STATEMENT_ID_RE = /\bS(\d+[a-z]?)\b/g;

function citationIndex(tests, inv, tc) {
  const index = new Map();
  const add = (id, citation) => {
    if (!index.has(id)) index.set(id, []);
    index.get(id).push(citation);
  };
  for (const file of tests.files) {
    let text;
    try { text = readFileSync(file.abs, 'utf8'); } catch { continue; }
    const ids = new Set([...text.matchAll(STATEMENT_ID_RE)].map((m) => `S${m[1]}`));
    if (ids.size === 0) continue;
    let cases = [];
    if (inv.runCase !== null) {
      try { cases = listCases(text, tc).cases; } catch { cases = []; }
    }
    for (const id of ids) {
      const word = new RegExp(`\\b${id}\\b`);
      const named = cases.filter((c) => word.test(c.title) || c.suites.some((s) => word.test(s)));
      if (named.length > 0) {
        for (const c of named) {
          add(id, { file: file.path, case: c.title, chain: [...c.suites, c.title], line: c.line, grain: 'case' });
        }
      } else {
        add(id, { file: file.path, case: null, chain: null, line: null, grain: 'file' });
      }
    }
  }
  return index;
}

/**
 * The implementation files a citing test reaches, by following its RELATIVE
 * imports.
 *
 * Textual and shallow on purpose: a resolver would need the repository's module
 * configuration, and a test that reaches its subject through a package name or
 * a dependency-injection container cannot be followed at all. That case is
 * reported (`no-subject`) rather than guessed at.
 *
 * `mutants.subjects` IS A FILTER, not a source. It is a glob matcher applied to
 * the targets following already reached, so it can only subtract — and this
 * comment said the opposite for as long as the gate's own `no-subject` message
 * did. Measured on 2026-12-09, on a repository whose statement was cited by a
 * test that imports nothing: `mutants.subjects: ['src/**']`, with `src/pay.mjs`
 * sitting right there, left the verdict byte-identical. With `['nothing/**']`
 * on a test that DOES import its subject relatively, one measurable statement
 * became zero. That is the whole of what the knob does, in both directions.
 *
 * Which is why nothing here resolves a declared path into a subject: picking
 * one of the declared files for a statement would be guessing which the test
 * is about, and this gate reports that case instead of guessing.
 */
/** Describing the mutants of one file for one set of classes is pure, and
 *  statements share both: without this memo the region scan and every
 *  class's regex ran once per statement per file. */
const MUTANT_MEMO = new Map();
const describeMutants = (subject, classes, maxPerClass) => {
  const key = `${subject.path}\u0000${maxPerClass}\u0000${classes.map((c) => c.id).join(',')}`;
  if (!MUTANT_MEMO.has(key)) {
    MUTANT_MEMO.set(key, mutantsFor({
      path: subject.path, text: subject.text, classes, maxPerClass,
    }));
  }
  return MUTANT_MEMO.get(key);
};

const SUBJECT_MEMO = new Map();
const FILE_CACHE = new Map();
const slurp = (abs) => {
  if (!FILE_CACHE.has(abs)) {
    try { FILE_CACHE.set(abs, readFileSync(abs, 'utf8')); } catch { FILE_CACHE.set(abs, null); }
  }
  return FILE_CACHE.get(abs);
};

function subjectsOf(cited, config, mu) {
  // MEMOISED on the citing files, because statements share them: in the
  // largest corpus 1 603 measurable statements are cited by far fewer distinct
  // test files, and following the same imports once per statement was half of
  // a 334-second plan.
  const key = cited.map((c) => c.file).sort().join('\u0000');
  if (SUBJECT_MEMO.has(key)) return SUBJECT_MEMO.get(key);
  const found = subjectsFor(cited, config, mu);
  SUBJECT_MEMO.set(key, found);
  return found;
}

function subjectsFor(cited, config, mu) {
  const seen = new Set();
  const out = [];
  const ignored = globMatcher(mu.ignore);
  const declared = mu.subjects.length > 0 ? globMatcher(mu.subjects) : null;
  const cls = classifier(config.testFiles);
  const queue = cited.map((c) => ({ path: c.file, hop: 0 }));
  while (queue.length > 0) {
    const { path, hop } = queue.shift();
    if (hop > mu.hops) continue;
    const abs = resolve(config.root, path);
    const text = slurp(abs);
    if (text === null) continue;
    for (const spec of importsOf(text)) {
      const target = resolveImport(abs, spec, config.root);
      if (target === null || seen.has(target.path)) continue;
      seen.add(target.path);
      if (ignored(target.path)) continue;
      if (declared !== null && !declared(target.path)) {
        queue.push({ path: target.path, hop: hop + 1 });
        continue;
      }
      const form = cls.classify(target.path).form;
      if (form === 'test' || form === 'support' || form === 'snapshot') continue;
      const body = slurp(target.abs);
      if (body === null) continue;
      out.push({ path: target.path, abs: target.abs, text: body });
      queue.push({ path: target.path, hop: hop + 1 });
    }
  }
  return out;
}

const IMPORT_RE = /(?:import|export)[\s\S]{0,200}?from\s*['"]([^'"]+)['"]|\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

function importsOf(text) {
  const out = [];
  for (const m of String(text).matchAll(IMPORT_RE)) {
    const spec = m[1] ?? m[2] ?? m[3];
    if (spec && spec.startsWith('.')) out.push(spec);
  }
  return [...new Set(out)];
}

const EXTENSIONS = ['', '.ts', '.tsx', '.mts', '.mjs', '.js', '.jsx', '.cjs'];

function resolveImport(fromAbs, spec, root) {
  const base = resolve(dirname(fromAbs), spec.replace(/\.js$/, ''));
  for (const ext of EXTENSIONS) {
    for (const candidate of [`${base}${ext}`, join(base, `index${ext}`)]) {
      if (ext === '' && !existsSync(candidate)) continue;
      if (!existsSync(candidate)) continue;
      if (!statSync(candidate).isFile()) continue;
      const path = relative(root, candidate).split('\\').join('/');
      if (path.startsWith('..')) return null;
      return { path, abs: candidate };
    }
  }
  return null;
}

/** Place a file in the worktree as it is HERE: the working tree is the
 *  subject, and the worktree is only where it is safe to break it. */
function place(tree, root, path) {
  const from = resolve(root, path);
  const to = join(tree.dir, path);
  if (!existsSync(from)) return;
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
}

function prepare(cwd, inv, rc) {
  if (inv.prepare === null) return null;
  const res = spawnSync(inv.prepare, {
    cwd, shell: true, encoding: 'utf8', timeout: rc.timeoutMs, maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, CI: '1', FORCE_COLOR: '0', NO_COLOR: '1' },
  });
  if (res.status === 0) return null;
  return `adapter '${inv.id}' could not prepare the worktree — \`${inv.prepare}\` exited `
    + `${res.error ? res.error.code : res.status}. Nothing was mutated and nothing was measured`;
}

/** RULE 1: green before anything is planted. */
function measureBaseline(tree, cited, config, inv) {
  for (const c of cited) {
    place(tree, config.root, c.file);
    const run = runCited(tree.dir, c, config.redCheck, inv);
    const verdict = invocationFault(run, inv) ?? classifyRun(run, config.redCheck);
    if (verdict.verdict !== 'green') {
      return {
        why: `${c.file} is not green before anything was planted (${verdict.verdict}: `
          + `${verdict.why ?? 'no reason given'}). Every mutant would read as caught, so nothing `
          + 'here is measured — a broken baseline is how a mutation run proves nothing while '
          + 'looking thorough',
      };
    }
  }
  return { why: null };
}

function runCited(cwd, c, rc, inv) {
  const command = (c.grain === 'case' && inv.runCase !== null ? inv.runCase : inv.runFile)
    .replaceAll('{file}', c.file)
    .replaceAll('{caseTitle}', quote(escapeRe(c.case ?? '')))
    .replaceAll('{case}', quote(escapeRe((c.chain ?? [c.case ?? '']).join(rc.caseSeparator))));
  const res = spawnSync(command, {
    cwd, shell: true, encoding: 'utf8', timeout: rc.timeoutMs, maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, CI: '1', FORCE_COLOR: '0', NO_COLOR: '1', SPECGATE_MUTANTS: '1' },
  });
  return {
    status: res.status,
    out: `${res.stdout ?? ''}${res.stderr ?? ''}`,
    timedOut: res.error?.code === 'ETIMEDOUT' || res.signal === 'SIGTERM',
    spawnError: res.error && res.error.code !== 'ETIMEDOUT' ? String(res.error.message) : null,
  };
}

const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const quote = (s) => `'${String(s).replaceAll("'", `'\\''`)}'`;

/** One mutant: plant, check it still parses, ask the citing test, put it back. */
function runMutant(tree, m, cited, config, inv, subjects) {
  const at = join(tree.dir, m.path);
  const original = subjects.find((s) => s.path === m.path)?.text ?? null;
  if (original === null) {
    return { ...m, verdict: 'not-measured', why: 'the subject file could not be read back' };
  }
  mkdirSync(dirname(at), { recursive: true });
  writeFileSync(at, applyMutant(original, m));
  try {
    // RULE 3's other half: a mutant that does not parse fails every test and
    // would read as the strongest verdict there is. Checked where it can be —
    // the check exists for JavaScript and not for TypeScript, and the report
    // says which was checked rather than implying both.
    const checkable = /\.(mjs|cjs|js)$/.test(m.path);
    if (checkable) {
      const check = spawnSync(process.execPath, ['--check', at], { encoding: 'utf8', timeout: 20_000 });
      if (check.status !== 0) {
        return {
          ...m, matched: undefined, verdict: 'not-measured', syntax: false,
          why: 'the mutant does not parse, so it was never run — a mutant that breaks the file '
            + 'fails every test and reads as the strongest verdict there is',
        };
      }
    }
    // EVERY citing test, not the first one: a mutant has survived only if
    // NONE of them noticed, and the first catch is enough to stop asking. A
    // runner that asked one of three citations would report a survivor whose
    // defect the second test catches.
    let measuredOne = null;
    for (const c of cited) {
      const run = runCited(tree.dir, c, config.redCheck, inv);
      const classified = invocationFault(run, inv) ?? classifyRun(run, config.redCheck);
      const titleSeen = c.grain !== 'case' || run.out.includes(c.case ?? '');
      const v = verdictOf(classified, { titleSeen });
      if (v.verdict === 'caught-assertion' || v.verdict === 'caught-crash') {
        return {
          ...m, matched: undefined, verdict: v.verdict, syntax: checkable ? true : null,
          why: v.why, why2: null, cited: c.file, case: c.case, grain: c.grain,
        };
      }
      if (v.verdict === 'survived') {
        measuredOne = {
          ...m, matched: undefined, verdict: 'survived', syntax: checkable ? true : null,
          why: v.why, why2: `What it imitates: ${m.why}`,
          cited: c.file, case: c.case, grain: c.grain,
        };
        continue;
      }
      if (measuredOne === null) {
        measuredOne = {
          ...m, matched: undefined, verdict: 'not-measured', syntax: checkable ? true : null,
          why: v.why, why2: null, cited: c.file, case: c.case, grain: c.grain,
        };
      }
    }
    return measuredOne ?? {
      ...m, matched: undefined, verdict: 'not-measured', syntax: checkable ? true : null,
      why: 'no citing test could be run', why2: null,
    };
  } finally {
    if (original !== null) writeFileSync(at, original);
  }
}

function cannotRun(code, message) {
  return {
    status: EXIT.CANNOT_RUN,
    findings: [{ code, level: 'cannot-run', path: null, line: null, message }],
    notes: [], results: [], totals: summarise([]), statements: 0, wallMs: 0, failOnSurvivor: false,
  };
}

export function render(result, { json = false } = {}) {
  if (json) return JSON.stringify({ ...result, version: VERSION }, null, 2);
  const out = [];
  // A CANNOT RUN WITH ROWS STILL PRINTS THEM. `MU05` is the one cannot-run
  // this gate reaches with a result per statement, and each of those rows
  // carries the reason that statement was not measured — which is the only
  // thing a reader can act on. The early return is for the cannot-runs that
  // happen before any statement was looked at.
  if (result.status === EXIT.CANNOT_RUN && (result.results ?? []).length === 0) {
    out.push(`[${NAME}] ? ${result.findings[0].code}  CANNOT RUN — ${result.findings[0].message}`);
    return withVersion(out);
  }
  if (result.plan !== undefined) {
    const rows = result.plan;
    const measurable = rows.filter((r) => r.mutants > 0);
    const byKind = new Map();
    for (const r of rows) for (const k of r.kinds) byKind.set(k.kind, (byKind.get(k.kind) ?? 0) + 1);
    out.push(`[${NAME}] PLAN — nothing was run.`);
    out.push(`[${NAME}]   ${rows.length} statement(s): `
      + `${rows.filter((r) => r.kinds.length === 0).length} match no defect class, `
      + `${rows.filter((r) => r.kinds.length > 0 && r.citations === 0).length} are cited by no test, `
      + `${rows.filter((r) => r.kinds.length > 0 && r.citations > 0 && r.subjects === 0).length} `
      + 'reach no implementation file this gate can follow');
    out.push(`[${NAME}]   by kind: ${[...byKind.entries()].sort((a, b) => b[1] - a[1])
      .map(([k, n]) => `${k} ${n}`).join(' · ') || '(none)'}`);
    const total = measurable.reduce((n, r) => n + r.mutants, 0);
    const capped = rows.reduce((n, r) => n + r.capped, 0);
    out.push(`[${NAME}]   ${measurable.length} statement(s) measurable, ${total} mutant(s)`
      + `${capped > 0 ? `, and ${capped} more that the per-statement cap would leave unmeasured` : ''}`);
    out.push(`[${NAME}]   ONE MUTANT IS ONE RUN of the citing test. The cost is that number times `
      + 'your suite\'s own per-file time — measure it before turning this on.');
    return withVersion(out);
  }
  for (const r of result.results) {
    const kinds = r.kinds.map((k) => `${k.kind} (matched "${k.matched[0]}")`).join(', ');
    if (r.state !== 'measured') {
      out.push(`[${NAME}] ? ${r.id}  not measured — ${r.why}`);
      continue;
    }
    const s = summarise(r.mutants);
    const caught = r.mutants.filter((m) => m.verdict.startsWith('caught'));
    out.push(`[${NAME}] ${s.survived > 0 ? '✗' : '✓'} ${r.id}  ${kinds} — `
      + `${s.caught} caught (${s.caughtByAssertion} by an assertion), ${s.survived} survived`
      + `${s.notMeasured > 0 ? `, ${s.notMeasured} not measured` : ''}`
      + `${r.skipped > 0 ? `, ${r.skipped} skipped` : ''}`
      // The classes that WERE caught, by name. A count alone cannot be read
      // back: a probe asserting that a declared class was planted had nothing
      // in the output to assert on, which is also what a reader has.
      + `${caught.length > 0 ? ` — ${[...new Set(caught.map((m) => m.classId))].join(', ')}` : ''}`);
    // THREE of the four verdicts earn a line of their own, and only a clean
    // assertion catch is silent — because it is the only one that needs
    // nothing from the reader:
    //
    //   not measured  a count with no cause behind it is what this framework
    //                 refuses everywhere else, so the reason is printed.
    //   caught by a crash  a half-result worth reading: the test notices
    //                 something and does not assert the behaviour.
    for (const m of r.mutants.filter((x) => x.verdict === 'not-measured')) {
      out.push(`[${NAME}]   ? ${m.path}:${m.line}  ${m.classId} not measured — ${m.why}`);
    }
    for (const m of r.mutants.filter((x) => x.verdict === 'caught-crash')) {
      out.push(`[${NAME}]   ~ ${m.path}:${m.line}  ${m.classId} caught by a crash — ${m.why}`);
    }
  }
  for (const f of result.findings) {
    // A finding with no SITE is about the run, not about a line, and
    // `✗ null:null` is what printing it like a survivor produced. The mark
    // comes from `markOf` rather than from a word comparison, so a note never
    // prints `✗` over an exit code of 0.
    const mk = f.level === 'cannot-run' ? '?' : markOf(f.level);
    out.push(f.path === null
      ? `[${NAME}]   ${mk} ${f.code}  ${f.level === 'cannot-run' ? 'CANNOT RUN — ' : ''}${f.message}`
      : `[${NAME}]   ${mk} ${f.path}:${f.line}  ${f.code}  ${f.message}`);
  }
  for (const n of result.notes) out.push(`[${NAME}]   note: ${n}`);
  const t = result.totals;
  // The statements that reached no mutant, ON THE SUMMARY LINE. Their reasons
  // are printed above, one `?` row each, but the last line is what a CI log
  // and a reader scanning for a mark actually carry away — and `✓ 12
  // statement(s), 4 mutant(s)` says nothing about the eight that were never
  // asked anything.
  const silent = (result.results ?? []).filter((r) => (r.planted ?? 0) === 0).length;
  // AND NOT `✓` FOR A RUN THAT PLANTED NOTHING, whatever the exit code. While
  // MU05 is a note the status is still 0, and the mark is the only thing on
  // this line that a reader takes as the verdict.
  const mark = result.status === EXIT.CANNOT_RUN
    ? '?'
    : result.status === EXIT.OK
      ? (t.survived > 0 || result.nothingPlanted === true ? '!' : '✓')
      : '✗';
  out.push(`[${NAME}] ${mark} `
    + `${result.statements} statement(s), ${t.total} mutant(s): ${t.caught} caught, `
    + `${t.survived} survived, ${t.notMeasured} not measured`
    + `${silent > 0 ? `, and ${silent} statement(s) reached no mutant at all` : ''}`
    + ` — ${(result.wallMs / 1000).toFixed(1)} s`
    + `${t.survived > 0 && !result.failOnSurvivor ? '. REPORTED, NOT FAILED (mutants.failOnSurvivor)' : ''}`
    + `${result.nothingPlanted === true ? '. NOTHING WAS MEASURED (MU05)' : ''}`);
  return withVersion(out);
}

function isMain() {
  if (process.argv[1] === undefined) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

export const ARGV = {
  flags: ['json', 'plan', 'touched'],
  options: ['config', 'root', 'spec', 'statement', 'budget', 'base'],
};

export function optionsFrom(parsed) {
  return {
    configPath: parsed.options.config ?? null,
    root: parsed.options.root ?? null,
    spec: parsed.options.spec ?? null,
    statement: parsed.options.statement ?? null,
    budgetSeconds: parsed.options.budget === undefined ? null : Number(parsed.options.budget),
    plan: parsed.flags.plan === true,
    touched: parsed.flags.touched === true,
    base: parsed.options.base ?? null,
  };
}

if (isMain()) {
  let argv;
  try {
    argv = parseArgv(process.argv.slice(2), ARGV);
  } catch (err) {
    if (!(err instanceof ArgvError)) throw err;
    process.stderr.write(`[${NAME}] ? MU00  CANNOT RUN — ${err.message}\n`);
    process.exit(EXIT.CANNOT_RUN);
  }
  const result = await mutants(optionsFrom(argv));
  say(`${render(result, { json: argv.flags.json === true })}\n`, result.status);
}
