/**
 * Probes for the readers.
 *
 * Two halves, and the second is the one the card is really about:
 *
 *  1. every reader reads its REAL fixture and normalises to the same shape —
 *     four formats, three tools, one `{tests: 3, passed: 1, failed: 1,
 *     skipped: 1}`;
 *  2. every reader, handed something it cannot read, says so. **Never an empty
 *     pass.** `counts` is `null` rather than zeroes there, so a caller doing
 *     arithmetic on it throws instead of reading `failed === 0` as success.
 *
 * The inputs for the second half are the shapes a real run actually produces
 * when something went wrong: an empty file (the run died before writing), a
 * truncated one (it died while writing), the right format from the wrong tool,
 * and a report whose declared totals disagree with its own contents.
 */

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { read, detect, FORMATS, TEST_FORMATS } from '../_core.mjs';
import { ProbeFailure } from './_harness.mjs';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const fixture = (name) => readFileSync(join(FIXTURES, name), 'utf8');

/** fixture file → the format it was produced in. */
const REAL = [
  ['tap.txt', 'tap'],
  ['vitest-json.json', 'jest-json'],
  ['jest-json.json', 'jest-json'],
  ['junit.xml', 'junit-xml'],
  ['tsc.log', 'tsc-log'],
  ['eslint-json.json', 'eslint-json'],
];

const TRUNCATED = {
  'jest-json': '{"numTotalTests": 3, "testResults": [{"assertionRes',
  'junit-xml': '<?xml version="1.0"?>\n<testsuites name="x" tests="3"><testsuite name="y"><testca',
  'eslint-json': '[{"filePath": "a.mjs", "messages": [{"ruleId"',
  tap: 'TAP version 13\n# Subtest: S1\nnot ok 1 - S1\n',
};

/**
 * One probe per format for the two rules every reader shares, generated rather
 * than written six times — and generated so that a red check NAMES THE FORMAT.
 * The alternative was two probes with a loop inside, where a failure says "the
 * readers are red" and a reader has to open the file to learn which.
 */
const perFormat = [
  ...REAL.map(([file, format]) => ({
    id: `reads-its-real-fixture:${format}:${file}`,
    name: `${format} reads ${file}, which came out of the real tool`,
    run() {
      const r = read(format, fixture(file));
      if (r.cannotVerify !== null) {
        throw new ProbeFailure(`${file} is real ${format} output and the reader refused it: ${r.cannotVerify}`);
      }
      if (r.format !== format) throw new ProbeFailure(`the result must name its format, got ${r.format}`);
      if (r.ok !== false) {
        throw new ProbeFailure(`the captured run had a failure in it, so ok must be false, got ${r.ok}`);
      }
    },
  })),
  ...FORMATS.map((format) => ({
    id: `an-empty-input-is-not-a-pass:${format}`,
    name: `${format}: the run died before writing anything — the commonest shape of all`,
    run() {
      for (const input of ['', '   \n\n', null, undefined]) {
        const r = read(format, input);
        if (r.cannotVerify === null) {
          throw new ProbeFailure(`${format} read ${JSON.stringify(input)} as a verdict`);
        }
        if (r.counts !== null) {
          throw new ProbeFailure(
            `${format}: counts must be NULL and not zeroes when the input could not be read. ` +
            'Zeroes read as `failed === 0`, which is a pass, which is the defect this card names.',
          );
        }
        if (r.ok !== null) throw new ProbeFailure(`${format}: ok must be null, got ${r.ok}`);
      }
    },
  })),
];

