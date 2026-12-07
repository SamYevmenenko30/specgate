/**
 * Probes for the prose audit: the `audit` command and the `audit-present` gate.
 *
 * Three mechanisms, and the split is the whole reason this card can be trusted
 * at all — because neither half of it can run in this repository: there is no
 * remote for the gate to read, and the local agent client is not authenticated.
 *
 * 1. **The pure functions, called directly.** Parsing a model's output,
 *    checking a quote against a file, unioning two runs, reading an author's
 *    decisions. No process, no fixture, and this is where the measured defects
 *    live: a quote resolved three lines early, a union that split one finding
 *    in two, a corpus capped alphabetically.
 *
 * 2. **A stub AGENT on `PATH`-ish** — a script named by the adapter's own
 *    command line, which reads the prompt on stdin and prints canned output.
 *    It is the only way to watch the command's own behaviour: that the prompt
 *    arrives whole, that `runs: 2` really runs it twice, that a failed run is
 *    reported rather than averaged away, and that the exit status is 0 or 2 and
 *    never 1. The same trick as the stub `gh`, for the same reason: a gate whose
 *    job is to call an external tool is W6 by construction without it.
 *
 * 3. **A stub FORGE adapter** for the gate, reused from SG-A11 — the artifact
 *    lives in a pull request comment, so a probe decides the whole thread.
 *
 * What no probe here can do is assert that the model finds a real
 * contradiction. Nothing can: it is a sampler, and that is the honest reason
 * this gate judges the ANSWER rather than the finding.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

import {
  gitScratch, runGate, assertStatus, assertOut, assertNotOut, ProbeFailure,
} from './_harness.mjs';

import {
  parseAudit, statedCount, firstQuote, normaliseQuote, verifyQuote, findingId, unionRuns,
  renderAudit, auditDecisions, proseCorpus, areasOf, auditPrompt, resolveAgent, validateAgent,
  agentNotes, AGENTS, AUDIT_FIELDS, DISPOSITIONS, marker, encodeCovers, AuditError,
} from '../_core.mjs';

// ── fixtures ───────────────────────────────────────────────────────────────

/**
 * The stub agent. It appends its stdin to a file so a probe can assert what the
 * prompt contained, counts its own calls so each run can answer differently,
 * and takes its exit status from the canned file.
 *
 * No regex in it: the lesson recorded in `red-check.mjs`'s stub is that a
 * pattern escaped through a template literal is how a stub ships with a
 * SyntaxError and every probe then fails for the same wrong reason.
 */
const AGENT_STUB = `import { readFileSync, writeFileSync, appendFileSync, existsSync } from 'node:fs';
const canned = JSON.parse(readFileSync('.agent.json', 'utf8'));
const prompt = readFileSync(0, 'utf8');
const n = existsSync('.agent.count') ? Number(readFileSync('.agent.count', 'utf8')) : 0;
writeFileSync('.agent.count', String(n + 1));
appendFileSync('.agent.prompts', '=== call ' + (n + 1) + ' argv ' + process.argv.slice(2).join(' ') + '\\n' + prompt + '\\n');
const out = (canned.runs ?? [])[n] ?? {};
if (out.err !== undefined) process.stderr.write(out.err);
if (out.text !== undefined) process.stdout.write(out.text);
process.exit(out.exit ?? 0);
`;

const FORGE_STUB = `import { readFileSync, appendFileSync } from 'node:fs';
const canned = JSON.parse(readFileSync('.forge.json', 'utf8'));
const op = process.argv[2];
if (op === 'repo') {
  process.stdout.write('owner/repo\\n');
} else if (op === 'prView') {
  process.stdout.write(JSON.stringify({ head: canned.head, author: canned.author ?? 'author' }) + '\\n');
} else if (op === 'comments') {
  for (const c of canned.comments ?? []) process.stdout.write(JSON.stringify(c) + '\\n');
} else if (op === 'whoami') {
  process.stdout.write((canned.me ?? 'auditor') + '\\n');
} else if (op === 'postComment') {
  appendFileSync('.posted.md', readFileSync(0, 'utf8'));
  if ((canned.postExit ?? 0) !== 0) process.exit(canned.postExit);
} else if (op === 'setStatus') {
  appendFileSync('.status.log', process.argv.slice(3).join(' ') + '\\n');
  if ((canned.statusExit ?? 0) !== 0) {
    process.stderr.write('HTTP 403: Resource not accessible by integration\\n');
    process.exit(canned.statusExit);
  }
} else {
  process.stderr.write('stub: unknown op ' + op + '\\n');
  process.exit(9);
}
`;

const STUB_FORGE = {
  id: 'stub',
  repo: 'node forge-stub.mjs repo',
  prView: 'node forge-stub.mjs prView {pr}',
  comments: 'node forge-stub.mjs comments {pr}',
  setStatus: 'node forge-stub.mjs setStatus {sha} {state} {context} {description}',
  postComment: 'node forge-stub.mjs postComment {pr}',
  whoami: 'node forge-stub.mjs whoami',
};

const STUB_AGENT = { id: 'stub', run: 'node agent-stub.mjs --model {model}', model: 'test' };

/** One record whose claim about the code is the thing an audit is for. The
 *  sentence is hard-wrapped, because that is what prose looks like and it is
 *  the shape that broke the union. */
const ADR = `# ADR-0001 — the wallet

The wallet is debited inside the order's own transaction, and the payment path
takes a row lock on the balance before it reads it. Nothing here is eventually
consistent.
`;

const KNOWLEDGE = `# Wallet notes

The wallet is settled by a cron, not by the order. See also the payment path.
`;

/**
 * A scratch repository: prose and code on `main`, a branch that changes some of
 * both, the two stubs, and their canned answers.
 */
function repo({
  base = { 'docs/ADR-0001.md': ADR, 'docs/wallet-notes.md': KNOWLEDGE, 'src/wallet.mjs': 'export const debit = () => 1;\n' },
  branch = { 'src/wallet.mjs': 'export const debit = () => 2;\n' },
  commits = [],
  canned = null,
  agent = null,
  config = {},
} = {}) {
  const s = gitScratch({
    config: {
      ticketPrefixes: ['DEMO'],
      audit: {
        // The fixture's own specs are markdown and would join every corpus,
        // which is noise in every assertion below.
        proseIgnore: ['docs/specs/**', '**/node_modules/**'],
        ...(agent === null ? {} : { agent }),
        ...(canned === null ? {} : { forge: STUB_FORGE }),
        ...config,
      },
    },
    files: { 'agent-stub.mjs': AGENT_STUB, 'forge-stub.mjs': FORGE_STUB, ...base },
    branchFiles: branch,
    commits,
    message: 'work',
  });
  const git = (...args) => execFileSync('git', ['-C', s.dir, ...args], { encoding: 'utf8' }).trim();
  const head = git('rev-parse', 'HEAD');
  const blobs = (rev, paths) => Object.fromEntries(
    git('ls-tree', '-r', rev, '--', ...paths).split('\n').filter(Boolean).map((line) => {
      const [meta, path] = line.split('\t');
      return [path, meta.split(/\s+/)[2]];
    }),
  );
  if (canned !== null) {
    writeFileSync(
      join(s.dir, '.forge.json'),
      JSON.stringify(canned({ head, blobs, rev: (what) => git('rev-parse', what) }), null, 1),
    );
  }
  return { ...s, head, blobs, git, read: (f) => readFileSync(join(s.dir, f), 'utf8') };
}

/** The agent's canned answers, one per call. */
function cannedRuns(dir, runs) {
  writeFileSync(join(dir, '.agent.json'), JSON.stringify({ runs }, null, 1));
}

