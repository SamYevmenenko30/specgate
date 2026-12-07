/**
 * citations.mjs — what a statement id names, and who is allowed to say it.
 *
 * [W3](../../../docs/weak-spots.md): under `idScope: 'per-spec'` a bare `S4` in
 * a test names one statement per spec file and nothing globally. Measured on
 * the largest corpus (2026-11-30, 161 specs, 3 527 statements):
 *
 *   220 distinct ids, 140 of them defined by MORE THAN ONE spec
 *   S1 defined by 148 specs, S2 by 148, S3 by 146
 *   3 447 of 3 527 statements (98%) carry an id another spec also uses
 *
 * So `S4` in a test title is a citation of 143 statements at once, and the three
 * questions this card is about — is every statement cited, does every citation
 * resolve, is any citation of a statement that was deleted — cannot be asked at
 * all until a citation names its ticket.
 *
 * ── The scope of a citation, and why it is derived and not demanded ───────
 *
 * The honest target is `ACME-123/S4` everywhere. The honest starting point is a
 * corpus with **three** of those in 10 983 citations. A gate that refused
 * everything else would be a gate nobody turns on, so a citation's scope is
 * read in four tiers, each one recorded on the citation so a verdict can say
 * which it used:
 *
 *   qualified  the citation names its ticket: `ACME-123/S4`, `S4/ACME-123`,
 *              `ACME-123 S4`. All three forms are READ, one is written.
 *   chain      the `describe` chain around it names exactly one ticket.
 *   file       the file names exactly one ticket, in its path or its text.
 *   unscoped   nothing names a ticket, so the citation resolves to NOTHING.
 *              Not an error and never a pass: counted, named, reported.
 *
 * `citations.scope: 'qualified'` turns the middle two off, which is the tier a
 * repository migrates INTO once `specgate citations --qualify` has rewritten
 * what it can prove.
 *
 * ── Two rules the measurements forced ────────────────────────────────────
 *
 * 1. **A citation is an S-id in a test's own title chain.** The first version
 *    read every line of every test file: 22 387 citations, and reading the
 *    4 266 that did not resolve showed them to be COMMENTS — a comment
 *    mentioning another ticket hijacked the scope for everything below it. In a
 *    title chain the same corpus gives 10 983 citations and 3% unresolved.
 * 2. **The ticket prefix comes from the config.** `[A-Z][A-Z0-9]{1,9}-\d+`
 *    matches `ADR-0004`, `TD-0021` and `ISBN-13`; 2 890 of those 4 266 were
 *    scoped to one of those. `ticketPrefixes` already exists and is the answer.
 */

/**
 * The ticket a spec belongs to, in three tiers: its front matter's `id`, the
 * id in its `# SPEC:` heading, the id its file name opens with.
 *
 * `fallback` says what a spec with none of those is worth. `'path'` makes it
 * its own namespace, which is what `citationScope: 'ticket'` wants — two specs
 * with no id must not become siblings. `null` says it owns nothing, which is
 * what a citation lane wants, because a bare id cannot be scoped to a ticket
 * that does not exist.
 *
 * MEASURED before this replaced spec-gate's file-name-only version: across
 * three corpora the two agree on every real spec (160 of 160 in the largest),
 * and differ only on files that are not specs (`README.md`) and on one spec
 * that carries no id anywhere.
 */
export function ticketOf(spec, { fallback = 'path' } = {}) {
  const fm = spec.frontMatter?.id ?? null;
  if (typeof fm === 'string' && /^[A-Z][A-Z0-9]{1,9}-\d+$/.test(fm.trim())) return fm.trim();
  if (typeof spec.h1Id === 'string' && spec.h1Id !== '') return spec.h1Id;
  const name = String(spec.path ?? '').split('/').pop();
  const m = /^([A-Z][A-Z0-9]{1,9}-\d+)/.exec(name);
  if (m) return m[1];
  return fallback === 'path' ? (spec.path ?? null) : null;
}

/** The qualified forms, all read. The first is written. */
export const FORMS = ['slash', 'reverse', 'spaced'];

export class CitationError extends Error {}

