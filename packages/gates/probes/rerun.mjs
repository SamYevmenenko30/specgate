/**
 * Probes for SG-E9: does a failed lane's failure reproduce when the failing
 * unit runs alone?
 *
 * The mutation that matters here is not a deleted line, it is a weakened
 * asymmetry. A re-run that turned every red into CANNOT VERIFY would be
 * strictly worse than no re-run at all — it would hand every branch a way to
 * stop being refused — so most of these probes exist to hold the three
 * outcomes that KEEP the refusal, and only one holds the one that withholds it.
 *
 * Every probe drives the umbrella against a scratch repository with a suite
 * whose behaviour alone is a fixture: `node suite.mjs` fails naming its units,
 * and `node suite.mjs <unit>` passes, fails or cannot run, per probe. That is
 * the whole mechanism end to end — the config key, the regexp over the lane's
 * own output, the isolated spawn, the outcome, the exit status.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { gitScratch, runGate, assertStatus, assertOut, assertNotOut, ProbeFailure } from './_harness.mjs';
import { outcomeOf, unitsOf, unsafeUnit, withholds, RERUN } from '../_core.mjs';

/**
 * A suite that names its failing units and behaves differently alone.
 * `alone` maps a unit to `pass` (the flaky shape), `fail` (a real defect),
 * `cannot` (exit 2 — no answer) or `slow` (passes, after a second).
 */
function suite(units, alone = {}) {
  return `const u = process.argv[2] ?? null;\n`
    + `const alone = ${JSON.stringify(alone)};\n`
    + 'if (u === null) {\n'
    + units.map((n) => `  console.log('FAIL ${n}');`).join('\n')
    + '\n  process.exit(1);\n}\n'
    + "const how = alone[u] ?? 'pass';\n"
    + "if (how === 'slow') { const t = Date.now(); while (Date.now() - t < 1100); process.exit(0); }\n"
    + "if (how === 'cannot') process.exit(2);\n"
    + "process.exit(how === 'fail' ? 1 : 0);\n";
}

const LANE = {
  name: 'suite',
  run: 'node suite.mjs',
  rerun: { units: '^FAIL (\\S+)$', run: 'node suite.mjs {unit}' },
};

/** A repository with one failing suite lane and nothing else to go wrong. */
function scratch({ units, alone = {}, lane = {}, rerun = null, harden = ['RD03'] } = {}) {
  return gitScratch({
    config: {
      ticketPrefixes: ['DEMO'],
      board: { dir: 'backlog', columnFrom: 'front-matter', columnKey: 'status', columns: ['backlog', 'done'] },
      ready: { steps: [{ ...LANE, ...lane }], ...(rerun === null ? {} : { rerun }) },
      ...(harden === null ? {} : { rules: { harden } }),
    },
    files: {
      'backlog/DEMO-1.md': '---\nid: DEMO-1\nstatus: backlog\n---\n\n# DEMO-1 — a card\n',
      'suite.mjs': suite(units, alone),
    },
  });
}

