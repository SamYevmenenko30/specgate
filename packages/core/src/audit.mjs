/**
 * audit.mjs — the prose audit's deterministic half.
 *
 * The audit asks a question no parser can answer: **is this sentence about the
 * code still true?** An ADR written in commit 3 and behaviour changed in commit
 * 40 contradict each other invisibly, and diff-scoped review sees neither side.
 * (The recorded case: a branch shipped `delete` without password re-auth while
 * its own ADR and tech-debt note still promised re-auth.) So the source runs a
 * model over the branch's prose and prints what it says.
 *
 * Which is exactly why it is the weakest thing this framework carries.
 * [W7](../../../docs/weak-spots.md) is four measurements, not an opinion:
 *
 *   1. **5 findings and 8 findings, zero overlap**, on the same tree.
 *   2. **It exits 0 while printing a verdict**, so the review request pastes
 *      findings nobody read.
 *   3. **It attributed a correct finding to the wrong file and line.**
 *   4. On a commit with three real contradictions **the CI check was green**,
 *      because the check only asserted that the audit ran.
 *
 * ── What cannot be fixed, said first ──────────────────────────────────────
 *
 * A model cannot be made deterministic. Nothing in this module tries: one
 * sample of a sampler is not a measurement, and a gate that pretends otherwise
 * is the failure this framework is about.
 *
 * So the determinism this module delivers is the determinism of the
 * **processing**: the same model output always yields the same artifact, down
 * to the finding ids. The model's own spread is not hidden — it is sampled
 * `audit.runs` times, unioned, and every finding carries **how many runs saw
 * it**. A finding one run of two produced is reported as `1 of 2` rather than
 * dropped or presented as a fact: W7's measurement, re-taken on every run, by
 * the tool it is about.
 *
 * ── The quote check, which is the keystone ────────────────────────────────
 *
 * Every finding must quote the sentence it is about. That quote is then looked
 * up in the file at the commit being audited, and the finding's location is
 * **the line the quote is actually on** — not the line the model typed. One
 * mechanism, three jobs:
 *
 *   - it kills measurement 3 outright: a wrong line is corrected, and a quote
 *     that is nowhere in the file is reported as unverified rather than
 *     believed;
 *   - it gives the UNION its identity. Two runs phrase the same contradiction
 *     differently and quote different substrings of one sentence; resolved to a
 *     line, they are one finding. Without the quote check there is no union,
 *     only two lists;
 *   - it makes a finding survive a push. When the quoted prose is gone at the
 *     head, the finding is **moot** — the sentence it was about no longer
 *     exists — and the rest of the artifact still counts. That is W9's shape
 *     applied to prose, and it is why the gate does not key on a SHA.
 *
 * ── What stays self-reported ──────────────────────────────────────────────
 *
 * The same thing as in a review (see `review.mjs`): quality. Nothing here can
 * tell whether the model read the code carefully, and an author who deletes a
 * finding from the artifact and lowers its count has forged it. Stated rather
 * than papered over — what IS checked is that an artifact exists, that it
 * covers the prose the branch changed, that its coverage claim holds at the
 * commit it names, that every finding still standing carries a human decision,
 * and that the count it states matches the findings it lists.
 */

import { blocks } from './restated.mjs';

/** The audit marker's fields, in the order they are written. */
export const AUDIT_FIELDS = ['head', 'auditor', 'runs', 'agent', 'findings', 'covers'];

/** What a person may do with a finding. There is no third word on purpose: a
 *  "deferred" or "wontfix" column is how a triage becomes a formality. A
 *  finding the author disagrees with is `rejected` WITH a reason, which is a
 *  sentence somebody else can read in the pull request. */
export const DISPOSITIONS = ['accepted', 'rejected'];

export class AuditError extends Error {}

// ── The agent, as an adapter ────────────────────────────────────────────────

/** Every field an agent adapter may carry. */
const AGENT_FIELDS = ['id', 'run', 'model', 'cannot', 'verified'];

