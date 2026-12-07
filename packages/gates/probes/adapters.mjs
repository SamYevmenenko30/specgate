/**
 * Probes for the runner adapter seam (SG-B3).
 *
 * The seam exists because the invocation was an unchecked premise, so these
 * probes divide the same way the card does: the CONTRACT (what an adapter may
 * say about itself, each refusal planted) and the RULES (what the gate does
 * with it, end to end through a real git repository and a real runner).
 *
 * Two of them replay measurements taken on real runners on 2026-11-26, and
 * they are the reason the rules exist at all:
 *
 *   vitest run <file> --reporter=basic    exit 1  → crash-red, cause `crash`
 *   node --test --test-reporter=nope <f>  exit 7  → crash-red, cause `import`
 *
 * `basic` was removed from vitest and `nope` never existed. Neither run loaded
 * the file, and the second one blames *the test file's own import* — so an
 * author reads "your new test's import was missing at the base", writes
 * `crash-red-accepted:` and ships, having measured nothing. The second probe
 * below runs that exact command through `node --test` with no stub anywhere
 * near it.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  gitScratch, runGate, assertStatus, assertOut, assertNotOut, ProbeFailure,
} from './_harness.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

import {
  resolveAdapter, validateAdapter, cannotIsolate, promiseKept, adapterNotes,
  BUILT_IN, GRANULARITIES, read,
} from '../_core.mjs';

/** A fixture captured from the real tool in SG-B2, reused here rather than
 *  re-typed: the point of rule 3 is that a REAL report keeps the promise. */
const fixture = (name) => readFileSync(join(HERE, 'fixtures', name), 'utf8');

/** A real test file. `node --test` runs it with no install. */
const PASSING = "import { test } from 'node:test';\n"
  + "test('S1 a case', () => {});\n";

function repo({ adapter, files = {}, branchFiles = {}, borrow = ['node_modules'] }) {
  return gitScratch({
    config: { ticketPrefixes: ['DEMO'], redCheck: { adapter, borrow } },
    files: { 'src/total.mjs': 'export const total = () => 0;\n', ...files },
    branchFiles,
  });
}

const run = (s, args = []) => runGate(s.dir, 'red-check', ['--base', 'main', ...args]);

function verdicts(s, args = []) {
  const res = runGate(s.dir, 'red-check', ['--base', 'main', '--json', ...args]);
  try {
    return { res, parsed: JSON.parse(res.out) };
  } catch (err) {
    throw new ProbeFailure(`--json did not produce JSON (${err.message}):\n${res.out.slice(0, 600)}`);
  }
}

/** Every way the contract can be told a lie, and the message it must answer
 *  with. One row is one planted defect. */
