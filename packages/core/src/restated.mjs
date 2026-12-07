/**
 * restated.mjs — prose that restates a fact some other file already carries.
 *
 * Two of W8's cases are the same defect wearing different clothes:
 *
 *   - **a count or a list in prose.** Measured IN THIS REPOSITORY on
 *     2026-11-26: `backlog/README.md` opened with *"Fourteen are done … SG-A1,
 *     SG-A2, …"* while nineteen cards carried `status: done`, and the board
 *     gate printed `done 19` in the same breath. The gate parses every card and
 *     does not read the index that summarises them, so the contradiction
 *     survived five cards' worth of commits — one of them mine, in the commit
 *     immediately before the line that recorded it.
 *   - **a `file:line` citation.** One recorded case was CORRECT on both sides
 *     of a merge: the cited line moved in somebody else's file. Nothing in the
 *     text of either side is wrong, which is why no gate saw it.
 *
 * Both are a fact stored twice, where one copy is derived and nobody derives
 * it. The remedy differs — a count is checkable against the records, a line
 * number is not checkable at all and the form has to go — and that difference
 * is why the two live in one module and produce different findings.
 *
 * ── Why the association rules are this fussy ──────────────────────────────
 *
 * Every rule below is here because the looser version produced a FALSE
 * POSITIVE on this repository's own index, which is the only real corpus this
 * check has:
 *
 *   - blocks, not files: a wrapped paragraph is one claim, and a table ROW is
 *     one claim. What the row rule buys is measured and smaller than it looks:
 *     a mutation proved that the `|` bans below already keep one row's status
 *     word away from another row's ids, so what is left is **the line number a
 *     finding names** — the row, not the table's first line, which in a
 *     forty-row table is the difference between a usable finding and one
 *     nobody acts on.
 *   - a CONTIGUOUS run of ids, not every id after the status word: the real
 *     sentence ends *"…and one is superseded (SG-C4 — …). See each card's
 *     Result section, and inventory.md §8 for the decision SG-A1 recorded."*
 *     Taking every following id gives the one-card claim two members.
 *   - adjacency between the number and the status word, with no `|` and no
 *     digits in between: `| 5 | SG-B5 | … | ✓ done |` otherwise reads as a
 *     claim that five cards are done.
 *
 * What this means for the general case is worth saying plainly: a prose claim
 * is recognised only when it is written the way people actually write one, and
 * a claim phrased unusually is MISSED rather than guessed at. A missed claim
 * leaves the defect it was hiding, which is bad; a guessed one gets the whole
 * check turned off, which is worse.
 *
 * ── A BARE count is not checkable, and that is a measurement ──────────────
 *
 * The first version of this also read counts with no list — *"leaving eleven in
 * the backlog"* — and the measurement killed it. Across this repository's five
 * largest prose files it found **18 bare counts and 17 were nonsense**: a date
 * (`2026-11-26, for the reason on its own card` → "26 cards"), a documented
 * exit code (`An unported gate exits 2 and names its backlog item` → "2 in the
 * backlog"), a gate's own description (`two cards in progress`), `(2026-11-29)`
 * next to the word "done". The one that was right is indistinguishable from
 * those by any rule I could write.
 *
 * So **the enumeration is what makes a claim a claim.** A count is read only
 * where it sits beside a list of ids, which is also where it is unambiguous,
 * and a count without one is left alone. The bullet this serves — "a count or
 * list stated in prose is checked against the records it counts" — is met by
 * the listed form, which is the form the measured defect took.
 */