/**
 * The one built-in, and it is the source's own command line.
 *
 * Two properties of it are not decoration:
 *
 * - **the prompt arrives on stdin.** It is thousands of characters — the
 *   corpus, the diffstat and the output contract — and a command line has a
 *   length limit. `review-post` carries the same rule for an artifact body,
 *   measured there first; here it is enforced (`{prompt}` in a template is
 *   refused).
 * - **the tools are read-only.** An audit that can write is not an audit. The
 *   list names Read, Grep, Glob and three read-only git subcommands, and
 *   nothing else. No adapter contract can enforce that — a repository writing
 *   its own command line can hand a model anything — so it is said here, in
 *   `cannot`, and in the gate's own output.
 */
export const BUILT_IN = {
  claude: {
    id: 'claude',
    run: 'claude -p --model {model} --allowedTools '
      + "'Read,Grep,Glob,Bash(git diff:*),Bash(git show:*),Bash(git log:*)'",
    model: 'sonnet',
    cannot: [
      'be deterministic — it is a sampler, which is why this command runs it `audit.runs` times '
      + 'and reports the agreement instead of one sample',
      'be stopped from writing by anything in this contract: the tool list above is read-only, '
      + 'and a repository that writes its own command line is on its own honour there',
      'run without the operator\'s own subscription or token — this is not a CI gate and the '
      + 'framework never runs it for anybody',
    ],
    verified: null,
  },
};

export function resolveAgent(value, { where = 'audit.agent' } = {}) {
  if (typeof value === 'string') {
    const found = BUILT_IN[value];
    if (found === undefined) {
      throw new AuditError(
        `${where}: no built-in agent '${value}'. One of: ${Object.keys(BUILT_IN).join(', ')} — or `
        + 'an object of your own, which is held to the same contract.',
      );
    }
    return { ...validateAgent(found, { where: `built-in agent '${value}'` }), shipped: true };
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new AuditError(
      `${where}: must be the id of a built-in agent, or an agent object. `
      + `Got ${Array.isArray(value) ? 'an array' : typeof value}.`,
    );
  }
  return validateAgent(value, { where });
}

export function validateAgent(raw, { where = 'agent' } = {}) {
  const unknown = Object.keys(raw).filter((k) => !AGENT_FIELDS.includes(k));
  if (unknown.length > 0) {
    throw new AuditError(
      `${where}: unknown field(s) ${unknown.join(', ')}. Known: ${AGENT_FIELDS.join(', ')}.`,
    );
  }
  if (typeof raw.id !== 'string' || raw.id.trim() === '') {
    throw new AuditError(`${where}: id must be a non-empty string — it is what a verdict names`);
  }
  if (typeof raw.run !== 'string' || raw.run.trim() === '') {
    throw new AuditError(
      `${where}: run must be the command line that reads a prompt on stdin and prints the `
      + 'audit on stdout',
    );
  }
  // The measured reason, carried from `review-post`: a body interpolated into a
  // command line is silently truncated at the shell's argument limit, and the
  // prompt is the longest thing this framework builds.
  if (raw.run.includes('{prompt}')) {
    throw new AuditError(
      `${where}: run must not interpolate \`{prompt}\` — the prompt is the corpus, the diffstat `
      + 'and the output contract, which is thousands of characters, and a command line has a '
      + 'length limit. It is written to the command\'s stdin.',
    );
  }
  if (raw.model !== undefined && raw.model !== null
    && (typeof raw.model !== 'string' || raw.model.trim() === '')) {
    throw new AuditError(`${where}: model must be a non-empty string, or null`);
  }
  if (raw.run.includes('{model}') && (raw.model ?? null) === null) {
    throw new AuditError(
      `${where}: run names \`{model}\` and no model is set, so the command would ask for the `
      + 'empty string. Name the model, or take the placeholder out.',
    );
  }
  const cannot = raw.cannot ?? [];
  if (!Array.isArray(cannot) || cannot.some((c) => typeof c !== 'string' || c.trim() === '')) {
    throw new AuditError(`${where}: cannot must be an array of non-empty strings`);
  }
  const verified = raw.verified ?? null;
  if (verified !== null) {
    if (typeof verified !== 'object' || Array.isArray(verified)) {
      throw new AuditError(`${where}: verified must be {on, version, how}, or null`);
    }
    for (const key of ['on', 'version', 'how']) {
      if (typeof verified[key] !== 'string' || verified[key].trim() === '') {
        throw new AuditError(
          `${where}: verified.${key} must be a non-empty string — a verification nobody can `
          + 'date, place or reproduce is not one.',
        );
      }
    }
  }
  return {
    id: raw.id,
    run: raw.run,
    model: raw.model ?? null,
    cannot: [...cannot],
    verified,
    shipped: false,
  };
}