const REFUSALS = [
  {
    id: 'unknown-built-in',
    value: 'mocha',
    needle: "no built-in adapter 'mocha'",
    why: 'a typo in an adapter id must not fall back to anything',
  },
  {
    id: 'unknown-field',
    value: { id: 'x', runFile: 'r {file}', granularity: ['file'], granularities: ['case'] },
    needle: 'unknown field(s) granularities',
    why: 'a misspelled `granularity` would turn a refusal into a pass, which is the config hazard '
      + 'this framework already refuses for its own keys',
  },
  {
    id: 'granularity-typo',
    value: { id: 'x', runFile: 'r {file}', granularity: ['files'] },
    needle: 'granularity has "files"',
    why: 'the grain is what a gate reads to decide whether it can answer at all',
  },
  {
    id: 'runfile-without-file-placeholder',
    value: { id: 'x', runFile: 'npx vitest run', granularity: ['file'] },
    needle: 'runFile has no `{file}`',
    why: 'it would run the whole suite for every file and call each verdict that file\'s',
  },
  {
    id: 'claims-file-with-no-command',
    value: { id: 'x', granularity: ['file'] },
    needle: "granularity includes 'file' and runFile is null",
    why: 'a declared capability with no command behind it',
  },
  {
    id: 'command-without-the-claim',
    value: { id: 'x', runFile: 'r {file}', granularity: ['group'] },
    needle: "runFile is set and granularity does not include 'file'",
    why: 'the mirror image, and nothing can tell which half is the true one',
  },
  {
    id: 'claims-case-with-no-command',
    value: { id: 'x', runFile: 'r {file}', granularity: ['file', 'case'] },
    needle: "granularity includes 'case' and runCase is null",
    why: 'the per-case lane (SG-D1) would claim a capability with no command behind it',
  },
  {
    id: 'case-command-without-the-claim',
    value: { id: 'x', runFile: 'r {file}', runCase: 'r {file} -t {case}', granularity: ['file'] },
    needle: "runCase is set and granularity does not include 'case'",
    why: 'the mirror image again',
  },
  {
    id: 'runcase-quotes-the-placeholder',
    value: {
      id: 'x', runFile: 'r {file}', runCase: "r {file} -t '{case}'", granularity: ['file', 'case'],
    },
    needle: 'runCase quotes {case} itself',
    why: 'the placeholder arrives already regex-escaped and shell-quoted; a second layer makes the '
      + 'filter match a name nobody has and every case reads cannot-verify',
  },
  {
    id: 'reads-a-format-nobody-reads',
    value: { id: 'x', runFile: 'r {file}', granularity: ['file'], reads: 'nunit-xml' },
    needle: 'reads must be one of',
    why: 'NUnit is not among the readers (SG-B2, and the owner\'s scope decision), so promising it '
      + 'would make rule 3 unsatisfiable rather than strict',
  },
  {
    id: 'reads-a-diagnostic-format',
    value: { id: 'x', runFile: 'r {file}', granularity: ['file'], reads: 'tsc-log' },
    needle: 'only a TEST reader has the counters',
    why: 'a `tsc` log is a real reader with a real fixture and has no count of tests in it, so a '
      + 'run could never be held to the promise — this was caught per RUN before it was caught '
      + 'at config load, by a branch no mutation could reach',
  },
  {
    id: 'verification-nobody-can-reproduce',
    value: {
      id: 'x', runFile: 'r {file}', granularity: ['file'], verified: { on: '2026-11-26', version: 'x' },
    },
    needle: 'verified.how must be a non-empty string',
    why: 'a verification nobody can date, place or reproduce is not one',
  },
  {
    id: 'an-array',
    value: ['vitest'],
    needle: 'must be the id of a built-in adapter, or an adapter object',
    why: 'the two accepted shapes are named rather than guessed at',
  },
];

