/**
 * config.mjs — the adapter seam, and the only place a repository's own shape is
 * allowed to enter a gate.
 *
 * Everything a gate needs to know about THIS repository lives in one file at
 * the repository root (`specgate.config.mjs`, or `.json` for a repo with no
 * module loader). A gate that reads a path, a ticket prefix, a section name or
 * a test directory from anywhere else is a gate that will have to be forked the
 * next time it is adopted — which is the mistake this framework exists to undo.
 *
 * Unknown keys are an ERROR, not a shrug: a typo in a config key silently turns
 * a check off, and a check that is off while its name is still in the table is
 * the failure mode that cost three gates several weeks of being dead.
 */

import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { resolveAdapter, AdapterError } from './adapters.mjs';
import { VOCABULARY } from './mutants.mjs';
import { resolveForge, ForgeError } from './forge.mjs';
import { resolveAgent, AuditError, DEFAULT_STOP_WORDS } from './audit.mjs';
import { resolveDigger, WaveError } from './wave.mjs';
// The CI buckets live with the thing that prices them, and are imported here
// rather than retyped: two lists of one vocabulary is the drift this
// repository keeps finding in other people's code.
import { BUCKETS } from './ci-cost.mjs';

/**
 * In order of preference. `.mjs` is always ESM whatever the repository's
 * `type`; `.js` follows the nearest package.json, so it is ESM in a
 * `"type": "module"` project and CommonJS in everything else; `.cjs` is always
 * CommonJS; `.json` is for a repository with no module loader at all. All four
 * are loaded with `import()`, which hands back `module.exports` as the default
 * export for the CommonJS ones — so a config can be written in whichever
 * dialect the repository already uses, and none of them needs a build step.
 */
export const CONFIG_NAMES = [
  'specgate.config.mjs',
  'specgate.config.js',
  'specgate.config.cjs',
  'specgate.config.json',
];

