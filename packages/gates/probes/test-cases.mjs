/**
 * Probes for the case scanner.
 *
 * Six of these are not hypotheses. The scanner was run over **1 235 real test
 * files** in three repositories while it was being written, and each of the six
 * named below is a defect that run found, with the count it cost. They are
 * probes rather than a changelog because every one of them is silent: the
 * scanner reported a file as CANNOT VERIFY, or counted a case that does not
 * exist, and nothing but a count told anybody.
 *
 * The fixtures are written here rather than copied out of those repositories,
 * so the probe set stays hermetic and this framework carries no other
 * project's test code. What is reproduced is the SHAPE, which is what the
 * defect was about. The corpus run itself lives in `tools/case-scan.mjs`.
 *
 * The seventh group is the honest-unknown contract: `.each`, a computed name,
 * an enclosure and an unknown modifier must each make the file NON-ENUMERABLE.
 * A scanner that quietly counted those would hand red-check a number that is
 * too small, and an undercount is the one direction a gate must never fail in.
 */

import { listCases, caseDiff, codeOnly } from '../_core.mjs';
import { ProbeFailure } from './_harness.mjs';

const BASE = `import { describe, it, expect } from 'vitest';

describe('outer', () => {
  describe('inner', () => {
    it('leaf case', () => { expect(1).toBe(1); });
    it.skip('a skipped one', () => {});
  });
  test('sibling', async () => {});
  it.only('focused', () => {});
});
it('top level', () => {});
`;

function enumerated(source, what, opts) {
  const r = listCases(source, opts);
  if (!r.enumerable) {
    throw new ProbeFailure(
      `${what}: the file should be enumerable, and it is not.\n` +
      [...r.unresolved, ...r.foreign, ...r.unparsable]
        .map((u) => `  line ${u.line}: ${u.head ?? ''} ${u.reason ?? ''}`).join('\n'),
    );
  }
  return r;
}

function notEnumerable(source, needle, what) {
  const r = listCases(source);
  if (r.enumerable) {
    throw new ProbeFailure(
      `${what}: the file must NOT be enumerable — it was, with ${r.cases.length} case(s) ` +
      `(${r.cases.map((c) => c.key).join(', ')})`,
    );
  }
  if (r.count !== null) throw new ProbeFailure(`${what}: a non-enumerable file must have count null`);
  const reasons = [...r.unresolved, ...r.foreign, ...r.unparsable]
    .map((u) => `${u.head ?? ''} ${u.reason ?? ''}`).join(' | ');
  if (!reasons.includes(needle)) {
    throw new ProbeFailure(`${what}: the reason must mention ${JSON.stringify(needle)}, got: ${reasons}`);
  }
  return r;
}

function names(r) {
  return r.cases.map((c) => c.name);
}

