/**
 * Probes for the adoption dashboard (SG-E4).
 *
 * The card asks whether a rollout is working, and the only way that question
 * gets answered dishonestly is by arithmetic nobody checked. So most of these
 * are over the pure reductions, and each one names the wrong answer it refuses:
 *
 *   no ledger is `null`, not zero — a repository that never ran the umbrella
 *   must not read as one that ran it cleanly.
 *   a `--quick` run is never added to a full one, or a rollout can improve its
 *   ready rate by running the cheap half more often.
 *   a RUN is not a pull request, and the window says so in runs and dates.
 *   a verdict nobody recognises is counted, not dropped.
 *   the newest measurement per repository wins WHOEVER TOOK IT, which is the
 *   property that makes the weekly job safe: a runner cannot see the four
 *   source repositories, and a job that rewrote the table would delete them.
 *
 * Five more drive the command end to end against scratch repositories, which
 * is why it takes `--repo`: a tool nobody can point at a fixture is a tool
 * nobody can probe.
 */

import { mkdirSync, writeFileSync, readFileSync, existsSync, renameSync } from 'node:fs';
import { join } from 'node:path';

import {
  window as ledgerWindow, verdictMix, laneMix, newestPer, staleness, caveats, adoptionRow,
  RUN_VERDICTS, carryLedger, LEDGER_SEEN,
} from '../_core.mjs';
import { ProbeFailure, scratch, runTool } from './_harness.mjs';

/** A run line, with only the fields the reductions read. */
const run = ({ when, verdict = 'READY', quick = false, suspicious = [], steps = [] }) => ({
  when, version: '0.2.0', head: 'a'.repeat(40), quick, verdict, suspicious, steps,
});

const step = (name, verdict, ms) => ({ name, kind: 'gate', verdict, ms, probes: null, disqualified: null });

/** Newest first, the way `readLedger` returns a ledger. */
const LINES = [
  run({ when: '2026-12-01T10:00:00.000Z', verdict: 'NOT READY', steps: [step('board', 'fail', 140), step('spec-gate', 'pass', 100)] }),
  run({ when: '2026-11-30T10:00:00.000Z', verdict: 'READY', quick: true, steps: [step('spec-gate', 'pass', 120)] }),
  run({ when: '2026-11-29T10:00:00.000Z', verdict: 'READY', steps: [step('board', 'pass', 100), step('spec-gate', 'pass', 110)] }),
  run({ when: '2026-11-28T10:00:00.000Z', verdict: 'CANNOT VERIFY', suspicious: ['the host slept'], steps: [step('board', 'cannot verify', 90)] }),
];

/** A scratch repository that has adopted: a config, a spec and a ledger. */
function adopted({ ledger = LINES, config = null } = {}) {
  const s = scratch({
    config: config ?? {
      ready: { steps: [{ gate: 'board' }], ledger: '.specgate/ready.jsonl' },
      board: { dir: 'backlog', columnFrom: 'front-matter', columnKey: 'status', columns: ['backlog', 'done'] },
    },
    files: { 'backlog/DEMO-1.md': '---\nid: DEMO-1\nstatus: backlog\n---\n\n# DEMO-1 — a card\n' },
  });
  if (ledger !== null) {
    mkdirSync(join(s.dir, '.specgate'), { recursive: true });
    writeFileSync(
      join(s.dir, '.specgate/ready.jsonl'),
      `${ledger.map((l) => JSON.stringify(l)).join('\n')}\n`,
    );
  }
  return s;
}

/** The tool, pointed at scratch everything: never the real `docs/`. */
function dash(dir, repos, extra = [], env = null) {
  const args = [...repos.flatMap((r) => ['--repo', r]), '--ledger', join(dir, 'dash.jsonl'), '--out', join(dir, 'dash.md'), ...extra];
  return runTool(dir, 'adoption-dashboard', args, env);
}

const eq = (got, want, what) => {
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new ProbeFailure(`${what}: got ${a}, want ${b}`);
};

/** A stored line, in the shape the dashboard's own file keeps. */
const stored = ({ key = 'specgate', when, host, seen, runs = null }) => ({
  key, name: key, when, host, ledgerSeen: seen,
  tree: { specs: 1, statements: 6, fail: 0, warn: 0, source: 'tree' },
  gates: { usable: 10, unusable: 5, of: 15, source: 'config' },
  window: runs === null ? null : { runs, asked: 100, short: true, newest: when, oldest: when, days: 1 },
  verdicts: runs === null ? { ledger: false, runs: null } : { ledger: true, runs },
  lanes: runs === null ? null : [{ lane: 'board', runs, pass: runs, fail: 0, cannotVerify: 0, medianMs: 1, lastVerdict: 'pass' }],
  adopted: runs !== null,
});

