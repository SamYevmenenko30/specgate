/**
 * run-verdict.mjs — what a test run MEANS, as pure logic.
 *
 * This is the classifier red-check was built around, and it lives here because
 * a second gate needs the same answer. SG-D2's mutant runner asks the mirror
 * question — *did the cited test notice this defect?* — and the vocabulary is
 * the same one: a green run, an assertion that failed, a crash that never
 * reached an assertion, and the several ways a run says nothing at all. Two
 * copies of that judgement would be two answers to one question, which is the
 * rule this framework's glob compiler was moved for.
 *
 * Nothing here spawns anything. The caller runs the command and hands over
 * `{status, out, timedOut, spawnError}`; every sentence below is derived from
 * those four fields and the repository's own `redCheck` vocabulary.
 *
 * The comments on the order of the tests are the design, and each one is a
 * measured defect in some implementation of this idea. They moved with the
 * code.
 */

import { read, detect, TEST_FORMATS } from './readers.mjs';

/**
 * The closed vocabulary `classifyRun` returns, exported because a SECOND
 * reader of these verdicts now exists.
 *
 * MEASURED while that second reader (the wave sensor, SG-E1) was being
 * written: it compared against `'red'`, which this classifier has never
 * returned — the word is `assertion-red`, and the distinction from
 * `crash-red` is the whole of W5's third class. The comparison was silently
 * false, so a tunnel whose hidden twin FAILED would have been reported as
 * reached. Nothing failed; a check that cannot fire is the exact shape this
 * framework is about.
 *
 * `RED` is the two of them together, for a caller that only needs "not green
 * and not unverifiable".
 */
export const VERDICTS = ['green', 'assertion-red', 'crash-red', 'cannot verify'];
export const RED = ['assertion-red', 'crash-red'];

/**
 * `classifyRun` and not `classify`, because `test-files.mjs` exports a
 * `classify` of its own — the one that says whether a PATH is a test. Two
 * functions with one name in one package is how an importer silently gets the
 * other one, and `export *` makes that a compile error here rather than a
 * wrong answer: measured, the moment this module was added.
 */

/**
 * A per-case verdict, with the one extra rule that makes the whole lane safe.
 *
 * MEASURED on `node --test`: a name filter matching NOTHING exits **0** and
 * prints `# tests 1 / # pass 1`, because the suite wrapper counts as a passing
 * test. By exit code and by the counters alike, "the filter selected nothing"
 * is indistinguishable from "the case passed" — and the gate would then tell an
 * author their perfectly good new test guards nothing.
 *
 * So a GREEN per-case verdict is trusted only when the case's own title is in
 * the run's output. Everything else is classified exactly as a whole file is:
 * a crash is a crash whether or not the filter worked.
 */
export function classifyCase(run, c, rc) {
  const verdict = classifyRun(run, rc);
  if (verdict.verdict !== 'green') {
    if (verdict.verdict === 'crash-red') {
      return {
        ...verdict,
        why: `${verdict.why} — and a filtered run still executes the file's module scope and its ` +
          'hooks, so this redness may belong to the file rather than to the case',
      };
    }
    return verdict;
  }
  if (!run.out.includes(c.title)) {
    return {
      verdict: 'cannot verify',
      why: 'the run passed and never mentioned this case, so the filter did not select it. ' +
        'A filter matching nothing looks exactly like a case that passed',
    };
  }
  return verdict;
}

/**
 * The order of these tests IS the design, and two of them are measured defects
 * in a source implementation:
 *
 *  - the NO-TESTS check comes before the exit code, because a runner handed a
 *    file it cannot find exits non-zero. Measured here on `node --test`: a
 *    missing file exits 1, which is indistinguishable from a red test by code
 *    alone.
 *  - the HARD-CRASH check comes before anything that looks at assertion text,
 *    because a runner echoes the failing line: `expect(x).toBe(y)` appears in
 *    the output of a crash too. One source gate reported a plain
 *    `TypeError: f is not a function` as assertion-red — its strongest verdict
 *    — for a run that never evaluated an expectation, until a probe asserted
 *    the classifier.
 *  - the DISCRIMINATOR is the error CLASS the runner names, not a substring of
 *    the code frame. An assertion class anywhere means some test reached an
 *    assertion and failed it; any other class with no assertion class beside it
 *    means none did.
 */