/** The lines a result prints about the agent it used — the same two a forge or
 *  a runner adapter prints: what it admits it cannot do, and whether anybody
 *  has run it. */
export function agentNotes(agent) {
  const notes = agent.cannot.map((c) => `agent '${agent.id}' cannot ${c}`);
  if (agent.verified === null && agent.shipped === true) {
    notes.push(
      `agent '${agent.id}' has never been EXECUTED by this framework — its command line is `
      + 'declared, not verified.',
    );
  }
  return notes;
}

// ── The corpus ─────────────────────────────────────────────────────────────

/**
 * The words that name what this branch is about, read off the paths it changed.
 *
 * The source derives them from two hardcoded shapes of its own
 * (`libs/modules/<x>/`, `apps/web/app/domains/<x>/`), which is the kind of line
 * that makes a gate unportable. Two tiers instead:
 *
 *   declared  `audit.areaFrom` — patterns with exactly one capture group, the
 *             area's name. A repository that has modules says so once.
 *   default   the BASENAME of each changed non-prose file, which needs no
 *             configuration and is right more often than it looks: prose that
 *             mentions `merge-check` or `wallet` is prose about the code that
 *             changed.
 *
 * The default's failure mode is a name so common it matches everything, so
 * short names and a stop list are dropped — and the result is reported, because
 * an area set nobody can see is a corpus nobody can predict.
 */
export function areasOf(changed, {
  areaFrom = [], minLength = 4, stopWords = DEFAULT_STOP_WORDS, isProse = () => false,
} = {}) {
  const areas = new Map();
  const patterns = areaFrom.map((p) => {
    const re = p instanceof RegExp ? p : new RegExp(p);
    if (countGroups(re) !== 1) {
      throw new AuditError(
        `audit.areaFrom: ${re.source} has ${countGroups(re)} capture groups and needs exactly `
        + 'one — the group IS the area name.',
      );
    }
    return re;
  });
  for (const path of changed) {
    if (isProse(path)) continue;
    let named = false;
    for (const re of patterns) {
      const m = re.exec(path);
      if (m === null || m[1] === undefined || m[1] === '') continue;
      add(areas, m[1], 'declared');
      named = true;
    }
    if (named || patterns.length > 0) continue;
    const base = path.split('/').pop().replace(/\.[^.]+$/, '');
    if (base.length < minLength) continue;
    if (stopWords.includes(base.toLowerCase())) continue;
    add(areas, base, 'basename');
  }
  return [...areas.entries()].map(([name, how]) => ({ name, how }));
}

/** Names that would match every document in the repository. Not a guess: each
 *  of these is a file in this framework's own packages. */
export const DEFAULT_STOP_WORDS = [
  'index', 'main', 'util', 'utils', 'config', 'types', 'type', 'test', 'tests', 'spec', 'specs',
  'readme', 'package', 'common', 'core', 'base', 'setup', 'helper', 'helpers', 'constants',
];

function add(map, name, how) {
  if (!map.has(name)) map.set(name, how);
}

function countGroups(re) {
  return new RegExp(`${re.source}|`).exec('').length - 1;
}

