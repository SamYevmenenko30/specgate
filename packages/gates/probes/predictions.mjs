/**
 * Probes for `predictions` (SG-D10, weak spot W13).
 *
 * The arithmetic is pure and four of these drive it directly. EIGHT run the
 * whole gate against a real git repository with a real `node --test`, because
 * the two claims that matter — the case passes at the head, and it did not
 * already pass at the base — are claims about RUNS, and a stub runner would
 * only prove that the stub agrees with itself.
 *
 * The defect each of the end-to-end ones carries was found by running the gate
 * once against a fixture built by hand, and two of them are defects the gate
 * had rather than defects it refuses:
 *
 *   a case ABSENT at the base read as `cannot verify`, which refused the
 *   strongest prediction there is — a reviewer who adds a case has added it to
 *   the branch, so absent is the common answer.
 *   the statement was looked up by passing `TICKET/S4` to a function that
 *   takes a ticket, so every statement was unknown.
 */

import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  parsePredictions, predictionProblems, predictionDecisions, predictionDigest, requiredPaths,
  globMatcher,
} from '../_core.mjs';
import { gitScratch, runGate, assertStatus, assertOut, assertNotOut, ProbeFailure } from './_harness.mjs';

const eq = (got, want, what) => {
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new ProbeFailure(`${what}: got ${a}, want ${b}`);
};

const SPEC = `---
id: DEMO-1
kind: feature
---

## Statements

- **S1 — the other seller's total is unchanged when one offer is removed**

## Acceptance criteria

| criterion | statements |
|---|---|
| AC1 | S1 |

## Open questions

- **Q1 — enough?**
  - **Answer:** yes, and this line is what makes it answered.
`;

const SUBJECT = `export function totals(offers) {
  const by = {};
  for (const o of offers) by[o.seller] = (by[o.seller] ?? 0) + o.price;
  return by;
}
`;

const BASE_TEST = `import { test } from 'node:test';
import assert from 'node:assert';
import { totals } from '../src/money/cart.mjs';

test('S1 two sellers each keep their own total', () => {
  assert.deepEqual(totals([{ seller: 'a', price: 10 }, { seller: 'b', price: 5 }]), { a: 10, b: 5 });
});
`;

/** The reviewer's case: new on the branch, and it holds. */
const REVIEW_CASE = `
test('S1 removing one seller offer leaves the other alone', () => {
  assert.deepEqual(totals([{ seller: 'a', price: 10 }]), { a: 10 });
});
`;

/** The reviewer's case: new, and the behaviour is NOT what they expected. */
const REVIEW_CASE_WRONG = `
test('S1 removing one seller offer leaves the other alone', () => {
  assert.deepEqual(totals([{ seller: 'a', price: 10 }]), { a: 10, b: 0 });
});
`;

const artifact = (rows, { digest = null, extra = '' } = {}) => {
  const head = digest === null ? '' : ` predicts=${digest}`;
  return `<!-- specgate-review head=abcdef1 reviewer=somebody-else${head} -->

## Findings

| severity | file:line | what |
|---|---|---|
| nit | src/money/cart.mjs:2 | the accumulator could be a Map |

## Predictions

| statement | case | expected |
|---|---|---|
${rows.map((r) => `| ${r.statement} | ${r.case} | ${r.expected} |`).join('\n')}
${extra}`;
};

const ROW = {
  statement: 'DEMO-1/S1',
  case: 'S1 removing one seller offer leaves the other alone',
  expected: 'the remaining seller keeps 10 and no other key appears',
};

/**
 * A repository with a base commit and a review branch, and the artifact on
 * disk — the store is a pull request comment and this gate takes a file, which
 * is the scope decision the gate's own header records.
 */
