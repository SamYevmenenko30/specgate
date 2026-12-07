/**
 * adapters.mjs — how one test file is executed, and what the runner admits it
 * cannot do.
 *
 * SG-B2 gave this framework the half that READS a run. This is the half that
 * PRODUCES one, and it exists because the invocation is a premise nobody was
 * checking. Two measurements, both on real runners on 2026-11-26, both of them
 * a false proof:
 *
 *   vitest run <file> --reporter=basic    exit 1  → crash-red, cause `crash`
 *   node --test --test-reporter=nope <f>  exit 7  → crash-red, cause `import`
 *
 * `basic` was removed from vitest years ago and `nope` never existed. In both
 * runs the test file was never loaded, and in the second one red-check names
 * *the file's import* as the reason — so an author reads "your new test's
 * import was missing at the base", declares `crash-red-accepted:` and moves
 * on, having measured nothing at all. The runner never got as far as the
 * subject.
 *
 * ── The shape ──────────────────────────────────────────────────────────────
 *
 * Four verbs and four declarations. The verbs are command lines, because a
 * command line is what a repository already knows how to write; the
 * declarations are what make a missing capability a REFUSAL instead of a
 * guess.
 *
 *   {
 *     id,                          // 'vitest', or whatever a repository calls its own
 *     prepare,                     // once per base worktree, or null
 *     runFile,                     // one file — `{file}`; null when it cannot isolate one
 *     runCase,                     // one case — `{file}` + `{case}`/`{caseTitle}`, or null
 *     cleanup,                     // after the last file, or null
 *
 *     granularity,                 // what it can ISOLATE: file · case · group · project
 *     reads,                       // the report runFile is expected to produce, or null
 *     cannot,                      // declared limits, in words, printed with the verdict
 *     verified,                    // when this invocation was last EXECUTED, or null
 *   }
 *
 * ── The four rules, each of them a refusal ─────────────────────────────────
 *
 * 1. **`file` must be in `granularity`** for red-check's per-file lane to run
 *    at all. A runner that cannot isolate one file gets CANNOT RUN naming what
 *    it *can* isolate — not a pass. This repository is that case and ships as
 *    the worked example: its tests are probe groups run in one process by
 *    `probes/run.mjs`, and `granularity: ['group']` is the honest spelling of
 *    the paragraph that used to say so in a comment. `runFile` and that
 *    declaration are ONE claim, refused in either direction, which is the rule
 *    this contract learned by being adopted here — a runner that cannot
 *    isolate a file has no command that runs one, and `runFile` was required.
 *
 * 2. **`case` must be in `granularity`** for the per-case lane (SG-D1). A
 *    `runCase` template without the declaration, or the declaration without a
 *    template, is a config error: one of the two is a lie and the config cannot
 *    tell which.
 *
 * 3. **A promised report that did not arrive is `cannot verify`, never red.**
 *    If `reads` is declared, the run must produce a report that reader can
 *    read. Both measurements above are exactly this: a startup error emits no
 *    TAP trailer and no JSON object, so the promise is unkept and the only
 *    honest verdict is that nothing was measured. This is the rule that turns
 *    SG-B2's readers from a convenience into a check.
 *
 *    `reads` is a **test** format (`tap`, `jest-json`, `junit-xml`) or nothing.
 *    `tsc-log` and `eslint-json` are real readers with real fixtures and carry
 *    diagnostics rather than a count of tests, so a run could never be held to
 *    one — refused at config load rather than per run, because a check that
 *    fires per run is a check a probe reaches only by accident.
 *
 * 4. **A failed `prepare` makes every verdict `cannot verify`.** Not red. It is
 *    the worktree-level form of W5's third class: a setup that cannot run says
 *    nothing about whether a test would have failed. **Every** verdict: the
 *    first version of this rule skipped the per-case lane instead of reporting
 *    it, and a branch that had only added CASES then had no rows at all and
 *    exited 0 — a pass, printed as "nothing to measure", on a worktree that
 *    could not be prepared. Measured, fixed, and probed in both branch shapes.
 *
 *    **Where its output goes is a constraint, not a detail.** MEASURED: the
 *    worktree is reset with `git clean -fdx` before every file, excluding only
 *    `redCheck.borrow`, so a `prepare` that generates or builds INTO the tree
 *    is undone before the first test sees it — a test asserting its file exists
 *    comes back assertion-red — while one writing into a borrowed directory
 *    survives and comes back green. So `prepare` is for state that lives
 *    outside the per-file reset: a service, a database, a cache under
 *    `node_modules`. A build whose output belongs in the tree has to name that
 *    output in `borrow`. Both halves are probed, because the verb looks
 *    finished either way.
 *
 * ── `verified`, and why an unrun adapter still ships ───────────────────────
 *
 * `verified` is the honest-unknown contract of SG-B2 applied to an invocation:
 * `{on, version, how}` when this framework has actually executed it, and
 * `null` when it has not. `jest` ships with `null` — its OUTPUT was measured
 * (the fixture under `probes/fixtures/jest-json.json` came out of jest 30.5.2)
 * but its command line has never been run from here, and saying so is cheaper
 * and truer than either dropping it or pretending. The gate prints the
 * difference, and a probe holds every built-in to declaring one or the other.
 *
 * ── What is deliberately absent ────────────────────────────────────────────
 *
 * SG-B3's card asks for `dotnet` and Unity batch-mode adapters. They are not
 * here, and the reason is a decision, not an oversight: the owner's scope
 * decision of 2026-11-25 is **"one JavaScript package, universal in any
 * JavaScript repository"** (recorded on SG-C4). An adapter for a runner that
 * is not installed on any machine this framework runs on would carry
 * `verified: null` forever, and SG-B2 refused the NUnit reader on exactly that
 * ground — a parser with a hand-written fixture. What the card actually wanted
 * from those two rows is kept: the Unity limit ("cannot run a single file
 * without an assembly filter") is what rule 1 is for, and `docs/adapters.md`
 * carries both as the worked examples of an adapter a repository supplies
 * itself.
 */

