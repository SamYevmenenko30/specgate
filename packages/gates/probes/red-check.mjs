/**
 * Probes for red-check.
 *
 * This gate certifies, so a wrong answer here is worse than no answer, and the
 * probes are the only thing standing between "it said assertion-red" and "an
 * assertion actually failed". Three of them are planted defects that a source
 * implementation really shipped:
 *
 *   - a crash reported as assertion-red, because the runner echoes the failing
 *     line and `toBe(…)` appears in the output of a crash too;
 *   - a crash-red file excused by an assertion-red SIBLING, because the rule
 *     was written as an aggregate;
 *   - a sibling test staged into the base worktree beside the file being
 *     measured, which can manufacture its verdict.
 *
 * **The runner is a stub for most of these, and that is deliberate.** This
 * framework has no dependencies, so there is no vitest to install; and a probe
 * that wants an exact classification should hand the classifier an exact input
 * rather than hope a real runner words something the way it did last year. The
 * stub prints what the fixture's first line asks for. Two probes then use
 * `node --test`, which needs no install either, to prove the whole path works
 * against a runner nobody mocked.
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  gitScratch, runGate, assertStatus, assertOut, assertNotOut, mutate, ProbeFailure,
} from './_harness.mjs';
// The classifier itself, for the one probe that is about what a RUN MEANT
// rather than about the gate around it — and the committed fixtures it reads
// are output from real runs of two different runners that disagree.
import { classifyRun, DEFAULTS } from '../_core.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * A runner whose output the fixture chooses. Committed in the base, so it
 * survives every reset of the worktree.
 *
 * The canned outputs are the real shapes, measured on this machine: `node
 * --test` prints `name: 'AssertionError'` inside a TAP block, a missing module
 * arrives as `ERR_MODULE_NOT_FOUND`, and a runner handed a file it cannot find
 * exits 1 while reporting no tests at all.
 */
const STUB = `import { readFileSync } from 'node:fs';

// No regex in here: escaping one through a template literal is how this stub
// shipped with a SyntaxError, and every probe then read crash-red for the same
// wrong reason. The fixture's first line is \`// <kind>\`, so two characters
// off the front is the whole parse.
const file = process.argv[2];
let want = 'missing-file';
try {
  const first = readFileSync(file, 'utf8').split('\\n')[0];
  if (first.startsWith('//')) want = first.slice(2).trim();
} catch {
  want = 'missing-file';
}

const OUT = {
  'assertion-red': [
    "TAP version 13",
    "# Subtest: S1 the total is the sum",
    "not ok 1 - S1 the total is the sum",
    "  ---",
    "  error: |-",
    "    Expected values to be strictly equal:",
    "    4 !== 5",
    "  code: 'ERR_ASSERTION'",
    "  name: 'AssertionError'",
    "  ...",
    "# tests 1",
    "# fail 1",
  ],
  // The trap: a crash whose output ECHOES the failing line, so the words of an
  // assertion are present in a run that never evaluated one.
  'crash-echoing-an-assertion': [
    "TAP version 13",
    "not ok 1 - S1 the total is the sum",
    "  ---",
    "  code: 'ERR_TEST_FAILURE'",
    "  name: 'TypeError'",
    "  error: 'total is not a function'",
    "  stack: |-",
    "    at file.test.mjs:4:31",
    "      expect(total([1, 2])).toBe(3)",
    "  ...",
    "# tests 1",
    "# fail 1",
  ],
  'module-missing': [
    "TAP version 13",
    "# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/x/src/total.mjs'",
    "not ok 1 - file.test.mjs",
    "# tests 1",
    "# fail 1",
  ],
  // MEASURED on \`node --test\`: a hook that throws prints its error next to
  // \`failureType: 'hookFailed'\`, and the error here is one the hardCrash list
  // would otherwise have called a legitimate crash-red.
  'hook-failed': [
    "TAP version 13",
    "not ok 1 - a suite",
    "  ---",
    "  failureType: 'hookFailed'",
    "  error: 'relation \\"orders\\" does not exist'",
    "  code: 'ERR_TEST_FAILURE'",
    "  ...",
    "# tests 1",
    "# fail 1",
  ],
  'symbol-missing': [
    "TAP version 13",
    "# SyntaxError: The requested module './total.mjs' does not provide an export named 'average'",
    "not ok 1 - file.test.mjs",
    "# tests 1",
    "# fail 1",
  ],
  'fixture-missing': [
    "TAP version 13",
    "# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/x/src/__fixtures__/rows.mjs'",
    "not ok 1 - file.test.mjs",
    "# tests 1",
    "# fail 1",
  ],
  'no-tests': ["TAP version 13", "1..0", "# tests 0", "# fail 0"],
  'environment-gone': [
    "TAP version 13",
    "not ok 1 - S1 reads a row",
    "  name: 'Error'",
    "  error: 'connect ECONNREFUSED 127.0.0.1:5432'",
    "# tests 1",
    "# fail 1",
  ],
  'unreadable': ["something happened"],
  green: ["TAP version 13", "ok 1 - S1 the total is the sum", "# tests 1", "# pass 1", "# fail 0"],
};

const lines = OUT[want] ?? OUT['assertion-red'];
process.stdout.write(lines.join('\\n') + '\\n');
process.exit(want === 'green' ? 0 : 1);
`;

const CONFIG = {
  ticketPrefixes: ['DEMO'],
  redCheck: { run: 'node stub.mjs {file}', borrow: [] },
};

/** `files` land in the base commit, `branchFiles` on the branch. */
function repo({ config = CONFIG, files = {}, branchFiles = {}, message = 'work', commits } = {}) {
  return gitScratch({
    config,
    files: { 'stub.mjs': STUB, 'src/total.mjs': 'export const total = () => 0;\n', ...files },
    branchFiles,
    message,
    ...(commits ? { commits } : {}),
  });
}

const test = (kind, name = 'S1 a case') =>
  `// ${kind}\nimport { test } from 'node:test';\ntest('${name}', () => {});\n`;

function run(s, args = []) {
  return runGate(s.dir, 'red-check', ['--base', 'main', ...args]);
}

function verdicts(s, args = []) {
  const res = runGate(s.dir, 'red-check', ['--base', 'main', '--json', ...args]);
  let parsed;
  try {
    parsed = JSON.parse(res.out);
  } catch (err) {
    throw new ProbeFailure(`--json did not produce JSON (${err.message}):\n${res.out.slice(0, 600)}`);
  }
  return { res, parsed };
}

