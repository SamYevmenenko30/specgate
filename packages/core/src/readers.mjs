/**
 * readers.mjs — one reader per output format, all returning the same shape.
 *
 * A reader with no fixture is a parser nobody has tested against real output,
 * so every reader here has one, captured from the real tool
 * (`packages/gates/probes/fixtures/`, with provenance in that directory's
 * README). The source repositories keep four readers between them and share
 * none; `tsc`'s log is parsed in one, jest's JSON in another, NUnit's XML in a
 * third, and each was written against what its author remembered of the format.
 *
 * ── The shape, and the one rule it exists to enforce ───────────────────────
 *
 *   {
 *     format,                      // which reader answered
 *     ok,                          // true | false | null — null means UNREAD
 *     counts,                      // {tests, passed, failed, skipped, todo}
 *                                  //   or NULL when the input could not be read
 *     cases: [{name, suite, file, status, message}],
 *     diagnostics: [{file, line, column, code, severity, message}],
 *     cannotVerify,                // null, or why it could not be read
 *   }
 *
 * **`counts` is `null` when the input could not be read, not zeroes.** That is
 * the whole point of the fourth bullet on this card: a reader that returns an
 * empty pass is worse than no reader, because `failed === 0` then reads as
 * success and the caller never asks why. With `null`, arithmetic on it throws
 * where a reader has failed, which is the direction a gate must fail in.
 *
 * Two families fill different halves and each says which: a TEST reader fills
 * `counts` and `cases`; a DIAGNOSTIC reader (`tsc`, a linter) fills
 * `diagnostics` and leaves `cases` empty. One shape so a caller can hold both
 * without knowing which it has.
 *
 * ── No XML or YAML dependency, deliberately ────────────────────────────────
 *
 * This package has no dependencies and that is a property probes hold in
 * place, so the JUnit reader is an attribute scan rather than a parse. What it
 * therefore cannot do is written down: nested CDATA, namespaced attributes and
 * entities beyond the five predefined ones. An input it cannot read is
 * `cannotVerify`, never a silent zero — which is the same rule as above and
 * the reason a hand-rolled scan is acceptable here at all.
 */

export const FORMATS = ['tap', 'jest-json', 'junit-xml', 'tsc-log', 'eslint-json'];

/** Readers that answer about CASES, as opposed to diagnostics. */
export const TEST_FORMATS = ['tap', 'jest-json', 'junit-xml'];

const EMPTY = { tests: 0, passed: 0, failed: 0, skipped: 0, todo: 0 };

function unread(format, why) {
  return { format, ok: null, counts: null, cases: [], diagnostics: [], cannotVerify: why };
}

function result(format, { counts, cases = [], diagnostics = [] }) {
  const failed = counts.failed > 0 || diagnostics.some((d) => d.severity === 'error');
  return { format, ok: !failed, counts, cases, diagnostics, cannotVerify: null };
}

/**
 * Read `text` as `format`. An unknown format is cannot-verify rather than a
 * throw: a config naming a reader this version does not have is an adoption
 * question, not a crash.
 */
export function read(format, text) {
  if (!FORMATS.includes(format)) {
    return unread(format, `no reader for '${format}' — one of ${FORMATS.join(', ')}`);
  }
  const body = String(text ?? '');
  if (body.trim() === '') {
    return unread(format, 'the input is empty, which is not a run that passed');
  }
  switch (format) {
    case 'tap': return readTap(body);
    case 'jest-json': return readJestJson(body);
    case 'junit-xml': return readJunitXml(body);
    case 'tsc-log': return readTscLog(body);
    default: return readEslintJson(body);
  }
}

/**
 * Which format this text looks like. For a caller that has output and no
 * declaration — `null` when nothing matches, because guessing is how a reader
 * answers confidently about the wrong thing.
 */
