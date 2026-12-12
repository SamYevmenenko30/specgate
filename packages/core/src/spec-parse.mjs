/**
 * spec-parse.mjs — the spec file grammar, in one place.
 *
 * Every gate in this framework reads a spec through this module and nothing
 * else. That is the whole reason the package exists: four repositories grew
 * four parsers for the same document (measured in docs/inventory.md), and the
 * two newest share 16 of 107 exported helpers by name and not one of them by
 * implementation.
 *
 * The grammar is documented for humans in spec/spec-format.md. If the two ever
 * disagree, this file is wrong — the prose is the contract.
 *
 * One rule governs every function here: A LINE THE PARSER CANNOT SEE MUST BE
 * REPORTED, NEVER DROPPED. A statement with a stray space that silently fails
 * to parse is worse than a malformed file, because the gate then passes a spec
 * with fewer statements than its author wrote.
 */

import { splitFrontMatter, parseYamlSubset } from './front-matter.mjs';

export const SPEC_ID_RE = /^([A-Z][A-Z0-9]{1,9})-(\d+)$/;
/** `# SPEC: ACME-1000 — title` — three of the four corpora carry the id here
 *  and have no front matter at all. */
const H1_ID_RE = /^#\s+(?:SPEC\s*:\s*)?([A-Z][A-Z0-9]{1,9}-\d+)\b/m;
/**
 * `ACME-821 S27`, `ACME-821/S27`, `ACME-821's S27` — a reference to ANOTHER
 * spec's statement. Collecting those as local citations produced 102 reports of
 * "cites a statement this spec does not define", every one of them wrong.
 * Qualifying ids everywhere is the real fix; see backlog SG-D3.
 */
const FOREIGN_ID_RE = /[A-Z][A-Z0-9]{1,9}-\d+(?:'s)?[\s/]+\*{0,2}S\d+[a-z]?/g;

/** `## Title` — anything deeper (`###`) belongs to the section above it. */
const SECTION_RE = /^##\s+(.+?)\s*$/;

/**
 * Two dialects, both real, measured across the four repositories this framework
 * was extracted from (docs/inventory.md):
 *
 *   A  `- **S12 — the gate refuses an unanswered question**`   bold wraps all
 *   B  `- **S12** the gate refuses an unanswered question`     bold wraps the id
 *
 * B is the majority form (2 254 of 2 407 statements measured) and its separator
 * is optional: an em dash, a colon, or nothing at all. Both are accepted, here,
 * once — a repository that had to pick one would have to rewrite its corpus,
 * which is how a framework gets declined.
 */
const STATEMENT_RE = /^\s*[-*]\s+\*\*\s*(S(\d+)[a-z]?)\s*(?:—|–|-{1,2}|:)\s*(.+?)\s*\*\*\s*(.*)$/;
const STATEMENT_ALT_RE = /^\s*[-*]\s+\*\*\s*(S(\d+)[a-z]?)\s*\*\*\s*(?:—|–|-{1,2}|:)?\s*(\S.*)$/;
/**
 * A near miss is a bullet that OPENS with an S-id and parses as neither form —
 * `- S4 — text`, `- *S4* text`. A bullet that merely mentions an id in prose
 * ("the row for S4 is wrong") is prose, and flagging it drowns the finding that
 * matters: 3 984 such bullets in one repository's corpus.
 */
/**
 * A bullet whose leading bold span carries MORE THAN ONE statement id is a
 * REFERENCE, not a definition: `- **S1–S9** contradict the route as it
 * stands`, `- **S10 and S11** are browser journeys`. Measured over the four
 * corpora (2026-11-25): exactly 10 of 3 762 parsed statements have this shape
 * and all ten are references — a range being discussed, never a statement
 * being defined. Reading one as a definition is how `- **S1–S9**` got reported
 * as a duplicate of S1, and `- **S10 and S11**` as a malformed statement.
 */
const BULLET_OPEN_RE = /^(\s*)(?:[-*+]|\d+[.)])\s+\S/;

