/**
 * Probes for the umbrella and the lane table.
 *
 * The umbrella checks nothing itself, so what these probe is the only thing it
 * decides: the header. And the one defect that matters here is historical and
 * specific — one source repository's block counted red markers with a **regexp
 * over the child's prose**, so re-wording a line in a gate made the block read
 * "0 red" under a READY header while the child was refusing.
 *
 * `the-verdict-is-never-read-from-prose` plants exactly that: a step whose
 * output says everything is fine and whose exit status is 1.
 */

import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

// Core for the rules, never `../ready.mjs`: the gate imports the probe runner
// to count probes, so a probe group that imported the gate would close a cycle
// around a top-level await — measured, as exit 13 and nothing else.
import { stepVerdict, plan, applyLedger, probeLaneRan } from '../_core.mjs';
import {
  gitScratch, runGate, runCli, assertStatus, assertOut, assertNotOut, ProbeFailure,
} from './_harness.mjs';

/** A repository whose declared lanes all pass: three tree gates and no more. */
function scratch({ steps, ledger = null, files = {} } = {}) {
  return gitScratch({
    config: {
      ticketPrefixes: ['DEMO'],
      board: { dir: 'backlog', columnFrom: 'front-matter', columnKey: 'status', columns: ['backlog', 'done'] },
      ready: { steps, ...(ledger ? { ledger } : {}) },
    },
    files: {
      'backlog/DEMO-1.md': '---\nid: DEMO-1\nstatus: backlog\n---\n\n# DEMO-1 — a card\n',
      ...files,
    },
  });
}

const PASSING = [
  { gate: 'spec-gate', quick: true },
  { gate: 'docs-links', quick: true },
  { gate: 'board' },
];

function run(s, args = []) {
  return runGate(s.dir, 'ready', args);
}