export function classifyRun(run, rc) {
  const { status, out } = run;
  if (run.spawnError) {
    return { verdict: 'cannot verify', cause: 'spawn', why: `the command could not start — ${run.spawnError}` };
  }
  if (run.timedOut) {
    return { verdict: 'cannot verify', cause: 'timeout', why: `the command did not finish within ${rc.timeoutMs} ms` };
  }
  const first = (patterns) => {
    for (const p of patterns) {
      const m = new RegExp(p, 'im').exec(out);
      if (m) return m[0].trim();
    }
    return null;
  };
  // THE REPORT FIRST, when the output is a format a reader knows (SG-B2). The
  // counters are the honest source for "did anything run": `# tests 0` used to
  // be a REGEX in `redCheck.noTests`, which is a config list parsing a
  // runner's format one line at a time. A reader with a fixture behind it reads
  // the whole trailer, and it can do the one thing a pattern cannot — overrule
  // a text match that contradicts the numbers.
  const report = readReport(out);
  if (report !== null) {
    if (report.counts.tests === 0) {
      return {
        verdict: 'cannot verify',
        cause: 'collection',
        why: `no test ran — the ${report.format} report counts 0`,
      };
    }
  }
  const noTests = first(rc.noTests);
  if (noTests && report === null) {
    return { verdict: 'cannot verify', cause: 'collection', why: `no test ran — "${noTests}"` };
  }
  if (noTests) {
    // A pattern said nothing ran and the report counted some. The report wins
    // and the disagreement is printed, because a classifier that silently
    // preferred either one would be guessing in the dark half the time.
    return {
      verdict: 'cannot verify',
      cause: 'collection',
      why: `"${noTests}" matched the output and the ${report.format} report counts ` +
        `${report.counts.tests} test(s) — the two disagree, so neither is trustworthy`,
    };
  }

  // THE HARNESS, before everything that reads the error text. (The two checks
  // above it read COUNTERS, which answer the earlier question of whether
  // anything ran at all.) A hook's error text can look like any other cause —
  // measured: a `beforeEach` throwing `relation "orders" does not exist` prints
  // that error next to `failureType: 'hookFailed'`, and without this check the
  // `hardCrash` list calls it a legitimate crash-red. A setup that cannot run is
  // a broken harness, and whether the test would have failed is UNKNOWN (weak
  // spot W5, third class).
  const hook = first(rc.harness);
  if (hook) {
    return {
      verdict: 'cannot verify',
      cause: 'harness',
      why: `the redness came from a HOOK, not from the test ("${hook}"). A setup that cannot run ` +
        'is a broken harness: whether this test would have failed is unknown, so it is not red',
    };
  }

  if (status === 0) return { verdict: 'green', cause: 'none' };
  const env = first(rc.environment);
  if (env) {
    return { verdict: 'cannot verify', cause: 'environment', why: `the environment was not there — "${env}"` };
  }
  const hard = first(rc.hardCrash);
  if (hard) {
    // A fixture this branch added, named in the error, is worth saying: the
    // test is red because its own support file is absent, which says nothing
    // about the subject.
    const fixture = /__fixtures__|__mocks__|fixtures\/|support\//i.test(out);
    return {
      verdict: 'crash-red',
      cause: fixture ? 'fixture' : 'import',
      why: fixture
        ? `${hard} — and the path is a fixture or support file, so this says nothing about the subject`
        : hard,
    };
  }
  const symbol = first(rc.symbol);
  if (symbol) {
    return {
      verdict: 'crash-red',
      cause: 'symbol',
      why: `${symbol} — the MODULE resolved at the base and the thing inside it did not, so the ` +
        'Given could have been built here and this case could have failed on an assertion instead',
    };
  }

  // THE REPORT'S OWN FAILURE MESSAGES COUNT AS OUTPUT.
  //
  // `errorClasses` anchors at the start of a line, which is where a console or
  // TAP run puts the class — and a JSON report puts it inside a string, on the
  // one line the whole report occupies. MEASURED on 2026-11-30, vitest 5.1.1
  // through the shipped `vitest` adapter: a run with two genuinely failing
  // assertions, whose report says `2 failed` and whose text contains
  // `"failureMessages":["AssertionError: expected '0.00' to be '1.00'…"]`,
  // classified as **cannot verify — "named no error class this gate
  // recognises"**. Every red run of every repository using a JSON reporter was
  // unclassifiable, in the gate the whole method rests on.
  //
  // So the failed cases' messages are read as well, one per line, which is the
  // shape `errorClasses` was written for.
  // A BARE `Error` FROM A REPORT DECIDES NOTHING, and this is the half the
  // remedy needed before it was safe. MEASURED on the committed fixtures,
  // which are output from real runs: vitest writes
  // `AssertionError: expected 4 to be 5` and jest writes
  // `Error: expect(received).toBe(expected)` for the same kind of failure. So
  // reading classes out of a report turns vitest's red into `assertion-red`
  // (right) and would turn jest's into **crash-red** — "the run never reached
  // an assertion" — about a failure that is nothing but an assertion. A
  // confident wrong answer is worse than the cannot-verify it replaced, so the
  // bare class is dropped and jest keeps today's verdict with a better message.
  const fromReport = report === null
    ? []
    : errorClasses(
      report.cases.filter((c) => c.status === 'fail').map((c) => c.message ?? '').join('\n'),
    ).filter((c) => c !== 'Error');
  const classes = [...new Set([...errorClasses(out), ...fromReport])];
  const assertion = classes.find((c) => rc.assertionClasses.includes(c));
  const other = classes.find((c) => !rc.assertionClasses.includes(c));
  if (other && !assertion) {
    return { verdict: 'crash-red', cause: 'crash', why: `${other} — the run never reached an assertion` };
  }
  // THE MESSAGE, NOT JUST THE CLASS. `assertion-red` is the strongest verdict
  // this framework produces — the one that licenses a whole phase — and its
  // `why` was the bare word `AssertionError`. Measured on 2026-12-09 across the
  // four committed fixtures (node --test TAP, vitest's JSON report, junit XML,
  // a vitest console run): all four classified correctly and all four said
  // `AssertionError` and nothing else, while three of them carried
  // *expected 4 to be 5* in the output the classifier had just read.
  //
  // It matters for the question this framework cannot answer by machine. W1 and
  // W4 both end with a human reading whether a test's redness is ABOUT the
  // statement it cites, and `assertion-red  assertion  file.spec.ts` with one
  // word under it gives that reader nothing to judge. The same string is what
  // `mutants` prints for a caught mutant and what a wave prints for a hidden
  // twin that failed.
  if (assertion) {
    return { verdict: 'assertion-red', cause: 'assertion', why: assertionWhy(assertion, out, report) };
  }
  return {
    verdict: 'cannot verify',
    cause: 'unreadable',
    why: `the command exited ${status} and named no error class this gate recognises`
      // What the report DID say, when there is one. A verdict of cannot-verify
      // over a report that counted the failures reads like the run was lost,
      // and it was not: what is unknown is the CAUSE, which is the whole
      // difference between a proof and a broken harness (W5).
      + (report === null
        ? '. Add the runner\'s own spelling to redCheck.assertionClasses or redCheck.hardCrash'
        : ` — though its ${report.format} report counts ${report.counts.failed} failed of `
          + `${report.counts.tests}, so the cases RAN and the cause is what is missing. Add the `
          + "runner's own spelling to redCheck.assertionClasses or redCheck.hardCrash"),
  };
}