const FENCE = /^\s*(```|~~~)/;
const TABLE_ROW = /^\s*\|/;
const HEADING = /^\s*#{1,6}\s/;
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s/;

/**
 * Markdown split into blocks that associate their contents.
 *
 * A wrapped paragraph is one block, because the id run in the real index spans
 * four source lines. A table row and a heading are each their own block. A
 * list item starts a block and takes its continuation lines with it.
 *
 * Fenced code is dropped entirely: every document here carries examples of its
 * own format, and an example is not a claim.
 */
export function blocks(text) {
  const out = [];
  let current = null;
  let fenced = false;
  const close = () => { current = null; };
  String(text ?? '').split('\n').forEach((raw, i) => {
    if (FENCE.test(raw)) { fenced = !fenced; close(); return; }
    if (fenced) return;
    if (raw.trim() === '') { close(); return; }
    if (TABLE_ROW.test(raw) || HEADING.test(raw)) {
      out.push({ line: i + 1, text: raw });
      close();
      return;
    }
    if (LIST_ITEM.test(raw) || current === null) {
      current = { line: i + 1, text: raw };
      out.push(current);
      return;
    }
    current.text += ` ${raw}`;
  });
  return out;
}

const UNITS = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen',
  'nineteen',
];
const TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

/**
 * `'twenty-four'` → 24, `'eleven'` → 11, `'36'` → 36, `'52.5'` → null.
 *
 * Fractions are not counts. Stopping at 99 is a measurement rather than
 * laziness: the four corpora state counts in words up to the dozens and in
 * digits above that, and `one hundred and six` needs a parser nobody will read.
 */
export function wordNumber(s) {
  const text = String(s ?? '').trim().toLowerCase();
  if (/^\d+$/.test(text)) return Number.parseInt(text, 10);
  if (/^\d/.test(text)) return null;
  const unit = UNITS.indexOf(text);
  if (unit !== -1) return unit;
  const m = /^([a-z]+)[- ]([a-z]+)$/.exec(text);
  if (m !== null) {
    const tens = TENS.indexOf(m[1]);
    const ones = UNITS.indexOf(m[2]);
    if (tens !== -1 && ones > 0 && ones < 10) return (tens + 2) * 10 + ones;
    return null;
  }
  const tens = TENS.indexOf(text);
  return tens === -1 ? null : (tens + 2) * 10;
}

const NUMBER_RE = new RegExp(
  `\\b(?:${TENS.join('|')})(?:[- ](?:${UNITS.slice(1, 10).join('|')}))?\\b`
  + `|\\b(?:${UNITS.join('|')})\\b`
  + '|\\b\\d+(?:[.,]\\d+)?\\b',
  'gi',
);

/**
 * Emphasis and QUOTATIONS blanked — not removed, so every offset in the block
 * still means what it did. `_` is left alone: it is rarer as emphasis than it
 * is inside an identifier, and `add_chats` must survive.
 *
 * A quotation is somebody else's sentence, and a document that records a defect
 * quotes it. This card's own Evidence section says *"`backlog/README.md` opened
 * with \"Fourteen are done … SG-A1, SG-A2, …\" while nineteen cards carried
 * `status: done`"* — a correct account of a fixed defect, which the first
 * version of this check reported as a live one. Prose about a count belongs
 * outside the quotation marks.
 */
const blank = (text) => text
  .replace(/\*+|`/g, (m) => ' '.repeat(m.length))
  .replace(/"[^"]*"|\u201c[^\u201d]*\u201d|\u00ab[^\u00bb]*\u00bb/g, (m) => ' '.repeat(m.length));

/** What may stand between a number and the status word it counts. No `|`
 *  (a table cell boundary), no digits (`done (52.5 days)` is not a count of
 *  52.5), no dash (`done — one bullet unmet` is not a count of one). */