export const probes = [
  {
    id: 'a-host-that-could-not-read-a-ledger-does-not-replace-one-that-did',
    name: 'SG-E8: the weekly runner would have wiped the only row with evidence',
    run() {
      const laptop = stored({ when: '2026-12-02T10:00:00.000Z', host: 'a developer checkout', seen: 'read', runs: 61 });
      const runner = stored({ when: '2026-12-03T03:00:00.000Z', host: 'a CI runner', seen: 'invisible' });
      // `newestPer` alone does what the card describes: the newer line wins
      // WHOLE, and 61 runs become nothing.
      const newest = newestPer([laptop, runner]);
      eq(newest.length, 1, 'one row per repository');
      eq(newest[0].verdicts.ledger, false, 'and without carryLedger the evidence is gone');

      const carried = carryLedger(newest, [laptop, runner]);
      eq(carried[0].verdicts.runs, 61, 'the numbers survive a host that could not look');
      eq(carried[0].window.runs, 61, 'including the window');
      eq(carried[0].lanes.length, 1, 'and the per-lane half');
      eq(carried[0].carried.host, 'a developer checkout', 'attributed to the host that read it');
      eq(carried[0].carried.when, '2026-12-02T10:00:00.000Z', 'with its own date, so the row goes stale rather than empty');
      eq(carried[0].when, '2026-12-03T03:00:00.000Z', 'the ROW is still the newest measurement');
    },
  },
  {
    id: 'absent-is-not-carried-because-there-is-nothing-to-carry',
    name: 'a repository that has never run the umbrella must keep saying so',
    run() {
      // The distinction the tool had one word for: `absent` is "looked for,
      // genuinely none" and `invisible` is "declared, not in this checkout".
      // Carrying an absent row would invent a history for a repository that
      // has none, which is the opposite failure and the worse one.
      const old = stored({ key: 'app', when: '2026-11-01T10:00:00.000Z', host: 'a developer checkout', seen: 'read', runs: 5 });
      const now = stored({ key: 'app', when: '2026-12-02T10:00:00.000Z', host: 'a developer checkout', seen: 'absent' });
      const carried = carryLedger(newestPer([old, now]), [old, now]);
      eq(carried[0].verdicts.ledger, false, 'an absent ledger stays absent');
      eq(carried[0].carried, undefined, 'and nothing is attributed to anybody');
      eq(LEDGER_SEEN.length, 3, 'three answers, not two');
    },
  },
  {
    id: 'carrying-takes-the-newest-reading-not-the-first',
    name: 'two hosts that read it, then one that cannot',
    run() {
      const older = stored({ when: '2026-11-01T10:00:00.000Z', host: 'a developer checkout', seen: 'read', runs: 7 });
      const newer = stored({ when: '2026-12-01T10:00:00.000Z', host: 'a CI runner', seen: 'read', runs: 59 });
      const blind = stored({ when: '2026-12-03T10:00:00.000Z', host: 'another runner', seen: 'invisible' });
      const carried = carryLedger(newestPer([older, newer, blind]), [older, newer, blind]);
      eq(carried[0].verdicts.runs, 59, 'the newest READING wins, not the oldest');
      eq(carried[0].carried.host, 'a CI runner', 'and it says whose it is');
      // A line with no date cannot be ordered and must not be carried.
      const undated = { ...newer, when: 'not a date' };
      eq(carryLedger([blind], [undated])[0].carried, undefined, 'an unorderable line is not evidence');
    },
  },
  {
    id: 'the-dashboard-reads-a-repository-and-its-ledger',
    name: 'one command, one row, and the verdicts come from that repository\'s own ledger',
    baseline: true,
    run() {
      const s = adopted();
      try {
        const res = dash(s.dir, [s.dir]);
        if (res.status !== 0) {
          throw new ProbeFailure(`the dashboard exited ${res.status}:\n${res.out}`);
        }
        for (const [needle, what] of [
          ['3 run(s)', 'the lane that ran in three of the four'],
          ['1✓ 1✗ 1?', 'and how it came out, with the cannot-verify of its own'],
          ['over 3 day(s)', 'the window in days, because four runs is not four pull requests'],
          ['a RUN is not a pull request', 'and the table says that in those words'],
          ['1 quick / 3 full', 'with the quick runs counted apart'],
        ]) {
          if (!res.out.includes(needle)) {
            throw new ProbeFailure(`the table does not show ${JSON.stringify(needle)} — ${what}\n${res.out}`);
          }
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'no-ledger-is-null-and-never-zero',
    name: 'a repository that has never run the umbrella must not read as one that ran it cleanly',
    run() {
      const mix = verdictMix(null);
      if (mix.ledger !== false || mix.runs !== null || mix.full !== null) {
        throw new ProbeFailure(
          `a missing ledger came back as ${JSON.stringify(mix)}. Zero runs and no record are `
          + 'different facts, and only one of them is good news.',
        );
      }
      const row = adoptionRow({ name: 'nobody', tree: null, gates: null, ledger: null });
      if (row.adopted !== false || row.window !== null) {
        throw new ProbeFailure('a repository with no ledger was reported as adopted');
      }
    },
  },
  {
    id: 'a-quick-run-is-never-added-to-a-full-one',
    name: 'the two are counted apart, because the cheap half skips the probes and the history gates',
    run() {
      const mix = verdictMix(LINES);
      if (mix.quick.runs !== 1 || mix.full.runs !== 3 || mix.runs !== 4) {
        throw new ProbeFailure(
          `quick ${mix.quick.runs}, full ${mix.full.runs}, total ${mix.runs} — wanted 1, 3 and 4`,
        );
      }
      if ((mix.full.byVerdict.READY ?? 0) !== 1) {
        throw new ProbeFailure(
          `${mix.full.byVerdict.READY} full READY runs, wanted 1: the quick one must not be in it. `
          + 'A rollout that pools them raises its ready rate by running `--quick` more often.',
        );
      }
      if ((mix.quick.byVerdict.READY ?? 0) !== 1) {
        throw new ProbeFailure('the quick run lost its own verdict');
      }
    },
  },
  {
    id: 'a-run-is-not-a-pull-request-and-the-window-says-so',
    name: 'the window is named in runs and dates, and says when it is shorter than asked',
    run() {
      const w = ledgerWindow(LINES, 100);
      if (w.runs !== 4 || w.asked !== 100 || w.short !== true) {
        throw new ProbeFailure(`the window came back ${JSON.stringify({ runs: w.runs, asked: w.asked, short: w.short })}`);
      }
      if (w.newest !== '2026-12-01T10:00:00.000Z' || w.oldest !== '2026-11-28T10:00:00.000Z' || w.days !== 3) {
        throw new ProbeFailure(
          `the window's dates are ${w.oldest} to ${w.newest} over ${w.days} day(s). "The last 100" `
          + 'over four runs is four runs, and a reader not told that will compare it with a '
          + 'repository that has a hundred.',
        );
      }
      const two = ledgerWindow(LINES, 2);
      if (two.runs !== 2 || two.short !== false || two.newest !== '2026-12-01T10:00:00.000Z') {
        throw new ProbeFailure('a limit smaller than the ledger must take the NEWEST runs');
      }
    },
  },
  {
    id: 'a-verdict-nobody-recognises-is-counted-not-dropped',
    name: 'a ledger written by a newer version does not quietly shrink the denominator',
    run() {
      const mix = verdictMix([...LINES, run({ when: '2026-11-27T10:00:00.000Z', verdict: 'GREEN' })]);
      if (mix.runs !== 5) {
        throw new ProbeFailure(`${mix.runs} runs of 5 — a line with an unknown verdict was dropped`);
      }
      if ((mix.full.byVerdict.unrecognised ?? 0) !== 1) {
        throw new ProbeFailure(
          `an unknown verdict landed in ${JSON.stringify(mix.full.byVerdict)}. It must not become a `
          + `READY, and ${RUN_VERDICTS.join('/')} is the vocabulary it is checked against.`,
        );
      }
    },
  },
  {
    id: 'a-disqualified-run-is-counted-apart-from-its-verdict',
    name: 'the fingerprint already turned it into CANNOT VERIFY; counting it twice charges one run twice',
    run() {
      const mix = verdictMix(LINES);
      if (mix.disqualified !== 1) {
        throw new ProbeFailure(`${mix.disqualified} disqualified, wanted 1`);
      }
      if ((mix.full.byVerdict['CANNOT VERIFY'] ?? 0) !== 1 || mix.full.runs !== 3) {
        throw new ProbeFailure(
          'the disqualified run must keep its own verdict AND be counted once: '
          + JSON.stringify(mix.full),
        );
      }
    },
  },
  {
    id: 'a-lane-nobody-has-run-is-not-on',
    name: 'the lane table comes from the runs, not from what a config declares',
    run() {
      const lanes = laneMix(LINES);
      const names = lanes.map((l) => l.lane);
      if (names.length !== 2 || !names.includes('board') || !names.includes('spec-gate')) {
        throw new ProbeFailure(`lanes ${names.join(', ')} — only what ran may appear`);
      }
      const board = lanes.find((l) => l.lane === 'board');
      if (board.runs !== 3 || board.pass !== 1 || board.fail !== 1 || board.cannotVerify !== 1) {
        throw new ProbeFailure(`board came out ${JSON.stringify(board)}`);
      }
      // Newest first, so the last verdict is the first line's.
      if (board.lastVerdict !== 'fail') {
        throw new ProbeFailure(
          `board's last verdict is ${board.lastVerdict}, and the newest line says fail. A dashboard `
          + 'showing the oldest verdict as current is worse than one showing none.',
        );
      }
      if (board.medianMs !== 100) {
        throw new ProbeFailure(
          `board's median is ${board.medianMs} of 90, 100, 140 — wanted 100. The MEAN is 110, and a `
          + 'mean over lane times is a number about the mix rather than about the lane.',
        );
      }
    },
  },
  {
    id: 'the-newest-measurement-per-repository-wins-whoever-took-it',
    name: 'the property the weekly job rests on: a host updates its own rows and clears nobody else\'s',
    run() {
      const lines = [
        { when: '2026-11-20T10:00:00.000Z', host: 'a developer checkout', key: 'laptop-only', name: 'A' },
        { when: '2026-12-01T10:00:00.000Z', host: 'a CI runner', key: 'self', name: 'B' },
        { when: '2026-11-25T10:00:00.000Z', host: 'a developer checkout', key: 'self', name: 'B' },
      ];
      const merged = newestPer(lines);
      if (merged.length !== 2) {
        throw new ProbeFailure(`${merged.length} rows of 2 — a key appearing twice must collapse`);
      }
      const self = merged.find((m) => m.key === 'self');
      if (self.when !== '2026-12-01T10:00:00.000Z' || self.host !== 'a CI runner') {
        throw new ProbeFailure(`the newest line for 'self' is ${self.when} from ${self.host}`);
      }
      if (!merged.some((m) => m.key === 'laptop-only')) {
        throw new ProbeFailure(
          'a row only one host can see was lost. That is the whole hazard: a weekly job on a '
          + 'runner cannot see the repositories on a laptop, and rewriting would delete them.',
        );
      }
      // Out of order and with a tie: the later line in the file wins, so
      // re-running on one day overwrites rather than duplicating.
      const tie = newestPer([
        { when: '2026-12-01T10:00:00.000Z', key: 'x', name: 'first' },
        { when: '2026-12-01T10:00:00.000Z', key: 'x', name: 'second' },
      ]);
      if (tie.length !== 1 || tie[0].name !== 'second') {
        throw new ProbeFailure(`a tie came out ${JSON.stringify(tie)} — the later line must win`);
      }
    },
  },
  {
    id: 'a-row-nobody-refreshed-goes-stale-rather-than-missing',
    name: 'staleness is days against a clock the caller supplies, and unreadable dates are null',
    run() {
      const age = staleness({ when: '2026-11-21T10:00:00.000Z' }, '2026-12-01T10:00:00.000Z');
      if (age !== 10) throw new ProbeFailure(`ten days came out ${age}`);
      for (const bad of [{ when: 'yesterday' }, {}, null]) {
        if (staleness(bad, '2026-12-01T10:00:00.000Z') !== null) {
          throw new ProbeFailure(`${JSON.stringify(bad)} produced an age`);
        }
      }
      if (staleness({ when: '2026-12-01T10:00:00.000Z' }, 'now') !== null) {
        throw new ProbeFailure('an unreadable clock produced an age');
      }
    },
  },
  {
    id: 'the-caveats-shrink-as-the-rollout-becomes-real',
    name: 'each line is emitted only when the data has that shape, so the list is not a disclaimer',
    run() {
      const withLedger = adoptionRow({ name: 'A', ledger: LINES.filter((l) => l.quick !== true) });
      const without = adoptionRow({ name: 'B', ledger: null });
      const mixed = caveats([withLedger, without]);
      if (!mixed.some((c) => c.includes('no ledger'))) {
        throw new ProbeFailure('a repository with no ledger was not called out');
      }
      if (mixed.some((c) => c.includes('`--quick` run is not a full run'))) {
        throw new ProbeFailure('the quick caveat was emitted for a ledger with no quick runs');
      }
      const all = caveats([withLedger]);
      if (all.some((c) => c.includes('no ledger'))) {
        throw new ProbeFailure(
          'the no-ledger caveat survived a table where every repository has one. A caveat list '
          + 'that never shrinks is a disclaimer, and a reader learns to skip it.',
        );
      }
      if (!all.some((c) => c.includes('not a pull request'))) {
        throw new ProbeFailure('the run-versus-PR caveat must stand as long as any ledger is read');
      }
    },
  },
  {
    id: 'a-repository-with-nothing-to-read-is-dashes-not-zeros',
    name: 'a directory with no config reports null with the reason, never a clean corpus',
    run() {
      const s = scratch({ config: null, specs: {} });
      try {
        const res = dash(s.dir, [s.dir]);
        if (res.status !== 0) throw new ProbeFailure(`the dashboard exited ${res.status}:\n${res.out}`);
        if (!res.out.includes('nothing could be read')) {
          throw new ProbeFailure(
            `a directory with no config was reported as:\n${res.out}\nMEASURED before this probe `
            + 'existed: it printed `0 specs, 0 statements, 0 fail, 0/0 gates`, which reads as a '
            + 'repository in perfect shape.',
          );
        }
        if (/\s0\s+0\s+0\s/.test(res.out)) {
          throw new ProbeFailure(`zeros where nothing could be read:\n${res.out}`);
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-declared-ledger-nobody-can-see-is-not-a-ledger-nobody-wrote',
    name: 'SG-E8: this probe used to assert the false half of that sentence',
    run() {
      // `adopted({ ledger: null })` DECLARES `.specgate/ready.jsonl` and does
      // not write it — which is a repository whose ledger this host cannot
      // see, not one that has never run. The tool said "the umbrella has never
      // run here" for both, and this probe asserted it, because the
      // distinction did not exist to assert.
      const s = adopted({ ledger: null });
      try {
        const res = dash(s.dir, [s.dir]);
        if (!res.out.includes('not in this checkout')) {
          throw new ProbeFailure(`a declared ledger that is missing was reported as:\n${res.out}`);
        }
        if (res.out.includes('has never run here')) {
          throw new ProbeFailure('a host that could not look must not claim nothing happened');
        }
        // And the other half of the distinction: a config that declares no
        // ledger at all. THERE nothing has been recorded, and saying so is the
        // point of the table.
        const none = adopted({
          ledger: null,
          config: {
            ready: { steps: [{ gate: 'board' }] },
            board: { dir: 'backlog', columnFrom: 'front-matter', columnKey: 'status', columns: ['backlog', 'done'] },
          },
        });
        try {
          const out = dash(none.dir, [none.dir]);
          if (!out.out.includes('declares none')) {
            throw new ProbeFailure(`a config with no ledger declared was reported as:\n${out.out}`);
          }
        } finally { none.cleanup(); }
        if (res.out.includes('a RUN is not a pull request')) {
          throw new ProbeFailure(
            'the run-versus-PR caveat appeared for a table with no runs in it at all',
          );
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-host-that-cannot-see-the-ledger-does-not-empty-the-row-it-wrote',
    name: 'SG-E8 end to end: the same repository, read once and then invisible',
    run() {
      // FOUND BY MUTATION: the three pure probes above cover `carryLedger` and
      // none of them covers the TOOL using it — removing the call survived all
      // three, and so did flipping the `invisible` flag to `absent`, because
      // the row's prose is set separately from the flag that drives carrying.
      // This is the only probe here that measures both.
      const s = adopted();
      try {
        const first = dash(s.dir, [s.dir], ['--write']);
        if (first.status !== 0) throw new ProbeFailure(`the first write exited ${first.status}:\n${first.out}`);
        const read = readFileSync(join(s.dir, 'dash.md'), 'utf8');
        if (!/\b4\b/.test(read)) throw new ProbeFailure(`the first table has no run count in it:\n${read}`);

        // The ledger goes out of sight without going away — a runner's
        // checkout, or any clone, since `.specgate/` is gitignored by default.
        renameSync(join(s.dir, '.specgate'), join(s.dir, '.specgate-hidden'));
        const blind = dash(s.dir, [s.dir], ['--write']);
        if (blind.status !== 0) throw new ProbeFailure(`the blind write exited ${blind.status}:\n${blind.out}`);
        // A THIRD run, for the reason the probe below records: a run renders
        // from what it read BEFORE appending, so the loss only shows up the
        // next time anybody looks.
        const after = dash(s.dir, [s.dir], ['--write']);
        if (after.status !== 0) throw new ProbeFailure(`the third write exited ${after.status}:\n${after.out}`);
        const table = readFileSync(join(s.dir, 'dash.md'), 'utf8');
        if (!/\b4\b/.test(table) || /no ledger/.test(table)) {
          throw new ProbeFailure(
            `a host that could not see the ledger emptied the row anyway:\n${table}`,
          );
        }
        if (!table.includes('not visible to')) {
          throw new ProbeFailure(`the carried numbers must say whose they are:\n${table}`);
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-second-host-does-not-delete-the-rows-it-cannot-see',
    name: 'the weekly job, rehearsed: two hosts, one file, and both rows still in the table',
    run() {
      const a = adopted();
      const b = adopted();
      try {
        // Host one sees both repositories and records them.
        const first = dash(a.dir, [a.dir, b.dir], ['--write']);
        if (first.status !== 0) throw new ProbeFailure(`the first write exited ${first.status}:\n${first.out}`);
        // Host two sees only one — the shape of a runner that has a checkout of
        // this repository and nothing else.
        const second = dash(a.dir, [a.dir], ['--write']);
        if (second.status !== 0) throw new ProbeFailure(`the second write exited ${second.status}:\n${second.out}`);
        // A THIRD run, and it is what makes this probe measure the property it
        // names. A run renders from what it read BEFORE appending, so a tool
        // that rewrote the file would still print both rows on the run that
        // destroyed one — the loss only shows up the next time anybody looks.
        // Measured, by mutating the append into a write: the second run's
        // table was still right.
        const third = dash(a.dir, [a.dir], ['--write']);
        if (third.status !== 0) throw new ProbeFailure(`the third write exited ${third.status}:\n${third.out}`);
        const table = readFileSync(join(a.dir, 'dash.md'), 'utf8');
        for (const dir of [a.dir, b.dir]) {
          const name = dir.split('/').pop();
          if (!table.includes(name)) {
            throw new ProbeFailure(
              `${name} is not in the rendered table after a host that could not see it ran. A `
              + 'scheduled job would delete four rows every week.\n' + table,
            );
          }
        }
        const lines = readFileSync(join(a.dir, 'dash.jsonl'), 'utf8').trim().split('\n');
        if (lines.length !== 4) {
          throw new ProbeFailure(
            `${lines.length} lines of 4 — the file is APPEND-only, so writes of two, one and one `
            + 'row are four lines, and the table is the newest per repository',
          );
        }
      } finally { a.cleanup(); b.cleanup(); }
    },
  },
  {
    id: 'the-written-table-says-which-host-wrote-it-and-when',
    name: 'a dashboard that does not say where it was measured cannot be read a week later',
    run() {
      // The host kind is PINNED through the environment, both ways, and a
      // fresh scratch repository per run so the second table cannot pass on
      // the first one's row. It used to assert the literal
      // `developer checkout` against whatever host happened to run it: the
      // tool reads `CI`, a runner therefore writes `a CI runner`, and the
      // probe could only pass off a runner. Nothing noticed until this
      // repository's first CI run, because until then it had no remote.
      for (const [ci, host] of [['', 'a developer checkout'], ['true', 'a CI runner']]) {
        const s = adopted();
        try {
          const res = dash(s.dir, [s.dir], ['--write'], { CI: ci });
          if (res.status !== 0) throw new ProbeFailure(`CI=${JSON.stringify(ci)} exited ${res.status}:\n${res.out}`);
          const at = join(s.dir, 'dash.md');
          if (!existsSync(at)) throw new ProbeFailure(`CI=${JSON.stringify(ci)}: --write wrote no table`);
          const table = readFileSync(at, 'utf8');
          for (const [needle, what] of [
            [host, 'the kind of host'],
            [new Date().toISOString().slice(0, 7), 'and the date it was written'],
            ['git history', 'and where the trend lives'],
          ]) {
            if (!table.includes(needle)) {
              throw new ProbeFailure(
                `CI=${JSON.stringify(ci)}: the written table does not carry ${JSON.stringify(needle)} — ${what}`,
              );
            }
          }
        } finally { s.cleanup(); }
      }
    },
  },
];