/**
 * The bullets of a section as LOGICAL lines: each bullet joined with the
 * indented lines that continue it. A line that opens another bullet, a blank
 * line, or a line indented no further than the bullet ends it. Lines inside a
 * fenced block are not bullets at all — a code sample is not a statement.
 */
function logicalBullets(lines, fenced, bodyLine) {
  const out = [];
  let open = null;
  for (const { text, line } of lines) {
    if (fenced[line - bodyLine]) { open = null; continue; }
    const start = BULLET_OPEN_RE.exec(text);
    if (start) {
      open = { text: text.trimEnd(), line, indent: start[1].length };
      out.push(open);
      continue;
    }
    if (open === null) continue;
    if (text.trim() === '') { open = null; continue; }
    const indent = text.length - text.trimStart().length;
    if (indent > open.indent) open.text += ` ${text.trim()}`;
    else open = null;
  }
  return out;
}

const BOLD_SPAN_RE = /\*\*(.+?)\*\*/;
const S_ID_RE = /\bS\d+[a-z]?\b/g;

function isReferenceBullet(line) {
  const bold = BOLD_SPAN_RE.exec(line);
  if (!bold) return false;
  return (bold[1].match(S_ID_RE) ?? []).length >= 2;
}

const STATEMENT_NEAR_RE = /^\s*[-*]\s+(?:\*{1,2}\s*)?S\d+\b/;

const QUESTION_RE = /^\s*[-*]\s+\*\*\s*(Q(\d+))\s*(?:—|–|-{1,2}|:)\s*(.+?)\s*\*\*\s*(.*)$/;
const QUESTION_ALT_RE = /^\s*[-*]\s+\*\*\s*(Q(\d+))\s*\*\*\s*(?:—|–|-{1,2}|:)?\s*(\S.*)$/;
const QUESTION_NEAR_RE = /^\s*[-*]\s+(?:\*{1,2}\s*)?Q\d+\b/;
const ANSWER_RE = /^\s*(?:[-*]\s+)?(?:\*\*)?(?:Answer|A|Decision|Resolved)(?:\*\*)?\s*[:—–]/i;
/**
 * The arrow form, which is how the largest corpus answers a question inside the
 * bullet that asks it: `- Q1: exactly 10? → **10** (Igor, 2026-10-09)`. 291
 * questions read as unanswered without this, and every one of them had its
 * answer on the same line.
 */
const INLINE_ANSWER_RE = /(?:→|->|⇒)(?:\s*\S|\s*$)/;

/**
 * AN ANSWER WITH NOTHING IN IT — the branch of the pattern above that accepts
 * an arrow followed by nothing, and the same hole in the `Answer:` form: a
 * marker with nothing after it.
 *
 * Both read as answered and neither records a decision. Measured by running
 * 0.4.0 on 2026-12-12: a question "answered" with a bare `→` exits 0 with a
 * tick, while the same question with no arrow at all exits 1 and `SG13` fires.
 * The fake costs ONE CHARACTER, against a phase whose whole content is
 * deciding something and writing the decision down. See docs/weak-spots.md,
 * W14.
 *
 * The arrow form itself stays, because it was measured too: 291 questions in
 * the largest corpus read as unanswered without it and every one of them had
 * its answer on the same line. What this adds is the EMPTY case, reported as
 * `SG21` — and `answered` is deliberately left TRUE, so the empty answer does
 * not also raise `SG13`. `SG13` has been a failure since 0.3.0, and a parser
 * change that routed these questions into it would redden a green build on an
 * upgrade, which is the one thing the release policy forbids (RL10).
 */
const EMPTY_ARROW_RE = /(?:→|->|⇒)\s*$/;

