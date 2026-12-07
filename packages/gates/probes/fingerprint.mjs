/**
 * Probes for the run fingerprint (SG-D7, weak spot W11).
 *
 * The subject is unusual: this is the only thing here that judges **the run**
 * rather than the repository, and a probe for it has to be able to say "the
 * host slept" without a host that slept. So the three shapes are driven as
 * data through `suspicious()` — a fingerprint is a plain object, and the one
 * built from a sleeping machine is the one with the numbers a sleeping machine
 * produces.
 *
 * The end-to-end half is the part that matters and the part that is cheap: that
 * `ready` attaches a fingerprint at all, that a disqualifying reason turns
 * READY into **CANNOT VERIFY** rather than NOT READY, and that the record
 * reaches the ledger. A run nobody should read is the third exit code, not the
 * second, and getting that wrong would make a loaded laptop look like a broken
 * branch.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  gitScratch, runGate, runCli, assertStatus, assertOut, assertNotOut, ProbeFailure,
} from './_harness.mjs';

import {
  fingerprint, suspicious, compareRuns, readLedger, FINGERPRINT_LIMITS,
} from '../_core.mjs';

/** A fingerprint with the numbers a given situation produces. Built rather
 *  than collected, because a probe cannot make the host sleep. */
const fp = (over = {}) => ({
  ...fingerprint({ steps: [{ name: 'a', ms: 1000 }], wallMs: 1100 }),
  ...over,
});

/**
 * A scratch repository whose `ready` runs one cheap lane.
 *
 * `gate-probes --gate test-files` and not `docs-links`, and the reason is the
 * whole of shape 1: only a child that reports its OWN total of work gives the
 * umbrella anything to compare its stopwatch against. `docs-links` reports none,
 * so the gap was structurally zero and the end-to-end probes below could never
 * trip — which is how the check was caught measuring nothing.
 *
 * `test-files` is 24 pure-function probes at well under a millisecond each, so
 * the lane's wall clock is almost entirely node's own startup: a large gap, a
 * tiny run, and no recursion.
 */
function repo({ fingerprintConfig = {}, ledger = '.specgate/ready.jsonl', steps = null } = {}) {
  return gitScratch({
    config: {
      ticketPrefixes: ['DEMO'],
      ready: {
        ledger,
        fingerprint: fingerprintConfig,
        steps: steps ?? [{ gate: 'gate-probes', args: ['--gate', 'test-files'], quick: true }],
      },
    },
    files: { 'README.md': '# a repository\n' },
  });
}