import { TEST_FORMATS, read } from './readers.mjs';

/** What an adapter can isolate. Ordered coarse-to-fine on purpose: a gate asks
 *  "is `file` in here", and a runner that only has `group` is refused with the
 *  word it does have. */
export const GRANULARITIES = ['project', 'group', 'file', 'case'];

/** Every field an adapter may carry. An unknown one is refused, for the same
 *  reason an unknown config key is: a misspelled `granularity` silently turns a
 *  refusal into a pass. */
const FIELDS = [
  'id', 'prepare', 'runFile', 'runCase', 'cleanup',
  'granularity', 'reads', 'cannot', 'verified',
];

const REQUIRED = ['id', 'granularity'];

/**
 * The built-ins. Each one is data — there is no code per runner, which is the
 * property that makes "a repository supplies its own" true rather than
 * aspirational: a repository's adapter is the same object literal.
 */
export const BUILT_IN = {
  'node-test': {
    id: 'node-test',
    runFile: 'node --test {file}',
    // `--test-name-pattern` is a regex over the full name, which is why the
    // placeholder arrives already regex-escaped and shell-quoted.
    runCase: 'node --test --test-name-pattern={case} {file}',
    granularity: ['file', 'case'],
    reads: 'tap',
    cannot: [
      'tell a suite from a case in its counters — `node --test` emits the ' +
      'enclosing describe as a testcase of its own, so a file with one suite ' +
      'and three cases reports four (measured, SG-B2)',
    ],
    verified: {
      on: '2026-11-26',
      version: 'node 22.19.0',
      how: 'ran a three-case file (one pass, one fail, one skip); its TAP is the fixture `tap.txt`',
    },
  },

  vitest: {
    id: 'vitest',
    // `--outputFile=/dev/stdout` is NOT decoration. MEASURED on 2026-11-30,
    // vitest 5.1.1: `--reporter=json` with no `outputFile` writes the report
    // to `.vitest/json/output.json` and prints one line to stdout saying so —
    // so the promised report never arrives, `promiseKept` fails, and every
    // verdict from this adapter is cannot-verify. The command line shipped
    // that way until a wave was rehearsed on a real repository with it.
    runFile: 'npx vitest run {file} --reporter=json --outputFile=/dev/stdout',
    runCase: 'npx vitest run {file} -t {case} --reporter=json --outputFile=/dev/stdout',
    granularity: ['file', 'case'],
    reads: 'jest-json',
    cannot: [
      'write its report to standard output without `--outputFile`: since vitest 5 the json '
      + 'reporter writes to a file. `/dev/stdout` is POSIX — on Windows, point `outputFile` at a '
      + 'real path and read it, which needs an adapter of your own',
    ],
    verified: {
      on: '2026-11-30',
      version: 'vitest 5.1.1',
      how: 'ran one file of a real repository (`src/modules/integration/__tests__/money.spec.ts`, '
        + '7 cases, green) through `runFile` and read the report with the jest-json reader: 7 of 7 '
        + 'passed. Earlier, on 2026-11-26, the same invocation established that a bare file path '
        + 'resolves to the project whose `include` matches it in a repository with two `projects` '
        + 'configured — `--project` is not needed for one file, and a path matching no project is '
        + '"No test files found" (cannot verify, not red)',
    },
  },

  jest: {
    id: 'jest',
    runFile: 'npx jest --ci --json {file}',
    runCase: 'npx jest --ci --json {file} -t {case}',
    granularity: ['file', 'case'],
    reads: 'jest-json',
    cannot: [],
    // Measured OUTPUT, unmeasured INVOCATION, and the fields say which.
    verified: null,
  },
};