export const DEFAULTS = {
  /** Where the specs live, relative to the repository root. */
  specsDir: 'docs/specs',
  /** Ticket prefixes a spec id may use. `[]` means any `[A-Z]{2,10}-<n>`. */
  ticketPrefixes: [],
  /** Front-matter keys every spec must carry. An empty list means a corpus with
   *  no front matter at all, which is three of the four measured. */
  requireFrontMatter: ['id'],
  /** Where a spec's id comes from, in order of preference. `h1` reads
   *  `# SPEC: ACME-1000 — title`. */
  idSource: ['front-matter', 'h1', 'filename'],
  /** A section whose only content is one of these is deliberately empty, not
   *  unfinished. `- none` is the convention in the largest corpus. */
  noneMarkers: ['none', 'n/a', 'nothing', 'нет'],
  /** A statement or criterion still carrying one of these is a template nobody
   *  filled in. Measured against 3 220 real statements in four corpora: zero
   *  false positives. A bare `<placeholder>` rule was tried first and rejected
   *  — it hit 43 legitimate statements (`<active language>`, `<bookId,
   *  number>`). */
  placeholderMarkers: ['TODO', 'TBD', 'FIXME', 'XXX'],
  /** `## Headings` every spec must carry, by title. */
  requireSections: ['Statements', 'Acceptance criteria', 'Open questions'],
  /** The sections the three grammars are read from. Each role takes a title or
   *  a list of titles (any-of), because a repository may carry two conventions
   *  in one corpus. */
  sectionNames: {
    statements: 'Statements',
    acceptance: 'Acceptance criteria',
    questions: 'Open questions',
  },
  /** Fewer than this many statements is a ticket that was never hardened. */
  minStatements: 1,
  /** `per-spec`: ids restart at S1 in every file. `global-unique`: they do not
   *  — the only setting under which a test may cite a bare `S4` and be
   *  unambiguous. See docs/weak-spots.md, W3. */
  idScope: 'per-spec',
  /** Refuse a spec whose statement numbering has holes. */
  refuseGaps: true,
  /** Refuse a spec with an unanswered question (`SG13`) unless AT LEAST ONE
   *  acceptance criterion declares itself `blocked: Qn` — then the question is
   *  a note (`SG12`) and the spec is approvable while those criteria are not.
   *  This comment said "every statement that depends on it" and the gate does
   *  neither half of that: `claimedBlocks` is a SET built from the acceptance
   *  map, so the test is set membership, and it is criteria rather than
   *  statements. Found 2026-12-11 while writing docs/comparison.md, which
   *  rests on this rule being what the code does. */
  blockOnUnansweredQuestions: true,
  /** Require every acceptance criterion to name a statement or declare itself
   *  blocked. */
  requireAcMap: true,
  /** How strictly a criterion must be HOMED.
   *
   *  `statement` — it cites a statement, or its home column opens with one of
   *  `acRowHomeMarkers`. The rule a repository adopting this framework from the
   *  start should hold.
   *  `declared`  — any non-empty home counts, including a module path or a
   *  sentence. Measured on the largest corpus: 317 rows cite no statement, 294
   *  of them open with a marker and the rest name a module or a reason. Those
   *  are homed by a person's words, and a gate that calls them unhomed is
   *  reporting its own strictness as a defect — but the count is printed, never
   *  swallowed.
   */
  acRowHome: 'statement',
  /** The declarations that home a criterion with no statement. The vocabulary
   *  is not invented here: it is the one the largest corpus's own gate names in
   *  its failure message. */
  acRowHomeMarkers: ['blocked', 'deferred', 'out of scope'],
  /** Where a criterion's citation may resolve. `spec` — this file's statements
   *  only. `ticket` — also the statements of its sibling specs, the ones whose
   *  file name carries the same ticket id. The second is for a corpus that
   *  splits one ticket across files and cites across them. */
  citationScope: 'spec',
  /** `id-prefix` — the file name STARTS with the spec id (`ACME-430-fe.md`),
   *  which is how one ticket carries several specs. `exact` — the file is named
   *  for the id and nothing else. */
  fileNameRule: 'id-prefix',
  /** Files under specsDir that are not specs. */
  ignore: ['README.md', 'index.md', '_*.md'],
  /** docs-links: where not to look, and which documents to skip. `skipDirs`
   *  are directory NAMES at any depth; `ignore` are globs against the path
   *  relative to the root (`*` stops at a slash, `**` does not). */
  docsLinks: {
    // `.claude` is agent state, not the repository's prose: one measured repo
    // keeps 29 558 markdown files there against 474 under docs/, so a default
    // that reads it reports somebody's session transcripts as broken docs.
    skipDirs: [
      'node_modules', '.git', '.claude', 'dist', 'build', 'coverage',
      '.next', '.nx', 'tmp', '.tmp', 'scratchpad',
      // Where the reusable workflow checks the framework out when a repository
      // consumes the gates rather than containing them. Without it the link
      // gate reads the framework's own documents as if they were the adopter's.
      '.specgate',
    ],
    ignore: [],
  },
  /** board:check: the board lives in git, or it does not live here at all.
   *  `dir: null` means this repository has no board — the gate then says it
   *  cannot run, which is not the same as passing.
   *
   *  `columnFrom: 'folder'` is the shape that drifts (a card moved with `mv`
   *  and not edited makes the printed board lie) and the one the check exists
   *  for. `'front-matter'` is a flat board: the folder check is then vacuous
   *  and every other check still holds. */
  board: {
    dir: null,
    columns: [],
    columnFrom: 'folder',
    columnKey: 'column',
    idKey: 'id',
    dependsKey: 'depends_on',
    specKey: 'spec',
    specWaiverKey: 'spec_waiver',
    /** The first column from which a card must have a spec. `null` — never. */
    specFromColumn: null,
    /** The column under a work-in-progress limit, and the limit. */
    wipColumn: null,
    wipLimit: 1,
    /** `Ticket: <id>` trailers on this branch must name a card that exists.
     *  `null` — do not look at git at all. */
    ticketTrailer: null,
  },
  /** merge-check: the tree nobody has yet.
   *
   *  `spaces: 'auto'` discovers number spaces from FILE NAMES and needs no
   *  configuration — a directory of `0128_…`, `ADR-0026-…` or `TD-0207.md`
   *  files IS one. `registries` is the second tier, for a number claimed
   *  INSIDE a file, which cannot be guessed: `{ id, files, claim }` where
   *  `claim` is a regex with one group, matching the line that ALLOCATES the
   *  number rather than one that mentions it.
   *
   *  `notSpaces` excludes paths from DISCOVERY — a directory of numbered files
   *  that is not a sequence anybody allocates from, like a specs directory
   *  where one ticket carries several files. `ignore` excludes prose from the
   *  index and citation lanes. They are separate because the largest corpus
   *  needs the first for `docs/specs/**` and must NOT have the second there:
   *  eleven broken citations live in that directory.
   *
   *  `indexes` holds `'board'` — the cards a gate already parses, and the
   *  index that summarises them — and any number of declared record sets:
   *  `{ index, records, idFrom, idPattern, statusKey, statuses }`.
   *
   *  `base` is the branch this one would merge into. `null` looks for
   *  origin/main, origin/master, main, master, in that order, and says CANNOT
   *  RUN when there is none: a gate that compares a branch with itself and
   *  calls it checked is worse than no gate. */
  mergeCheck: {
    base: null,
    spaces: 'auto',
    minFiles: 3,
    registries: [],
    notSpaces: [],
    indexes: ['board'],
    citations: true,
    skipDirs: [
      'node_modules', '.git', '.claude', 'dist', 'build', 'coverage',
      '.next', '.nx', 'tmp', '.tmp', 'scratchpad', '.specgate',
    ],
    ignore: [],
  },
  /** What counts as a test, and of which kind. The whole vocabulary lives in
   *  packages/core/src/test-files.mjs; this is the repository's half of it.
   *
   *  TIER 1 is `test` and needs no configuration: a file whose name carries a
   *  test suffix is a test, in any JavaScript repository. TIER 2 is `lanes`,
   *  opt-in, and only inside a lane does an unplaceable path become CANNOT
   *  VERIFY. */
  testFiles: {
    /** Suffixes that make a file a test, anywhere in the tree. Suffixes, not
     *  globs: every JavaScript runner in the four measured repositories
     *  collects by one, and a `*.test.*` glob would also match a fixture
     *  called `fixtures/user.test.json`. */
    test: [
      '.test.js', '.test.jsx', '.test.mjs', '.test.cjs', '.test.ts', '.test.tsx',
      '.test.mts', '.test.cts',
      '.spec.js', '.spec.jsx', '.spec.mjs', '.spec.cjs', '.spec.ts', '.spec.tsx',
      '.spec.mts', '.spec.cts',
    ],
    /** Directory names that hold helpers rather than cases, at any depth.
     *
     *  The default is only the `__`-fenced names, which mean test machinery in
     *  JavaScript and nothing else. `fixtures/`, `support/` and `helpers/` are
     *  ordinary source directories in plenty of repositories, and a gate that
     *  demanded a declaration for ordinary source would be switched off in an
     *  afternoon — so those belong to a lane's own `supportDirs`, where the
     *  repository has said what the directory is for. */
    supportDirs: ['__mocks__', '__fixtures__', '__support__'],
    /** Globs (or bare basenames) for the files that decide WHICH TESTS RUN.
     *  Guarded, because narrowing an `include` throws tests out of the run
     *  without touching a single test file, and the run still says PASS.
     *
     *  Two files are deliberately NOT in the default although they can do
     *  exactly that: `tsconfig*.json` and `vite.config.*`. In a Vite app those
     *  govern the build as much as the test run and are edited for unrelated
     *  reasons every week. Add them — and add `vite.config.ts` if that is where
     *  your `test:` block lives — when the repository is ready to declare
     *  changes to them. */
    configFiles: [
      'jest.config.*', 'vitest.config.*', 'vitest.workspace.*', 'playwright.config.*',
      '.mocharc.*', 'ava.config.*', 'cypress.config.*', 'karma.conf.*',
      'web-test-runner.config.*',
    ],
    /** A stored assertion: `--update` rewrites it in bulk. */
    snapshots: ['**/__snapshots__/*.snap'],
    /** Implementation, defined POSITIVELY. Empty means by exclusion —
     *  anything not guarded and not `neutral`. Which definition was used is
     *  printed in the verdict; see test-files.mjs for why the positive one is
     *  better and the negative one is still the default. */
    impl: [],
    /** Not implementation and not a test: the files whose presence in a commit
     *  does not make it a mixed commit. Only read when `impl` is empty. */
    neutral: [
      '**/*.md', '**/*.mdx', 'docs/**', '.github/**',
      'pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'bun.lockb',
      'LICENSE', 'LICENSE.*', '*.lock',
    ],
    /** The spec-test jurisdictions. Each lane:
     *
     *    name            what the verdict calls it
     *    dir             the lane's root, repo-relative
     *    ext             the suffixes THIS lane's runner collects — not a
     *                    style preference, the collector: a `.tsx` under a
     *                    lane that collects `.test.ts` is a file that runs
     *                    nowhere, and this module says so instead of pretending
     *    specDir         'ticket' — cases sit in a `<TICKET>-<n>` directory;
     *                    'none'   — cases sit directly in `dir`
     *    caseFile        'S<n>_<slug>' or 'free'
     *    caseFilePattern a regex, when neither fits. Named groups `assertion`
     *                    and `slug` are read if present
     *    skeletonDir     spec-less fixtures, one level deep. null — none
     *    supportDirs     extra helper directory names, inside this lane only
     */
    lanes: [],
    /** Never classified, never walked. */
    ignore: ['node_modules/**', 'dist/**', 'build/**', 'coverage/**', '.git/**'],
  },
  /** red-check: every test file this branch ADDS must fail at the merge base.
   *
   *  `run` is the one thing a repository must supply, and it is the thin form
   *  of the runner adapter (backlog SG-B3): the command line that runs ONE test
   *  file, with `{file}` where the path goes. `null` is CANNOT RUN, never a
   *  pass — a gate that certifies nothing must not look green.
   *
   *  The pattern lists are the classifier's, and the ORDER they are consulted
   *  in is in red-check.mjs rather than here, because it is a rule and not a
   *  setting. What belongs here is the spelling: every runner words "no test
   *  ran" differently, and a spelling this gate does not know is CANNOT VERIFY
   *  rather than a guess. */
  redCheck: {
    run: null,
    /** How one test file is executed, as an ADAPTER rather than a bare command
     *  line: the id of a built-in (`node-test`, `vitest`, `jest`) or an object
     *  of your own. It carries what `run` and `runCase` carry plus the three
     *  things a command line cannot say — what the runner can ISOLATE, which
     *  report it PROMISES, and what it admits it cannot do (SG-B3,
     *  `src/adapters.mjs`).
     *
     *  Mutually exclusive with `run`: two sources for one invocation is the
     *  config shape where a gate runs the one nobody edited. */
    adapter: null,
    timeoutMs: 180_000,
    /** Directories symlinked into the base worktree instead of installed. */
    borrow: ['node_modules'],
    /** Error classes that mean an assertion was REACHED and failed. Everything
     *  else the runner names is a crash. Measured spellings: `node --test`
     *  prints `name: 'AssertionError'` in its TAP block, vitest and jest print
     *  the class at the head of the failure. */
    assertionClasses: ['AssertionError', 'JestAssertionError', 'ERR_ASSERTION'],
    /** Consulted FIRST, before the exit code: a runner handed a file it cannot
     *  find exits non-zero, which is indistinguishable from a red test by code
     *  alone (measured on `node --test`: a missing file exits 1). */
    noTests: [
      'No test files found',
      'No test suite found',
      'no tests found',
      'includes no tests',
      'Could not find.*matching',
      // `^# tests 0$` was here and is gone: TAP's trailer is read by the TAP
      // reader now (SG-B2), which reads the whole thing and can overrule a
      // text match that contradicts the numbers. A config list parsing a
      // runner's format one line at a time is a reader with no fixture.
    ],
    /** The environment was not there, so nothing was measured. Narrow on
     *  purpose: `relation "x" does not exist` means the BRANCH adds that table
     *  and is a legitimate crash-red. A source implementation's first version
     *  matched both and failed a correct branch closed. */
    environment: [
      'ECONNREFUSED', 'ENOTFOUND', 'getaddrinfo',
      'password authentication failed', 'Connection terminated',
      'database "[^"]+" does not exist', 'role "[^"]+" does not exist',
      'Cannot find module .*node_modules',
    ],
    /** The redness came from a HOOK — `beforeEach`, `beforeAll`, a setup file —
     *  and is therefore **cannot verify**, not red.
     *
     *  This is the third of the three defect classes recorded in W5: a
     *  `beforeEach` that failed on the schema is crash-red dressed as proof. A
     *  setup that cannot run is a broken harness, and whether the test would
     *  have failed is unknown.
     *
     *  Consulted BEFORE everything else, because a hook's error text can look
     *  like any other cause — measured on `node --test`, where a hook throwing
     *  `relation "orders" does not exist` prints `failureType: 'hookFailed'`
     *  next to an error the `hardCrash` list would otherwise have called a
     *  legitimate crash-red. */
    harness: [
      "failureType: 'hookFailed'",
      'TestHook\\.',
      'Error in before(All|Each)',
      'Error in after(All|Each)',
      'hook failed',
      'beforeAll hook',
      'beforeEach hook',
    ],
    /** The module RESOLVED and the thing inside it did not: the subject's home
     *  exists at the base, so the Given could have been built and the case
     *  could have failed on an assertion. That is W4's second half — this is
     *  crash-red with its own refusal, because it is the one kind of crash the
     *  author could usually have avoided. */
    symbol: [
      'does not provide an export named',
      'is not a function',
      'is not a constructor',
      'Cannot read propert(y|ies) of undefined',
      // `is not defined` is NOT here: a bare undefined identifier is a
      // ReferenceError about nothing in particular, and RC09's message claims
      // that a module resolved and a named thing inside it did not. Keeping
      // them together made that claim about a typo.
    ],
    /** The file could not reach an assertion at all. Consulted before anything
     *  that reads assertion text, because a runner echoes the failing line:
     *  `toBe(…)` appears in the output of a crash too. */
    hardCrash: [
      'ERR_MODULE_NOT_FOUND', 'Cannot find module', 'Failed to resolve import',
      'Cannot find package', 'Test suite failed to run',
      'relation "[^"]+" does not exist', 'schema "[^"]+" does not exist',
      'column "[^"]+" does not exist',
    ],
    /** Where the support files a single test may need come from. `dir` — what
     *  this branch added under that test's own directory, which the classifier
     *  calls support or a snapshot. A file that HOLDS CASES is never staged:
     *  a sibling test can manufacture the verdict of the file being measured. */
    supportFrom: 'dir',
    /** `green` at the base is excused only by a declaration naming the file. */
    exemptTrailer: 'red-check-exempt',
    /** `crash-red` is not proof on its own, PER FILE, and is declared the same
     *  way. Per file and not in aggregate: as an aggregate, one assertion-red
     *  file switched the rule off for every crash-red sibling, and a review
     *  drove exactly that through. */
    crashAcceptedTrailer: 'crash-red-accepted',
    minReason: 20,
    /** Refuse a branch that adds no test file at all. Off by default: plenty of
     *  branches are documentation. `--require-tests` turns it on for the run
     *  that is a test phase. */
    requireTests: false,
    /** The command that runs ONE CASE of one file, for the cases a branch adds
     *  to a test file that already existed. `null` — per-case measurement is
     *  off, and the gate says which files it therefore could not measure.
     *
     *  `{file}` is the path. `{case}` is the case's full name (its suites and
     *  its title joined by `caseSeparator`) and `{caseTitle}` is the title
     *  alone; both arrive **already regex-escaped and already shell-quoted**,
     *  so a template adds no quotes of its own — a case name comes out of
     *  somebody's source file, and a name carrying a quote would otherwise be
     *  a shell injection.
     *
     *    vitest / jest   `npx vitest run {file} -t {case}`
     *    node:test       `node --test --test-name-pattern={caseTitle} {file}`
     *    playwright      `npx playwright test {file} -g {case}`
     *
     *  A green per-case verdict is trusted only when the case's own name is in
     *  the output. MEASURED on `node --test`: a filter matching nothing exits
     *  **0** and prints `# tests 1 / # pass 1` — the suite wrapper counts as a
     *  passing test — so a filter that selected nothing is indistinguishable
     *  from a case that passed, by exit code AND by the counters. That would
     *  tell an author to delete a perfectly good test. */
    runCase: null,
    /** How a case's full name is built for `{case}`: the runners that filter on
     *  the whole name join the ancestors and the title with a space. */
    caseSeparator: ' ',
    /** The services a run may talk to, and what makes each one provably not
     *  the development one. `[]` — nothing declared, nothing checked, and the
     *  gate says so when the environment holds a connection string anyway.
     *
     *  Each entry: `{ name, env, ports, nameMatches, hosts?, notSameAs? }`.
     *  `ports` and `nameMatches` are REQUIRED, and that is the whole lesson of
     *  this key: the recorded failure was a guard that checked a test
     *  database's name and not its port, in a repository whose development
     *  Postgres is on 5433 because 5432 is taken. A name guard with a
     *  defaulted port protects the name of a database on the wrong machine. */
    services: [],
  },
  /** arch-check: the source tree agrees with the module model.
   *
   *  Two sources and one checker (Q1, 2026-11-26): `map` is the coarse
   *  navigation an agent reads whole, `passports` are the detail beside each
   *  module and are **authoritative**, because only their derivable half is
   *  regenerated from the code. Either alone is a usable adoption; neither is
   *  CANNOT RUN, because "no model" and "the model agrees" are different
   *  answers. A repository with no modules leaves both null. */
  architecture: {
    /** The coarse map: a path to `.yaml`, `.yml` or `.json`, or null. */
    map: null,
    /** The passport's filename beside each module directory, or null. */
    passports: null,
    /** Where modules live, relative to the root. Required by every check that
     *  reads the code rather than the model. */
    modulesDir: null,
    /** How a PACKAGE specifier names a module, as a regex with one capture
     *  group — `'^@acme/([a-z0-9-]+)$'`. Null means modules are only reached by
     *  path, which is the single-package shape. */
    packagePattern: null,
    /** What the model's fields are called, because a repository names them its
     *  own way and renaming a repository's file to suit a gate is the fork this
     *  framework exists to avoid. */
    keys: {
      modules: 'modules', name: 'name', dependsOn: 'dependsOn', exports: 'exports', layers: 'platform',
    },
    /** Entries every module directory must have. `{name}` is the module's own
     *  name, because a repository whose modules each hold `<name>.module.ts`
     *  cannot list them all — it would have to name every module in the
     *  config, which is the fork this seam exists to avoid. `[]` checks
     *  nothing. */
    requireFiles: [],
    /** What a module ROOT may hold, as names, `{name}` included. `[]` does not
     *  check — a list of nothing would refuse every file. */
    rootAllows: [],
    /** Paths that may depend on no module at all: a platform, a shared layer.
     *  Globs, matched against the importing file. */
    noModuleDeps: [],
    /** A module's public files, and the directory they may not re-export from.
     *  MEASURED in one source: the facade was linted and the wiring file was
     *  not, so the same leak stayed open through it. */
    publicFiles: [],
    mayNotReExport: [],
    /** The index whose exports a passport is checked against, relative to the
     *  module directory. The first one that exists is used. */
    indexFiles: ['index.ts', 'src/index.ts', 'index.mjs', 'src/index.mjs'],
    /** Extensions to scan for imports. */
    sourceExtensions: ['.ts', '.tsx', '.mts', '.js', '.mjs', '.jsx'],
    /** Paths not to scan: tests, build output, anything generated. Globs. */
    ignore: ['**/node_modules/**', '**/dist/**'],
    /** A declared edge no import uses: a stale model. `'note'` by default,
     *  because the usual cause is work in progress rather than a defect. */
    declaredUnused: 'note',
  },
  /** review-present: a non-author reviewed the code that is on the branch NOW.
   *
   *  The review itself does not run in CI — it is non-deterministic and a
   *  shallow single pass was measured missing real findings — so this gate is
   *  the deterministic half: an artifact exists, from somebody who is not the
   *  author, covering the files the branch changed. Where that artifact lives
   *  was decided on 2026-11-26 (SG-A11): a **PR comment** is the store and a
   *  **commit status** on the head SHA carries the verdict. */
  reviewPresent: {
    /** Where the pull request lives: the id of a built-in (`github`) or a forge
     *  object of your own. `null` is CANNOT RUN, not a pass — this gate cannot
     *  answer from the repository alone. */
    forge: null,
    /** The status context branch protection requires. The job that runs this
     *  gate must NOT be named the same thing: required checks are matched by
     *  bare name across BOTH namespaces, so a job by that name puts an
     *  always-green check run beside the red status of the same name. Measured
     *  in the source repository, and the workflow template says so too. */
    context: 'review-present',
    /** The marker name opening an artifact comment. Renamed per repository so
     *  two frameworks' artifacts in one thread cannot be confused. */
    marker: 'specgate-review',
    /** An artifact by the pull request's own author never counts. There is no
     *  reason to turn this off and it is a key only so that a repository with a
     *  bot author can say so deliberately. */
    requireNonAuthor: true,
    /** Does the artifact have to cover every file the branch changed?
     *
     *  `'files'` — yes, per file, by content hash: a push that touches one file
     *  leaves the rest reviewed (W9's fix, and the reason this gate carries a
     *  coverage list at all).
     *  `'head'` — the source copy's behaviour: the artifact names the head SHA
     *  and that is the whole check, so any push invalidates any review. Kept
     *  because it is what an adopter's existing artifacts look like. */
    coverage: 'files',
    /** Paths a review is not expected to cover, as globs. A lockfile churned
     *  by a tool is the case this exists for; everything else should be
     *  reviewed or declared. */
    coverageExempt: [],
    /** The severities a findings table may carry, lowest-first. Read only to
     *  say "3 blocker(s)" in the verdict — this gate does not judge findings
     *  and cannot. */
    severities: ['nit', 'should-fix', 'blocker'],
    /** How long the status description may be before it is cut. GitHub refuses
     *  one over 140 characters, which is a failure the source gate hit. */
    descriptionLimit: 140,
  },
  /** test-guard: a test is read-only once it exists, and a committed test runs. */
  testGuard: {
    /** The declaration vocabulary. The framework's own is in
     *  spec/verdicts.md; a repository with different words lists them here,
     *  and the first one is what the failure message offers. */
    trailers: ['spec-conflict', 'spec-change', 'test-fix', 'test-removed'],
    /** Which of those answer a CHANGE — a modification, a rename with an edit,
     *  a test this branch added and then bent. */
    changeTrailers: ['spec-conflict', 'spec-change', 'test-fix'],
    /** Which answer a DELETION. A deleted test is a statement nobody proves any
     *  more, so "the test was wrong about a detail" is not an answer to it.
     *
     *  Both lists are spelled out rather than derived from each other: a
     *  trailer that answers one shape and not the other cannot be inferred
     *  from a single list, and a gate guessing which declaration it will
     *  accept is a gate whose failure message is a guess too. Each must be a
     *  subset of `trailers`. */
    deletionTrailers: ['test-removed', 'spec-conflict', 'spec-change'],
    /** A blanket waiver label for the whole branch. `null` — none, which is
     *  fail-closed: one legitimate conflict otherwise disarms the gate for the
     *  rest of the branch's life (found by a review of the source copy that
     *  had branch-wide waiving). */
    label: null,
    /** Where CI puts the PR's labels, comma-separated. */
    labelsEnv: 'SPECGATE_LABELS',
    /** A declaration shorter than this is not a reason. */
    minReason: 20,
    /** Shape 2 — a test this branch ADDED and then changed.
     *
     *  'mixed-commit'      only when the later commit also touches
     *                      implementation. The test phase stays free to iterate
     *                      on its own work, which is the shape this pipeline
     *                      uses. Its honest limit: an implementation phase that
     *                      guts a spec in a SEPARATE test-only commit evades
     *                      it, and that is printed with the verdict.
     *  'any-later-commit'  any second commit touching the file. Stricter, and
     *                      it fails an ordinary tests-from-spec branch that
     *                      fixed its own typo. */
    addedThenBent: 'mixed-commit',
    /** A committed `.only` / `.skip` / `.todo` — a test that does not run.
     *
     *  'tree'   — judge every tracked test file. A `.only` left anywhere
     *  silences its file for everybody from then on, so the damage is in the
     *  tree's present state and not in who last touched it.
     *  'branch' — judge only the files this branch touched, and report the
     *  rest of the tree as a note.
     *
     *  'tree' is the default because the strict rule turned out to be the
     *  adoptable one. MEASURED 2026-11-25 across the four corpora: 1 235 test
     *  files, **zero** committed `.only`, `.skip` or `.todo` — including the
     *  one repository that has no such rule and no gate to enforce it
     *  (cross-checked with `git grep`). The hypothesis this setting was
     *  written for, a repository carrying fifty of them that could not adopt
     *  the gate on day one, is not what any measured repository looks like. */
    inertScope: 'tree',
    /** How many tree-wide findings to print when `inertScope` is 'branch'. */
    inertNoteLimit: 10,
  },
  /** test-cases: the call heads this repository's runner defines. The scanner's
   *  defaults cover jest, vitest, node:test and Playwright; a mocha repository
   *  declares `context` and `specify` as the heads they are, and they stop
   *  being watched.
   *
   *  A head NOT declared and seen anyway is reported and the file becomes
   *  CANNOT VERIFY — never counted as zero cases, because a head that exists
   *  in one runner is an undefined identifier in another, where the file throws
   *  at module scope and yields a collection failure instead of cases. */
  testCases: {
    suiteHeads: null,
    testHeads: null,
    watchHeads: null,
  },
  /** mutants (SG-D2): does the test that cites a statement NOTICE the defect?
   *
   *  `builtIn` is the catalogue in `core/src/mutants.mjs` — five kinds, each
   *  class syntax-preserving by construction. `classes` is where a repository
   *  names its own mechanisms (`runExclusiveJob(`, a tenant clause), which no
   *  catalogue can guess: `{ id, kind, find, replace, in, why }`.
   *
   *  `vocabulary` is how a statement's KIND is read from its own words, since
   *  no corpus carries a kind in the grammar. The report always names the word
   *  it matched, so a mis-classification is visible rather than silent.
   *
   *  `subjects` NARROWS the files following the relative imports reached — a
   *  glob matcher applied to them, nothing more. Empty means "take whatever
   *  the test-file classifier does not call a test". It cannot ADD a file, and
   *  this comment said it could: measured on 2026-12-09, a statement whose
   *  citing test imports nothing was unmeasurable with `subjects: ['src/**']`
   *  and `src/pay.mjs` right there, byte for byte the same verdict — while
   *  `['nothing/**']` turned a measurable statement into an unmeasurable one.
   *  A test that reaches its subject through a package name or a container is
   *  reported as `no-subject`, because choosing one of these globs' files for
   *  it would be a guess about what the test is about.
   *
   *  `failOnSurvivor` is false, which is the card's third bullet: a statement
   *  whose mutants nobody catches is REPORTED, not failed, until a repository
   *  has seen what its own suite does with them. */
  mutants: {
    builtIn: true,
    classes: [],
    vocabulary: VOCABULARY,
    hops: 2,
    subjects: [],
    ignore: [],
    maxPerClass: 2,
    maxPerStatement: 6,
    /** Wall clock for the whole run. One mutant is one test run, so the cost
     *  is the suite's own speed times the number of mutants — which is why
     *  this has a budget at all and why the report says what it skipped. */
    budgetSeconds: 120,
    failOnSurvivor: false,
  },
  /** citations (SG-D3): three questions a statement id cannot answer until it
   *  names its ticket.
   *
   *  [W3](../../../docs/weak-spots.md), measured on the largest corpus: 140 of
   *  220 distinct ids are defined by more than one spec, S1 by 148 of 161, and
   *  98% of statements carry an id another spec also uses. So a bare `S4` in a
   *  test cites 143 statements at once.
   *
   *  `scope` is the two-tier adoption. `'derived'` reads a citation's ticket
   *  from the citation, else its describe chain, else its file — and says which
   *  tier answered. `'qualified'` accepts only `TICKET/S4` and fails the rest,
   *  which is the tier to move to after `specgate citations --qualify --write`.
   *
   *  `presence` REPORTS by default, and that is not timidity: a test can
   *  exercise a statement perfectly without naming it, so an uncited statement
   *  is a gap in the record rather than proof that nothing covers it. On the
   *  largest corpus the lane reports 47% of statements, which is a conversation
   *  and not a build failure. */
  citations: {
    scope: 'derived',
    /** What an unresolved citation costs, SPLIT BY EVIDENCE.
     *
     *  `'qualified'` — a citation that NAMES its ticket and misses is a
     *  failure; one this gate scoped itself, from a describe chain or a file,
     *  is reported. Measured on the largest corpus: 18 against 77. The first
     *  number is a defect with no other reading — the author wrote the ticket
     *  and the id — and the second is a guess this gate made, in a corpus where
     *  35% of citations cannot be scoped at all.
     *  `'fail'` — any unresolved citation fails. The tier for a qualified
     *  corpus.
     *  `'report'` — none fail. */
    ownership: 'qualified',
    /** `'fail'` — a citation of a statement that no longer exists: the merge
     *  base had it, or the spec itself struck it out (`~~S128~~`). Somebody
     *  deleted the statement and left the test behind. Measured on the largest
     *  corpus: 44 of them, all withdrawals, invisible to every gate before
     *  this one.
     *
     *  `'off'` turns the lane off — not just the base read. Those citations
     *  then appear as an unresolved id instead, which is the same finding with
     *  a worse message. */
    orphans: 'fail',
    /** `'report'` — see above. `'fail'` once your corpus is qualified. */
    presence: 'report',
    /** How many findings per lane before the rest are counted instead of
     *  printed. A corpus gate that prints 4 000 lines is a corpus gate nobody
     *  reads; `--json` always carries all of them. */
    limit: 20,
  },
  /** audit (SG-D5): the branch's PROSE against the branch's code.
   *
   *  The one question here that no parser can answer — is this sentence about
   *  the code still true? — so the audit is a model, and
   *  [W7](../../../docs/weak-spots.md) is what that cost: 5 findings and 8 with
   *  zero overlap on one tree, a correct finding at the wrong file and line,
   *  and a green CI check on a commit with three real contradictions.
   *
   *  None of these keys makes a model deterministic; nothing can. `runs`
   *  samples it, the artifact carries the agreement, and every quote is checked
   *  against the file rather than believed. The verdict is not this command's
   *  exit status — it is the artifact, read by `audit-present`.
   *
   *  `agent: null` is CANNOT RUN, not a pass: an audit nobody ran must not look
   *  like an audit that found nothing. */
  audit: {
    /** The agent: the id of a built-in (`claude`) or an object of your own with
     *  a `run` command line that reads a prompt on stdin. */
    agent: null,
    /** How many times it is sampled. Two is the lowest number that can show a
     *  disagreement at all, which is the measurement W7 is made of; one run is
     *  allowed and the artifact says it could not measure its own spread. */
    runs: 2,
    /** What counts as prose — the files whose claims about the code are
     *  audited. Markdown everywhere by default, because a repository that keeps
     *  its records in `docs/` and its module contracts in `AGENTS.md` files
     *  should not have to say so. */
    prose: ['**/*.md'],
    /** Prose that is generated, vendored or not anybody's claim: a changelog,
     *  a licence, node_modules. */
    proseIgnore: ['**/node_modules/**', 'CHANGELOG.md', 'LICENSE.md'],
    /** How a changed path names the AREA it belongs to: patterns with exactly
     *  one capture group, which is the area's name. It is what finds the
     *  untouched record this branch silently invalidated — the case
     *  diff-scoped review cannot see, and the reason the audit earns its keep.
     *
     *  Empty falls back to the basename of each changed file, which needs no
     *  configuration and is right more often than it looks. */
    areaFrom: [],
    /** Basenames too common to be an area name. Each of these is a real file in
     *  this framework's own packages. */
    stopWords: DEFAULT_STOP_WORDS,
    /** How many prose files one audit may read. The source's own cap, kept: the
     *  corpus is the cost, and a branch that touches forty records needs a
     *  conversation rather than a bigger prompt. What is dropped is NAMED. */
    maxCorpus: 24,
    /** The marker opening an artifact comment, and the status context the gate
     *  writes. Both are renamed per repository for the same reason the review's
     *  are: two frameworks' artifacts in one thread must not be confusable. */
    marker: 'specgate-audit',
    context: 'audit-present',
    /** Where the pull request lives. `null` falls back to
     *  `reviewPresent.forge`: one pull request has one forge, and naming it
     *  twice is two things to keep in step. */
    forge: null,
    /** The default base. The audit is about what this BRANCH claims, so it
     *  needs the branch's own diff. */
    base: 'origin/main',
    /** Wall clock for one agent run. An audit that hangs must not hang a
     *  pre-PR routine for ever. */
    timeoutSeconds: 600,
    /** Appended to the prompt verbatim, for a repository with a rule of its own
     *  about what counts as a claim. Everything else in the prompt is the
     *  contract the parser reads, so it is not configurable. */
    promptExtra: null,
  },
  /** ready: the one command that runs the others.
   *
   *  `steps: null` — every ported gate, in the canonical order, with the ones
   *  that read the working tree marked `quick`. That is the zero-config
   *  umbrella and most repositories need nothing else.
   *
   *  A declared list may hold two kinds of step, which is what the four source
   *  repositories were really disagreeing about:
   *
   *    { gate: 'spec-gate', args: ['--touched'], quick: true }
   *    { name: 'lint', run: 'npm run lint', quick: true }
   *
   *  A **gate** has a machine verdict, so its status comes from its exit code
   *  AND its own `--json`. A **command** has only an exit status, and the block
   *  marks it so nobody reads a command's zero as a gate's verdict. One ordered
   *  list holds both, cheapest first.
   *
   *  `gate-probes` is moved to the front whatever the order says. That is the
   *  umbrella's one opinion and it is declared: a gate set nobody checked makes
   *  every verdict under it meaningless, so it must not be a step somebody puts
   *  last by accident. */
  ready: {
    steps: null,
    /** A file, relative to the root, that gains one JSON line per run: the
     *  head, the verdict, and each step's verdict and duration. `null` — no
     *  ledger, because a gate that writes into somebody's repository without
     *  being asked is a gate they turn off. */
    ledger: null,
    /** The run fingerprint (SG-D7, weak spot W11): what the machine was doing
     *  while the verdict was formed, so a verdict can be disqualified instead
     *  of believed.
     *
     *  Every limit is a measurement rather than a feeling — the reasoning is in
     *  `core/src/fingerprint.mjs`. `disqualify: false` keeps the record and
     *  makes every reason a note, for a repository that wants the evidence
     *  without the refusal. */
    fingerprint: {
      disqualify: true,
      /** Time no step accounts for: the host slept, or the run was starved.
       *  BOTH a ratio and an absolute, so a 200 ms run is never disqualified
       *  over a rounding error. */
      unaccountedRatio: 0.25,
      unaccountedMs: 60_000,
      /** Load average per CPU. Above this is a NOTE and never a refusal: a CI
       *  runner is often loaded, and a run that PASSED at load 3 is a fine run.
       *  Its job is to answer "defect or machine?" from the record. */
      loadPerCpu: 2,
      /** A lane against its own median in the ledger, and how many recorded
       *  runs are needed before that median means anything. */
      outlierFactor: 10,
      historyMinimum: 5,
    },
    /** Does a lane's failure REPRODUCE when the failing unit is run alone?
     *  (SG-E9, weak spot W11.) The fingerprint above reads the machine; this
     *  reads the failure. A unit that fails alone is a defect; one that passes
     *  alone failed in company, which is not a pass and not a defect — it is a
     *  verdict nobody can read.
     *
     *  Opt-in PER LANE, with `rerun` on the step, because a re-run costs a
     *  second run on the worst day. These are the shared budget: at most
     *  `maxUnits` units and `maxMs` of wall clock across the whole run.
     *  `maxUnits: 0` keeps every declaration and asks nothing, which is how a
     *  repository turns it off without deleting what it declared. */
    rerun: {
      maxUnits: 3,
      maxMs: 120_000,
    },
    /** How long one step may take. */
    timeoutMs: 600_000,
  },
  /** gate-change: which files ARE the gates, and how a branch declares that it
   *  is editing them.
   *
   *  `paths` are GLOBS, not git pathspecs — `*` stops at a slash, `**` does
   *  not — and the gate turns each into `:(glob)` itself. That is not a
   *  flourish: in a default git pathspec `*` crosses slashes, so the
   *  `scripts/*.ts` one source repository watches matches 18 files instead of
   *  12, six of them a migrator's fixtures. The label then gets demanded for
   *  test data, and a label demanded for nothing is a label people learn to
   *  apply without reading. `except` carves globs back out, for exactly that
   *  case.
   *
   *  `paths: []` means the gate CANNOT RUN. A list of nothing would otherwise
   *  be a gate that passes every branch — the failure mode this framework was
   *  built to end. */
  gateChange: {
    paths: [],
    except: [],
    /** The PR label that declares the decision where a reviewer sees it. */
    label: 'gate-change',
    /** Where CI puts the PR's labels, comma-separated. */
    labelsEnv: 'SPECGATE_LABELS',
    /** The commit trailer that declares the same decision locally — and
     *  permanently. A label can be peeled off after the merge and the record is
     *  gone; a trailer is in the history for good. `null` — label only. */
    trailer: 'Gate-change',
  },

  /**
   * The wave harness (`specgate wave`), which is not a gate: three of its
   * phases cost money and one of them runs agents in a loop, unattended.
   * Nothing here has a default that would let a wave run by accident —
   * `digger` and `hard` are both null, and a wave refuses without them.
   */
  wave: {
    /** Where the map, the metric sheet and the written network live. NOT the
     *  specs directory: a `.metrics.md` under `specsDir` would be read by
     *  spec-gate as a spec with no statements in it. */
    dir: 'docs/waves',
    /** The agent that digs: the id of a built-in (`claude`) or an object of
     *  your own, with the same shape the audit's agent has. `null` is the
     *  default and a wave refuses — the digger is the thing being measured, so
     *  there is nothing worth guessing. */
    digger: null,
    /** A cheap command that says whether the digger could run AT ALL, asked
     *  before a single clone is made. The source recorded an expired CLI login
     *  killing four diggers in six seconds after their clones and inboxes
     *  existed. `null` skips the question and keeps the lesson. */
    diggerCheck: null,
    /** The ceiling on what every wave in the store may spend in one calendar
     *  month (UTC), charged across tickets and waves alike. `null` is the
     *  default and `dig` refuses: the per-wave cap in the map is written by
     *  whoever runs the wave, so twelve waves on a Friday are twelve caps and
     *  no ceiling at all. It lives HERE, in the committed config, because that
     *  makes raising it a diff somebody reviews rather than a flag somebody
     *  passes. */
    usdPerMonth: null,
    /** Extra environment variable NAMES — never values — whose contents are
     *  taken out of the run logs the harness writes. The well-known ones are
     *  built in (`SECRET_NAMES`), and the shapes catch a key whose variable
     *  nobody here has heard of; this is for a company whose own name for it
     *  is neither. */
    secretEnv: [],
    /** The hard checks every tunnel must still pass: `[{id, run, severity}]`.
     *  They are what makes `blocked` possible, and the third negative control
     *  breaks one of them — so a wave with none of them cannot be measured and
     *  `checks` refuses. They are deliberately NOT called lights: `specgate
     *  lights` already means the lane table, and one word with two meanings in
     *  one CLI teaches a reader the wrong one. */
    hard: [],
    /** The files a digger may never change. `null` derives them (the specs
     *  directory, this directory, the manifests, the lock files, the CI
     *  directory, this config), and a map may ADD to the set. Every path the
     *  repository's own test classifier calls a test is in it whatever this
     *  says: the public check is a test file, and protecting it IS the method. */
    nonProduct: null,
    /** What counts as generated for the cost reader: a file whose lines are
     *  nobody's work. A lock file is ten thousand lines and would dominate
     *  every median in the network. */
    generated: [
      '**/package-lock.json', '**/pnpm-lock.yaml', '**/yarn.lock', '**/dist/**', '**/build/**',
      '**/*.min.js', '**/*.snap', '**/*.map',
    ],
    /** The twin's file name in the sensor store and in the tree: `<Sid>` plus
     *  this. It carries the repository's test suffix because the twin is run by
     *  the repository's own runner, which collects by suffix. */
    twinSuffix: '.twin.test.js',
    /** The git author name a digger commits under, which is half the taint
     *  test: `{k}` is the tunnel's number. */
    authorPrefix: 'wave-digger-{k}',
    /** How many sugars must name a fork. A sugar with no fork has nothing to
     *  disagree about. */
    minForks: 2,
    /** Appended to every digger's brief verbatim, for a repository with house
     *  rules an agent has to know. Everything else in the brief is the
     *  contract the sensor enforces, so it is not configurable. */
    briefExtra: null,
  },
  /** release-check: the version number as a promise somebody can read back.
   *
   *  Two halves. The changelog half is about THIS repository — its entries,
   *  their order, and whether a dated one has a tag — and any repository can
   *  use it. The ledger half is about the copy of the gates you are running,
   *  and it runs either way. */
  releases: {
    /** The changelog, relative to the root. `null` turns that half off and the
     *  gate says so; a path that does not exist is CANNOT RUN, because
     *  "nothing to check" and "nothing was checked" are different answers. */
    changelog: null,
    /** The manifest whose `version` the newest entry must match. */
    manifest: 'package.json',
    /** What a release tag looks like: `v0.3.0`. */
    tagPrefix: 'v',
    /** The rule ledger, relative to the root — `ruleLedger` and not `ledger`
     *  because `ready.ledger` is the JSONL of RUNS, and two keys called
     *  `ledger` in one config is one word doing two jobs. `null` is the SHIPPED
     *  one (`packages/core/rules.json`), which is the answer for every
     *  repository that installed the gates rather than wrote them. A path is
     *  how this gate gets probed at all: a tool nobody can point at a fixture
     *  is a tool nobody can probe (SG-E4's lesson, one card later). */
    ruleLedger: null,
    /** True only in the repository that SHIPS the gates: then the ledger's
     *  `since` values are checked against this changelog, and a rule that
     *  hardens in this version must be named in its entry. Everywhere else
     *  the changelog is the adopter's own and says nothing about the gates. */
    framework: false,
  },
  /** predictions (SG-D10, weak spot W13): the reviewer's model, run as a check.
   *
   *  `paths` are the globs where being wrong is expensive — money, rights,
   *  deletion, migrations. A branch that touches one of them and carries no
   *  prediction in its review is refused; everywhere else this gate asks
   *  nothing. `[]` is the shipped default and means the gate reports on the
   *  predictions it is given and requires none, which is the adoptable tier:
   *  requiring one on day one would be a quota, and a quota is met with
   *  restatements.
   *
   *  HOW MANY, and on which paths, is a judgement about a team rather than a
   *  measurement — the cost falls on the reviewer, who is the scarcest person
   *  in the flow. The card leaves it open on purpose. */
  predictions: {
    paths: [],
  },
  /** `plan` — the checklist an author is handed BEFORE the first statement.
   *
   *  It exists because of a measurement that killed something larger. A
   *  back-test over the largest corpus, pre-registered before the sample was
   *  read, asked how many of the things the pipeline missed and fixed later
   *  were FORKS — two defensible implementations, both satisfying every stated
   *  criterion. The answer was **3 of 37 evidenced items**, 0.081, under the
   *  0.10 that the pre-registration set as the threshold for building a
   *  design-time digger swarm at all; and all three had been RECORDED at the
   *  time, as decision records or ledger rows. So noticing was never the
   *  scarce step. What an author lacks at the moment they open a ticket is the
   *  constraint set that already exists, in files, unread: what this module
   *  declares it depends on, who declares it back, which decision still
   *  governs the area, and what is already owed there.
   *
   *  No model is involved. Every line this gate prints is a lookup, which is
   *  the whole difference between it and the thing it replaced.
   *
   *  `decisionsDir` and `debtDir` are null until a repository points them
   *  somewhere; the modules come from `architecture.passports`, the strict
   *  tier, because that is what declares a module in every corpus measured —
   *  a map with no module list is a usable adoption and this gate says so
   *  rather than reading one half of a model.
   *
   *  `recordIdPattern` captures a record's own id FROM ITS FILENAME. Two files
   *  in one directory capturing the same id make every reference by that id
   *  ambiguous, which is `PL04` — and not a hypothetical: measured on
   *  2026-12-11, five of forty decision records in the largest corpus share a
   *  number with another file, and thirty-one ledger ids name more than one
   *  row. The number is handed out on a branch and collides at merge; the slug
   *  is the identity. */
  plan: {
    decisionsDir: null,
    debtDir: null,
    /** A record whose status line matches one of these is no longer in force,
     *  so an author told to read it would be reading a reversed decision. */
    supersededMarkers: ['supersed', 'replaced by', 'withdrawn', 'rejected'],
    /** A ledger row whose status line matches one of these is still owed. */
    openMarkers: ['open'],
    /** The id a record claims, captured from its filename. */
    recordIdPattern: '^([A-Za-z]+-\\d+)',
    /** A module name shorter than this is not looked for in prose: on two
     *  corpora a three-letter name matched a word in half the records. */
    minNameLength: 4,
  },
  /** The rule ledger's one knob, and it only turns one way.
   *
   *  `harden` makes a rule that is still a note fail NOW, which is how a
   *  repository finds out what the next minor will cost it before taking it.
   *  There is deliberately no key that softens a failure into a note: a gate
   *  you can quietly switch off is not a gate, and a promise enforced by the
   *  SHAPE of the config is the only kind nobody can break by reading the
   *  docs differently. */
  rules: {
    harden: [],
  },
};

