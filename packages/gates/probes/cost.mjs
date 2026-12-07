/**
 * Probes for `specgate cost` (SG-E5).
 *
 * The arithmetic is pure and most of these call it directly. What the pure
 * half cannot cover is the two ways this command lies if nobody holds it:
 *
 *   a ZERO that is not free. GitHub's timing endpoint answers `"billable": {}`
 *   for a private repository on self-hosted runners and `total_ms: 0` for a
 *   public one. Both were measured on 2026-12-01, four hours apart, in two
 *   real repositories — and a command that prints €0 for either has told the
 *   operator the opposite of the truth in the first case.
 *   an ESTIMATE that reads as a measurement. This repository has no remote and
 *   its workflows have never run, so its own number is built from recorded
 *   local runs plus a per-job overhead that is an INPUT. The verdict line says
 *   ESTIMATE and a probe holds it there.
 *
 * The `gh` half runs against a STUB on PATH, the same mechanism
 * `review-present` uses for the shipped forge: it cannot check that GitHub
 * answers, only that the command asks the right questions and prices what
 * comes back.
 */

import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  hostingOf, runnerMinutes, freeBecause, money, laneSpread, packCost, splitTotals, CostError,
} from '../_core.mjs';
import {
  ProbeFailure, scratch, runCli, assertStatus, assertOut, assertNotOut,
} from './_harness.mjs';

/**
 * One real commit's jobs, copied from the measurement in
 * docs/measurements/ci-cost.md: a pull request in the largest source
 * repository on 2026-12-01. Trimmed to the shapes that decide something, with
 * the real durations — a fixture of round numbers would not have caught the
 * negative one.
 */
const MEASURED_JOBS = [
  { name: 'ci', conclusion: 'success', started_at: '2026-11-30T21:45:00Z', completed_at: '2026-11-30T22:14:24Z', labels: ['acme-ci-docker'] },
  { name: 'browser-e2e / e2e (1)', conclusion: 'success', started_at: '2026-11-30T21:46:00Z', completed_at: '2026-11-30T21:53:02Z', labels: ['acme-ci-docker'] },
  { name: 'spec-first / red-check', conclusion: 'success', started_at: '2026-11-30T21:46:00Z', completed_at: '2026-11-30T21:52:05Z', labels: ['acme-ci-docker'] },
  { name: 'test-guard', conclusion: 'success', started_at: '2026-11-30T21:46:00Z', completed_at: '2026-11-30T21:46:15Z', labels: ['acme-ci-light'] },
  // MEASURED, and it is why `jobSeconds` clamps: this job reported finishing
  // one second before it started. Two machines, two timestamps rounded to the
  // second.
  { name: 'main-e2e-alert', conclusion: 'success', started_at: '2026-11-30T21:47:01Z', completed_at: '2026-11-30T21:47:00Z', labels: ['acme-ci-light'] },
  // A job that never ran: skipped costs nothing, which is a fact.
  { name: 'release', conclusion: 'skipped', started_at: null, completed_at: null, labels: ['acme-ci-light'] },
  // And one GitHub reported without timestamps at all.
  { name: 'queued-forever', conclusion: null, started_at: '2026-11-30T21:48:00Z', completed_at: null, labels: ['acme-ci-light'] },
];

/** The four recorded runs of one lane from SG-B5's measurement: the same probe
 *  set, the same tree, one hour, nothing different but the load average. */
const FOUR_RUNS = [39_000, 76_000, 122_000, 145_000].map((ms, i) => ({
  when: `2026-11-25T2${i}:00:00.000Z`,
  steps: [{ name: 'gate-probes', verdict: 'pass', ms }],
}));

const LEDGER_LANES = [
  { gate: 'spec-gate', quick: true },
  { gate: 'docs-links', quick: true },
  { gate: 'board', quick: true },
  { gate: 'gate-probes' },
];

