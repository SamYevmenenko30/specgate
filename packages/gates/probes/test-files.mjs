/**
 * Probes for the path classifier.
 *
 * These are a different kind of probe from the rest of the set, and the
 * difference is worth naming. A gate probe plants a defect and asserts the gate
 * reports it. The classifier has no defect to plant — it is a pure function —
 * so what these assert is AGREEMENT: a real path from each source repository
 * classifies the way THAT REPOSITORY's own classifier classifies it today.
 *
 * That is the only question that matters for SG-A3. A shared classifier whose
 * answers differ from the four forked ones is not a port, it is a fifth
 * convention, and adopting it would silently re-draw every downstream gate's
 * jurisdiction.
 *
 * Each table row carries the predicate the source repository would use, so the
 * expectation can be checked against that repository's code rather than against
 * my reading of it:
 *
 *   corpus A   scripts/lib/test-file-patterns.mjs      3 exports, 15 lines
 *   corpus C       tools/gates/lib/test-file-patterns.mjs  23 exports, 439 lines
 *   corpus D  tools/gates/lib/test-file-patterns.mjs  10 exports, 50 lines
 *
 * corpus B has no such module: its test-guard inlines `/\.spec\.ts$/`, which
 * the zero-config tier reproduces exactly and which is why that row is in the
 * zero-config probe rather than a preset of its own.
 */

import { validate, classifier, globToRegExp } from '../_core.mjs';
import { ProbeFailure } from './_harness.mjs';

/** The zero-config tier: what any JavaScript repository gets with no config. */
const PLAIN = [
  ['src/foo.test.ts', 'test'],
  ['src/foo.test.js', 'test'],
  ['src/foo.spec.tsx', 'test'],
  ['apps/api/src/users.spec.mts', 'test'],
  // corpus B' own rule, inlined there as `/\.spec\.ts$/`.
  ['src/orders/orders.service.spec.ts', 'test'],
  ['src/foo.ts', 'not-a-test'],
  ['src/testing.ts', 'not-a-test'],
  // A fixture that merely carries `.test.` in the middle of its name is not a
  // test: the suffix list is suffixes for this reason.
  ['src/fixtures/user.test.json', 'not-a-test'],
  ['src/__mocks__/db.ts', 'support'],
  ['src/__fixtures__/orders.ts', 'support'],
  ['src/__snapshots__/a.test.ts.snap', 'snapshot'],
  ['libs/x/src/__snapshots__/y.snap', 'snapshot'],
  ['jest.config.mjs', 'test-config'],
  ['vitest.config.ts', 'test-config'],
  ['playwright.config.ts', 'test-config'],
  ['apps/web/vitest.config.mts', 'test-config'],
  // Guarded by nothing in the default: they govern the build as much as the
  // test run, and the config comment says so.
  ['tsconfig.json', 'not-a-test'],
  ['vite.config.ts', 'not-a-test'],
  ['docs/specs/DEMO-1.md', 'not-a-test'],
  ['node_modules/pkg/index.test.js', 'not-a-test'],
  ['.github/workflows/ci.yml', 'not-a-test'],
];

/** corpus A: `isTestFile` is vitest's default include, and `isTestSupport` is
 *  `__tests__/`, `test-helpers/`, `fixtures/` MINUS anything already a test. */
const CORPUS_A_CONFIG = {
  ticketPrefixes: ['ACME'],
  testFiles: {
    supportDirs: ['__tests__', 'test-helpers', 'test-helper', 'fixtures', '__mocks__', '__fixtures__'],
  },
};
const CORPUS_A = [
  ['apps/api/src/__tests__/health.e2e.spec.ts', 'test'],
  ['libs/modules/catalog/src/adapters/out/cover.spec.ts', 'test'],
  ['apps/web/app/domains/Book/BookPage.test.tsx', 'test'],
  ['tools/web-e2e/tests/order-detail.spec.ts', 'test'],
  // isTestSupport: in a test directory, and NOT named as a test.
  ['apps/api/src/__tests__/factory.ts', 'support'],
  ['libs/modules/catalog/test-helpers/book.ts', 'support'],
  ['apps/web/app/fixtures/orders.ts', 'support'],
  ['libs/modules/catalog/src/book.service.ts', 'not-a-test'],
];

/** corpus C: four lanes, a ticket directory, `S<n>_<slug>` case files, one
 *  skeleton directory per lane, `Support`/`Fixtures` helpers, and the
 *  extensions each lane's runner actually collects. */
