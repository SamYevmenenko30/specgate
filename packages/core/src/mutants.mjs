/**
 * mutants.mjs — the defect classes a statement's own words ask for.
 *
 * W1 is the honest limit of this whole method: **a statement id proves
 * citation, not relevance.** A test can name `S4` and assert nothing about it.
 * The gates prove the test failed before the code existed; nothing proves it
 * fails BECAUSE of the behaviour the statement describes.
 *
 * The evidence is brutal and it is why this card is the most expensive one: a
 * mutant that deleted a row lock from a money path left **221 of 221 tests
 * green**, and `expect(1).toBe(1)` in a new file is assertion-red and passes
 * red-check to this day.
 *
 * ── Why a catalogue rather than a mutation engine ─────────────────────────
 *
 * Off-the-shelf mutation testing mutates everything it can reach and reports a
 * score. That answers a different question (how thorough is the suite) at a
 * cost nobody pays twice, and a score is exactly the shape of number that gets
 * gamed. The question here is narrower and worth more:
 *
 *   **this statement says the money path takes a lock — does the test that
 *   cites it notice when the lock is gone?**
 *
 * So a mutant is generated from the statement's own KIND, applied to the code
 * the citing test reaches, and judged by whether THAT test — not the suite —
 * failed. One class at a time, so the report names a defect rather than a
 * percentage.
 *
 * ── The five kinds, and where they come from ──────────────────────────────
 *
 * A statement carries no kind in any of the four measured corpora: the format
 * is `- **S4 — text**` and nothing more. Adding a field to the grammar would
 * make every existing spec invalid, so the kind is read from the statement's
 * own words, and the report NAMES THE WORDS IT MATCHED. That is the whole
 * defence against mis-classification: a reader who sees `locking (matched
 * "concurrent")` on a statement about sort order can see the mistake, and
 * `mutants.vocabulary` is a config key.
 *
 * A statement whose words match nothing gets **no mutants and is reported as
 * unclassified** — not as a pass. An unmeasured statement that reads as green
 * is the defect this entire framework exists to refuse.
 *
 * ── What makes a mutant legitimate ────────────────────────────────────────
 *
 * Three rules, each of which was a wrong answer first:
 *
 *   1. **It must change something.** A replacement that produces the same text
 *      is not a mutant; it survives everything and reads as a hole in the
 *      tests.
 *   2. **It must not be in a comment.** Mutating prose changes the file and
 *      nothing else, which is a survivor by construction.
 *   3. **It must keep the file parseable.** A mutant that breaks syntax fails
 *      every test and reads as "caught" — the strongest verdict, for nothing.
 *      Every class below is syntax-preserving by construction (a comparison
 *      swapped for another, a condition replaced by `false`, a clause removed
 *      from inside a string literal), and the runner checks what it can check
 *      besides.
 */

/** The kinds the card names, in the order a reader meets them. */
export const KINDS = ['ordering', 'locking', 'boundary', 'permission', 'idempotence', 'influence'];

/**
 * What a statement has to SAY to be about each kind.
 *
 * Tight on purpose. A vague list ("then", "after", "first") matches most prose
 * in any corpus, and a statement wrongly called `locking` generates
 * lock-removal mutants on code it is not about — whose survivors are reported
 * as holes that are not there. A false negative here costs a statement nobody
 * measured, which the report says out loud; a false positive costs the
 * reader's trust, which is not recoverable.
 */