/** `ACME-123` for the prefixes a repository declares. */
export function ticketRe(prefixes, { flags = '' } = {}) {
  if (!Array.isArray(prefixes) || prefixes.length === 0) {
    throw new CitationError(
      'ticketPrefixes is empty, so nothing in this repository looks like a ticket and no citation '
      + 'could ever be scoped. Declare at least one prefix.',
    );
  }
  const alt = prefixes.map((p) => String(p).replace(/[^A-Za-z0-9]/g, '')).filter(Boolean).join('|');
  return new RegExp(`\\b((?:${alt})-\\d+)\\b`, flags);
}

/** The id form: `S4`, and `S4b` — see `SUFFIX` below. */
const S_ID = /\bS(\d+[a-z]?)\b/g;

/**
 * THE SUFFIX STAYS AND THE DOT GOES, and these are not the same decision.
 *
 * The owner decided on 2026-11-26 that `S42.1` is a PART of `S42` — a second
 * level — so the citation is `S42` and the dotted form is refused where
 * statements are defined. SG-A2's note then said the letter suffix must either
 * follow the dot into refusal or be removed.
 *
 * Measured on the largest corpus (2026-11-30) that is a false choice: **one**
 * dotted statement bullet exists (`ACME-610.md:869`) against **eight**
 * suffixed ones (`S3a`, `S6a`, `S27a`, `S2a`, `S32a`, `S16a`, `S55a`, `S24b`)
 * and seven acceptance-map citations of suffixed ids. And the two forms mean
 * different things: `S24b` is a SIBLING of `S24` — "a statement added by a
 * follow-up without renumbering", which is what that bullet says in words —
 * while `S42.1` reads as a child of `S42`. Keeping a flat sibling costs no
 * level and decides nothing about parents; refusing it would cost fifteen
 * edits in the one corpus that uses it and buy nothing the owner's decision
 * asked for.
 *
 * So: the suffix is part of an id, the dot is not. A cited `S178.2` reads as
 * `S178`, which IS the decision ("the citation is S42").
 */
const DOTTED_DEF = /^\s*[-*+]\s+\*{0,2}\s*(S\d+)\.(\d+)\b/;

/** `ACME-123/S4` — the form this framework writes. */
export function qualifiedId(ticket, id) {
  return `${ticket}/${id}`;
}

/**
 * Every qualified citation in a string, in any of the three forms.
 *
 * The reverse form is not hypothetical: the largest corpus writes
 * `S26/ACME-953` in a test title, and the spaced form is what its specs use to
 * cite each other (`ACME-821 S27`, 540 of them). Reading all three costs two
 * patterns; refusing two of them would make a migration rewrite text that
 * already says what it means.
 */