export function detect(text) {
  const body = String(text ?? '');
  if (/^TAP version \d+/m.test(body)) return 'tap';
  if (/<testsuites?\b/.test(body)) return 'junit-xml';
  if (/"numTotalTests"\s*:/.test(body)) return 'jest-json';
  if (/^\s*\[\s*\{[\s\S]*"messages"\s*:/.test(body)) return 'eslint-json';
  if (/^\S.*\(\d+,\d+\): (error|warning) TS\d+:/m.test(body)) return 'tsc-log';
  return null;
}

/**
 * node:test's TAP. The counters in the trailer are what this reads — they are
 * the only numbers in the format that are not a per-case line, and
 * `# tests 0` is how "the filter matched nothing" looks (measured: with a
 * non-matching `--test-name-pattern` the wrapper still counts as one passing
 * test, so the counters are the only honest source).
 */
function readTap(body) {
  if (!/^TAP version \d+/m.test(body)) {
    return unread('tap', 'no `TAP version` line, so this is not TAP output');
  }
  const counter = (name) => {
    const m = new RegExp(`^#\\s*${name}\\s+(\\d+)\\s*$`, 'm').exec(body);
    return m === null ? null : Number(m[1]);
  };
  const tests = counter('tests');
  if (tests === null) {
    return unread('tap', 'no `# tests <n>` trailer — the run did not finish, or it is not node:test TAP');
  }
  const counts = {
    tests,
    passed: counter('pass') ?? 0,
    failed: counter('fail') ?? 0,
    skipped: counter('skipped') ?? 0,
    todo: counter('todo') ?? 0,
  };
  const cases = [];
  // `not ok 1 - <name>` / `ok 1 - <name>`, with the directive TAP puts after a
  // `#` on the same line. Indentation is how node:test nests subtests, and the
  // deepest line is the case: a parent suite repeats its children's failure.
  for (const line of body.split('\n')) {
    const m = /^(\s*)(not ok|ok)\s+\d+\s*-\s*(.+?)\s*(?:#\s*(SKIP|TODO)\b.*)?$/.exec(line);
    if (m === null) continue;
    const [, indent, mark, name, directive] = m;
    cases.push({
      name,
      suite: null,
      file: null,
      depth: indent.length,
      status: directive === 'SKIP' ? 'skip' : directive === 'TODO' ? 'todo' : mark === 'ok' ? 'pass' : 'fail',
      message: null,
    });
  }
  return result('tap', { counts, cases });
}

/** jest's `--json`, which vitest's `--reporter=json` also emits. */
/**
 * The end of a JSON object that starts at `from`, string-aware. `-1` when it
 * does not close.
 */
function matchBrace(body, from) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = from; i < body.length; i += 1) {
    const ch = body[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * THE WHOLE TEXT IS RARELY JUST THE REPORT, and the noise is rarely clean.
 *
 * Measured on 2026-11-30, vitest 5.1.1 in a real repository: with
 * `--reporter=json --outputFile=/dev/stdout` the report arrives on stdout
 * followed by `JSON report written to /dev/stdout`, and the run's STDERR — the
 * same string, because a verdict reads both — carried resolver warnings
 * quoting source lines, including `import { defineConfig } from …`. So:
 *
 *  - `JSON.parse` of the whole text fails, and a correct run read as "the
 *    input is not JSON". The promise of a report went unkept and the verdict
 *    was CANNOT VERIFY, on four runs out of four in that rehearsal.
 *  - the obvious fix — the first `{` to the last `}` — fails too, and this is
 *    the half worth recording: the first `{` was inside a quoted source line,
 *    so the slice began mid-sentence. "It is only noise around the report" is
 *    not a thing a reader may assume.
 *
 * Hence: the whole text, then any LINE that carries `numTotalTests` (which is
 * where a one-line report lives), then a brace match from each `{` before that
 * key, nearest first and bounded. Nothing here assembles a report out of two,
 * and a text with no parsable object in it is still refused.
 */
function extractJson(body, key) {
  try {
    const whole = JSON.parse(body);
    if (whole !== null && typeof whole === 'object') return whole;
  } catch { /* the usual case: the report is not alone */ }
  const at = body.indexOf(key);
  if (at === -1) return null;
  for (const line of body.split('\n')) {
    if (!line.includes(key)) continue;
    try {
      const one = JSON.parse(line.trim());
      if (one !== null && typeof one === 'object') return one;
    } catch { /* a multi-line report, or a line with noise on it */ }
  }
  const starts = [];
  for (let i = at; i >= 0 && starts.length < 64; i -= 1) if (body[i] === '{') starts.push(i);
  for (const from of starts) {
    const end = matchBrace(body, from);
    if (end === -1) continue;
    try {
      const one = JSON.parse(body.slice(from, end + 1));
      if (one !== null && typeof one === 'object') return one;
    } catch { /* this `{` opened something else */ }
  }
  return null;
}

function readJestJson(body) {
  const parsed = extractJson(body, '"numTotalTests"');
  if (parsed === null) {
    return unread(
      'jest-json',
      'no jest or vitest JSON report in the input — neither the whole text nor any object in it '
      + 'parses as one',
    );
  }
  if (parsed === null || typeof parsed !== 'object' || typeof parsed.numTotalTests !== 'number') {
    return unread('jest-json', 'no `numTotalTests`, so this is not a jest or vitest JSON report');
  }
  const counts = {
    tests: parsed.numTotalTests,
    passed: parsed.numPassedTests ?? 0,
    failed: parsed.numFailedTests ?? 0,
    skipped: parsed.numPendingTests ?? 0,
    todo: parsed.numTodoTests ?? 0,
  };
  const cases = [];
  for (const suite of parsed.testResults ?? []) {
    for (const c of suite.assertionResults ?? suite.testResults ?? []) {
      cases.push({
        name: c.fullName ?? c.title ?? null,
        suite: Array.isArray(c.ancestorTitles) ? c.ancestorTitles.join(' > ') : null,
        file: suite.name ?? suite.testFilePath ?? null,
        depth: Array.isArray(c.ancestorTitles) ? c.ancestorTitles.length : 0,
        status: c.status === 'passed' ? 'pass'
          : c.status === 'failed' ? 'fail'
            : c.status === 'todo' ? 'todo' : 'skip',
        message: (c.failureMessages ?? [])[0] ?? null,
      });
    }
  }
  return result('jest-json', { counts, cases });
}

const ATTR = (text, name) => {
  const m = new RegExp(`\\b${name}="([^"]*)"`).exec(text);
  return m === null ? null : decodeXml(m[1]);
};

/** The five predefined entities, and nothing else — see the header. */
function decodeXml(s) {
  return String(s)
    .replaceAll('&lt;', '<').replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"').replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&');
}

/**
 * JUnit XML, as an attribute scan. The counters live on `<testsuites>` when
 * there is one and on `<testsuite>` otherwise, and a case is skipped or failed
 * by the presence of a child element rather than by an attribute — which is
 * the one thing about this format that a naive reader gets wrong.
 */
function readJunitXml(body) {
  if (!/<testsuites?\b/.test(body)) {
    return unread('junit-xml', 'no `<testsuite>` element, so this is not JUnit XML');
  }
  const cases = [];
  // Each `<testcase …>` with its body up to the matching close (or the
  // self-closing slash), so `<failure>` and `<skipped>` can be seen.
  const re = /<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g;
  for (const m of body.matchAll(re)) {
    const attrs = m[1];
    const inner = m[3] ?? '';
    const status = /<failure\b|<error\b/.test(inner) ? 'fail'
      : /<skipped\b/.test(inner) ? 'skip' : 'pass';
    const failure = /<(?:failure|error)\b([^>]*)/.exec(inner);
    cases.push({
      name: ATTR(attrs, 'name'),
      suite: ATTR(attrs, 'classname'),
      file: ATTR(attrs, 'file') ?? ATTR(attrs, 'classname'),
      depth: 0,
      status,
      message: failure === null ? null : ATTR(failure[1], 'message'),
    });
  }
  if (cases.length === 0) {
    // A report with no case is not a pass: it is the shape a filter matching
    // nothing writes, and the shape a crashed run leaves behind.
    const declared = Number(ATTR(body, 'tests') ?? '0');
    if (declared > 0) {
      return unread('junit-xml', `the report declares tests="${declared}" and carries no <testcase>`);
    }
    return unread('junit-xml', 'the report carries no <testcase>, which is not a run that passed');
  }
  const counts = {
    tests: cases.length,
    passed: cases.filter((c) => c.status === 'pass').length,
    failed: cases.filter((c) => c.status === 'fail').length,
    skipped: cases.filter((c) => c.status === 'skip').length,
    todo: 0,
  };
  // The declared totals are cross-checked rather than trusted: a reader that
  // believed the attribute would report a pass for a report whose cases say
  // otherwise.
  const declared = Number(ATTR(body, 'tests') ?? String(counts.tests));
  if (Number.isFinite(declared) && declared !== counts.tests) {
    return unread(
      'junit-xml',
      `the report declares tests="${declared}" and carries ${counts.tests} <testcase> element(s) — ` +
      'the two disagree, so neither is trustworthy',
    );
  }
  return result('junit-xml', { counts, cases });
}

/** `tsc --noEmit --pretty false`: one diagnostic per line. */
function readTscLog(body) {
  const diagnostics = [];
  for (const line of body.split('\n')) {
    const m = /^(.+?)\((\d+),(\d+)\):\s*(error|warning)\s+(TS\d+):\s*(.*)$/.exec(line.trim());
    if (m === null) continue;
    diagnostics.push({
      file: m[1], line: Number(m[2]), column: Number(m[3]),
      severity: m[4], code: m[5], message: m[6],
    });
  }
  if (diagnostics.length === 0) {
    // An EMPTY tsc log is the ordinary success case — and it is also what "the
    // compiler read no files" looks like, which is why a caller must check
    // `filesChecked` from its own run rather than reading silence as proof.
    // Said here because one source repository recorded exactly that confusion.
    if (/error TS\d+/.test(body)) {
      return unread('tsc-log', 'the log mentions a TS error in a shape this reader could not parse');
    }
    return { ...result('tsc-log', { counts: { ...EMPTY } }), silent: true };
  }
  return result('tsc-log', { counts: { ...EMPTY }, diagnostics });
}

/** eslint's `-f json`: one object per file, each with `messages`. */
function readEslintJson(body) {
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch (err) {
    return unread('eslint-json', `the input is not JSON — ${String(err.message).split('\n')[0]}`);
  }
  if (!Array.isArray(parsed)) {
    return unread('eslint-json', 'an eslint JSON report is an array of files');
  }
  const diagnostics = [];
  for (const file of parsed) {
    if (file === null || typeof file !== 'object' || !Array.isArray(file.messages)) {
      return unread('eslint-json', 'a file entry carries no `messages` array');
    }
    for (const m of file.messages) {
      diagnostics.push({
        file: file.filePath ?? null,
        line: m.line ?? null,
        column: m.column ?? null,
        severity: m.severity === 2 ? 'error' : 'warning',
        code: m.ruleId ?? null,
        message: m.message ?? null,
      });
    }
  }
  return result('eslint-json', { counts: { ...EMPTY }, diagnostics });
}