/**
 * Which prose the audit reads: what the branch TOUCHED, plus what MENTIONS the
 * areas it touched.
 *
 * The second half is the one that earns the audit its keep — an older record
 * the branch silently invalidated is exactly the case diff-scoped review cannot
 * see. It is also the expensive half, so the corpus is capped and the cap is
 * reported rather than applied in silence.
 *
 * `read` is `(path) => string | null`, so this function touches no filesystem
 * and is probed with a map.
 */
export function proseCorpus({
  changed, prose, isProse, read, areaFrom = [], maxCorpus = 24, stopWords = DEFAULT_STOP_WORDS,
}) {
  const touched = changed.filter((p) => isProse(p));
  const areas = areasOf(changed, { areaFrom, stopWords, isProse });
  const mentioning = [];
  if (areas.length > 0) {
    const words = areas.map((a) => a.name);
    for (const path of prose) {
      if (touched.includes(path)) continue;
      const text = read(path);
      if (text === null) continue;
      const hits = words.filter((w) => text.includes(w));
      if (hits.length > 0) mentioning.push({ path, because: hits[0], hits: hits.length });
    }
  }
  // RANKED, because the cap below is a knife.
  //
  // MEASURED here: with 39 untouched records mentioning an area and a cap of
  // 24, the unsorted list handed the audit an ALPHABETICAL slice — cards A1 to
  // C2 — and dropped every document about the areas the branch actually
  // changed. A record that mentions three of them is likelier to be about this
  // change than one that mentions one, and the path breaks ties so that the
  // same tree always produces the same corpus.
  mentioning.sort((a, b) => b.hits - a.hits || a.path.localeCompare(b.path));
  const all = [...touched, ...mentioning.map((m) => m.path)];
  return {
    touched,
    mentioning,
    areas,
    corpus: all.slice(0, maxCorpus),
    dropped: all.slice(maxCorpus),
  };
}

// ── The prompt, which is half of the parser's contract ─────────────────────

/**
 * The prompt. It lives beside the parser deliberately: the output shape is a
 * contract between the two, and the one source copy that kept them apart had a
 * prompt asking for a shape nothing checked.
 *
 * The shape is the source's own, and so is "Do not report style, wishes, or
 * claims about the future" — the three false-positive classes that copy had
 * already learned. What is added is the quote requirement, stated as the thing
 * the finding will be CHECKED on, because a model that knows its citation is
 * verified writes a different citation.
 */
export function auditPrompt({ head, base, mergeBase, stat, corpus, extra = null }) {
  return `You are auditing branch prose against branch code in this repository (read-only).

Branch HEAD: ${head}; merge base with ${base}: ${mergeBase}.
Diff summary:
${stat}

Audit EVERY factual claim in these files against the code AT HEAD (use Read/Grep/git). A claim is any sentence stating what the code does, enforces, requires, or guarantees — security properties, invariants, defaults, endpoint behaviour, test coverage:
${corpus.map((f) => `- ${f}`).join('\n')}

For files the branch touched, its own final diff must not contradict them. For older files listed, check whether this branch's changes silently invalidated them.

Be adversarial: try to find the claim that is no longer true. Verify each suspected contradiction against the actual code before reporting it. Do not report style, wishes ("should"), or claims about the future.

QUOTE EXACTLY. Every finding must carry a verbatim quote from the prose file — copied character for character, long enough to be unique in the file, on ONE line of it. Your quote is looked up in the file and your line number is replaced by the line the quote is really on; a quote that is not in the file is reported as unverified and your finding is not counted. Do not quote the code, do not paraphrase, do not add emphasis.
${extra === null ? '' : `\n${extra}\n`}
Output EXACTLY this structure and nothing after it:
### Prose audit — ${head}
Verdict: CLEAN | N contradiction(s)
(for each contradiction)
- **<prose file>:<line>** claims "<verbatim quote>" — but **<code file>:<line>** <what the code actually does>.`;
}

// ── Reading what the model said ────────────────────────────────────────────

