/**
 * probes/mutants.mjs — the relevance gate, probed.
 *
 * Every probe here runs a REAL `node --test` against a real git repository,
 * because this gate's whole claim is about what a test run does, and a stub
 * runner would prove only that the stub agrees with itself. That makes this one
 * of the two dearest packs in the set, and the cost is the subject of the
 * card's fourth bullet.
 *
 * The pair that matters is `caught` and `survived` on the SAME fixture, with
 * one line of the test changed: a test that asserts the lock catches the mutant
 * that deletes it, and a test that asserts the return value does not. That
 * second one is W1's recorded defect, reproduced in eight lines.
 */

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { KINDS, CATALOGUE, kindsOf, mutantsFor } from '../_core.mjs';
import {
  scratch, gitScratch, runGate, runGateViaSymlink, assertStatus, assertOut, assertNotOut,
  ProbeFailure,
} from './_harness.mjs';

const OK = 0;
const FAIL = 1;
const CANNOT_RUN = 2;

const GATE = 'mutants';

const CONFIG = {
  ticketPrefixes: ['DEMO'],
  redCheck: { run: 'node --test {file}' },
  testFiles: { test: ['.test.mjs'] },
};

const SPEC = `---
id: DEMO-1
kind: feature
---

## Statements

- **S1 — the payment path takes a row lock on the wallet before it reads the balance**

## Acceptance criteria

| criterion | statements |
|---|---|
| AC1 | S1 |

## Open questions

- **Q1 — is one answered question enough?**
  - **Answer:** yes, and this line is what makes it answered.
`;

const SUBJECT = `export const WALLET_QUERY = 'select balance from wallet where id = $1 for update';

export function pay(db, id, amount) {
  const row = db.query(WALLET_QUERY, [id]);
  if (row.balance < amount) throw new Error('insufficient');
  return { ok: true };
}
`;

/** A test that asserts the LOCK — it must notice the mutant. */
const TEST_RELEVANT = `import { test } from 'node:test';
import assert from 'node:assert';
import { WALLET_QUERY } from '../src/pay.mjs';

test('S1 the wallet read takes a row lock', () => {
  assert.match(WALLET_QUERY, /for update/i);
});
`;

/** A test that cites S1 and asserts something else. W1's recorded defect. */
const TEST_VACUOUS = `import { test } from 'node:test';
import assert from 'node:assert';
import { pay } from '../src/pay.mjs';

test('S1 the wallet read takes a row lock', () => {
  const db = { query: () => ({ balance: 10 }) };
  assert.equal(pay(db, 1, 5).ok, true);
});
`;

// ── SG-D9: the two defects reported from wave 0, as fixtures ──────────────
//
// Neither of them is about a MECHANISM, which is why the first five kinds
// cannot express them: there is no clause to remove. The question is whether
// the output depends on an input at all.

/** A step rate that is configured, threaded through, and read by nothing. */
const SPEC_INFLUENCE = `---
id: DEMO-1
kind: feature
---

## Statements

- **S1 — the distance moved is derived from the configured step rate and the speed**

## Acceptance criteria

| criterion | statements |
|---|---|
| AC1 | S1 |

## Open questions

- **Q1 — is one answered question enough?**
  - **Answer:** yes, and this line is what makes it answered.
`;

const SUBJECT_INFLUENCE = `export const fixedStepSeconds = 0.02;

export function moved(speed, steps) {
  return speed * steps * fixedStepSeconds;
}
`;

/** Pins the RELATIONSHIP: both mutants change the answer, so both die. */
const TEST_INFLUENCE_RELEVANT = `import { test } from 'node:test';
import assert from 'node:assert';
import { moved } from '../src/pay.mjs';

test('S1 the distance is derived from the step rate and the speed', () => {
  assert.equal(moved(10, 5), 1);
  assert.equal(moved(20, 5), 2);
});
`;

/** The recorded shape: a type, not a relationship. Nothing can tell. */
const TEST_INFLUENCE_VACUOUS = `import { test } from 'node:test';
import assert from 'node:assert';
import { moved } from '../src/pay.mjs';

test('S1 the distance is derived from the configured step rate', () => {
  assert.equal(typeof moved(10, 5), 'number');
});
`;