/** Nothing but markdown punctuation after the marker, ON THIS LINE. */
function markerIsBare(line) {
  if (EMPTY_ARROW_RE.test(line)) return true;
  if (!ANSWER_RE.test(line)) return false;
  return line.replace(ANSWER_RE, '').replace(/[-*_`~\s—–:]/g, '') === '';
}

/**
 * …AND NOTHING FOLLOWS IT. A bare marker with indented content under it is an
 * answer written in the ordinary markdown way:
 *
 *     - **Q2 — how much of the design is in scope?** …
 *       - **Decision:**
 *         - Author and Description become required.
 *         - Description is capped at 1500, with no minimum.
 *
 * MEASURED, and this is the second version of the check: the first one read the
 * marker's line alone and reported ten occurrences of exactly that shape in the
 * largest corpus's history — every hit it produced. The rule is indentation and
 * nothing cleverer: the first non-blank line after the marker is its content if
 * it is indented deeper, and is the next item otherwise.
 */
function contentFollows(lines, i, indent) {
  for (let j = i + 1; j < lines.length; j += 1) {
    const text = lines[j].text;
    if (text.trim() === '') continue;
    return text.length - text.trimStart().length > indent;
  }
  return false;
}

const indentOf = (line) => line.length - line.trimStart().length;

/**
 * AN ARROW THAT IS PART OF THE QUESTION — the fifth way through `SG13`, and the
 * cheapest: it costs ZERO characters.
 *
 *     - **Q1 — does the freeze hold once the bridge is live?**
 *
 * `INLINE_ANSWER_RE` finds the arrow in `does A → B hold?` and the question
 * reads as answered, with no answer anywhere. Measured by running 0.4.0 on
 * 2026-12-12: it exits 0 with a tick.
 *
 * Only ONE dialect can be decided here, and this is the whole reason the check
 * is narrow. `q[4]` is the text after the bold span CLOSES, and the regex that
 * captures it is the dialect that wraps the entire question in bold — so the
 * parser knows where the question ends. Blank there, with an arrow somewhere on
 * the line, means the arrow is inside the question itself. In the other dialect
 * (`- **Q1** does A → B hold? → yes`) nothing marks the end of the question,
 * and guessing is what produced the two false positives this change already
 * had; see docs/weak-spots.md, W14.
 *
 * Non-blank after the close is left alone on purpose. `- **Q1 — does A → B
 * hold?** yes` has something a reader calls an answer, and saying "no answer"
 * about it would be false — even though the parser, lacking the arrow, would
 * not have called it one either.
 *
 * `answered` stays TRUE for these, as it does for the empty answer: `SG13` has
 * been a failure since 0.3.0 and routing a new shape into it reddens a green
 * build on an upgrade, which RL10 forbids. The shape is reported as `SG25`.
 */
function arrowIsTheQuestion(q) {
  return q[4] !== undefined && q[4].trim() === '';
}

/**
 * The acceptance map is a markdown table, and its first column is the
 * criterion — which in three of the four corpora is the ticket's own PROSE
 * ("Expected: City prefilled from the LT address"), not an `AC1` label.
 * Requiring a label made the gate report "maps nothing" for 106 of 161 specs
 * that map everything. The label is used when it is there and the row index
 * stands in for it when it is not.
 */
const TABLE_ROW_RE = /^\s*\|(.+)\|\s*$/;
const TABLE_SEP_RE = /^\s*\|[\s:|-]+\|\s*$/;
// A criterion's label is the token it OPENS with: `AC 4: classic tokens …`,
// `§6 «move.state …»`, `V12`. Requiring the whole cell to be the label left
// every row in two of the four corpora called `row 11`, which names nothing a
// reader can find.
const AC_LABEL_RE = /^(AC\s*\d+|§\s*\d+|[A-Z]{1,4}\d+)\b/i;
const AC_ARROW_RE = /^\s*[-*]\s+(AC\s*\d+|[A-Z]{1,4}\d+)\s*(?:→|->|:)\s*(.+)$/i;
const BLOCKED_RE = /blocked\s*:\s*(Q\d+)/i;

export function parseSpec(text, { path = '<spec>' } = {}) {
  const fm = splitFrontMatter(text);
  const data = parseYamlSubset(fm.frontMatter);
  const lines = fm.body.split('\n');
  const lineNo = (i) => fm.bodyLine + i;

  const sections = [];
  let current = null;
  const fenced = fencedMask(lines);

  lines.forEach((line, i) => {
    if (fenced[i]) {
      if (current) current.lines.push({ text: line, line: lineNo(i) });
      return;
    }
    const m = SECTION_RE.exec(line);
    if (m) {
      current = { title: m[1].trim(), slug: slug(m[1]), line: lineNo(i), lines: [] };
      sections.push(current);
      return;
    }
    if (current) current.lines.push({ text: line, line: lineNo(i) });
  });

  // A BULLET IS NOT A LINE. A wrapped bullet closes its bold span on the next
  // line — `- **S8 — the suites that go through the HTTP surface run as the\n
  // application role, and the ones …**` — and matching the first line alone
  // reported it as "mentions an S-id but does not parse as a statement". Three
  // such in one corpus, plus two questions whose answer arrow ended the first
  // line. The raw lines stay available: the answer scan below reads them.
  for (const section of sections) {
    section.bullets = logicalBullets(section.lines, fenced, fm.bodyLine);
  }

  const statements = [];
  const malformedStatements = [];
  const referenceBullets = [];
  const questions = [];
  const malformedQuestions = [];

  for (const section of sections) {
    for (let bi = 0; bi < section.bullets.length; bi += 1) {
      const { text: line, line: at, indent } = section.bullets[bi];
      // A bullet NESTED under this one is content: `logicalBullets` folds a
      // wrapped line into the bullet's own text and starts a new bullet for an
      // indented one, so this is the whole of "something follows" at bullet
      // level.
      const nested = (section.bullets[bi + 1]?.indent ?? -1) > indent;
      if (STATEMENT_NEAR_RE.test(line) && isReferenceBullet(line)) {
        referenceBullets.push({ line: at, text: line.trim(), section: section.slug });
        continue;
      }
      const s = STATEMENT_RE.exec(line) ?? STATEMENT_ALT_RE.exec(line);
      if (s) {
        statements.push({
          id: s[1], n: Number(s[2]), text: (s[3] + (s[4] ?? '')).trim(),
          line: at, section: section.slug,
        });
        continue;
      }
      const q = QUESTION_RE.exec(line) ?? QUESTION_ALT_RE.exec(line);
      if (q) {
        const whole = (q[3] + (q[4] ?? '')).trim();
        const arrow = INLINE_ANSWER_RE.test(line);
        questions.push({
          id: q[1], n: Number(q[2]), text: whole,
          line: at, section: section.slug,
          answered: arrow,
          answerForm: arrow ? 'inline-arrow' : null,
          answerEmpty: arrow && markerIsBare(line) && !nested,
          answerInQuestionText: arrow && arrowIsTheQuestion(q) && !nested,
        });
        continue;
      }
      if (QUESTION_NEAR_RE.test(line) && !ANSWER_RE.test(line)) {
        // THE ID, even though the bullet does not parse. A criterion that
        // declares `blocked: Q1` where `Q1` is asked in a bullet the parser
        // cannot read is a spec with ONE defect — the bullet — and `SG14`
        // already refuses it. Without the id here, `SG22` reported the same
        // commit a second time as "Q1 is not a question this spec defines",
        // which is true of the parse and false of the document. Measured: the
        // one hit SG22 produced over 685 spec blobs of the largest corpus was
        // exactly this, and the corpus writes 349 of its question bullets this
        // way.
        const near = /\bQ(\d+)\b/.exec(line);
        malformedQuestions.push({
          line: at, text: line.trim(), section: section.slug,
          id: near === null ? null : `Q${near[1]}`,
        });
      } else if (STATEMENT_NEAR_RE.test(line)) {
        malformedStatements.push({ line: at, text: line.trim(), section: section.slug });
      }
    }
  }

  // A question is answered by an `Answer:` line anywhere below it, before the
  // next question or the next section heading.
  for (const section of sections) {
    let open = null;
    for (let i = 0; i < section.lines.length; i += 1) {
      const { text: line, line: at } = section.lines[i];
      const isQuestion = questions.find((q) => q.line === at);
      if (isQuestion) { open = isQuestion; continue; }
      if (open && (ANSWER_RE.test(line) || INLINE_ANSWER_RE.test(line))) {
        const wasAnswered = open.answered;
        open.answered = true;
        open.answerLine = at;
        open.answerForm ??= ANSWER_RE.test(line) ? 'answer-line' : 'arrow-line';
        open.answer = line.replace(ANSWER_RE, '').trim();
        // An answer that FOLLOWS can only make a question more answered: a
        // bullet carrying a real inline answer is not emptied by a second
        // line, and a bullet that ended in a bare arrow is repaired by one.
        open.answerEmpty = (!wasAnswered || open.answerEmpty)
          && markerIsBare(line)
          && !contentFollows(section.lines, i, indentOf(line));
        // …and it settles an arrow inside the question's own text outright: the
        // question has an answer, it is simply not on the asking line.
        open.answerInQuestionText = false;
        open = null;
      }
    }
  }

  const acMap = [];
  for (const section of sections) {
    const rows = section.lines;
    let index = 0;
    let columns = NO_COLUMNS;
    for (let i = 0; i < rows.length; i += 1) {
      const { text: line, line: at } = rows[i];
      const arrow = AC_ARROW_RE.exec(line);
      if (arrow) {
        index += 1;
        acMap.push(entry([arrow[1], arrow[2]], arrow[2], at, section.slug, index, NO_COLUMNS));
        continue;
      }
      const row = TABLE_ROW_RE.exec(line);
      if (!row) continue;
      if (TABLE_SEP_RE.test(line)) continue;
      // A header is the row immediately followed by the `|---|` separator. It
      // is what says WHICH column holds the statements and which holds the
      // home, and reading the whole row instead is how a `S75` mentioned in a
      // Notes cell became "cites S75, which this spec does not define" —
      // ninety times in one corpus.
      const next = rows[i + 1];
      if (next && TABLE_SEP_RE.test(next.text)) {
        columns = columnRoles(row[1].split('|').map((c) => c.trim()));
        continue;
      }
      const cells = row[1].split('|').map((c) => c.trim());
      index += 1;
      acMap.push(entry(cells, row[1], at, section.slug, index, columns));
    }
  }

  const h1 = H1_ID_RE.exec(fm.body);

  return {
    path,
    frontMatter: data,
    h1Id: h1 ? h1[1] : null,
    frontMatterPresent: fm.frontMatter !== null,
    frontMatterUnterminated: fm.unterminated === true,
    bodyLine: fm.bodyLine,
    sections,
    statements,
    malformedStatements,
    referenceBullets,
    questions,
    malformedQuestions,
    acMap,
  };
}

/**
 * The roles a column plays, derived from the header row. A table whose header
 * names neither role is read as it was before columns existed — every cell
 * after the first — and each entry records WHICH way it was read, so a gate can
 * say so in its summary instead of degrading silently.
 */
const NO_COLUMNS = { statements: null, home: null, source: 'position' };
const STATEMENT_COL_RE = /^(assertions?|statements?|s-?ids?|proven by|covered by)\b/i;
const HOME_COL_RE = /^(planned home|home|where|module|owner|lane|place)\b/i;

function columnRoles(headers) {
  const find = (re) => {
    const i = headers.findIndex((h) => re.test(h.replace(/\*\*/g, '').trim()));
    return i === -1 ? null : i;
  };
  const statements = find(STATEMENT_COL_RE);
  const home = find(HOME_COL_RE);
  if (statements === null && home === null) return NO_COLUMNS;
  return { statements, home, source: 'header' };
}

const STRUCK_RE = /~~(.+?)~~/g;
const RANGE_RE = /\bS(\d+)\s*[–—-]\s*S?(\d+)\b/g;
const RANGE_LIMIT = 100;

/**
 * The statement ids a cell cites, with two corpus facts applied:
 *
 *  - `~~S27~~` is WITHDRAWN. Struck-through text is how a revision retires a
 *    citation; reading it as a live one reports a spec for citing what it
 *    deliberately stopped citing. The ids are kept separately so a gate can
 *    count them rather than lose them.
 *  - `S14–S22` is a RANGE and means nine citations, not one. Expanded up to
 *    RANGE_LIMIT; a wider or inverted range keeps its endpoints, because a
 *    typo must not turn into a thousand citations.
 */
function citedIds(cellText) {
  const withdrawn = [];
  const live = cellText.replace(STRUCK_RE, (_, inner) => {
    for (const m of inner.matchAll(S_ID_RE)) withdrawn.push(m[0]);
    return ' ';
  });
  const expanded = live.replace(RANGE_RE, (whole, a, b) => {
    const from = Number(a);
    const to = Number(b);
    if (to <= from || to - from > RANGE_LIMIT) return whole;
    let out = '';
    for (let n = from; n <= to; n += 1) out += ` S${n}`;
    return out;
  });
  const ids = [...new Set(
    [...expanded.replace(FOREIGN_ID_RE, ' ').matchAll(/\bS(\d+[a-z]?)\b/g)].map((m) => `S${m[1]}`),
  )];
  return { ids, withdrawn: [...new Set(withdrawn)] };
}

function entry(cells, whole, at, sectionSlug, index, columns) {
  const first = cells[0] ?? '';
  const label = AC_LABEL_RE.exec(first.replace(/\*\*/g, '').trim());
  const statementCell = columns.statements !== null
    ? (cells[columns.statements] ?? '')
    : cells.slice(1).join(' | ');
  const homeCell = columns.home !== null ? (cells[columns.home] ?? '') : null;
  const { ids, withdrawn } = citedIds(statementCell);
  const blocked = BLOCKED_RE.exec(homeCell ?? whole);
  return {
    id: label ? label[1].replace(/\s+/g, '').toUpperCase() : `row ${index}`,
    label: first,
    statements: ids,
    declaration: statementCell,
    withdrawn,
    home: homeCell === null ? null : homeCell,
    columns: columns.source,
    blocked: blocked ? blocked[1].toUpperCase() : null,
    line: at,
    section: sectionSlug,
  };
}

export function section(spec, title) {
  const wanted = (Array.isArray(title) ? title : [title]).map(slug);
  for (const want of wanted) {
    const found = spec.sections.find((s) => s.slug === want);
    if (found) return found;
  }
  return null;
}

/** The slugs a role may appear under, for comparing against `section.slug`. */
export function sectionSlugs(title) {
  return (Array.isArray(title) ? title : [title]).map(slug);
}

export function unansweredQuestions(spec) {
  return spec.questions.filter((q) => !q.answered);
}

export function duplicateStatementIds(spec) {
  const seen = new Map();
  const dupes = [];
  for (const s of spec.statements) {
    if (seen.has(s.id)) dupes.push({ id: s.id, line: s.line, first: seen.get(s.id) });
    else seen.set(s.id, s.line);
  }
  return dupes;
}

/** Gaps in the numbering — `S1, S2, S5` is a sign that two statements were
 *  deleted and the tests that cited them now cite nothing. */
export function statementGaps(spec) {
  const ns = spec.statements.map((s) => s.n).sort((a, b) => a - b);
  const gaps = [];
  for (let i = 1; i < ns.length; i += 1) {
    const prev = ns[i - 1];
    const cur = ns[i];
    if (cur - prev > 1) for (let n = prev + 1; n < cur; n += 1) gaps.push(n);
  }
  if (ns.length > 0 && ns[0] !== 1) for (let n = 1; n < ns[0]; n += 1) gaps.push(n);
  return [...new Set(gaps)].sort((a, b) => a - b);
}

export function slug(title) {
  return String(title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

/** Lines inside ``` fences are prose, not grammar. */
function fencedMask(lines) {
  const mask = new Array(lines.length).fill(false);
  let open = false;
  lines.forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) { mask[i] = true; open = !open; return; }
    mask[i] = open;
  });
  return mask;
}