const HEADING = /^#{1,6}\s*Prose audit\b/i;
const VERDICT = /^\s*\**Verdict:?\**\s*(.+?)\s*$/i;
const REF = /\*\*`?([^*`\s]+?\.[A-Za-z0-9]+)(?::(\d+))?`?\*\*/g;

/**
 * One model run, parsed.
 *
 * Tolerant about everything that is the model's own voice, strict about the
 * three things a machine needs: the verdict, the references and the quote. A
 * line it cannot read is counted as `unreadable` and reported, never swallowed
 * — the same rule `parseNdjson` follows, and for the same reason: a parser that
 * silently drops what it does not understand turns a bad run into a clean one.
 */
export function parseAudit(text) {
  const lines = String(text ?? '').split('\n');
  let start = lines.findIndex((l) => HEADING.test(l));
  // No heading is not a refusal on its own: a model that answered with the
  // verdict line alone has still answered. Only a run with neither is unread.
  if (start < 0) start = lines.findIndex((l) => VERDICT.test(l));
  if (start < 0) {
    return {
      verdict: null, stated: null, findings: [], unreadable: 0, before: 0, after: [],
      why: 'nothing in this output looks like an audit block — no `### Prose audit` heading and '
        + 'no `Verdict:` line. The run printed something else (a refusal, an error, or prose '
        + 'about the prompt), and a run nobody can read is not a clean run.',
    };
  }

  let verdict = null;
  let stated = null;
  const findings = [];
  const after = [];
  let unreadable = 0;
  let current = null;
  const flush = () => {
    if (current === null) return;
    const parsed = finding(current);
    if (parsed === null) unreadable += 1;
    else findings.push(parsed);
    current = null;
  };

  for (let i = start; i < lines.length; i += 1) {
    const line = lines[i];
    if (HEADING.test(line)) continue;
    const v = VERDICT.exec(line);
    if (v !== null && verdict === null) {
      verdict = v[1].trim();
      stated = statedCount(verdict);
      continue;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      flush();
      current = line.replace(/^\s*[-*]\s+/, '');
      continue;
    }
    if (current !== null && line.trim() !== '' && !/^#{1,6}\s/.test(line)) {
      // A wrapped bullet. Measured on real output: a finding routinely spans
      // two or three lines, and a parser that reads one line per finding loses
      // the code reference — which is the half a reader needs.
      //
      // This also swallows a sentence a model writes straight after its last
      // bullet with no blank line between. That is markdown's own rule (a lazy
      // continuation belongs to the list item), it is what any renderer shows,
      // and the cost is cosmetic: the finding's reported text grows. A blank
      // line makes it `after`, which is what a model that formats its output
      // actually writes.
      current += ` ${line.trim()}`;
      continue;
    }
    flush();
    if (line.trim() !== '') after.push(line.trim());
  }
  flush();

  return {
    verdict, stated, findings, unreadable, before: start,
    // Prose after the block is the model ignoring "and nothing after it". It is
    // reported as a note and not as a failure: a chatty run that found the
    // right contradiction is still right.
    after,
    why: null,
  };
}

/** `CLEAN` → 0; `3 contradiction(s)` → 3; anything else → null, which is not
 *  zero (SG-B2's rule: an unknown says it is unknown). */
export function statedCount(verdict) {
  const v = String(verdict ?? '').trim();
  if (/^clean\b/i.test(v)) return 0;
  const m = /(\d+)\s*(?:contradiction|finding|issue|problem)/i.exec(v);
  if (m !== null) return Number(m[1]);
  if (/^(?:none|no contradictions?)\b/i.test(v)) return 0;
  return null;
}

/** One bullet into a finding, or `null` when it carries neither a reference nor
 *  a quote — a bullet like "all other claims check out" is prose, not a
 *  finding, and counting it would make every clean run look dirty. */
function finding(raw) {
  const text = raw.trim();
  const refs = [...text.matchAll(REF)].map((m) => ({
    path: m[1], line: m[2] === undefined ? null : Number(m[2]),
  }));
  const quote = firstQuote(text);
  if (refs.length === 0 || quote === null) return null;
  return {
    prose: refs[0].path,
    statedLine: refs[0].line,
    quote,
    code: refs[1]?.path ?? null,
    codeLine: refs[1]?.line ?? null,
    says: text,
  };
}