function ledgerRepo({ rows = null, steps = LEDGER_LANES } = {}) {
  const lines = (rows ?? [{
    when: '2026-12-01T10:00:00.000Z',
    version: '0.2.0',
    head: 'a'.repeat(40),
    verdict: 'READY',
    steps: [
      { name: 'spec-gate', kind: 'gate', verdict: 'pass', ms: 150 },
      { name: 'docs-links', kind: 'gate', verdict: 'pass', ms: 170 },
      { name: 'board', kind: 'gate', verdict: 'pass', ms: 140 },
      { name: 'gate-probes', kind: 'gate', verdict: 'pass', ms: 387_000 },
    ],
  }]).map((r) => JSON.stringify(r)).join('\n');
  return scratch({
    config: { ready: { steps, ledger: '.specgate/ready.jsonl' } },
    files: { '.specgate/ready.jsonl': `${lines}\n` },
  });
}

/**
 * A `gh` that answers the four calls this command makes, and logs them.
 *
 * It emits what `gh api --jq <expr>` emits — the PROJECTION, not the envelope:
 * an array of runs, an array of jobs, and a bare number for the billable
 * milliseconds. That is the contract, and this stub had the envelope shape
 * until the command started projecting its calls; the probe is what caught it.
 */
function stubGh(dir, { runs, jobs, timing = '0', visibility = 'private' }) {
  const bin = join(dir, 'stubbin');
  mkdirSync(bin, { recursive: true });
  const log = join(dir, 'gh.log');
  writeFileSync(join(bin, 'gh'), `#!/bin/sh
printf '%s\\n' "$*" >> ${JSON.stringify(log)}
case "$2" in
  *"/timing") echo '${timing}' ;;
  *"/jobs"*) echo '${JSON.stringify(jobs).replaceAll("'", "'\\''")}' ;;
  *"/actions/runs?"*) echo '${JSON.stringify(runs).replaceAll("'", "'\\''")}' ;;
  *) echo '{"visibility":"${visibility}","private":true}' ;;
esac
exit 0
`);
  chmodSync(join(bin, 'gh'), 0o755);
  return { bin, log, env: { PATH: `${bin}:${process.env.PATH}` } };
}