export const probes = [
  {
    id: 'baseline',
    baseline: true,
    name: 'an ordinary run carries a fingerprint, and nothing about it is suspicious',
    run() {
      const s = repo();
      try {
        const res = runGate(s.dir, 'ready', ['--json']);
        const parsed = JSON.parse(res.out);
        assertStatus(res, 0, 'an ordinary run');
        if (parsed.verdict !== 'READY') throw new ProbeFailure(`expected READY, got ${parsed.verdict}`);
        const f = parsed.fingerprint;
        if (!f || !Number.isFinite(f.wallMs) || !Number.isFinite(f.sumMs)) {
          throw new ProbeFailure(`no usable fingerprint on the verdict: ${JSON.stringify(f)}`);
        }
        if (f.wallMs < f.sumMs) {
          throw new ProbeFailure(
            `wall clock (${f.wallMs} ms) is less than the sum of the steps (${f.sumMs} ms), which `
            + 'cannot be true — the two are measured by different clocks and one of them is wrong.',
          );
        }
        if (typeof f.node !== 'string' || typeof f.platform !== 'string' || !(f.cpus >= 1)) {
          throw new ProbeFailure(`the environment is not recorded: ${JSON.stringify(f)}`);
        }
        const plain = runGate(s.dir, 'ready', []);
        assertOut(plain, 'wall', 'the fingerprint reaches the OUTPUT — a record nobody reads is not a record');
        assertOut(plain, 'load', 'including the load, which is what answers "defect or machine?"');
      } finally { s.cleanup(); }
    },
  },

  // ── shape 1: the host slept, or the run was starved ─────────────────────
  {
    id: 'unaccounted-time-disqualifies-the-run',
    name: 'MEASURED shape: 8h10m of wall clock against 4h20m of work',
    run() {
      const slept = fp({ wallMs: 8 * 3600_000 + 600_000, sumMs: 4 * 3600_000 + 1200_000 });
      slept.unaccountedMs = slept.wallMs - slept.sumMs;
      const reasons = suspicious(slept, { limits: { loadPerCpu: 99 } });
      const sleep = reasons.find((r) => r.shape === 'unaccounted-time');
      if (!sleep) {
        throw new ProbeFailure(
          'a run with half its wall clock unaccounted for was not suspicious. This is the recorded '
          + 'case — 8h10m of wall against 4h20m of work — and the point of the arithmetic is that '
          + `nothing else in the record tells it apart from an ordinary slow run. Got ${JSON.stringify(reasons.map((r) => r.shape))}`,
        );
      }
      if (sleep.disqualifies !== true) {
        throw new ProbeFailure(
          'unaccounted time must DISQUALIFY: every duration in the run is then meaningless, so a '
          + 'lane that timed out may simply have been given no CPU.',
        );
      }
      if (!/8h10m/.test(sleep.message)) {
        throw new ProbeFailure(`the message must be readable in hours, not seconds: ${sleep.message}`);
      }
    },
  },
  {
    id: 'a-short-run-is-not-disqualified-for-a-rounding-error',
    name: 'the discriminator: 25% of 200 ms is 50 ms and means nothing',
    run() {
      // Without the absolute floor the ratio alone would disqualify almost
      // every fast run: a 200 ms run with 80 ms of process spawn overhead is
      // 40% unaccounted and perfectly healthy.
      const quick = fp({ wallMs: 200, sumMs: 120 });
      quick.unaccountedMs = 80;
      const reasons = suspicious(quick, { limits: { loadPerCpu: 99 } });
      if (reasons.some((r) => r.shape === 'unaccounted-time')) {
        throw new ProbeFailure(
          'a 200 ms run with 80 ms of spawn overhead was disqualified. The ratio needs an absolute '
          + 'floor beside it, or the check fires on every healthy fast run and gets turned off.',
        );
      }
    },
  },

  // ── shape 2: the machine was loaded ─────────────────────────────────────
  {
    id: 'a-loaded-machine-explains-and-does-not-disqualify',
    name: 'LIVED 2026-11-29: two SIGTERMs on one Node version, and the question was the machine',
    run() {
      const loaded = fp({ load1: 24, cpus: 8, loadPerCpu: 3 });
      const reasons = suspicious(loaded);
      const load = reasons.find((r) => r.shape === 'loaded-machine');
      if (!load) {
        throw new ProbeFailure(
          'a load average of 3 per CPU was not reported. On 2026-11-29 two probes came back '
          + 'SIGTERM on Node 24 while three other versions passed, and answering "defect or '
          + 'machine?" took a separate measurement — this number is what would have answered it '
          + 'from the record.',
        );
      }
      if (load.disqualifies !== false) {
        throw new ProbeFailure(
          'a loaded machine must EXPLAIN and not disqualify. A CI runner is often loaded and a run '
          + 'that PASSED at load 3 is a fine run; disqualifying those gets the whole check turned '
          + 'off, which is worse than not having it.',
        );
      }
    },
  },

  // ── shape 3: a lane against its own history ─────────────────────────────
  {
    id: 'a-lane-ten-times-its-median-is-an-outlier',
    name: 'the shape that needs the ledger, which is why the fingerprint goes in it',
    run() {
      const history = Array.from({ length: 6 }, () => ({ steps: [{ name: 'probes', ms: 1000 }] }));
      const steps = [{ name: 'probes', ms: 20_000 }];
      const reasons = suspicious(fp(), { limits: { loadPerCpu: 99 }, history, steps });
      const outlier = reasons.find((r) => r.shape === 'lane-outlier');
      if (!outlier) {
        throw new ProbeFailure(
          'a lane at 20× its own median over six recorded runs was not reported. This is the shape '
          + 'that cannot be seen without history, and it is the reason the fingerprint is written '
          + 'to the ledger rather than only printed.',
        );
      }
      if (outlier.disqualifies !== true) throw new ProbeFailure('a lane that was waiting disqualifies the run');
      if (!/median/.test(outlier.message)) {
        throw new ProbeFailure(`the message must say what it was compared against: ${outlier.message}`);
      }
    },
  },
  {
    id: 'two-samples-say-nothing',
    name: 'a median over two runs is not a median',
    run() {
      // The discriminator for the probe above, and the honest-unknown rule
      // again: with too little history the check is silent rather than
      // confident. Four runs is below `historyMinimum`.
      const history = Array.from({ length: 4 }, () => ({ steps: [{ name: 'probes', ms: 1000 }] }));
      const reasons = suspicious(fp(), {
        limits: { loadPerCpu: 99 },
        history,
        steps: [{ name: 'probes', ms: 100_000 }],
      });
      if (reasons.some((r) => r.shape === 'lane-outlier')) {
        throw new ProbeFailure(
          `a lane was called an outlier against ${history.length} recorded runs. Below `
          + `${FINGERPRINT_LIMITS.historyMinimum} the median is noise, and a check that guesses `
          + 'from it would cry wolf on every new repository — which is how it gets turned off.',
        );
      }
    },
  },

  // ── end to end: what a disqualified run looks like ──────────────────────
  {
    id: 'a-disqualified-run-is-cannot-verify-not-not-ready',
    name: 'a run nobody should read is the THIRD exit code, not the second',
    run() {
      // `unaccountedRatio` so low that an ordinary run trips it, which is the
      // only way to make a real `ready` disqualify itself without a sleeping
      // host. What is under test is what the verdict BECOMES.
      const s = repo({ fingerprintConfig: { unaccountedRatio: 0.0001, unaccountedMs: 1 } });
      try {
        const res = runGate(s.dir, 'ready', ['--json']);
        const parsed = JSON.parse(res.out);
        assertStatus(res, 2, 'a run whose fingerprint is suspicious');
        if (parsed.verdict !== 'CANNOT VERIFY') {
          throw new ProbeFailure(
            `the verdict was '${parsed.verdict}'. A run nobody should read is not a FAILING run: `
            + 'calling it NOT READY would make a loaded laptop look like a broken branch, and the '
            + 'author would spend the afternoon on the wrong thing.',
          );
        }
        if (!parsed.findings.some((f) => f.code === 'RD01')) {
          throw new ProbeFailure(`the reason must carry its own code: ${JSON.stringify(parsed.findings)}`);
        }
        const plain = runGate(s.dir, 'ready', []);
        assertNotOut(plain, '✓ READY', 'and it must not print READY');
        // What it PRINTS, which this probe did not ask until SG-E9's probes
        // found the renderer throwing the block away on any exit 2: a reader
        // of a withheld run gets the lanes, the fingerprint and the reason.
        assertOut(plain, 'CANNOT VERIFY', 'the header says which of the three it is');
        assertOut(plain, 'RD01', 'the reason carries its code in the block too');
        assertOut(plain, 'run: ', 'and the fingerprint line survives a disqualification');
        if (!/\[ready\] [✓✗?] \S+ +(pass|fail|cannot verify)/.test(plain.out)) {
          throw new ProbeFailure(
            `a withheld run must still show its lane table, and this one shows none:\n${plain.out}`,
          );
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'disqualify-false-keeps-the-record-and-drops-the-refusal',
    name: 'a repository can want the evidence without the verdict changing',
    run() {
      const s = repo({
        fingerprintConfig: { unaccountedRatio: 0.0001, unaccountedMs: 1, disqualify: false },
      });
      try {
        const res = runGate(s.dir, 'ready', ['--json']);
        const parsed = JSON.parse(res.out);
        assertStatus(res, 0, 'the same run with disqualify: false');
        if (parsed.verdict !== 'READY') {
          throw new ProbeFailure(`disqualify: false must leave the verdict alone, got ${parsed.verdict}`);
        }
        if (!parsed.fingerprint) throw new ProbeFailure('and it must still record the fingerprint');
        if ((parsed.fingerprintNotes ?? []).length === 0) {
          throw new ProbeFailure(
            'the reason must still be REPORTED as a note. Turning off the refusal is not turning '
            + 'off the evidence — a repository that cannot act on it today should still see it.',
          );
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-fingerprint-reaches-the-ledger',
    name: "SG-D7's third bullet: two runs that disagree can be compared",
    run() {
      const s = repo();
      try {
        runGate(s.dir, 'ready', []);
        runGate(s.dir, 'ready', []);
        const at = join(s.dir, '.specgate', 'ready.jsonl');
        if (!existsSync(at)) throw new ProbeFailure('no ledger was written');
        const { lines } = readLedger(readFileSync(at, 'utf8'));
        if (lines.length < 2) throw new ProbeFailure(`expected two recorded runs, got ${lines.length}`);
        for (const line of lines) {
          if (!line.fingerprint || !Number.isFinite(line.fingerprint.wallMs)) {
            throw new ProbeFailure(
              `a ledger line carries no fingerprint: ${JSON.stringify(line).slice(0, 200)}. `
              + 'Without it the record cannot answer "it passed yesterday and fails now", which '
              + 'is the only question a history is for.',
            );
          }
        }
        // And the command that reads it back.
        const hist = runCli(s.dir, ['ready-history', '--limit', '2']);
        assertStatus(hist, 0, 'the recorded runs');
        assertOut(hist, 'recorded run(s)', 'the history is readable');
        assertOut(hist, 'never about the code', 'and says what a fingerprint is evidence ABOUT');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-history-of-nothing-is-cannot-run',
    name: 'an empty ledger must not read as "nothing has ever gone wrong"',
    run() {
      const s = repo();
      try {
        const res = runCli(s.dir, ['ready-history']);
        assertStatus(res, 2, 'a ledger with no run in it');
        assertOut(res, 'not a pass', 'said plainly');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'no-ledger-is-cannot-run-for-the-history',
    name: '"it passed yesterday" is not checkable without a record, and the command says so',
    run() {
      const s = repo({ ledger: null });
      try {
        const res = runCli(s.dir, ['ready-history']);
        assertStatus(res, 2, 'no ledger configured');
        assertOut(res, 'not a checkable statement', 'and why');
      } finally { s.cleanup(); }
    },
  },

  // ── the pure parts ──────────────────────────────────────────────────────
  {
    id: 'a-run-with-no-fingerprint-is-one-fact-not-six',
    name: 'the ledger has lines that predate this, and comparing them must not bury the real diffs',
    run() {
      const diff = compareRuns(fp(), null);
      if (diff.length !== 1 || diff[0].field !== 'fingerprint') {
        throw new ProbeFailure(
          `comparing against a run with no fingerprint produced ${diff.length} difference(s): `
          + `${JSON.stringify(diff.map((d) => d.field))}. Six \`null → value\` rows per old line `
          + 'buries the runs that differ for a real reason.',
        );
      }
      if (compareRuns(null, null).length !== 0) {
        throw new ProbeFailure('two runs with no fingerprint do not differ');
      }
      const same = fp();
      if (compareRuns(same, { ...same }).length !== 0) {
        throw new ProbeFailure('two identical fingerprints do not differ');
      }
      const other = compareRuns(fp({ node: 'v18.0.0' }), fp({ node: 'v24.0.0' }));
      if (!other.some((d) => d.field === 'node')) {
        throw new ProbeFailure('a different Node version is exactly what a comparison is for');
      }
    },
  },
  {
    id: 'a-truncated-ledger-line-is-skipped-and-counted',
    name: 'a half-written append must not stop a run from reporting',
    run() {
      const good = JSON.stringify({ when: 'x', verdict: 'READY', steps: [] });
      const { lines, unreadable } = readLedger(`${good}\n{"when": "trunc\n${good}\n`);
      if (lines.length !== 2 || unreadable !== 1) {
        throw new ProbeFailure(
          `expected two readable lines and one skipped, got ${lines.length}/${unreadable}. A `
          + 'process killed mid-append leaves a partial line, and a history that throws on it is '
          + 'a history nobody can read.',
        );
      }
    },
  },
  {
    id: 'the-limits-are-refused-when-they-cannot-fire',
    name: 'a check that is off while looking on is the failure this framework is about',
    run() {
      for (const [over, needle] of [
        [{ unaccountedRatio: 1 }, 'can never be reached'],
        [{ unaccountedRatio: 2 }, 'can never be reached'],
        [{ outlierFactor: 1 }, 'must be greater than 1'],
        [{ loadPerCpu: 0 }, 'must be a positive number'],
        [{ disqualify: 'yes' }, 'must be true or false'],
      ]) {
        const s = repo({ fingerprintConfig: over });
        try {
          const res = runGate(s.dir, 'ready', []);
          assertStatus(res, 2, `${JSON.stringify(over)} must be refused at config load`);
          assertOut(res, needle, 'with the reason');
        } finally { s.cleanup(); }
      }
    },
  },
];
