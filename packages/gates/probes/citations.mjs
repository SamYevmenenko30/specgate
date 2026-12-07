/**
 * Probes for `citations` — and for the two things it needed from elsewhere: the
 * shared `ticketOf`, and spec-gate's refusal of the dotted form.
 *
 * Half of this pack is pure functions, because half of this gate is a grammar:
 * which forms of a qualified citation are read, what scopes a bare one, what a
 * missing id means. The other half builds a git repository, because the orphan
 * lane reads the merge base and the migration writes files.
 *
 * Four of the probes here replay a defect this gate had on the largest corpus
 * before the measurement killed it: a citation read from a COMMENT, a scope
 * taken from `ADR-0004`, a describe chain naming two tickets, and an index
 * built from the branch's specs alone.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { gitScratch, runGate, assertStatus, assertOut, assertNotOut, ProbeFailure } from './_harness.mjs';

import {
  readQualified, bareIds, statementIndex, caseCitations, resolveCitations, presence, orphans,
  qualifications, qualifyTitle, qualifiedId, dottedStatements, idHint, onlyTicket, ticketRe,
  ticketOf, parseSpec, CitationError, CITATION_FORMS,
} from '../_core.mjs';

// ── helpers ────────────────────────────────────────────────────────────────

function eq(actual, want, what) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(want);
  if (a !== b) throw new ProbeFailure(`${what}: expected ${b}, got ${a}`);
}

function ok(cond, what) {
  if (!cond) throw new ProbeFailure(what);
}

const PREFIX = { prefixes: ['DEMO', 'ACME'] };

/**
 * Ordinals, so a statement's text never REPEATS its own id.
 *
 * The first version of this helper wrote `- **S1 — statement S1 of DEMO-1**`,
 * and every spec in this pack parsed with zero statements: a bold span carrying
 * two S-ids is a REFERENCE bullet (SG-A2's measured rule — `- **S1–S9**
 * contradict the route` is not a definition), so the parser was right and the
 * fixture was lying.
 */
const ORDINAL = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth'];

/** A spec with the ids it should define. */
const spec = (ticket, ids, { withdrawn = [], extra = '' } = {}) => `---
id: ${ticket}
kind: feature
---

## Statements

${ids.map((id, i) => `- **${id} — the ${ORDINAL[i] ?? `behaviour ${i + 1}`} thing it does**`).join('\n')}
${withdrawn.map((id) => `\n*(rev 2)* **~~${id}~~ is withdrawn**, replaced by nothing.`).join('')}
${extra}

## Acceptance criteria

| criterion | statements |
|---|---|
| AC1 | ${ids[0] ?? '—'} |

## Open questions

- **Q1 — anything?**
  - **Answer:** no.
`;

/** A test file whose cases cite what the probe wants cited. */
const tests = (cases, { suite = 'DEMO-1 — the thing' } = {}) => `describe('${suite}', () => {
${cases.map((t) => `  it('${t}', () => { expect(1).toBe(1); });`).join('\n')}
});
`;

function repo({
  specs = { 'DEMO-1.md': spec('DEMO-1', ['S1', 'S2']) },
  files = {},
  branchFiles = {},
  commits = [],
  config = {},
  prefixes = ['DEMO'],
} = {}) {
  const s = gitScratch({
    config: {
      ticketPrefixes: prefixes,
      testFiles: { test: ['.spec.ts'] },
      citations: config,
    },
    specs,
    files,
    branchFiles,
    commits,
    message: 'work',
  });
  const git = (...args) => execFileSync('git', ['-C', s.dir, ...args], { encoding: 'utf8' }).trim();
  return { ...s, git, read: (f) => readFileSync(join(s.dir, f), 'utf8') };
}

const run = (s, args = []) => runGate(s.dir, 'citations', args);
const json = (s, args = []) => {
  const res = runGate(s.dir, 'citations', [...args, '--json']);
  try {
    return { res, d: JSON.parse(res.out) };
  } catch (err) {
    throw new ProbeFailure(`--json did not produce JSON (${err.message}):\n${res.out.slice(0, 500)}`);
  }
};

const index = (...specs) => statementIndex(specs);
const S = (ticket, ids, { text = '' } = {}) => ({
  ticket, path: `${ticket}.md`, text, statements: ids.map((id, i) => ({ id, line: i + 1 })),
});

// ── the probes ─────────────────────────────────────────────────────────────