const JOINER = /^[A-Za-z \t,():'’]{0,40}$/;

/**
 * The claims one block makes about a set of records.
 *
 * A claim is a status word, the list of ids it enumerates, and the count
 * stated beside it if there is one. A status word that enumerates nothing
 * makes no claim here — see the module header for the 17-of-18 measurement
 * that settled it.
 *
 * @param {{line: number, text: string}} block
 * @param {{statuses: string[], idPattern: string}} vocab
 * @returns {{line, status, count, ids}[]}
 */
export function statedClaims(block, { statuses = [], idPattern = null } = {}) {
  const text = blank(block.text);
  if (idPattern === null) return [];
  const ids = [];
  for (const m of text.matchAll(new RegExp(idPattern, 'g'))) {
    ids.push({ id: m[0], start: m.index, end: m.index + m[0].length });
  }
  if (ids.length === 0) return [];

  const tokens = [];
  for (const m of text.matchAll(NUMBER_RE)) {
    const value = wordNumber(m[0]);
    if (value !== null) tokens.push({ kind: 'number', value, start: m.index, end: m.index + m[0].length });
  }
  const words = statuses.filter((w) => String(w).trim() !== '');
  if (words.length === 0) return [];
  const re = new RegExp(`\\b(?:${words.map(escape).join('|')})\\b`, 'gi');
  for (const m of text.matchAll(re)) {
    tokens.push({
      kind: 'status',
      value: words.find((s) => s.toLowerCase() === m[0].toLowerCase()),
      start: m.index,
      end: m.index + m[0].length,
    });
  }
  tokens.sort((a, b) => a.start - b.start);

  const out = [];
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i].kind !== 'status') continue;
    const listed = idRun(ids, tokens[i], tokens, i, text);
    if (listed.length === 0) continue;
    const count = nearestNumber(tokens, i, text);
    // THE COUNT IS WHAT MAKES IT A CLAIM, and this is the measurement that
    // settled it. A status word sitting next to a list of ids is usually a
    // POINTER: `**Fix.** … 2 days. Backlog SG-A8, SG-B5.` means "see those two
    // backlog items", and this repository's weak-spot document says it twenty
    // times. Read as a claim, every one is a finding — SG-A8 and SG-B5 are
    // done — and every one is wrong.
    //
    // Nothing in the text tells the two apart: `Backlog SG-D1` and `SG-D1 is
    // in the backlog` are the same words in a different order. What a real
    // claim has is a stated count, which is also what makes it checkable
    // against the records at all. So prose that says a status without counting
    // is left alone, and the cost is named on SG-D6's card: "X is still open",
    // uncounted, stays a job for the prose audit.
    if (count === null) continue;
    out.push({ line: block.line, status: tokens[i].value, count, ids: listed });
  }
  return out;
}

const escape = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A number carrying a unit is a measurement, not a count of records. `the
 * backlog (33 days)` says nothing about how many cards are in the backlog, and
 * before this line it said there were 33 of them.
 */
const UNIT = /^\s*(?:day|hour|week|month|year|minute|second|line|file|%)s?\b/i;

/** The number this status word counts, or null. Nearest on either side, with
 *  nothing but words in between — "twenty-four are done", "done: 24". */
function nearestNumber(tokens, at, text) {
  const here = tokens[at];
  for (let i = at - 1; i >= 0; i -= 1) {
    if (tokens[i].kind !== 'number') break;
    if (UNIT.test(text.slice(tokens[i].end))) break;
    if (JOINER.test(text.slice(tokens[i].end, here.start))) return tokens[i].value;
    break;
  }
  for (let i = at + 1; i < tokens.length; i += 1) {
    if (tokens[i].kind !== 'number') break;
    if (UNIT.test(text.slice(tokens[i].end))) break;
    if (JOINER.test(text.slice(here.end, tokens[i].start))) return tokens[i].value;
    break;
  }
  return null;
}

/**
 * The contiguous run of ids this status word enumerates.
 *
 * It starts at the first id after the status word — within reach, and before
 * the next status word — and continues only while consecutive ids are
 * separated by nothing but a separator. The moment prose resumes, the list is
 * over.
 */
function idRun(ids, status, tokens, at, text) {
  const next = tokens.slice(at + 1).find((t) => t.kind === 'status');
  const limit = next === undefined ? text.length : next.start;
  const first = ids.find((id) => id.start >= status.end && id.end <= limit);
  if (first === undefined) return [];
  // A parenthetical between the status word and the list is part of how the
  // real sentence is written — *"Twenty-four are done (52.5 days): SG-A1, …"* —
  // and rejecting it was the first version of this rule, which missed the one
  // defect this check exists for.
  const lead = text.slice(status.end, first.start).replace(/\([^)]*\)/g, '');
  if (!/^[^A-Za-z0-9]{0,40}$/.test(lead)) return [];
  const run = [first];
  for (const id of ids) {
    if (id.start <= run[run.length - 1].start || id.end > limit) continue;
    if (!/^[\s,;·&]*(?:and|plus)?[\s,;·&]*$/i.test(text.slice(run[run.length - 1].end, id.start))) break;
    run.push(id);
  }
  return run.map((id) => id.id);
}