export const probes = [
  {
    id: 'baseline',
    baseline: true,
    name: 'a passing run is asked nothing, and costs nothing',
    run() {
      // The unmodified tree for this pack: every lane green WITH `rerun`
      // declared. Nothing failed, so nothing is asked — a mechanism that
      // charged the happy path for a second run would be found here, and so
      // would one that invented a failure to ask about.
      const s = scratch({ units: ['alpha'], lane: { run: 'node suite.mjs ok' } });
      try {
        const res = runGate(s.dir, 'ready', ['--json']);
        assertStatus(res, 0, 'an ordinary passing run');
        const parsed = JSON.parse(res.out);
        if (parsed.verdict !== 'READY') throw new ProbeFailure(`expected READY, got ${parsed.verdict}`);
        if (parsed.rerun.spentMs !== 0 || parsed.rerun.unitsAsked !== 0) {
          throw new ProbeFailure(
            `a green run spent ${parsed.rerun.spentMs} ms asking about ${parsed.rerun.unitsAsked} `
            + 'unit(s). The asking belongs to the run where something failed',
          );
        }
        if (parsed.steps.some((x) => x.isolation)) {
          throw new ProbeFailure('a lane that passed must carry no isolation at all');
        }
        assertNotOut(runGate(s.dir, 'ready'), 're-run alone', 'and the block says nothing about it');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-unit-that-fails-alone-too-keeps-the-refusal',
    name: 'THE mutation that matters: a failure that reproduces stays a failure',
    run() {
      // If this probe ever passes while the run says CANNOT VERIFY, the
      // mechanism has become a way to launder a red build. Both units fail
      // alone, which is what a defect looks like.
      const s = scratch({ units: ['alpha', 'beta'], alone: { alpha: 'fail', beta: 'fail' } });
      try {
        const res = runGate(s.dir, 'ready');
        assertStatus(res, 1, 'a failure that reproduces alone is a failure, not an unreadable run');
        assertOut(res, 'NOT READY', 'and the header says so');
        assertOut(res, 'reproduced', 'the block names the outcome');
        assertNotOut(res, 'CANNOT VERIFY', 'nothing here is unreadable');
        assertNotOut(res, 'RD03', 'and the rule that withholds must not fire');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-lane-whose-every-unit-passes-alone-withholds-the-verdict',
    name: 'nothing survived isolation, so the verdict is withheld rather than believed',
    run() {
      const s = scratch({ units: ['alpha', 'beta'], alone: { alpha: 'pass', beta: 'pass' } });
      try {
        const res = runGate(s.dir, 'ready');
        assertStatus(res, 2, 'a lane that fails only in company is CANNOT RUN, which is exit 2');
        assertOut(res, 'CANNOT VERIFY', 'and the header is the third word, not READY and not NOT READY');
        assertOut(res, 'RD03', 'the rule says which');
        assertOut(res, 'alpha', 'and names the unit that disagreed with itself');
        assertOut(res, 'beta', 'both of them');
        assertNotOut(res, 'READY —', 'a withheld verdict is never a pass');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'one-unit-that-reproduces-outvotes-one-that-does-not',
    name: 'a real defect under the noise keeps the lane red',
    run() {
      // The asymmetry, and the reason it is the right way round: four units
      // that reproduce and one that does not is a branch with a defect and
      // some noise, not a branch nobody can judge.
      const s = scratch({ units: ['alpha', 'beta'], alone: { alpha: 'fail', beta: 'pass' } });
      try {
        const res = runGate(s.dir, 'ready');
        assertStatus(res, 1, 'one unit failing alone is enough to keep the refusal');
        assertOut(res, 'NOT READY', 'and the header says so');
        assertOut(res, '1 of 2 failing unit(s) failed alone too', 'the block says how the vote went');
        const json = JSON.parse(runGate(s.dir, 'ready', ['--json']).out);
        const lane = json.steps.find((x) => x.name === 'suite');
        if (lane.isolation.outcome !== RERUN.REPRODUCED) {
          throw new ProbeFailure(`outcome ${lane.isolation.outcome}, expected ${RERUN.REPRODUCED}`);
        }
        if (!lane.isolation.flaky.includes('beta')) {
          throw new ProbeFailure('the unit that passed alone must still be reported as noise');
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-lane-that-declares-nothing-is-never-asked-and-says-so',
    name: 'the default is honest: no declaration, no re-run, and the block says it was never asked',
    run() {
      const s = scratch({
        units: ['alpha'], alone: { alpha: 'pass' },
        lane: { rerun: undefined, name: 'suite', run: 'node suite.mjs' },
      });
      try {
        const res = runGate(s.dir, 'ready');
        assertStatus(res, 1, 'a lane nobody asked about keeps its refusal');
        assertOut(res, 'not-re-run', 'and the outcome is named');
        assertOut(res, 'does not declare a way to run one of its failing units alone',
          'with the reason, rather than an implied answer');
        assertNotOut(res, 'CANNOT VERIFY', 'silence is not an unreadable verdict');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-budget-stops-the-asking-and-the-refusal-stands',
    name: 'every unit asked passed alone, and the ones never asked keep the lane red',
    run() {
      // The case the first version of this got wrong: three units fail, the
      // budget allows one, that one passes alone. Calling the lane unreadable
      // would dismiss two failures nobody looked at.
      const s = scratch({
        units: ['alpha', 'beta', 'gamma'],
        alone: { alpha: 'pass', beta: 'pass', gamma: 'pass' },
        rerun: { maxUnits: 1, maxMs: 60_000 },
      });
      try {
        const res = runGate(s.dir, 'ready');
        assertStatus(res, 1, 'a partial answer is not an answer, so the refusal stands');
        assertOut(res, 'partial', 'the outcome says it was cut short');
        assertOut(res, 'were never asked', 'and how many were left');
        assertOut(res, 'ready.rerun.maxUnits', 'and which setting decides it');
        assertNotOut(res, 'CANNOT VERIFY', 'two unexamined failures are not an unreadable run');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-note-until-0-5-0-does-not-withhold-and-says-when-it-will',
    name: 'the schedule is honoured: the same run is a note without `harden`',
    run() {
      // The identical repository, minus `rules: { harden: ['RD03'] }`. RL10
      // refused this rule at 0.4.0, so an adopter gets the asking and the
      // record now and the withheld verdict in 0.5.0.
      const s = scratch({ units: ['alpha'], alone: { alpha: 'pass' }, harden: null });
      try {
        const res = runGate(s.dir, 'ready');
        assertStatus(res, 1, 'a note prints and does not change the verdict');
        assertOut(res, 'NOT READY', 'so this run is still a refusal');
        assertOut(res, 'A NOTE until 0.5.0', 'and it says when that changes');
        assertOut(res, "harden: ['RD03']", 'and how to take the stricter behaviour today');
        assertOut(res, 'did-not-reproduce', 'while the measurement itself still happened');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'an-isolated-run-that-cannot-run-is-not-an-answer',
    name: 'exit 2 from the isolated run is no answer, and no answer keeps the refusal',
    run() {
      const s = scratch({ units: ['alpha'], alone: { alpha: 'cannot' } });
      try {
        const res = runGate(s.dir, 'ready');
        assertStatus(res, 1, 'an isolated run that could not run proves nothing about reproduction');
        assertOut(res, 'not-re-run', 'so nothing was asked, in the end');
        assertOut(res, 'could not run either', 'and the block says that is why');
        assertNotOut(res, 'CANNOT VERIFY', 'and the lane keeps its own refusal');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-unit-name-a-shell-would-read-is-not-asked',
    name: 'a unit name goes into a command line, so a name with metacharacters is refused',
    run() {
      // The lane's own output is the source of these names, and that output is
      // whatever the repository's suite printed. `; touch pwned` in a test name
      // must not become a command.
      // The suite itself names a unit that is a command, and the regexp is the
      // greedy one a repository would reach for. Had this not been guarded,
      // `{unit}` substitution would have written the file.
      const s = scratch({
        units: ['alpha; echo PWNED > pwned.txt'],
        lane: { rerun: { units: '^FAIL (.+)$', run: 'node suite.mjs {unit}' } },
      });
      try {
        const res = runGate(s.dir, 'ready');
        assertStatus(res, 1, 'the only unit could not be asked, so the refusal stands');
        if (existsSync(join(s.dir, 'pwned.txt'))) {
          throw new ProbeFailure('the unit name was executed as part of the command line');
        }
        assertOut(res, 'a shell would read', 'and the block says why it was not asked');
        assertNotOut(res, 'CANNOT VERIFY', 'a unit nobody could ask about is not a flaky one');
        // and the pure guard, on both shapes
        if (unsafeUnit('alpha; echo PWNED > pwned.txt') === null) {
          throw new ProbeFailure('a name with a semicolon and a redirect must be refused');
        }
        if (unsafeUnit('test/unit/a_b-c.test.js') !== null) {
          throw new ProbeFailure('an ordinary file path must be allowed');
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-lane-that-named-no-unit-is-not-called-flaky',
    name: 'a suite that died before naming anything is not an unreadable verdict',
    run() {
      // A crash before the first test is the shape this must not read as
      // flake: there is no unit, so there is nothing to isolate.
      const s = scratch({
        units: [], alone: {},
        lane: { name: 'suite', run: 'node -e "process.exit(1)"', rerun: LANE.rerun },
      });
      try {
        const res = runGate(s.dir, 'ready');
        assertStatus(res, 1, 'no unit means no answer, and no answer keeps the refusal');
        assertOut(res, 'matched nothing in the output', 'and the block says why nothing was asked');
        assertNotOut(res, 'CANNOT VERIFY', 'a crash is not a flake');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-re-runs-are-accounted-work-not-a-gap-in-the-clock',
    name: 'asking about a flaky lane must not disqualify the run for the cost of its own diagnosis',
    run() {
      // Shape 1 of the fingerprint is wall clock against the sum of what ran.
      // The re-runs happen inside the caller's clock and are not a lane, so
      // without accounting they are time nothing accounts for — and a long
      // enough diagnosis would disqualify the run it was diagnosing.
      const s = scratch({ units: ['alpha'], alone: { alpha: 'slow' } });
      try {
        const res = runGate(s.dir, 'ready', ['--json']);
        const json = JSON.parse(res.out);
        if (!(json.rerun.spentMs >= 1000)) {
          throw new ProbeFailure(`the asking took ${json.rerun.spentMs} ms, so this probe proves nothing`);
        }
        if (json.fingerprint.sumMs < json.rerun.spentMs) {
          throw new ProbeFailure(
            `the run accounts for ${json.fingerprint.sumMs} ms of work and spent `
            + `${json.rerun.spentMs} ms of it re-running — the asking is not accounted for`,
          );
        }
        if (json.fingerprint.unaccountedMs >= json.rerun.spentMs) {
          throw new ProbeFailure(
            `${json.fingerprint.unaccountedMs} ms unaccounted against ${json.rerun.spentMs} ms of `
            + 're-running: the diagnosis is showing up as a gap in the clock',
          );
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-pure-outcome-is-fail-closed-in-every-shape',
    name: 'the asymmetry, directly: only "every unit asked, every one passed alone" withholds',
    run() {
      const cases = [
        [{ failing: 2, asked: [{ unit: 'a', reproduced: true }, { unit: 'b', reproduced: false }] }, RERUN.REPRODUCED],
        [{ failing: 2, asked: [{ unit: 'a', reproduced: false }, { unit: 'b', reproduced: false }] }, RERUN.FLAKY],
        [{ failing: 3, asked: [{ unit: 'a', reproduced: false }] }, RERUN.PARTIAL],
        [{ failing: 2, asked: [], skipped: [{ unit: 'a', why: 'because' }] }, RERUN.NOT_ASKED],
        [{ failing: 0, asked: [] }, RERUN.NOT_ASKED],
      ];
      for (const [input, want] of cases) {
        const got = outcomeOf(input).outcome;
        if (got !== want) {
          throw new ProbeFailure(`${JSON.stringify(input)} → ${got}, expected ${want}`);
        }
        if (withholds(got) !== (want === RERUN.FLAKY)) {
          throw new ProbeFailure(`${got} must${want === RERUN.FLAKY ? '' : ' not'} withhold the verdict`);
        }
      }
      // And a gate that reads the tree has no unit to isolate, whatever it
      // declares — reading it twice answers the same.
      const probe = unitsOf({ kind: 'gate', gate: 'docs-links', rerun: true }, { json: {} });
      if (probe.kind !== null || !/no unit/.test(probe.why)) {
        throw new ProbeFailure(`a tree gate must have nothing to isolate, got ${JSON.stringify(probe)}`);
      }
    },
  },
  {
    id: 'doctor-says-when-no-failure-will-ever-be-asked',
    name: 'the honest default, said out loud rather than left as a default',
    run() {
      // A repository that declares nothing gets exit 1 for a race and exit 1
      // for a defect, and `doctor`'s job is to say what a gate cannot answer
      // here. Silence would be the shape this whole framework refuses.
      // `quick: true` so `ready` is usable here: doctor prints a gate's extra
      // notes only where the gate can answer at all.
      const s = scratch({
        units: ['alpha'],
        lane: { rerun: undefined, name: 'suite', run: 'node suite.mjs', quick: true },
        harden: null,
      });
      try {
        const res = runGate(s.dir, 'doctor');
        assertOut(res, 'no lane declares `rerun`', 'doctor must name the gap');
        assertOut(res, 'the same exit 1 here', 'and say what it costs');
      } finally { s.cleanup(); }
      // And the other half: a declaration kept while the budget asks nothing.
      const off = scratch({ units: ['alpha'], lane: { quick: true }, rerun: { maxUnits: 0, maxMs: 0 } });
      try {
        const res = runGate(off.dir, 'doctor');
        assertOut(res, 'is never asked after all', 'a budget of zero is a decision, and it is reported');
      } finally { off.cleanup(); }
    },
  },
  {
    id: 'a-declaration-nobody-can-honour-is-refused-at-the-config',
    name: 'rerun on a gate with no units, and a re-run command that would run the whole lane',
    run() {
      const bad = [
        [{ gate: 'docs-links', rerun: true }, 'has no unit to run alone'],
        [{ gate: 'gate-probes', rerun: { units: 'x', run: 'y {unit}' } }, 'is `true` or `false`'],
        [{ name: 'a', run: 'b', rerun: { units: '^FAIL (.+)$', run: 'npm test' } }, 'no `{unit}` in it'],
        [{ name: 'a', run: 'b', rerun: { units: '(', run: 'x {unit}' } }, 'not a regexp'],
        [{ name: 'a', run: 'b', rerun: { units: '^x$' } }, 'rerun.run must be a command line'],
      ];
      for (const [step, expected] of bad) {
        const s = gitScratch({
          config: {
            ticketPrefixes: ['DEMO'],
            board: { dir: 'backlog', columnFrom: 'front-matter', columnKey: 'status', columns: ['backlog'] },
            ready: { steps: [step] },
          },
          files: { 'backlog/DEMO-1.md': '---\nid: DEMO-1\nstatus: backlog\n---\n\n# DEMO-1 — a card\n' },
        });
        try {
          const res = runGate(s.dir, 'ready');
          assertStatus(res, 2, `${JSON.stringify(step)} must be refused, not run`);
          assertOut(res, expected, 'and the refusal must say what is wrong');
        } finally { s.cleanup(); }
      }
    },
  },
];