export class AdapterError extends Error {}

/**
 * Resolve what the config said into an adapter object, or throw.
 *
 * A string is a built-in's id. An object is a repository's own and is held to
 * the same contract as a built-in — that symmetry is the fourth bullet of
 * SG-B3, and it is why validation lives here and not in the registry.
 */
export function resolveAdapter(value, { where = 'redCheck.adapter' } = {}) {
  if (typeof value === 'string') {
    const found = BUILT_IN[value];
    if (found === undefined) {
      throw new AdapterError(
        `${where}: no built-in adapter '${value}'. One of: ${Object.keys(BUILT_IN).join(', ')} — `
        + 'or an object of your own, which is held to the same contract.',
      );
    }
    // Through the SAME validator as a repository's own, so a malformed built-in
    // fails here rather than in whatever gate first reads it.
    return { ...validateAdapter(found, { where: `built-in adapter '${value}'` }), shipped: true };
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new AdapterError(
      `${where}: must be the id of a built-in adapter, or an adapter object. `
      + `Got ${Array.isArray(value) ? 'an array' : typeof value}.`,
    );
  }
  return validateAdapter(value, { where });
}

/** The contract, checked. Every throw here is a probe. */
export function validateAdapter(raw, { where = 'adapter' } = {}) {
  const unknown = Object.keys(raw).filter((k) => !FIELDS.includes(k));
  if (unknown.length > 0) {
    throw new AdapterError(
      `${where}: unknown field(s) ${unknown.join(', ')}. Known: ${FIELDS.join(', ')}. `
      + 'A misspelled field is refused rather than ignored, because a misspelled `granularity` '
      + 'would turn a refusal into a pass.',
    );
  }
  for (const key of REQUIRED) {
    if (raw[key] === undefined) throw new AdapterError(`${where}: ${key} is required`);
  }
  if (typeof raw.id !== 'string' || raw.id.trim() === '') {
    throw new AdapterError(`${where}: id must be a non-empty string — it is what a verdict names`);
  }

  if (!Array.isArray(raw.granularity) || raw.granularity.length === 0) {
    throw new AdapterError(
      `${where}: granularity must be a non-empty array of ${GRANULARITIES.join(' | ')}`,
    );
  }
  const badGrain = raw.granularity.filter((g) => !GRANULARITIES.includes(g));
  if (badGrain.length > 0) {
    throw new AdapterError(
      `${where}: granularity has ${badGrain.map((g) => JSON.stringify(g)).join(', ')} — `
      + `one of ${GRANULARITIES.join(', ')}. This is what a gate reads to decide whether it can `
      + 'answer at all, so an unrecognised value is refused rather than dropped.',
    );
  }

  for (const key of ['prepare', 'runFile', 'runCase', 'cleanup']) {
    const v = raw[key] ?? null;
    if (v !== null && (typeof v !== 'string' || v.trim() === '')) {
      throw new AdapterError(`${where}: ${key} must be a command line, or null`);
    }
  }

  // `runFile` and `file` granularity are the same claim, and this pair of
  // refusals is the one the contract learned by being adopted: the first
  // repository to declare an adapter was THIS one, whose runner cannot isolate
  // a file at all — and a required `runFile` left it with nothing honest to
  // write there. A runner that cannot run one file has no command that runs
  // one; a runner that says it can must give the command.
  const canFile = raw.granularity.includes('file');
  const hasFile = (raw.runFile ?? null) !== null;
  if (canFile && !hasFile) {
    throw new AdapterError(
      `${where}: granularity includes 'file' and runFile is null, so the per-file lane would claim `
      + 'a capability with no command behind it.',
    );
  }
  if (hasFile && !canFile) {
    throw new AdapterError(
      `${where}: runFile is set and granularity does not include 'file'. One of the two is wrong `
      + `and nothing here can tell which — it isolates ${raw.granularity.join(', ')}.`,
    );
  }
  if (hasFile && !raw.runFile.includes('{file}')) {
    throw new AdapterError(
      `${where}: runFile has no \`{file}\` in it, so it would run the whole suite for every file `
      + 'and every verdict would be about the suite.',
    );
  }

  // The two halves of rule 2. Either direction is a lie, and the config cannot
  // tell which half is the true one — so it refuses instead of choosing.
  const canCase = raw.granularity.includes('case');
  const hasCase = (raw.runCase ?? null) !== null;
  if (hasCase && !canCase) {
    throw new AdapterError(
      `${where}: runCase is set and granularity does not include 'case'. One of the two is wrong `
      + 'and nothing here can tell which: add \'case\' if it really can filter one, or drop '
      + 'runCase if it cannot.',
    );
  }
  if (canCase && !hasCase) {
    throw new AdapterError(
      `${where}: granularity includes 'case' and runCase is null, so the per-case lane would `
      + 'claim a capability with no command behind it.',
    );
  }
  if (hasCase) {
    if (!raw.runCase.includes('{file}')) {
      throw new AdapterError(`${where}: runCase has no \`{file}\` in it`);
    }
    if (!raw.runCase.includes('{case}') && !raw.runCase.includes('{caseTitle}')) {
      throw new AdapterError(
        `${where}: runCase has neither \`{case}\` nor \`{caseTitle}\`, so it would run the whole `
        + 'file for every case.',
      );
    }
    if (/['"]\{case(Title)?\}['"]/.test(raw.runCase)) {
      throw new AdapterError(
        `${where}: runCase quotes {case} itself. The placeholder arrives already regex-escaped `
        + 'and shell-quoted, so quoting it again breaks the filter.',
      );
    }
  }

  const reads = raw.reads ?? null;
  if (reads !== null && !TEST_FORMATS.includes(reads)) {
    throw new AdapterError(
      `${where}: reads must be one of ${TEST_FORMATS.join(', ')}, or null. It names the report `
      + 'this invocation PROMISES, and only a TEST reader has the counters rule 3 reads — a '
      + '`tsc-log` or `eslint-json` report carries diagnostics and no count of tests, so a run '
      + 'could not be held to it. A promise nothing can read is what rule 3 refuses.',
    );
  }

  const cannot = raw.cannot ?? [];
  if (!Array.isArray(cannot) || cannot.some((c) => typeof c !== 'string' || c.trim() === '')) {
    throw new AdapterError(`${where}: cannot must be an array of non-empty strings`);
  }

  const verified = raw.verified ?? null;
  if (verified !== null) {
    if (typeof verified !== 'object' || Array.isArray(verified)) {
      throw new AdapterError(
        `${where}: verified must be {on, version, how}, or null when this invocation has never `
        + 'been executed. `null` is a legitimate answer and the gate prints it.',
      );
    }
    for (const key of ['on', 'version', 'how']) {
      if (typeof verified[key] !== 'string' || verified[key].trim() === '') {
        throw new AdapterError(
          `${where}: verified.${key} must be a non-empty string — a verification nobody can date, `
          + 'place or reproduce is not one.',
        );
      }
    }
  }

  return {
    id: raw.id,
    prepare: raw.prepare ?? null,
    runFile: raw.runFile ?? null,
    runCase: raw.runCase ?? null,
    cleanup: raw.cleanup ?? null,
    granularity: [...raw.granularity],
    reads,
    cannot: [...cannot],
    verified,
    // Who made the claim. `verified: null` on something THIS framework ships is
    // worth reporting; on a command line the repository wrote it is not, and
    // `adapterNotes` reads this to tell them apart.
    shipped: false,
  };
}

/**
 * Rule 1 and rule 2, as one question a gate can ask: can this adapter answer
 * at the grain the lane needs?
 *
 * Returns `null` when it can, and the sentence to print when it cannot. The
 * sentence names what the adapter *does* isolate, because "cannot run one
 * file" with no alternative reads as a defect in the gate.
 */
export function cannotIsolate(adapter, grain) {
  if (adapter.granularity.includes(grain)) return null;
  const has = adapter.granularity.join(', ');
  return `adapter '${adapter.id}' cannot isolate one ${grain} — it isolates ${has}. `
    + 'A verdict about something coarser than what was asked is not a verdict about it, so this '
    + 'lane says CANNOT RUN rather than reporting one.';
}

/**
 * Rule 3. Did the run keep the promise `reads` made?
 *
 * `null` when it did, or when nothing was promised — an adapter with
 * `reads: null` gets the exit-code-only path, which is the adoptable default
 * and exactly what `redCheck.run` has always been.
 *
 * `read` and `detect` arrive as arguments rather than being imported, so this
 * stays a pure function the probes can drive with a reader that refuses on
 * purpose.
 */
export function promiseKept(adapter, out, { read }) {
  if (adapter.reads === null) return null;
  const r = read(adapter.reads, out);
  if (r.cannotVerify === null && r.counts !== null) return null;
  // `reads` is a TEST format or nothing — the config refuses a diagnostic one,
  // where `counts` is null by design — so a readable report without counters
  // cannot arrive here. A branch for it stood here until a mutation showed
  // nothing could reach it, which is W6 one level down.
  return `adapter '${adapter.id}' promises a ${adapter.reads} report and the run produced none `
    + `(${r.cannotVerify}). The invocation failed before the file was measured — a runner that `
    + 'never loaded the test says nothing about whether the test is red, so this is not a verdict. '
    + 'MEASURED twice: a reporter name the installed runner does not have exits non-zero and reads '
    + 'as crash-red, once naming the test file\'s own import as the reason.';
}

/** The lines a result prints about the adapter it used: what it could not do,
 *  and whether anybody has ever run it. Both are things a reader of a green
 *  verdict needs and neither was available before. */
export function adapterNotes(adapter) {
  const notes = adapter.cannot.map((c) => `adapter '${adapter.id}' cannot ${c}`);
  if (adapter.verified === null && adapter.shipped === true) {
    notes.push(
      `adapter '${adapter.id}' has never been EXECUTED by this framework — its command line is `
      + 'declared, not verified. If it is wrong, every verdict it produces is about the '
      + 'invocation rather than about the code.',
    );
  }
  return notes;
}

/**
 * ONE SHAPE for both ways a repository can spell its runner (SG-B3).
 *
 * `redCheck.adapter` is already a validated adapter when the config loader is
 * done with it. A bare `redCheck.run` is synthesised into the same shape, so
 * everything below this line reads one object and the older spelling keeps
 * working unchanged — which matters, because the four measured presets use it.
 *
 * The synthesised one declares `reads: null` (exit codes only, the adoptable
 * default) and `shipped: false`: a command line the repository wrote is the
 * repository's claim, not this framework's, so it is not reported as an
 * unverified built-in.
 */
export function invocation(rc) {
  if (rc.adapter !== null) return rc.adapter;
  return {
    id: 'redCheck.run',
    prepare: null,
    runFile: rc.run,
    runCase: rc.runCase,
    cleanup: null,
    granularity: rc.runCase === null ? ['file'] : ['file', 'case'],
    reads: null,
    cannot: [],
    verified: null,
    shipped: false,
  };
}

/**
 * RULE 3 (SG-B3): was the run's promised report actually produced?
 *
 * A verdict is about the code only if the runner reached the code. MEASURED on
 * two real runners: `vitest run <f> --reporter=basic` (a reporter v5 removed)
 * exits 1 and reads as crash-red, and `node --test --test-reporter=nope <f>`
 * exits 7 and reads as crash-red **naming the test file's own import** as the
 * reason. In both the file was never loaded.
 *
 * `null` when there is no fault, so the caller falls through to the ordinary
 * classifier. `spawn` and `timeout` are left to it: they describe the process
 * and it already names them better than this can.
 */
export function invocationFault(run, inv, { read: readFn = read } = {}) {
  if (run.spawnError || run.timedOut) return null;
  const unkept = promiseKept(inv, run.out, { read: readFn });
  if (unkept === null) return null;
  return { verdict: 'cannot verify', cause: 'invocation', why: unkept };
}