export const probes = [
  ...perFormat,
  {
    id: 'baseline',
    baseline: true,
    name: 'every reader reads its real fixture, and they agree on one shape',
    run() {
      const want = { tests: 3, passed: 1, failed: 1, skipped: 1, todo: 0 };
      for (const [file, format] of REAL) {
        const r = read(format, fixture(file));
        if (r.cannotVerify !== null) {
          throw new ProbeFailure(`${file} is real ${format} output and the reader refused it: ${r.cannotVerify}`);
        }
        if (r.format !== format) throw new ProbeFailure(`${file}: the result must name its format`);
        if (!TEST_FORMATS.includes(format)) continue;
        if (JSON.stringify(r.counts) !== JSON.stringify(want)) {
          throw new ProbeFailure(
            `${file} (${format}) normalised to ${JSON.stringify(r.counts)}, and the other readers ` +
            `make ${JSON.stringify(want)} of the same three cases. "The same normalised shape" is ` +
            'this assertion, not a type.',
          );
        }
      }
    },
  },
  {
    id: 'a-report-with-the-runners-own-noise-around-it',
    name: 'MEASURED on vitest 5.1.1: the json reporter prints a line AFTER the report',
    run() {
      // The defect, dated 2026-11-30 and found by rehearsing a wave on a real
      // repository: `vitest run <file> --reporter=json --outputFile=/dev/stdout`
      // prints the report and then `JSON report written to /dev/stdout`.
      // `JSON.parse` of the whole text fails, so a correct green run read as
      // "the input is not JSON" — the adapter's promise of a report went
      // unkept and the verdict was cannot-verify. Without `--outputFile` the
      // report does not reach stdout at all, which is why the shipped
      // invocation carries it.
      //
      // The report here is the committed fixture — real output from a real run
      // — and only the noise is added, so this probe adds no hand-written
      // report and no machine paths to the corpus.
      const report = fixture('vitest-json.json');
      const clean = read('jest-json', report);
      // The second and third cases are the ones that matter, and they are the
      // measured shape: a verdict reads stdout and stderr as one string, and
      // the stderr of that run carried resolver warnings QUOTING SOURCE LINES
      // — including `import { defineConfig } from …`. So the first `{` in the
      // text is not the report's, and "the first brace to the last" reads from
      // the middle of a sentence. The quoted lines below are from that run.
      const RESOLVER_NOISE = `vitest.config.mts (2:29) [UNRESOLVED_IMPORT] Could not resolve 'vitest/config'
   ╭─[ vitest.config.mts:2:30 ]
   │
 2 │ import { defineConfig } from 'vitest/config';
   │                              ───────┬───────
   │                                     ╰───────── Module not found
`;
      const NOISE = [
        ['a trailing notice', `${report}\nJSON report written to /dev/stdout\n`],
        ['a brace in the noise before it', `${RESOLVER_NOISE}${report}`],
        ['noise on both sides, with braces in it', `${RESOLVER_NOISE}${report}\nJSON report written to /dev/stdout`],
        ['a pretty-printed report in noise', `${RESOLVER_NOISE}${JSON.stringify(JSON.parse(report), null, 2)}\ndone\n`],
      ];
      for (const [what, text] of NOISE) {
        const r = read('jest-json', text);
        if (r.cannotVerify !== null) {
          throw new ProbeFailure(
            `with ${what} around it, a real report read as: ${r.cannotVerify}. A runner that `
            + 'prints anything at all around its report would then produce no verdict.',
          );
        }
        if (JSON.stringify(r.counts) !== JSON.stringify(clean.counts)) {
          throw new ProbeFailure(
            `with ${what} around it the counters changed: ${JSON.stringify(r.counts)} against `
            + `${JSON.stringify(clean.counts)}`,
          );
        }
      }
      // And the limit of the fallback, stated: text with no JSON object in it
      // is still refused, rather than read as an empty run.
      const none = read('jest-json', 'JSON report written to /dev/stdout\n');
      if (none.cannotVerify === null) throw new ProbeFailure('a notice with no report in it read as a run');
      if (none.counts !== null) throw new ProbeFailure('a notice with no report in it produced counters');
    },
  },
  {
    id: 'a-diagnostic-reader-fills-the-other-half',
    name: 'tsc and eslint report diagnostics and no cases, and say which',
    run() {
      for (const [file, format] of [['tsc.log', 'tsc-log'], ['eslint-json.json', 'eslint-json']]) {
        const r = read(format, fixture(file));
        if (r.diagnostics.length !== 2) {
          throw new ProbeFailure(`${file}: expected the two diagnostics the real run produced, got ${r.diagnostics.length}`);
        }
        if (r.cases.length !== 0) throw new ProbeFailure(`${file}: a diagnostic reader reports no cases`);
        if (r.ok !== false) throw new ProbeFailure(`${file}: an error-severity diagnostic is not ok`);
        for (const d of r.diagnostics) {
          for (const key of ['file', 'line', 'severity', 'message']) {
            if (d[key] === null || d[key] === undefined) {
              throw new ProbeFailure(`${file}: a diagnostic with no ${key} cannot be acted on — ${JSON.stringify(d)}`);
            }
          }
        }
      }
      // tsc's codes and eslint's rule ids both land in `code`, which is what
      // makes one shape worth having.
      const tsc = read('tsc-log', fixture('tsc.log'));
      if (!/^TS\d+$/.test(tsc.diagnostics[0].code)) {
        throw new ProbeFailure(`tsc's code must be its TS number, got ${tsc.diagnostics[0].code}`);
      }
      const lint = read('eslint-json', fixture('eslint-json.json'));
      if (lint.diagnostics[0].code !== 'no-unused-vars') {
        throw new ProbeFailure(`eslint's code must be the rule id, got ${lint.diagnostics[0].code}`);
      }
    },
  },
  {
    id: 'the-tap-wrapper-is-reported-not-hidden',
    name: 'node:test emits the describe as a case, and the reader says so rather than tidying it',
    run() {
      const r = read('tap', fixture('tap.txt'));
      if (r.cases.length !== 4) {
        throw new ProbeFailure(
          `TAP carried four case lines in the real run — three leaves and the enclosing suite — ` +
          `and the reader reports ${r.cases.length}. A reader that tidies the wrapper away is ` +
          'inventing a shape the runner did not report.',
        );
      }
      const leaves = r.cases.filter((c) => c.depth > 0);
      if (leaves.length !== 3) {
        throw new ProbeFailure(`depth is how a caller tells a leaf from its wrapper, got ${JSON.stringify(r.cases.map((c) => c.depth))}`);
      }
      // And the counters, which are the honest source, still say three.
      if (r.counts.tests !== 3) throw new ProbeFailure('the trailer counters are what a caller should trust');
    },
  },
  {
    id: 'a-skipped-case-is-skipped-everywhere',
    name: 'the three statuses survive four formats',
    run() {
      for (const [file, format] of REAL.filter(([, f]) => TEST_FORMATS.includes(f))) {
        const r = read(format, fixture(file));
        const leaves = r.cases.filter((c) => c.depth === 0 || format !== 'tap');
        const statuses = new Set(leaves.map((c) => c.status));
        for (const want of ['pass', 'fail', 'skip']) {
          const found = r.cases.some((c) => c.status === want);
          if (!found) {
            throw new ProbeFailure(
              `${file} (${format}): no case reads '${want}', and the run had one of each. ` +
              `Statuses seen: ${[...statuses].join(', ')}`,
            );
          }
        }
        const failing = r.cases.find((c) => c.status === 'fail');
        if (format !== 'tap' && !failing.message) {
          throw new ProbeFailure(`${file}: a failing case must carry its message, for a reader to print`);
        }
      }
    },
  },
  {
    id: 'a-truncated-report-is-not-a-pass',
    name: 'the run died WHILE writing — half a document parses as nothing',
    run() {
      for (const [format, input] of Object.entries(TRUNCATED)) {
        const r = read(format, input);
        if (r.cannotVerify === null) {
          throw new ProbeFailure(
            `${format} accepted a truncated report: ${JSON.stringify(r.counts)}. Half a document is ` +
            'what a killed run leaves behind, and it must not read as a verdict.',
          );
        }
        if (r.counts !== null) throw new ProbeFailure(`${format}: counts must be null`);
      }
    },
  },
  {
    id: 'the-right-format-from-the-wrong-tool',
    name: 'a reader handed another format says so instead of answering about nothing',
    run() {
      const pairs = [
        ['tap', fixture('junit.xml')],
        ['junit-xml', fixture('tap.txt')],
        ['jest-json', fixture('junit.xml')],
        ['eslint-json', fixture('jest-json.json')],
        ['jest-json', fixture('eslint-json.json')],
        ['tap', fixture('jest-json.json')],
      ];
      for (const [format, input] of pairs) {
        const r = read(format, input);
        if (r.cannotVerify === null) {
          throw new ProbeFailure(
            `the ${format} reader answered about input that is not ${format}: ${JSON.stringify(r.counts)}`,
          );
        }
      }
    },
  },
  {
    id: 'a-report-that-disagrees-with-itself',
    name: 'declared totals are cross-checked, not trusted',
    run() {
      // The shape a filter matching nothing writes, and the shape a crashed run
      // leaves: a header that promises cases and a body with none.
      const empty = '<?xml version="1.0"?>\n<testsuites tests="3" failures="1">\n<testsuite name="x" tests="3"/>\n</testsuites>\n';
      const r = read('junit-xml', empty);
      if (r.cannotVerify === null) {
        throw new ProbeFailure('a report declaring tests="3" with no <testcase> must not read as a pass');
      }
      if (!r.cannotVerify.includes('tests="3"')) {
        throw new ProbeFailure(`the reason must quote what it found, got "${r.cannotVerify}"`);
      }
      // And a body that disagrees with the header, which is the subtler one.
      const one = '<?xml version="1.0"?>\n<testsuites tests="3">\n<testsuite name="x" tests="3">\n<testcase classname="x" name="only one"/>\n</testsuite>\n</testsuites>\n';
      const r2 = read('junit-xml', one);
      if (r2.cannotVerify === null) {
        throw new ProbeFailure(
          'a report declaring three cases and carrying one must not be read as one passing case — ' +
          'neither number is trustworthy once they disagree',
        );
      }
    },
  },
  {
    id: 'an-unknown-format-is-not-a-throw',
    name: 'a config naming a reader this version does not have is an adoption question',
    run() {
      const r = read('nunit-xml', '<test-run/>');
      if (r.cannotVerify === null) throw new ProbeFailure('an unknown format must be cannot-verify');
      if (!r.cannotVerify.includes('no reader')) {
        throw new ProbeFailure(`the reason must say there is no reader, got "${r.cannotVerify}"`);
      }
      if (!FORMATS.every((f) => r.cannotVerify.includes(f))) {
        throw new ProbeFailure('and it must list the formats that do exist');
      }
    },
  },
  {
    id: 'a-silent-tsc-log-is-a-pass-and-says-so',
    name: 'an empty compiler log is success AND is what "it read no files" looks like',
    run() {
      // The one reader whose empty input is legitimately a pass — and the only
      // place in this module where a blank line means green, which is why it
      // carries a flag rather than being indistinguishable.
      const r = read('tsc-log', '\n');
      if (r.cannotVerify === null) {
        throw new ProbeFailure('a completely empty input is still cannot-verify: there was no run to read');
      }
      const quiet = read('tsc-log', 'Found 0 errors.\n');
      if (quiet.cannotVerify !== null) throw new ProbeFailure(`a quiet log is a pass: ${quiet.cannotVerify}`);
      if (quiet.ok !== true || quiet.silent !== true) {
        throw new ProbeFailure(
          'a log with no diagnostic is ok AND flagged `silent`, because it is also what a compiler ' +
          `that read no files prints. Got ok=${quiet.ok} silent=${quiet.silent}`,
        );
      }
      const unparsable = read('tsc-log', 'error TS1234 something in a shape nobody parses\n');
      if (unparsable.cannotVerify === null) {
        throw new ProbeFailure('a log mentioning a TS error in an unknown shape must not read as silence');
      }
    },
  },
  {
    id: 'detect-guesses-or-admits-it-cannot',
    name: 'a caller with output and no declaration, and the one answer that is never a guess',
    run() {
      for (const [file, format] of REAL) {
        const got = detect(fixture(file));
        if (got !== format) throw new ProbeFailure(`${file}: detect said ${got}, not ${format}`);
      }
      for (const input of ['', 'hello', '{"a":1}', '<html></html>', 'FAIL src/a.test.ts']) {
        const got = detect(input);
        if (got !== null) {
          throw new ProbeFailure(
            `detect guessed '${got}' for ${JSON.stringify(input)}. Guessing is how a reader answers ` +
            'confidently about the wrong thing.',
          );
        }
      }
    },
  },
  {
    id: 'the-classifier-reads-the-report-not-a-regex',
    name: "red-check's collection answer comes from TAP's counters, with no pattern behind it",
    async run() {
      const { classify } = await import('../red-check.mjs');
      const { validate } = await import('../_core.mjs');
      const rc = validate({ redCheck: { run: 'x {file}' } }).redCheck;
      if (rc.noTests.some((p2) => /# tests 0/.test(p2))) {
        throw new ProbeFailure(
          'a `# tests 0` pattern is back in redCheck.noTests. TAP\'s trailer is the reader\'s job ' +
          'now: a config list parsing a runner\'s format one line at a time is a reader with no ' +
          'fixture behind it.',
        );
      }
      const none = classify({ status: 1, out: 'TAP version 13\n1..0\n# tests 0\n# fail 0\n' }, rc);
      if (none.cause !== 'collection' || !String(none.why).includes('report counts 0')) {
        throw new ProbeFailure(`a TAP report counting zero must be a collection cannot-verify from the REPORT, got ${JSON.stringify(none)}`);
      }
      const real = classify({ status: 1, out: fixture('tap.txt') }, rc);
      if (real.cause !== 'assertion') {
        throw new ProbeFailure(`the real TAP fixture counts three tests and one assertion failure, got ${JSON.stringify(real)}`);
      }
    },
  },
  {
    id: 'a-report-overrules-a-text-match-and-says-so',
    name: 'the one thing a pattern list structurally cannot do',
    async run() {
      const { classify } = await import('../red-check.mjs');
      const { validate } = await import('../_core.mjs');
      const rc = validate({ redCheck: { run: 'x {file}' } }).redCheck;
      // A runner whose text says nothing ran while its own counters say three
      // did. Either could be the lie, so the verdict is cannot-verify and the
      // disagreement is printed — a classifier preferring one silently would be
      // guessing in the dark half the time.
      const out = 'TAP version 13\n# No test files found\nnot ok 1 - S1\n# tests 3\n# fail 1\n';
      const r = classify({ status: 1, out }, rc);
      if (r.verdict !== 'cannot verify' || r.cause !== 'collection') {
        throw new ProbeFailure(`a contradiction must be cannot-verify, got ${JSON.stringify(r)}`);
      }
      for (const needle of ['No test files found', 'counts 3', 'disagree']) {
        if (!String(r.why).includes(needle)) {
          throw new ProbeFailure(`the reason must mention ${JSON.stringify(needle)}, got "${r.why}"`);
        }
      }
    },
  },
  {
    id: 'the-fixtures-carry-no-machine-details',
    name: 'a committed fixture is output from a real run, so capturing one is a privacy step',
    run() {
      const FORBIDDEN = [
        [/\/Users\/(?!dev\b)[a-z0-9._-]+/i, 'a home directory'],
        [/hostname="(?!redacted")[^"]+"/i, 'a machine hostname'],
        [/\/private\/tmp\//, 'a temporary path'],
        [/claude-\d+/, 'a session directory'],
      ];
      for (const [file] of REAL) {
        const text = fixture(file);
        for (const [re, what] of FORBIDDEN) {
          const m = re.exec(text);
          if (m !== null) {
            throw new ProbeFailure(
              `${file} carries ${what}: ${JSON.stringify(m[0])}. Output from a real run carries the ` +
              'environment it ran in, and a fixture is committed and may go public.',
            );
          }
        }
      }
    },
  },
  {
    id: 'every-fixture-this-pack-reads-is-tracked-by-git',
    name: 'a fixture that exists in one working tree and in no clone',
    run() {
      // MEASURED on 2026-12-02, by cloning this repository and running `ready`
      // in the clone: `tsc.log` was NOT COMMITTED — `*.log` in .gitignore
      // swallowed it — so five probes in this pack ENOENT'd and the committed
      // tree said NOT READY for anybody who cloned it. It passed everywhere
      // else because the file existed, untracked, in one working tree.
      //
      // `git ls-files` and not `existsSync`: existence is what every other
      // probe here already assumes, and the defect was that existence and
      // being committed are different facts.
      const res = spawnSync('git', ['ls-files', '--error-unmatch', ...REAL.map(([f]) => f)], {
        cwd: FIXTURES, encoding: 'utf8',
      });
      if (res.error !== undefined) return;            // no git: this check cannot run, and says nothing
      if (res.status !== 0) {
        throw new ProbeFailure(
          `a fixture this pack reads is not tracked by git:\n         ${(res.stderr || '').trim()}\n`
          + '         A fixture captured from a real tool is the evidence this seam rests on, and an '
          + 'untracked one makes the probe pass in the tree that captured it and nowhere else. '
          + 'Check .gitignore — `*.log` is the one that has done this.',
        );
      }
    },
  },
];