/**
 * The quoted span, by preference: straight double quotes, then typographic
 * ones, then backticks.
 *
 * Single quotes are NOT read as a quotation. Measured against real output:
 * `the gate's own` and `don't` are apostrophes, and taking the span between two
 * of them produces a "quote" that is nowhere in any file — which then reads as
 * an unverified finding and hides a real one.
 */
export function firstQuote(text) {
  for (const re of [/"([^"]{4,})"/, /“([^”]{4,})”/, /`([^`]{4,})`/]) {
    const m = re.exec(String(text ?? ''));
    if (m !== null) return m[1].trim();
  }
  return null;
}

// ── Checking what it said ──────────────────────────────────────────────────

/**
 * A quote, normalised for comparison. Whitespace collapses, markdown emphasis
 * goes, and typographic punctuation folds onto the ASCII it stands for.
 *
 * Every one of those is a real difference between a quote and its source: a
 * model re-types a quotation through its own tokenizer, so `**must**` arrives
 * as `must`, a line break arrives as a space, and an apostrophe comes back
 * curly. None of them changes which sentence is meant, and all of them break a
 * literal `includes`.
 */
export function normaliseQuote(s) {
  return String(s ?? '')
    .replace(/[‘’ʼ]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Where the quote really is.
 *
 *   {where: 'exact', line}   on the line the finding named
 *   {where: 'moved', line}   in the file, on another line — the finding's
 *                            location is corrected to it
 *   {where: 'absent'}        nowhere in the file: the citation is unverified,
 *                            and the finding is reported as such rather than
 *                            dropped. A model that paraphrased a real
 *                            contradiction still found one.
 *   {where: 'gone'}          the file itself is not there any more
 *
 * A quote may span a wrapped sentence, so the whole file is normalised as one
 * string for the "is it in here at all" question, and the line is found by
 * walking a window of consecutive lines. That window is why a paragraph-wrapped
 * claim resolves at all: in a repository whose prose is hard-wrapped at 80
 * columns, a one-line search finds almost nothing.
 */
export function verifyQuote({ quote, statedLine = null }, text, { window = 4 } = {}) {
  if (text === null || text === undefined) return { where: 'gone', line: null, block: null };
  const want = normaliseQuote(quote);
  if (want === '') return { where: 'absent', line: null, block: null };
  // THE BLOCK, and it is what makes the union possible.
  //
  // Two runs quote different substrings of one hard-wrapped sentence, so their
  // first lines differ and keying on the line splits one finding in two —
  // MEASURED here the moment the line numbers became precise, on a README
  // sentence wrapped across lines 98 and 99. `blocks()` is SG-D6's splitter: a
  // wrapped paragraph is one block, a list item and a table row are their own.
  // Quoted from the same block, the two runs are one finding.
  const block = blocks(text).find((b) => normaliseQuote(b.text).includes(want)) ?? null;
  const lines = String(text).split('\n');
  const at = (i) => {
    for (let n = 1; n <= window && i + n <= lines.length; n += 1) {
      if (normaliseQuote(lines.slice(i, i + n).join(' ')).includes(want)) return true;
    }
    return false;
  };
  let first = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (at(i)) { first = i; break; }
  }
  if (first < 0) {
    // A quote the window could not find but a block holds: a paragraph longer
    // than the window. The block's own first line is then the answer.
    if (block !== null) {
      return {
        where: block.line === statedLine ? 'exact' : 'moved', line: block.line, block: block.line,
      };
    }
    return { where: 'absent', line: null, block: null };
  }
  // THE LAST CONSECUTIVE WINDOW, not the first.
  //
  // MEASURED on this repository's own README: a quote spanning lines 98-99
  // matches the four-line window that starts at 96, so the first matching
  // start is three lines EARLY — and this function exists to correct line
  // numbers. Every window that covers one occurrence starts in a contiguous
  // range ending at the quote's real first line, so walking forward while the
  // next start still matches lands on it.
  let line = first;
  while (line + 1 < lines.length && at(line + 1)) line += 1;
  const found = line + 1;
  return {
    where: found === statedLine ? 'exact' : 'moved', line: found,
    block: block === null ? null : block.line,
  };
}

/**
 * A finding's identity, and the reason the union is possible.
 *
 * Keyed on the file and the VERIFIED line, so two runs that quote different
 * substrings of one sentence are one finding. When the quote did not verify
 * there is no line to key on, so the normalised quote itself is the key — two
 * unverified findings merge only if they quote the same words, which is the
 * strictest honest answer.
 */
export function findingId(f) {
  if (f.block !== null && f.block !== undefined) return `${f.prose}@${f.block}`;
  if (f.line !== null && f.line !== undefined) return `${f.prose}:${f.line}`;
  return `${f.prose}#${normaliseQuote(f.quote)}`;
}

/**
 * The union of several runs, with the agreement each finding has.
 *
 * `runs` is `[{findings: [...]}]`, each finding already verified. Order is the
 * order of first appearance, so the same inputs always produce the same
 * artifact — the determinism that IS achievable here.
 */
export function unionRuns(runs) {
  const byId = new Map();
  for (let r = 0; r < runs.length; r += 1) {
    for (const f of runs[r].findings ?? []) {
      const id = findingId(f);
      const report = { run: r + 1, quote: f.quote, says: f.says, line: f.line };
      const seen = byId.get(id);
      if (seen === undefined) {
        byId.set(id, { ...f, id, runs: [r + 1], reports: [report] });
        continue;
      }
      if (!seen.runs.includes(r + 1)) seen.runs.push(r + 1);
      // Merging on the block means two runs that quoted DIFFERENT sentences of
      // one paragraph become one finding, so every distinct quote is kept and
      // rendered. Nothing is hidden by the merge — which is what makes it safe
      // to merge on something coarser than a line.
      if (!seen.reports.some((x) => normaliseQuote(x.quote) === normaliseQuote(report.quote))) {
        seen.reports.push(report);
      }
    }
  }
  const findings = [...byId.values()].map((f, i) => ({ ...f, ref: `F${i + 1}` }));
  const counts = runs.map((r) => (r.findings ?? []).length);
  const inAll = findings.filter((f) => f.runs.length === runs.length).length;
  return {
    findings,
    agreement: {
      runs: counts,
      union: findings.length,
      inAll,
      // The number W7 is about. A run of one cannot have it, and says so.
      spread: runs.length < 2 ? null : findings.length - inAll,
    },
  };
}

// ── The artifact ───────────────────────────────────────────────────────────

/**
 * The artifact body, as the author gets it and the gate reads it.
 *
 * A list and not a table, measured against the alternative: a findings table
 * holds a verbatim quote from somebody's prose, and the first quote containing
 * a `|` breaks the row. The block form also leaves the decision on its own
 * line, which is what the author edits.
 */
export function renderAudit({
  head, base, auditor, agent, runs, agreement, findings, corpus, markerLine, dropped = [],
  notes = [],
}) {
  const out = [markerLine, '', `## Prose audit — \`${shortSha(head)}\``, ''];
  out.push(
    `**Auditor:** @${auditor} · **Agent:** ${agent} · **Runs:** ${runs} · `
    + `**Base:** \`${base}\``,
  );
  out.push(
    `**Prose audited:** ${corpus.length} file(s)`
    + (dropped.length > 0 ? ` (+${dropped.length} over the corpus cap, not read)` : ''),
  );
  out.push(
    `**Agreement:** ${agreement.runs.join(' + ')} finding(s) across ${runs} run(s) → `
    + `${agreement.union} after the union, ${agreement.inAll} seen by every run`
    + (agreement.spread === null
      ? '. One run cannot measure its own spread.'
      : `. ${agreement.spread} of them came from a single run.`),
  );
  out.push('');
  if (findings.length === 0) {
    out.push('No contradiction between this branch\'s prose and its code was reported by any run.');
    out.push('');
  } else {
    out.push(
      `Each finding below needs a decision — \`accepted\` or \`rejected: <reason>\` — before the`
      + ' `audit-present` gate will pass. That is the whole point of the gate: the audit is'
      + ' advisory, and an advisory nobody answered is what W7 was about.',
    );
    out.push('');
    for (const f of findings) {
      out.push(
        `#### ${f.ref} — \`${f.prose}${f.line === null ? '' : `:${f.line}`}\``
        + `  ·  ${f.runs.length} of ${runs} run(s)`
        + `  ·  ${quoteNote(f)}`,
      );
      out.push(`> ${f.quote.replace(/\n/g, ' ')}`);
      out.push('');
      if (f.code !== null) {
        out.push(`**Code:** \`${f.code}${f.codeLine === null ? '' : `:${f.codeLine}`}\``);
      }
      out.push(`**Reported:** ${f.says.replace(/\n/g, ' ')}`);
      for (const r of (f.reports ?? []).slice(1)) {
        out.push(`**Also reported (run ${r.run}), quoting \`${r.quote.replace(/`/g, '')}\`:** `
          + `${r.says.replace(/\n/g, ' ')}`);
      }
      out.push(`**Decision:** undecided`);
      out.push('');
    }
  }
  for (const n of notes) out.push(`<sub>note: ${n}</sub>`);
  out.push(
    '<sub>Written by `specgate audit`. The findings are a model\'s, sampled and unioned; nothing'
    + ' here judges them. What is checked by the gate: this artifact exists, it covers the prose'
    + ' this branch changed, its coverage claim holds at the commit it names, and every finding'
    + ' still standing carries a decision. Each quote above was looked up in the file — a line'
    + ' number here is where the quote REALLY is, not where the model said it was.</sub>',
  );
  return out.join('\n');
}