/**
 * Every closed set of values this config allows, declared ONCE.
 *
 * The validator reads them and so does the JSON schema generator, which is the
 * only way those two cannot drift: a schema written by hand beside a validator
 * is two answers to "what may this key be", and the one people edit against is
 * the one that is wrong.
 *
 * Keyed by the config path, dots and all, because that is what the generator
 * walks and what a reader greps for.
 */
export const ENUMS = Object.freeze({
  'ready.steps[].when': BUCKETS,
  idSource: ['front-matter', 'h1', 'filename'],
  acRowHome: ['statement', 'declared'],
  citationScope: ['spec', 'ticket'],
  fileNameRule: ['exact', 'id-prefix'],
  idScope: ['per-spec', 'global-unique'],
  'board.columnFrom': ['folder', 'front-matter'],
  'testFiles.lanes[].specDir': ['ticket', 'none'],
  'testFiles.lanes[].caseFile': ['S<n>_<slug>', 'free'],
  'testGuard.addedThenBent': ['mixed-commit', 'any-later-commit'],
  'testGuard.inertScope': ['branch', 'tree'],
  'redCheck.supportFrom': ['dir', 'none'],
  'reviewPresent.coverage': ['files', 'head'],
  'citations.scope': ['derived', 'qualified'],
  'architecture.declaredUnused': ['note', 'fail'],
});