const repo = ({ config = {}, test = TEST_VACUOUS, subject = SUBJECT, spec = SPEC, files = {} } = {}) =>
  gitScratch({
    config: { ...CONFIG, ...config },
    specs: { 'DEMO-1.md': spec },
    files: { 'src/pay.mjs': subject, 'test/pay.test.mjs': test, ...files },
  });

/** A repository where every statement is selected, cited, green — and nothing
 *  can be planted for it, because its words name no mechanism. MU05's fixture,
 *  shared by the note probe and the hardened one so the two cannot drift. */
const nothingToPlant = (config = {}) => repo({
  config,
  spec: SPEC.replace(
    '- **S1 — the payment path takes a row lock on the wallet before it reads the balance**',
    '- **S1 — the page shows a heading**',
  ),
  test: `import { test } from 'node:test';\nimport assert from 'node:assert';\nimport { pay } from '../src/pay.mjs';\n\ntest('S1 the page shows a heading', () => {\n  assert.equal(typeof pay, 'function');\n});\n`,
});

export const probes = [
  {
    id: 'the-influence-vocabulary-refuses-an-independence-claim',
    name: 'SG-D9: a statement saying the output does NOT depend on X must not ask for these mutants',
    run() {
      const yes = [
        'the distance is derived from the configured step rate',
        'the fee depends on the market',
        'the order of rows is determined by the seed',
        'the badge reflects the state of the offer',
        'load more respects the applied filters',
      ];
      const no = [
        // MEASURED over four corpora: 83 statements of this shape. For them a
        // surviving mutant is CORRECT behaviour, so selecting them would
        // manufacture holes that are not there.
        'the result is the same regardless of the site language',
        'whatever the order of the two calls, one row is written',
        'the verdict is independent of the machine it ran on',
        'a provider failure does not change the stored code',
        'the sort alone ignores the filter parameters',
        // And the two shapes that match most prose in any corpus.
        'for each offer the response carries a sellerNotes field',
        'the price is shown per book',
      ];
      for (const text of yes) {
        if (!kindsOf(text).some((k) => k.kind === 'influence')) {
          throw new ProbeFailure(`a dependence claim was not selected: ${JSON.stringify(text)}`);
        }
      }
      for (const text of no) {
        const picked = kindsOf(text).filter((k) => k.kind === 'influence');
        if (picked.length > 0) {
          throw new ProbeFailure(
            `an independence claim asked for influence mutants: ${JSON.stringify(text)} `
            + `— matched ${JSON.stringify(picked[0].matched)}`,
          );
        }
      }
      if (!KINDS.includes('influence')) throw new ProbeFailure('the kind must be selectable at all');
    },
  },
  {
    id: 'a-configured-value-is-a-named-one-and-keeps-its-width',
    name: 'the class picks what somebody chose, not the first number in the file',
    run() {
      const classes = CATALOGUE.filter((c) => c.kind === 'influence');
      const src = 'const fixedStepSeconds = 0.02;\n'
        + 'const port = 8080;\n'
        + 'const o = { timeoutMs: 500 };\n'
        + 'for (let i = 0; i < 12; i += 1) { xs[12] = i; }\n'
        + 'if (code === 404) return;\n'
        + 'const scaled = speed * steps;\n'
        // `+` is deliberately NOT in the operand class, and this line is why:
        // over strings it is concatenation, so dropping an operand makes a
        // test fail because half a message went missing — a death that says
        // nothing about dependence. Found by mutation: widening the class to
        // `[*/+]` survived a fixture that had no `+` in it.
        + 'const greeting = hello + name;\n';
      const planned = mutantsFor({ path: 'x.mjs', text: src, classes, maxPerClass: 99 });
      const pairs = planned.map((p) => `${p.before} → ${p.after}`);
      // What it must pick: three named values and one dropped operand.
      for (const want of [
        'fixedStepSeconds = 0.02 → fixedStepSeconds = 0.03',   // the width is kept, not 0.3
        'port = 8080 → port = 8081',
        'timeoutMs: 500 → timeoutMs: 501',
        'speed * steps → speed',
      ]) {
        if (!pairs.includes(want)) throw new ProbeFailure(`missing: ${want}\n got ${JSON.stringify(pairs)}`);
      }
      // What it must NOT pick, and each one is a measured false positive of an
      // earlier version of this regex.
      for (const unwanted of ['xs[12]', 'i = 0', '404', 'i < 12', 'hello + name']) {
        if (pairs.some((p) => p.includes(unwanted))) {
          throw new ProbeFailure(`a site this class must not touch was mutated: ${unwanted}`);
        }
      }
      if (pairs.length !== 4) throw new ProbeFailure(`exactly four sites here: ${JSON.stringify(pairs)}`);
    },
  },
  {
    id: 'a-dead-parameter-is-a-surviving-mutant',
    name: 'SG-D9: the defect reported from wave 0, which no mechanism class can express',
    run() {
      // The vacuous test asserts a TYPE. Both influence mutants — the step
      // rate perturbed and an operand dropped — leave it green, which is what
      // "three tunnels of four passed with the value dead" looked like.
      const s = repo({
        spec: SPEC_INFLUENCE, subject: SUBJECT_INFLUENCE, test: TEST_INFLUENCE_VACUOUS,
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'the gate reports and does not fail by default');
        assertOut(res, 'influence', 'the kind was read from the statement');
        assertOut(res, 'survived', 'and the mutants survived a test that pins a type');
        assertOut(res, 'configured-value-perturbed', 'naming the class');
        assertOut(res, 'derived from', 'and the words that selected the statement');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-test-that-pins-the-relationship-kills-both-influence-mutants',
    name: 'the same subject, with a test that is about the dependence',
    run() {
      const s = repo({
        spec: SPEC_INFLUENCE, subject: SUBJECT_INFLUENCE, test: TEST_INFLUENCE_RELEVANT,
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'a relevant test');
        assertOut(res, 'caught', 'both mutants die');
        assertOut(res, '0 survived', 'and nothing is reported as a hole');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'baseline',
    baseline: true,
    name: 'a test that asserts the behaviour catches the mutant, by an assertion',
    run() {
      const s = repo({ test: TEST_RELEVANT });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'baseline');
        assertOut(res, 'caught', 'baseline — the mutant was not caught');
        assertOut(res, 'by an assertion', 'baseline — the catch was not attributed to an assertion');
        assertOut(res, '0 survived', 'baseline — something survived that should not have');
        assertNotOut(res, 'MU10', 'baseline');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'MU10',
    name: 'W1 ITSELF: the citing test passes with the row lock deleted',
    run() {
      const s = repo({ test: TEST_VACUOUS });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'MU10 — a survivor is reported, not failed');
        assertOut(res, 'MU10', 'MU10');
        assertOut(res, 'for-update-removed', 'MU10 — the defect class was not named');
        assertOut(res, 'src/pay.mjs:1', 'MU10 — the mutant was not located');
        assertOut(res, 'the test passed with the defect in place', 'MU10 — the verdict was not stated');
        assertOut(res, '221 of 221', 'MU10 — the class did not say what it imitates');
        assertOut(res, 'REPORTED, NOT FAILED', 'MU10 — the advisory state was not stated');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'failOnSurvivor',
    name: 'the same survivor fails the gate when the repository asks it to',
    run() {
      const s = repo({ test: TEST_VACUOUS, config: { mutants: { failOnSurvivor: true } } });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, FAIL, 'failOnSurvivor');
        assertOut(res, 'MU10', 'failOnSurvivor');
        assertNotOut(res, 'REPORTED, NOT FAILED', 'failOnSurvivor — it still claims to be advisory');
      } finally { s.cleanup(); }
    },
  },

  // ── the five rules ───────────────────────────────────────────────────────
  {
    id: 'baseline-not-green',
    name: 'RULE 1: a citing test that is red before anything is planted measures nothing',
    run() {
      const s = repo({
        test: `${TEST_VACUOUS}\ntest('S1 and this one is broken', () => { throw new Error('boom'); });\n`,
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'baseline-not-green');
        assertOut(res, 'not measured', 'baseline-not-green');
        assertOut(res, 'not green before anything was planted', 'baseline-not-green — the reason was not named');
        assertOut(res, 'broken baseline', 'baseline-not-green — the consequence was not stated');
        assertOut(res, '0 mutant(s)', 'baseline-not-green — mutants were run against a red baseline');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'filter-selected-nothing',
    name: 'RULE 2: a case filter that selects nothing is not a survivor',
    run() {
      const s = repo({
        test: TEST_VACUOUS,
        config: {
          redCheck: {
            run: 'node --test {file}',
            // A per-case command whose filter can never match, while still
            // carrying `{caseTitle}` — the config refuses a template without
            // it, for its own good reason. The run exits 0 and the case's
            // title is nowhere in the output, which is exactly what "the test
            // did not notice" looks like.
            runCase: 'node --test --test-name-pattern=ZZ{caseTitle}ZZ {file}',
          },
        },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'filter-selected-nothing');
        assertOut(res, 'not measured', 'filter-selected-nothing');
        assertOut(res, 'filter selected nothing', 'filter-selected-nothing — the reason was not named');
        assertNotOut(res, 'MU10', 'filter-selected-nothing — a filter typo was reported as a hole in the tests');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'syntax-broken-mutant',
    name: 'RULE 3: a mutant that does not parse is never run and never counted as caught',
    run() {
      const s = repo({
        test: TEST_RELEVANT,
        config: {
          mutants: {
            builtIn: false,
            classes: [{
              id: 'breaks-the-file',
              kind: 'locking',
              in: 'code',
              find: 'export const',
              replace: 'export export const',
              why: 'a class that cannot keep the file parseable, which is the trap this rule is for',
            }],
          },
        },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'syntax-broken-mutant');
        assertOut(res, 'does not parse', 'syntax-broken-mutant — the refusal was not named');
        assertOut(res, '0 caught', 'syntax-broken-mutant — a broken file was counted as caught');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'comment-is-not-code',
    name: 'a defect class does not fire inside a comment',
    run() {
      // THREE things this fixture has to get right, and a mutation found two
      // of them wrong in the first two versions:
      //
      //  1. the class is `in: 'any'`, or the region check refuses the comment
      //     anyway and the comment rule is never exercised;
      //  2. the citing test must be GREEN against this subject, or the
      //     baseline rule stops the run and "0 mutants" means "nothing ran";
      //  3. the only occurrence of the pattern is in the comment.
      const s = repo({
        test: `import { test } from 'node:test';\nimport assert from 'node:assert';\nimport { pay } from '../src/pay.mjs';\n\ntest('S1 the wallet read takes a row lock', () => {\n  assert.equal(pay().ok, true);\n});\n`,
        subject: `// the wallet read uses select ... for update, which is the lock\nexport const WALLET_QUERY = 'select balance from wallet';\n\nexport function pay() { return { ok: true }; }\n`,
        config: {
          mutants: {
            builtIn: false,
            classes: [{
              id: 'lock-hint-removed',
              kind: 'locking',
              in: 'any',
              find: 'for update',
              replace: '',
              why: 'a class that matches anywhere, so only the comment rule keeps it off prose',
            }],
          },
        },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'comment-is-not-code');
        // `? S1` is how an unmeasured statement renders. The looser needle
        // ("not measured") also matches the tail's own `0 not measured`, which
        // is in every run — a needle that always matches asserts nothing.
        assertNotOut(res, '? S1',
          'comment-is-not-code — the statement was not measured at all, so "0 mutants" says '
          + 'nothing about comments');
        assertOut(res, '0 mutant(s)', 'comment-is-not-code — prose was mutated');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'no-op-is-not-a-mutant',
    name: 'a replacement that changes nothing is not a mutant',
    run() {
      const s = repo({
        test: TEST_RELEVANT,
        config: {
          mutants: {
            builtIn: false,
            classes: [{
              id: 'changes-nothing',
              kind: 'locking',
              in: 'code',
              find: 'balance',
              replace: 'balance',
              why: 'a class whose replacement equals its match, which would survive everything',
            }],
          },
        },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'no-op-is-not-a-mutant');
        assertOut(res, '0 mutant(s)', 'no-op-is-not-a-mutant — a no-op was planted and survived');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'working-tree-untouched',
    name: 'RULE 4: nothing is mutated where you are working, and the worktree is removed',
    run() {
      const s = repo({ test: TEST_VACUOUS });
      try {
        const before = readFileSync(join(s.dir, 'src/pay.mjs'), 'utf8');
        const res = runGate(s.dir, GATE);
        assertOut(res, 'MU10', 'working-tree-untouched — the fixture did not produce a survivor');
        const after = readFileSync(join(s.dir, 'src/pay.mjs'), 'utf8');
        if (before !== after) {
          throw new ProbeFailure('working-tree-untouched — the subject file was left MUTATED in the '
            + 'working tree. A harness that writes where you work corrupts it the first time it dies');
        }
        const leftovers = existsSync(join(s.dir, '.specgate'))
          ? readdirSync(join(s.dir, '.specgate')).filter((n) => n.startsWith('mutants-'))
          : [];
        if (leftovers.length > 0) {
          throw new ProbeFailure(`working-tree-untouched — ${leftovers.join(', ')} was left behind`);
        }
      } finally { s.cleanup(); }
    },
  },

  {
    id: 'caught-by-a-crash',
    name: 'RULE 3: a mutant noticed only because something threw is NOT an assertion catch',
    run() {
      const s = repo({
        test: TEST_VACUOUS,
        config: {
          mutants: {
            builtIn: false,
            classes: [{
              id: 'query-call-broken',
              kind: 'locking',
              in: 'code',
              find: 'db\\.query\\(',
              replace: 'db.queryMissing(',
              why: 'the call is gone, so the code throws before it reaches anything a test asserts',
            }],
          },
        },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'caught-by-a-crash');
        assertOut(res, '1 caught (0 by an assertion)',
          'caught-by-a-crash — a crash was counted as an assertion catch, which is the one '
          + 'distinction that keeps this from being a score');
        assertOut(res, 'without reaching an assertion', 'caught-by-a-crash — the weakness was not stated');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'every-citation-asked',
    name: 'a mutant has survived only if NO citing test noticed',
    run() {
      // The names decide the order the gate asks in (it sorts), and the
      // VACUOUS one has to be asked first — otherwise a gate that asks only
      // the first citation still catches the mutant and the probe proves
      // nothing. A mutation found exactly that.
      const s = repo({
        test: `import { test } from 'node:test';\nimport assert from 'node:assert';\n\ntest('S1 unused', () => { assert.equal(1, 1); });\n`,
        files: {
          'test/a-vacuous.test.mjs': TEST_VACUOUS,
          'test/b-lock.test.mjs': TEST_RELEVANT,
        },
      });
      try {
        const res = runGate(s.dir, GATE, ['--json']);
        assertStatus(res, OK, 'every-citation-asked');
        const parsed = JSON.parse(res.out);
        const cited = parsed.results[0]?.cited ?? [];
        if (cited.length < 3) {
          throw new ProbeFailure(`every-citation-asked — the fixture gave ${cited.length} `
            + 'citation(s), so the probe has no premise');
        }
        if (!cited[0].file.includes('a-vacuous')) {
          throw new ProbeFailure(`every-citation-asked — the first citation asked is `
            + `${cited[0].file}, so the fixture cannot tell the rules apart`);
        }
        const mutants = parsed.results.flatMap((r) => r.mutants);
        if (mutants.some((m) => m.verdict === 'survived')) {
          throw new ProbeFailure('every-citation-asked — a mutant that a citing test catches was '
            + 'reported as a survivor, so only one citation was asked');
        }
        if (!mutants.some((m) => m.verdict === 'caught-assertion')) {
          throw new ProbeFailure('every-citation-asked — nothing was caught at all');
        }
      } finally { s.cleanup(); }
    },
  },

  // ── reading the statement ────────────────────────────────────────────────
  {
    id: 'kind-names-its-word',
    name: 'the report says which word chose the kind, so a mis-classification is visible',
    run() {
      const s = repo({ test: TEST_RELEVANT });
      try {
        const res = runGate(s.dir, GATE);
        assertOut(res, 'locking (matched "lock")', 'kind-names-its-word');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'unclassified',
    name: 'a statement whose words match no class is not measured, and says so',
    run() {
      const s = repo({
        spec: SPEC.replace(
          '- **S1 — the payment path takes a row lock on the wallet before it reads the balance**',
          '- **S1 — the page shows a title and a cover**',
        ),
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'unclassified');
        assertOut(res, 'not measured', 'unclassified');
        assertOut(res, 'match no defect class', 'unclassified — the reason was not named');
        assertOut(res, 'mutants.vocabulary', 'unclassified — the remedy was not named');
        assertNotOut(res, '✓ S1', 'unclassified — an unmeasured statement read as a pass');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'uncited',
    name: 'a statement no test names cannot be measured, and that is not a pass',
    run() {
      const s = repo({
        test: TEST_RELEVANT.replace('S1 the wallet read takes a row lock', 'it locks the wallet'),
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'uncited');
        assertOut(res, 'no test file names it', 'uncited — the reason was not named');
        assertOut(res, 'not measured', 'uncited');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'case-grain',
    name: 'with a per-case command the finding names the CASE, not just the file',
    run() {
      const s = repo({
        test: TEST_VACUOUS,
        config: {
          redCheck: {
            run: 'node --test {file}',
            runCase: 'node --test --test-name-pattern={caseTitle} {file}',
          },
        },
      });
      try {
        const res = runGate(s.dir, GATE, ['--json']);
        assertStatus(res, OK, 'case-grain');
        const parsed = JSON.parse(res.out);
        const survivors = parsed.results.flatMap((r) => r.mutants).filter((m) => m.verdict === 'survived');
        if (survivors.length === 0) throw new ProbeFailure('case-grain — nothing survived');
        if (survivors[0].grain !== 'case') {
          throw new ProbeFailure(`case-grain — the grain was '${survivors[0].grain}', so the gate `
            + 'measured a whole file while a per-case command was available');
        }
        if (!String(survivors[0].case ?? '').includes('row lock')) {
          throw new ProbeFailure(`case-grain — the case was not named: ${survivors[0].case}`);
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'declared-class',
    name: 'a repository class names its own mechanism and is planted like any other',
    run() {
      const s = repo({
        test: `import { test } from 'node:test';\nimport assert from 'node:assert';\nimport { pay } from '../src/pay.mjs';\n\ntest('S1 the job runs exclusively', () => {\n  assert.equal(pay().exclusive, true);\n});\n`,
        subject: `export function pay() {\n  return runExclusiveJob(() => ({ exclusive: true }));\n}\n\nfunction runExclusiveJob(fn) { return fn(); }\nfunction runJob(fn) { return { ...fn(), exclusive: false }; }\n`,
        config: {
          mutants: {
            builtIn: false,
            classes: [{
              id: 'exclusive-job-weakened',
              kind: 'locking',
              in: 'code',
              find: 'runExclusiveJob\\(\\(\\)',
              replace: 'runJob(()',
              why: 'the cron no longer takes the advisory lock, so two workers run the same job',
            }],
          },
        },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'declared-class');
        assertOut(res, 'exclusive-job-weakened', 'declared-class — the class was not planted');
        assertOut(res, '1 caught', 'declared-class — the test did not notice');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'declared-class-needs-a-why',
    name: 'a class with no readable reason is refused by name',
    run() {
      const s = repo({
        config: {
          mutants: {
            classes: [{ id: 'nameless', kind: 'locking', find: 'x', replace: 'y', why: 'because' }],
          },
        },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, CANNOT_RUN, 'declared-class-needs-a-why');
        assertOut(res, 'nameless', 'declared-class-needs-a-why — the class was not named');
        assertOut(res, 'which real defect', 'declared-class-needs-a-why — the requirement was not stated');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'declared-class-bad-kind',
    name: 'a class whose kind is not a kind can never be selected, and is refused',
    run() {
      const s = repo({
        config: {
          mutants: {
            classes: [{
              id: 'wrong-kind', kind: 'speed', find: 'x', replace: 'y',
              why: 'a kind that no statement can ever ask for, which is a class that never runs',
            }],
          },
        },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, CANNOT_RUN, 'declared-class-bad-kind');
        assertOut(res, 'wrong-kind', 'declared-class-bad-kind');
        assertOut(res, 'never be selected', 'declared-class-bad-kind — the reason was not named');
      } finally { s.cleanup(); }
    },
  },

  // ── the cost, which is the fourth bullet ─────────────────────────────────
  {
    id: 'budget',
    name: 'the budget stops the run where it stands and says what it did not reach',
    run() {
      const s = repo({
        test: `import { test } from 'node:test';\nimport assert from 'node:assert';\nimport { pay } from '../src/pay.mjs';\n\ntest('S1 the wallet read takes a row lock', async () => {\n  await new Promise((r) => setTimeout(r, 2200));\n  const db = { query: () => ({ balance: 10 }) };\n  assert.equal(pay(db, 1, 5).ok, true);\n});\n`,
      });
      try {
        const res = runGate(s.dir, GATE, ['--budget', '1']);
        assertStatus(res, OK, 'budget');
        assertOut(res, 'budget of 1 s ran out', 'budget — the budget did not stop the run');
        assertOut(res, 'skipped', 'budget — what was skipped was not reported');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'cap-per-statement',
    name: 'the per-statement cap is reported as skipped, not silently dropped',
    run() {
      const s = repo({ test: TEST_RELEVANT, config: { mutants: { maxPerStatement: 1 } } });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'cap-per-statement');
        assertOut(res, '1 skipped', 'cap-per-statement — the cap was silent');
      } finally { s.cleanup(); }
    },
  },

  // ── what it refuses to answer ────────────────────────────────────────────
  {
    id: 'MU01',
    name: 'no command that runs a test is CANNOT RUN, not a pass',
    run() {
      const s = repo({ config: { redCheck: { run: null } } });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, CANNOT_RUN, 'MU01');
        assertOut(res, 'MU01', 'MU01');
        assertOut(res, 'no command that runs a test', 'MU01 — the reason was not named');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'MU02',
    name: 'a statement no spec defines is CANNOT RUN, not an empty pass',
    run() {
      const s = repo({ test: TEST_RELEVANT });
      try {
        const res = runGate(s.dir, GATE, ['--statement', 'S99']);
        assertStatus(res, CANNOT_RUN, 'MU02');
        assertOut(res, 'MU02', 'MU02');
        assertOut(res, 'S99', 'MU02 — the statement asked for was not named');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'MU04',
    name: 'no throwaway worktree means nothing is measured, and nothing is mutated',
    run() {
      // No git at all: the gate needs a worktree to mutate in, and the one
      // thing it will not do is fall back to the directory you are working in.
      const s = scratch({
        config: CONFIG,
        specs: { 'DEMO-1.md': SPEC },
        files: { 'src/pay.mjs': SUBJECT, 'test/pay.test.mjs': TEST_VACUOUS },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, CANNOT_RUN, 'MU04');
        assertOut(res, 'MU04', 'MU04');
        assertOut(res, 'never writes into the working tree', 'MU04 — the refusal was not explained');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'MU03',
    name: 'no test files at all is CANNOT RUN',
    run() {
      const s = gitScratch({
        config: { ...CONFIG, testFiles: { test: ['.nothing.mjs'] } },
        specs: { 'DEMO-1.md': SPEC },
        files: { 'src/pay.mjs': SUBJECT, 'test/pay.test.mjs': TEST_VACUOUS },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, CANNOT_RUN, 'MU03');
        assertOut(res, 'MU03', 'MU03');
        assertOut(res, 'nothing cites a statement', 'MU03 — the reason was not named');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'MU00-no-classes',
    name: 'no defect class at all is CANNOT RUN — an empty catalogue measures nothing',
    run() {
      const s = repo({ config: { mutants: { builtIn: false, classes: [] } } });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, CANNOT_RUN, 'MU00-no-classes');
        assertOut(res, 'no defect class to plant', 'MU00-no-classes — the reason was not named');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'no-subject',
    name: 'a test that does not reach its subject by a relative import is reported, not guessed',
    run() {
      const s = repo({
        test: `import { test } from 'node:test';\nimport assert from 'node:assert';\n\ntest('S1 the wallet read takes a row lock', () => {\n  assert.equal(1, 1);\n});\n`,
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'no-subject');
        assertOut(res, 'no implementation file', 'no-subject — the reason was not named');
        // AND THE REMEDY IT NAMES HAS TO BE ONE THAT WORKS. This probe asserted
        // the string `mutants.subjects` for as long as the gate recommended it
        // here, and the setting is a filter over what following found: measured
        // on 2026-12-09, setting it to `src/**` with `src/pay.mjs` in the tree
        // left this verdict byte-identical.
        assertOut(res, 'only narrows what following found',
          'no-subject — the remedy named is the one that cannot work');
        assertNotOut(res, 'needs `mutants.subjects` to name where the code lives',
          'no-subject — the false remedy is back');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-subjects-knob-says-when-it-is-the-reason',
    name: 'a filter that emptied the result names itself and the file it excluded',
    run() {
      // The other direction of the same measurement: this test DOES import its
      // subject relatively, and `mutants.subjects` takes it away. Silent
      // narrowing to zero is what `RC04` refuses one gate over — "a declaration
      // that quietly matches nothing is worse than none".
      const s = repo({ test: TEST_RELEVANT, config: { mutants: { subjects: ['nothing/**'] } } });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'the-subjects-knob-says-when-it-is-the-reason');
        assertOut(res, '`mutants.subjects` is why',
          'the-subjects-knob — the setting is the cause and the gate does not say so');
        assertOut(res, 'src/pay.mjs',
          'the-subjects-knob — the file the filter excluded is not named');
        assertOut(res, 'it cannot add a file',
          'the-subjects-knob — what the setting does is not stated');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'nothing-planted-is-not-a-pass',
    name: 'MU05: a run that planted nothing does not print a tick over zero mutants',
    run() {
      // The CHEAPEST shape of the defect, and the one a repository adopting
      // this gate meets first: an ordinary statement that names no mechanism.
      // No worktree, no runner, no second of cost — and before 2026-12-09 it
      // printed `✓ 1 statement(s), 0 mutant(s): 0 caught, 0 survived`, which is
      // this gate's whole claim made over a run that asked nothing.
      //
      // The EXIT CODE is still 0 here, and that is `release-check`'s call:
      // `RL10` refuses a new refusal on a gate that has shipped, so MU05 is a
      // note until 0.5.0. The probe below asks for the hardened verdict.
      const s = nothingToPlant();
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'nothing-planted-is-not-a-pass');
        assertOut(res, 'MU05', 'nothing-planted — the code was not named');
        assertOut(res, 'not one mutant was planted', 'nothing-planted — the claim was not made');
        assertOut(res, 'NOTHING WAS MEASURED', 'nothing-planted — the summary line does not say so');
        // THE MARK, which is what a reader scanning a log takes as the verdict.
        assertNotOut(res, '✓ 1 statement(s)', 'nothing-planted — the tick is still there');
        // The per-statement rows carry the only thing an author can act on.
        assertOut(res, 'match no defect class', 'nothing-planted — the row was swallowed');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'harden-makes-a-run-that-planted-nothing-cannot-run',
    name: 'MU05 hardened: the same run is CANNOT RUN, not a note',
    run() {
      const s = nothingToPlant({ rules: { harden: ['MU05'] } });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, CANNOT_RUN, 'harden-makes-a-run-that-planted-nothing-cannot-run');
        assertOut(res, 'MU05', 'hardened MU05 — the code was not named');
        assertOut(res, 'CANNOT RUN', 'hardened MU05 — the verdict was not named');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-partly-measured-run-says-how-many-reached-no-mutant',
    name: 'the tick is qualified: a statement nothing was planted for is counted on the last line',
    run() {
      // The CONTROL for MU05 as well as the check: something WAS measured here,
      // so the run passes — and the summary line is the only place a reader
      // scanning a CI log would learn that half of it was never asked anything.
      const s = repo({
        spec: SPEC.replace(
          '| AC1 | S1 |',
          '| AC1 | S1 |\n| AC2 | S2 |',
        ).replace(
          '- **S1 — the payment path takes a row lock on the wallet before it reads the balance**',
          '- **S1 — the payment path takes a row lock on the wallet before it reads the balance**\n'
          + '- **S2 — the page shows a heading**',
        ),
        test: TEST_RELEVANT,
        files: {
          'test/head.test.mjs': `import { test } from 'node:test';\nimport assert from 'node:assert';\n\ntest('S2 the page shows a heading', () => {\n  assert.equal(1, 1);\n});\n`,
        },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'a-partly-measured-run');
        assertOut(res, '2 statement(s), 2 mutant(s)', 'a-partly-measured-run — it measured S1');
        assertOut(res, '1 statement(s) reached no mutant at all',
          'a-partly-measured-run — the unmeasured statement is missing from the summary line');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'symlink',
    name: 'reached through a symlink it still runs and still reports',
    run() {
      const s = repo({ test: TEST_VACUOUS });
      try {
        const res = runGateViaSymlink(s.dir, GATE);
        assertStatus(res, OK, 'symlink');
        assertOut(res, 'MU10', 'symlink — the gate exited without running');
      } finally { s.cleanup(); }
    },
  },
];