const CORPUS_C_CONFIG = {
  ticketPrefixes: ['CHQ'],
  testFiles: {
    lanes: [
      { name: 'core', dir: 'packages/core/test', ext: ['.test.ts'], caseFile: 'S<n>_<slug>', skeletonDir: 'skeleton' },
      { name: 'api', dir: 'apps/api/test', ext: ['.test.ts'], caseFile: 'S<n>_<slug>', skeletonDir: 'skeleton' },
      { name: 'web', dir: 'apps/web/test', ext: ['.test.ts', '.test.tsx'], caseFile: 'S<n>_<slug>', skeletonDir: 'skeleton' },
      { name: 'e2e', dir: 'e2e', ext: ['.spec.ts'], caseFile: 'S<n>_<slug>' },
    ],
    configFiles: [
      'jest.config.*', 'playwright.config.*', 'apps/web/test/setup.ts',
      'tsconfig*.json', 'vite.config.*',
    ],
  },
};
const CORPUS_C = [
  ['packages/core/test/TSK-007/S2_rejects-empty.test.ts', 'spec-test'],
  ['apps/web/test/TSK-007/S10_renders-the-badge.test.tsx', 'spec-test'],
  ['e2e/TSK-001/S1_signs-in.spec.ts', 'spec-test'],
  ['packages/core/test/skeleton/marker.test.ts', 'skeleton'],
  ['packages/core/test/TSK-001/Support/factory.ts', 'support'],
  ['packages/core/test/TSK-001/fixtures/row.ts', 'support'],
  ['apps/web/test/setup.ts', 'test-config'],
  ['tsconfig.base.json', 'test-config'],
  ['packages/core/src/index.ts', 'not-a-test'],
  // The extension a lane does not collect: a file that runs nowhere.
  ['packages/core/test/TSK-007/S2_rejects-empty.test.tsx', 'unclassified-test'],
  // The MEASURED hole: a helper in no support directory, matching no form. The
  // forked gate printed "no change to an established file ✓" over a
  // modification to exactly this path.
  ['packages/core/test/TSK-001/helpers.ts', 'unclassified-test'],
  ['packages/core/test/loose.test.ts', 'unclassified-test'],
  ['packages/core/test/TSK-001/s2_lowercase.test.ts', 'unclassified-test'],
  ['packages/core/test/skeleton/nested/deep.test.ts', 'unclassified-test'],
];

/**
 * corpus D: C# under Unity, one lane per test mode. There is NO C# code in
 * this framework — the point of this row is that the lane vocabulary is not
 * accidentally JavaScript-shaped. A ticket directory, a `S<n>_<Pascal>Tests.cs`
 * case name, `Skeleton/` fixtures, `Support`/`Fixtures` helpers, and `.meta`
 * files ignored outright because an importer re-stamp is not a test edit.
 */
const CORPUS_D_CONFIG = {
  ticketPrefixes: ['RES'],
  testFiles: {
    test: ['Tests.cs'],
    ignore: ['**/*.meta', 'Library/**', 'node_modules/**'],
    lanes: ['Core', 'EditMode', 'PlayMode'].map((mode) => ({
      name: mode,
      dir: `Assets/Tests/${mode}`,
      ext: ['.cs'],
      specDir: 'ticket',
      caseFilePattern: '^S(?<assertion>[1-9]\\d*)_(?<slug>[A-Za-z0-9]+)Tests\\.cs$',
      skeletonDir: 'Skeleton',
      supportDirs: ['Support', 'Fixtures'],
    })),
  },
};
const CORPUS_D = [
  ['Assets/Tests/Core/SIM-001/S1_DeterminismTests.cs', 'spec-test'],
  ['Assets/Tests/Core/SIM-002/S10_GaitSwitchInfluenceTests.cs', 'spec-test'],
  ['Assets/Tests/PlayMode/SIM-003/S4_VisualTests.cs', 'spec-test'],
  ['Assets/Tests/Core/Skeleton/CoreBoundaryTests.cs', 'skeleton'],
  ['Assets/Tests/Core/SIM-001/Support/Fake.cs', 'support'],
  ['Assets/Tests/Core/SIM-001/S1_DeterminismTests.cs.meta', 'not-a-test'],
  ['Assets/Scripts/Core/Simulation.cs', 'not-a-test'],
  // Its own `isUnclassifiedTest`: a `.cs` under Assets/Tests that is neither a
  // test, support nor a skeleton fixture.
  ['Assets/Tests/Core/SIM-001/Helper.cs', 'unclassified-test'],
];

/** Paths that are not paths. Every one of these came from the forked copy's
 *  own `normalize`, which exists because a gate handed an absolute path once. */
const INVALID = [
  ['/Users/me/repo/src/a.test.ts', 'absolute path'],
  ['C:/repo/src/a.test.ts', 'drive-qualified'],
  ['../outside/a.test.ts', '".." segment'],
  ['src/', 'directory path'],
  ['', 'empty path'],
];