const ARRAY_KEYS = new Set(['ticketPrefixes', 'requireFrontMatter', 'requireSections', 'ignore', 'idSource', 'noneMarkers', 'placeholderMarkers', 'acRowHomeMarkers']);

export class ConfigError extends Error {}

export async function findConfig(startDir = process.cwd()) {
  let dir = resolve(startDir);
  for (;;) {
    for (const name of CONFIG_NAMES) {
      const candidate = join(dir, name);
      if (existsSync(candidate)) return candidate;
    }
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

export async function loadConfig({ startDir = process.cwd(), path = null } = {}) {
  const file = path ? resolve(path) : await findConfig(startDir);
  // A `--config` that is not there used to reach `import()` and come back as
  // ERR_MODULE_NOT_FOUND: an uncaught crash, exit 1, a stack trace, and a
  // reader who reads "fail" where the truth is "this gate never ran". Found by
  // a test-guard probe, and it was in every gate.
  if (file !== null && !existsSync(file)) {
    throw new ConfigError(
      `${file}: no such file. It was named with --config, so there is no search upwards from ` +
      'here — a config quietly swapped for another one answers a different question.',
    );
  }
  if (file === null) {
    throw new ConfigError(
      `no ${CONFIG_NAMES[0]} found in ${resolve(startDir)} or any parent directory — ` +
      'run `specgate init` to write one',
    );
  }
  let raw;
  if (file.endsWith('.json')) {
    raw = JSON.parse(await readFile(file, 'utf8'));
  } else {
    const mod = await import(pathToFileURL(file).href);
    raw = mod.default ?? mod.config ?? mod;
  }
  return { ...validate(raw, file), configFile: file, root: dirname(file) };
}

export function validate(raw, file = '<config>') {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ConfigError(`${file}: the config must export a plain object`);
  }
  const unknown = Object.keys(raw).filter(
    (k) => !Object.prototype.hasOwnProperty.call(DEFAULTS, k) && k !== 'gates',
  );
  if (unknown.length > 0) {
    throw new ConfigError(
      `${file}: unknown key${unknown.length > 1 ? 's' : ''} ${unknown.join(', ')} — ` +
      `a misspelled key turns a check off silently, so it is refused. Known keys: ` +
      `${Object.keys(DEFAULTS).join(', ')}`,
    );
  }
  const merged = { ...DEFAULTS, ...raw };
  merged.sectionNames = { ...DEFAULTS.sectionNames, ...(raw.sectionNames ?? {}) };
  merged.docsLinks = { ...DEFAULTS.docsLinks, ...(raw.docsLinks ?? {}) };
  merged.board = { ...DEFAULTS.board, ...(raw.board ?? {}) };
  merged.gateChange = { ...DEFAULTS.gateChange, ...(raw.gateChange ?? {}) };
  merged.testFiles = { ...DEFAULTS.testFiles, ...(raw.testFiles ?? {}) };
  merged.testGuard = { ...DEFAULTS.testGuard, ...(raw.testGuard ?? {}) };
  merged.testCases = { ...DEFAULTS.testCases, ...(raw.testCases ?? {}) };
  merged.redCheck = { ...DEFAULTS.redCheck, ...(raw.redCheck ?? {}) };
  merged.architecture = {
    ...DEFAULTS.architecture, ...(raw.architecture ?? {}),
    keys: { ...DEFAULTS.architecture.keys, ...(raw.architecture?.keys ?? {}) },
  };
  merged.plan = { ...DEFAULTS.plan, ...(raw.plan ?? {}) };
  merged.reviewPresent = { ...DEFAULTS.reviewPresent, ...(raw.reviewPresent ?? {}) };
  merged.mergeCheck = { ...DEFAULTS.mergeCheck, ...(raw.mergeCheck ?? {}) };
  merged.audit = { ...DEFAULTS.audit, ...(raw.audit ?? {}) };
  merged.citations = { ...DEFAULTS.citations, ...(raw.citations ?? {}) };
  merged.wave = { ...DEFAULTS.wave, ...(raw.wave ?? {}) };
  merged.releases = { ...DEFAULTS.releases, ...(raw.releases ?? {}) };
  merged.predictions = { ...DEFAULTS.predictions, ...(raw.predictions ?? {}) };
  merged.rules = { ...DEFAULTS.rules, ...(raw.rules ?? {}) };
  merged.mutants = {
    ...DEFAULTS.mutants, ...(raw.mutants ?? {}),
    vocabulary: { ...DEFAULTS.mutants.vocabulary, ...(raw.mutants?.vocabulary ?? {}) },
  };
  merged.ready = {
    ...DEFAULTS.ready, ...(raw.ready ?? {}),
    fingerprint: { ...DEFAULTS.ready.fingerprint, ...(raw.ready?.fingerprint ?? {}) },
  };
  for (const [section, keys] of [
    ['docsLinks', ['skipDirs', 'ignore']],
    ['board', ['columns']],
    ['gateChange', ['paths', 'except']],
    ['testFiles', ['test', 'supportDirs', 'configFiles', 'snapshots', 'impl', 'neutral', 'lanes', 'ignore']],
    ['testGuard', ['trailers', 'changeTrailers', 'deletionTrailers']],
    ['redCheck', ['borrow', 'assertionClasses', 'noTests', 'environment', 'harness', 'symbol', 'hardCrash', 'services']],
    ['reviewPresent', ['coverageExempt', 'severities']],
    ['mergeCheck', ['registries', 'indexes', 'skipDirs', 'ignore', 'notSpaces']],
    ['mutants', ['classes', 'subjects', 'ignore']],
    ['audit', ['prose', 'proseIgnore', 'areaFrom', 'stopWords']],
    ['architecture', ['requireFiles', 'rootAllows', 'noModuleDeps', 'publicFiles', 'mayNotReExport', 'indexFiles', 'sourceExtensions', 'ignore']],
    ['plan', ['supersededMarkers', 'openMarkers']],
  ]) {
    for (const key of keys) {
      if (!Array.isArray(merged[section][key])) {
        throw new ConfigError(`${file}: ${section}.${key} must be an array`);
      }
    }
    const unknownSub = Object.keys(merged[section]).filter(
      (k) => !Object.prototype.hasOwnProperty.call(DEFAULTS[section], k),
    );
    if (unknownSub.length > 0) {
      throw new ConfigError(
        `${file}: unknown ${section} key${unknownSub.length > 1 ? 's' : ''} ${unknownSub.join(', ')} — ` +
        `known: ${Object.keys(DEFAULTS[section]).join(', ')}`,
      );
    }
  }
  // One matching dialect, enforced. A pathspec carrying its own magic would
  // decide its own semantics, and then the answer to "does `*` cross a slash"
  // would depend on which entry you read.
  for (const key of ['paths', 'except']) {
    for (const p of merged.gateChange[key]) {
      if (typeof p !== 'string' || p.trim() === '') {
        throw new ConfigError(`${file}: every gateChange.${key} entry must be a non-empty glob`);
      }
      if (p.startsWith(':')) {
        throw new ConfigError(
          `${file}: gateChange.${key} entry '${p}' carries git pathspec magic. These are plain ` +
          "globs (`*` stops at a slash, `**` does not); the gate adds `:(glob)` itself, and " +
          'exclusions go in gateChange.except.',
        );
      }
    }
  }
  validateTestFiles(merged, file);
  validateTestGuard(merged, file);
  validateRedCheck(merged, file);
  validateArchitecture(merged, file);
  validateReviewPresent(merged, file);
  validateAudit(merged, file);
  validateCitations(merged, file);
  validateWave(merged, file);
  validateReady(merged, file);
  validateReleases(merged, file);
  validatePredictions(merged, file);
  for (const key of ['suiteHeads', 'testHeads', 'watchHeads']) {
    const value = merged.testCases[key];
    if (value === null) continue;
    if (!Array.isArray(value) || value.some((h) => typeof h !== 'string' || h.trim() === '')) {
      throw new ConfigError(`${file}: testCases.${key} must be a list of call heads, or null for the default`);
    }
  }
  for (const key of ['hops', 'maxPerClass', 'maxPerStatement', 'budgetSeconds']) {
    if (!Number.isInteger(merged.mutants[key]) || merged.mutants[key] < 1) {
      throw new ConfigError(`${file}: mutants.${key} must be a positive integer`);
    }
  }
  if (!['auto', 'off'].includes(merged.mergeCheck.spaces)) {
    throw new ConfigError(
      `${file}: mergeCheck.spaces must be 'auto' (discover number spaces from file names) `
      + "or 'off'",
    );
  }
  if (!Number.isInteger(merged.mergeCheck.minFiles) || merged.mergeCheck.minFiles < 2) {
    throw new ConfigError(
      `${file}: mergeCheck.minFiles must be an integer of at least 2 — a single numbered file `
      + 'is not a sequence anybody allocates from',
    );
  }
  if (!ENUMS['board.columnFrom'].includes(merged.board.columnFrom)) {
    throw new ConfigError(`${file}: board.columnFrom must be 'folder' or 'front-matter'`);
  }
  if (merged.board.dir !== null && merged.board.columns.length === 0) {
    throw new ConfigError(`${file}: board.dir is set, so board.columns must name the columns`);
  }
  for (const [key, label] of [['specFromColumn', 'specFromColumn'], ['wipColumn', 'wipColumn']]) {
    const value = merged.board[key];
    if (value !== null && !merged.board.columns.includes(value)) {
      throw new ConfigError(
        `${file}: board.${label} is '${value}', which is not one of board.columns ` +
        `(${merged.board.columns.join(', ')})`,
      );
    }
  }
  for (const key of ARRAY_KEYS) {
    if (!Array.isArray(merged[key])) {
      throw new ConfigError(`${file}: ${key} must be an array`);
    }
  }
  for (const src of merged.idSource) {
    if (!ENUMS['idSource'].includes(src)) {
      throw new ConfigError(
        `${file}: idSource may only contain 'front-matter', 'h1' or 'filename' (got '${src}')`,
      );
    }
  }
  if (merged.idSource.length === 0) {
    throw new ConfigError(`${file}: idSource must name at least one source`);
  }
  if (!ENUMS['acRowHome'].includes(merged.acRowHome)) {
    throw new ConfigError(`${file}: acRowHome must be 'statement' or 'declared'`);
  }
  if (!ENUMS['citationScope'].includes(merged.citationScope)) {
    throw new ConfigError(`${file}: citationScope must be 'spec' or 'ticket'`);
  }
  if (!ENUMS['fileNameRule'].includes(merged.fileNameRule)) {
    throw new ConfigError(`${file}: fileNameRule must be 'exact' or 'id-prefix'`);
  }
  if (!ENUMS['idScope'].includes(merged.idScope)) {
    throw new ConfigError(`${file}: idScope must be 'per-spec' or 'global-unique'`);
  }
  if (!Number.isInteger(merged.minStatements) || merged.minStatements < 0) {
    throw new ConfigError(`${file}: minStatements must be a non-negative integer`);
  }
  // A required section that no grammar reads is a typo with a silent cost: the
  // gate would demand `## Statments` and find the statements nowhere.
  for (const [role, title] of Object.entries(merged.sectionNames)) {
    const titles = Array.isArray(title) ? title : [title];
    if (titles.length === 0 || titles.some((x) => typeof x !== 'string' || x.trim() === '')) {
      throw new ConfigError(
        `${file}: sectionNames.${role} must be a non-empty title, or a list of titles`,
      );
    }
  }
  for (const entry of merged.requireSections) {
    const titles = Array.isArray(entry) ? entry : [entry];
    if (titles.length === 0 || titles.some((x) => typeof x !== 'string' || x.trim() === '')) {
      throw new ConfigError(
        `${file}: every requireSections entry must be a title, or a list of titles (any-of)`,
      );
    }
  }
  return merged;
}

/** Inside a declared lane, these directory names are test machinery and
 *  nothing else — the repository said what the tree is for. Outside a lane the
 *  same names are ordinary source, which is why `testFiles.supportDirs` keeps
 *  only the `__`-fenced ones. */
const LANE_SUPPORT_DIRS = ['support', 'fixtures', 'helpers', 'Support', 'Fixtures', 'Helpers'];

const LANE_DEFAULTS = {
  name: null,
  dir: null,
  ext: ['.test.ts'],
  specDir: 'ticket',
  caseFile: 'free',
  caseFilePattern: null,
  skeletonDir: null,
  supportDirs: LANE_SUPPORT_DIRS,
};

function validateTestFiles(merged, file) {
  const tf = merged.testFiles;
  for (const suffix of tf.test) {
    // A SUFFIX, not a glob and not a path. It need not begin with a dot:
    // `Tests.cs` is how one measured repository names its test files, and a
    // probe caught the dot rule refusing it.
    if (typeof suffix !== 'string' || suffix.trim() === '') {
      throw new ConfigError(`${file}: every testFiles.test entry must be a non-empty suffix`);
    }
    if (/[*?[\]]/.test(suffix) || suffix.includes('/')) {
      throw new ConfigError(
        `${file}: testFiles.test entry ${JSON.stringify(suffix)} is matched with endsWith, so a ` +
        'glob or a path there would match nothing. Write the suffix itself (".test.ts", "Tests.cs").',
      );
    }
  }
  const seen = new Set();
  merged.testFiles = {
    ...tf,
    lanes: tf.lanes.map((raw, i) => {
      const where = `${file}: testFiles.lanes[${i}]`;
      if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new ConfigError(`${where} must be an object`);
      }
      const unknown = Object.keys(raw).filter(
        (k) => !Object.prototype.hasOwnProperty.call(LANE_DEFAULTS, k),
      );
      if (unknown.length > 0) {
        throw new ConfigError(
          `${where}: unknown key${unknown.length > 1 ? 's' : ''} ${unknown.join(', ')} — ` +
          `known: ${Object.keys(LANE_DEFAULTS).join(', ')}`,
        );
      }
      const lane = { ...LANE_DEFAULTS, ...raw };
      for (const key of ['name', 'dir']) {
        if (typeof lane[key] !== 'string' || lane[key].trim() === '') {
          throw new ConfigError(`${where}: ${key} must be a non-empty string`);
        }
      }
      if (seen.has(lane.name)) throw new ConfigError(`${where}: two lanes are named '${lane.name}'`);
      seen.add(lane.name);
      // A lane's `dir` is a path PREFIX, matched with startsWith. A glob there
      // would look like it worked and match nothing.
      if (lane.dir.startsWith('/') || lane.dir.endsWith('/')) {
        throw new ConfigError(`${where}: dir is repo-relative with no leading or trailing slash (got '${lane.dir}')`);
      }
      if (/[*?[\]]/.test(lane.dir)) {
        throw new ConfigError(
          `${where}: dir '${lane.dir}' looks like a glob. It is a path prefix — one lane, one ` +
          'directory; declare a second lane for a second tree.',
        );
      }
      if (!Array.isArray(lane.ext) || lane.ext.length === 0) {
        throw new ConfigError(
          `${where}: ext must name the suffixes this lane's runner collects — the collector, not ` +
          'a style preference. A file this lane does not collect is a file that runs nowhere.',
        );
      }
      for (const e of lane.ext) {
        if (typeof e !== 'string' || !e.startsWith('.')) {
          throw new ConfigError(`${where}: every ext entry must start with a dot (got ${JSON.stringify(e)})`);
        }
      }
      if (!ENUMS['testFiles.lanes[].specDir'].includes(lane.specDir)) {
        throw new ConfigError(`${where}: specDir must be 'ticket' or 'none' (got '${lane.specDir}')`);
      }
      if (!ENUMS['testFiles.lanes[].caseFile'].includes(lane.caseFile)) {
        throw new ConfigError(
          `${where}: caseFile must be 'S<n>_<slug>' or 'free' — anything else goes in ` +
          `caseFilePattern as a regex (got '${lane.caseFile}')`,
        );
      }
      if (lane.caseFilePattern !== null) {
        if (typeof lane.caseFilePattern !== 'string') {
          throw new ConfigError(`${where}: caseFilePattern must be a regex written as a string, or null`);
        }
        try {
          new RegExp(lane.caseFilePattern);
        } catch (err) {
          throw new ConfigError(`${where}: caseFilePattern does not compile — ${err.message}`);
        }
      }
      if (lane.skeletonDir !== null && (typeof lane.skeletonDir !== 'string' || lane.skeletonDir.includes('/'))) {
        throw new ConfigError(`${where}: skeletonDir is one directory name directly under dir, or null`);
      }
      if (!Array.isArray(lane.supportDirs)) {
        throw new ConfigError(`${where}: supportDirs must be an array`);
      }
      return lane;
    }),
  };
}