/** A model's output in the shape the prompt asks for. */
function output(findings, { verdict = null, head = 'abc1234', preamble = '', after = '' } = {}) {
  const v = verdict ?? (findings.length === 0 ? 'CLEAN' : `${findings.length} contradiction(s)`);
  // A blank line before the trailing prose, because that is what a model that
  // formats its output writes — and without one, markdown's lazy-continuation
  // rule makes the sentence part of the last bullet.
  return `${preamble}### Prose audit — ${head}\nVerdict: ${v}\n${findings.join('\n')}\n`
    + `${after === '' ? '' : `\n${after}\n`}`;
}

const ROW_LOCK = '- **docs/ADR-0001.md:4** claims "the payment path\n'
  + '  takes a row lock on the balance before it reads it" — but **src/wallet.mjs:1** debits with no\n'
  + '  lock at all.';

const runCmd = (s, args = []) => runGate(s.dir, 'audit', args);
const runGateAt = (s, args = []) => runGate(s.dir, 'audit-present', args);

function json(res, what) {
  try {
    return JSON.parse(res.out);
  } catch (err) {
    throw new ProbeFailure(`${what}: --json did not produce JSON (${err.message}):\n${res.out.slice(0, 600)}`);
  }
}

function eq(actual, want, what) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(want);
  if (a !== b) throw new ProbeFailure(`${what}: expected ${b}, got ${a}`);
}

function ok(cond, what) {
  if (!cond) throw new ProbeFailure(what);
}

function refuses(fn, needle, what) {
  let threw = null;
  try {
    fn();
  } catch (err) {
    threw = err;
  }
  if (threw === null) throw new ProbeFailure(`${what}: nothing was refused`);
  if (!(threw instanceof AuditError)) throw new ProbeFailure(`${what}: threw ${threw}`);
  if (!threw.message.includes(needle)) {
    throw new ProbeFailure(`${what}: expected the refusal to say ${JSON.stringify(needle)}, got:\n${threw.message}`);
  }
}

/** An artifact as the command writes it, with decisions filled in. */
function artifactFor({ head, findings, covers, runs = 2, auditor = 'auditor', decisions = [] }) {
  const line = marker({
    head, auditor, runs, agent: 'stub', findings: findings.length, covers: encodeCovers(covers),
  }, { name: 'specgate-audit', order: AUDIT_FIELDS });
  let body = renderAudit({
    head, base: 'main', auditor, agent: 'stub', runs, findings, corpus: covers.map((c) => c.path),
    agreement: { runs: [findings.length], union: findings.length, inAll: findings.length, spread: 0 },
    markerLine: line,
  });
  for (const d of decisions) {
    body = body.replace('**Decision:** undecided', `**Decision:** ${d}`);
  }
  return body;
}

/** A finding as the union produces one, ready for `renderAudit`. */
function finding({
  ref = 'F1', prose = 'docs/ADR-0001.md', line = 4, block = 3, quote = 'takes a row lock on the balance',
  where = 'exact', runs = [1, 2], code = 'src/wallet.mjs', codeLine = 1,
} = {}) {
  return {
    ref, prose, line, block, quote, where, runs, code, codeLine, statedLine: line,
    says: `**${prose}:${line}** claims "${quote}" — but **${code}:${codeLine}** does not.`,
    reports: [{ run: 1, quote, says: 'as above', line }],
  };
}

// ── the probes ─────────────────────────────────────────────────────────────