export const probes = [
  {
    id: 'baseline',
    baseline: true,
    name: 'the three built-ins resolve, and each one declares a grain and a promise',
    run() {
      for (const id of Object.keys(BUILT_IN)) {
        const a = resolveAdapter(id);
        if (a.id !== id) throw new ProbeFailure(`${id} resolved to '${a.id}'`);
        if (!a.granularity.includes('file')) {
          throw new ProbeFailure(`${id} does not declare it can isolate a file`);
        }
        if (a.reads === null) {
          throw new ProbeFailure(
            `${id} promises no report, so rule 3 cannot hold it to anything — every built-in here `
            + 'is a runner whose output one of the SG-B2 readers reads',
          );
        }
        if (a.shipped !== true) throw new ProbeFailure(`${id} is shipped and must say so`);
      }
    },
  },

  // ── The two measured false proofs ────────────────────────────────────────
  {
    id: 'a-reporter-the-runner-does-not-have-is-not-a-verdict',
    name: 'MEASURED, no stub: `--test-reporter=nope` exits 7 and must not read as crash-red',
    run() {
      const s = repo({
        adapter: {
          id: 'node-test-broken-reporter',
          // The measured invocation, verbatim. `nope` has never been a reporter.
          runFile: 'node --test --test-reporter=nope {file}',
          granularity: ['file'],
          reads: 'tap',
        },
        branchFiles: { 'src/a.test.mjs': PASSING },
      });
      try {
        const { parsed } = verdicts(s);
        const r = parsed.results[0];
        if (r === undefined) throw new ProbeFailure(`no result at all:\n${JSON.stringify(parsed).slice(0, 400)}`);
        if (r.verdict !== 'cannot verify') {
          throw new ProbeFailure(
            `the runner never loaded the file and the verdict was '${r.verdict}' (cause `
            + `'${r.cause}'). MEASURED: this exact command exits 7 and the classifier reads it as `
            + "crash-red with cause 'import' — i.e. it blames the TEST FILE'S OWN IMPORT for a "
            + 'missing reporter. An author then declares `crash-red-accepted:` on a run that '
            + 'measured nothing.',
          );
        }
        if (r.cause !== 'invocation') {
          throw new ProbeFailure(`the cause must be 'invocation', got '${r.cause}' (${r.why})`);
        }
        if (!/produced none/.test(String(r.why))) {
          throw new ProbeFailure(`and it must say the promised report never arrived: ${r.why}`);
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-promise-kept-still-classifies-normally',
    name: 'the same adapter with a reporter that EXISTS reaches the ordinary verdict',
    run() {
      // The discriminator for the probe above: identical in every way except
      // the one flag. Without this, "cannot verify" could be the adapter
      // refusing everything.
      const s = repo({
        adapter: {
          id: 'node-test-ok',
          runFile: 'node --test --test-reporter=tap {file}',
          granularity: ['file'],
          reads: 'tap',
        },
        branchFiles: { 'src/a.test.mjs': PASSING },
      });
      try {
        const { parsed } = verdicts(s);
        const r = parsed.results[0];
        if (r.cause === 'invocation') {
          throw new ProbeFailure(`a reporter that exists was still called an invocation fault: ${r.why}`);
        }
        // The file passes at the base, so the gate must refuse it — which is
        // the ordinary RC01, and proof that the run was classified rather than
        // excused.
        if (r.verdict !== 'green') {
          throw new ProbeFailure(`expected the ordinary green-at-the-base verdict, got '${r.verdict}' (${r.why})`);
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-vitest-reporter-measurement-as-a-unit',
    name: 'MEASURED: vitest 5 startup error on `--reporter=basic` is a kept promise broken',
    run() {
      // The vitest half of the pair, as a unit rather than end to end: there is
      // no vitest to install here (zero dependencies), so the INPUT is the real
      // output's shape — a Vite startup error, no JSON object anywhere.
      const out = '⎯⎯⎯ Startup Error ⎯⎯⎯\n'
        + 'Error: Failed to load custom Reporter from basic\n'
        + '  [cause]: Error: Failed to load url basic (resolved id: basic). Does the file exist?\n';
      const fault = promiseKept(BUILT_IN.vitest, out, { read });
      if (fault === null) {
        throw new ProbeFailure(
          'a run that emitted no JSON at all was treated as having kept its `jest-json` promise. '
          + 'MEASURED on vitest 5.1.1: `--reporter=basic` (removed years ago) exits 1 and the '
          + 'classifier reads it as crash-red.',
        );
      }
      if (!/promises a jest-json report/.test(fault)) {
        throw new ProbeFailure(`the message must name the promise and the format: ${fault}`);
      }
      // And the mirror: the real captured vitest JSON keeps it.
      const kept = promiseKept(BUILT_IN.vitest, fixture('vitest-json.json'), { read });
      if (kept !== null) throw new ProbeFailure(`real vitest JSON was refused: ${kept}`);
    },
  },

  // ── Rule 1: the grain ────────────────────────────────────────────────────
  {
    id: 'a-runner-that-cannot-isolate-a-file-says-so-and-does-not-pass',
    name: 'group granularity is CANNOT RUN naming the grain it does have — never green',
    run() {
      const s = repo({
        adapter: {
          id: 'probe-groups',
          granularity: ['group'],
          cannot: ['isolate one test file, because there are none'],
        },
        branchFiles: { 'src/a.test.mjs': PASSING },
      });
      try {
        const res = run(s);
        assertStatus(res, 2, 'a runner that cannot answer at the grain asked');
        assertOut(res, 'cannot isolate one file', 'the refusal, in words');
        assertOut(res, 'it isolates group', 'and the grain it DOES have, or this reads as a gate defect');
        assertNotOut(res, 'guards nothing', 'it must not reach a verdict about the file');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-grain-check-is-not-a-formality',
    name: 'the same repository with `file` declared does reach a verdict',
    run() {
      // The discriminator: cannot-run above must come from the GRAIN, not from
      // the scratch repository being unrunnable.
      const s = repo({
        adapter: {
          id: 'node-test', runFile: 'node --test {file}', granularity: ['file'], reads: 'tap',
        },
        branchFiles: { 'src/a.test.mjs': PASSING },
      });
      try {
        const res = run(s);
        if (res.status === 2) {
          throw new ProbeFailure(`the same repository could not run with 'file' declared:\n${res.out.slice(0, 500)}`);
        }
      } finally { s.cleanup(); }
    },
  },

  // ── Rule 4: prepare ──────────────────────────────────────────────────────
  {
    id: 'a-failed-prepare-is-cannot-verify-for-every-file',
    name: 'a setup that cannot run says nothing about whether a test would have failed',
    run() {
      const s = repo({
        adapter: {
          id: 'needs-a-build',
          prepare: 'exit 3',
          runFile: 'node --test {file}',
          granularity: ['file'],
        },
        branchFiles: { 'src/a.test.mjs': PASSING, 'src/b.test.mjs': PASSING },
      });
      try {
        const { res, parsed } = verdicts(s);
        assertStatus(res, 2, 'a worktree that could not be prepared');
        if (parsed.results.length !== 2) {
          throw new ProbeFailure(`both files must be reported, got ${parsed.results.length}`);
        }
        for (const r of parsed.results) {
          if (r.verdict !== 'cannot verify' || r.cause !== 'prepare') {
            throw new ProbeFailure(
              `${r.file} came back '${r.verdict}' / '${r.cause}'. A failed prepare is the `
              + 'worktree-level form of W5\'s third class: nothing ran, so nothing is red.',
            );
          }
        }
        if (!/exited 3/.test(String(parsed.results[0].why))) {
          throw new ProbeFailure(`the failure must carry the exit status: ${parsed.results[0].why}`);
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-failed-prepare-on-a-case-only-branch-is-not-a-pass',
    name: 'MEASURED hole in rule 4: a branch that only added CASES exited 0',
    run() {
      // Found by reading the diff rather than by a probe, which is why it is
      // here. Rule 4 first skipped the per-case lane when prepare failed — and
      // on a branch with no ADDED file there were then no rows at all, so
      // `cannot` was false and red-check printed "no test file added on this
      // branch — nothing to measure" with exit 0. A gate that certifies
      // nothing must not look green, and the branch's SHAPE is what hid it.
      const base = "import { test } from 'node:test';\ntest('S1 old', () => {});\n";
      const s = gitScratch({
        config: {
          ticketPrefixes: ['DEMO'],
          redCheck: {
            borrow: [],
            adapter: {
              id: 'needs-a-build',
              prepare: 'exit 3',
              runFile: 'node --test {file}',
              runCase: 'node --test --test-name-pattern={case} {file}',
              granularity: ['file', 'case'],
            },
          },
        },
        files: { 'src/a.test.mjs': base },
        branchFiles: { 'src/a.test.mjs': `${base}test('S2 new', () => {});\n` },
      });
      try {
        const { res, parsed } = verdicts(s);
        if (parsed.modified.length !== 1 || parsed.results.length !== 0) {
          throw new ProbeFailure(
            'the fixture must be a branch that MODIFIES a test file and adds none — got '
            + `modified=${JSON.stringify(parsed.modified)}, added=${parsed.results.length}`,
          );
        }
        assertStatus(res, 2, 'a worktree that could not be prepared, on a case-only branch');
        const rows = parsed.caseResults.filter((r) => r.cause === 'prepare');
        if (rows.length !== 1) {
          throw new ProbeFailure(
            `the file whose cases went unmeasured must say so: ${JSON.stringify(parsed.caseResults)}`,
          );
        }
        // The PROSE run, separately: `verdicts()` passes --json, and asserting
        // a sentence against a JSON document is a probe that cannot fail for
        // the reason it claims.
        const plain = run(s);
        assertNotOut(plain, 'nothing to measure', 'and it must not claim there was nothing to measure');
        assertOut(plain, 'CANNOT RUN', 'the verdict, in words');
        assertNotOut(plain, 'CANNOT RUN — .', 'with a reason rather than an empty tally');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'prepare-output-inside-the-worktree-does-not-survive',
    name: 'MEASURED: the per-file reset cleans it — `prepare` output belongs in a borrowed dir',
    run() {
      // The pair is the point, and it is why `prepare` needed measuring rather
      // than reasoning about: `reset()` runs `git clean -fdx` before every
      // file, excluding only `borrow`. So a `prepare` that generates types or
      // builds into the tree is undone before the first test sees it, and a
      // `prepare` that writes into a borrowed directory is not. Without this
      // probe the verb looks finished and is half useless.
      const asks = (path) => "import { test } from 'node:test';\n"
        + "import assert from 'node:assert';\nimport { existsSync } from 'node:fs';\n"
        + `test('S1 the generated file is there', () => { assert.ok(existsSync('${path}')); });\n`;
      const measure = (path, prepare) => {
        const s = repo({
          adapter: { id: 'generates', prepare, runFile: 'node --test {file}', granularity: ['file'] },
          branchFiles: { 'src/a.test.mjs': asks(path) },
        });
        try {
          return verdicts(s, []).parsed.results[0]?.verdict;
        } finally { s.cleanup(); }
      };
      const inTree = measure(
        'generated.txt',
        'node -e "require(\'node:fs\').writeFileSync(\'generated.txt\',\'1\')"',
      );
      if (inTree !== 'assertion-red') {
        throw new ProbeFailure(
          `a file prepare wrote into the worktree was '${inTree}', and the test asserting it exists `
          + 'must FAIL: `reset()` cleans untracked files before every file. If this ever passes, '
          + 'the reset changed and `prepare` means something different — which is worth knowing '
          + 'either way, and is why this is a probe rather than a sentence.',
        );
      }
      const borrowed = measure(
        'node_modules/generated.txt',
        'node -e "const f=require(\'node:fs\');f.mkdirSync(\'node_modules\',{recursive:true});'
        + 'f.writeFileSync(\'node_modules/generated.txt\',\'1\')"',
      );
      if (borrowed !== 'green') {
        throw new ProbeFailure(
          `a file prepare wrote into the BORROWED directory was '${borrowed}'. It must survive, or `
          + '`prepare` has nowhere to put anything and the verb is decoration.',
        );
      }
    },
  },
  {
    id: 'a-prepare-that-succeeds-is-invisible',
    name: 'prepare runs, and a passing one changes no verdict',
    run() {
      const s = repo({
        adapter: {
          id: 'prepares-fine',
          prepare: 'node -e "require(\'node:fs\').writeFileSync(\'prepared.txt\',\'1\')"',
          runFile: 'node --test {file}',
          granularity: ['file'],
        },
        branchFiles: { 'src/a.test.mjs': PASSING },
      });
      try {
        const { parsed } = verdicts(s);
        const r = parsed.results[0];
        if (r.cause === 'prepare') throw new ProbeFailure(`a prepare that exited 0 was reported as a failure: ${r.why}`);
        if (r.verdict !== 'green') {
          throw new ProbeFailure(`expected the ordinary verdict for a passing file, got '${r.verdict}' (${r.why})`);
        }
      } finally { s.cleanup(); }
    },
  },

  // ── What the output has to admit ─────────────────────────────────────────
  {
    id: 'an-unrun-adapter-says-nobody-has-run-it',
    name: '`verified: null` on something this framework SHIPS is printed, not hidden',
    run() {
      const notes = adapterNotes(resolveAdapter('jest'));
      if (!notes.some((n) => /never been EXECUTED/.test(n))) {
        throw new ProbeFailure(
          'the jest adapter has never been executed by this framework — its OUTPUT was measured '
          + '(SG-B2\'s fixture came out of jest 30.5.2) and its COMMAND LINE was not. Shipping it '
          + 'silently is the claim "we support jest", which nothing here has earned.',
        );
      }
      // And the other half: a repository's own command line is the
      // repository's claim, so it must NOT carry this note.
      const own = resolveAdapter({ id: 'mine', runFile: 'x {file}', granularity: ['file'] });
      if (adapterNotes(own).some((n) => /never been EXECUTED/.test(n))) {
        throw new ProbeFailure(
          'a repository\'s own adapter was reported as an unverified built-in. The note is about '
          + 'what THIS framework claims; telling a repository its own command line is unverified '
          + 'is noise that trains people to ignore the line.',
        );
      }
    },
  },
  {
    id: 'what-a-runner-cannot-do-reaches-the-output',
    name: '`cannot` is printed beside the verdicts, including the green ones',
    run() {
      const s = repo({
        adapter: {
          id: 'node-test',
          runFile: 'node --test {file}',
          granularity: ['file'],
          cannot: ['tell a suite from a case in its counters'],
        },
        branchFiles: { 'src/a.test.mjs': PASSING },
      });
      try {
        const res = run(s);
        assertOut(res, 'tell a suite from a case', 'a declared limit the reader would otherwise assume away');
      } finally { s.cleanup(); }
    },
  },

  // ── Config-level refusals ────────────────────────────────────────────────
  {
    id: 'two-sources-for-one-invocation',
    name: 'adapter and run together is refused, not silently resolved',
    run() {
      const s = gitScratch({
        config: {
          ticketPrefixes: ['DEMO'],
          redCheck: { adapter: 'node-test', run: 'node --test {file}', borrow: [] },
        },
        files: {}, branchFiles: { 'src/a.test.mjs': PASSING },
      });
      try {
        const res = run(s);
        assertStatus(res, 2, 'a config with two sources for one invocation');
        assertOut(res, 'Two sources for one invocation', 'said plainly');
        assertOut(res, 'the one nobody edited', 'with the reason it matters');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-older-spelling-still-works',
    name: 'a bare `redCheck.run` keeps working — the four presets use it',
    run() {
      const s = gitScratch({
        config: { ticketPrefixes: ['DEMO'], redCheck: { run: 'node --test {file}', borrow: [] } },
        files: {}, branchFiles: { 'src/a.test.mjs': PASSING },
      });
      try {
        const { res, parsed } = verdicts(s);
        if (res.status === 2) {
          throw new ProbeFailure(`the pre-adapter spelling stopped working:\n${res.out.slice(0, 500)}`);
        }
        if (parsed.adapter?.id !== 'redCheck.run') {
          throw new ProbeFailure(`a bare command line must be synthesised into one shape, got ${JSON.stringify(parsed.adapter)}`);
        }
        if (parsed.adapter.reads !== null) {
          throw new ProbeFailure(
            'a bare command line promises no report: rule 3 cannot apply to it, and claiming a '
            + 'format for it would refuse every run of a repository that never asked.',
          );
        }
      } finally { s.cleanup(); }
    },
  },

  // ── The contract's refusals, one probe each ──────────────────────────────
  ...REFUSALS.map(({ id, value, needle, why }) => ({
    id: `refuses-${id}`,
    name: `the contract refuses ${id.replaceAll('-', ' ')}`,
    run() {
      let threw = null;
      try {
        resolveAdapter(value);
      } catch (err) {
        threw = err;
      }
      if (threw === null) {
        throw new ProbeFailure(
          `${JSON.stringify(value).slice(0, 110)} was accepted. It must not be: ${why}.`,
        );
      }
      if (!String(threw.message).includes(needle)) {
        throw new ProbeFailure(
          `it was refused for the wrong reason — wanted ${JSON.stringify(needle)}, got: ${threw.message.slice(0, 200)}`,
        );
      }
    },
  })),

  {
    id: 'a-real-hook-failure-is-still-harness-with-reads-declared',
    name: 'rule 3 sits ahead of the harness rule and must not swallow it',
    run() {
      // The two rules are one reordering apart from calling every broken setup
      // an invocation fault. MEASURED on `node --test`: a `beforeEach` that
      // throws still emits a readable TAP report, so the promise IS kept, rule
      // 3 stands aside, and SG-D4's harness rule answers with its own words.
      const file = "import { test, beforeEach } from 'node:test';\n"
        + "import assert from 'node:assert';\n"
        + "beforeEach(() => { throw new Error('relation \"orders\" does not exist'); });\n"
        + "test('S1 a case', () => { assert.equal(1, 1); });\n";
      const s = repo({
        adapter: {
          id: 'node-test', runFile: 'node --test {file}', granularity: ['file'], reads: 'tap',
        },
        branchFiles: { 'src/a.test.mjs': file },
      });
      try {
        const r = verdicts(s).parsed.results[0];
        if (r.cause === 'invocation') {
          throw new ProbeFailure(
            'a run whose HOOK failed was reported as an invocation fault. The runner reached the '
            + 'file and said so in readable TAP; calling that "the promise was not kept" loses '
            + "the one thing SG-D4 measured — that the redness came from a hook. Rule 3 is for a "
            + 'runner that never started, not for one that started and broke.',
          );
        }
        if (r.verdict !== 'cannot verify' || r.cause !== 'harness') {
          throw new ProbeFailure(`expected cannot verify / harness, got '${r.verdict}' / '${r.cause}' (${r.why})`);
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-documented-adapters-validate',
    name: 'the dotnet and Unity examples in docs/adapters.md are held to the contract',
    run() {
      // Bullet 2 of the card is short of two adapters by decision, and what
      // replaces them is a claim: both are EXPRESSIBLE. A claim in prose is
      // worth what a probe makes it worth, so the examples are parsed out of
      // the document and run through the validator. An example that drifts
      // from what the code accepts fails here.
      const doc = readFileSync(join(HERE, '..', '..', '..', 'docs', 'adapters.md'), 'utf8');
      // No regex. A fence pattern written through two layers of quoting is how
      // the probe stub in `red-check.mjs` once shipped with a SyntaxError, and
      // splitting on the fence needs none.
      const FENCE = '```';
      // `granularity` is the runner adapter's own required field, so this
      // selects runner adapters and leaves the FORGE examples in the same
      // document to the review-present pack. Selecting on `{` alone was enough
      // until §5 arrived, and then this probe failed on a forge literal — a
      // true finding about the wrong contract.
      const blocks = doc.split(`${FENCE}js`).slice(1)
        .map((part) => part.slice(0, part.indexOf(FENCE)).trim())
        .filter((body) => body.startsWith('{') && body.includes('granularity'));
      if (blocks.length < 2) {
        throw new ProbeFailure(
          `docs/adapters.md holds ${blocks.length} bare adapter literal(s) in a \`js\` block, and `
          + 'the document claims two are expressible. Either the examples went, or they stopped '
          + 'being object literals this probe can read.',
        );
      }
      const seen = [];
      for (const block of blocks) {
        let value;
        try {
          // The document is this repository's own and the probe set is its test
          // suite, so evaluating the literal is how the example gets held to
          // the same validator as everything else.
          value = new Function(`return (${block});`)();
        } catch (err) {
          throw new ProbeFailure(`an adapter example in docs/adapters.md is not valid JS: ${err.message}
${block}`);
        }
        try {
          seen.push(validateAdapter(value, { where: `docs/adapters.md ${value.id ?? '?'}` }).id);
        } catch (err) {
          throw new ProbeFailure(
            `the documented adapter '${value.id ?? '?'}' is refused by the contract it is offered `
            + `as an example of: ${err.message}`,
          );
        }
      }
      for (const id of ['unity-batch', 'dotnet']) {
        if (!seen.includes(id)) {
          throw new ProbeFailure(`the '${id}' example is the card's own words and is not in the document (found: ${seen.join(', ')})`);
        }
      }
    },
  },
  {
    id: 'every-grain-is-in-the-vocabulary',
    name: 'the grains a gate may ask about are a closed set, and each built-in uses only it',
    run() {
      for (const [id, a] of Object.entries(BUILT_IN)) {
        const strange = a.granularity.filter((g) => !GRANULARITIES.includes(g));
        if (strange.length > 0) throw new ProbeFailure(`${id} declares ${strange.join(', ')}`);
      }
      // `cannotIsolate` has to answer for every grain, or a gate asking about
      // one of them gets `undefined` and reads it as "no objection".
      const a = validateAdapter({ id: 'x', runFile: 'r {file}', granularity: ['file'] });
      for (const g of GRANULARITIES) {
        const answer = cannotIsolate(a, g);
        if (answer !== null && typeof answer !== 'string') {
          throw new ProbeFailure(`cannotIsolate(…, '${g}') returned ${typeof answer}`);
        }
        if (g !== 'file' && answer === null) {
          throw new ProbeFailure(`an adapter that isolates only a file raised no objection to '${g}'`);
        }
      }
    },
  },
  {
    id: 'a-malformed-built-in-fails-here-and-not-in-a-gate',
    name: 'the built-ins go through the same validator as a repository\'s own',
    run() {
      // Every built-in, re-validated from its own fields. A built-in that
      // bypassed the contract would be the one adapter nothing holds to it.
      for (const [id, a] of Object.entries(BUILT_IN)) {
        const { shipped, ...fields } = resolveAdapter(id);
        const again = validateAdapter(fields, { where: id });
        if (again.id !== a.id) throw new ProbeFailure(`${id} does not survive its own validator`);
      }
    },
  },
];