function cls(raw) {
  return classifier(validate(raw).testFiles);
}

function expectForms(c, table, what) {
  for (const [path, want] of table) {
    const got = c.classify(path);
    if (got.form !== want) {
      throw new ProbeFailure(
        `${what}: ${path}\n  expected form ${want}, got ${got.form}` +
        (got.reason ? `\n  reason given: ${got.reason}` : ''),
      );
    }
    // A form that blocks must say what the cure is, or the author is told
    // "CANNOT VERIFY" and nothing else.
    if (got.cannotVerify && !got.reason) {
      throw new ProbeFailure(`${what}: ${path} is ${got.form} with no reason — the cure must be named`);
    }
  }
}

/** The glob dialect, with the rule a probe had to find. Every config key that
 *  holds a pattern reads through this one compiler, so a row here is a rule for
 *  all of them. */
const GLOB = [
  ['*.md', 'README.md', true],
  ['*.md', 'docs/a.md', false],              // `*` stops at a slash
  ['**/*.md', 'docs/a/b.md', true],
  // The rule that was missing: a leading double-star-slash matches NO segment
  // too. Without it the default neutral list called every root markdown file
  // implementation, and a mixed-commit rule fired on a README.
  ['**/*.md', 'README.md', true],
  ['docs/**', 'docs/a/b.md', true],
  ['docs/**', 'docs', false],
  ['**/__snapshots__/*.snap', '__snapshots__/x.snap', true],
  ['**/__snapshots__/*.snap', 'a/b/__snapshots__/x.snap', true],
  ['jest.config.*', 'jest.config.mjs', true],
  ['jest.config.*', 'jest.config.ts.bak', true],
  ['packages/*/src/**', 'packages/core/src/a/b.ts', true],
  ['packages/*/src/**', 'packages/core/test/a.ts', false],
  // A dot in a pattern is a literal dot, not "any character".
  ['a.md', 'axmd', false],
];