export function readQualified(text, { prefixes }) {
  const t = ticketRe(prefixes).source.replace(/^\\b\(|\)\\b$/g, '');
  const out = [];
  const seen = new Set();
  const push = (ticket, id, form, index) => {
    const key = `${ticket}/${id}@${index}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ ticket, id, form, index });
  };
  for (const m of String(text ?? '').matchAll(new RegExp(`\\b(${t})\\s*/\\s*(S\\d+[a-z]?)\\b`, 'g'))) {
    push(m[1], m[2], 'slash', m.index);
  }
  for (const m of String(text ?? '').matchAll(new RegExp(`\\b(S\\d+[a-z]?)\\s*/\\s*(${t})\\b`, 'g'))) {
    push(m[2], m[1], 'reverse', m.index);
  }
  // The spaced form, and `ACME-821's S27` with it — the possessive is in the
  // corpus and `FOREIGN_ID_RE` in spec-parse.mjs already knows it.
  for (const m of String(text ?? '').matchAll(new RegExp(`\\b(${t})(?:'s)?\\s+\\*{0,2}(S\\d+[a-z]?)\\b`, 'g'))) {
    push(m[1], m[2], 'spaced', m.index);
  }
  return out;
}

/** The bare ids left once the qualified ones are taken out. */
export function bareIds(text, { prefixes }) {
  let rest = String(text ?? '');
  for (const q of readQualified(rest, { prefixes })) {
    // Blanked rather than removed, so later indexes stay meaningful.
    const forms = [
      `${q.ticket}/${q.id}`, `${q.id}/${q.ticket}`, `${q.ticket} ${q.id}`, `${q.ticket}'s ${q.id}`,
    ];
    for (const f of forms) rest = rest.split(f).join(' '.repeat(f.length));
  }
  return [...new Set([...rest.matchAll(S_ID)].map((m) => `S${m[1]}`))];
}

/**
 * The statements of a corpus, by ticket.
 *
 * `specs` is `[{path, ticket, statements: [{id, line}]}]`. Two specs of one
 * ticket are one namespace, which is `citationScope: 'ticket'` already in the
 * config and is what eleven tickets in the largest corpus need.
 */
export function statementIndex(specs) {
  const byTicket = new Map();
  const where = new Map();
  const struck = new Map();
  for (const spec of specs) {
    if (spec.ticket === null || spec.ticket === undefined) continue;
    if (!byTicket.has(spec.ticket)) byTicket.set(spec.ticket, new Map());
    const into = byTicket.get(spec.ticket);
    for (const s of spec.statements) {
      if (!into.has(s.id)) into.set(s.id, { path: spec.path, line: s.line, text: s.text ?? null });
      if (!where.has(s.id)) where.set(s.id, []);
      where.get(s.id).push(spec.ticket);
    }
    // WITHDRAWN, which the corpus writes as `~~S128~~` and the parser already
    // knows about in an acceptance cell. Kept per ticket so a citation of a
    // retired statement is diagnosed as one instead of as a typo: the measured
    // case is four live tests citing `ACME-430/S128`, whose own spec says
    // "**~~S128~~ is withdrawn** … **S195** replaces S128".
    if (typeof spec.text === 'string') {
      if (!struck.has(spec.ticket)) struck.set(spec.ticket, new Set());
      for (const m of spec.text.matchAll(/~~\s*\**\s*(S\d+[a-z]?)\s*\**\s*~~/g)) {
        struck.get(spec.ticket).add(m[1]);
      }
    }
  }
  const ambiguous = new Map();
  for (const [id, tickets] of where) {
    const uniq = [...new Set(tickets)];
    if (uniq.length > 1) ambiguous.set(id, uniq);
  }
  return {
    byTicket,
    ambiguous,
    struck,
    tickets: byTicket.size,
    statements: [...byTicket.values()].reduce((n, m) => n + m.size, 0),
    has: (ticket, id) => byTicket.get(ticket)?.has(id) ?? false,
    knows: (ticket) => byTicket.has(ticket),
    withdrawn: (ticket, id) => struck.get(ticket)?.has(id) ?? false,
  };
}

/**
 * The citations one test case makes, with the scope each one was given.
 *
 * `caseCitations` and not `citationsIn`, which `restated.mjs` already exports
 * for something else entirely — a `file:line` reference in prose. Two exports
 * of one name in one package is how an importer silently gets the other one,
 * and `export *` turns it into a compile error the moment the second appears.
 *
 * `chain` is the case's suite titles and its own title — the only text read, for
 * the measured reason in this file's header. `fileTickets` is every ticket the
 * path and the file name, used only when the chain names none.
 */
export function caseCitations({
  chain, path, line = null, caseTitle = null, fileTickets = [], prefixes, scope = 'derived',
}) {
  const text = Array.isArray(chain) ? chain.join(' \u0000 ') : String(chain ?? '');
  const out = [];
  for (const q of readQualified(text, { prefixes })) {
    out.push({
      id: q.id, ticket: q.ticket, scope: 'qualified', form: q.form, path, line, case: caseTitle,
    });
  }
  const chainTicket = scope === 'qualified' ? null : onlyTicket(text, prefixes);
  const fileTicket = scope === 'qualified' || fileTickets.length !== 1 ? null : fileTickets[0];
  for (const id of bareIds(text, { prefixes })) {
    const ticket = chainTicket ?? fileTicket;
    out.push({
      id,
      ticket,
      scope: ticket === null ? 'unscoped' : (chainTicket !== null ? 'chain' : 'file'),
      form: null,
      path,
      line,
      case: caseTitle,
    });
  }
  return out;
}

/**
 * The one ticket a string names, or null when it names none or several.
 *
 * SEVERAL IS NULL, not the first: a describe title that mentions two tickets
 * ("ACME-440 adds three GETs to ACME-437's funnel") does not say which one its
 * bare ids belong to, and picking one is how a heuristic produces findings that
 * look like the corpus's fault.
 */
export function onlyTicket(text, prefixes) {
  const found = [...new Set([...String(text ?? '').matchAll(ticketRe(prefixes, { flags: 'g' }))]
    .map((m) => m[1]))];
  return found.length === 1 ? found[0] : null;
}

/**
 * Every citation against the index.
 *
 * Four answers, and only the first is a pass:
 *
 *   resolved       the ticket's spec defines that statement
 *   unknownId      the spec exists and does not define it → ownership, or an
 *                  ORPHAN when the base had it
 *   unknownTicket  no spec for that ticket at all — a different problem from a
 *                  wrong id, and a reader needs to be told which
 *   unscoped       nothing said which ticket, so nothing was checked
 */
export function resolveCitations(citations, index) {
  const resolved = [];
  const unknownId = [];
  const unknownTicket = [];
  const unscoped = [];
  for (const c of citations) {
    if (c.ticket === null || c.ticket === undefined) { unscoped.push(c); continue; }
    if (!index.knows(c.ticket)) { unknownTicket.push(c); continue; }
    if (index.has(c.ticket, c.id)) resolved.push(c);
    else unknownId.push(c);
  }
  return { resolved, unknownId, unknownTicket, unscoped };
}

/**
 * Which statements a resolving citation names, and which none does.
 *
 * `cited` counts CITATIONS, not coverage: a test can exercise a statement
 * perfectly without naming it, and this lane says so rather than implying it
 * measured anything about the test. That is why it reports by default.
 */
export function presence(index, resolved) {
  const hits = new Map();
  for (const c of resolved) {
    const key = `${c.ticket}\u0000${c.id}`;
    if (!hits.has(key)) hits.set(key, []);
    hits.get(key).push(c);
  }
  const cited = [];
  const uncited = [];
  for (const [ticket, ids] of index.byTicket) {
    for (const [id, at] of ids) {
      const by = hits.get(`${ticket}\u0000${id}`) ?? [];
      (by.length > 0 ? cited : uncited).push({ ticket, id, ...at, by: by.length });
    }
  }
  return { cited, uncited, total: cited.length + uncited.length };
}

/**
 * Of the citations that did not resolve, which name a statement the BASE had.
 *
 * That is the difference between a typo and a statement somebody deleted while
 * its test stayed — and between two different fixes: correct the id, or delete
 * the test. `baseIndex` is the same shape as `index`, built from the specs at
 * the merge base; `null` means the base could not be read, and then nothing is
 * an orphan rather than everything being one.
 */
/**
 * WHY a citation did not resolve, from the ticket's own numbering.
 *
 * Free, and it decides what the reader should do:
 *
 *   withdrawn  the ticket's spec struck the id out — a retired statement with
 *              a live test, which is the orphan case however old it is
 *   gap        the id is below the ticket's highest and absent, so the
 *              numbering has a hole there: it looks like a statement that was
 *              removed. Measured: ACME-495 defines 78 statements and has no
 *              S1, S5, S11 or S12, and four tests name `ACME-495 S5`
 *   above      the id is higher than anything that ticket defines, so it is
 *              probably another ticket's statement or a typo
 *   none       the ticket defines nothing at all
 */
export function idHint(index, ticket, id) {
  if (index.withdrawn(ticket, id)) return { kind: 'withdrawn', max: null };
  const ids = index.byTicket.get(ticket);
  if (ids === undefined || ids.size === 0) return { kind: 'none', max: null };
  const n = Number(/^S(\d+)/.exec(id)?.[1] ?? NaN);
  const numbers = [...ids.keys()].map((k) => Number(/^S(\d+)/.exec(k)?.[1] ?? NaN))
    .filter((x) => Number.isFinite(x));
  const max = numbers.length === 0 ? null : Math.max(...numbers);
  if (!Number.isFinite(n) || max === null) return { kind: 'unknown', max };
  return { kind: n > max ? 'above' : 'gap', max };
}

export function orphans(unknownId, baseIndex, index = null) {
  if (baseIndex === null || baseIndex === undefined) {
    // Still catch the retired ones: a withdrawal is written INTO the spec, so
    // it needs no history at all.
    const orphaned = [];
    const unknown = [];
    for (const c of unknownId) {
      if (index !== null && index.withdrawn(c.ticket, c.id)) orphaned.push({ ...c, because: 'withdrawn' });
      else unknown.push(c);
    }
    return {
      orphans: orphaned,
      unknown,
      why: 'the base corpus could not be read, so a statement DELETED on this branch cannot be '
        + 'told from one that never existed. A statement the spec marks withdrawn is still caught.',
    };
  }
  const orphaned = [];
  const unknown = [];
  for (const c of unknownId) {
    const retired = index !== null && index.withdrawn(c.ticket, c.id);
    (baseIndex.has(c.ticket, c.id) || retired
      ? orphaned.push({ ...c, because: retired ? 'withdrawn' : 'deleted' })
      : unknown.push(c));
  }
  return { orphans: orphaned, unknown, why: null };
}

/**
 * The dotted bullets in a spec's statement sections — the refusal the owner's
 * decision of 2026-11-26 asks for.
 *
 * It reads the bullets rather than the parsed statements for a reason: the
 * parser does NOT accept `**S42.1**` as a statement (its bold span closes
 * after the id), so the bullet is already in `malformedStatements` and would be
 * reported with a message about formatting. This one names the rule instead,
 * and names the two fixes the decision gives.
 */
export function dottedStatements(spec, { sections }) {
  const out = [];
  const wanted = new Set(sections);
  for (const section of spec.sections ?? []) {
    if (wanted.size > 0 && !wanted.has(section.slug)) continue;
    for (const b of section.bullets ?? []) {
      const m = DOTTED_DEF.exec(b.text);
      if (m === null) continue;
      out.push({ line: b.line, id: `${m[1]}.${m[2]}`, parent: m[1], section: section.slug });
    }
  }
  return out;
}

/**
 * What `--qualify` would write: one edit per bare citation whose scope is
 * PROVEN — it has a ticket and that ticket defines the id.
 *
 * Nothing else is touched. An unscoped citation has no answer to write, and a
 * citation that does not resolve is either a defect or an orphan — rewriting it
 * would carve a wrong answer into the corpus, which is the one thing a
 * migration must not do.
 */
export function qualifications(citations, index) {
  const edits = [];
  const skipped = { unscoped: 0, unresolved: 0, already: 0 };
  for (const c of citations) {
    if (c.scope === 'qualified') { skipped.already += 1; continue; }
    if (c.ticket === null || c.ticket === undefined) { skipped.unscoped += 1; continue; }
    if (!index.has(c.ticket, c.id)) { skipped.unresolved += 1; continue; }
    edits.push({
      path: c.path, line: c.line, from: c.id, to: qualifiedId(c.ticket, c.id), case: c.case,
      scope: c.scope,
    });
  }
  return { edits, skipped };
}

/**
 * One case title with its bare ids qualified, or `null` when nothing changed.
 *
 * A word-boundary replacement over the title only — never the body of a test.
 * The id is replaced where it stands, so `S4 — the wallet is debited` becomes
 * `ACME-1/S4 — the wallet is debited` and the rest of the sentence, including
 * any `S4` inside a quoted phrase, is left exactly as written.
 */
export function qualifyTitle(title, edits) {
  let out = String(title ?? '');
  let changed = false;
  for (const e of edits) {
    const re = new RegExp(`(^|[^\\w/-])${e.from}(?![\\w/-])`, 'g');
    const next = out.replace(re, (whole, before) => `${before}${e.to}`);
    if (next !== out) { out = next; changed = true; }
  }
  return changed ? out : null;
}