export const probes = [
  {
    id: 'this-repository-is-priced-from-its-own-recorded-runs',
    name: 'an unmodified tree with a ledger prices every declared lane and says ESTIMATE',
    baseline: true,
    run() {
      const s = ledgerRepo();
      try {
        const res = runCli(s.dir, ['cost']);
        assertStatus(res, 0, 'pricing a repository is a report, never a verdict');
        assertOut(res, 'ESTIMATE', 'the number is an estimate and the line has to say so');
        assertOut(res, 'gate-probes', 'every declared lane is in the table');
        assertOut(res, 'recorded run(s)', 'and it says what it was built from');
        assertNotOut(res, 'NaN', 'a lane with no recorded run must not arithmetic into NaN');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'an-unreadable-job-is-unknown-not-free',
    name: 'a job with no finish time counts as unknown and the total says it is a floor',
    run() {
      const totals = runnerMinutes(MEASURED_JOBS);
      if (totals.unknown !== 1) {
        throw new ProbeFailure(
          `${totals.unknown} unknown job(s), wanted 1. A job whose duration nobody can read is `
          + 'the same shape as a wave\'s unreadable cost: zero would make the total smaller than '
          + 'the truth and look like an answer.',
        );
      }
      if (totals.complete !== false) {
        throw new ProbeFailure('a total with an unknown in it reported itself as complete');
      }
    },
  },
  {
    id: 'a-skipped-job-costs-nothing-and-is-not-an-unknown',
    name: 'a skipped job is zero, which is a fact, and does not inflate the unknowns',
    run() {
      const totals = runnerMinutes(MEASURED_JOBS);
      if (totals.skipped !== 1) {
        throw new ProbeFailure(`${totals.skipped} skipped, wanted 1 — a skipped job ran nowhere`);
      }
      // And the distinction is the point: this fixture holds one of each, and
      // a command that put the skipped job in `unknown` would report a floor
      // on a pipeline it had measured completely — the opposite error from
      // pricing an unreadable job at zero, and just as wrong.
      if (totals.unknown !== 1 || totals.skipped !== 1) {
        throw new ProbeFailure(
          `unknown ${totals.unknown} and skipped ${totals.skipped}, wanted one of each: a job that `
          + 'ran nowhere and a job nobody can read are different facts, and only one of them '
          + 'makes the total a floor',
        );
      }
    },
  },
  {
    id: 'a-negative-duration-is-under-a-second-not-a-refund',
    name: 'a job GitHub reports as finishing before it started is clamped and counted',
    run() {
      const totals = runnerMinutes(MEASURED_JOBS);
      if (totals.clamped !== 1) {
        throw new ProbeFailure(
          `${totals.clamped} clamped, wanted 1. MEASURED in a real run: \`main-e2e-alert\` `
          + 'reported completing one second before it started, and a negative number inside a sum '
          + 'of costs is worse than useless.',
        );
      }
      if (totals.seconds <= 0) throw new ProbeFailure('the clamp ate the whole total');
    },
  },
  {
    id: 'the-bill-is-the-sum-of-the-jobs-not-the-runs-wall-clock',
    name: 'parallel jobs cost what they all cost, which is the number a wall clock hides',
    run() {
      // MEASURED: one real run, eight jobs, 3 325 s of job time, 330 s of wall
      // clock. A reader shown the wall clock concludes the pipeline is cheap;
      // the machines were busy for ten times that.
      const jobs = Array.from({ length: 8 }, (_, i) => ({
        name: `j${i}`,
        conclusion: 'success',
        started_at: '2026-12-01T00:00:00Z',
        completed_at: '2026-12-01T00:06:00Z',
        labels: ['ubuntu-latest'],
      }));
      const totals = runnerMinutes(jobs);
      if (totals.minutes !== 48) {
        throw new ProbeFailure(
          `eight six-minute jobs priced at ${totals.minutes} minutes. They ran in parallel and the `
          + 'wall clock was six; the bill is 48, and on self-hosted runners it is eight machines.',
        );
      }
    },
  },
  {
    id: 'a-self-hosted-runner-is-a-zero-that-is-not-free',
    name: 'GitHub billing nothing for somebody else\'s cluster is explained, never printed as free',
    run() {
      const hosting = hostingOf(['acme-ci-docker']);
      if (hosting !== 'self-hosted') {
        throw new ProbeFailure(
          `a runner labelled \`acme-ci-docker\` was classified ${hosting}. MEASURED: that is a `
          + 'real self-hosted label, and the repository it belongs to has the most expensive CI '
          + 'measured here.',
        );
      }
      const why = freeBecause({ hosting, visibility: 'private' });
      if (why === null || !why.includes('self-hosted')) {
        throw new ProbeFailure(`a self-hosted zero was left unexplained: ${JSON.stringify(why)}`);
      }
    },
  },
  {
    id: 'a-public-repository-is-the-other-kind-of-zero',
    name: 'free because GitHub does not charge for public repositories, said in those words',
    run() {
      const why = freeBecause({ hosting: 'github-hosted', visibility: 'public' });
      if (why === null || !why.includes('public')) {
        throw new ProbeFailure(
          `a public repository's zero was explained as ${JSON.stringify(why)}. Both zeroes were `
          + 'measured on the same day and only one of them means the pipeline is free.',
        );
      }
      // And an unexplained zero stays unexplained rather than borrowing one of
      // the two reasons: a reader quotes the reason, so a wrong one is worse
      // than none.
      if (freeBecause({ hosting: 'github-hosted', visibility: 'private' }) !== null) {
        throw new ProbeFailure('a private hosted zero was given a reason it does not have');
      }
    },
  },
  {
    id: 'a-runner-nobody-labelled-is-not-assumed-hosted',
    name: 'no labels is null, because a default of hosted prices a cluster at GitHub\'s rate',
    run() {
      for (const labels of [[], null, undefined, [42]]) {
        if (hostingOf(labels) !== null) {
          throw new ProbeFailure(`labels ${JSON.stringify(labels)} were classified as a hosting`);
        }
      }
      if (hostingOf(['ubuntu-latest']) !== 'github-hosted') {
        throw new ProbeFailure('a hosted image was not recognised');
      }
      if (hostingOf(['ubuntu-latest-4-cores']) !== 'github-hosted') {
        throw new ProbeFailure(
          'a hosted LARGER runner was not recognised — the prefixes exist so that next year\'s '
          + 'image is not silently classified as somebody\'s own machine',
        );
      }
    },
  },
  {
    id: 'no-rate-means-no-money-and-a-rate-of-zero-is-a-rate',
    name: 'money is null without a rate, and 0 with a rate of 0',
    run() {
      if (money(10, null) !== null || money(10, undefined) !== null) {
        throw new ProbeFailure('a missing rate produced a number — an unpriced minute is a minute');
      }
      if (money(10, 0) !== 0) throw new ProbeFailure('a rate of zero is a rate and must price to 0');
      if (money(10, 0.008) !== 0.08) throw new ProbeFailure(`10 minutes at 0.008 came to ${money(10, 0.008)}`);
      if (money(10, -1) !== null) throw new ProbeFailure('a negative rate was accepted');
    },
  },
  {
    id: 'a-lane-is-its-last-run-and-its-spread-never-their-mean',
    name: 'four recorded runs report the last one and the range, because the mean is a machine nobody has',
    run() {
      const spread = laneSpread(FOUR_RUNS, 'gate-probes');
      if (spread.runs !== 4 || spread.last !== 145_000 || spread.min !== 39_000 || spread.max !== 145_000) {
        throw new ProbeFailure(
          `the spread of SG-B5's four recorded runs came out ${JSON.stringify(spread)}. The mean of `
          + '39, 76, 122 and 145 is 95, and 95 happened on none of them.',
        );
      }
      const missing = laneSpread(FOUR_RUNS, 'no-such-lane');
      if (missing.runs !== 0 || missing.last !== null) {
        throw new ProbeFailure('a lane with no recorded run must be null, not zero');
      }
    },
  },
  {
    id: 'a-bucket-nobody-recognises-is-refused',
    name: 'a typo in a lane\'s `when` is an error, not a lane that quietly stops running',
    run() {
      let threw = null;
      try { splitTotals([{ name: 'spec-gate', seconds: 1, when: 'mergepoint' }]); } catch (err) { threw = err; }
      if (!(threw instanceof CostError)) {
        throw new ProbeFailure(
          `when: 'mergepoint' was accepted (${threw}). A bucket nobody recognises would take a gate `
          + 'out of CI and show up as a saving.',
        );
      }
      // And the default is the expensive direction on purpose.
      const totals = splitTotals([{ name: 'spec-gate', seconds: 60 }]);
      if (totals.push.minutes !== 1 || totals.perPush !== 1) {
        throw new ProbeFailure(
          `an undeclared lane landed in ${JSON.stringify(totals)}. A lane whose bucket nobody wrote `
          + 'should run more often rather than less.',
        );
      }
    },
  },
  {
    id: 'the-matrix-bill-is-the-sum-of-the-packs-and-the-wall-clock-is-the-slowest',
    name: 'one job per pack: the two numbers diverge by the number of jobs, and both are printed',
    run() {
      const probesRun = [
        ...Array.from({ length: 3 }, (_, i) => ({ gate: 'wave', pack: 'wave', id: `w${i}`, ms: 60_000 })),
        ...Array.from({ length: 2 }, (_, i) => ({ gate: 'board', pack: 'board', id: `b${i}`, ms: 500 })),
        // TWO GROUPS IN ONE JOB, which is red-check's real shape (`guards`,
        // `per-case` and `causes` are its). The fixture carried only `gate`
        // until a mutation proved the probe blind to exactly this: pricing by
        // group billed 28 checkouts against a matrix of 25.
        { gate: 'guards', pack: 'red-check', id: 'g0', ms: 1_000 },
        { gate: 'red-check', pack: 'red-check', id: 'r0', ms: 1_000 },
      ];
      const cost = packCost(probesRun, { overheadSeconds: 20 });
      if (cost.jobs !== 3 || cost.probes !== 7) {
        throw new ProbeFailure(
          `packCost saw ${cost.jobs} job(s) and ${cost.probes} probe(s), wanted 3 and 7: five `
          + 'probes in two packs plus two GROUPS that share one job',
        );
      }
      if (cost.runnerSeconds !== 243) {
        throw new ProbeFailure(
          `183 s of probes in three packs came to ${cost.runnerSeconds} runner-seconds, wanted 243 `
          + '(183 + 3 jobs × 20 s). The overhead is per JOB, and a matrix has one per PACK — '
          + 'counting groups would charge a fourth checkout nobody runs.',
        );
      }
      if (cost.wallSeconds !== 200) {
        throw new ProbeFailure(
          `the wall clock came out ${cost.wallSeconds}, wanted 200 — the slowest pack plus its own `
          + 'overhead. A matrix is bought with runner minutes and paid for in wall clock.',
        );
      }
      if (cost.packs[0].pack !== 'wave') {
        throw new ProbeFailure('the dearest pack must be first — it is the one worth moving');
      }
    },
  },
  {
    id: 'an-empty-ledger-is-cannot-run-not-a-free-pipeline',
    name: 'no recorded run is exit 2 naming what to run, never an estimate of zero',
    run() {
      const s = scratch({ config: { ready: { steps: LEDGER_LANES, ledger: '.specgate/ready.jsonl' } } });
      try {
        const res = runCli(s.dir, ['cost']);
        assertStatus(res, 2, 'an estimate built from no measurement is the thing this refuses');
        assertOut(res, 'CS00', 'the refusal has a code');
        assertOut(res, 'specgate ready', 'and it says what to run first');
      } finally { s.cleanup(); }
      // And NO LEDGER AT ALL, which is the shipped default (`ledger: null`) and
      // therefore the state of every repository that has not configured
      // `ready`. This reached a TypeError before the probe existed: `join(root,
      // null)`. A command that cannot measure says so with a code.
      const bare = scratch({ config: {} });
      try {
        const res = runCli(bare.dir, ['cost']);
        assertStatus(res, 2, 'the default config is not a priced pipeline');
        assertOut(res, 'no ready.ledger', 'and the refusal names the missing declaration');
      } finally { bare.cleanup(); }
    },
  },
  {
    id: 'without-gh-the-measured-mode-cannot-run',
    name: 'the mode that needs the GitHub CLI says so, with the fix, instead of pricing nothing',
    run() {
      const s = ledgerRepo();
      try {
        // An empty PATH: the one way to be sure `gh` is not found, whatever
        // the machine running the probes has installed.
        const res = runCli(s.dir, ['cost', '--repo', 'owner/name'], { PATH: join(s.dir, 'nothing') });
        assertStatus(res, 2, 'a missing tool is cannot-run');
        assertOut(res, 'CS00', 'with a code');
        // The ADVICE and not just the word `gh`: with the ENOENT branch gone
        // the generic "exited null" guard still refuses, still says 2 and
        // still contains "gh api" — measured by mutation — so asserting the
        // tool's name proved nothing. What is lost is the sentence that tells
        // an operator what to do, which is the whole value of the branch.
        assertOut(res, 'Install the GitHub CLI', 'and it says what to install');
        assertOut(res, 'no --repo', 'and the way to get an answer without it');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-commit-with-no-completed-run-is-cannot-run',
    name: 'a repository whose CI has not run is exit 2, because that is not a cost of zero',
    run() {
      const s = ledgerRepo();
      try {
        const gh = stubGh(s.dir, { runs: [], jobs: [] });
        const res = runCli(s.dir, ['cost', '--repo', 'owner/name'], gh.env);
        assertStatus(res, 2, 'nothing measured is not zero measured');
        assertOut(res, 'not a cost of zero', 'and the line says why it refuses');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-measured-commit-prices-every-workflow-that-fired-for-it',
    name: 'a pull request costs every workflow at its head, not the one workflow somebody looked at',
    run() {
      const s = ledgerRepo();
      try {
        const head = '4fb86c6c1111111111111111111111111111aaaa';
        const gh = stubGh(s.dir, {
          runs: [
            { id: 1, name: 'CI', head_sha: head, run_attempt: 2, conclusion: 'success' },
            { id: 2, name: 'test-guard', head_sha: head, run_attempt: 1, conclusion: 'success' },
          ],
          jobs: MEASURED_JOBS,
        });
        const res = runCli(s.dir, ['cost', '--repo', 'owner/name'], gh.env);
        assertStatus(res, 0, 'a measurement is a report');
        assertOut(res, 'runner-minute(s)', 'the total is in runner minutes');
        assertOut(res, 'CI', 'every workflow is listed');
        assertOut(res, 'test-guard', 'including the cheap one');
        assertOut(res, 'UNREADABLE', 'and the unreadable job makes the total a floor, out loud');
        assertOut(res, 'not free', 'the self-hosted zero is explained');
        assertNotOut(res, 'ESTIMATE', 'a measurement must not call itself an estimate');
      } finally { s.cleanup(); }
    },
  },
];