export const probes = [
  {
    id: 'baseline',
    baseline: true,
    name: 'a corpus whose citations all resolve passes, and says which tier scoped them',
    run() {
      const s = repo({
        files: { 'src/a.spec.ts': tests(['S1: the first', 'S2 — the second']) },
      });
      try {
        const res = run(s, ['--base', 'main']);
        assertStatus(res, 0, 'everything resolves');
        assertOut(res, '2 by its describe chain', 'the tier is named');
        assertOut(res, 'presence 2 of 2 statements cited', 'and both statements are cited');
      } finally {
        s.cleanup();
      }
    },
  },

  // ── the grammar ─────────────────────────────────────────────────────────
  {
    id: 'three-qualified-forms-are-read',
    name: 'TICKET/S4, S4/TICKET and TICKET S4 are all qualified citations',
    run() {
      // The corpus writes all three: `ACME-953/S26` is the card's form,
      // `S26/ACME-953` is what a test title in the largest corpus actually
      // says, and `ACME-821 S27` is how its specs cite each other (540 of
      // those). Reading one of the three would make a migration rewrite text
      // that already says what it means.
      eq(CITATION_FORMS, ['slash', 'reverse', 'spaced'], 'three forms, named');
      const forms = readQualified('ACME-1/S4 and S5/ACME-2 and ACME-3 S6', PREFIX);
      eq(forms.map((f) => `${f.ticket}/${f.id}:${f.form}`),
        ['ACME-1/S4:slash', 'ACME-2/S5:reverse', 'ACME-3/S6:spaced'], 'each one read');
    },
  },
  {
    id: 'the-possessive-form',
    name: "ACME-821's S27 is a citation, which the spec parser already knew",
    run() {
      const f = readQualified("as ACME-821's S27 requires", PREFIX);
      eq(f.map((x) => `${x.ticket}/${x.id}`), ['ACME-821/S27'], 'the possessive is read');
    },
  },
  {
    id: 'bare-ids-are-what-is-left',
    name: 'an id already qualified is not also counted as a bare one',
    run() {
      eq(bareIds('ACME-1/S4 and S5 hold', PREFIX), ['S5'], 'only the unqualified id is bare');
      eq(bareIds('S4/ACME-1 and S5 hold', PREFIX), ['S5'], 'in the reverse form too');
    },
  },
  {
    id: 'a-ticket-is-what-the-config-says',
    name: 'ADR-0004, TD-0021 and ISBN-13 are not tickets — the measured scope defect',
    run() {
      // MEASURED: `[A-Z][A-Z0-9]{1,9}-\d+` matched all three, and 2 890 of
      // 4 266 non-resolving citations in the largest corpus were scoped to one
      // of them. `ticketPrefixes` already existed and is the answer.
      eq(onlyTicket('see ADR-0004 and TD-0021 for ISBN-13', ['ACME']), null, 'none of those is a ticket');
      eq(onlyTicket('ACME-437 — the funnel', ['ACME']), 'ACME-437', 'and a real one is');
      eq(readQualified('ADR-0004 S7 is interesting', { prefixes: ['ACME'] }), [], 'nor a qualified citation');
    },
  },
  {
    id: 'no-prefix-is-refused',
    name: 'an empty ticketPrefixes is refused: nothing could ever be scoped',
    run() {
      let threw = null;
      try { ticketRe([]); } catch (err) { threw = err; }
      ok(threw instanceof CitationError, `expected a CitationError, got ${threw}`);
      ok(threw.message.includes('no citation could ever be scoped'), threw.message);
    },
  },
  {
    id: 'two-tickets-in-a-chain-scope-nothing',
    name: 'a describe naming two tickets does not say which one its bare ids belong to',
    run() {
      // MEASURED: "ACME-440 adds three GETs to ACME-437's funnel" followed by a
      // bare id. Picking the first is how a heuristic produces findings that
      // look like the corpus's fault.
      eq(onlyTicket('ACME-440 adds to ACME-437', ['ACME']), null, 'two is not one');
      const c = caseCitations({
        chain: ['ACME-440 and ACME-437', 'S9: a case'], path: 'a.spec.ts', prefixes: ['ACME'],
      });
      eq(c.map((x) => x.scope), ['unscoped'], 'so the citation is unscoped, not guessed');
    },
  },
  {
    id: 'the-file-scopes-what-the-chain-does-not',
    name: "a file naming one ticket scopes a chain that names none, and the verdict says 'file'",
    run() {
      const c = caseCitations({
        chain: ['the thing', 'S9: a case'], path: 'a.spec.ts', fileTickets: ['ACME-1'],
        prefixes: ['ACME'],
      });
      eq(c.map((x) => `${x.ticket}:${x.scope}`), ['ACME-1:file'], 'scoped by the file');
      const two = caseCitations({
        chain: ['the thing', 'S9: a case'], path: 'a.spec.ts', fileTickets: ['ACME-1', 'ACME-2'],
        prefixes: ['ACME'],
      });
      eq(two.map((x) => x.scope), ['unscoped'], 'and two file tickets scope nothing');
    },
  },
  {
    id: 'qualified-scope-turns-the-lower-tiers-off',
    name: "citations.scope 'qualified' refuses to derive a scope at all",
    run() {
      const c = caseCitations({
        chain: ['ACME-1 — the thing', 'S9: a case'], path: 'a.spec.ts', prefixes: ['ACME'],
        scope: 'qualified',
      });
      eq(c.map((x) => x.scope), ['unscoped'], 'the chain is not consulted');
      const q = caseCitations({
        chain: ['ACME-1/S9: a case'], path: 'a.spec.ts', prefixes: ['ACME'], scope: 'qualified',
      });
      eq(q.map((x) => `${x.ticket}/${x.id}:${x.scope}`), ['ACME-1/S9:qualified'], 'an explicit one still counts');
    },
  },
  {
    id: 'the-letter-suffix-is-part-of-an-id',
    name: 'S24b is an id and S42.1 reads as S42 — one decision, two different forms',
    run() {
      // The owner decided (2026-11-26) that `S42.1` is a PART of `S42`, so the
      // citation is `S42`. The letter suffix is NOT refused with it: a sibling
      // id adds no level. Measured on the largest corpus: one dotted statement
      // bullet against eight suffixed ones and seven suffixed citations.
      eq(bareIds('S24b holds', PREFIX), ['S24b'], 'the suffix is part of the id');
      eq(bareIds('S42.1 holds', PREFIX), ['S42'], 'and a dotted citation reads as its parent');
    },
  },
  {
    id: 'the-index-groups-a-ticket-split-across-files',
    name: "two specs of one ticket are one namespace — citationScope 'ticket', as a fact",
    run() {
      const i = index(S('ACME-430', ['S1', 'S2']), S('ACME-430', ['S100']));
      ok(i.has('ACME-430', 'S100'), 'a sibling spec\'s statement resolves');
      eq(i.tickets, 1, 'one ticket');
      eq(i.statements, 3, 'three statements');
    },
  },
  {
    id: 'the-index-names-the-ambiguity',
    name: 'an id two tickets define is recorded as ambiguous — W3, as a number',
    run() {
      const i = index(S('ACME-1', ['S1', 'S2']), S('ACME-2', ['S1']));
      eq([...i.ambiguous.keys()], ['S1'], 'S1 is defined twice');
      eq(i.ambiguous.get('S1'), ['ACME-1', 'ACME-2'], 'and by which tickets');
    },
  },
  {
    id: 'ticket-of-reads-three-tiers',
    name: 'front matter, then the SPEC heading, then the file name',
    run() {
      const fm = parseSpec('---\nid: ACME-9\n---\n\n# Something else\n', { path: 'odd-name.md' });
      eq(ticketOf(fm), 'ACME-9', 'front matter wins');
      const h1 = parseSpec('# SPEC: ACME-8 — title\n', { path: 'odd-name.md' });
      eq(ticketOf(h1), 'ACME-8', 'then the heading');
      const name = parseSpec('# no id here\n', { path: 'docs/specs/ACME-7-fe.md' });
      eq(ticketOf(name), 'ACME-7', 'then the file name, without the slug');
    },
  },
  {
    id: 'ticket-of-declares-its-fallback',
    name: 'a spec with no id anywhere is its own namespace, or nothing, and the caller says which',
    run() {
      const none = parseSpec('# a spec with no id\n', { path: 'docs/specs/notes.md' });
      eq(ticketOf(none, { fallback: 'path' }), 'docs/specs/notes.md', 'its own namespace');
      eq(ticketOf(none, { fallback: null }), null, 'or nothing at all');
    },
  },
  {
    id: 'resolve-has-four-answers',
    name: 'resolved, unknown id, unknown ticket and unscoped are kept apart',
    run() {
      const i = index(S('ACME-1', ['S1']));
      const r = resolveCitations([
        { ticket: 'ACME-1', id: 'S1' }, { ticket: 'ACME-1', id: 'S9' },
        { ticket: 'ACME-2', id: 'S1' }, { ticket: null, id: 'S1' },
      ], i);
      eq([r.resolved.length, r.unknownId.length, r.unknownTicket.length, r.unscoped.length],
        [1, 1, 1, 1], 'one of each, and only the first is a pass');
    },
  },
  {
    id: 'presence-is-about-citation-not-coverage',
    name: 'a statement nobody names is uncited, and the count is of citations',
    run() {
      const i = index(S('ACME-1', ['S1', 'S2']));
      const p = presence(i, [{ ticket: 'ACME-1', id: 'S1' }, { ticket: 'ACME-1', id: 'S1' }]);
      eq(p.cited.map((c) => `${c.id}×${c.by}`), ['S1×2'], 'two citations of one statement');
      eq(p.uncited.map((c) => c.id), ['S2'], 'and the other is uncited');
      eq(p.total, 2, 'out of two');
    },
  },
  {
    id: 'the-hint-above-the-maximum',
    name: "an id higher than anything the ticket defines is named as probably another ticket's",
    run() {
      const i = index(S('ACME-953', ['S1', 'S2', 'S3', 'S4', 'S5']));
      eq(idHint(i, 'ACME-953', 'S26'), { kind: 'above', max: 5 }, 'above the maximum');
    },
  },
  {
    id: 'the-hint-in-a-gap',
    name: 'an id inside a hole in the numbering looks like a statement that was removed',
    run() {
      // MEASURED: ACME-495 defines 78 statements and has no S1, S5, S11 or S12,
      // and four tests name `ACME-495 S5`.
      const i = index(S('ACME-495', ['S2', 'S3', 'S4', 'S8']));
      eq(idHint(i, 'ACME-495', 'S5'), { kind: 'gap', max: 8 }, 'a hole, not a typo');
    },
  },
  {
    id: 'the-hint-for-a-withdrawn-statement',
    name: 'a struck-through id is reported as withdrawn, which needs no history to see',
    run() {
      const i = index(S('ACME-430', ['S1'], { text: 'later: **~~S128~~ is withdrawn**, S195 replaces it' }));
      eq(idHint(i, 'ACME-430', 'S128'), { kind: 'withdrawn', max: null }, 'withdrawn beats every other hint');
      ok(i.withdrawn('ACME-430', 'S128'), 'and the index knows it');
      ok(!i.withdrawn('ACME-430', 'S1'), 'while a live statement is not withdrawn');
    },
  },
  {
    id: 'orphans-without-a-base-still-catch-the-withdrawn',
    name: 'no readable base makes nothing a deletion, and a withdrawal is still an orphan',
    run() {
      const i = index(S('ACME-1', ['S1'], { text: '**~~S9~~ is withdrawn**' }));
      const o = orphans([{ ticket: 'ACME-1', id: 'S9' }, { ticket: 'ACME-1', id: 'S8' }], null, i);
      eq(o.orphans.map((c) => `${c.id}:${c.because}`), ['S9:withdrawn'], 'the retired one');
      eq(o.unknown.map((c) => c.id), ['S8'], 'and the other stays an unknown id');
      ok(o.why.includes('cannot be told from one that never existed'), o.why);
    },
  },
  {
    id: 'orphans-from-the-base',
    name: 'a statement the base had and the head does not is a deletion, named as one',
    run() {
      const now = index(S('ACME-1', ['S1']));
      const base = index(S('ACME-1', ['S1', 'S2']));
      const o = orphans([{ ticket: 'ACME-1', id: 'S2' }], base, now);
      eq(o.orphans.map((c) => `${c.id}:${c.because}`), ['S2:deleted'], 'deleted, not withdrawn');
      eq(o.why, null, 'and nothing was unknowable');
    },
  },
  {
    id: 'the-migration-writes-only-what-it-can-prove',
    name: 'unscoped and unresolved citations are left exactly as written',
    run() {
      const i = index(S('ACME-1', ['S1']));
      const q = qualifications([
        { path: 'a.spec.ts', line: 2, id: 'S1', ticket: 'ACME-1', scope: 'chain' },
        { path: 'a.spec.ts', line: 3, id: 'S9', ticket: 'ACME-1', scope: 'chain' },
        { path: 'a.spec.ts', line: 4, id: 'S1', ticket: null, scope: 'unscoped' },
        { path: 'a.spec.ts', line: 5, id: 'S1', ticket: 'ACME-1', scope: 'qualified' },
      ], i);
      eq(q.edits.map((e) => e.to), ['ACME-1/S1'], 'one edit, the only one that is proven');
      eq(q.skipped, { unscoped: 1, unresolved: 1, already: 1 }, 'and the rest are counted by reason');
    },
  },
  {
    id: 'the-rewrite-is-idempotent-and-narrow',
    name: 'a title already qualified is untouched, and another id in it is left alone',
    run() {
      const edits = [{ from: 'S1', to: 'ACME-1/S1' }];
      eq(qualifyTitle('S1: the thing', edits), 'ACME-1/S1: the thing', 'the bare id is qualified');
      eq(qualifyTitle('ACME-1/S1: the thing', edits), null, 'and running it again changes nothing');
      eq(qualifyTitle('S10 and S1 hold', edits), 'S10 and ACME-1/S1 hold', 'S10 is not S1');
      eq(qualifyTitle('S2: nothing to do', edits), null, 'an untouched title returns null');
    },
  },
  {
    id: 'the-dotted-bullet-is-found-where-statements-live',
    name: 'a dotted statement bullet is found, and only in the statement sections',
    run() {
      const text = `## Statements\n\n- **S42.1** a part of S42\n\n## Notes\n\n- **S9.1** discussed here\n`;
      const parsed = parseSpec(text, { path: 'x.md' });
      const inStatements = dottedStatements(parsed, { sections: ['statements'] });
      eq(inStatements.map((d) => `${d.id}→${d.parent}`), ['S42.1→S42'], 'the definition');
      const everywhere = dottedStatements(parsed, { sections: [] });
      eq(everywhere.length, 2, 'and with no section filter, both bullets');
    },
  },

  // ── the gate ────────────────────────────────────────────────────────────
  {
    id: 'gate-a-qualified-citation-that-misses-fails',
    name: 'a citation that NAMES its ticket and misses is a failure with the reason',
    run() {
      const s = repo({
        files: { 'src/a.spec.ts': tests(['DEMO-1/S9: a statement nobody wrote'], { suite: 'the thing' }) },
      });
      try {
        const res = run(s, ['--base', 'main']);
        assertStatus(res, 1, 'the author named the ticket and the id, and the id is not there');
        assertOut(res, 'CT01', 'by code');
        assertOut(res, "that ticket's highest statement is S2", 'with the reason from the numbering');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-a-derived-citation-that-misses-reports',
    name: 'a citation this gate scoped itself is reported, not failed — the evidence split',
    run() {
      // MEASURED on the largest corpus: 7 qualified against 44 derived. Failing
      // both is how a gate gets turned off; failing neither is how W3 stays.
      const s = repo({
        files: { 'src/a.spec.ts': tests(['S9: a statement nobody wrote']) },
      });
      try {
        const res = run(s, ['--base', 'main']);
        assertStatus(res, 0, 'a guess this gate made must not fail the branch');
        assertOut(res, 'CT01', 'it is still reported');
        assertOut(res, '! src/a.spec.ts:2 CT01', 'as a warning, which is the other half of the split');
        assertOut(res, 'This gate scoped it by its describe chain', 'saying how it was scoped');
        assertOut(res, 'write it as `OTHER-123/S4`', 'and what to do about it');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-ownership-fail-covers-the-derived-tier-too',
    name: "citations.ownership 'fail' fails a derived citation as well",
    run() {
      const s = repo({
        files: { 'src/a.spec.ts': tests(['S9: a statement nobody wrote']) },
        config: { ownership: 'fail' },
      });
      try {
        const res = run(s, ['--base', 'main']);
        assertStatus(res, 1, 'the strict tier fails both');
        assertOut(res, 'CT01', 'and the finding is the ownership one');
        // The MARK is what this tier changes: ✗ where the default tier prints
        // `!`. The advice about qualifying it stays either way — it is about
        // the scope, not about the level, and asserting its absence was my own
        // wrong expectation.
        assertOut(res, '✗ src/a.spec.ts:2 CT01', 'printed as a failure and not as a warning');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-ownership-report-fails-nothing',
    name: "citations.ownership 'report' keeps every finding and fails none of them",
    run() {
      const s = repo({
        files: { 'src/a.spec.ts': tests(['DEMO-1/S9: nobody wrote this']) },
        config: { ownership: 'report' },
      });
      try {
        const res = run(s, ['--base', 'main']);
        assertStatus(res, 0, 'report means report');
        assertOut(res, 'CT01', 'and the finding is still there');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-a-withdrawn-statement-with-a-live-test',
    name: 'a citation of a struck-out statement is an orphan, named as withdrawn',
    run() {
      // The measured case: four live tests citing ACME-430/S128, whose own spec
      // says "**~~S128~~ is withdrawn** … S195 replaces S128".
      const s = repo({
        specs: { 'DEMO-1.md': spec('DEMO-1', ['S1', 'S2'], { withdrawn: ['S9'] }) },
        files: { 'src/a.spec.ts': tests(['DEMO-1/S9: the retired behaviour']) },
      });
      try {
        const res = run(s, ['--base', 'main']);
        assertStatus(res, 1, 'a retired statement with a live test is a defect');
        assertOut(res, 'CT02', 'by code');
        assertOut(res, 'has WITHDRAWN', 'and the word the spec used');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-a-statement-deleted-on-this-branch',
    name: 'a statement the base defined and this branch removed is an orphan',
    run() {
      const s = repo({
        specs: { 'DEMO-1.md': spec('DEMO-1', ['S1', 'S2', 'S3']) },
        files: { 'src/a.spec.ts': tests(['DEMO-1/S3: the third thing']) },
        // The branch deletes S3 from the spec and leaves its test.
        branchFiles: {},
        commits: [{
          files: { 'docs/specs/DEMO-1.md': spec('DEMO-1', ['S1', 'S2']) },
          message: 'drop S3',
        }],
      });
      try {
        const res = run(s, ['--base', 'main']);
        assertStatus(res, 1, 'the test was left behind');
        assertOut(res, 'CT02', 'by code');
        assertOut(res, 'EXISTED at the base and does not now', 'and it says which kind of orphan');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-orphans-off',
    name: "citations.orphans 'off' reads no base at all and reports an unknown id instead",
    run() {
      const s = repo({
        specs: { 'DEMO-1.md': spec('DEMO-1', ['S1', 'S2'], { withdrawn: ['S9'] }) },
        files: { 'src/a.spec.ts': tests(['DEMO-1/S9: the retired behaviour']) },
        config: { orphans: 'off' },
      });
      try {
        const res = run(s, ['--base', 'main']);
        assertOut(res, 'CT01', 'it is an unresolved citation');
        assertNotOut(res, 'CT02', 'and no orphan lane ran');
        assertOut(res, 'orphans off', 'which the verdict says');
        assertOut(res, 'struck it out', 'and the diagnosis survives the lane being off');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-a-ticket-with-no-spec',
    name: 'a citation scoped to a ticket nothing defines is its own finding',
    run() {
      const s = repo({
        files: { 'src/a.spec.ts': tests(['ACME-999/S1: a ticket with no spec'], { suite: 'x' }) },
        prefixes: ['DEMO', 'ACME'],
      });
      try {
        const res = run(s, ['--base', 'main']);
        assertOut(res, 'CT03', 'a different code from a wrong id');
        assertOut(res, 'there is no spec for it', 'because the fix is different');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-unscoped-is-counted-not-resolved',
    name: 'a citation nothing scopes is counted and named, and resolves to nothing',
    run() {
      const s = repo({
        files: { 'src/a.spec.ts': tests(['S1: no ticket anywhere'], { suite: 'a suite with no ticket' }) },
      });
      try {
        const res = run(s, ['--base', 'main']);
        assertStatus(res, 0, 'unscoped is not a failure by default');
        assertOut(res, 'CT04', 'by code');
        assertOut(res, 'name no ticket and resolve to nothing', 'and says what it means');
        assertOut(res, 'nothing here says their ids are right or wrong', 'honestly');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-unscoped-fails-under-the-qualified-tier',
    name: "under citations.scope 'qualified' a bare id is not a citation, and it fails",
    run() {
      const s = repo({
        files: { 'src/a.spec.ts': tests(['S1: a bare id']) },
        config: { scope: 'qualified' },
      });
      try {
        const res = run(s, ['--base', 'main']);
        assertStatus(res, 1, 'the migrated tier demands qualification');
        assertOut(res, 'CT04', 'by code');
        assertOut(res, 'specgate citations --qualify --write', 'and names the tool that does it');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-presence-reports-by-default',
    name: 'an uncited statement is reported with the reason that lane does not fail',
    run() {
      const s = repo({
        specs: { 'DEMO-1.md': spec('DEMO-1', ['S1', 'S2', 'S3']) },
        files: { 'src/a.spec.ts': tests(['S1: one', 'S2: two']) },
      });
      try {
        const res = run(s, ['--base', 'main']);
        assertStatus(res, 0, 'presence reports');
        assertOut(res, 'CT05', 'by code');
        assertOut(res, 'DEMO-1/S3 is cited by no test', 'naming the statement');
        assertOut(res, 'presence 2 of 3 statements cited', 'and the tally');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-presence-fails-when-a-repository-asks',
    name: "citations.presence 'fail' turns an uncited statement into a failure",
    run() {
      const s = repo({
        specs: { 'DEMO-1.md': spec('DEMO-1', ['S1', 'S2', 'S3']) },
        files: { 'src/a.spec.ts': tests(['S1: one', 'S2: two']) },
        config: { presence: 'fail' },
      });
      try {
        const res = run(s, ['--base', 'main']);
        assertStatus(res, 1, 'the tier a qualified corpus can afford');
        assertOut(res, 'CT05', 'by code');
        assertOut(res, 'DEMO-1/S3 is cited by no test', 'naming the statement that failed it');
        assertNotOut(res, 'This lane REPORTS', 'and not offering the excuse the report tier gives');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-a-citation-in-a-comment-is-not-a-citation',
    name: 'an S-id in a comment is prose — the defect that produced 4 266 findings',
    run() {
      // MEASURED: reading every line of every test file gave 22 387 citations in
      // the largest corpus, and the 4 266 that did not resolve were comments
      // where a mention of another ticket hijacked the scope for everything
      // below it. A citation lives in a test's own title chain.
      const s = repo({
        files: {
          'src/a.spec.ts': `describe('DEMO-1 — the thing', () => {
  // ACME-999 adds S77 and S78 to this path, which DEMO-1 does not define.
  it('S1: the first', () => { expect(1).toBe(1); });
});
`,
        },
      });
      try {
        const res = run(s, ['--base', 'main']);
        assertStatus(res, 0, 'the comment must not produce a finding');
        assertNotOut(res, 'S77', 'the ids in it are not citations');
        assertOut(res, '1 citation(s) in 1 test file(s)', 'only the title counts');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-the-index-is-the-whole-corpus-under-touched',
    name: '--touched narrows the TESTS and never the index — a cross-spec citation still resolves',
    run() {
      // The design point: eleven tickets in the largest corpus split across
      // files and cite each other, so an index built from the branch's specs
      // alone would report every one of those as unresolved.
      const s = repo({
        specs: {
          'DEMO-1.md': spec('DEMO-1', ['S1', 'S2']),
          'DEMO-2.md': spec('DEMO-2', ['S1', 'S2', 'S3']),
        },
        files: { 'src/old.spec.ts': tests(['DEMO-2/S3: an older test']) },
        branchFiles: { 'src/new.spec.ts': tests(['DEMO-2/S3: this branch cites another spec'], { suite: 'x' }) },
      });
      try {
        const res = run(s, ['--base', 'main', '--touched']);
        assertStatus(res, 0, 'a citation of another spec is the normal case');
        assertOut(res, '(touched)', 'the scope is narrowed');
        assertOut(res, '1 citation(s) in 1 test file(s)', 'to the branch\'s own test file');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-no-test-files-says-so',
    name: 'a tree with no test files reports every statement uncited AND says the lanes were empty',
    run() {
      const s = repo({ files: {} });
      try {
        const res = run(s, ['--base', 'main']);
        assertOut(res, 'NO citation was found', 'the reason is stated');
        assertOut(res, 'that is not a pass of them', 'and it refuses to be read as one');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-no-ticketed-spec-cannot-run',
    name: 'a corpus whose specs carry no ticket id is CANNOT RUN, not a clean pass',
    run() {
      const s = repo({
        specs: { 'notes.md': '# just notes\n\n## Statements\n\n- **S1 — a statement**\n' },
      });
      try {
        const res = run(s, ['--base', 'main']);
        assertStatus(res, 2, 'nothing could ever be cited');
        assertOut(res, 'CT00', 'by code, which is what CI greps for');
        assertOut(res, 'no citation could ever name one', 'and it says why');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-the-limit-caps-and-counts',
    name: 'a lane prints up to the limit and COUNTS the rest — never silently drops it',
    run() {
      const s = repo({
        specs: { 'DEMO-1.md': spec('DEMO-1', ['S1', 'S2', 'S3', 'S4', 'S5']) },
        files: { 'src/a.spec.ts': tests(['S1: one']) },
      });
      try {
        const res = run(s, ['--base', 'main', '--limit', '2']);
        assertOut(res, 'and 2 more statement(s) that no test cites', 'the rest is a count');
        // And the list really IS capped. Asserting the count line alone let a
        // mutation that printed every finding through: the "and N more" line is
        // computed from the total, so it survives the cap being gone.
        assertOut(res, 'DEMO-1/S2 is cited by no test', 'the first two are printed');
        assertOut(res, 'DEMO-1/S3 is cited by no test', 'both of them');
        assertNotOut(res, 'DEMO-1/S5 is cited by no test', 'and the fifth is not');
        const { d } = json(s, ['--base', 'main', '--limit', '2']);
        eq(d.uncitedAll.length, 4, '--json carries every one of them');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-qualify-writes-nothing-without-write',
    name: '--qualify without --write reports the edits and touches no file',
    run() {
      const s = repo({ files: { 'src/a.spec.ts': tests(['S1: one']) } });
      try {
        const before = s.read('src/a.spec.ts');
        const res = run(s, ['--base', 'main', '--qualify']);
        assertOut(res, 'not written, pass --write', 'it says it wrote nothing');
        eq(s.read('src/a.spec.ts'), before, 'and the file is untouched');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-qualify-rewrites-the-title-only',
    name: '--write qualifies a proven citation in the title and leaves the body alone',
    run() {
      const s = repo({
        files: {
          'src/a.spec.ts': `describe('DEMO-1 — the thing', () => {
  it('S1: the first', () => { expect('S1').toBe('S1'); });
});
`,
        },
      });
      try {
        run(s, ['--base', 'main', '--qualify', '--write']);
        const after = s.read('src/a.spec.ts');
        ok(after.includes("it('DEMO-1/S1: the first'"), `the title is qualified:\n${after}`);
        ok(after.includes("expect('S1').toBe('S1')"), `the body is untouched:\n${after}`);
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-qualify-leaves-what-it-cannot-prove',
    name: '--write leaves an unresolved citation and an unscoped one exactly as written',
    run() {
      const s = repo({
        files: {
          'src/a.spec.ts': tests(['S1: proven', 'S9: unresolved']),
          'src/b.spec.ts': `describe('no ticket here', () => {
  it('S1: unscoped', () => { expect(1).toBe(1); });
});
`,
        },
      });
      try {
        const res = run(s, ['--base', 'main', '--qualify', '--write']);
        assertOut(res, '1 unscoped, 1 unresolved', 'both are counted by reason');
        const a = s.read('src/a.spec.ts');
        ok(a.includes("it('DEMO-1/S1: proven'"), 'the proven one is written');
        ok(a.includes("it('S9: unresolved'"), `the unresolved one is NOT:\n${a}`);
        ok(s.read('src/b.spec.ts').includes("it('S1: unscoped'"), 'and neither is the unscoped one');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-qualify-is-idempotent-end-to-end',
    name: 'a second --write run finds nothing left to do',
    run() {
      const s = repo({ files: { 'src/a.spec.ts': tests(['S1: one', 'S2: two']) } });
      try {
        run(s, ['--base', 'main', '--qualify', '--write']);
        const once = s.read('src/a.spec.ts');
        const res = run(s, ['--base', 'main', '--qualify', '--write']);
        assertOut(res, '0 citation(s) can be written', 'nothing is left');
        eq(s.read('src/a.spec.ts'), once, 'and the file did not change again');
        assertOut(res, '2 qualified', 'the tier moved, which is the point of the migration');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-config-refuses-an-unknown-scope',
    name: 'citations.scope must be one of the two tiers',
    run() {
      const s = repo({ config: { scope: 'loose' } });
      try {
        const res = run(s, ['--base', 'main']);
        assertStatus(res, 2, 'an unknown tier cannot be run');
        assertOut(res, "must be 'derived'", 'and the two are named');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-config-refuses-a-zero-limit',
    name: 'citations.limit of zero would print nothing while still failing',
    run() {
      const s = repo({ config: { limit: 0 } });
      try {
        const res = run(s, ['--base', 'main']);
        assertStatus(res, 2, 'a limit of zero is refused');
        assertOut(res, 'zero would print none while still failing', 'with the reason');
      } finally {
        s.cleanup();
      }
    },
  },

  // ── spec-gate's half: the dotted form ───────────────────────────────────
  {
    id: 'spec-gate-refuses-the-dotted-statement',
    name: 'SG20: S42.1 is a part of S42, with both fixes named',
    run() {
      const s = repo({
        specs: {
          'DEMO-1.md': spec('DEMO-1', ['S1', 'S42'], {
            extra: '\n- **S42.1** a part of S42, written as a statement\n',
          }),
        },
      });
      try {
        const res = runGate(s.dir, 'spec-gate');
        assertStatus(res, 1, 'the dotted form is refused');
        assertOut(res, 'SG20', 'by code');
        assertOut(res, 'a citation of it reads as `S42`', 'because that is what the decision says');
        assertOut(res, 'Renumber it as its own statement, or move it into the prose', 'with both fixes');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'spec-gate-does-not-also-call-it-malformed',
    name: 'a dotted bullet gets SG20 and NOT SG09 — one finding, the one that names the rule',
    run() {
      const s = repo({
        specs: {
          'DEMO-1.md': spec('DEMO-1', ['S1', 'S42'], {
            extra: '\n- **S42.1** a part of S42, written as a statement\n',
          }),
        },
      });
      try {
        const res = runGate(s.dir, 'spec-gate');
        assertOut(res, 'SG20', 'the rule is named');
        assertNotOut(res, 'SG09', 'and the formatting complaint is suppressed');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'spec-gate-keeps-the-letter-suffix',
    name: 'S24b is a statement, not a refusal — the measured half of the same decision',
    run() {
      const s = repo({
        specs: {
          'DEMO-1.md': `---\nid: DEMO-1\nkind: feature\n---\n\n## Statements\n\n`
            + `- **S1 — the first**\n- **S1b — a follow-up, added without renumbering**\n\n`
            + `## Acceptance criteria\n\n| criterion | statements |\n|---|---|\n| AC1 | S1, S1b |\n\n`
            + `## Open questions\n\n- **Q1 — any?**\n  - **Answer:** no.\n`,
        },
      });
      try {
        const res = runGate(s.dir, 'spec-gate');
        assertStatus(res, 0, 'a sibling id adds no level and is not refused');
        assertOut(res, '2 statement(s)', 'and both are counted');
      } finally {
        s.cleanup();
      }
    },
  },
];
