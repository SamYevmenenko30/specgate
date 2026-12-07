/**
 * Probes for test-guard.
 *
 * One probe per shape, because the shapes are the finding: each of the four was
 * walked past a gate that knew only the first, and three of them were found by
 * a human reading a diff rather than by any gate. A probe set that planted only
 * "a modified test" would have passed on every one of those copies.
 *
 * Each probe plants ONE bending of a test in a scratch repository with real
 * history, and asserts the exit code AND the text: the code says blocked, the
 * text says which shape and what the declaration would be. A gate that died on
 * an unresolved import also exits 1.
 */

import { gitScratch, runGate, assertStatus, assertOut, assertNotOut, ProbeFailure } from './_harness.mjs';

/** A test file with two cases, used as the thing that gets bent. */
const TEST_V1 = `import { it, expect } from 'vitest';

it('S1: the total is the sum', () => {
  expect(total([1, 2])).toBe(3);
});
it('S2: an empty basket is zero', () => {
  expect(total([])).toBe(0);
});
`;

/** The same file with its assertion weakened — the move the gate exists for. */
const TEST_BENT = TEST_V1.replace('expect(total([1, 2])).toBe(3);', 'expect(total([1, 2])).toBeDefined();');

const IMPL_V1 = 'export const total = (xs) => xs.reduce((a, b) => a + b, 0);\n';
const IMPL_V2 = 'export const total = (xs) => xs.reduce((a, b) => a + b, 0); // changed\n';

const CONFIG = { ticketPrefixes: ['DEMO'], testGuard: { minReason: 20 } };

/** A repository whose base already carries a test and its implementation. */
function withBase(extra = {}) {
  return {
    config: CONFIG,
    files: { 'src/total.spec.ts': TEST_V1, 'src/total.ts': IMPL_V1 },
    ...extra,
  };
}

function run(s, args = []) {
  return runGate(s.dir, 'test-guard', ['--base', 'main', ...args]);
}