export const VOCABULARY = {
  ordering: [
    'order by', 'ordered', 'in order', 'sort order', 'sorted', 'ascending', 'descending',
    'oldest', 'newest', 'most recent', 'chronolog', 'sequence', 'fifo', 'lifo',
  ],
  locking: [
    'lock', 'locked', 'locking', 'concurrent', 'at the same time', 'simultaneous',
    'race', 'exclusive', 'serialis', 'serializ', 'atomic',
  ],
  boundary: [
    'at most', 'at least', 'no more than', 'no fewer than', 'fewer than', 'more than',
    'exactly', 'maximum', 'minimum', 'limit', 'capped', 'threshold', 'up to', 'over ',
  ],
  permission: [
    'only the', 'only its', 'only their', 'must not see', 'may not', 'cannot see',
    'forbidden', 'unauthorised', 'unauthorized', 'permission', 'owner', 'allowed to',
    'denied', '403', '401', 'other people', 'another user', 'other users',
  ],
  idempotence: [
    'idempotent', 'idempoten', 'twice', 'once', 'again', 'replay', 'duplicate',
    're-run', 'rerun', 'retry', 'repeat', 'at most once', 'exactly once',
  ],
  /**
   * The sixth kind (SG-D9): **does the output depend on this input at all?**
   *
   * The five above all mutate a MECHANISM — an `ORDER BY`, a `FOR UPDATE`, a
   * boundary, an ownership comparison, an `ON CONFLICT`. None of them produces
   * a parameter nothing reads, or a statement of pure equalities that a
   * constant satisfies, and both were reported from a real wave: a
   * `fixedStepSeconds` dead in three tunnels of four, and an `S3` of
   * equalities passed by a constant hash.
   *
   * MEASURED over 3 760 statements in four corpora before this list shipped,
   * which is the only way to choose one: this kind selects **2.4%** — the
   * tightest of the six, against `ordering`'s 3.9% and `boundary`'s 24.7% —
   * and **51 statements (1.4%) gain a kind they did not have**. Small, and the
   * reason it is small is worth more than the number: most statements describe
   * a shape or an effect, not a dependence.
   *
   * WHAT IS DELIBERATELY NOT HERE, and it is half the measurement: the
   * INDEPENDENCE claims. `regardless` (19 statements), `whatever the` (22),
   * `independent of` (10), `does not change` (15), `ignores` (8), `the same
   * for` (9) — 83 statements that say the output does NOT depend on something.
   * For those a surviving mutant is CORRECT behaviour, so including them would
   * manufacture holes that are not there, which is the one failure this
   * vocabulary rule exists to prevent. `for each` (22) is iteration, not
   * dependence, and `per ` (251) matches most prose in any corpus.
   */
  influence: [
    'depends on', 'depending on', 'derived from', 'determined by', 'proportional',
    'scales with', 'varies with', 'varies by', 'influences', 'reflects the',
    'respects the', 'honours the', 'honors the', 'configured', 'configurable',
  ],
};

/**
 * The kinds a statement is about, each with the words that said so.
 *
 * A statement may be about two things ("only the owner may cancel, and
 * cancelling twice is one cancellation") and then it gets both catalogues.
 */
export function kindsOf(text, vocabulary = VOCABULARY) {
  const lower = String(text ?? '').toLowerCase();
  const out = [];
  for (const kind of Object.keys(vocabulary)) {
    const matched = (vocabulary[kind] ?? []).filter((word) => lower.includes(String(word).toLowerCase()));
    if (matched.length > 0) out.push({ kind, matched });
  }
  return out;
}

/**
 * The catalogue.
 *
 * `in` says which part of the source a class applies to, and it matters in both
 * directions: `FOR UPDATE` lives inside a SQL string and a `>=` does not, so a
 * class that ignored the difference would mutate a comparison inside a query
 * and a lock hint inside an expression. Comments are excluded from all of them.
 *
 * `why` is the real defect each one imitates, and it is what the report prints.
 * A reader should never have to ask what a surviving mutant means.
 */