export const probes = [
  {
    id: 'the-verdict-is-never-read-from-prose',
    name: 'MEASURED defect: a step whose output says "0 red" and whose exit status is 1',
    run() {
      // A command step, because this is about the law and not about any gate:
      // the status is 1 and every word of the output says otherwise.
      const s = scratch({
        steps: [
          { name: 'a lying step', run: 'echo "✓ all gates green — 0 red, 0 problems" && exit 1' },
          ...PASSING,
        ],
      });
      try {
        const res = run(s);
        assertStatus(res, 1, 'a step that failed while saying it had not');
        assertOut(res, 'NOT READY', 'the header must come from the status');
        assertNotOut(res, '✓ a lying step', 'and the step must not be marked as passing');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-law-over-two-machine-facts',
    name: 'exit status and the child\'s own JSON, and nothing else, decide a step',
    run() {
      const cases = [
        [0, '{"status":0,"findings":[]}', 'pass', 'both agree it passed'],
        [1, '{"status":1,"findings":[]}', 'fail', 'both agree it failed'],
        [2, '{"status":2,"findings":[]}', 'cannot verify', 'a gate that could not run'],
        [0, 'everything is fine ✓ 0 red', 'cannot verify', 'prose instead of a verdict'],
        [1, 'everything is fine ✓ 0 red', 'fail', 'prose cannot rescue a non-zero status'],
        [0, '{"status":1,"findings":[]}', 'fail', 'the two disagree: the stricter wins'],
        [0, '{"status":2}', 'cannot verify', 'the two disagree the other way'],
        [0, '{"ok":true}', 'cannot verify', 'JSON of a shape nobody here recognises'],
        [0, '', 'cannot verify', 'nothing at all'],
      ];
      for (const [status, out, want, what] of cases) {
        const got = stepVerdict(status, out).verdict;
        if (got !== want) {
          throw new ProbeFailure(`${what}: exit ${status} + ${JSON.stringify(out)} should be ${want}, got ${got}`);
        }
      }
      // And the disagreement is reported rather than smoothed over.
      if (!stepVerdict(0, '{"status":1}').note?.includes('disagree')) {
        throw new ProbeFailure('a step whose status and verdict disagree must say so in the block');
      }
    },
  },
  {
    id: 'baseline',
    baseline: true,
    name: 'every declared lane passing is READY, on a named commit',
    run() {
      const s = scratch({ steps: PASSING });
      try {
        const res = run(s);
        assertStatus(res, 0, 'three passing lanes');
        assertOut(res, '✓ READY', 'the header');
        assertOut(res, '3 step(s) on ', 'with the step count and the commit it ran on');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-lane-that-cannot-run-is-not-a-pass',
    name: 'a gate the repository requires and that could not run makes it NOT READY',
    run() {
      // `board` with no board directory is the ordinary cannot-run case.
      const s = gitScratch({
        config: { ticketPrefixes: ['DEMO'], ready: { steps: [{ gate: 'board' }] } },
      });
      try {
        const res = run(s);
        assertStatus(res, 1, 'a required lane that could not run');
        assertOut(res, 'cannot verify', 'the third verdict, not a pass');
        assertOut(res, 'NOT READY', 'and the header follows it');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-command-is-marked-as-a-command',
    name: 'a repository command has only an exit status, and the block says so',
    run() {
      const s = scratch({ steps: [{ name: 'lint', run: 'exit 0' }, ...PASSING] });
      try {
        const res = run(s);
        assertStatus(res, 0, 'a passing command');
        assertOut(res, '(command: exit status only)', 'so nobody reads its zero as a gate verdict');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-probes-run-first-whatever-the-order',
    name: "the umbrella's one opinion, and it is declared",
    run() {
      const steps = [...PASSING, { gate: 'gate-probes' }];
      const ordered = plan({ ready: { steps } }, false);
      if (ordered[0].gate !== 'gate-probes') {
        throw new ProbeFailure(
          `gate-probes was left at position ${ordered.findIndex((s) => s.gate === 'gate-probes')}. ` +
          'A gate set nobody checked makes every verdict under it meaningless, so it must not be ' +
          'a step somebody puts last by accident.',
        );
      }
    },
  },
  {
    id: 'quick-is-the-inner-loop-and-says-what-it-skipped',
    name: '--quick runs the quick lanes only, and refuses to look like a full run',
    run() {
      const s = scratch({ steps: PASSING });
      try {
        const res = run(s, ['--quick']);
        assertStatus(res, 0, 'the quick subset');
        assertOut(res, '2 step(s)', 'only the lanes marked quick');
        assertOut(res, 'NOT sufficient for a pull request', 'and it says so');
        assertOut(res, 'neither were the probes', 'including that the gate set was not checked');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-lane-with-no-probes-is-disqualified',
    name: 'a gate without probes is cannot-verify, whatever it said about the repository',
    run() {
      // Every gate in this framework HAS probes, so the rule is exercised on
      // the rule rather than on a repository that cannot exist.
      const steps = [
        { kind: 'gate', gate: 'spec-gate', name: 'spec-gate', verdict: 'pass' },
        { kind: 'gate', gate: 'board', name: 'board', verdict: 'pass' },
        { kind: 'gate', gate: 'gate-probes', name: 'gate-probes', verdict: 'pass' },
        { kind: 'command', gate: null, name: 'lint', verdict: 'pass' },
      ];
      applyLedger(steps, [['spec-gate', 50], ['board', 0]]);
      const board = steps.find((x) => x.gate === 'board');
      if (board.verdict !== 'cannot verify') {
        throw new ProbeFailure(
          `a gate with no probes must be cannot-verify, got ${board.verdict}. That is the machine ` +
          "form of this framework's second rule, and the reason three gates in one repository " +
          'could be dead for weeks with their rows still in the table.',
        );
      }
      if (!String(board.disqualified).includes('no probe')) {
        throw new ProbeFailure(`the block must say WHY it was disqualified, got ${board.disqualified}`);
      }
      if (steps.find((x) => x.gate === 'spec-gate').verdict !== 'pass') {
        throw new ProbeFailure('a gate that HAS probes must keep its own verdict');
      }
      if (steps.find((x) => x.gate === 'gate-probes').verdict !== 'pass') {
        throw new ProbeFailure(
          'gate-probes must be exempt: it IS the probe runner, nothing probes it, and that is ' +
          'weak spot W6 rather than something this rule can fix',
        );
      }
      if (steps.find((x) => x.name === 'lint').verdict !== 'pass') {
        throw new ProbeFailure('a command has no probes to have, and must not be disqualified for it');
      }
    },
  },
  {
    id: 'an-empty-lane-list-is-cannot-run',
    name: 'a command that would print READY having run nothing',
    run() {
      const s = scratch({ steps: PASSING });
      try {
        // `--quick` with nothing marked quick: the list is non-empty, the quick
        // subset is not, and that must not print READY.
        const only = scratch({ steps: [{ gate: 'board' }] });
        try {
          const res = runGate(only.dir, 'ready', ['--quick']);
          assertStatus(res, 2, '--quick with no quick lane');
          assertOut(res, 'RD00', 'the cannot-run code names itself');
          assertOut(res, 'must not print READY', 'and it says why');
        } finally { only.cleanup(); }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-ledger-records-what-ran',
    name: 'one line per run: the head, the verdict, each lane and its duration',
    run() {
      const s = scratch({ steps: PASSING, ledger: '.specgate/ready.jsonl' });
      try {
        assertStatus(run(s), 0, 'a passing run');
        const at = join(s.dir, '.specgate/ready.jsonl');
        if (!existsSync(at)) throw new ProbeFailure('no ledger was written');
        const lines = readFileSync(at, 'utf8').trim().split('\n');
        assertStatus(run(s), 0, 'a second run');
        const after = readFileSync(at, 'utf8').trim().split('\n');
        if (after.length !== lines.length + 1) {
          throw new ProbeFailure(`the ledger must gain one line per run, went from ${lines.length} to ${after.length}`);
        }
        const entry = JSON.parse(after[0]);
        for (const key of ['when', 'head', 'verdict', 'steps', 'version']) {
          if (entry[key] === undefined) throw new ProbeFailure(`the ledger entry must carry ${key}`);
        }
        if (entry.head === null) throw new ProbeFailure('the ledger must name the commit it ran on');
        for (const step of entry.steps) {
          if (typeof step.ms !== 'number' || step.verdict === undefined) {
            throw new ProbeFailure(`each step needs a verdict and a duration, got ${JSON.stringify(step)}`);
          }
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-lane-table-runs-nothing',
    name: 'lights is readable before anything costs anything',
    run() {
      const s = scratch({ steps: [...PASSING, { gate: 'gate-probes' }, { name: 'lint', run: 'exit 0' }] });
      try {
        const res = runCli(s.dir, ['lights', '--json']);
        assertStatus(res, 0, 'the lane table runs nothing, so it cannot fail');
        const parsed = JSON.parse(res.out);
        const names = parsed.lanes.map((l) => l.name);
        if (names[0] !== 'gate-probes') {
          throw new ProbeFailure(`the probes come first here too, got ${names.join(', ')}`);
        }
        if (parsed.lanes.find((l) => l.name === 'lint').probes !== null) {
          throw new ProbeFailure('a command has no probes, and the table must not pretend it has');
        }
        if (parsed.lanes.find((l) => l.name === 'board').quick !== false) {
          throw new ProbeFailure('the table must say which lanes are in the inner loop');
        }
        const text = runCli(s.dir, ['lights']);
        assertOut(text, 'and nothing probes IT', 'the probe runner itself is named as unprobed');
        assertOut(text, 'exit status is all there is', 'and a command is named as a command');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'every-number-in-the-lane-table-says-what-it-counts',
    name: 'the lane table names its units and adds up its own column',
    // REVIEW FINDING, 2026-12-03: a reader meets three numbers in a few lines
    // — lanes declared, probes in the set, and the per-lane column — and the
    // old summary line read as "M probes behind those N lanes", which invites
    // summing the column and finding a third number that matches neither.
    // `doctor` compounds it by printing its own count of gates in the same
    // breath: in this repository both are ten, about different lists.
    //
    // So the table must do the reader's arithmetic for them. This probe holds
    // the printed sum against the column it summarises, which is the only
    // relation here that cannot be satisfied by rewording.
    run() {
      const s = scratch({ steps: [...PASSING, { gate: 'gate-probes' }, { name: 'lint', run: 'exit 0' }] });
      try {
        const text = runCli(s.dir, ['lights']);
        const lines = text.out.split('\n');
        const perLane = lines
          .map((l) => l.match(/^\[lights\] (\S+) +(?:quick)? +(\d+) probe\(s\)$/))
          .filter((m) => m !== null);
        if (perLane.length < 2) {
          throw new ProbeFailure(`the table must print a per-lane count to sum, got\n${text.out}`);
        }
        const actual = perLane.reduce((n, m) => n + Number(m[2]), 0);
        const summary = text.out.match(/accounts for (\d+) of them across (\d+) lane\(s\)/);
        if (summary === null) {
          throw new ProbeFailure(
            'the summary must print the column\'s own sum, so nobody reconstructs it: '
            + `no such line in\n${text.out}`,
          );
        }
        if (Number(summary[1]) !== actual) {
          throw new ProbeFailure(
            `the printed sum is ${summary[1]} and the column above it adds up to ${actual} `
            + `(${perLane.map((m) => `${m[1]}=${m[2]}`).join(' ')})`,
          );
        }
        if (Number(summary[2]) !== perLane.length) {
          throw new ProbeFailure(
            `the summary says ${summary[2]} lane(s) carry a count and ${perLane.length} do`,
          );
        }
        // And the unit, because two tens about different lists is the defect
        // this probe was written for, not the arithmetic alone.
        assertOut(text, 'steps in `ready.steps`', 'a lane must be named as what it is');
        assertOut(text, 'where the two numbers match it is a coincidence',
          'and the table must say it is not `doctor`\'s count');
        if (!/do not sum to the set/.test(text.out)) {
          throw new ProbeFailure('the table must say the column is not the set, not leave it implied');
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-childs-verdict-survives-the-pipe-whatever-its-size',
    name: 'a gate whose --json is bigger than the pipe buffer is still read, not called unreadable',
    run() {
      // MEASURED on 2026-12-01, and it is the defect this probe exists for:
      // `gate-probes --json` grew to 98 KB when it started carrying per-probe
      // timings, and `process.stdout.write` to a PIPE is asynchronous above
      // the pipe buffer while `process.exit()` does not flush what is queued.
      // The umbrella got a truncated document and said "exited 0 and printed
      // no verdict a machine can read" — correctly, and about a lane that had
      // passed. A redirect to a FILE hid it, because that write is
      // synchronous, so nothing short of the umbrella could see it.
      //
      // 600 broken links rather than a big probe set: ~103 KB of findings in
      // one gate run of about 150 ms. The size is the subject, not the gate.
      const links = ['# many broken links', ''];
      for (let i = 0; i < 600; i += 1) links.push(`- [link ${i}](missing/file-${i}.md)`);
      const s = scratch({
        steps: [{ gate: 'docs-links' }],
        files: { 'big.md': `${links.join('\n')}\n` },
      });
      try {
        const direct = runGate(s.dir, 'docs-links', ['--json']);
        if (direct.out.length < 65_536) {
          throw new ProbeFailure(
            `the fixture's --json is only ${direct.out.length} bytes, which fits in a pipe buffer `
            + 'and therefore tests nothing. Add links until it does not.',
          );
        }
        let parsed = null;
        try { parsed = JSON.parse(direct.out); } catch { parsed = null; }
        if (parsed === null || parsed.findings.length !== 600) {
          throw new ProbeFailure(
            `${direct.out.length} bytes of --json came back ${parsed === null ? 'unparseable' : `with ${parsed.findings.length} findings`}. `
            + 'A gate that cannot print its own answer through a pipe has no verdict at all.',
          );
        }
        // And the umbrella, which is who reads it: the lane must FAIL, with
        // the findings, and never "printed no verdict a machine can read".
        const res = run(s);
        assertStatus(res, 1, 'a lane with 600 broken links fails');
        assertOut(res, 'docs-links', 'the lane is named');
        assertNotOut(res, 'no verdict a machine can read', 'and its verdict was read');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-probe-count-is-not-a-probe-run',
    name: 'SG-D8: the rule read as "the probes ran" and checked that they exist',
    run() {
      // The two claims, as pure functions first. `probeLaneRan` is what
      // separates them, and `--quick` is TRUE on purpose: it skips the probe
      // set deliberately and says so in its own footer, which is a different
      // thing from a lane nobody declared.
      const withLane = [{ gate: 'spec-gate' }, { gate: 'gate-probes' }];
      const without = [{ gate: 'spec-gate' }, { gate: 'board' }];
      if (!probeLaneRan(withLane)) throw new ProbeFailure('a declared probe lane is a probe run');
      if (probeLaneRan(without)) throw new ProbeFailure('no probe lane means the probes did not run');
      if (!probeLaneRan(without, { quick: true })) {
        throw new ProbeFailure('--quick skips them deliberately and prints its own footer');
      }

      // And what it does to the lanes. `probes: 5` is a count from the tree —
      // the fact this rule used to be satisfied by.
      const steps = [
        { kind: 'gate', gate: 'spec-gate', verdict: 'pass' },
        { kind: 'gate', gate: 'gate-probes', verdict: 'pass' },
        { kind: 'command', name: 'a command', verdict: 'pass' },
      ];
      const ran = applyLedger(steps.map((s) => ({ ...s })), [['spec-gate', 5]], { probesRan: true });
      if (ran[0].verdict !== 'pass') throw new ProbeFailure('a lane whose probes ran is untouched');

      const notRun = applyLedger(steps.map((s) => ({ ...s })), [['spec-gate', 5]], { probesRan: false });
      if (notRun[0].verdict !== 'cannot verify' || !/did not run/.test(notRun[0].disqualified ?? '')) {
        throw new ProbeFailure(
          `a gate lane whose probes did not run is cannot-verify and says so: ${JSON.stringify(notRun[0])}`,
        );
      }
      if (notRun[0].probes !== 5) throw new ProbeFailure('and the count stays visible beside it');
      if (notRun[1].verdict !== 'pass') throw new ProbeFailure('gate-probes itself is exempt (W6)');
      if (notRun[2].verdict !== 'pass') throw new ProbeFailure('a command has only an exit status');
    },
  },
  {
    id: 'a-declaration-with-no-probe-lane-is-a-note-until-0-5-0',
    name: 'the rule arrives as a note, because READY without a probe lane is what adopters have today',
    run() {
      // PASSING has no `gate-probes` lane, which is the configuration this
      // whole probe is about — and the one every fixture in this pack uses.
      const s = scratch({ steps: PASSING });
      try {
        const res = run(s);
        assertStatus(res, 0, 'a declaration with no probe lane still passes at 0.4.0');
        assertOut(res, '! RD02', 'and says so as a NOTE, with the code');
        assertOut(res, 'none of them was asked', 'naming what did not happen');
        assertOut(res, 'until 0.5.0', 'and when it stops being a note');
        assertOut(res, 'READY', 'the verdict is unchanged while it is a note');
        // And the DECLARATION says it too, before anything has run: `lights`
        // is where somebody reads "which lanes must be green", and "nothing
        // will check that they work" belongs in that answer.
        const table = runCli(s.dir, ['lights']);
        assertStatus(table, 0, 'lights runs nothing and still answers');
        assertOut(table, 'RD02', 'the lane table names the rule');
        assertOut(table, 'fact about the checkout', 'and what the counts above it are worth');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'harden-makes-the-probe-rule-bite-today',
    name: 'how a repository prices the 0.5.0 upgrade before taking it',
    run() {
      const s = gitScratch({
        config: {
          ticketPrefixes: ['DEMO'],
          rules: { harden: ['RD02'] },
          ready: { steps: [{ gate: 'spec-gate', quick: true }, { gate: 'docs-links', quick: true }] },
        },
      });
      try {
        const res = run(s);
        assertStatus(res, 1, 'hardened: the gates ran and nothing checked that they work');
        assertOut(res, '✗ RD02', 'the same code, no longer a note');
        assertOut(res, 'cannot verify', 'and every gate lane is disqualified');
        assertNotOut(res, 'until 0.5.0', 'a hardened rule does not advertise a note period');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-narrowed-probe-lane-names-the-gates-nothing-asked-about',
    name: 'a lane that RAN is not a lane that asked about this gate',
    run() {
      // MEASURED before the branch that makes this pass: this exact config
      // printed READY, status 0, no finding of any kind, and credited
      // docs-links with the 11 probes in the tree while the 15 the lane
      // actually asked were `test-cases`'s. "It has a probe" meant "a probe
      // exists somewhere in this checkout" — the claim RD02 was written to
      // stop meaning, one level above where it was fixed.
      const s = gitScratch({
        config: {
          ticketPrefixes: ['DEMO'],
          ready: {
            steps: [
              { gate: 'docs-links' },
              { gate: 'gate-probes', args: ['--gate', 'test-cases'] },
            ],
          },
        },
      });
      try {
        const res = run(s);
        assertStatus(res, 0, 'a note does not change the verdict');
        assertOut(res, '! RD02', 'the same rule, as a NOTE');
        assertOut(res, 'NARROWED', 'and it says the lane ran narrowed');
        assertOut(res, 'not about docs-links', 'naming the gate nothing asked about');
        assertOut(res, 'widen the lane', 'with the advice that fits a lane that exists');
        assertNotOut(res, "add `{ gate: 'gate-probes' }`", 'and not the advice for a missing one');
        assertOut(res, 'READY', 'the verdict is unchanged while it is a note');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'harden-makes-a-narrowed-lane-disqualify-what-it-skipped',
    name: 'the same escape hatch the missing-lane half already offers',
    run() {
      const s = gitScratch({
        config: {
          ticketPrefixes: ['DEMO'],
          rules: { harden: ['RD02'] },
          ready: {
            steps: [
              { gate: 'docs-links' },
              { gate: 'gate-probes', args: ['--gate', 'test-cases'] },
            ],
          },
        },
      });
      try {
        const res = run(s);
        assertStatus(res, 1, 'hardened: the gate ran and nothing checked that it works');
        assertOut(res, '✗ RD02', 'the same code, no longer a note');
        assertOut(res, 'cannot verify', 'and the gate the narrowing skipped is disqualified');
        assertNotOut(res, 'until 0.5.0', 'a hardened rule does not advertise a note period');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-narrowed-lane-that-covers-its-gates-says-nothing',
    name: 'the control: narrowing is not the defect, skipping a lane is',
    run() {
      // Without this probe the rule above is satisfied by refusing every
      // narrowed run, which would make `--gate` unusable in a repository that
      // runs its packs as separate CI jobs — this one does.
      const s = gitScratch({
        config: {
          ticketPrefixes: ['DEMO'],
          rules: { harden: ['RD02'] },
          ready: {
            steps: [
              { gate: 'docs-links' },
              { gate: 'gate-probes', args: ['--gate', 'docs-links'] },
            ],
          },
        },
      });
      try {
        const res = run(s);
        assertStatus(res, 0, 'the narrowing asked about the only gate lane there is');
        assertOut(res, 'READY', 'so the verdict stands');
        assertNotOut(res, 'RD02', 'and the rule has nothing to say');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'quick-says-it-skipped-the-probes-and-does-not-repeat-the-rule',
    name: 'a flag somebody typed is not a lane nobody declared',
    run() {
      const s = scratch({ steps: PASSING });
      try {
        const res = run(s, ['--quick']);
        assertStatus(res, 0, '--quick');
        assertOut(res, 'neither were the probes', 'the footer already says it');
        assertNotOut(res, 'RD02', 'so the rule does not say it twice');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'cannot-run-is-not-a-pass',
    name: 'no config and an unknown flag are each exit 2',
    run() {
      const s = scratch({ steps: PASSING });
      try {
        const noConfig = runGate(s.dir, 'ready', ['--config', join(s.dir, 'nope.mjs')]);
        assertStatus(noConfig, 2, 'a config that is not there');
        assertOut(noConfig, 'RD00', 'and the code names itself');
        assertOut(noConfig, 'no such file', 'with what was wrong');
        const badFlag = runGate(s.dir, 'ready', ['--nope']);
        assertStatus(badFlag, 2, 'an unknown flag');
        assertOut(badFlag, 'RD00  CANNOT RUN', 'which is the same code on the argv path');
      } finally { s.cleanup(); }
    },
  },
];