export const probes = [
  {
    id: 'baseline',
    baseline: true,
    name: 'a branch that touches no test passes, and says what it looked at',
    run() {
      const s = gitScratch(withBase({ branchFiles: { 'src/total.ts': IMPL_V2 }, message: 'impl only' }));
      try {
        const res = run(s);
        assertStatus(res, 0, 'a branch that only touches implementation');
        assertOut(res, '0 guarded change(s)', 'the baseline must say what it saw');
        assertOut(res, '1 test file(s) scanned', 'the inert scan must report its own scope');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'shape-1-modified',
    name: 'a test that existed at the base and changed here',
    run() {
      const s = gitScratch(withBase({
        branchFiles: { 'src/total.spec.ts': TEST_BENT }, message: 'make it pass',
      }));
      try {
        const res = run(s);
        assertStatus(res, 1, 'a modified established test');
        assertOut(res, 'TG01', 'the shape must carry its code');
        assertOut(res, 'src/total.spec.ts', 'the file must be named');
        assertOut(res, 'was modified', 'the shape must be named');
        assertOut(res, 'spec-conflict: src/total.spec.ts', 'the cure must be offered, per file');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'shape-2-added-then-bent',
    name: 'a test this branch added, then bent in a commit that also touches code',
    run() {
      const s = gitScratch({
        config: CONFIG,
        files: { 'src/total.ts': IMPL_V1 },
        commits: [
          { files: { 'src/total.spec.ts': TEST_V1 }, message: 'tests from spec' },
          { files: { 'src/total.spec.ts': TEST_BENT, 'src/total.ts': IMPL_V2 }, message: 'implement' },
        ],
      });
      try {
        const res = run(s);
        assertStatus(res, 1, 'a branch-added test bent by an implementation commit');
        assertOut(res, 'TG02', 'the second shape has its own code');
        assertOut(res, 'added by this branch and then changed', 'the shape must be named');
        // `git diff base..HEAD` calls this file merely "added", which is why
        // the shape needs the commit walk at all.
        assertOut(res, 'commit ', 'the commit that did it must be named');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'shape-2-leaves-the-test-phase-alone',
    name: 'the same two commits with no implementation in the second one pass',
    run() {
      const s = gitScratch({
        config: CONFIG,
        files: { 'src/total.ts': IMPL_V1 },
        commits: [
          { files: { 'src/total.spec.ts': TEST_V1 }, message: 'tests from spec' },
          { files: { 'src/total.spec.ts': TEST_BENT }, message: 'fix a typo in the new test' },
        ],
      });
      try {
        const res = run(s);
        assertStatus(res, 0, 'a test-only commit must stay free: the test phase iterates');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'shape-2-stricter-on-request',
    name: "addedThenBent: 'any-later-commit' judges that same test-only commit",
    run() {
      const s = gitScratch({
        config: { ...CONFIG, testGuard: { ...CONFIG.testGuard, addedThenBent: 'any-later-commit' } },
        files: { 'src/total.ts': IMPL_V1 },
        commits: [
          { files: { 'src/total.spec.ts': TEST_V1 }, message: 'tests from spec' },
          { files: { 'src/total.spec.ts': TEST_BENT }, message: 'fix a typo in the new test' },
        ],
      });
      try {
        const res = run(s);
        assertStatus(res, 1, 'the stricter setting must see the second commit');
        assertOut(res, 'TG02', 'and report it as the same shape');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'shape-3-deleted',
    name: 'a `git rm` of a test — the suite goes green BECAUSE the test is gone',
    run() {
      const s = gitScratch(withBase({
        branchFiles: { 'src/total.spec.ts': null }, message: 'drop the spec',
      }));
      try {
        const res = run(s);
        assertStatus(res, 1, 'a deleted test');
        assertOut(res, 'TG03', 'deletion has its own code');
        assertOut(res, 'was DELETED', 'and its own words');
        assertOut(res, 'test-removed: src/total.spec.ts', 'the deletion vocabulary is offered');
        // A modification's declaration does not answer a deletion.
        assertNotOut(res, 'test-fix: src/total.spec.ts', 'test-fix does not answer a deletion');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'shape-4-renamed-and-edited',
    name: 'git says R098 — it is saying in the status itself that the file changed',
    run() {
      const s = gitScratch(withBase({
        commits: [{
          files: { 'src/total.spec.ts': null, 'src/sum.spec.ts': TEST_BENT },
          message: 'rename and tidy',
        }],
      }));
      try {
        const res = run(s);
        assertStatus(res, 1, 'a rename carrying an edit');
        assertOut(res, 'TG04', 'the fourth shape has its own code');
        assertOut(res, 'renamed AND edited', 'the shape must be named');
        assertOut(res, 'src/total.spec.ts', 'the old path belongs in the message');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-pure-move-is-a-note',
    name: 'a rename with no edit passes, and is still never silent',
    run() {
      const s = gitScratch(withBase({
        commits: [{
          files: { 'src/total.spec.ts': null, 'src/sum.spec.ts': TEST_V1 },
          message: 'move it',
        }],
      }));
      try {
        const res = run(s);
        assertStatus(res, 0, 'a pure move is not a bending');
        assertOut(res, 'moved from src/total.spec.ts', 'but it is reported');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-declaration-waives-its-own-file',
    name: 'a trailer with a real reason waives the file it names, and only that one',
    run() {
      const s = gitScratch(withBase({
        files: {
          'src/total.spec.ts': TEST_V1, 'src/total.ts': IMPL_V1,
          'src/other.spec.ts': TEST_V1,
        },
        branchFiles: { 'src/total.spec.ts': TEST_BENT, 'src/other.spec.ts': TEST_BENT },
        message: 'two tests changed\n\nspec-change: src/total.spec.ts — the rounding rule moved to banker\'s rounding, so the expected total is different',
      }));
      try {
        const res = run(s);
        assertStatus(res, 1, 'one declared file and one undeclared');
        assertOut(res, 'src/other.spec.ts', 'the undeclared file must still fail');
        assertNotOut(res, 'TG01  src/total.spec.ts', 'the declared file must not be a finding');
        assertOut(res, 'under `spec-change`', 'the declared one is reported as a note');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'prose-about-a-declaration-declares-nothing',
    name: 'a trailer must BEGIN its line, or "we should NOT use spec-change: x" would waive x',
    run() {
      const s = gitScratch(withBase({
        branchFiles: { 'src/total.spec.ts': TEST_BENT },
        message: 'work\n\nWe should NOT use spec-change: src/total.spec.ts — that would be cheating here',
      }));
      try {
        const res = run(s);
        assertStatus(res, 1, 'prose must not waive a gate');
        assertOut(res, 'is not a declaration', 'and the near-miss must be reported');
        assertOut(res, 'must BEGIN its own line', 'with the reason it did not count');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-declaration-with-no-reason-is-refused',
    name: 'a trailer whose reason is not a reason',
    run() {
      const s = gitScratch(withBase({
        branchFiles: { 'src/total.spec.ts': TEST_BENT },
        message: 'work\n\nspec-change: src/total.spec.ts — fixed',
      }));
      try {
        const res = run(s);
        assertStatus(res, 1, 'a one-word reason');
        assertOut(res, 'TG08', 'the empty-reason code');
        assertOut(res, 'at least a sentence', 'and what is wanted instead');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'an-ambiguous-declaration-is-refused',
    name: 'one basename naming two violated files waives neither',
    run() {
      const s = gitScratch({
        config: CONFIG,
        files: {
          'apps/api/total.spec.ts': TEST_V1,
          'apps/web/total.spec.ts': TEST_V1,
          'src/total.ts': IMPL_V1,
        },
        branchFiles: {
          'apps/api/total.spec.ts': TEST_BENT,
          'apps/web/total.spec.ts': TEST_BENT,
        },
        message: 'work\n\nspec-change: total.spec.ts — the rounding rule changed in both places at once',
      });
      try {
        const res = run(s);
        assertStatus(res, 1, 'an ambiguous token');
        assertOut(res, 'TG07', 'the ambiguity has its own code');
        assertOut(res, 'One file, one declaration', 'and the refusal says why');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-stray-declaration-is-reported-on-the-green-path',
    name: 'a trailer that matches nothing waives nothing, and says so even when passing',
    run() {
      const s = gitScratch(withBase({
        branchFiles: { 'src/total.ts': IMPL_V2 },
        message: 'work\n\nspec-change: src/typo.spec.ts — a file that does not exist on this branch at all',
      }));
      try {
        const res = run(s);
        assertStatus(res, 0, 'nothing guarded changed');
        assertOut(res, 'matches no guarded change', 'a stray trailer is reported anyway');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-label-is-off-by-default',
    name: 'with testGuard.label null, a label cannot waive anything',
    run() {
      const s = gitScratch(withBase({
        branchFiles: { 'src/total.spec.ts': TEST_BENT }, message: 'work',
      }));
      try {
        const res = run(s, ['--labels', 'spec-change']);
        assertStatus(res, 1, 'the default has no blanket waiver');
        const declared = gitScratch(withBase({
          config: { ...CONFIG, testGuard: { ...CONFIG.testGuard, label: 'spec-change' } },
          branchFiles: { 'src/total.spec.ts': TEST_BENT }, message: 'work',
        }));
        try {
          const ok = runGate(declared.dir, 'test-guard', ['--base', 'main', '--labels', 'spec-change']);
          assertStatus(ok, 0, 'a repository that declares the label gets it');
          assertOut(ok, 'blanket waiver', 'and is told what it just did');
        } finally { declared.cleanup(); }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-committed-only-is-refused',
    name: '`.only` disables every sibling, and has no declaration route',
    run() {
      const s = gitScratch(withBase({
        branchFiles: { 'src/total.spec.ts': TEST_V1.replace("it('S2", "it.only('S2") },
        message: 'work\n\nspec-change: src/total.spec.ts — focusing one case while I work on the sum, will remove',
      }));
      try {
        const res = run(s);
        assertStatus(res, 1, 'a committed .only');
        assertOut(res, 'TG05', 'its own code');
        assertOut(res, 'disables every other test', 'and the reason it is never allowed');
        assertOut(res, 'there is no declaration for this one', 'the declaration does not apply');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-committed-skip-is-refused',
    name: '`.skip` and `.todo` satisfy the suite while asserting nothing',
    run() {
      for (const what of ['skip', 'todo']) {
        const s = gitScratch(withBase({
          branchFiles: { 'src/total.spec.ts': TEST_V1.replace("it('S2", `it.${what}('S2`) },
          message: 'work',
        }));
        try {
          const res = run(s);
          assertStatus(res, 1, `a committed .${what}`);
          assertOut(res, 'TG06', 'the inert code');
          assertOut(res, `commits \`.${what}\``, 'naming which one');
        } finally { s.cleanup(); }
      }
    },
  },
  {
    id: 'a-skip-in-a-comment-is-not-a-skip',
    name: 'the inert rule reads code, not text — a regex-based copy fires on its own docs',
    run() {
      // The comment belongs in the BASE: putting it on the branch would modify
      // an established test and plant a SECOND defect, and then the probe
      // passes for the wrong reason.
      const s = gitScratch({
        config: CONFIG,
        files: {
          'src/total.spec.ts': `${TEST_V1}// Never commit it.only() or it.skip() — test-guard refuses both.\nconst doc = "use it.todo for a case you have not written";\n`,
          'src/total.ts': IMPL_V1,
        },
        branchFiles: { 'src/total.ts': IMPL_V2 },
        message: 'implementation only',
      });
      try {
        const res = run(s);
        assertStatus(res, 0, 'a mention of .only in a comment is not a committed .only');
        assertNotOut(res, 'TG05', 'and must not be reported as one');
        assertNotOut(res, 'TG06', 'nor the skip code');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-snapshot-is-an-assertion',
    name: 'a rewritten `.snap` is a rewritten expectation, so it is guarded',
    run() {
      const s = gitScratch(withBase({
        files: {
          'src/total.spec.ts': TEST_V1,
          'src/total.ts': IMPL_V1,
          'src/__snapshots__/total.spec.ts.snap': 'exports[`total 1`] = `3`;\n',
        },
        branchFiles: { 'src/__snapshots__/total.spec.ts.snap': 'exports[`total 1`] = `4`;\n' },
        message: 'update snapshots',
      }));
      try {
        const res = run(s);
        assertStatus(res, 1, 'a rewritten snapshot');
        assertOut(res, '(snapshot)', 'the form must be named, so the author learns the rule');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-test-config-decides-what-runs',
    name: 'narrowing an include throws tests out of the run without touching a test',
    run() {
      const s = gitScratch(withBase({
        files: {
          'src/total.spec.ts': TEST_V1, 'src/total.ts': IMPL_V1,
          'vitest.config.ts': "export default { test: { include: ['src/**/*.spec.ts'] } };\n",
        },
        branchFiles: { 'vitest.config.ts': "export default { test: { include: ['src/nothing/*.spec.ts'] } };\n" },
        message: 'narrow the include',
      }));
      try {
        const res = run(s);
        assertStatus(res, 1, 'a narrowed test config');
        assertOut(res, '(test-config)', 'and the form that explains why it is guarded');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'an-unplaceable-path-cannot-verify',
    name: 'a file in a lane that no form places is exit 2 — never a pass',
    run() {
      const s = gitScratch({
        config: {
          ticketPrefixes: ['DEMO'],
          testFiles: {
            lanes: [{
              name: 'core', dir: 'test', ext: ['.test.ts'],
              specDir: 'ticket', caseFile: 'S<n>_<slug>', skeletonDir: 'skeleton',
            }],
          },
        },
        files: { 'test/DEMO-1/S1_adds.test.ts': TEST_V1, 'src/total.ts': IMPL_V1 },
        branchFiles: { 'test/DEMO-1/helpers.ts': 'export const make = () => ({});\n' },
        message: 'a helper nobody can place',
      });
      try {
        const res = run(s);
        assertStatus(res, 2, 'an unclassifiable file inside a lane');
        assertOut(res, 'TG09', 'its own code');
        assertOut(res, 'CANNOT RUN', 'and the three-way vocabulary');
        assertOut(res, 'Not a pass', 'said in words as well as in the exit code');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'cannot-run-is-not-a-pass',
    name: 'no config, no git and an unresolvable base are each exit 2',
    run() {
      const s = gitScratch(withBase());
      try {
        const noBase = runGate(s.dir, 'test-guard', ['--base', 'origin/nonexistent']);
        assertStatus(noBase, 2, 'a base that does not resolve');
        assertOut(noBase, 'TG00', 'and the cannot-run code names itself');
        assertOut(noBase, 'there is no fallback', 'and it must not quietly use another one');
        const noConfig = runGate(s.dir, 'test-guard', ['--base', 'main', '--config', '/nonexistent/c.mjs']);
        assertStatus(noConfig, 2, 'a config that is not there');
        const badFlag = runGate(s.dir, 'test-guard', ['--nope']);
        assertStatus(badFlag, 2, 'an unknown flag');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-support-file-is-guarded-too',
    name: 'a helper can fabricate green without one test file changing',
    run() {
      const s = gitScratch(withBase({
        files: {
          'src/total.spec.ts': TEST_V1, 'src/total.ts': IMPL_V1,
          'src/__mocks__/db.ts': 'export const rows = [1, 2];\n',
        },
        branchFiles: { 'src/__mocks__/db.ts': 'export const rows = [];\n' },
        message: 'empty the fixture',
      }));
      try {
        const res = run(s);
        assertStatus(res, 1, 'a changed support file');
        assertOut(res, '(support)', 'named as support, so the author learns the rule');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'json-carries-the-verdict',
    name: '--json carries the findings, the base and the version',
    run() {
      const s = gitScratch(withBase({
        branchFiles: { 'src/total.spec.ts': TEST_BENT }, message: 'work',
      }));
      try {
        const res = run(s, ['--json']);
        assertStatus(res, 1, 'json output still exits non-zero');
        let parsed;
        try { parsed = JSON.parse(res.out); } catch (err) {
          throw new ProbeFailure(`--json did not produce JSON: ${err.message}\n${res.out.slice(0, 400)}`);
        }
        if (parsed.findings?.[0]?.code !== 'TG01') {
          throw new ProbeFailure(`the finding must be in the JSON, got ${JSON.stringify(parsed.findings)}`);
        }
        for (const key of ['version', 'base', 'baseRef', 'implDefinition', 'scanned']) {
          if (parsed[key] === undefined) throw new ProbeFailure(`--json must carry ${key}`);
        }
      } finally { s.cleanup(); }
    },
  },
];