export const probes = [
  {
    id: 'baseline',
    baseline: true,
    name: 'an artifact whose every finding carries a decision is success, and writes the status',
    run() {
      const s = repo({
        canned: ({ head, blobs }) => ({
          head,
          comments: [{
            body: artifactFor({
              head,
              findings: [finding()],
              covers: Object.entries(blobs(head, ['docs/ADR-0001.md', 'docs/wallet-notes.md']))
                .map(([path, blob]) => ({ path, blob })),
              decisions: ['accepted — the ADR is wrong and this branch fixes it'],
            }),
            login: 'auditor',
          }],
        }),
      });
      try {
        const res = runGateAt(s, ['42', '--base', 'main']);
        assertStatus(res, 0, 'a fully answered audit must pass');
        assertOut(res, 'prose audit answered by @auditor', 'the verdict names who answered it');
        assertOut(res, '1 accepted, 0 rejected, 0 undecided', 'the tally is printed');
        const status = s.read('.status.log');
        ok(status.includes('success'), `the status must be success, got: ${status}`);
        ok(status.includes(s.head), `the status must be on the head sha, got: ${status}`);
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'baseline-command',
    baseline: true,
    name: 'the command over a branch with prose produces an artifact and exits 0',
    run() {
      const s = repo({ agent: STUB_AGENT });
      try {
        cannedRuns(s.dir, [{ text: output([ROW_LOCK]) }, { text: output([ROW_LOCK]) }]);
        const res = runCmd(s, ['--base', 'main', '--auditor', 'me', '--json']);
        assertStatus(res, 0, 'an audit that ran is 0 whatever it found');
        const d = json(res, 'the command');
        eq(d.audited.runs, 2, 'both runs answered');
        eq(d.audited.union.union, 1, 'one finding after the union');
        ok(d.body.includes('**Decision:** undecided'), 'the artifact asks for a decision');
      } finally {
        s.cleanup();
      }
    },
  },

  // ── parsing a model's output ─────────────────────────────────────────────
  {
    id: 'parse-clean',
    name: 'CLEAN is a verdict with no findings, and 0 rather than null',
    run() {
      const p = parseAudit(output([], { verdict: 'CLEAN' }));
      eq(p.stated, 0, 'CLEAN states zero');
      eq(p.findings.length, 0, 'and lists none');
      eq(p.why, null, 'and is readable');
    },
  },
  {
    id: 'parse-unreadable-verdict-is-null-not-zero',
    name: 'a verdict nobody can count is null, which is not zero',
    run() {
      eq(statedCount('looks fine to me'), null, 'an uncountable verdict');
      eq(statedCount('3 contradiction(s)'), 3, 'the asked-for shape');
      eq(statedCount('2 findings'), 2, 'a near miss still counts');
      eq(statedCount('none'), 0, 'an explicit none');
    },
  },
  {
    id: 'parse-no-block-at-all',
    name: 'output with neither heading nor verdict is unread, never clean',
    run() {
      const p = parseAudit('I could not read the repository. Please check my permissions.');
      eq(p.findings.length, 0, 'nothing parsed');
      ok(p.why !== null, 'and it says why rather than reporting a clean run');
      ok(p.why.includes('not a clean run'), `the reason must say so: ${p.why}`);
    },
  },
  {
    id: 'parse-wrapped-finding-keeps-its-code-reference',
    name: 'a finding wrapped over three lines keeps the reference on the last one',
    run() {
      const p = parseAudit(output([ROW_LOCK]));
      eq(p.findings.length, 1, 'one finding');
      eq(p.findings[0].prose, 'docs/ADR-0001.md', 'the prose side');
      eq(p.findings[0].code, 'src/wallet.mjs', 'the code side, which is on the third line');
      eq(p.findings[0].statedLine, 4, 'the line the run named');
    },
  },
  {
    id: 'parse-prose-bullet-is-not-a-finding',
    name: 'a bullet with no reference and no quote is prose, and is counted as unreadable',
    run() {
      const p = parseAudit(output([
        ROW_LOCK,
        '- all other claims check out.',
        // A reference with NO QUOTE is the case that matters: without it this
        // probe passed with the quote requirement deleted, because the bullet
        // above fails on the reference alone. Found by mutation.
        '- **docs/ADR-0001.md:4** looks wrong to me, but I could not pin it down.',
      ]));
      eq(p.findings.length, 1, 'only the real finding counts');
      eq(p.unreadable, 2, 'and the others are COUNTED, not silently dropped');
    },
  },
  {
    id: 'parse-apostrophes-are-not-quotes',
    name: "a sentence with don't and the gate's is not a quotation",
    run() {
      eq(firstQuote("the gate's own rule doesn't say that"), null, 'apostrophes are not quotes');
      eq(firstQuote('it claims "a row lock" here'), 'a row lock', 'straight quotes are');
      eq(firstQuote('it claims “a row lock” here'), 'a row lock', 'and typographic ones');
      eq(firstQuote('it claims `a row lock` here'), 'a row lock', 'and backticks, last');
    },
  },
  {
    id: 'parse-prose-after-the-block-is-reported',
    name: 'prose after the block is reported and does not stop the findings being read',
    run() {
      const p = parseAudit(output([ROW_LOCK], { after: 'Let me know if you want more detail.' }));
      eq(p.findings.length, 1, 'the finding is still read');
      ok(p.after.length > 0, 'and the trailing line is reported');
    },
  },
  {
    id: 'parse-preamble-before-the-block',
    name: 'a model that talks before the heading is still read',
    run() {
      const p = parseAudit(output([ROW_LOCK], { preamble: 'I read eight files.\n\n' }));
      eq(p.findings.length, 1, 'the block is found after the preamble');
      ok(p.before > 0, 'and the preamble is located');
    },
  },
  {
    id: 'parse-stated-count-disagrees-with-the-list',
    name: 'a verdict saying three and listing one is both numbers, kept apart',
    run() {
      const p = parseAudit(output([ROW_LOCK], { verdict: '3 contradiction(s)' }));
      eq(p.stated, 3, 'what it said');
      eq(p.findings.length, 1, 'what it listed');
    },
  },

  // ── the quote check ─────────────────────────────────────────────────────
  {
    id: 'quote-line-is-corrected',
    name: "a quote cited at the wrong line is found and the line replaced — W7's third measurement",
    run() {
      const v = verifyQuote({ quote: 'Nothing here is eventually', statedLine: 2 }, ADR);
      eq(v.where, 'moved', 'the citation was wrong');
      eq(v.line, 4, 'and the real line is reported — line 4, where that sentence starts');
    },
  },
  {
    id: 'quote-resolves-to-its-own-first-line',
    name: 'a quote spanning two wrapped lines resolves to the first of THEM, not to an earlier window',
    run() {
      // MEASURED on this repository's README: the four-line window containing a
      // quote can start three lines above it, and this function's whole job is
      // to correct line numbers.
      const v = verifyQuote({ quote: 'the payment path takes a row lock on the balance' }, ADR);
      eq(v.line, 3, 'it begins on line 3, which ends "...and the payment path", and runs into line 4');
      eq(v.where, 'moved', 'no line was claimed, so it counts as corrected');
      // The four-line window that contains it starts at line 1.
      eq(verifyQuote({ quote: 'the payment path takes a row lock', statedLine: 1 }, ADR).line, 3,
        'and a claim of line 1 does not make line 1 the answer');
    },
  },
  {
    id: 'quote-absent-is-unverified-not-dropped',
    name: 'a paraphrased quote is absent, and the finding survives as unverified',
    run() {
      const v = verifyQuote({ quote: 'the wallet is locked pessimistically', statedLine: 4 }, ADR);
      eq(v.where, 'absent', 'a paraphrase is not in the file');
      eq(v.line, null, 'so there is no line');
      eq(v.block, null, 'and no block to key on');
    },
  },
  {
    id: 'quote-file-gone',
    name: 'a quote from a file that is not in the commit is `gone`, not `absent`',
    run() {
      eq(verifyQuote({ quote: 'anything' }, null).where, 'gone', 'a missing file is its own answer');
    },
  },
  {
    id: 'quote-emphasis-and-typography-fold',
    name: 'bold, backticks and curly punctuation do not stop a quote verifying',
    run() {
      const text = 'The wallet is **debited** inside the order’s own `transaction`.\n';
      const v = verifyQuote({ quote: "The wallet is debited inside the order's own transaction" }, text);
      eq(v.where, 'moved', 'it verifies');
      eq(v.line, 1, 'on its line');
      eq(normaliseQuote('  **a**   b—c  '), 'a b-c', 'the normalisation is the one documented');
    },
  },

  // ── the union ───────────────────────────────────────────────────────────
  {
    id: 'union-merges-two-quotes-of-one-sentence',
    name: 'two runs quoting different substrings of one wrapped sentence are ONE finding',
    run() {
      // MEASURED: keying on the line split this in two the moment the line
      // numbers became precise, which is how the block became the identity.
      // The two quotes must START ON DIFFERENT LINES, or this probe proves
      // nothing: with both inside line 4 the line keys match too, and deleting
      // the block from `findingId` left every probe green. Found by mutation.
      const qa = 'the payment path takes a row lock';          // ends line 3
      const qb = 'on the balance before it reads it. Nothing'; // inside line 4
      const a = verifyQuote({ quote: qa }, ADR);
      const b = verifyQuote({ quote: qb }, ADR);
      eq([a.line, b.line], [3, 4], 'they begin on different lines, which is the point');
      const one = { prose: 'docs/ADR-0001.md', quote: qa, ...a };
      const two = { prose: 'docs/ADR-0001.md', quote: qb, ...b };
      ok(`${one.prose}:${one.line}` !== `${two.prose}:${two.line}`, 'so a line key would split them');
      eq(findingId(one), findingId(two), 'the same block is the same finding');
      const u = unionRuns([{ findings: [one] }, { findings: [two] }]);
      eq(u.findings.length, 1, 'one finding after the union');
      eq(u.agreement.inAll, 1, 'seen by both runs');
      eq(u.agreement.spread, 0, 'and nothing came from a single run');
      eq(u.findings[0].reports.length, 2, 'both quotes are kept, so the merge hides nothing');
    },
  },
  {
    id: 'union-keeps-a-single-run-finding-with-its-count',
    name: 'a finding one run of two produced is reported as 1 of 2, not dropped',
    run() {
      const a = { prose: 'docs/a.md', quote: 'x', block: 1, line: 1 };
      const b = { prose: 'docs/b.md', quote: 'y', block: 9, line: 9 };
      const u = unionRuns([{ findings: [a, b] }, { findings: [a] }]);
      eq(u.findings.length, 2, 'the union is the union');
      eq(u.findings[1].runs.length, 1, 'and the second finding was seen once');
      eq(u.agreement.spread, 1, 'which is the spread this measures');
      eq(u.agreement.runs, [2, 1], 'the per-run counts are kept — this IS W7\'s measurement');
    },
  },
  {
    id: 'union-of-one-run-cannot-measure-spread',
    name: 'one run reports a null spread and says so in the artifact',
    run() {
      const u = unionRuns([{ findings: [finding({ prose: 'a.md', quote: 'x', block: 1, line: 1 })] }]);
      eq(u.agreement.spread, null, 'one sample cannot disagree with itself');
      const body = renderAudit({
        head: 'abc1234', base: 'main', auditor: 'me', agent: 'stub', runs: 1,
        agreement: u.agreement, findings: u.findings, corpus: ['a.md'], markerLine: '<!-- m -->',
      });
      ok(body.includes('One run cannot measure its own spread'), 'and the artifact says it');
    },
  },
  {
    id: 'union-is-stable',
    name: 'the same runs always produce the same refs, which is the determinism that exists here',
    run() {
      const runs = [
        { findings: [{ prose: 'b.md', quote: 'y', block: 2, line: 2 }, { prose: 'a.md', quote: 'x', block: 1, line: 1 }] },
        { findings: [{ prose: 'a.md', quote: 'x', block: 1, line: 1 }] },
      ];
      const first = unionRuns(runs).findings.map((f) => `${f.ref}:${f.prose}`);
      const again = unionRuns(runs).findings.map((f) => `${f.ref}:${f.prose}`);
      eq(first, again, 'twice over the same input');
      eq(first[0], 'F1:b.md', 'in order of first appearance, not sorted by anything else');
    },
  },

  // ── the corpus ──────────────────────────────────────────────────────────
  {
    id: 'areas-default-to-the-basename',
    name: 'with no configuration the area is the changed file\'s basename',
    run() {
      const a = areasOf(['src/wallet.mjs', 'README.md'], { isProse: (p) => p.endsWith('.md') });
      eq(a, [{ name: 'wallet', how: 'basename' }], 'the code file names the area, the prose does not');
    },
  },
  {
    id: 'areas-drop-names-that-match-everything',
    name: 'index, config and utils are not areas',
    run() {
      eq(areasOf(['src/index.mjs', 'src/config.mjs', 'a/b/utils.ts']), [], 'a stop word is no area');
      eq(areasOf(['src/ui.ts']), [], 'and neither is a name too short to be unique');
    },
  },
  {
    id: 'areas-from-a-declared-pattern',
    name: 'a declared pattern names the module, and the report says it was declared',
    run() {
      const a = areasOf(['libs/modules/payments/src/x.ts'], { areaFrom: ['^libs/modules/([^/]+)/'] });
      eq(a, [{ name: 'payments', how: 'declared' }], 'the capture group is the area');
    },
  },
  {
    id: 'areas-pattern-must-have-exactly-one-group',
    name: 'a pattern with two groups is refused by name — the group IS the area',
    run() {
      refuses(
        () => areasOf(['libs/modules/payments/x.ts'], { areaFrom: ['^(libs)/modules/([^/]+)/'] }),
        'needs exactly one',
        'two groups',
      );
    },
  },
  {
    id: 'corpus-is-touched-prose-plus-what-mentions-the-areas',
    name: 'an untouched record that mentions the changed area is audited too',
    run() {
      const c = proseCorpus({
        changed: ['src/wallet.mjs', 'docs/ADR-0001.md'],
        prose: ['docs/ADR-0001.md', 'docs/wallet-notes.md', 'docs/unrelated.md'],
        isProse: (p) => p.endsWith('.md'),
        read: (p) => ({ 'docs/wallet-notes.md': KNOWLEDGE, 'docs/unrelated.md': '# nothing\n' }[p] ?? ''),
      });
      eq(c.touched, ['docs/ADR-0001.md'], 'the branch touched one record');
      eq(c.mentioning.map((m) => m.path), ['docs/wallet-notes.md'], 'and one more mentions the area');
      eq(c.corpus.length, 2, 'both are audited');
    },
  },
  {
    id: 'corpus-cap-drops-the-least-relevant',
    name: 'the cap keeps the record that mentions two areas over the one that mentions one',
    run() {
      // MEASURED here: unranked, the cap took an ALPHABETICAL slice and dropped
      // every document about what the branch changed.
      const c = proseCorpus({
        changed: ['src/wallet.mjs', 'src/payments.mjs'],
        prose: ['docs/aaa.md', 'docs/zzz.md'],
        isProse: (p) => p.endsWith('.md'),
        read: (p) => (p === 'docs/zzz.md' ? 'wallet and payments' : 'wallet only'),
        maxCorpus: 1,
      });
      eq(c.corpus, ['docs/zzz.md'], 'two areas beat one, whatever the paths sort like');
      eq(c.dropped, ['docs/aaa.md'], 'and what was dropped is NAMED');
    },
  },
  {
    id: 'prompt-states-the-quote-contract',
    name: 'the prompt tells the model its quote will be looked up, which is why it quotes verbatim',
    run() {
      const p = auditPrompt({
        head: 'abc1234', base: 'main', mergeBase: 'def5678', stat: '1 file changed',
        corpus: ['docs/ADR-0001.md'],
      });
      ok(p.includes('QUOTE EXACTLY'), 'the requirement is stated');
      ok(p.includes('your line number is replaced'), 'and so is the consequence');
      ok(p.includes('docs/ADR-0001.md'), 'the corpus is listed');
      ok(p.includes('Do not report style, wishes'), "the source's three false-positive classes are kept");
    },
  },

  // ── the author's decisions ──────────────────────────────────────────────
  {
    id: 'decisions-read-a-hand-edited-artifact',
    name: 'an author\'s own formatting is read: bold, a colon, a dash, a full stop',
    run() {
      const body = `<!-- specgate-audit head=abc1234 auditor=me runs=2 findings=3 -->
#### F1 — \`a.md:1\`
**Decision:** accepted.
#### F2 — \`b.md:2\`
Decision: rejected — the sentence is about the future
#### F3 — \`c.md:3\`
**Decision**: ACCEPTED`;
      const d = auditDecisions(body);
      eq(d.map((x) => x.disposition), ['accepted', 'rejected', 'accepted'], 'all three read');
      eq(d[1].reason, 'the sentence is about the future', 'and the reason is kept');
    },
  },
  {
    id: 'decisions-a-word-that-is-not-a-decision',
    name: '"maybe" and the placeholder are undecided, and there is no third word',
    run() {
      const body = '#### F1 — `a.md:1`\n**Decision:** maybe\n#### F2 — `b.md:1`\n**Decision:** undecided\n'
        + '#### F3 — `c.md:1`\n**Decision:** deferred to next sprint';
      const d = auditDecisions(body);
      eq(d.map((x) => x.disposition), [null, null, null], 'none of them is a decision');
      eq(d[2].word, 'deferred', 'and the word they typed is kept, so the message can quote it');
      eq(DISPOSITIONS, ['accepted', 'rejected'], 'there are two words on purpose');
    },
  },
  {
    id: 'decisions-only-the-first-per-finding',
    name: 'a second Decision line under one finding does not overwrite the first',
    run() {
      const d = auditDecisions('#### F1 — `a.md:1`\n**Decision:** rejected — no\n**Decision:** accepted');
      eq(d.length, 1, 'one finding');
      eq(d[0].disposition, 'rejected', 'and the first answer stands');
    },
  },

  // ── the agent adapter ───────────────────────────────────────────────────
  {
    id: 'agent-prompt-must-not-be-interpolated',
    name: 'a run command naming {prompt} is refused — the prompt goes on stdin',
    run() {
      refuses(
        () => validateAgent({ id: 'x', run: 'claude -p {prompt}' }),
        'must not interpolate',
        'the length limit carried from review-post',
      );
    },
  },
  {
    id: 'agent-model-placeholder-without-a-model',
    name: 'a command naming {model} with no model set would ask for the empty string',
    run() {
      refuses(
        () => validateAgent({ id: 'x', run: 'claude -p --model {model}' }),
        'names `{model}` and no model is set',
        'an empty placeholder',
      );
    },
  },
  {
    id: 'agent-unknown-field',
    name: 'an unknown agent field is refused, because a misspelling turns a setting off',
    run() {
      refuses(
        () => validateAgent({ id: 'x', run: 'a', tools: 'Read' }),
        'unknown field(s) tools',
        'a plausible-looking key',
      );
    },
  },
  {
    id: 'agent-verification-nobody-can-reproduce',
    name: 'verified without `how` is refused — the same rule as a runner adapter and a forge',
    run() {
      refuses(
        () => validateAgent({ id: 'x', run: 'a', verified: { on: '2026-11-30', version: 'claude 2' } }),
        'verified.how must be a non-empty string',
        'half a verification',
      );
    },
  },
  {
    id: 'agent-unknown-built-in',
    name: 'an agent id nobody ships does not fall back to anything',
    run() {
      refuses(() => resolveAgent('gpt'), "no built-in agent 'gpt'", 'an unknown id');
    },
  },
  {
    id: 'agent-built-in-is-read-only-and-unverified',
    name: 'the shipped agent declares read-only tools, and that it has never been executed here',
    run() {
      const a = resolveAgent('claude');
      eq(a.verified, null, 'nobody has run it from this framework');
      ok(!a.run.includes('Write') && !a.run.includes('Edit'), `the tool list must be read-only: ${a.run}`);
      ok(a.run.includes('--allowedTools'), 'and it must name the list at all');
      const notes = agentNotes(a);
      ok(notes.some((n) => n.includes('deterministic')), 'it says it is a sampler');
      ok(notes.some((n) => n.includes('never been EXECUTED')), 'and that it is declared, not verified');
      ok(Object.keys(AGENTS).includes('claude'), 'and it is the built-in');
    },
  },

  {
    id: 'agent-example-in-the-docs-is-held-to-the-contract',
    name: 'the agent literal in docs/adapters.md §6 is run through the validator',
    run() {
      // The same rule the runner and forge examples live under: a documented
      // example nothing validates is the one shape in this framework that can
      // drift silently, because a reader copies it and the drift is theirs.
      // The runner pack selects on `granularity` and the forge pack on
      // `prView`; this one selects on `run:`, which only an agent has.
      const FENCE = '```';
      const doc = readFileSync(join(HERE, '..', '..', '..', 'docs', 'adapters.md'), 'utf8');
      // `run:` alone stopped being enough when §7 documented the wave's
      // DIGGER, which is the same shape with a different contract — so this
      // selects the one with a single `model:` and the wave pack selects the
      // one with `models:`. Each documented example is validated by its own
      // validator, which is what the rule was always about.
      const blocks = doc.split(`${FENCE}js`).slice(1)
        .map((part) => part.slice(0, part.indexOf(FENCE)).trim())
        .filter((body) => body.startsWith('{') && body.includes('run:') && !body.includes('models:'));
      if (blocks.length !== 1) {
        throw new ProbeFailure(
          `docs/adapters.md holds ${blocks.length} bare agent literal(s) in a \`js\` block, and §6 `
          + 'offers exactly one as the example an adopter copies.',
        );
      }
      let value;
      try {
        value = new Function(`return (${blocks[0]});`)();
      } catch (err) {
        throw new ProbeFailure(`the agent example is not valid JS: ${err.message}\n${blocks[0]}`);
      }
      let checked;
      try {
        checked = validateAgent(value, { where: 'docs/adapters.md §6' });
      } catch (err) {
        throw new ProbeFailure(
          `the documented agent is refused by the contract it is offered as an example of: ${err.message}`,
        );
      }
      eq(checked.id, 'claude', 'and it is the built-in that is documented');
      ok(!/Write|Edit|MultiEdit/.test(checked.run), `the documented tool list must be read-only: ${checked.run}`);
    },
  },

  // ── the command, against the stub agent ─────────────────────────────────
  {
    id: 'command-prompt-arrives-whole-on-stdin',
    name: 'the agent gets the prompt on stdin, with the corpus and the model filled in',
    run() {
      const s = repo({ agent: STUB_AGENT });
      try {
        cannedRuns(s.dir, [{ text: output([ROW_LOCK]) }, { text: output([ROW_LOCK]) }]);
        const res = runCmd(s, ['--base', 'main', '--auditor', 'me']);
        assertStatus(res, 0, 'the command ran');
        const seen = s.read('.agent.prompts');
        ok(seen.includes('docs/ADR-0001.md'), 'the corpus is in the prompt');
        ok(seen.includes('QUOTE EXACTLY'), 'and so is the quote contract');
        ok(seen.includes('--model test'), `the model placeholder is filled in: ${seen.slice(0, 200)}`);
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'command-runs-the-agent-twice',
    name: 'runs: 2 calls the agent twice and unions what each one said',
    run() {
      const s = repo({ agent: STUB_AGENT });
      try {
        cannedRuns(s.dir, [
          { text: output([ROW_LOCK]) },
          { text: output(['- **docs/wallet-notes.md:3** claims "settled by a cron" — but **src/wallet.mjs:1** debits inline.']) },
        ]);
        const res = runCmd(s, ['--base', 'main', '--auditor', 'me', '--json']);
        const d = json(res, 'two runs');
        eq(Number(s.read('.agent.count')), 2, 'the agent was called twice');
        eq(d.audited.union.runs, [1, 1], 'each run found one');
        eq(d.audited.union.union, 2, 'and they are different findings');
        eq(d.audited.union.inAll, 0, 'neither was seen by both');
        eq(d.audited.union.spread, 2, 'which is the spread, reported rather than hidden');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'command-one-run-fails',
    name: 'one failed run is reported and the artifact says how many answered',
    run() {
      const s = repo({ agent: STUB_AGENT });
      try {
        cannedRuns(s.dir, [{ text: output([ROW_LOCK]) }, { exit: 1, err: 'rate limited' }]);
        const res = runCmd(s, ['--base', 'main', '--auditor', 'me', '--json']);
        assertStatus(res, 0, 'one answer is still an answer');
        const d = json(res, 'a half-failed run');
        eq(d.audited.runs, 1, 'one run answered');
        eq(d.audited.requested, 2, 'and the artifact remembers what was asked for');
        ok(d.notes.some((n) => n.includes('run 2 of 2 failed')), `the failure is named: ${d.notes}`);
        ok(d.body.includes('1 of 2 run(s) did not answer'), 'and the artifact carries it');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'command-every-run-fails-is-cannot-run',
    name: 'every run failing is a 2, never a clean 0',
    run() {
      const s = repo({ agent: STUB_AGENT });
      try {
        cannedRuns(s.dir, [{ exit: 1, err: 'boom' }, { exit: 1, err: 'boom' }]);
        const res = runCmd(s, ['--base', 'main', '--auditor', 'me']);
        assertStatus(res, 2, 'nothing was audited, so nothing may look audited');
        assertOut(res, 'An audit that could not run is a 2, never a clean 0', 'and it says why');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'command-recognises-an-unauthenticated-client',
    name: 'an auth failure is named as one, and only on a failed run',
    run() {
      const s = repo({ agent: STUB_AGENT });
      try {
        cannedRuns(s.dir, [
          { exit: 1, err: 'Failed to authenticate: OAuth session expired' },
          { exit: 1, err: 'Failed to authenticate: OAuth session expired' },
        ]);
        const res = runCmd(s, ['--base', 'main', '--auditor', 'me']);
        assertStatus(res, 2, 'an unauthenticated client audits nothing');
        assertOut(res, 'looks like an unauthenticated client', 'the operator is told what to fix');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'command-quoting-auth-prose-is-not-an-auth-failure',
    name: 'a SUCCESSFUL run quoting "must be logged in" is not reported as unauthenticated',
    run() {
      // The source carries this distinction with its reason: a successful audit
      // may legitimately quote auth prose out of the documents it read.
      const s = repo({
        agent: STUB_AGENT,
        base: {
          'docs/ADR-0001.md': '# ADR\n\nThe buyer must be logged in before checkout.\n',
          'src/wallet.mjs': 'export const debit = () => 1;\n',
        },
      });
      try {
        const f = '- **docs/ADR-0001.md:3** claims "The buyer must be logged in before checkout" '
          + '— but **src/wallet.mjs:1** checks nothing.';
        cannedRuns(s.dir, [{ text: output([f]) }, { text: output([f]) }]);
        const res = runCmd(s, ['--base', 'main', '--auditor', 'me']);
        assertStatus(res, 0, 'it ran');
        assertNotOut(res, 'unauthenticated client', 'and nothing was mistaken for an auth failure');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'command-no-prose-calls-no-agent',
    name: 'a branch no prose mentions is 0 with nothing audited, and the agent is never called',
    run() {
      const s = repo({
        agent: STUB_AGENT,
        base: { 'src/zq7.mjs': 'export const x = 1;\n', 'docs/ADR-0001.md': '# ADR\n\nNothing relevant.\n' },
        branch: { 'src/zq7.mjs': 'export const x = 2;\n' },
      });
      try {
        cannedRuns(s.dir, [{ text: output([]) }]);
        const res = runCmd(s, ['--base', 'main', '--auditor', 'me']);
        assertStatus(res, 0, 'nothing to audit is not a failure');
        assertOut(res, 'There is nothing for an audit to contradict', 'and it says so');
        ok(!existsSync(join(s.dir, '.agent.count')), 'the agent was never called, so nothing was spent');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'command-without-an-agent-is-cannot-run',
    name: 'no agent configured is a 2 naming what to set, not a clean audit',
    run() {
      const s = repo({});
      try {
        const res = runCmd(s, ['--base', 'main', '--auditor', 'me']);
        assertStatus(res, 2, 'an audit nobody can run must not pass');
        assertOut(res, 'AD00', 'by code, which is what a reader greps for');
        assertOut(res, 'an audit nobody ran must not look like an audit that found nothing', 'and it says why');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'command-replays-recorded-output',
    name: '--from replays recorded runs, calls nothing, and says the artifact is reproducible',
    run() {
      const s = repo({ agent: STUB_AGENT });
      try {
        s.write('r1.txt', output([ROW_LOCK]));
        s.write('r2.txt', output([ROW_LOCK]));
        const res = runCmd(s, ['--base', 'main', '--auditor', 'me', '--from', 'r1.txt,r2.txt']);
        assertStatus(res, 0, 'a replay is a run');
        assertOut(res, 'no agent was called', 'and it says nothing was spent');
        ok(!existsSync(join(s.dir, '.agent.count')), 'the agent really was not called');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'command-unreadable-runs-are-cannot-run',
    name: 'runs that printed something unparseable are a 2 with each one named',
    run() {
      const s = repo({ agent: STUB_AGENT });
      try {
        cannedRuns(s.dir, [{ text: 'I need more permissions.' }, { text: 'Same here.' }]);
        const res = runCmd(s, ['--base', 'main', '--auditor', 'me']);
        assertStatus(res, 2, 'no readable answer is no answer');
        assertOut(res, 'nothing in this output looks like an audit block', 'and each run is named');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'command-corrects-the-line-and-says-it-did',
    name: 'a run naming the wrong line gets it corrected, and the note cites W7',
    run() {
      const s = repo({ agent: STUB_AGENT });
      try {
        const wrong = '- **docs/ADR-0001.md:99** claims "takes a row lock on the balance" — but '
          + '**src/wallet.mjs:1** does not.';
        cannedRuns(s.dir, [{ text: output([wrong]) }, { text: output([wrong]) }]);
        const res = runCmd(s, ['--base', 'main', '--auditor', 'me', '--json']);
        const d = json(res, 'a wrong line');
        eq(d.audited.reported[0].line, 4, 'the artifact carries the real line, not the 99 it claimed');
        ok(d.notes.some((n) => n.includes("W7's third measurement")), 'and the note says what was caught');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'command-needs-an-auditor',
    name: 'an artifact with nobody to name is refused: it is the record of a person having looked',
    run() {
      const s = repo({ agent: STUB_AGENT });
      try {
        cannedRuns(s.dir, [{ text: output([ROW_LOCK]) }, { text: output([ROW_LOCK]) }]);
        const res = runCmd(s, ['--base', 'main']);
        assertStatus(res, 2, 'no auditor, no artifact');
        assertOut(res, 'it is the record of a person having looked', 'and it says what the name is for');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'command-posts-an-answered-artifact',
    name: '--post --body puts an edited artifact up through the forge',
    run() {
      const s = repo({ agent: STUB_AGENT, canned: ({ head }) => ({ head }) });
      try {
        cannedRuns(s.dir, [{ text: output([ROW_LOCK]) }, { text: output([ROW_LOCK]) }]);
        runCmd(s, ['--base', 'main', '--auditor', 'me', '--out', 'audit.md']);
        const body = s.read('audit.md').replace('**Decision:** undecided', '**Decision:** accepted');
        s.write('audit.md', body);
        const res = runCmd(s, ['--post', '42', '--body', 'audit.md']);
        assertStatus(res, 0, 'posting an answered artifact works');
        ok(s.read('.posted.md').includes('specgate-audit head='), 'the marker is on the comment');
        ok(s.read('.posted.md').includes('**Decision:** accepted'), 'and so is the decision');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'command-posting-an-undecided-artifact-is-a-note',
    name: 'posting an undecided artifact is allowed and noted — the gate is what refuses it',
    run() {
      const s = repo({ agent: STUB_AGENT, canned: ({ head }) => ({ head }) });
      try {
        cannedRuns(s.dir, [{ text: output([ROW_LOCK]) }, { text: output([ROW_LOCK]) }]);
        runCmd(s, ['--base', 'main', '--auditor', 'me', '--out', 'audit.md']);
        const res = runCmd(s, ['--post', '42', '--body', 'audit.md']);
        assertStatus(res, 0, 'it is posted');
        assertOut(res, 'Posting is allowed — the gate is what refuses it', 'with the reason stated');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'command-post-rejected-by-the-forge',
    name: 'a forge that will not take the comment is AD01, and the artifact is not reported as posted',
    run() {
      const s = repo({ agent: STUB_AGENT, canned: ({ head }) => ({ head, postExit: 1 }) });
      try {
        cannedRuns(s.dir, [{ text: output([ROW_LOCK]) }, { text: output([ROW_LOCK]) }]);
        runCmd(s, ['--base', 'main', '--auditor', 'me', '--out', 'audit.md']);
        const res = runCmd(s, ['--post', '42', '--body', 'audit.md']);
        assertStatus(res, 2, 'an artifact nobody can read is not an artifact');
        assertOut(res, 'AD01', 'by code');
        assertOut(res, 'would not accept the comment', 'naming what happened');
        assertNotOut(res, '✓ posted', 'and it must not claim to have posted it');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'command-refuses-a-body-with-no-marker',
    name: 'a body whose first line was removed is refused: the gate would never find it',
    run() {
      const s = repo({ agent: STUB_AGENT, canned: ({ head }) => ({ head }) });
      try {
        s.write('hand.md', '## Prose audit\n\nlooks fine\n');
        const res = runCmd(s, ['--post', '42', '--body', 'hand.md']);
        assertStatus(res, 2, 'an artifact without its marker certifies nothing');
        assertOut(res, 'does not open with a `specgate-audit` marker', 'and the marker is named');
      } finally {
        s.cleanup();
      }
    },
  },

  // ── the gate ────────────────────────────────────────────────────────────
  {
    id: 'gate-no-artifact',
    name: 'no artifact on the pull request is AU01, naming the two commands that make one',
    run() {
      const s = repo({
        canned: ({ head }) => ({ head, comments: [{ body: 'looks good to me', login: 'someone' }] }),
      });
      try {
        const res = runGateAt(s, ['42', '--base', 'main']);
        assertStatus(res, 1, 'no audit is a failure, not a cannot-run');
        assertOut(res, 'AU01', 'by code');
        assertOut(res, 'none of them opening with a `specgate-audit` marker', 'and it counts the thread');
        assertOut(res, 'specgate audit --base', 'and names how to make one');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-a-quoted-artifact-is-inert',
    name: 'a comment QUOTING an artifact is not an artifact — the anchoring lesson, with the audit marker',
    run() {
      const s = repo({
        canned: ({ head, blobs }) => ({
          head,
          comments: [{
            body: `I think this is what you meant:\n\n\`\`\`\n${artifactFor({
              head,
              findings: [finding()],
              covers: Object.entries(blobs(head, ['docs/ADR-0001.md'])).map(([path, blob]) => ({ path, blob })),
              decisions: ['accepted'],
            })}\n\`\`\``,
            login: 'someone',
          }],
        }),
      });
      try {
        const res = runGateAt(s, ['42', '--base', 'main']);
        assertStatus(res, 1, 'a quoted artifact must not count');
        assertOut(res, 'AU01', 'so the verdict is no artifact');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-undecided-finding-fails',
    name: 'a finding with no decision is AU02 — the whole gate',
    run() {
      const s = repo({
        canned: ({ head, blobs }) => ({
          head,
          comments: [{
            body: artifactFor({
              head,
              findings: [finding()],
              covers: Object.entries(blobs(head, ['docs/ADR-0001.md', 'docs/wallet-notes.md']))
                .map(([path, blob]) => ({ path, blob })),
            }),
            login: 'auditor',
          }],
        }),
      });
      try {
        const res = runGateAt(s, ['42', '--base', 'main']);
        assertStatus(res, 1, 'an unanswered advisory must not be green');
        assertOut(res, 'AU02', 'by code');
        assertOut(res, 'F1 ("undecided")', 'naming the finding and the word that was typed');
        assertOut(res, 'an advisory nobody answered', 'and why this gate exists');
        const status = s.read('.status.log');
        ok(status.includes('failure'), `the status must be failure, got: ${status}`);
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-the-author-may-post-the-audit',
    name: 'an artifact by the pull request author passes — unlike a review, deliberately',
    run() {
      const s = repo({
        canned: ({ head, blobs }) => ({
          head,
          author: 'author',
          comments: [{
            body: artifactFor({
              head,
              auditor: 'author',
              findings: [finding()],
              covers: Object.entries(blobs(head, ['docs/ADR-0001.md', 'docs/wallet-notes.md']))
                .map(([path, blob]) => ({ path, blob })),
              decisions: ['rejected — the ADR describes the intended end state'],
            }),
            login: 'author',
          }],
        }),
      });
      try {
        const res = runGateAt(s, ['42', '--base', 'main']);
        assertStatus(res, 0, 'the person who wrote the prose is the person who answers for it');
        assertOut(res, '0 accepted, 1 rejected', 'and a rejection with a reason is an answer');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-prose-never-audited',
    name: 'a prose file the branch changed and the audit never read is AU03',
    run() {
      const s = repo({
        branch: {
          'src/wallet.mjs': 'export const debit = () => 2;\n',
          'docs/new-record.md': '# New\n\nThe debit is asynchronous.\n',
        },
        canned: ({ head, blobs }) => ({
          head,
          comments: [{
            body: artifactFor({
              head,
              findings: [],
              covers: Object.entries(blobs(head, ['docs/ADR-0001.md'])).map(([path, blob]) => ({ path, blob })),
            }),
            login: 'auditor',
          }],
        }),
      });
      try {
        const res = runGateAt(s, ['42', '--base', 'main']);
        assertStatus(res, 1, 'unaudited prose is uncovered');
        assertOut(res, 'AU03', 'by code');
        assertOut(res, 'docs/new-record.md — never audited', 'naming the file and which kind of gap it is');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-prose-changed-after-the-audit',
    name: 'prose audited and then changed is AU03, and says the rest still counts',
    run() {
      const s = repo({
        commits: [{ files: { 'docs/ADR-0001.md': `${ADR}\nAnd a later paragraph.\n` }, message: 'more prose' }],
        canned: ({ head, blobs, rev }) => ({
          head,
          comments: [{
            body: artifactFor({
              // The artifact names the commit it was READ AT, with that
              // commit's blob ids — which is what `specgate audit` writes. An
              // earlier version of this fixture put the new head on it, so the
              // coverage claim did not hold and AU04 fired instead of AU03:
              // the same mistake SG-A11's probes recorded, one card later.
              head: rev('HEAD~1'),
              findings: [],
              covers: Object.entries(blobs('HEAD~1', ['docs/ADR-0001.md'])).map(([path, blob]) => ({ path, blob })),
            }),
            login: 'auditor',
          }],
        }),
      });
      try {
        const res = runGateAt(s, ['42', '--base', 'main']);
        assertStatus(res, 1, 'an audit of the old text does not cover the new one');
        assertOut(res, 'audited, then changed', 'and the two kinds of gap are kept apart');
        assertOut(res, 'What it already covered still counts', 'with the per-file rule stated');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-forged-coverage',
    name: 'coverage claiming content the commit does not have is AU04',
    run() {
      const s = repo({
        canned: ({ head }) => ({
          head,
          comments: [{
            body: artifactFor({
              head,
              findings: [],
              covers: [{ path: 'docs/ADR-0001.md', blob: 'f'.repeat(40) }],
            }),
            login: 'auditor',
          }],
        }),
      });
      try {
        const res = runGateAt(s, ['42', '--base', 'main']);
        assertStatus(res, 1, 'a forged artifact records nothing');
        assertOut(res, 'AU04', 'by code');
        assertOut(res, 'forged or edited by hand', 'and says which two things it could be');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-a-deleted-finding',
    name: 'a finding deleted from the body is AU05 — the count it states is checked',
    run() {
      const s = repo({
        canned: ({ head, blobs }) => {
          const covers = Object.entries(blobs(head, ['docs/ADR-0001.md', 'docs/wallet-notes.md']))
            .map(([path, blob]) => ({ path, blob }));
          const full = artifactFor({
            head, covers, findings: [finding(), finding({ ref: 'F2', prose: 'docs/wallet-notes.md', line: 3, block: 3, quote: 'settled by a cron' })],
            decisions: ['accepted', 'accepted'],
          });
          // The author removes the second finding's block and leaves the
          // marker's count alone.
          const cut = full.slice(0, full.indexOf('#### F2'));
          return { head, comments: [{ body: cut, login: 'auditor' }] };
        },
      });
      try {
        const res = runGateAt(s, ['42', '--base', 'main']);
        assertStatus(res, 1, 'a finding nobody answered is not answered by deleting it');
        assertOut(res, 'AU05', 'by code');
        assertOut(res, 'says 2 finding(s) and its body lists 1', 'with both numbers');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-too-few-runs',
    name: 'an artifact from one run where two are required is AU06',
    run() {
      const s = repo({
        canned: ({ head, blobs }) => ({
          head,
          comments: [{
            body: artifactFor({
              head, runs: 1, findings: [],
              covers: Object.entries(blobs(head, ['docs/ADR-0001.md', 'docs/wallet-notes.md']))
                .map(([path, blob]) => ({ path, blob })),
            }),
            login: 'auditor',
          }],
        }),
      });
      try {
        const res = runGateAt(s, ['42', '--base', 'main']);
        assertStatus(res, 1, 'one sample is not the measurement the repository asked for');
        assertOut(res, 'AU06', 'by code');
        assertOut(res, '5 findings and 8 findings with zero overlap', 'and the recorded reason');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-a-moot-finding-needs-no-decision',
    name: 'a finding whose quoted prose was edited away is moot, and the artifact still passes',
    run() {
      const s = repo({
        // The branch answers the finding by rewriting the sentence it quoted.
        commits: [{
          files: {
            'docs/ADR-0001.md': '# ADR-0001 — the wallet\n\nThe wallet is debited by a cron, '
              + 'and nothing takes a lock.\n',
          },
          message: 'fix the ADR',
        }],
        canned: ({ head, blobs }) => ({
          head,
          comments: [{
            body: artifactFor({
              head, findings: [finding()],
              covers: Object.entries(blobs(head, ['docs/ADR-0001.md', 'docs/wallet-notes.md']))
                .map(([path, blob]) => ({ path, blob })),
            }),
            login: 'auditor',
          }],
        }),
      });
      try {
        const res = runGateAt(s, ['42', '--base', 'main']);
        assertStatus(res, 0, 'a finding answered by editing the sentence is answered');
        assertOut(res, '1 finding(s) are moot', 'and the gate says so');
        assertNotOut(res, 'AU02', 'so it does not also demand a decision');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-an-unverifiable-quote-still-needs-a-decision',
    name: 'a finding whose quote never verified is NOT moot — the free-pass hole, closed',
    run() {
      // MEASURED while building this: the gate declared every unverifiable
      // citation moot, because "edited away" and "never findable" both look
      // like `absent` at the head. The artifact carries which it was.
      const s = repo({
        canned: ({ head, blobs }) => ({
          head,
          comments: [{
            body: artifactFor({
              head,
              findings: [finding({ quote: 'the wallet is locked pessimistically', where: 'absent', line: null, block: null })],
              covers: Object.entries(blobs(head, ['docs/ADR-0001.md', 'docs/wallet-notes.md']))
                .map(([path, blob]) => ({ path, blob })),
            }),
            login: 'auditor',
          }],
        }),
      });
      try {
        const res = runGateAt(s, ['42', '--base', 'main']);
        assertStatus(res, 1, 'an unverifiable finding must not excuse itself');
        assertOut(res, 'AU02', 'it still needs an answer');
        assertOut(res, 'not an exemption', 'and the gate says what the weak evidence means');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-no-forge-is-cannot-run',
    name: 'no forge is AU00 naming the local rehearsal, not a pass',
    run() {
      const s = repo({});
      try {
        const res = runGateAt(s, ['42', '--base', 'main']);
        assertStatus(res, 2, 'a gate that cannot answer says so');
        assertOut(res, 'nothing may certify that by default', 'and refuses to default to a pass');
        assertOut(res, 'pass --artifact FILE to rehearse the check locally', 'and names what can be done offline');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-local-artifact-writes-no-status',
    name: '--artifact rehearses the arithmetic and writes NO commit status',
    run() {
      const s = repo({
        canned: ({ head }) => ({ head }),
      });
      try {
        s.write('audit.md', artifactFor({
          head: s.head, findings: [finding()], decisions: ['accepted'],
          covers: Object.entries(s.blobs(s.head, ['docs/ADR-0001.md', 'docs/wallet-notes.md']))
            .map(([path, blob]) => ({ path, blob })),
        }));
        const res = runGateAt(s, ['--artifact', 'audit.md', '--base', 'main']);
        assertStatus(res, 0, 'the local rehearsal agrees');
        assertOut(res, 'a local rehearsal', 'and marks itself as one');
        assertOut(res, 'not the one branch protection reads', 'with the consequence stated');
        ok(!existsSync(join(s.dir, '.status.log')), 'no status may be written from a file');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-status-write-fails',
    name: 'a status that could not be written is AU07, and the check stays pending',
    run() {
      const s = repo({
        canned: ({ head, blobs }) => ({
          head,
          statusExit: 1,
          comments: [{
            body: artifactFor({
              head, findings: [finding()], decisions: ['accepted'],
              covers: Object.entries(blobs(head, ['docs/ADR-0001.md', 'docs/wallet-notes.md']))
                .map(([path, blob]) => ({ path, blob })),
            }),
            login: 'auditor',
          }],
        }),
      });
      try {
        const res = runGateAt(s, ['42', '--base', 'main']);
        assertStatus(res, 2, 'a verdict the forge never heard is not a pass');
        assertOut(res, 'AU07', 'by code');
        assertOut(res, 'the required check stays pending, which is not a pass', 'and says what that means');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-newest-artifact-wins',
    name: 'an auditor who posts twice meant the second',
    run() {
      const s = repo({
        canned: ({ head, blobs }) => {
          const covers = Object.entries(blobs(head, ['docs/ADR-0001.md', 'docs/wallet-notes.md']))
            .map(([path, blob]) => ({ path, blob }));
          return {
            head,
            comments: [
              { body: artifactFor({ head, findings: [finding()], covers }), login: 'auditor' },
              { body: artifactFor({ head, findings: [finding()], covers, decisions: ['accepted'] }), login: 'auditor' },
            ],
          };
        },
      });
      try {
        const res = runGateAt(s, ['42', '--base', 'main']);
        assertStatus(res, 0, 'the second artifact is the answer');
        assertOut(res, '1 accepted', 'and its decisions are the ones read');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-marker-without-a-head-or-auditor',
    name: 'a marker missing the head or the auditor is not an artifact',
    run() {
      const s = repo({
        canned: ({ head }) => ({
          head,
          comments: [
            { body: '<!-- specgate-audit auditor=me runs=2 findings=0 -->\n## Prose audit\n', login: 'me' },
            { body: '<!-- specgate-audit head=abc1234 runs=2 findings=0 -->\n## Prose audit\n', login: 'me' },
          ],
        }),
      });
      try {
        const res = runGateAt(s, ['42', '--base', 'main']);
        assertStatus(res, 1, 'neither of those certifies anything');
        assertOut(res, 'AU01', 'so there is no artifact');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-dry-run-writes-nothing',
    name: '--dry-run computes the verdict and writes no status',
    run() {
      const s = repo({
        canned: ({ head, blobs }) => ({
          head,
          comments: [{
            body: artifactFor({
              head, findings: [finding()], decisions: ['accepted'],
              covers: Object.entries(blobs(head, ['docs/ADR-0001.md', 'docs/wallet-notes.md']))
                .map(([path, blob]) => ({ path, blob })),
            }),
            login: 'auditor',
          }],
        }),
      });
      try {
        const res = runGateAt(s, ['42', '--base', 'main', '--dry-run']);
        assertStatus(res, 0, 'the verdict is still computed');
        assertOut(res, 'no status written', 'and it says nothing was written');
        ok(!existsSync(join(s.dir, '.status.log')), 'and nothing was');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-config-refuses-one-marker-for-two-artifacts',
    name: 'the audit marker and the review marker must differ, or each gate reads the other\'s record',
    run() {
      const s = repo({ config: { marker: 'specgate-review' } });
      try {
        const res = runGateAt(s, ['42', '--base', 'main']);
        assertStatus(res, 2, 'a config that confuses two records cannot be run');
        assertOut(res, 'each gate would read the other', 'and the reason is named');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-config-refuses-marker-equal-to-context',
    name: 'the marker and the status context must differ, for the measured required-check reason',
    run() {
      const s = repo({ config: { marker: 'audit-present' } });
      try {
        const res = runGateAt(s, ['42', '--base', 'main']);
        assertStatus(res, 2, 'one string for both is refused');
        assertOut(res, 'a search for either find the other', 'with the reason');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'gate-config-refuses-empty-prose',
    name: 'audit.prose empty is refused: nothing would count as prose and the audit would always be clean',
    run() {
      const s = repo({ config: { prose: [] } });
      try {
        const res = runGateAt(s, ['42', '--base', 'main']);
        assertStatus(res, 2, 'a check that refuses nothing is not configured');
        assertOut(res, 'looks configured and refuses nothing', 'with the reason');
      } finally {
        s.cleanup();
      }
    },
  },
];
