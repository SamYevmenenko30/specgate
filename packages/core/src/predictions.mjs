/**
 * predictions.mjs — the reviewer's model of the code, written down before it is
 * run (SG-D10, weak spot W13).
 *
 * `review-present` asks whether a non-author produced an artifact covering the
 * files the branch changed, and its own documentation is explicit that findings
 * are advisory and the artifact's presence is not. That is a gate of
 * OWNERSHIP. Nothing in this framework reaches the level where understanding
 * becomes visible — predicting the behaviour on an input nobody tried — and
 * this file is the arithmetic of the one shape that can:
 *
 *   the reviewer names a STATEMENT, a CASE they added, and what they expect it
 *   to show. A script runs that case at the head AND at the merge base, and
 *   the verdicts have to be `pass` and `not pass` in that order.
 *
 * WHY BOTH ENDS. Passing at the head is the reviewer being right. FAILING at
 * the base is what makes it a prediction rather than a restatement: a case that
 * already passed before the branch existed describes behaviour somebody else
 * had already built, and a review full of those is the box-ticking this card
 * exists to refuse. It is red-check's own shape, pointed at the reviewer
 * instead of at the author.
 *
 * WHAT CANNOT BE PROVEN, and the card says so before it says anything else: a
 * reviewer who read the implementation first can derive a correct prediction
 * from the code. Then it proves reading, not understanding of the intent, and
 * no gate can see where anybody looked. What IS held is the ORDER (the rows
 * are fixed by a digest in the artifact's marker, so they cannot be edited to
 * match a run) and the NOVELTY (the case must not already hold at the base).
 */

import { createHash } from 'node:crypto';

/** A row is `{ statement, case, expected }` and nothing else. */
export const PREDICTION_FIELDS = ['statement', 'case', 'expected'];

/**
 * How a prediction that did not hold is RESOLVED. Taken from `audit-present`'s
 * arithmetic, where a finding without a decision fails the gate: the point is
 * never that a prediction was wrong — it is that nobody said which of these
 * two it was.
 *
 *   `wrong-prediction` the reviewer's model was wrong and they say so. That is
 *                      the honest outcome and it costs the branch nothing.
 *   `finding`          the behaviour is wrong, which is the finding this whole
 *                      mechanism exists to produce, and it goes in the review's
 *                      findings table with a file and a line.
 */
export const DISPOSITIONS = ['wrong-prediction', 'finding'];

/** `pass` · `fail` · `cannot verify` — a run nobody could make is never a pass. */
/**
 * `pass` · `fail` · `absent` · `cannot verify`.
 *
 * `absent` is the one the first version of this file did not have, and it is
 * the COMMON case: a reviewer who adds a case has added it to the branch, so
 * at the merge base that case does not exist. The runner cannot tell "the case
 * is not there" from "the harness broke" — a name filter matching nothing
 * exits 0 on `node --test` — so the gate asks the base worktree for its own
 * case list and says `absent`. Treating it as `cannot verify` refused the
 * strongest prediction there is, which is what it did until it was run once.
 */
export const RUN_RESULTS = ['pass', 'fail', 'absent', 'cannot verify'];

/**
 * The rows of a `## Predictions` table in a review artifact.
 *
 * A heading is not required and not read: the table is found by its header
 * cells, the way `parseFindings` finds a findings table by a severity word.
 * An artifact is prose somebody writes by hand, and a parser that needs an
 * exact heading is a parser that silently reads nothing.
 *
 * `unreadable` is every `|`-row that looks like a prediction and is not one —
 * reported, never skipped, which is the rule four parsers in this repository
 * were caught breaking.
 */
export function parsePredictions(body) {
  const rows = [];
  const unreadable = [];
  let inTable = false;
  let header = null;
  String(body ?? '').split('\n').forEach((raw, i) => {
    const line = raw.trim();
    if (!line.startsWith('|')) { inTable = false; header = null; return; }
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    const lower = cells.map((c) => c.toLowerCase());
    if (!inTable) {
      // The header, by its cells: `statement`, `case`, `expected`.
      if (PREDICTION_FIELDS.every((f) => lower.includes(f))) {
        inTable = true;
        header = lower;
      }
      return;
    }
    if (cells.every((c) => /^-{2,}$/.test(c) || c === '' || /^:?-+:?$/.test(c))) return;
    const at = (field) => {
      const idx = header.indexOf(field);
      return idx < 0 ? '' : (cells[idx] ?? '').trim();
    };
    const row = {
      statement: at('statement'), case: at('case'), expected: at('expected'), line: i + 1,
    };
    if (row.statement === '' || row.case === '') {
      unreadable.push({ line: i + 1, text: line.slice(0, 120) });
      return;
    }
    rows.push(row);
  });
  return { rows, unreadable };
}