export const probes = [
  {
    id: 'baseline',
    name: 'nesting, the suite path and the diff key, on a file with nothing wrong',
    run() {
      const r = enumerated(BASE, 'baseline');
      const want = [
        'outer > inner > leaf case',
        'outer > inner > a skipped one',
        'outer > sibling',
        'outer > focused',
        'top level',
      ];
      if (JSON.stringify(names(r)) !== JSON.stringify(want)) {
        throw new ProbeFailure(`baseline names:\n  got  ${JSON.stringify(names(r))}\n  want ${JSON.stringify(want)}`);
      }
      // The key cuts the OUTER suites on purpose.
      if (r.cases[0].key !== 'inner::leaf case') {
        throw new ProbeFailure(`the key must be <innermost suite>::<case>, got ${r.cases[0].key}`);
      }
      if (r.cases[4].key !== '::top level') {
        throw new ProbeFailure(`a case with no suite keys on the empty suite, got ${r.cases[4].key}`);
      }
      const inert = r.inert.map((c) => `${c.inert}:${c.title}`).sort();
      if (JSON.stringify(inert) !== JSON.stringify(['only:focused', 'skip:a skipped one'])) {
        throw new ProbeFailure(`the inert cases were not both found: ${JSON.stringify(inert)}`);
      }
    },
  },
  {
    id: 'not-in-a-comment-or-a-string',
    name: 'a case head inside a comment, a string or a regex is not a case',
    run() {
      const source = `import { it } from 'vitest';
// it('commented out', () => {});
/* it('in a block comment', () => {});
   it.only('and this one', () => {}); */
const sql = "it('inside a double-quoted string')";
const other = 'it("inside a single-quoted one")';
const re = /it\\('in a regex'\\)/;
it('the only real case', () => {});
`;
      const r = enumerated(source, 'masking');
      if (r.cases.length !== 1 || r.cases[0].title !== 'the only real case') {
        throw new ProbeFailure(`masking: expected one case, got ${JSON.stringify(names(r))}`);
      }
      // And the inert scan must not fire on the commented `.only` either —
      // the regex-based copy of this rule in one source repository does.
      if (r.inert.length !== 0) {
        throw new ProbeFailure(`masking: a commented \`.only\` was reported as inert: ${JSON.stringify(r.inert)}`);
      }
    },
  },
  {
    id: 'an-apostrophe-in-template-text',
    name: "MEASURED, 107 files: `the squatter's token ${x}` is template TEXT, not a string",
    run() {
      const source = `import { it, expect } from 'vitest';
it('first', () => {
  expect(reply.status, \`S11: the squatter's token on \${method} \${path}\`).toBe(401);
});
it('second', () => {
  expect(list, \`the model's \${name} is a second copy\`).toBe(constant);
});
`;
      const r = enumerated(source, "an apostrophe in template text");
      if (r.cases.length !== 2) {
        throw new ProbeFailure(`expected both cases, got ${JSON.stringify(names(r))}`);
      }
      // The direct form of the same defect: the mask must carry no state across
      // the apostrophe, so the code after the literal is still code.
      const { unparsable } = codeOnly(source);
      if (unparsable.length > 0) {
        throw new ProbeFailure(`codeOnly reported ${JSON.stringify(unparsable)} — template text is not a string`);
      }
    },
  },
  {
    id: 'a-dotted-head',
    name: "MEASURED, 662 sites: Playwright's suite head is `test.describe`, not a modifier",
    run() {
      const source = `import { test, expect } from '@playwright/test';

test.describe('a group', () => {
  test('a case', async ({ page }) => { await page.goto('/'); });
  test.describe('nested', () => {
    test('deeper', async () => {});
  });
});
`;
      const r = enumerated(source, 'a dotted head');
      const want = ['a group > a case', 'a group > nested > deeper'];
      if (JSON.stringify(names(r)) !== JSON.stringify(want)) {
        throw new ProbeFailure(`dotted head:\n  got  ${JSON.stringify(names(r))}\n  want ${JSON.stringify(want)}`);
      }
    },
  },
  {
    id: 'a-hook-is-not-a-case',
    name: 'MEASURED, 164 sites: `test.beforeAll` and `test.use` declare a hook',
    run() {
      const source = `import { test } from '@playwright/test';

test.use({ locale: 'lt-LT' });
test.beforeAll(async () => {});
test.beforeEach(async ({ page }) => { await page.goto('/'); });
test.afterEach(async () => {});
test.describe.configure({ mode: 'serial' });
test('the one case', async () => {});
test.step;
`;
      const r = enumerated(source, 'a hook');
      if (r.cases.length !== 1 || r.cases[0].title !== 'the one case') {
        throw new ProbeFailure(`a hook was counted or refused: ${JSON.stringify(names(r))}`);
      }
    },
  },
  {
    id: 'a-member-call-is-not-a-head',
    name: 'MEASURED, 407 sites: `/\\.ts$/.test(f)` is a regex match, not a case',
    run() {
      const source = `import { it, expect } from 'vitest';

function walk(entry) {
  if (!/\\.ts$/.test(entry) || /\\.(spec|test)\\.ts$/.test(entry)) return [];
  return [entry];
}
const names = all.filter((n) => /^.+Dto[A-Z]/.test(n));
it('the one case', () => { expect(walk('a.ts')).toEqual(['a.ts']); });
`;
      const r = enumerated(source, 'a member call');
      if (r.cases.length !== 1) {
        throw new ProbeFailure(`a member call was read as a head: ${JSON.stringify(names(r))} / ${JSON.stringify(r.unresolved)}`);
      }
    },
  },
  {
    id: 'a-watched-head-as-a-receiver',
    name: 'MEASURED, 74 sites: `context.newPage()` is an object, not a mocha suite',
    run() {
      const source = `import { test } from '@playwright/test';

test('opens a second page', async ({ context }) => {
  const page = await context.newPage();
  await context.close();
});
`;
      const r = enumerated(source, 'a watched head as a receiver');
      if (r.cases.length !== 1) throw new ProbeFailure(`expected one case, got ${JSON.stringify(names(r))}`);
      // Called directly it is still watched: in mocha it IS a suite head, and
      // this framework will not guess which runner is in the room.
      const bare = listCases("context('a group', () => { it('x', () => {}); });");
      if (bare.enumerable || bare.foreign.length !== 1 || bare.foreign[0].head !== 'context') {
        throw new ProbeFailure(`a bare context( call must be reported as a watched head: ${JSON.stringify(bare.foreign)}`);
      }
      // And a repository that declares it gets its cases.
      const declared = enumerated(
        "context('a group', () => { it('x', () => {}); });",
        'a declared mocha head',
        { suiteHeads: ['describe', 'context'], testHeads: ['it', 'specify'] },
      );
      if (declared.cases[0].name !== 'a group > x') {
        throw new ProbeFailure(`declaring the head must enumerate it, got ${JSON.stringify(names(declared))}`);
      }
    },
  },
  {
    id: 'a-postfix-non-null-is-division',
    name: 'MEASURED: `width! / height!` is TypeScript, not an unterminated regex',
    run() {
      const source = `import { it, expect } from 'vitest';
it('ratio', () => {
  expect(meta.width! / meta.height!).toBeCloseTo(2, 1);
});
it('negation still opens a regex', () => {
  expect(!/\\.ts$/.test('a.js')).toBe(true);
});
`;
      const r = enumerated(source, 'a postfix non-null assertion');
      if (r.cases.length !== 2) throw new ProbeFailure(`expected two cases, got ${JSON.stringify(names(r))}`);
    },
  },
  {
    id: 'each-is-honestly-unknown',
    name: '`.each` is N cases named by the runner, so the count is null',
    run() {
      const r = notEnumerable(
        `it.each([[1, 2], [3, 4]])('adds %i and %i', (a, b) => {});\nit('a plain one', () => {});\n`,
        '.each',
        'an each table',
      );
      // The plain case is still listed: a file can be partly readable, and the
      // COUNT is what becomes unknown.
      if (r.cases.length !== 1) {
        throw new ProbeFailure(`the readable case should still be listed, got ${JSON.stringify(names(r))}`);
      }
    },
  },
  {
    id: 'a-computed-name-is-honestly-unknown',
    name: 'a name resolved at runtime is not in the text, so it is not enumerated',
    run() {
      notEnumerable(
        'const what = "x";\nit(`S1: ${what} arrives`, () => {});\n',
        'not a literal',
        'a template name with a substitution',
      );
      notEnumerable('it(NAME, () => {});\n', 'not a literal', 'a variable name');
      notEnumerable("it('a' + suffix, () => {});\n", 'not a literal', 'a concatenated name');
    },
  },
  {
    id: 'an-enclosure-is-honestly-unknown',
    name: 'a case inside a loop or a callback has an unknown multiplicity',
    run() {
      notEnumerable(
        "for (const lang of ['lt', 'en']) {\n  it('renders', () => {});\n}\n",
        'inside a loop',
        'a for loop',
      );
      notEnumerable(
        "['lt', 'en'].forEach((lang) => {\n  it('renders', () => {});\n});\n",
        'inside a callback',
        'a forEach callback',
      );
      // And a describe whose BODY is the ordinary arrow callback is not an
      // enclosure: every real test file is one of those.
      enumerated("describe('g', () => {\n  it('a', () => {});\n});\n", 'an ordinary describe body');
    },
  },
  {
    id: 'an-unknown-modifier-fails-closed',
    name: '`test.extend({…})` renames the head, so the file reads CANNOT VERIFY',
    run() {
      notEnumerable(
        "const myTest = test.extend({ fixture: async ({}, use) => use(1) });\nmyTest('a case', () => {});\n",
        'unknown modifier',
        'test.extend',
      );
    },
  },
  {
    id: 'the-diff-by-key',
    name: 'added, removed and kept — and an outer rename churns only its direct children',
    run() {
      const before = listCases(BASE);
      const after = listCases(BASE.replace("describe('outer'", "describe('renamed outer'"));
      const d = caseDiff(before, after);
      if (!d.comparable) throw new ProbeFailure('two enumerable listings must be comparable');
      // The key is `<innermost suite>::<case>`, so renaming `outer` moves the
      // cases DIRECTLY inside it and leaves the ones nested in `inner` alone.
      // That is the whole reason the key cuts the outer suites, and it is also
      // the exact limit of the rule — worth a probe rather than a claim that
      // the diff is rename-proof, which it is not.
      const kept = d.kept.map((c) => c.key).sort();
      if (!kept.includes('inner::leaf case') || !kept.includes('inner::a skipped one')) {
        throw new ProbeFailure(`a case nested below the renamed suite must be kept, got ${JSON.stringify(kept)}`);
      }
      const churned = [...d.added, ...d.removed].map((c) => c.key).sort();
      const wantChurn = ['outer::focused', 'outer::sibling', 'renamed outer::focused', 'renamed outer::sibling'];
      if (JSON.stringify(churned) !== JSON.stringify(wantChurn)) {
        throw new ProbeFailure(
          `only the direct children should churn:\n  got  ${JSON.stringify(churned)}\n  want ${JSON.stringify(wantChurn)}`,
        );
      }
      const added = caseDiff(before, listCases(BASE.replace("it('top level'", "it('brand new');\nit('top level'")));
      if (added.added.length !== 1 || added.added[0].key !== '::brand new') {
        throw new ProbeFailure(`a new case must show as added, got ${JSON.stringify(added.added.map((c) => c.key))}`);
      }
      const removed = caseDiff(before, listCases(BASE.replace("    it('leaf case', () => { expect(1).toBe(1); });\n", '')));
      if (removed.removed.length !== 1 || removed.removed[0].key !== 'inner::leaf case') {
        throw new ProbeFailure(`a deleted case must show as removed, got ${JSON.stringify(removed.removed.map((c) => c.key))}`);
      }
      const bent = caseDiff(before, listCases(BASE.replace("test('sibling'", "test.skip('sibling'")));
      if (bent.nowInert.length !== 1 || bent.nowInert[0].key !== 'outer::sibling') {
        throw new ProbeFailure(`a case that became inert must be named, got ${JSON.stringify(bent.nowInert)}`);
      }
    },
  },
  {
    id: 'a-diff-against-an-unknown-is-not-a-diff',
    name: 'if either side was not enumerable the diff is not comparable',
    run() {
      const good = listCases(BASE);
      const bad = listCases("it.each([[1]])('x %i', () => {});\n");
      if (caseDiff(good, bad).comparable || caseDiff(bad, good).comparable) {
        throw new ProbeFailure(
          'a listing that could not be enumerated must not compare as a diff — ' +
          '"no cases" and "cases nobody could name" are the same empty list',
        );
      }
    },
  },
  {
    id: 'an-unterminated-literal-is-reported',
    name: 'a file the scanner cannot read says so instead of returning zero cases',
    run() {
      notEnumerable("it('unclosed, () => {});\n", 'unterminated', 'an unclosed string');
      notEnumerable('/* never closed\nit(\'x\', () => {});\n', 'unterminated block comment', 'an unclosed comment');
      notEnumerable('const a = `never closed;\n', 'unterminated template', 'an unclosed template');
    },
  },
];