/**
 * The gates a `ready` lane may name.
 *
 * Typed out, and it has to be: this is `core`, which may not import the CLI —
 * that edge is the architecture, and arch-check now refuses it. So the list
 * cannot be derived here, and a probe in the contract pack holds it in step
 * with the CLI's dispatch table instead.
 *
 * It needs that probe. `review-present` was missing from this set for the whole
 * of SG-A11 and nobody noticed, because this repository does not run that gate
 * as a lane — so a repository that tried would have been told its own gate does
 * not exist.
 */
const READY_GATES = new Set([
  'gate-probes', 'spec-gate', 'docs-links', 'board', 'gate-change', 'test-guard', 'red-check',
  'review-present', 'arch-check', 'merge-check', 'mutants', 'audit-present', 'citations',
  'release-check', 'predictions', 'plan',
]);

function validateReady(merged, file) {
  const r = merged.ready;
  if (!Number.isInteger(r.timeoutMs) || r.timeoutMs <= 0) {
    throw new ConfigError(`${file}: ready.timeoutMs must be a positive integer`);
  }
  if (r.ledger !== null && (typeof r.ledger !== 'string' || r.ledger.trim() === '')) {
    throw new ConfigError(`${file}: ready.ledger must be a path relative to the root, or null`);
  }
  const fp = r.fingerprint;
  if (typeof fp.disqualify !== 'boolean') {
    throw new ConfigError(`${file}: ready.fingerprint.disqualify must be true or false`);
  }
  for (const key of ['unaccountedRatio', 'unaccountedMs', 'loadPerCpu', 'outlierFactor', 'historyMinimum']) {
    if (typeof fp[key] !== 'number' || !Number.isFinite(fp[key]) || fp[key] <= 0) {
      throw new ConfigError(`${file}: ready.fingerprint.${key} must be a positive number`);
    }
  }
  if (fp.unaccountedRatio >= 1) {
    throw new ConfigError(
      `${file}: ready.fingerprint.unaccountedRatio is ${fp.unaccountedRatio} — it is a FRACTION ` +
      'of the run, so 1 or more can never be reached and the check would be off while looking on.',
    );
  }
  if (fp.outlierFactor <= 1) {
    throw new ConfigError(
      `${file}: ready.fingerprint.outlierFactor must be greater than 1 — at 1 every lane slower ` +
      'than its own median is an outlier, which is half of them.',
    );
  }
  const rr = r.rerun;
  if (rr === null || typeof rr !== 'object' || Array.isArray(rr)) {
    throw new ConfigError(`${file}: ready.rerun must be an object`);
  }
  if (!Number.isInteger(rr.maxUnits) || rr.maxUnits < 0) {
    throw new ConfigError(
      `${file}: ready.rerun.maxUnits must be a whole number — 0 asks nothing while keeping every `
      + 'declaration, which is how this is turned off without deleting it.',
    );
  }
  if (!Number.isInteger(rr.maxMs) || rr.maxMs < 0) {
    throw new ConfigError(`${file}: ready.rerun.maxMs must be a whole number of milliseconds`);
  }
  if (rr.maxUnits > 0 && rr.maxMs === 0) {
    throw new ConfigError(
      `${file}: ready.rerun.maxUnits is ${rr.maxUnits} and maxMs is 0, so the first unit would be `
      + 'over budget before it ran. A lane would report that it stopped asking having asked '
      + 'nothing — set one of the two to zero deliberately, not both ways at once.',
    );
  }
  if (r.steps === null) return;
  if (!Array.isArray(r.steps) || r.steps.length === 0) {
    throw new ConfigError(
      `${file}: ready.steps must be a non-empty list, or null for every ported gate. An empty ` +
      'list is a command that prints READY having run nothing.',
    );
  }
  const seen = new Set();
  for (const [i, step] of r.steps.entries()) {
    const where = `${file}: ready.steps[${i}]`;
    if (step === null || typeof step !== 'object' || Array.isArray(step)) {
      throw new ConfigError(`${where} must be an object`);
    }
    const unknown = Object.keys(step).filter((k) => !['gate', 'name', 'run', 'args', 'quick', 'when', 'rerun'].includes(k));
    if (unknown.length > 0) {
      throw new ConfigError(`${where}: unknown key${unknown.length > 1 ? 's' : ''} ${unknown.join(', ')}`);
    }
    const isGate = step.gate !== undefined;
    if (isGate === (step.run !== undefined)) {
      throw new ConfigError(
        `${where} must name EITHER a \`gate\` (verdict from its exit status and its own --json) ` +
        'OR a `run` command (exit status only), and the block says which it was.',
      );
    }
    if (isGate && !READY_GATES.has(step.gate)) {
      throw new ConfigError(
        `${where}: '${step.gate}' is not a gate this framework carries — one of ` +
        `${[...READY_GATES].join(', ')}. A step naming a gate that does not exist would be a lane ` +
        'nobody notices is missing.',
      );
    }
    if (!isGate && (typeof step.name !== 'string' || step.name.trim() === '')) {
      throw new ConfigError(`${where}: a command step needs a \`name\`, for the block`);
    }
    const key = step.gate ?? step.name;
    if (seen.has(key)) throw new ConfigError(`${where}: '${key}' is already a step`);
    seen.add(key);
    if (step.args !== undefined && (!Array.isArray(step.args) || step.args.some((a) => typeof a !== 'string'))) {
      throw new ConfigError(`${where}: args must be a list of strings`);
    }
    // WHEN CI RUNS IT, which is a different axis from `quick` (SG-E5). `quick`
    // is about the inner loop on a laptop; this is about the bill. The default
    // is `push`, the expensive direction, deliberately: a lane whose bucket
    // nobody declared should run MORE often rather than less, because a cost
    // default that silently stops checking is the wrong way round.
    //
    // `ready` IGNORES it — it runs every lane a repository declares, because
    // it is what an author runs before a pull request. The readers are
    // `specgate cost`, which prices the buckets, and the probe that holds this
    // repository's own workflows to them.
    // SG-E9: how this lane's failure is checked for reproduction. A gate takes
    // `true` and only `gate-probes` has units to isolate — every other gate
    // reads the tree, and reading it twice answers the same. A command lane
    // brings its own: a regexp over its output naming the failing units, and a
    // command line that runs ONE of them.
    //
    // A declaration nobody can honour is refused here rather than silently
    // never happening, which is the failure this framework was built to end.
    if (step.rerun !== undefined && step.rerun !== false) {
      if (isGate) {
        if (step.rerun !== true) {
          throw new ConfigError(
            `${where}: rerun on a gate step is \`true\` or \`false\` — a gate's units are its own, `
            + 'so there is nothing to configure.',
          );
        }
        if (step.gate !== 'gate-probes') {
          throw new ConfigError(
            `${where}: rerun: true on '${step.gate}', which has no unit to run alone — it reads `
            + 'the tree, and reading it twice answers the same. Only `gate-probes` carries units '
            + '(its own probe ids). A command lane declares its own `rerun: { units, run }`.',
          );
        }
      } else {
        const rs = step.rerun;
        if (rs === null || typeof rs !== 'object' || Array.isArray(rs)) {
          throw new ConfigError(
            `${where}: rerun on a command step is \`{ units: <regexp>, run: <command with `
            + '{unit}> }`, or false',
          );
        }
        const unknownRerun = Object.keys(rs).filter((k) => !['units', 'run'].includes(k));
        if (unknownRerun.length > 0) {
          throw new ConfigError(`${where}: rerun: unknown key${unknownRerun.length > 1 ? 's' : ''} ${unknownRerun.join(', ')}`);
        }
        if (typeof rs.units !== 'string' || rs.units.trim() === '') {
          throw new ConfigError(
            `${where}: rerun.units must be a regexp (as a string) that names one failing unit per `
            + 'match — its first capture group, or the whole match',
          );
        }
        try {
          new RegExp(rs.units, 'gm');
        } catch (err) {
          throw new ConfigError(`${where}: rerun.units is not a regexp: ${err.message}`);
        }
        if (typeof rs.run !== 'string' || rs.run.trim() === '') {
          throw new ConfigError(`${where}: rerun.run must be a command line`);
        }
        if (!rs.run.includes('{unit}')) {
          throw new ConfigError(
            `${where}: rerun.run has no \`{unit}\` in it, so it would re-run the WHOLE lane and `
            + 'call that isolation. The second run would inherit every reason the first one had.',
          );
        }
      }
    }
    if (step.when !== undefined && !BUCKETS.includes(step.when)) {
      throw new ConfigError(
        `${where}: when: ${JSON.stringify(step.when)} — one of ${BUCKETS.join(', ')}. A bucket `
        + 'nobody recognises would take the lane out of CI and show up as a saving.',
      );
    }
  }
}