/**
 * What the failing assertion actually said, in one line, or the bare class when
 * the output does not carry it.
 *
 * THREE SOURCES, and every JavaScript runner this repository has a fixture for
 * is in one of them. They are asked in order of how much the run itself
 * structured the answer:
 *
 *  1. the REPORT's own failure message (vitest's and jest's `--json`, junit's
 *     `message` attribute) — the one place a message arrives already separated
 *     from the stack;
 *  2. the console line `AssertionError: expected 4 to be 5`, which is where the
 *     class was matched in the first place, so the tail is on that same line;
 *  3. TAP's `error: |-` block, because `node --test` puts the class on a
 *     `name:` line and the message several lines above it — the TAP reader
 *     records `message: null`, and widening it instead would change what
 *     `errorClasses` sees in a report and with it the classification of runs
 *     this is not about.
 *
 * ONE LINE and clipped, because a jest message is a whole diff: this string
 * sits in a gate's output next to a verdict, and a verdict that scrolls is a
 * verdict nobody reads.
 */
/** Not exported: `core/index.mjs` names what it re-exports, and a public
 *  surface with no importer is a promise nobody asked for. */
function assertionWhy(cls, out, report = null) {
  const clip = (s) => {
    const one = String(s).replace(/\s+/g, ' ').trim();
    if (one === '') return null;
    return one.length > 160 ? `${one.slice(0, 157)}…` : one;
  };
  // THE FIRST LINE of a report's message, because the rest is the stack: a
  // vitest report writes `expected 4 to be 5 // Object.is equality\n    at
  // sum.test.mjs:4:51\n    at file:///…/node_modules/.pnpm/vitest@5.1.1…`, and
  // clipping that at 160 characters spends the whole budget on a path.
  const head = (s) => clip(String(s).split('\n')[0]);
  const withClass = (msg) => (msg === null
    ? cls
    : (msg.startsWith(cls) ? msg : `${cls}: ${msg}`));
  const fromReport = (report?.cases ?? [])
    .filter((c) => c.status === 'fail')
    .map((c) => head(c.message ?? ''))
    .find((m) => m !== null) ?? null;
  if (fromReport !== null) return withClass(fromReport);
  const line = new RegExp(`^[\\s#]*(?:FAIL\\s+)?${cls}\\s*:\\s*(.+)$`, 'm').exec(String(out));
  if (line) return withClass(head(line[1]));
  const tap = tapError(out);
  if (tap !== null) return withClass(clip(tap));
  return cls;
}