export const probes = [
  {
    id: 'baseline',
    baseline: true,
    name: 'one added test that fails on an assertion at the base passes, and says so',
    run() {
      const s = repo({ branchFiles: { 'src/a.test.mjs': test('assertion-red') } });
      try {
        const res = run(s);
        assertStatus(res, 0, 'an assertion-red file');
        assertOut(res, 'assertion-red', 'the verdict must be named');
        assertOut(res, '1 added test file(s) fail without this branch', 'and the tally printed');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'green-at-the-base-fails',
    name: 'a test that passes without the branch guards nothing',
    run() {
      const s = repo({ branchFiles: { 'src/a.test.mjs': test('green') } });
      try {
        const res = run(s);
        assertStatus(res, 1, 'a test that is green at the base');
        assertOut(res, 'RC01', 'its own code');
        assertOut(res, 'guards nothing', 'said in words');
        assertOut(res, 'red-check-exempt: src/a.test.mjs', 'and the declaration offered, per file');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-crash-that-echoes-an-assertion-is-crash-red',
    name: 'MEASURED defect: a TypeError whose output quotes `toBe(…)` is not assertion-red',
    run() {
      const s = repo({ branchFiles: { 'src/a.test.mjs': test('crash-echoing-an-assertion') } });
      try {
        const { parsed } = verdicts(s);
        const got = parsed.results[0]?.verdict;
        if (got !== 'crash-red') {
          throw new ProbeFailure(
            `a run that never evaluated an expectation was called ${got}. The runner echoes the ` +
            'failing line, so the words of an assertion appear in the output of a crash — the ' +
            'discriminator is the error CLASS, not a substring of the code frame. One source gate ' +
            'reported exactly this as its strongest verdict.',
          );
        }
        // Since SG-D4 the cause is named, and for this output it is the sharper
        // one: `total is not a function` means the module RESOLVED and the
        // symbol did not, which is a different thing from "nothing is written
        // yet" and a different refusal.
        if (parsed.results[0].cause !== 'symbol') {
          throw new ProbeFailure(`the cause must be 'symbol', got '${parsed.results[0].cause}' (${parsed.results[0].why})`);
        }
        if (/assertion-red/.test(String(parsed.results[0].verdict))) {
          throw new ProbeFailure('and it must never be the strongest verdict');
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'crash-red-is-not-proof-per-file',
    name: 'MEASURED defect: an assertion-red sibling does not excuse a crash-red file',
    run() {
      const s = repo({
        branchFiles: {
          'src/a.test.mjs': test('assertion-red'),
          'src/b.test.mjs': test('module-missing'),
        },
      });
      try {
        const res = run(s);
        assertStatus(res, 1, 'one assertion-red and one undeclared crash-red');
        assertOut(res, 'RC02', 'the per-file rule fires');
        assertOut(res, 'src/b.test.mjs', 'naming the crash-red file');
        assertOut(res, 'It used to, which is the defect being fixed', 'and saying the rule is per file');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-declaration-excuses-the-verdict',
    name: 'a declared crash-red passes, and is told what the declaration does not cover',
    run() {
      const s = repo({
        branchFiles: { 'src/a.test.mjs': test('module-missing') },
        message: 'tests\n\ncrash-red-accepted: src/a.test.mjs — the module under test does not exist at the base at all, so no assertion is reachable',
      });
      try {
        const res = run(s);
        assertStatus(res, 0, 'a declared crash-red');
        assertNotOut(res, 'RC02', 'the finding must be gone');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-declaration-with-no-reason-is-refused',
    name: 'a declaration whose reason is not a reason',
    run() {
      const s = repo({
        branchFiles: { 'src/a.test.mjs': test('green') },
        message: 'tests\n\nred-check-exempt: src/a.test.mjs — later',
      });
      try {
        const res = run(s);
        assertStatus(res, 1, 'a one-word reason');
        assertOut(res, 'RC05', 'its own code');
        assertOut(res, 'at least a sentence', 'and what is wanted');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-stray-declaration-is-refused',
    name: 'a declaration naming a file the branch did not add excuses nothing',
    run() {
      const s = repo({
        branchFiles: { 'src/a.test.mjs': test('assertion-red') },
        message: 'tests\n\nred-check-exempt: src/typo.test.mjs — a path that is not on this branch at all',
      });
      try {
        const res = run(s);
        assertStatus(res, 1, 'a declaration that matches nothing');
        assertOut(res, 'RC04', 'its own code');
        assertOut(res, 'so it excuses nothing', 'and why it is refused');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-sibling-test-is-never-staged',
    name: 'MEASURED defect: a test staged beside the file under measurement can manufacture its verdict',
    run() {
      const s = repo({
        branchFiles: {
          'src/a.test.mjs': test('assertion-red'),
          'src/b.test.mjs': test('assertion-red'),
          'src/__fixtures__/rows.mjs': 'export const rows = [1, 2];\n',
        },
      });
      try {
        const { parsed } = verdicts(s);
        for (const r of parsed.results) {
          const siblings = r.support.filter((p) => p.endsWith('.test.mjs'));
          if (siblings.length > 0) {
            throw new ProbeFailure(
              `${r.file} was measured with ${siblings.join(', ')} staged beside it. A sibling test ` +
              'in the base worktree can manufacture the verdict of the file being measured.',
            );
          }
        }
        // The fixture, on the other hand, must be staged: without it a file that
        // legitimately needs it is crash-red for the wrong reason.
        const staged = parsed.results.flatMap((r) => r.support);
        if (!staged.includes('src/__fixtures__/rows.mjs')) {
          throw new ProbeFailure(`the branch-added fixture was not staged: ${JSON.stringify(staged)}`);
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'no-test-collected-is-cannot-verify',
    name: 'a runner that collected nothing exits non-zero and is still not red',
    run() {
      const s = repo({ branchFiles: { 'src/a.test.mjs': test('no-tests') } });
      try {
        const res = run(s);
        assertStatus(res, 2, 'a file that collected no test');
        assertOut(res, 'cannot verify', 'the third verdict');
        assertOut(res, 'not a pass', 'said in words');
        // RC03 is deliberately not in the rendered block — it would say the
        // same thing as the file's own verdict line — so the code is asserted
        // where it lives.
        const { parsed } = verdicts(s);
        if (!parsed.findings.some((f) => f.code === 'RC03')) {
          throw new ProbeFailure(`the finding must carry RC03, got ${JSON.stringify(parsed.findings)}`);
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-missing-environment-is-cannot-verify',
    name: 'the environment was not there, so nothing was measured — fail closed',
    run() {
      const s = repo({ branchFiles: { 'src/a.test.mjs': test('environment-gone') } });
      try {
        const { res, parsed } = verdicts(s);
        assertStatus(res, 2, 'a run that could not reach its database');
        if (parsed.results[0]?.verdict !== 'cannot verify') {
          throw new ProbeFailure(`expected cannot verify, got ${parsed.results[0]?.verdict}`);
        }
        if (!String(parsed.results[0].why).includes('ECONNREFUSED')) {
          throw new ProbeFailure(`the reason must quote what it matched, got "${parsed.results[0].why}"`);
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'an-unreadable-failure-is-cannot-verify',
    name: 'a non-zero exit naming no error class is not guessed at',
    run() {
      const s = repo({ branchFiles: { 'src/a.test.mjs': test('unreadable') } });
      try {
        const res = run(s);
        assertStatus(res, 2, 'an exit this gate cannot classify');
        assertOut(res, 'named no error class', 'and it says what it would need');
        assertOut(res, 'assertionClasses', 'naming the config key that would teach it');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-added-files-only-limit-is-in-the-output',
    name: 'a MODIFIED test file is named in the run, not only in the documents',
    run() {
      const s = repo({
        files: { 'src/old.test.mjs': test('assertion-red', 'S0 an old case') },
        branchFiles: {
          'src/old.test.mjs': `${test('assertion-red', 'S0 an old case')}\n// a case added inside an existing file\n`,
          'src/a.test.mjs': test('assertion-red'),
        },
      });
      try {
        const res = run(s);
        assertOut(res, 'were MODIFIED, not added', 'the limit must be in the run');
        assertOut(res, 'src/old.test.mjs', 'naming the file it could not measure');
        assertOut(res, 'W2', 'and pointing at where the gap is recorded');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-working-tree-is-never-touched',
    name: 'the gate measures a worktree of its own and removes it, even the one it made',
    run() {
      const s = repo({ branchFiles: { 'src/a.test.mjs': test('assertion-red') } });
      try {
        const before = runGate(s.dir, 'test-guard', ['--base', 'main', '--json']);
        const res = run(s);
        assertStatus(res, 0, 'the baseline shape');
        // The branch's own files are still there, unchanged.
        if (!existsSync(join(s.dir, 'src/a.test.mjs'))) {
          throw new ProbeFailure('the gate removed a file from the working tree');
        }
        const head = s.git('rev-parse', 'HEAD');
        if (!head) throw new ProbeFailure('HEAD is gone from the working tree');
        const after = runGate(s.dir, 'test-guard', ['--base', 'main', '--json']);
        if (before.status !== after.status) {
          throw new ProbeFailure('another gate answers differently after red-check ran — the tree moved');
        }
        // And the worktree it made is gone, with no leftover registration.
        const leftovers = existsSync(join(s.dir, '.specgate'))
          ? readdirSync(join(s.dir, '.specgate'))
          : [];
        if (leftovers.length > 0) {
          throw new ProbeFailure(
            `the base worktree was left behind: ${leftovers.join(', ')}. The next run then fails on ` +
            'a name that is already registered, naming a directory nobody remembers creating.',
          );
        }
        const listed = s.git('worktree', 'list');
        if (listed.split('\n').length > 1) {
          throw new ProbeFailure(`a worktree is still registered:\n${listed}`);
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'require-tests-refuses-a-branch-with-none',
    name: '--require-tests is how the test phase asks to be judged',
    run() {
      const s = repo({ branchFiles: { 'src/other.mjs': 'export const x = 1;\n' } });
      try {
        assertStatus(run(s), 0, 'a branch that adds no test, by default');
        const strict = run(s, ['--require-tests']);
        assertStatus(strict, 1, 'the same branch with --require-tests');
        assertOut(strict, 'RC06', 'its own code');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'cannot-run-is-not-a-pass',
    name: 'no runner, no git, an unresolvable base and a command with no {file}',
    run() {
      const s = repo({ branchFiles: { 'src/a.test.mjs': test('assertion-red') } });
      try {
        const noBase = runGate(s.dir, 'red-check', ['--base', 'origin/nope']);
        assertStatus(noBase, 2, 'a base that does not resolve');
        assertOut(noBase, 'RC00', 'and the cannot-run code names itself');
        const badFlag = runGate(s.dir, 'red-check', ['--nope']);
        assertStatus(badFlag, 2, 'an unknown flag');
      } finally { s.cleanup(); }

      const noRunner = repo({
        config: { ticketPrefixes: ['DEMO'] },
        branchFiles: { 'src/a.test.mjs': test('assertion-red') },
      });
      try {
        const res = run(noRunner);
        assertStatus(res, 2, 'no redCheck.run');
        assertOut(res, 'must not look green', 'and it says why that is not a pass');
      } finally { noRunner.cleanup(); }

      const noFile = repo({
        config: { ticketPrefixes: ['DEMO'], redCheck: { run: 'node stub.mjs' } },
        branchFiles: { 'src/a.test.mjs': test('assertion-red') },
      });
      try {
        const res = run(noFile);
        assertStatus(res, 2, 'a command with no {file} in it');
        assertOut(res, 'One file per run is the measurement', 'and the reason one file at a time is it');
      } finally { noFile.cleanup(); }
    },
  },
  {
    id: 'a-real-runner-with-no-mock',
    name: '`node --test` end to end: an assertion-red file, and a vacuous one that earns the same verdict',
    run() {
      const s = gitScratch({
        config: { ticketPrefixes: ['DEMO'], redCheck: { run: 'node --test {file}', borrow: [] } },
        files: { 'src/total.mjs': 'export const total = (xs) => xs.reduce((a, b) => a + b, 0);\n' },
        branchFiles: {
          // Honest: it asserts the behaviour, through a module the branch adds.
          'src/good.test.mjs':
            "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\n" +
            "import { total } from './total.mjs';\n" +
            "test('S1 the total counts the new field', () => { assert.equal(total([1, 2, 3]), 7); });\n",
          // Worthless, and this gate gives it the STRONGEST verdict. Measured in
          // a source repository beside a deliberately broken implementation.
          'src/vacuous.test.mjs':
            "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\n" +
            "import { existsSync } from 'node:fs';\n" +
            "test('S2 the new file exists', () => { assert.equal(existsSync('src/added.mjs'), true); });\n",
          'src/added.mjs': 'export const added = 1;\n',
        },
      });
      try {
        const { res, parsed } = verdicts(s);
        const by = new Map(parsed.results.map((r) => [r.file, r.verdict]));
        if (by.get('src/good.test.mjs') !== 'assertion-red') {
          throw new ProbeFailure(
            `a real runner's assertion failure must be assertion-red, got ${by.get('src/good.test.mjs')}\n${res.out.slice(0, 500)}`,
          );
        }
        if (by.get('src/vacuous.test.mjs') !== 'assertion-red') {
          throw new ProbeFailure(
            'the file-existence assertion must ALSO read assertion-red — that is the limit this gate ' +
            `has and must keep stating, and it got ${by.get('src/vacuous.test.mjs')} instead. If a ` +
            'later change makes this gate cleverer, the claim in its header has to change with it.',
          );
        }
        assertStatus(res, 0, 'both files are red, so the gate passes — and proves W1 in the process');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-real-runner-that-cannot-find-the-file',
    name: '`node --test` on a file that is not there exits 1, and that is not red',
    run() {
      // The file is staged, then the runner is pointed at a path that is not.
      const s = gitScratch({
        config: {
          ticketPrefixes: ['DEMO'],
          redCheck: { run: 'node --test does-not-exist-{file}', borrow: [] },
        },
        branchFiles: {
          'src/a.test.mjs':
            "import { test } from 'node:test';\ntest('S1 a case', () => {});\n",
        },
      });
      try {
        const res = run(s);
        assertStatus(res, 2, 'a runner handed a path that is not there');
        assertOut(res, 'cannot verify', 'it is the third verdict, not red');
      } finally { s.cleanup(); }
    },
  },
];

/** A service declared the way the guard wants: all three of host, port, name. */
const PG = {
  name: 'postgres',
  env: 'DATABASE_URL_TEST',
  ports: [5433],
  nameMatches: '_test$',
  notSameAs: 'DATABASE_URL',
};

const guarded = (services = [PG]) => ({
  ticketPrefixes: ['DEMO'],
  redCheck: { run: 'node stub.mjs {file}', borrow: [], services },
});

/** A runner that moves HEAD in the MAIN checkout while the gate is staging
 *  files from it. The worktree lives at `<root>/.specgate/red-check-<pid>`, so
 *  two levels up from the command's cwd is the repository being measured. */
const MOVER = `import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const root = resolve(process.cwd(), '..', '..');
spawnSync('git', ['-C', root, '-c', 'user.email=p@e.invalid', '-c', 'user.name=p',
  'commit', '-q', '--allow-empty', '-m', 'another session, mid-run'], { encoding: 'utf8' });
process.stdout.write("  name: 'AssertionError'\\n# fail 1\\n");
process.exit(1);
`;

export const serviceProbes = [
  {
    id: 'a-database-on-the-wrong-port',
    name: 'THE recorded failure: the name is right, the port is not, and nothing is run',
    run() {
      const s = repo({ config: guarded(), branchFiles: { 'src/a.test.mjs': test('assertion-red') } });
      try {
        const res = runGate(s.dir, 'red-check', ['--base', 'main'], {
          DATABASE_URL_TEST: 'postgresql://app:pw@localhost:5432/app_test',
        });
        assertStatus(res, 2, 'a test database on the wrong port');
        assertOut(res, 'port 5432 is not one of 5433', 'the port must be named');
        assertOut(res, 'Nothing was run', 'and nothing may have been run');
        assertNotOut(res, 'assertion-red', 'no verdict may be reported from a run that did not happen');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-port-the-url-does-not-state',
    name: 'an unstated port is UNKNOWN, not the default — which is the whole lesson',
    run() {
      const s = repo({ config: guarded(), branchFiles: { 'src/a.test.mjs': test('assertion-red') } });
      try {
        const res = runGate(s.dir, 'red-check', ['--base', 'main'], {
          DATABASE_URL_TEST: 'postgresql://app:pw@localhost/app_test',
        });
        assertStatus(res, 2, 'a URL with host and name right and no port');
        assertOut(res, 'the client picks its own default', 'and it says why that is refused');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-database-on-another-machine',
    name: 'the host is checked too, so a gate cannot measure against something remote',
    run() {
      const s = repo({ config: guarded(), branchFiles: { 'src/a.test.mjs': test('assertion-red') } });
      try {
        const res = runGate(s.dir, 'red-check', ['--base', 'main'], {
          DATABASE_URL_TEST: 'postgresql://app:pw@db.staging.internal:5433/app_test',
        });
        assertStatus(res, 2, 'a remote host');
        assertOut(res, 'db.staging.internal', 'naming the host it refused');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-name-that-is-not-a-test-name',
    name: 'the half they already had: the name must say it is a test database',
    run() {
      const s = repo({ config: guarded(), branchFiles: { 'src/a.test.mjs': test('assertion-red') } });
      try {
        const res = runGate(s.dir, 'red-check', ['--base', 'main'], {
          DATABASE_URL_TEST: 'postgresql://app:pw@localhost:5433/app',
        });
        assertStatus(res, 2, 'the development database name');
        assertOut(res, 'does not match _test$', 'naming the rule it broke');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-same-string-as-the-development-one',
    name: 'two variables holding one URL is the development database wearing a test name',
    run() {
      const s = repo({ config: guarded(), branchFiles: { 'src/a.test.mjs': test('assertion-red') } });
      try {
        const url = 'postgresql://app:pw@localhost:5433/app_test';
        const res = runGate(s.dir, 'red-check', ['--base', 'main'], {
          DATABASE_URL_TEST: url, DATABASE_URL: url,
        });
        assertStatus(res, 2, 'the same string in both variables');
        assertOut(res, 'are the same string', 'and it says so');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'an-unset-variable-is-refused',
    name: 'a declared service with nothing in the environment would run on a default',
    run() {
      const s = repo({ config: guarded(), branchFiles: { 'src/a.test.mjs': test('assertion-red') } });
      try {
        const res = runGate(s.dir, 'red-check', ['--base', 'main'], { DATABASE_URL_TEST: '' });
        assertStatus(res, 2, 'a declared service with no URL');
        assertOut(res, 'A default is how a gate reaches the development database', 'and why that is refused');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-correct-service-passes-and-is-named',
    baseline: true,
    name: 'host, port and name all right: the run happens and says what it guarded',
    run() {
      const s = repo({ config: guarded(), branchFiles: { 'src/a.test.mjs': test('assertion-red') } });
      try {
        const res = runGate(s.dir, 'red-check', ['--base', 'main'], {
          DATABASE_URL_TEST: 'postgresql://app:pw@localhost:5433/app_test',
        });
        assertStatus(res, 0, 'a correctly declared test database');
        assertOut(res, 'guarded: postgres localhost:5433/app_test', 'and it names what it checked');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-password-is-never-printed',
    name: 'a connection string carries a secret, and no message may repeat it',
    run() {
      const s = repo({ config: guarded(), branchFiles: { 'src/a.test.mjs': test('assertion-red') } });
      try {
        for (const [url, want] of [
          ['postgresql://app:hunter2-is-the-secret@localhost:5432/app_test', 2],
          ['postgresql://app:hunter2-is-the-secret@localhost:5433/app_test', 0],
        ]) {
          const res = runGate(s.dir, 'red-check', ['--base', 'main', '--json'], { DATABASE_URL_TEST: url });
          assertStatus(res, want, `the ${want === 0 ? 'passing' : 'refusing'} path`);
          if (res.out.includes('hunter2-is-the-secret')) {
            throw new ProbeFailure(
              'the password reached the output. Every message names host:port/name and the ' +
              `variable, never the value.\n--- output ---\n${res.out.slice(0, 600)}`,
            );
          }
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'an-undeclared-connection-string-is-a-note',
    name: 'no service declared, a live URL in the environment: not a refusal, not silence either',
    run() {
      const s = repo({ branchFiles: { 'src/a.test.mjs': test('assertion-red') } });
      try {
        const res = runGate(s.dir, 'red-check', ['--base', 'main'], {
          DATABASE_URL: 'postgresql://app:pw@localhost:5432/app_development',
        });
        assertStatus(res, 0, 'a repository that declared no service');
        assertOut(res, 'redCheck.services declares none', 'but the gate says what it did not check');
        assertOut(res, 'localhost:5432/app_development', 'naming it, without the password');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'head-moving-mid-run-is-cannot-verify',
    name: 'another session commits while the gate is staging from HEAD',
    run() {
      const s = repo({
        config: { ticketPrefixes: ['DEMO'], redCheck: { run: 'node mover.mjs {file}', borrow: [] } },
        files: { 'mover.mjs': MOVER },
        branchFiles: { 'src/a.test.mjs': test('assertion-red') },
      });
      try {
        const res = run(s);
        assertStatus(res, 2, 'HEAD moved while the gate was running');
        assertOut(res, 'HEAD moved while this gate was running', 'and it says so plainly');
        assertOut(res, 'about a tree that no longer exists', 'and what that makes of the verdicts');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-dirty-working-tree-is-a-note',
    name: 'the gate stages from HEAD, so what you have uncommitted is not what it measured',
    run() {
      const s = repo({ branchFiles: { 'src/a.test.mjs': test('assertion-red') } });
      try {
        writeFileSync(join(s.dir, 'src/uncommitted.mjs'), 'export const x = 1;\n');
        const res = run(s);
        assertStatus(res, 0, 'a dirty tree does not stop the measurement');
        assertOut(res, 'modified in the working tree', 'but it is reported');
        assertOut(res, 'what it measured is the commit, not what you have', 'with what that means');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-service-with-no-port-is-refused-by-the-config',
    name: 'all three are checked or the guard is not one',
    run() {
      for (const [services, needle] of [
        [[{ name: 'pg', env: 'U', nameMatches: '_test' }], 'ports must name at least one port'],
        [[{ name: 'pg', env: 'U', ports: [5433] }], 'nameMatches must be a regex'],
        [[{ name: 'pg', env: 'U', ports: [5433], nameMatches: '_test', prot: 1 }], 'unknown key prot'],
      ]) {
        const s = repo({
          config: { ticketPrefixes: ['DEMO'], redCheck: { run: 'node stub.mjs {file}', services } },
          branchFiles: { 'src/a.test.mjs': test('assertion-red') },
        });
        try {
          const res = run(s);
          assertStatus(res, 2, `a service declared as ${JSON.stringify(services[0])}`);
          assertOut(res, needle, 'the refusal must say which part is missing');
        } finally { s.cleanup(); }
      }
    },
  },
];

/**
 * The per-case lane (SG-D1), which closes the hole W2 recorded: a case added to
 * a file that already existed was never run at the base, and all that remained
 * was a trailer in a commit message.
 *
 * These use `node --test` rather than the stub, because the thing that makes
 * the lane safe is a property of real runners: **a name filter matching nothing
 * exits 0 and reports a passing test.** Measured here — `# tests 1 / # pass 1`,
 * the suite wrapper counting as a test — so "the filter selected nothing" and
 * "the case passed" are indistinguishable by exit code and by counters alike. A
 * stub that printed what I expected would have proved nothing about that.
 */
const NODE_PER_CASE = {
  ticketPrefixes: ['DEMO'],
  redCheck: {
    run: 'node --test {file}',
    runCase: 'node --test --test-name-pattern={caseTitle} {file}',
    borrow: [],
  },
};

const FILE_AT_BASE = `import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { total } from './total.mjs';
describe('total', () => {
  test('S1 sums a basket', () => { assert.equal(total([1, 2]), 3); });
});
`;

/** The same file with two cases added: one that needs the branch and one that
 *  does not. The second is the 4–7% this lane exists for. */
const FILE_WITH_ADDED_CASES = `import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { total } from './total.mjs';
describe('total', () => {
  test('S1 sums a basket', () => { assert.equal(total([1, 2]), 3); });
  test('S9 an empty basket is zero', () => { assert.equal(total([]), 0); });
  test('S10 a basket of one', () => { assert.equal(total([7]), 8); });
});
`;

function perCaseRepo({
  config = NODE_PER_CASE, base = FILE_AT_BASE, head, files = {}, branchFiles = {},
  message = 'cases added to an existing file',
} = {}) {
  return gitScratch({
    config,
    files: {
      'src/total.mjs': 'export const total = (xs) => xs.reduce((a, b) => a + b, 0);\n',
      'src/total.test.mjs': base,
      ...files,
    },
    branchFiles: { ...(head ? { 'src/total.test.mjs': head } : {}), ...branchFiles },
    message,
  });
}

/** A case the branch added whose import of `average` cannot resolve at the
 *  base: the MODULE is there and the symbol is not, which is the one crash an
 *  author could usually have avoided (`RC09` for a file, `RC10` for a case). */
const FILE_WITH_A_SYMBOL_CASE = `import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { total, average } from './total.mjs';
describe('total', () => {
  test('S1 sums a basket', () => { assert.equal(total([1, 2]), 3); });
  test('S9 the average of a basket', () => { assert.equal(average([2, 4]), 3); });
});
`;
const SUBJECT_WITH_AVERAGE = 'export const total = (xs) => xs.reduce((a, b) => a + b, 0);\n'
  + 'export const average = (xs) => total(xs) / xs.length;\n';
const symbolCaseRepo = (opts = {}) => perCaseRepo({
  head: FILE_WITH_A_SYMBOL_CASE,
  branchFiles: { 'src/total.mjs': SUBJECT_WITH_AVERAGE },
  ...opts,
});

export const perCaseProbes = [
  {
    id: 'baseline',
    baseline: true,
    name: 'a case added to an existing file that DOES need the branch: the gate passes',
    run() {
      // The happy path of this lane, and it was missing until the coverage
      // check asked for a baseline. A pack made only of planted defects is
      // passed by a gate that fails everything.
      const head = mutate(
        FILE_AT_BASE,
        "  test('S1 sums a basket', () => { assert.equal(total([1, 2]), 3); });\n",
        "  test('S1 sums a basket', () => { assert.equal(total([1, 2]), 3); });\n" +
        "  test('S7 a basket of one', () => { assert.equal(total([7]), 8); });\n",
      );
      const s = perCaseRepo({ head });
      try {
        const { res, parsed } = verdicts(s);
        assertStatus(res, 0, 'one added case, red at the base');
        const added = parsed.caseResults.filter((r) => r.case !== null);
        if (added.length !== 1 || added[0].verdict !== 'assertion-red') {
          throw new ProbeFailure(
            `expected exactly one added case, assertion-red, got ${JSON.stringify(added.map((r) => [r.title, r.verdict]))}`,
          );
        }
        const plain = run(s);
        // THE VERDICT, not just the count: this line said N cases "fail
        // without this branch" whatever they were, so a crash-red case — which
        // proves only that the file cannot be imported at the base — was
        // reported in the words of the strongest verdict the gate has (RC10).
        assertOut(
          plain,
          '1 case(s) added to an existing file are red without this branch (1 assertion-red)',
          'and the tally says what it measured',
        );
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-case-added-to-an-existing-file-is-measured',
    name: 'THE hole W2 recorded: a new case inside a modified file that passes at the base',
    run() {
      const s = perCaseRepo({ head: FILE_WITH_ADDED_CASES });
      try {
        const { res, parsed } = verdicts(s);
        assertStatus(res, 1, 'a new case that passes at the base');
        const by = new Map(parsed.caseResults.map((r) => [r.title, r.verdict]));
        if (by.get('S9 an empty basket is zero') !== 'green') {
          throw new ProbeFailure(
            `the case that needs nothing new must read green, got ${by.get('S9 an empty basket is zero')}. ` +
            'That case is the 4–7% this lane exists for.',
          );
        }
        if (by.get('S10 a basket of one') !== 'assertion-red') {
          throw new ProbeFailure(
            `the case that needs the branch must read assertion-red, got ${by.get('S10 a basket of one')}`,
          );
        }
        if (by.get('S1 sums a basket') !== undefined) {
          throw new ProbeFailure('a case that already existed must not be measured — only the ones the branch added');
        }
        assertOut(res, 'RC07', 'the finding has its own code');
        assertOut(res, 'used to be invisible to this gate', 'and says what changed');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-filter-that-selects-nothing-is-not-a-pass',
    name: 'MEASURED: a name filter matching nothing exits 0 and reports a passing test',
    run() {
      // The runner is pointed at a pattern that cannot match the case, which is
      // what a wrong filter does in practice. Without the name check the gate
      // would read `green` and tell the author to delete a good test.
      const broken = {
        ticketPrefixes: ['DEMO'],
        redCheck: {
          run: 'node --test {file}',
          runCase: 'node --test --test-name-pattern=__specgate_no_such_case__ {file} {caseTitle}',
          borrow: [],
        },
      };
      const s = perCaseRepo({ config: broken, head: FILE_WITH_ADDED_CASES });
      try {
        const { res, parsed } = verdicts(s);
        assertStatus(res, 2, 'a filter that selects nothing');
        for (const r of parsed.caseResults) {
          if (r.verdict !== 'cannot verify') {
            throw new ProbeFailure(
              `a case the filter never selected was reported as ${r.verdict}. The run exits 0 and ` +
              'prints `# pass 1` because the suite wrapper counts as a test, so the exit code and ' +
              'the counters both say "passed" — the only evidence that the case ran is its own ' +
              'name in the output.',
            );
          }
        }
        assertOut(res, 'the filter did not select it', 'and the reason must say so');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-file-that-does-not-load-measures-the-file',
    name: "the card's second probe: a case whose redness comes from the file, not from itself",
    run() {
      const head = mutate(
        FILE_WITH_ADDED_CASES,
        "import { total } from './total.mjs';",
        "import { total, average } from './total.mjs';",
      );
      const s = perCaseRepo({
        head,
        branchFiles: {
          'src/total.mjs':
            'export const total = (xs) => xs.reduce((a, b) => a + b, 0);\n' +
            'export const average = (xs) => total(xs) / xs.length;\n',
        },
      });
      try {
        // S9 would PASS at the base on its own merits; the file cannot link, so
        // it reads crash-red like its siblings. The gate has to say that it
        // measured the file rather than the cases.
        const { parsed } = verdicts(s);
        const all = parsed.caseResults.filter((r) => r.case !== null);
        if (!all.every((r) => r.verdict === 'crash-red')) {
          throw new ProbeFailure(`expected every case to inherit the file's crash, got ${JSON.stringify(all.map((r) => r.verdict))}`);
        }
        // The prose is in the rendered output, not in --json: a probe that
        // asserts text against a JSON run is asserting nothing.
        const res = run(s);
        assertOut(res, 'One reason for every case means the FILE was measured, not the cases', 'the collapse must say what it measured');
        assertOut(res, 'a case of its own that needed nothing new would read the same', 'and what that costs');
        assertStatus(res, 0, 'crash-red cases are reported, not refused: the file already needs a test-guard declaration');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-file-whose-cases-cannot-be-enumerated',
    name: 'a computed case name makes the count unknowable, and that is cannot-verify for the file',
    run() {
      const head = mutate(
        FILE_WITH_ADDED_CASES,
        "test('S10 a basket of one', () => { assert.equal(total([7]), 8); });",
        'test(`S10 ${label} a basket of one`, () => { assert.equal(total([7]), 8); });',
      );
      const s = perCaseRepo({ head });
      try {
        const res = run(s);
        assertStatus(res, 2, 'a file with a computed case name');
        assertOut(res, 'RC08', 'its own code');
        assertOut(res, 'cannot be enumerated from its text', 'and the reason');
        assertOut(res, 'The cases it gained were not measured', 'and what that means for the branch');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-lane-is-off-until-a-command-exists',
    name: 'without redCheck.runCase the modified files are named, with the setting that measures them',
    run() {
      const s = perCaseRepo({
        config: { ticketPrefixes: ['DEMO'], redCheck: { run: 'node --test {file}', borrow: [] } },
        head: FILE_WITH_ADDED_CASES,
      });
      try {
        const res = run(s);
        assertStatus(res, 0, 'the lane off, nothing added');
        assertOut(res, 'were MODIFIED, not added', 'the old note stays');
        assertOut(res, 'Set redCheck.runCase and it measures them case by case', 'and it names the cure');
        assertNotOut(res, 'RC07', 'and it claims nothing about the cases');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-case-name-is-quoted-and-escaped-once',
    name: "a case name carrying a quote, a space and regex metacharacters still selects itself",
    run() {
      const nasty = "S11 it won't fail (really) [honest]";
      // `mutate` and not `.replace`: the anchor has to be UNIQUE. Built with a
      // plain replace on `});` this fixture inserted the new case INSIDE the
      // existing one, and the probe then reported the gate's quoting as broken
      // when the fixture was.
      const head = mutate(
        FILE_AT_BASE,
        "  test('S1 sums a basket', () => { assert.equal(total([1, 2]), 3); });\n",
        "  test('S1 sums a basket', () => { assert.equal(total([1, 2]), 3); });\n" +
        `  test(${JSON.stringify(nasty)}, () => { assert.equal(total([7]), 8); });\n`,
      );
      const s = perCaseRepo({ head });
      try {
        const { res, parsed } = verdicts(s);
        const got = parsed.caseResults.find((r) => r.title === nasty);
        if (!got) throw new ProbeFailure(`the case was not listed at all: ${JSON.stringify(parsed.caseResults)}`);
        if (got.verdict !== 'assertion-red') {
          throw new ProbeFailure(
            `a case name with a quote, parentheses and brackets must still be selected and measured; ` +
            `got ${got.verdict} (${got.why}). The name is regex-escaped and shell-quoted by the gate, ` +
            'not by the template.',
          );
        }
        assertStatus(res, 0, 'it is red, so the gate passes');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-crash-red-case-is-not-a-silent-pass',
    name: 'RC10: the case lane asks what the file lane asks, and it never did',
    run() {
      // MEASURED on 2026-12-09, the two doors side by side with one test:
      // added as a FILE it is `✗ RC09`, exit 1; added as a CASE to a file that
      // already existed it was `✓ crash-red`, exit 0 — under a summary line
      // reading "1 case(s) added to an existing file FAIL WITHOUT THIS
      // BRANCH". Moving a test into an existing file was a way around all of
      // W4 and W5.
      const s = symbolCaseRepo();
      try {
        const res = run(s);
        assertStatus(res, 0, 'a crash-red case, RC10 still a note');
        assertOut(res, 'RC10', 'a crash-red case says nothing by its own code');
        assertOut(res, 'crash-red, which proves only that', 'and does not say what it proves');
        assertOut(res, 'The module RESOLVED', 'and does not name the cause it can name');
        assertOut(res, 'crash-red-accepted: src/total.test.mjs',
          'and offers no way out, which is a refusal with no remedy');
        // A note printed as `✗` is a lie about the exit code, and this gate had
        // no note until this rule.
        assertNotOut(res, '✗ RC10', 'a note printed as a failure');
        assertNotOut(res, 'fail without this branch',
          'the summary line still claims the proof it did not get');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'harden-makes-a-crash-red-case-a-failure',
    name: 'RC10 hardened: the same run is a finding, and the exit code says so',
    run() {
      const s = symbolCaseRepo({
        config: { ...NODE_PER_CASE, rules: { harden: ['RC10'] } },
      });
      try {
        const res = run(s);
        assertStatus(res, 1, 'a crash-red case with RC10 hardened');
        assertOut(res, '✗ RC10', 'hardened RC10 — the mark did not follow the level');
        assertOut(res, '1 finding(s)', 'hardened RC10 — the tally counts notes as findings');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-declared-crash-red-case-passes-and-is-not-RC04',
    name: 'the way out of RC10 is not refused by RC04 one rule over',
    run() {
      // THE HALF THAT MAKES THE RULE USABLE. A case added to a file that
      // already existed leaves that file MODIFIED, and `crash-red-accepted` was
      // checked against ADDED files alone — so the only declaration the gate
      // offers earned `RC04`, "a file this branch did not add". A refusal whose
      // remedy another rule rejects is the defect this framework calls a false
      // remedy, and it had never been exercised because nothing refused a case.
      const s = symbolCaseRepo({
        message: 'tests\n\ncrash-red-accepted: src/total.test.mjs — the export is added by this '
          + 'branch and the module cannot be imported without it, so no assertion is reachable here',
      });
      try {
        const res = run(s);
        assertStatus(res, 0, 'a declared crash-red case');
        assertNotOut(res, 'RC10', 'the declaration did not excuse the case');
        assertNotOut(res, 'RC04', 'the declaration was refused by the rule that guards declarations');
        assertOut(res, '1 crash-red', 'and the pass line does not say which verdict it got');
      } finally { s.cleanup(); }
    },
  },
];

/**
 * One probe per cause (SG-D4). The verdict was per file since SG-A5; what this
 * group holds is **why** it was red, which is the difference between a proof and
 * a broken harness.
 */
export const causeProbes = [
  {
    id: 'baseline',
    baseline: true,
    name: 'every cause this gate can name, and the verdict each one earns',
    run() {
      const WANT = [
        ['assertion-red', 'assertion', 'assertion-red'],
        ['module-missing', 'import', 'crash-red'],
        ['symbol-missing', 'symbol', 'crash-red'],
        ['fixture-missing', 'fixture', 'crash-red'],
        ['hook-failed', 'harness', 'cannot verify'],
        ['environment-gone', 'environment', 'cannot verify'],
        ['no-tests', 'collection', 'cannot verify'],
        ['unreadable', 'unreadable', 'cannot verify'],
        ['green', 'none', 'green'],
      ];
      for (const [shape, cause, verdict] of WANT) {
        const s = repo({ branchFiles: { 'src/a.test.mjs': test(shape) } });
        try {
          const { parsed } = verdicts(s);
          const got = parsed.results[0];
          if (got.cause !== cause || got.verdict !== verdict) {
            throw new ProbeFailure(
              `${shape}: expected ${verdict} / ${cause}, got ${got.verdict} / ${got.cause}` +
              `\n  why: ${got.why}`,
            );
          }
        } finally { s.cleanup(); }
      }
    },
  },
  {
    id: 'a-class-named-only-inside-a-report-is-still-read',
    name: 'MEASURED on 2026-11-30: every red run of a repository with a JSON reporter was unclassifiable',
    run() {
      // `errorClasses` anchors at the start of a line, which is where a
      // console or TAP run puts the class. A JSON report puts it inside a
      // string, on the one line the report occupies — so a vitest run with two
      // genuinely failing assertions, whose own report counts them, classified
      // as "cannot verify: named no error class this gate recognises". In the
      // gate the whole method rests on.
      //
      // Both fixtures here are output from real runs, and they do not agree:
      // vitest writes `AssertionError: …` and jest writes
      // `Error: expect(received).toBe(expected)`. Reading the class out of a
      // report has to improve the first WITHOUT turning the second into
      // crash-red — "the run never reached an assertion" about a failure that
      // is nothing but an assertion — so the bare class decides nothing.
      const fixture = (name) => readFileSync(join(HERE, 'fixtures', name), 'utf8');
      const rc = DEFAULTS.redCheck;
      const vitest = classifyRun({ status: 1, out: fixture('vitest-json.json') }, rc);
      if (vitest.verdict !== 'assertion-red' || vitest.cause !== 'assertion') {
        throw new ProbeFailure(
          `a real vitest report of a failed assertion read as ${vitest.verdict} / ${vitest.cause}`
          + ` — ${vitest.why}`,
        );
      }
      const jest = classifyRun({ status: 1, out: fixture('jest-json.json') }, rc);
      if (jest.verdict === 'crash-red') {
        throw new ProbeFailure(
          "a real jest report of a failed assertion read as crash-red: jest's serialised message "
          + 'is a bare `Error`, and reading that as a class says the case never reached an '
          + 'assertion when it reached nothing else',
        );
      }
      if (!jest.why.includes('report counts 1 failed of 3')) {
        throw new ProbeFailure(
          'the verdict over a readable report must say what the report counted, or cannot-verify '
          + `reads as "the run was lost" when it was not — got: ${jest.why}`,
        );
      }
      // And a crash inside a case is still a crash when the class comes from
      // the report: the fix must not flatten the distinction W5 is about.
      const crash = classifyRun({
        status: 1,
        out: JSON.stringify({
          numTotalTests: 1,
          numPassedTests: 0,
          numFailedTests: 1,
          testResults: [{
            name: '/x/a.test.js',
            assertionResults: [{
              fullName: 'a boom', title: 'boom', status: 'failed',
              failureMessages: ["TypeError: Cannot read properties of undefined (reading 'id')"],
            }],
          }],
        }),
      }, rc);
      if (crash.verdict !== 'crash-red') {
        throw new ProbeFailure(`a TypeError named in a report read as ${crash.verdict}, not crash-red`);
      }
    },
  },
  {
    id: 'a-hook-failure-is-not-red',
    name: "W5's third class: a beforeEach that failed on the schema is crash-red dressed as proof",
    run() {
      const s = repo({ branchFiles: { 'src/a.test.mjs': test('hook-failed') } });
      try {
        const res = run(s);
        assertStatus(res, 2, 'a hook failure');
        assertOut(res, 'cannot verify', 'it is not red');
        assertOut(res, 'came from a HOOK, not from the test', 'and the reason says where');
        assertOut(res, 'whether this test would have failed is unknown', 'and what that costs');
        // The error inside the hook is one the hardCrash list matches, which is
        // exactly why the harness check comes first.
        const { parsed } = verdicts(s);
        if (parsed.results[0].cause !== 'harness') {
          throw new ProbeFailure(
            `the cause must be 'harness' even though the error text is a schema error the ` +
            `hardCrash list matches, got '${parsed.results[0].cause}'`,
          );
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-missing-symbol-in-an-existing-module-is-refused-by-name',
    name: "W4's second half: the subject's home exists, so an assertion was reachable",
    run() {
      const s = repo({ branchFiles: { 'src/a.test.mjs': test('symbol-missing') } });
      try {
        const res = run(s);
        assertStatus(res, 1, 'a symbol missing from a module that resolved');
        assertOut(res, 'RC09', 'its own code, louder than a generic crash-red');
        assertOut(res, 'already exists at the merge base', 'and it says why that matters');
        assertOut(res, 'could have failed on an assertion', 'and what to do instead');
        assertNotOut(res, 'RC02', 'and not the generic crash-red finding as well');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-declared-symbol-crash-passes',
    name: 'the declaration still excuses it — a reviewer decides, not the gate',
    run() {
      const s = repo({
        branchFiles: { 'src/a.test.mjs': test('symbol-missing') },
        message: 'tests\n\ncrash-red-accepted: src/a.test.mjs — the export is added by this branch and the module cannot be imported without it at all',
      });
      try {
        assertStatus(run(s), 0, 'a declared symbol crash');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-fixture-says-it-is-a-fixture',
    name: 'a test red because its own support file is absent says nothing about the subject',
    run() {
      const s = repo({ branchFiles: { 'src/a.test.mjs': test('fixture-missing') } });
      try {
        const res = run(s);
        assertOut(res, 'fixture', 'the cause must be named');
        assertOut(res, 'says nothing about the subject', 'and what that means');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-real-hook-failure-with-no-mock',
    name: '`node --test` end to end: a failing beforeEach is cannot-verify, not crash-red',
    run() {
      const s = gitScratch({
        config: { ticketPrefixes: ['DEMO'], redCheck: { run: 'node --test {file}', borrow: [] } },
        files: { 'src/total.mjs': 'export const total = (xs) => xs.reduce((a, b) => a + b, 0);\n' },
        branchFiles: {
          'src/a.test.mjs':
            "import { test, describe, beforeEach } from 'node:test';\n" +
            "import assert from 'node:assert/strict';\n" +
            "import { total } from './total.mjs';\n" +
            "describe('a suite', () => {\n" +
            "  beforeEach(() => { throw new Error('relation \"orders\" does not exist'); });\n" +
            "  test('S1 the total is the sum', () => { assert.equal(total([1, 2]), 3); });\n" +
            '});\n',
        },
      });
      try {
        const { res, parsed } = verdicts(s);
        assertStatus(res, 2, 'a real failing hook');
        const got = parsed.results[0];
        if (got.verdict !== 'cannot verify' || got.cause !== 'harness') {
          throw new ProbeFailure(
            `a real \`beforeEach\` throwing a schema error must be cannot-verify / harness, got ` +
            `${got.verdict} / ${got.cause}. Before SG-D4 this was crash-red — a proof.`,
          );
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-strongest-verdict-carries-the-message-it-was-given',
    name: 'assertion-red said the word `AssertionError` and nothing else, in every runner',
    run() {
      // MEASURED on 2026-12-09 over the four committed fixtures, which are
      // output from real runs: all four classified correctly, and all four
      // reported `why: "AssertionError"` while three of them carried
      // *expected 4 to be 5* in the text the classifier had just read. This is
      // the verdict that licenses a whole phase, and the one thing a reviewer
      // needs to judge whether a test's redness is ABOUT the statement it
      // cites — W1 and W4 both end with that reading — was in scope and
      // discarded.
      const fixture = (name) => readFileSync(join(HERE, 'fixtures', name), 'utf8');
      const rc = DEFAULTS.redCheck;
      const WANT = [
        ['tap.txt', '4 !== 5', 'node --test writes the message in a TAP `error:` block, several '
          + 'lines above the `name:` line the class comes from'],
        ['vitest-json.json', 'expected 4 to be 5', "the report's own failureMessages"],
        ['junit.xml', 'expected 4 to be 5', "junit's `message` attribute"],
      ];
      for (const [name, needle, where] of WANT) {
        const got = classifyRun({ status: 1, out: fixture(name) }, rc);
        if (got.verdict !== 'assertion-red') {
          throw new ProbeFailure(`${name}: expected assertion-red, got ${got.verdict} (${got.why})`);
        }
        if (!got.why.includes(needle)) {
          throw new ProbeFailure(
            `${name}: the verdict's reason is "${got.why}" and does not carry what the assertion `
            + `said. It is there — ${where} — and this gate's strongest verdict is the one place a `
            + 'reader needs it',
          );
        }
        if (got.why === 'AssertionError') {
          throw new ProbeFailure(`${name}: the reason is the bare class, which is the defect`);
        }
      }
      // AND THE CONSOLE SHAPE, where the class and the message share one line.
      const console = classifyRun({
        status: 1,
        out: 'FAIL  src/sum.test.mjs > sum > S2 adds\n'
          + 'AssertionError: expected 4 to be 5 // Object.is equality\n'
          + ' at src/sum.test.mjs:4:51\n Test Files  1 failed\n',
      }, rc);
      if (!console.why.includes('expected 4 to be 5')) {
        throw new ProbeFailure(`a console run's reason is "${console.why}"`);
      }
      // A message with no class in front of it still gets one, and a message
      // that already starts with the class is not given a second copy.
      if ((console.why.match(/AssertionError/g) ?? []).length !== 1) {
        throw new ProbeFailure(`the class is repeated: "${console.why}"`);
      }
    },
  },
];