export const CATALOGUE = [
  // ── ordering ───────────────────────────────────────────────────────────
  {
    id: 'order-by-removed',
    kind: 'ordering',
    in: 'string',
    find: /\s+ORDER\s+BY\s+[^;'"`)]+/gi,
    replace: '',
    why: 'the query no longer orders its rows, so the caller gets whatever the planner returns '
      + '— which is usually insertion order in a small table and something else in a large one',
  },
  {
    id: 'order-direction-flipped',
    kind: 'ordering',
    in: 'string',
    find: /\b(ORDER\s+BY\s+[\w.", ]+?)\s+(ASC|DESC)\b/gi,
    replace: (m, head, dir) => `${head} ${/asc/i.test(dir) ? 'DESC' : 'ASC'}`,
    why: 'oldest-first and newest-first, swapped — the shape of every "the list showed the wrong '
      + 'item at the top" defect',
  },
  {
    id: 'await-removed',
    kind: 'ordering',
    in: 'code',
    find: /\bawait\s+(?=[A-Za-z_$])/g,
    replace: '',
    why: 'two steps that were sequential now overlap: the second runs before the first has '
      + 'finished, which is the ordering defect that only appears under load',
  },
  // ── locking ────────────────────────────────────────────────────────────
  {
    id: 'for-update-removed',
    kind: 'locking',
    in: 'string',
    find: /\s+FOR\s+UPDATE(\s+(?:NOWAIT|SKIP\s+LOCKED))?/gi,
    replace: '',
    why: 'THE RECORDED DEFECT: the row lock is gone, so two transactions read the same row and '
      + 'both act on it. A mutant of exactly this shape left 221 of 221 tests green',
  },
  {
    id: 'for-update-weakened',
    kind: 'locking',
    in: 'string',
    find: /\bFOR\s+UPDATE\b/gi,
    replace: 'FOR SHARE',
    why: 'the lock is still there and no longer excludes another writer — the version of the '
      + 'defect that survives a test asserting that a lock was taken',
  },
  {
    id: 'skip-locked-removed',
    kind: 'locking',
    in: 'string',
    find: /\s+SKIP\s+LOCKED\b/gi,
    replace: '',
    why: 'a worker that used to step over a locked row now blocks on it, which turns a queue '
      + 'into a serial one and a timeout into an outage',
  },
  // ── boundary ───────────────────────────────────────────────────────────
  {
    id: 'inclusive-boundary',
    kind: 'boundary',
    in: 'code',
    find: />=/g,
    replace: '>',
    why: 'the boundary value itself is now excluded — "at least N" became "more than N"',
  },
  {
    id: 'inclusive-boundary-lower',
    kind: 'boundary',
    in: 'code',
    find: /<=/g,
    replace: '<',
    why: 'the boundary value itself is now excluded — "at most N" became "fewer than N"',
  },
  {
    id: 'exclusive-boundary',
    kind: 'boundary',
    in: 'code',
    // Whitespace on both sides is REQUIRED, and that is a TypeScript lesson
    // rather than taste: `Array<string>` ends in a `>` whose neighbours are
    // letters, and `$1>=$2` turns it into `Array<string>=`, which does not
    // parse. A mutant that breaks syntax fails every test and reads as the
    // strongest verdict there is, for nothing.
    find: /([^<>=!\s])\s>\s([^=>\s])/g,
    replace: '$1 >= $2',
    why: 'the boundary value is now included — "more than N" became "at least N"',
  },
  {
    id: 'limit-off-by-one',
    kind: 'boundary',
    in: 'code',
    find: /([<>]=?\s*)(\d+)\b/g,
    replace: (m, op, n) => `${op}${Number.parseInt(n, 10) + 1}`,
    why: 'the limit is one larger: the classic off-by-one, which a test asserting the middle of '
      + 'the range cannot see',
  },
  // ── permission ─────────────────────────────────────────────────────────
  {
    id: 'guard-disabled',
    kind: 'permission',
    in: 'code',
    // A GUARD CLAUSE, not any condition: the body throws. That is what makes
    // this precise enough to ship — `if (!x)` alone matches half of every file
    // and mutating it reports nonsense.
    find: /\bif\s*\(([^()]*(?:\([^()]*\)[^()]*)*)\)\s*(\{?\s*(?:throw|return\s+[A-Za-z_$][\w$.]*\.(?:forbidden|unauthorized|unauthorised|deny)))/g,
    replace: 'if (false) $2',
    why: 'the permission check still reads, and refuses nobody. Every caller is now authorised, '
      + 'which no test notices unless it asks for the refusal itself',
  },
  {
    id: 'ownership-comparison-dropped',
    kind: 'permission',
    in: 'code',
    find: /\b(\w*(?:owner|user|account|seller|buyer)\w*)(\s*[!=]==\s*)(\w[\w$.]*)/gi,
    // Compared with ITSELF, which is permissive in both polarities: `===`
    // becomes always true and `!==` always false, and a guard written either
    // way stops refusing anybody.
    replace: '$1$2$1',
    why: 'the ownership comparison is now trivially true: a request for somebody else\'s record '
      + 'passes the same check',
  },
  // ── idempotence ────────────────────────────────────────────────────────
  {
    id: 'on-conflict-removed',
    kind: 'idempotence',
    in: 'string',
    find: /\s+ON\s+CONFLICT\s+[^;'"`)]*?DO\s+NOTHING/gi,
    replace: '',
    why: 'the second insert now raises instead of being a no-op — the replay of one event '
      + 'becomes an error, or a duplicate row where the clause was the only guard',
  },
  // ── influence ──────────────────────────────────────────────────────────
  {
    id: 'configured-value-perturbed',
    kind: 'influence',
    in: 'code',
    // THE RECORDED DEFECT, reported from wave 0: a `fixedStepSeconds` threaded
    // through and read by nothing — three tunnels of four passed every test
    // with the value dead. Changing a value is the only mutation that asks
    // "does anything read this": removing it is a syntax error, and removing
    // its USE is what the other five kinds already do.
    //
    // Two digits at least, on purpose. A `0` or a `1` is usually structural —
    // an index, a flag, a first page — and perturbing those produces mutants
    // about the shape of the code rather than about a configured value. The
    // cost is that a single-digit setting is not measured, and the report says
    // which words selected a statement so a reader can see what was asked.
    // A NAMED value, not any number. The first version matched every literal
    // of two digits or more, and `maxPerClass` then picked the first two in
    // the file — which on real code is an array index, an HTTP status or a
    // magic number with nothing to do with the statement. Measured over three
    // corpora: 1 377 sites that way against 553 named ones, and the narrow
    // form is the one whose survivors mean something. The other five classes
    // are narrow by nature (`FOR UPDATE`, `ORDER BY`); this kind had to be
    // made so.
    // Two digits or a decimal, and a NAME in front of it. Both guards were
    // measured into place: without the name it matched `xs[12]` and `code ===
    // 404`, and without the digit guard it matched `let i = 0` — a loop
    // variable, which is a structural mutation and not a configured value.
    // What is therefore not measured is a single-digit integer setting
    // (`retries = 3`), and the report prints the words that selected a
    // statement so a reader can see what was asked.
    find: /\b([a-zA-Z_$][\w$]*\s*[:=]\s*)(\d{2,}|\d+\.\d+)\b/g,
    // The width is kept: `0.02` → `0.03` rather than `0.3`. `Number('0.02') +
    // 1` is 1.02, a fiftyfold change that something unrelated is likely to
    // notice, and a mutant that is easy to kill for the wrong reason is weak
    // evidence. The last digit moves and the magnitude does not.
    replace: (m, head, value) => `${head}${value.replace(/\d$/, (d) => String((Number(d) + 1) % 10))}`,
    why: 'the configured value is no longer the one anybody chose. If every test still passes, '
      + 'nothing in the code reads it — which is a parameter that exists in the config, in the '
      + 'documentation and nowhere else',
  },
  {
    id: 'operand-dropped-from-an-expression',
    kind: 'influence',
    in: 'code',
    // The other recorded defect: a statement of pure equalities that a
    // constant satisfies. The honest regex-expressible proxy is to drop one
    // operand — `a * b` becomes `a` — which is exactly "the output no longer
    // depends on b". Multiplication and division only: `+` over strings is
    // concatenation, and dropping half a message makes a test fail for a
    // reason that has nothing to do with dependence.
    find: /\b([a-zA-Z_$][\w$.]*)\s*([*/])\s*([a-zA-Z_$][\w$.]*)\b/g,
    replace: '$1',
    why: 'one input stops reaching the result. A test that pins a single input/output pair '
      + 'cannot tell — which is how a statement made of equalities is satisfied by a constant',
  },
  {
    id: 'already-done-guard-disabled',
    kind: 'idempotence',
    in: 'code',
    // Narrowed to a condition that NAMES the idempotence question. An early
    // return is the commonest shape in any file; this one is the one that
    // means "we have already done this".
    find: /\bif\s*\(([^()]*\b\w*(?:processed|already|handled|duplicate|exists|seen|idempot)\w*\b[^()]*)\)\s*(\{?\s*return)/gi,
    replace: 'if (false) $2',
    why: 'the work now runs a second time: the guard that made a replayed event harmless is '
      + 'gone, and only a test that delivers the same event twice can tell',
  },
];

export class MutantError extends Error {}

/**
 * A repository's own classes, validated. These are the ones that name its
 * mechanisms — `runExclusiveJob(`, `forCountry(`, a tenant clause — which no
 * catalogue can guess, and they are the second tier of the same two-tier
 * adoption every other gate here ships.
 */
export function compileClasses(raw, { where = 'mutants.classes' } = {}) {
  const out = [];
  for (const entry of raw ?? []) {
    const id = String(entry?.id ?? '').trim();
    if (id === '') throw new MutantError(`${where}: every class needs an \`id\``);
    if (!KINDS.includes(entry.kind)) {
      throw new MutantError(
        `${where}[${id}]: \`kind\` must be one of ${KINDS.join(', ')} — a class whose kind is not `
        + 'a kind can never be selected by a statement',
      );
    }
    if (typeof entry.find !== 'string' || entry.find === '') {
      throw new MutantError(`${where}[${id}]: \`find\` must be a regex, as a string`);
    }
    if (typeof entry.replace !== 'string') {
      throw new MutantError(`${where}[${id}]: \`replace\` must be a string (it may be empty)`);
    }
    if (!['code', 'string', 'any'].includes(entry.in ?? 'any')) {
      throw new MutantError(`${where}[${id}]: \`in\` must be 'code', 'string' or 'any'`);
    }
    const why = String(entry.why ?? '').trim();
    if (why.length < 20) {
      throw new MutantError(
        `${where}[${id}]: \`why\` must say which real defect this imitates, in a sentence. A `
        + 'surviving mutant nobody can read is a finding nobody acts on',
      );
    }
    let re;
    try {
      re = new RegExp(entry.find, entry.find.includes('(?i)') ? 'gi' : 'g');
    } catch (err) {
      throw new MutantError(`${where}[${id}]: \`find\` is not a regex — ${err.message}`);
    }
    out.push({ id, kind: entry.kind, in: entry.in ?? 'any', find: re, replace: entry.replace, why });
  }
  return out;
}

/** The classes that apply to a statement, given its kinds. */
export function classesFor(kinds, catalogue = CATALOGUE) {
  const names = new Set(kinds.map((k) => (typeof k === 'string' ? k : k.kind)));
  return catalogue.filter((c) => names.has(c.kind));
}

/**
 * Which region of the source each character belongs to: code, a string
 * literal, or a comment.
 *
 * Hand-written because the alternative is a parser, and this framework has no
 * dependencies. It is deliberately simple and says so: a `${…}` inside a
 * template literal counts as string, so a comparison written inside one is not
 * mutated. That is a missed mutant, which the report can show; the opposite
 * error — mutating a comment — produces a survivor that does not exist.
 */
export function regions(src) {
  const text = String(src ?? '');
  const out = new Uint8Array(text.length); // 0 code · 1 string · 2 comment
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') { out[i] = 2; i += 1; }
      continue;
    }
    if (ch === '/' && next === '*') {
      out[i] = 2; out[i + 1] = 2; i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) { out[i] = 2; i += 1; }
      if (i < text.length) { out[i] = 2; out[i + 1] = 2; i += 2; }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      out[i] = 1; i += 1;
      while (i < text.length) {
        if (text[i] === '\\') { out[i] = 1; out[i + 1] = 1; i += 2; continue; }
        if (text[i] === quote) { out[i] = 1; i += 1; break; }
        // A newline ends a single- or double-quoted string: without this an
        // apostrophe in a comment-free line of prose swallows the rest of the
        // file, and every class that reads code stops matching.
        if (text[i] === '\n' && quote !== '`') break;
        out[i] = 1; i += 1;
      }
      continue;
    }
    i += 1;
  }
  return out;
}

const lineOf = (text, index) => {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i += 1) if (text[i] === '\n') line += 1;
  return line;
};

/**
 * One mutant per match, as a DESCRIPTION rather than a whole mutated file.
 *
 * The text is built later, by `applyMutant`, and only for the mutants that
 * will actually be run. MEASURED on the largest corpus: the catalogue
 * describes 495 327 mutants there, of which a per-statement cap of six runs
 * 9 027 — building the other 486 300 full file copies to throw them away was
 * most of a 155-second plan.
 *
 * The replacement is spliced at ONE index rather than replaced globally: a
 * global replace would change every occurrence, and a mutant that changes four
 * things does not say which one the test noticed.
 */
export function mutantsFor({ path, text, classes, maxPerClass = 3 }) {
  const src = String(text ?? '');
  const region = regions(src);
  const out = [];
  for (const cls of classes) {
    let made = 0;
    const re = new RegExp(cls.find.source, cls.find.flags.includes('g') ? cls.find.flags : `${cls.find.flags}g`);
    const single = new RegExp(cls.find.source, cls.find.flags.replace(/g/g, ''));
    for (const m of src.matchAll(re)) {
      if (made >= maxPerClass) break;
      const where = region[m.index] === 2 ? 'comment' : region[m.index] === 1 ? 'string' : 'code';
      // RULE 2: prose is not code. A mutated comment changes the file and
      // nothing else, which is a survivor by construction.
      if (where === 'comment') continue;
      if (cls.in !== 'any' && cls.in !== where) continue;
      const replacement = m[0].replace(single, cls.replace);
      // RULE 1: a replacement that changes nothing is not a mutant. It would
      // survive every test and read as a hole in them.
      if (replacement === m[0]) continue;
      out.push({
        classId: cls.id,
        kind: cls.kind,
        why: cls.why,
        path,
        index: m.index,
        line: lineOf(src, m.index),
        matched: m[0],
        replacement,
        before: m[0].trim().slice(0, 80),
        after: replacement.trim().slice(0, 80) || '(removed)',
      });
      made += 1;
    }
  }
  return out;
}

/** The file with this one mutant in it. */
export function applyMutant(src, m) {
  const text = String(src ?? '');
  if (text.slice(m.index, m.index + m.matched.length) !== m.matched) {
    throw new MutantError(
      `${m.path}: the text at ${m.index} is not what ${m.classId} matched, so the file changed `
      + 'between describing the mutant and planting it. Nothing was written',
    );
  }
  return text.slice(0, m.index) + m.replacement + text.slice(m.index + m.matched.length);
}

/**
 * What a run says about a mutant, in the vocabulary the runner already has.
 *
 * `classified` is `classifyRun`'s verdict for the citing test under the
 * mutant. The mapping is the mirror of red-check's question, and the three
 * distinctions are the point:
 *
 *   caught-assertion  the test FAILED AN ASSERTION. The strongest answer: the
 *                     test is about this behaviour.
 *   caught-crash      the test failed without reaching an assertion. The
 *                     mutant was noticed, by accident — something threw. Worth
 *                     less, and named differently, because a test that only
 *                     notices a crash does not pin the behaviour down.
 *   survived          the test passed with the defect in place. THE FINDING.
 *   not-measured      nothing ran, the filter selected nothing, the harness
 *                     broke, it timed out. Never a survivor and never a catch:
 *                     a run that says nothing is not evidence either way.
 */
export function verdictOf(classified, { titleSeen = true } = {}) {
  const verdict = classified?.verdict ?? null;
  if (verdict === 'assertion-red') return { verdict: 'caught-assertion', why: classified.why ?? null };
  if (verdict === 'crash-red') {
    return {
      verdict: 'caught-crash',
      why: `${classified.why ?? 'the run crashed'} — noticed, but without reaching an assertion, `
        + 'so the test pins down less than it looks',
    };
  }
  if (verdict === 'green') {
    // The same trap red-check measured, with the polarity reversed: a name
    // filter that selects NOTHING exits 0. Reading that as "the test passed
    // with the defect in place" manufactures a finding out of a typo.
    if (!titleSeen) {
      return {
        verdict: 'not-measured',
        why: 'the run passed and never mentioned the case, so the filter selected nothing. '
          + 'A filter matching nothing looks exactly like a test that did not notice',
      };
    }
    return { verdict: 'survived', why: 'the test passed with the defect in place' };
  }
  return { verdict: 'not-measured', why: classified?.why ?? 'the run could not be read' };
}

/** A statement's verdict from its mutants'. Reported, not failed — the card's
 *  third bullet — and the ORDER is what a reader needs: a statement with one
 *  survivor is more interesting than one with nine catches. */
export function summarise(mutants) {
  const by = (v) => mutants.filter((m) => m.verdict === v);
  const survived = by('survived');
  const caught = [...by('caught-assertion'), ...by('caught-crash')];
  const unmeasured = by('not-measured');
  return {
    total: mutants.length,
    survived: survived.length,
    caught: caught.length,
    caughtByAssertion: by('caught-assertion').length,
    notMeasured: unmeasured.length,
    /** NO SCORE, deliberately. A ratio is the shape of number that gets gamed,
     *  and this module's own header says so about off-the-shelf mutation
     *  testing: the answer worth having is WHICH defect nobody noticed, not
     *  what fraction. The counts are here so a reader can see the size of what
     *  was measured; the survivors are the finding. */
    nothingMeasured: mutants.length > 0 && mutants.length === unmeasured.length,
  };
}