/**
 * The quote's state, as the ARTIFACT carries it — and the two words are read
 * back by the gate, so they are a contract and not a flourish.
 *
 * The gate needs to tell "this quote verified when the audit ran and the prose
 * has changed since" (the finding is moot) from "nobody could ever find this
 * quote" (it still needs answering). Without the first word in the artifact
 * those two look identical at the head, and every finding with a paraphrased
 * citation would excuse itself.
 */
function quoteNote(f) {
  if (f.where === 'exact') return 'quote verified';
  if (f.where === 'moved') return `quote verified (the run said line ${f.statedLine ?? '?'})`;
  if (f.where === 'gone') return 'quote unverified — that file is not in this commit';
  return 'quote unverified — not found in that file';
}

export function shortSha(sha) {
  return String(sha ?? '').slice(0, 7);
}

/**
 * The decisions out of an artifact body.
 *
 * Deliberately forgiving about the author's formatting — `**Decision:**
 * accepted`, `Decision: rejected — reason`, a bold word, a trailing full stop
 * — and unforgiving about one thing: a word that is not in `DISPOSITIONS` is
 * `undecided`, including the placeholder the command writes. An author who
 * types "maybe" has not decided.
 */
export function auditDecisions(body) {
  const out = [];
  let ref = null;
  for (const raw of String(body ?? '').split('\n')) {
    const h = /^#{1,6}\s*(F\d+)\b/.exec(raw.trim());
    if (h !== null) {
      ref = h[1];
      out.push({ ref, disposition: null, reason: null });
      continue;
    }
    const d = /^\**Decision:?\**\s*:?\s*(.*)$/i.exec(raw.trim());
    if (d === null || ref === null) continue;
    const rest = d[1].replace(/^\**/, '').trim();
    const word = (/^([A-Za-z-]+)/.exec(rest)?.[1] ?? '').toLowerCase();
    const found = out.find((o) => o.ref === ref);
    if (found === undefined || found.disposition !== null) continue;
    found.disposition = DISPOSITIONS.includes(word) ? word : null;
    found.word = word === '' ? null : word;
    found.reason = rest.slice(word.length).replace(/^[\s:—-]+/, '').trim() || null;
  }
  return out;
}