/**
 * A block's claims against the records themselves.
 *
 * Returns the KIND of each disagreement and not a gate's code: the vocabulary
 * of codes belongs to whatever gate reports these, and core may not know it.
 *
 * @param {{line, status, count, ids}[]} claims
 * @param {Map<string, {status: string, path: string}>} records
 * @returns {{kind, line, message}[]}
 */
export function checkIndex(claims, records) {
  const out = [];
  const withStatus = (status) => [...records.entries()]
    .filter(([, r]) => String(r.status).toLowerCase() === String(status).toLowerCase())
    .map(([id]) => id);
  for (const claim of claims) {
    const actual = withStatus(claim.status);
    for (const id of claim.ids.filter((x) => !records.has(x))) {
      out.push({
        kind: 'unknown', line: claim.line,
        message: `lists ${id} as ${claim.status}, and there is no such record`,
      });
    }
    for (const id of claim.ids.filter((x) => records.has(x)
      && String(records.get(x).status).toLowerCase() !== String(claim.status).toLowerCase())) {
      out.push({
        kind: 'wrong-status', line: claim.line,
        message: `lists ${id} as ${claim.status}, and ${records.get(id).path} says `
          + `\`${records.get(id).status}\``,
      });
    }
    // The count stated beside the list is what makes the list EXHAUSTIVE, and
    // it is also the thing that can be wrong on its own. When it disagrees
    // with its own list, nothing further is reported: the claim is incoherent,
    // and a second finding derived from it would be noise about the same line.
    if (claim.count !== claim.ids.length) {
      out.push({
        kind: 'count-mismatch', line: claim.line,
        message: `says ${claim.count} ${claim.status} and then lists ${claim.ids.length} `
          + `(${claim.ids.slice(0, 4).join(', ')}${claim.ids.length > 4 ? ', …' : ''})`,
      });
      continue;
    }
    const missing = actual.filter((id) => !claim.ids.includes(id));
    if (missing.length > 0) {
      out.push({
        kind: 'missing', line: claim.line,
        message: `claims to list the ${claim.status} records and leaves out `
          + `${missing.length}: ${missing.join(', ')}`,
      });
    }
  }
  return out;
}

/**
 * `file:line` citations in prose.
 *
 * Link targets and bare URLs are blanked first — `example.com:8080` matches the
 * same shape and is not a citation — and fenced code is skipped. INLINE code is
 * NOT skipped, deliberately: a citation in backticks is how every one of these
 * documents writes one, so skipping it would skip the whole check.
 */
const CITATION = /(?<![\w./-])((?:[\w.-]+\/)+[\w.-]+\.[A-Za-z]\w{0,5}):(\d+)(?:[-–](\d+))?(?![\w.-])/g;

export function citationsIn(text) {
  const out = [];
  let fenced = false;
  String(text ?? '').split('\n').forEach((raw, i) => {
    if (FENCE.test(raw)) { fenced = !fenced; return; }
    if (fenced) return;
    const line = raw
      .replace(/\]\([^)]*\)/g, (m) => ' '.repeat(m.length))
      .replace(/<[^>\s]*>/g, (m) => ' '.repeat(m.length))
      .replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, (m) => ' '.repeat(m.length));
    for (const m of line.matchAll(CITATION)) {
      out.push({
        raw: m[0], path: m[1], at: Number.parseInt(m[2], 10),
        to: m[3] === undefined ? null : Number.parseInt(m[3], 10),
        line: i + 1,
      });
    }
  });
  return out;
}