function repo({
  reviewCase = REVIEW_CASE, rows = [ROW], digest = null, extra = '', paths = [],
  touchSubject = false, runCase = 'node --test --test-name-pattern {case} {file}',
} = {}) {
  const s = gitScratch({
    config: {
      ticketPrefixes: ['DEMO'],
      testFiles: { test: ['.test.mjs'] },
      redCheck: { run: 'node --test {file}', runCase },
      predictions: { paths },
    },
    specs: { 'DEMO-1.md': SPEC },
    files: { 'src/money/cart.mjs': SUBJECT, 'test/cart.test.mjs': BASE_TEST },
    branchFiles: {
      'test/cart.test.mjs': `${BASE_TEST}${reviewCase}`,
      ...(touchSubject ? { 'src/money/cart.mjs': `${SUBJECT}
// the branch touched this
` } : {}),
    },
  });
  writeFileSync(join(s.dir, 'review.md'), artifact(rows, { digest, extra }));
  return s;
}

const run = (s, args = []) => runGate(s.dir, 'predictions', ['--artifact', 'review.md', ...args]);

export const probes = [
  {
    id: 'baseline',
    baseline: true,
    name: 'a prediction that holds at the head and did not hold at the base passes',
    run() {
      const s = repo();
      try {
        const res = run(s);
        assertStatus(res, 0, 'a correct, novel prediction');
        assertOut(res, 'pass at the head', 'the head verdict');
        assertOut(res, 'absent at the base', 'and the base one — the case is new on the branch');
        assertOut(res, '1 prediction(s)', 'counted');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-prediction-that-does-not-hold-is-unresolved-not-wrong',
    name: 'the gate refuses a prediction nobody has disposed of, and takes either disposition',
    run() {
      const s = repo({ reviewCase: REVIEW_CASE_WRONG });
      try {
        const res = run(s);
        assertStatus(res, 1, 'the prediction does not hold and nothing says which it is');
        assertOut(res, 'PD04', 'the code');
        assertOut(res, 'wrong-prediction', 'and both dispositions, by name');
        assertOut(res, 'finding', 'the second one');
      } finally { s.cleanup(); }
      // The same branch, with the reviewer saying their model was wrong. That
      // costs the branch nothing — the point was never that a prediction has
      // to be right.
      const owned = repo({
        reviewCase: REVIEW_CASE_WRONG,
        extra: `\n### Prediction: ${ROW.case}\n\n**Decision:** wrong-prediction — I had the empty-seller key backwards.\n`,
      });
      try {
        const res = run(owned);
        assertStatus(res, 0, 'a disposed prediction');
        assertNotOut(res, 'PD04', 'so the refusal is gone');
      } finally { owned.cleanup(); }
    },
  },
  {
    id: 'a-case-that-already-passed-at-the-base-is-a-restatement',
    name: 'the half that makes it a prediction rather than another test',
    run() {
      // The prediction names a case that was there BEFORE the branch, so it
      // describes behaviour somebody else had already built.
      const s = repo({
        // The branch has to change SOMETHING or there is no commit and no
        // merge base: it touches the subject and adds no case, so the
        // prediction can only name one that was already there.
        reviewCase: '',
        touchSubject: true,
        rows: [{ ...ROW, case: 'S1 two sellers each keep their own total' }],
      });
      try {
        const res = run(s);
        assertStatus(res, 1, 'a case that already held at the base');
        assertOut(res, 'PD05', 'the code');
        assertOut(res, 'restatement', 'and the word for it');
        assertOut(res, 'pass at the base', 'with the verdict that proves it');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-body-edited-after-the-run-no-longer-matches-its-marker',
    name: 'pre-registration, as the only part of it a machine can hold',
    run() {
      const s = repo({ digest: 'deadbeefdeadbeef' });
      try {
        const res = run(s);
        assertStatus(res, 1, 'the rows do not hash to the marker');
        assertOut(res, 'PD06', 'the code');
        assertOut(res, 'deadbeefdeadbeef', 'naming what the marker claims');
      } finally { s.cleanup(); }
      // And the digest the gate itself computes is accepted.
      const ok = repo({ digest: predictionDigest([ROW]) });
      try {
        const res = run(ok);
        assertStatus(res, 0, 'the right digest');
        assertNotOut(res, 'PD06', 'and no refusal');
        assertNotOut(res, 'carries no `predicts=` digest', 'nor the note about a missing one');
      } finally { ok.cleanup(); }
    },
  },
  {
    id: 'a-required-path-with-no-prediction-is-refused',
    name: 'the paths where being wrong is expensive are the only ones that demand one',
    run() {
      // `predictions.paths` matches the file the branch changed, and the
      // artifact carries no rows.
      const s = repo({ rows: [], paths: ['test/**'] });
      try {
        const res = run(s);
        assertStatus(res, 1, 'a touched required path and no prediction');
        assertOut(res, 'PD01', 'the code');
        assertOut(res, 'signed', 'and what the artifact proves without one');
      } finally { s.cleanup(); }
      // With no required paths the gate asks nothing, which is the shipped
      // default: requiring one on day one is a quota, and a quota is met with
      // restatements.
      const quiet = repo({ rows: [], paths: [] });
      try {
        const res = run(quiet);
        assertStatus(res, 0, 'no required paths');
        assertOut(res, '0 prediction(s)', 'and it says so rather than passing silently');
      } finally { quiet.cleanup(); }
    },
  },
  {
    id: 'a-prediction-about-nothing-the-corpus-carries-is-refused',
    name: 'the statement and the case each have to exist, and each says which is missing',
    run() {
      // PD02: a statement no spec defines, and a bare id — SG-D3 measured that
      // one naming 143 statements in the largest corpus, which is why a
      // prediction is qualified.
      const unknown = repo({ rows: [{ ...ROW, statement: 'DEMO-1/S9' }] });
      try {
        const res = run(unknown);
        assertStatus(res, 1, 'a statement the spec does not define');
        assertOut(res, 'PD02', 'the code');
        assertOut(res, 'defines no S9', 'naming what is missing');
      } finally { unknown.cleanup(); }
      const bare = repo({ rows: [{ ...ROW, statement: 'S1' }] });
      try {
        const res = run(bare);
        assertStatus(res, 1, 'a bare statement id');
        assertOut(res, 'PD02', 'the same code');
        assertOut(res, '143 statements', 'and the measurement that made it a rule');
      } finally { bare.cleanup(); }
      // PD03: a case nothing at the head is called. The prediction has to name
      // something somebody can run, and the review is where it is added.
      const missing = repo({ rows: [{ ...ROW, case: 'a case nobody wrote' }] });
      try {
        const res = run(missing);
        assertStatus(res, 1, 'a case that does not exist');
        assertOut(res, 'PD03', 'the code');
        assertOut(res, 'a case nobody wrote', 'quoting what it looked for');
      } finally { missing.cleanup(); }
    },
  },
  {
    id: 'cannot-run-is-not-a-pass',
    name: 'no artifact, no runCase and no base are each exit 2 with a reason',
    run() {
      const s = repo();
      try {
        // No artifact: the store is a pull request comment and this gate takes
        // a file, which is the scope decision its own header records.
        const none = runGate(s.dir, 'predictions');
        assertStatus(none, 2, 'no --artifact');
        assertOut(none, 'PD00', 'the code');
        assertOut(none, 'third copy', 'and why it does not read the forge itself');
        const gone = runGate(s.dir, 'predictions', ['--artifact', 'nope.md']);
        assertStatus(gone, 2, 'an artifact that is not there');
        assertOut(gone, 'PD00  CANNOT RUN', 'the same code on that path');
        // A base that resolves to nothing: without one there is no "did this
        // already hold", which is half of what a prediction is.
        const noBase = runGate(s.dir, 'predictions', ['--artifact', 'review.md', '--base', 'no-such-ref']);
        assertStatus(noBase, 2, 'a base that does not resolve');
        assertOut(noBase, 'no fallback', 'and that an explicit base has none');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-filter-that-matched-nothing-is-not-a-prediction-that-held',
    name: 'SG-D1\'s measured case, in this gate: a green run over zero tests',
    run() {
      // FOUND BY MUTATION: dropping the guard that requires the case's own
      // name in the output survived every probe here, because none of them
      // built a runner whose filter misses. `node --test` with a pattern
      // nothing matches exits **0** and reports a passing run — so without the
      // guard "the prediction holds" and "nothing ran" are the same answer,
      // which is the defect SG-D1 recorded and this gate inherits.
      // `{case}` stays in the template, because the config contract refuses a
      // `runCase` without it — a command that ran the whole file for every
      // case would call each verdict that case's. Mangling the pattern around
      // it is the honest way to build a filter that matches nothing.
      const s = repo({ runCase: 'node --test --test-name-pattern zzz{case}zzz {file}' });
      try {
        const res = run(s);
        assertStatus(res, 1, 'a runner whose filter matches nothing');
        assertOut(res, 'PD08', 'is unmeasured, not a pass');
        assertOut(res, 'cannot verify at the head', 'and the verdict says which end');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-table-is-found-by-its-cells-and-a-bad-row-is-reported',
    name: 'an artifact is prose somebody writes by hand, so the parser cannot need an exact heading',
    run() {
      const body = `## whatever somebody called this section

| statement | case | expected |
|---|---|---|
| DEMO-1/S1 | a case | a claim |
| | a case with no statement | |
`;
      const { rows, unreadable } = parsePredictions(body);
      eq(rows.length, 1, 'the readable row');
      eq(rows[0].statement, 'DEMO-1/S1', 'read by the header cells, not by position');
      eq(unreadable.length, 1, 'and the bad one is REPORTED, never skipped');
      const problems = predictionProblems({ rows, unreadable });
      if (!problems.some((p) => p.code === 'PD07')) {
        throw new ProbeFailure(`an unreadable row must be a finding: ${JSON.stringify(problems)}`);
      }
      // A table that is not a predictions table is not read as one.
      const findings = parsePredictions('| severity | file:line | what |\n|---|---|---|\n| nit | a.js:1 | x |\n');
      eq(findings.rows.length, 0, 'a findings table is not a predictions table');
    },
  },
  {
    id: 'the-digest-is-over-the-claim-and-not-over-the-formatting',
    name: 'reformatting a markdown table must not invalidate an artifact; changing a word must',
    run() {
      const a = [{ statement: 'DEMO-1/S1', case: 'a case', expected: 'the total is 10' }];
      const spaced = [{ statement: 'demo-1/s1', case: 'a   case', expected: ' The total is 10 ' }];
      eq(predictionDigest(a), predictionDigest(spaced), 'case and whitespace are not the claim');
      const changed = [{ ...a[0], expected: 'the total is 11' }];
      if (predictionDigest(a) === predictionDigest(changed)) {
        throw new ProbeFailure('a changed expectation must change the digest');
      }
    },
  },
  {
    id: 'a-decision-is-read-under-the-case-it-belongs-to',
    name: 'and a word nobody recognises is not a disposition',
    run() {
      const body = '### Prediction: a case\n\n**Decision:** wrong-prediction — my model was off.\n'
        + '### Prediction: another\n\n**Decision:** maybe — I will look later.\n';
      const out = predictionDecisions(body);
      eq(out.length, 2, 'one per prediction heading');
      eq(out[0].disposition, 'wrong-prediction', 'a known disposition');
      eq(out[0].reason, 'my model was off.', 'with its reason');
      eq(out[1].disposition, null, 'an unknown word is NOT a disposition');
      eq(out[1].word, 'maybe', 'and the word is kept, so the refusal can quote it');
    },
  },
  {
    id: 'only-the-configured-paths-require-a-prediction',
    name: 'the reduction, over the shape `gateChange.paths` already has',
    run() {
      const touched = ['src/money/wallet.ts', 'docs/readme.md', 'src/ui/button.tsx'];
      const paths = ['src/money/**'];
      eq(requiredPaths(touched, { matcher: globMatcher(paths) }), ['src/money/wallet.ts'],
        'one required path');
      // The shipped default, and it needs no guard of its own: `globMatcher([])`
      // matches nothing, which a mutation proved by deleting the `if` that
      // said so and changing no answer.
      eq(requiredPaths(touched, { matcher: globMatcher([]) }), [],
        'no paths configured is no requirement, which is the shipped default');
    },
  },
];