/**
 * The digest the marker carries, over the rows as the gate read them.
 *
 * Normalised to what the claim IS — the three fields, in order, lower-cased
 * and with runs of whitespace collapsed — so reformatting a markdown table
 * does not invalidate an artifact while changing a word does. The marker is
 * posted with the artifact; a body edited afterwards to match a run no longer
 * hashes to it.
 */
export function predictionDigest(rows) {
  const norm = (rows ?? []).map((r) => PREDICTION_FIELDS
    .map((f) => String(r[f] ?? '').toLowerCase().replace(/\s+/g, ' ').trim())
    .join('\u0000'))
    .join('\u0001');
  return createHash('sha256').update(norm).digest('hex').slice(0, 16);
}

/**
 * The touched paths that REQUIRE a prediction, and whether one names each.
 *
 * `matcher` is passed in rather than imported so this stays a pure function —
 * the glob dialect lives in one file and every caller already has it.
 */
export function requiredPaths(touched, { matcher = () => false } = {}) {
  // No early return for an empty list, and a mutation is why: `globMatcher([])`
  // matches nothing already, so `if (paths.length === 0) return []` guarded
  // nothing and deleting it changed no answer. That is the same dead guard
  // `audit-present` was caught carrying — a redundancy reads as a mechanism
  // until something tries to break it.
  return (touched ?? []).filter((p) => matcher(p));
}

/**
 * Everything the gate refuses, as `{ code, message }`.
 *
 * `verdicts` is `{ [case]: { head, base } }` and arrives from the caller: this
 * function does the arithmetic and the gate does the running, which is what
 * makes every rule here probeable without a test runner.
 */