function validateRedCheck(merged, file) {
  const rc = merged.redCheck;
  let adapter = null;
  if (rc.adapter !== null) {
    if (rc.run !== null || rc.runCase !== null) {
      throw new ConfigError(
        `${file}: redCheck.adapter is set and so is redCheck.${rc.run !== null ? 'run' : 'runCase'}. ` +
        'Two sources for one invocation is the shape where the gate runs the one nobody edited — ' +
        'keep the adapter and delete the command line, or the other way round.',
      );
    }
    try {
      adapter = resolveAdapter(rc.adapter, { where: `${file}: redCheck.adapter` });
    } catch (err) {
      if (err instanceof AdapterError) throw new ConfigError(err.message);
      throw err;
    }
  }
  if (rc.run !== null) {
    if (typeof rc.run !== 'string' || rc.run.trim() === '') {
      throw new ConfigError(`${file}: redCheck.run must be a command line, or null`);
    }
    if (!rc.run.includes('{file}')) {
      throw new ConfigError(
        `${file}: redCheck.run has no \`{file}\` in it, so it would run the whole suite for every ` +
        'added file. One file per run is the measurement: a shared run lets one red file hide a ' +
        'green sibling behind an aggregate exit code.',
      );
    }
  }
  if (rc.runCase !== null) {
    if (typeof rc.runCase !== 'string' || rc.runCase.trim() === '') {
      throw new ConfigError(`${file}: redCheck.runCase must be a command line, or null`);
    }
    if (!rc.runCase.includes('{file}')) {
      throw new ConfigError(`${file}: redCheck.runCase has no \`{file}\` in it`);
    }
    if (!rc.runCase.includes('{case}') && !rc.runCase.includes('{caseTitle}')) {
      throw new ConfigError(
        `${file}: redCheck.runCase has neither \`{case}\` nor \`{caseTitle}\` in it, so it would ` +
        'run the whole file for every case it was asked about and call each verdict that case\'s.',
      );
    }
    if (/['"]\{case(Title)?\}|\{case(Title)?\}['"]/.test(rc.runCase)) {
      throw new ConfigError(
        `${file}: redCheck.runCase quotes {case} itself. The placeholder arrives already quoted — ` +
        'a second layer of quotes makes the filter match a name nobody has, and the gate then ' +
        'reports every case as cannot-verify.',
      );
    }
  }
  if (typeof rc.caseSeparator !== 'string') {
    throw new ConfigError(`${file}: redCheck.caseSeparator must be a string`);
  }
  if (!ENUMS['redCheck.supportFrom'].includes(rc.supportFrom)) {
    throw new ConfigError(`${file}: redCheck.supportFrom must be 'dir' or 'none'`);
  }
  for (const key of ['noTests', 'environment', 'harness', 'symbol', 'hardCrash']) {
    for (const pattern of rc[key]) {
      try {
        new RegExp(pattern, 'im');
      } catch (err) {
        throw new ConfigError(`${file}: redCheck.${key} pattern ${JSON.stringify(pattern)} does not compile — ${err.message}`);
      }
    }
  }
  if (rc.assertionClasses.length === 0) {
    throw new ConfigError(
      `${file}: redCheck.assertionClasses is empty — with no assertion class to recognise, every ` +
      'red file would read as crash-red and the strong verdict would be unreachable.',
    );
  }
  if (!Number.isInteger(rc.timeoutMs) || rc.timeoutMs <= 0) {
    throw new ConfigError(`${file}: redCheck.timeoutMs must be a positive integer`);
  }
  if (!Number.isInteger(rc.minReason) || rc.minReason < 0) {
    throw new ConfigError(`${file}: redCheck.minReason must be a non-negative integer`);
  }
  merged.redCheck = {
    ...rc, adapter, services: rc.services.map((raw, i) => validateService(raw, i, file)),
  };
}

const SERVICE_DEFAULTS = {
  name: null,
  env: null,
  hosts: ['localhost', '127.0.0.1', '::1'],
  ports: null,
  nameMatches: null,
  notSameAs: null,
};

function validateArchitecture(merged, file) {
  const a = merged.architecture;
  for (const key of ['map', 'passports', 'modulesDir', 'packagePattern']) {
    if (a[key] !== null && (typeof a[key] !== 'string' || a[key].trim() === '')) {
      throw new ConfigError(`${file}: architecture.${key} must be a string, or null`);
    }
  }
  if (a.map !== null && !/\.(ya?ml|json)$/i.test(a.map)) {
    throw new ConfigError(
      `${file}: architecture.map is '${a.map}' — it must end in .yaml, .yml or .json. The ` +
      'extension decides how it is read: `.json` has no subset, and the YAML subset this reads ' +
      'is documented in core/src/yaml.mjs. Guessing from the content would be a parser choosing ' +
      'what a file means.',
    );
  }
  // Modules are found on disk, so the checks that read CODE need to know where
  // to look. A model with no directory is a map of nothing.
  if ((a.map !== null || a.passports !== null) && a.modulesDir === null) {
    throw new ConfigError(
      `${file}: architecture.map or architecture.passports is set and architecture.modulesDir is ` +
      'not. Every check that reads the code rather than the model needs the directory modules ' +
      'live in — without it the gate could compare the model only with itself.',
    );
  }
  if (a.packagePattern !== null) {
    let re;
    try {
      re = new RegExp(a.packagePattern);
    } catch (err) {
      throw new ConfigError(`${file}: architecture.packagePattern does not compile — ${err.message}`);
    }
    if (!/\(/.test(a.packagePattern)) {
      throw new ConfigError(
        `${file}: architecture.packagePattern has no capture group, so nothing extracts the ` +
        "module's name from a specifier. `'^@acme/([a-z0-9-]+)$'` — the group is the name.",
      );
    }
    void re;
  }
  for (const key of ['modules', 'name', 'dependsOn', 'exports', 'layers']) {
    if (typeof a.keys[key] !== 'string' || a.keys[key].trim() === '') {
      throw new ConfigError(`${file}: architecture.keys.${key} must be the name of a field in your model`);
    }
  }
  if (!ENUMS['architecture.declaredUnused'].includes(a.declaredUnused)) {
    throw new ConfigError(`${file}: architecture.declaredUnused must be 'note' or 'fail'`);
  }
  // Half a leak check is a check that passes: naming the files without naming
  // the directory, or the other way round, looks configured and refuses
  // nothing.
  if ((a.publicFiles.length === 0) !== (a.mayNotReExport.length === 0)) {
    throw new ConfigError(
      `${file}: architecture.publicFiles and architecture.mayNotReExport have to be set together ` +
      '— one without the other is a check that looks configured and refuses nothing. Set both, ' +
      'or neither.',
    );
  }
}

/**
 * The audit's own keys, validated after review-present's — `audit.forge` falls
 * back to the one that gate resolved, so the order of these two calls is a
 * dependency and not a style.
 */
function validatePredictions(merged, file) {
  const p = merged.predictions;
  if (p === null || typeof p !== 'object') throw new ConfigError(`${file}: predictions must be an object`);
  const unknown = Object.keys(p).filter((k) => k !== 'paths');
  if (unknown.length > 0) {
    throw new ConfigError(`${file}: predictions has no key \`${unknown[0]}\` — the only one is \`paths\``);
  }
  if (!Array.isArray(p.paths)) throw new ConfigError(`${file}: predictions.paths must be a list of globs`);
  for (const glob of p.paths) {
    if (typeof glob !== 'string' || glob.trim() === '') {
      throw new ConfigError(`${file}: every predictions.paths entry must be a non-empty glob`);
    }
  }
}

function validateReleases(merged, file) {
  const r = merged.releases;
  if (r === null || typeof r !== 'object') throw new ConfigError(`${file}: releases must be an object`);
  for (const key of ['changelog', 'manifest', 'ruleLedger']) {
    if (r[key] !== null && (typeof r[key] !== 'string' || r[key].trim() === '')) {
      throw new ConfigError(`${file}: releases.${key} must be a path, or null`);
    }
  }
  if (typeof r.tagPrefix !== 'string') {
    throw new ConfigError(`${file}: releases.tagPrefix must be a string (\`v\` for \`v0.3.0\`, \`\` for none)`);
  }
  if (typeof r.framework !== 'boolean') {
    throw new ConfigError(`${file}: releases.framework must be true or false`);
  }
  const rules = merged.rules;
  if (rules === null || typeof rules !== 'object') throw new ConfigError(`${file}: rules must be an object`);
  const unknown = Object.keys(rules).filter((k) => k !== 'harden');
  if (unknown.length > 0) {
    // The one that gets tried: `rules: { soften: [...] }`, or a map of
    // `{CODE: 'note'}`. Both are refused by name, with the reason, because a
    // key that silently did nothing would read as having worked.
    throw new ConfigError(
      `${file}: rules has no key \`${unknown[0]}\`. The only key is \`harden\`, a list of codes to ` +
      'make fail BEFORE their scheduled version — there is no way to soften a rule into a note, ' +
      'by design: see docs/releasing.md.',
    );
  }
  if (!Array.isArray(rules.harden)) throw new ConfigError(`${file}: rules.harden must be a list of codes`);
  for (const code of rules.harden) {
    if (typeof code !== 'string' || !/^[A-Z]{2}\d\d$/.test(code)) {
      throw new ConfigError(`${file}: rules.harden entry '${code}' is not a code like 'CT04'`);
    }
  }
}

function validateCitations(merged, file) {
  const c = merged.citations;
  if (!ENUMS['citations.scope'].includes(c.scope)) {
    throw new ConfigError(
      `${file}: citations.scope must be 'derived' (read the ticket from the citation, its describe `
      + "chain or its file) or 'qualified' (only `TICKET/S4` counts).",
    );
  }
  for (const [key, allowed] of [
    ['ownership', ['qualified', 'fail', 'report']],
    ['orphans', ['fail', 'report', 'off']],
    ['presence', ['fail', 'report']],
  ]) {
    if (!allowed.includes(c[key])) {
      throw new ConfigError(`${file}: citations.${key} must be one of ${allowed.join(', ')}`);
    }
  }
  if (!Number.isInteger(c.limit) || c.limit < 1) {
    throw new ConfigError(
      `${file}: citations.limit must be a positive integer — it is how many findings a lane `
      + 'prints before counting the rest, and zero would print none while still failing.',
    );
  }
}

function validateAudit(merged, file) {
  const a = merged.audit;
  let agent = null;
  if (a.agent !== null) {
    try {
      agent = resolveAgent(a.agent, { where: `${file}: audit.agent` });
    } catch (err) {
      if (err instanceof AuditError) throw new ConfigError(err.message);
      throw err;
    }
  }
  let forge = null;
  if (a.forge !== null) {
    try {
      forge = resolveForge(a.forge, { where: `${file}: audit.forge` });
    } catch (err) {
      if (err instanceof ForgeError) throw new ConfigError(err.message);
      throw err;
    }
  } else {
    forge = merged.reviewPresent.forge;
  }
  for (const key of ['marker', 'context', 'base']) {
    if (typeof a[key] !== 'string' || a[key].trim() === '') {
      throw new ConfigError(`${file}: audit.${key} must be a non-empty string`);
    }
  }
  // The same collision the review gate refuses, for the same measured reason:
  // a required check is matched by bare name across both namespaces, so a job
  // named after the status context puts an always-green check run beside the
  // red status of the same name.
  if (a.marker === a.context) {
    throw new ConfigError(
      `${file}: audit.marker and audit.context are both '${a.context}'. The marker opens a `
      + 'comment and the context names a commit status; one string for both makes a search for '
      + 'either find the other.',
    );
  }
  if (a.marker === merged.reviewPresent.marker) {
    throw new ConfigError(
      `${file}: audit.marker and reviewPresent.marker are both '${a.marker}', so each gate would `
      + "read the other's artifact. They are different records of different work.",
    );
  }
  if (!Number.isInteger(a.runs) || a.runs < 1) {
    throw new ConfigError(
      `${file}: audit.runs must be a positive integer. Two is the lowest number that can show a `
      + 'disagreement; one is allowed and says so in the artifact.',
    );
  }
  if (!Number.isInteger(a.maxCorpus) || a.maxCorpus < 1) {
    throw new ConfigError(`${file}: audit.maxCorpus must be a positive integer`);
  }
  if (!Number.isInteger(a.timeoutSeconds) || a.timeoutSeconds < 1) {
    throw new ConfigError(`${file}: audit.timeoutSeconds must be a positive integer`);
  }
  if (a.promptExtra !== null && (typeof a.promptExtra !== 'string' || a.promptExtra.trim() === '')) {
    throw new ConfigError(`${file}: audit.promptExtra must be a non-empty string, or null`);
  }
  if (a.prose.length === 0) {
    throw new ConfigError(
      `${file}: audit.prose is empty, so nothing in the repository counts as prose and the audit `
      + 'would always find nothing to read. That is a check that looks configured and refuses '
      + 'nothing.',
    );
  }
  for (const pattern of a.areaFrom) {
    if (typeof pattern !== 'string' || pattern.trim() === '') {
      throw new ConfigError(`${file}: audit.areaFrom must be a list of regular expressions, as strings`);
    }
    try {
      new RegExp(pattern);
    } catch (err) {
      throw new ConfigError(`${file}: audit.areaFrom: ${pattern} is not a regular expression — ${err.message}`);
    }
  }
  merged.audit = { ...a, agent, forge };
}

function validateReviewPresent(merged, file) {
  const rp = merged.reviewPresent;
  let forge = null;
  if (rp.forge !== null) {
    try {
      forge = resolveForge(rp.forge, { where: `${file}: reviewPresent.forge` });
    } catch (err) {
      if (err instanceof ForgeError) throw new ConfigError(err.message);
      throw err;
    }
  }
  for (const key of ['context', 'marker']) {
    if (typeof rp[key] !== 'string' || rp[key].trim() === '') {
      throw new ConfigError(`${file}: reviewPresent.${key} must be a non-empty string`);
    }
  }
  // The measured failure this refuses: a job named the same as the status
  // context puts an always-green check run beside the red status, because
  // required checks are matched by bare name across both namespaces.
  if (rp.marker === rp.context) {
    throw new ConfigError(
      `${file}: reviewPresent.marker and reviewPresent.context are both '${rp.context}'. The ` +
      'marker opens a comment and the context names a commit status; giving them one name makes ' +
      'the output impossible to read and invites the job-name collision the workflow warns about.',
    );
  }
  if (!ENUMS['reviewPresent.coverage'].includes(rp.coverage)) {
    throw new ConfigError(
      `${file}: reviewPresent.coverage must be 'files' or 'head'. 'files' is per-file by content ` +
      "hash, so one push does not throw away a whole review; 'head' is the source copy's " +
      'behaviour, where any push invalidates any review (weak spot W9).',
    );
  }
  if (typeof rp.requireNonAuthor !== 'boolean') {
    throw new ConfigError(`${file}: reviewPresent.requireNonAuthor must be true or false`);
  }
  if (rp.severities.length === 0 || rp.severities.some((x) => typeof x !== 'string' || x.trim() === '')) {
    throw new ConfigError(
      `${file}: reviewPresent.severities must be a non-empty list of words, lowest first — ` +
      'with none, a findings table cannot be read and a verdict cannot say how many blockers.',
    );
  }
  if (rp.severities.some((x) => x !== x.toLowerCase())) {
    throw new ConfigError(
      `${file}: reviewPresent.severities must be lower-case — a table is matched case-insensitively ` +
      'against them, and a mixed-case entry would never match.',
    );
  }
  if (!Number.isInteger(rp.descriptionLimit) || rp.descriptionLimit < 1) {
    throw new ConfigError(`${file}: reviewPresent.descriptionLimit must be a positive integer`);
  }
  merged.reviewPresent = { ...rp, forge };
}

function validateService(raw, i, file) {
  const where = `${file}: redCheck.services[${i}]`;
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ConfigError(`${where} must be an object`);
  }
  const unknown = Object.keys(raw).filter((k) => !Object.prototype.hasOwnProperty.call(SERVICE_DEFAULTS, k));
  if (unknown.length > 0) {
    throw new ConfigError(
      `${where}: unknown key${unknown.length > 1 ? 's' : ''} ${unknown.join(', ')} — known: ` +
      `${Object.keys(SERVICE_DEFAULTS).join(', ')}`,
    );
  }
  const service = { ...SERVICE_DEFAULTS, ...raw };
  for (const key of ['name', 'env']) {
    if (typeof service[key] !== 'string' || service[key].trim() === '') {
      throw new ConfigError(`${where}: ${key} must be a non-empty string`);
    }
  }
  if (!Array.isArray(service.hosts) || service.hosts.some((h) => typeof h !== 'string')) {
    throw new ConfigError(`${where}: hosts must be a list of host names`);
  }
  // Required, both of them, and this is the measurement rather than a
  // preference: the recorded failure is a guard that checked the NAME and not
  // the PORT.
  if (!Array.isArray(service.ports) || service.ports.length === 0
      || service.ports.some((n) => !Number.isInteger(n) || n <= 0)) {
    throw new ConfigError(
      `${where}: ports must name at least one port. A service declared without one is the ` +
      'recorded failure this guard exists for — a name guard with a defaulted port protects the ' +
      'name of a database on the wrong machine.',
    );
  }
  if (typeof service.nameMatches !== 'string' || service.nameMatches.trim() === '') {
    throw new ConfigError(
      `${where}: nameMatches must be a regex (written as a string) that the database name has to ` +
      "match — '_test' is the usual one. All three of host, port and name are checked or the " +
      'guard is not one.',
    );
  }
  try {
    new RegExp(service.nameMatches);
  } catch (err) {
    throw new ConfigError(`${where}: nameMatches does not compile — ${err.message}`);
  }
  if (service.notSameAs !== null && (typeof service.notSameAs !== 'string' || service.notSameAs.trim() === '')) {
    throw new ConfigError(`${where}: notSameAs must be an environment variable name, or null`);
  }
  return service;
}

function validateTestGuard(merged, file) {
  const tg = merged.testGuard;
  if (tg.trailers.length === 0) {
    throw new ConfigError(
      `${file}: testGuard.trailers is empty — with no declaration available every guarded change ` +
      'would be unfixable, and a gate nobody can satisfy is a gate that gets deleted.',
    );
  }
  for (const t of tg.trailers) {
    if (typeof t !== 'string' || !/^[A-Za-z][A-Za-z0-9-]*$/.test(t)) {
      throw new ConfigError(
        `${file}: a testGuard trailer name is a git trailer token — letters, digits and hyphens ` +
        `(got ${JSON.stringify(t)})`,
      );
    }
  }
  for (const key of ['changeTrailers', 'deletionTrailers']) {
    const stray = tg[key].filter((t) => !tg.trailers.includes(t));
    if (stray.length > 0) {
      throw new ConfigError(
        `${file}: testGuard.${key} names ${stray.join(', ')}, which ${stray.length > 1 ? 'are' : 'is'} ` +
        'not in testGuard.trailers — a declaration the gate does not read waives nothing',
      );
    }
    if (tg[key].length === 0) {
      throw new ConfigError(
        `${file}: testGuard.${key} is empty, so no declaration could ever answer that shape`,
      );
    }
  }
  if (!ENUMS['testGuard.addedThenBent'].includes(tg.addedThenBent)) {
    throw new ConfigError(`${file}: testGuard.addedThenBent must be 'mixed-commit' or 'any-later-commit'`);
  }
  if (!ENUMS['testGuard.inertScope'].includes(tg.inertScope)) {
    throw new ConfigError(`${file}: testGuard.inertScope must be 'branch' or 'tree'`);
  }
  if (!Number.isInteger(tg.minReason) || tg.minReason < 0) {
    throw new ConfigError(`${file}: testGuard.minReason must be a non-negative integer`);
  }
  if (!Number.isInteger(tg.inertNoteLimit) || tg.inertNoteLimit < 0) {
    throw new ConfigError(`${file}: testGuard.inertNoteLimit must be a non-negative integer`);
  }
}

/**
 * The wave harness. Nothing here can be defaulted into existence: a wave
 * refuses without a digger and without a hard check, because both of them are
 * the repository's own and a guess at either would be a wave that measures the
 * guess.
 */
function validateWave(merged, file) {
  const w = merged.wave;
  if (typeof w.dir !== 'string' || w.dir.trim() === '') {
    throw new ConfigError(`${file}: wave.dir must be a path relative to the root`);
  }
  // The one collision worth refusing at load: a wave directory inside the
  // specs directory puts a `.metrics.md` where spec-gate collects specs, and
  // the first thing the repository would see is its own metric sheet reported
  // as a spec with no statements.
  const specs = merged.specsDir.replace(/\/+$/, '');
  const waveDir = w.dir.replace(/\/+$/, '');
  if (waveDir === specs || waveDir.startsWith(`${specs}/`)) {
    throw new ConfigError(
      `${file}: wave.dir '${w.dir}' is inside specsDir '${merged.specsDir}'. The metric sheet is `
      + 'markdown, so spec-gate would collect it as a spec and refuse it for having no '
      + 'statements. Put the wave\'s files somewhere else.',
    );
  }
  if (w.digger !== null) {
    try {
      resolveDigger(w.digger);
    } catch (err) {
      if (err instanceof WaveError) throw new ConfigError(`${file}: ${err.message}`);
      throw err;
    }
  }
  if (w.diggerCheck !== null && (typeof w.diggerCheck !== 'string' || w.diggerCheck.trim() === '')) {
    throw new ConfigError(`${file}: wave.diggerCheck must be a command line, or null`);
  }
  if (w.usdPerMonth !== null && !(typeof w.usdPerMonth === 'number' && w.usdPerMonth > 0)) {
    throw new ConfigError(
      `${file}: wave.usdPerMonth must be a positive number, or null. It is the per-month ceiling `
      + 'across every wave in the store, and `dig` refuses without one.',
    );
  }
  // NAMES, and the validator says so rather than trusting it: a config holding
  // the value would put the key in the repository, which is the one place
  // `docs/credentials.md` says it may never be.
  if (!Array.isArray(w.secretEnv)
    || w.secretEnv.some((n) => typeof n !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(n))) {
    throw new ConfigError(
      `${file}: wave.secretEnv must be a list of environment variable NAMES (not values) — `
      + 'the harness reads each one from the environment and takes its contents out of the logs.',
    );
  }
  if (!Array.isArray(w.hard)) throw new ConfigError(`${file}: wave.hard must be a list of {id, run, severity}`);
  const ids = new Set();
  for (const row of w.hard) {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) {
      throw new ConfigError(`${file}: wave.hard entries must be objects of {id, run, severity}`);
    }
    const unknown = Object.keys(row).filter((k) => !['id', 'run', 'severity'].includes(k));
    if (unknown.length > 0) {
      throw new ConfigError(`${file}: wave.hard entry has unknown field(s) ${unknown.join(', ')}`);
    }
    if (typeof row.id !== 'string' || row.id.trim() === '') {
      throw new ConfigError(`${file}: wave.hard entry has no id — a tunnel is told which check blocked it by name`);
    }
    if (ids.has(row.id)) throw new ConfigError(`${file}: wave.hard has two entries called '${row.id}'`);
    ids.add(row.id);
    if (typeof row.run !== 'string' || row.run.trim() === '') {
      throw new ConfigError(`${file}: wave.hard.${row.id} has no run command`);
    }
    if (row.severity !== undefined && !['hard', 'soft'].includes(row.severity)) {
      throw new ConfigError(`${file}: wave.hard.${row.id}.severity must be hard|soft`);
    }
  }
  if (w.nonProduct !== null) {
    if (!Array.isArray(w.nonProduct) || w.nonProduct.some((p) => typeof p !== 'string' || p.trim() === '')) {
      throw new ConfigError(`${file}: wave.nonProduct must be a list of globs, or null to derive it`);
    }
  }
  if (!Array.isArray(w.generated) || w.generated.some((p) => typeof p !== 'string' || p.trim() === '')) {
    throw new ConfigError(`${file}: wave.generated must be a list of globs`);
  }
  if (typeof w.twinSuffix !== 'string' || !w.twinSuffix.startsWith('.')) {
    throw new ConfigError(
      `${file}: wave.twinSuffix must start with a dot and carry the repository's test suffix `
      + "(for example '.twin.test.ts') — the twin is collected by the repository's own runner",
    );
  }
  if (typeof w.authorPrefix !== 'string' || !w.authorPrefix.includes('{k}')) {
    throw new ConfigError(
      `${file}: wave.authorPrefix must contain {k}. Without it every digger commits under one `
      + 'name and the taint test cannot tell one tunnel\'s work from another\'s.',
    );
  }
  if (!Number.isInteger(w.minForks) || w.minForks < 1) {
    throw new ConfigError(`${file}: wave.minForks must be a positive integer`);
  }
  if (w.briefExtra !== null && (typeof w.briefExtra !== 'string' || w.briefExtra.trim() === '')) {
    throw new ConfigError(`${file}: wave.briefExtra must be a non-empty string, or null`);
  }
}