/**
 * TAP's `error:` diagnostic — the whole block, which is more than its first
 * line: `node --test` writes *Expected values to be strictly equal:*, a blank
 * line, then *4 !== 5*, and the first line alone is the half with no numbers in
 * it. Read by INDENTATION, which is what a YAML block scalar means, after a
 * regex with `(?=…|$)` and the `m` flag quietly stopped at the first
 * end-of-line and returned exactly that useless half.
 */
function tapError(out) {
  const lines = String(out).split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const open = /^(\s*)error:\s*(.*)$/.exec(lines[i]);
    if (open === null) continue;
    const [, indent, rest] = open;
    if (!/^\|-?\s*$/.test(rest)) {
      const inline = /^'((?:[^'\\]|\\.)*)'\s*$/.exec(rest);
      return inline ? inline[1].replace(/\\(.)/g, '$1') : (rest === '' ? null : rest);
    }
    const body = [];
    for (let j = i + 1; j < lines.length; j += 1) {
      const deeper = /^\s*$/.test(lines[j]) || /^\s*/.exec(lines[j])[0].length > indent.length;
      if (!deeper) break;
      body.push(lines[j]);
    }
    const joined = body.join(' ').trim();
    return joined === '' ? null : joined;
  }
  return null;
}

/**
 * The run's own machine-readable report, when its output is a format a reader
 * knows. `null` when there is none, or when the reader refused it — a refused
 * report is not a report, and the text classifier below is then all there is.
 */
function readReport(out) {
  const format = detect(out);
  if (format === null || !TEST_FORMATS.includes(format)) return null;
  const r = read(format, out);
  return r.cannotVerify === null && r.counts !== null ? r : null;
}

/** Every error class the output names, in both the shapes JavaScript runners
 *  use: `SomeError:` at the start of a line, and TAP's `name: 'SomeError'`. */
export function errorClasses(out) {
  const found = [];
  for (const m of String(out).matchAll(/^[\s#]*(?:FAIL\s+)?([A-Za-z][A-Za-z0-9_]*Error)\s*:/gm)) {
    found.push(m[1]);
  }
  for (const m of String(out).matchAll(/^[\s#]*name:\s*'([A-Za-z][A-Za-z0-9_]*Error)'/gm)) {
    found.push(m[1]);
  }
  for (const m of String(out).matchAll(/\b(?:Error\s+)?\[?(ERR_[A-Z_]+)\]?/g)) {
    found.push(m[1]);
  }
  return [...new Set(found)];
}