export function predictionProblems({
  rows = [], unreadable = [], index = null, cases = null, verdicts = {},
  required = [], dispositions = [], markerDigest = null,
}) {
  const problems = [];
  const add = (code, message, line = null) => problems.push({ code, message, line });

  for (const u of unreadable) {
    add('PD07',
      `line ${u.line}: a row in the predictions table names no statement or no case — `
      + `\`${u.text}\`. A prediction is a statement id, a case the branch adds, and what you `
      + 'expect it to show; a row missing one of those is a sentence, and a sentence cannot be '
      + 'run.',
      u.line);
  }

  if (required.length > 0 && rows.length === 0) {
    add('PD01',
      `this branch touches ${required.length} path(s) that require a prediction and the review `
      + `carries none: ${required.slice(0, 5).join(', ')}${required.length > 5 ? ', …' : ''}.\n`
      + '         These are the paths where being wrong is expensive, and the artifact says only '
      + 'that somebody owned the files. One prediction is the difference between a review that '
      + 'was signed and a review that was understood.');
  }

  if (markerDigest !== null && rows.length > 0) {
    const digest = predictionDigest(rows);
    if (digest !== markerDigest) {
      add('PD06',
        `the predictions in the body hash to ${digest} and the marker says ${markerDigest}. The `
        + 'marker is posted with the artifact and the run happens afterwards, so a body edited to '
        + 'match a run no longer matches its own marker. Post a new artifact rather than editing '
        + 'this one.');
    }
  }

  for (const row of rows) {
    const where = `${row.statement} / ${row.case}`;
    if (row.expected === '') {
      add('PD07',
        `${where}: the prediction says nothing it expects. A case name is a pointer; the `
        + 'expectation is the claim, and it is the only part a reader can disagree with.',
        row.line);
    }
    if (index !== null) {
      // QUALIFIED, and split here rather than asked of the index as one
      // string: `knows` takes a ticket and `has` takes both, and the first
      // version passed the whole `TICKET/S4` to `knows` — which answered
      // false for a statement that exists, and the gate's first real run said
      // so about its own fixture. SG-D3's measurement is why the qualified
      // form is required at all: a bare `S4` names 143 statements in the
      // largest corpus.
      const cut = String(row.statement).lastIndexOf('/');
      const ticket = cut < 0 ? null : row.statement.slice(0, cut);
      const id = cut < 0 ? null : row.statement.slice(cut + 1);
      if (ticket === null) {
        add('PD02',
          `${where}: \`${row.statement}\` is not a qualified statement id. SG-D3 measured what a `
          + 'bare one costs: 98% of statement ids in the largest corpus are defined by more than '
          + 'one spec, so a bare id cites 143 statements at once. A prediction names `TICKET/S4`.',
          row.line);
      } else if (!index.knows(ticket)) {
        add('PD02',
          `${where}: no spec of ${ticket} is in the corpus, so nothing can say what the `
          + 'prediction is about.',
          row.line);
      } else if (!index.has(ticket, id)) {
        add('PD02',
          `${where}: ${ticket} defines no ${id}.`,
          row.line);
      } else if (index.withdrawn(ticket, id)) {
        add('PD02',
          `${where}: ${ticket} struck ${id} out, so the prediction is about a statement its own `
          + 'spec withdrew — the same refusal the citations gate makes, and for the same reason.',
          row.line);
      }
    }
    if (cases !== null && !cases.includes(row.case)) {
      add('PD03',
        `${where}: no test case at the head is called \`${row.case}\`. The prediction has to name `
        + 'a case somebody can run, and the review is where it is added.',
        row.line);
    }
    const v = verdicts[row.case];
    if (v === undefined) continue;                 // PD03 already said why
    if (v.head === 'cannot verify' || v.base === 'cannot verify') {
      add('PD08',
        `${where}: the case could not be run at the ${v.head === 'cannot verify' ? 'head' : 'base'}`
        + ', so the prediction is unmeasured. That is not a pass: fix the harness or say the '
        + 'prediction cannot be checked here.',
        row.line);
      continue;
    }
    if (v.base === 'pass') {
      add('PD05',
        `${where}: the case already passed at the merge base, so it describes behaviour this `
        + 'branch did not change. That is a restatement rather than a prediction — the point is '
        + 'an input nobody had tried, and red-check holds the author to the same rule.',
        row.line);
    }
    if (v.head !== 'pass') {
      const disposed = dispositions.find((d) => d.case === row.case && d.disposition !== null);
      if (disposed === undefined) {
        add('PD04',
          `${where}: the prediction does not hold at the head, and nothing in the review says `
          + 'which of the two that is. Either the model was wrong — write `Decision: '
          + 'wrong-prediction — <why>` and the branch moves — or the behaviour is wrong, which '
          + 'is the finding this mechanism exists to produce: `Decision: finding — <file:line>`.',
          row.line);
      }
    }
  }
  return problems;
}

/**
 * `Decision:` lines under a prediction, read like `audit-present`'s.
 *
 * Keyed on the CASE rather than on a number, because a prediction is already
 * named by the thing it runs and a second identifier is a second thing to keep
 * in step.
 */
export function predictionDecisions(body) {
  const out = [];
  let current = null;
  for (const raw of String(body ?? '').split('\n')) {
    const line = raw.trim();
    const head = /^#{1,6}\s*prediction:\s*(.+?)\s*$/i.exec(line);
    if (head !== null) {
      current = head[1];
      out.push({ case: current, disposition: null, word: null, reason: null });
      continue;
    }
    const d = /^\**Decision:?\**\s*:?\s*(.*)$/i.exec(line);
    if (d === null || current === null) continue;
    const rest = d[1].replace(/^\**/, '').trim();
    const word = (/^([a-z-]+)/i.exec(rest)?.[1] ?? '').toLowerCase();
    const found = out.find((o) => o.case === current && o.disposition === null && o.word === null);
    if (found === undefined) continue;
    found.word = word === '' ? null : word;
    found.disposition = DISPOSITIONS.includes(word) ? word : null;
    found.reason = rest.slice(word.length).replace(/^[\s:—-]+/, '').trim() || null;
  }
  return out;
}