export const probes = [
  {
    id: 'the-glob-dialect',
    name: 'one dialect for every pattern key, including the zero-segment rule',
    run() {
      for (const [pattern, path, want] of GLOB) {
        if (globToRegExp(pattern).test(path) !== want) {
          throw new ProbeFailure(
            `glob: ${pattern} against ${path} should be ${want} (compiled: ${globToRegExp(pattern)})`,
          );
        }
      }
    },
  },
  {
    id: 'baseline-zero-config',
    name: 'with no configuration at all, every tier-1 form is reached',
    run() {
      const c = cls({});
      expectForms(c, PLAIN, 'zero config');
      // The baseline also has to produce NO cannot-verify: a repository that
      // declared no lane must get no CANNOT VERIFY from the classifier, or the
      // gate is unadoptable on day one.
      for (const [path] of PLAIN) {
        if (c.cannotVerify(path)) {
          throw new ProbeFailure(`zero config: ${path} reads CANNOT VERIFY with no lane declared`);
        }
      }
    },
  },
  {
    id: 'agrees-with-corpus-a',
    name: "a path from the largest corpus classifies as that repository's own module does",
    run() { expectForms(cls(CORPUS_A_CONFIG), CORPUS_A, 'corpus A'); },
  },
  {
    id: 'agrees-with-corpus C',
    name: 'the four-lane corpus, including the helper its own gate could not place',
    run() { expectForms(cls(CORPUS_C_CONFIG), CORPUS_C, 'corpus C'); },
  },
  {
    id: 'agrees-with-corpus-d',
    name: 'a C# layout is expressible with no C# in the framework',
    run() {
      const c = cls(CORPUS_D_CONFIG);
      expectForms(c, CORPUS_D, 'corpus D');
      const r = c.classify('Assets/Tests/Core/SIM-001/S1_DeterminismTests.cs');
      if (r.specId !== 'SIM-001' || r.assertionId !== 'S1' || r.slug !== 'Determinism') {
        throw new ProbeFailure(
          `corpus D: the case pattern's named groups did not read through — ` +
          `specId=${r.specId} assertionId=${r.assertionId} slug=${r.slug}`,
        );
      }
    },
  },
  {
    id: 'a-path-that-is-not-a-path',
    name: 'an absolute, drive-qualified or escaping path is invalid, with the reason',
    run() {
      const c = cls({});
      for (const [path, needle] of INVALID) {
        const got = c.classify(path);
        if (got.form !== 'invalid') {
          throw new ProbeFailure(`${JSON.stringify(path)}: expected invalid, got ${got.form}`);
        }
        if (!String(got.reason).includes(needle)) {
          throw new ProbeFailure(
            `${JSON.stringify(path)}: the reason must mention ${JSON.stringify(needle)}, got "${got.reason}"`,
          );
        }
      }
    },
  },
  {
    id: 'impl-by-exclusion-and-declared',
    name: 'implementation is whichever definition the config asked for',
    run() {
      const loose = cls({});
      if (loose.implDefinition !== 'exclusion') throw new ProbeFailure('an empty impl list must read as exclusion');
      for (const [path, want] of [
        ['src/book.service.ts', true],
        ['src/book.service.spec.ts', false],     // guarded, never impl
        ['docs/specs/DEMO-1.md', false],         // neutral
        ['README.md', false],
        ['pnpm-lock.yaml', false],
        ['.github/workflows/ci.yml', false],
      ]) {
        if (loose.isImpl(path) !== want) {
          throw new ProbeFailure(`by exclusion: isImpl(${path}) should be ${want}`);
        }
      }
      const strict = cls({ testFiles: { impl: ['packages/*/src/**', 'apps/*/src/**'] } });
      if (strict.implDefinition !== 'declared') throw new ProbeFailure('a declared impl list must read as declared');
      for (const [path, want] of [
        ['packages/core/src/index.ts', true],
        ['apps/api/src/main.ts', true],
        ['tools/thing.mjs', false],              // the whole point: tools are not impl
        ['docs/specs/DEMO-1.md', false],
      ]) {
        if (strict.isImpl(path) !== want) {
          throw new ProbeFailure(`declared: isImpl(${path}) should be ${want}`);
        }
      }
    },
  },
  {
    id: 'a-lane-inside-a-lane',
    name: 'the deeper lane wins, so a nested tree is not judged by its parent',
    run() {
      const c = cls({
        ticketPrefixes: ['DEMO'],
        testFiles: {
          lanes: [
            { name: 'outer', dir: 'test', ext: ['.test.ts'], specDir: 'ticket', caseFile: 'free' },
            { name: 'inner', dir: 'test/e2e', ext: ['.spec.ts'], specDir: 'ticket', caseFile: 'free' },
          ],
        },
      });
      const inner = c.classify('test/e2e/DEMO-1/login.spec.ts');
      if (inner.form !== 'spec-test' || inner.lane !== 'inner') {
        throw new ProbeFailure(`the nested lane must win: got ${inner.form} in lane ${inner.lane}`);
      }
      // And the outer lane still refuses what its own runner would not collect.
      const wrong = c.classify('test/DEMO-1/login.spec.ts');
      if (wrong.form !== 'unclassified-test' || wrong.lane !== 'outer') {
        throw new ProbeFailure(`the outer lane must still judge its own tree: got ${wrong.form} in ${wrong.lane}`);
      }
    },
  },
  {
    id: 'a-misspelled-config-key-is-refused',
    name: 'a typo in a lane turns a check off silently, so it is an error',
    run() {
      for (const [raw, needle] of [
        [{ testFiles: { lanes: [{ name: 'a', dir: 'test', extensions: ['.ts'] }] } }, 'extensions'],
        [{ testFiles: { lanes: [{ name: 'a', dir: 'test/' }] } }, 'trailing slash'],
        [{ testFiles: { lanes: [{ name: 'a', dir: 'test/**' }] } }, 'looks like a glob'],
        [{ testFiles: { lanes: [{ name: 'a', dir: 't', specDir: 'tickets' }] } }, "must be 'ticket' or 'none'"],
        [{ testFiles: { lanes: [{ name: 'a', dir: 't', caseFilePattern: '(' }] } }, 'does not compile'],
        [{ testFiles: { test: ['*.test.ts'] } }, 'matched with endsWith'],
        [{ testFiles: { test: ['src/a.test.ts'] } }, 'matched with endsWith'],
        [{ testFiles: { test: [''] } }, 'non-empty suffix'],
        [{ testGuard: { deletionTrailers: ['nope'] } }, 'not in testGuard.trailers'],
        [{ testGuard: { trailers: [] } }, 'is empty'],
        [{ testGuard: { inertScope: 'everything' } }, "must be 'branch' or 'tree'"],
      ]) {
        let threw = null;
        try { validate(raw); } catch (err) { threw = err; }
        if (threw === null) throw new ProbeFailure(`${JSON.stringify(raw)} was accepted — it must be refused`);
        if (!String(threw.message).includes(needle)) {
          throw new ProbeFailure(
            `${JSON.stringify(raw)}: the refusal must mention ${JSON.stringify(needle)}, got "${threw.message}"`,
          );
        }
      }
    },
  },
];
