/**
 * test-cases.mjs — listing the cases inside a test file, from its TEXT.
 *
 * Why not the runner's own collection: collection is an import. On the base
 * revision the implementation does not exist yet, the import throws `Cannot
 * find module …`, and the listing is empty — measured in two of the source
 * repositories. An enumerator that returns zero on the base turns "a test was
 * added" into "there is nothing to make red" and greens the gate it was meant
 * to block.
 *
 * Why not a parser: a gate never parses the language it judges. This is a token
 * scan — comments, string literals, template substitutions and regex literals
 * are MASKED, and the mask is what `codeOnly` returns. Nothing here knows what
 * a type is, and the scanner survives syntax it has never seen.
 *
 * ── The honest-unknown contract ─────────────────────────────────────────────
 *
 * A case whose name is not a literal in the source is NOT enumerated. It lands
 * in `unresolved` with a reason, `count` becomes `null`, and every caller must
 * read that as CANNOT VERIFY for the file — never as "no cases" and never as
 * "the count is fine". A count that cannot be derived is printed, not swallowed.
 *
 * What makes a file non-enumerable, and why each one has to:
 *
 *   `.each` / `.for`   one call site becomes N cases, named by the runner's own
 *                      formatter from the table rows. Reproducing that means
 *                      reimplementing the formatter; the multiplicity is
 *                      honestly unknown.
 *   a computed name    a template literal with a substitution, a variable, a
 *                      concatenation: resolved at runtime, absent from the text.
 *   an unknown modifier  `test.extend({…})` and anything else nobody listed.
 *                      Its cases would otherwise be invisible, and an
 *                      UNDERCOUNT is the one direction a gate must never fail
 *                      in.
 *   a watched head     `suite(`, `bench(`, `context(`, `fdescribe(` — real
 *                      heads in some runners and undefined identifiers in
 *                      others, where the file throws at module scope and
 *                      yields a collection failure rather than cases. Declare
 *                      the ones your runner defines in `testCases.suiteHeads`
 *                      / `testHeads`; until then they are reported, never
 *                      counted.
 *   an enclosure       a case generated inside a loop or a callback, even when
 *                      its name is a literal: the multiplicity is unknown. The
 *                      enclosure test over-approximates on purpose.
 *
 * KNOWN LIMIT, stated rather than discovered later: a plain alias (`const t =
 * it;`) is invisible to a token scan and would undercount silently. That is
 * why a spec test is required to use the declared call heads, and why this
 * sentence is here.
 *
 * ── Two identifiers per case ────────────────────────────────────────────────
 *
 *   name — every suite title and the case title joined by ' > ', which is what
 *          a JUnit reporter writes as the testcase name.
 *   key  — `<innermost suite>::<case>`, for diffing. The key deliberately cuts
 *          the OUTER suites, so renaming an outer `describe` does not make
 *          every nested case look new. That rule is a direct port of the Unity
 *          copy's `caseMethodKey`, which cuts the namespace on purpose.
 */

/** Heads a case diff reads. The default three are the ones every JavaScript
 *  runner in the four measured repositories defines; everything else is
 *  watched rather than assumed, because a head that exists in one runner is an
 *  undefined identifier in another. */
export const DEFAULT_SUITE_HEADS = ['describe', 'test.describe'];
export const DEFAULT_TEST_HEADS = ['it', 'test'];
export const DEFAULT_WATCH_HEADS = [
  'suite', 'bench', 'context', 'specify',
  'fdescribe', 'xdescribe', 'fit', 'xit', 'xtest',
];

/** Modifiers that leave ONE case with a name still in the text. */
export const KNOWN_MODIFIERS = new Set([
  'only', 'skip', 'todo', 'failing', 'fails', 'concurrent', 'sequential', 'serial',
  'parallel', 'shuffle', 'if',
]);

/** Modifiers that make the count unknowable. */
export const MULTIPLYING_MODIFIERS = new Set(['each', 'for']);

/** The three that mean a committed test does not run. */
export const INERT_MODIFIERS = new Set(['only', 'skip', 'todo']);

/**
 * Members of a head that declare a HOOK or a fixture rather than a case:
 * `test.beforeAll(…)`, `test.use({…})`, `test.step(…)`. They are skipped, not
 * counted and not a defect — MEASURED: read as unknown modifiers they made 164
 * files in one corpus non-enumerable for declaring an ordinary hook.
 *
 * `extend` is deliberately NOT here. `test.extend({…})` RENAMES the head, and a
 * renamed head's cases are invisible to a token scan: it stays an unknown
 * modifier so the file reads CANNOT VERIFY rather than undercounting.
 */
const HOOK_MEMBERS = new Set([
  'beforeAll', 'beforeEach', 'afterAll', 'afterEach',
  'use', 'step', 'slow', 'setTimeout', 'info', 'fixme', 'configure',
]);

/** Callback-taking methods whose body may generate cases. */
const CALLBACK_METHODS = new Set(['forEach', 'map', 'flatMap', 'filter', 'reduce']);

/**
 * Character predicates on code points rather than regexes.
 *
 * Not a micro-optimisation: with `/\s/.test(ch)` and `/[A-Za-z0-9_$]/.test(ch)`
 * called once per character, the scan of the largest corpus took 2.36 s for
 * 12.7 MB — and that is the cost of test-guard's inert rule, which reads every
 * tracked test file. A gate whose cost is seconds is a gate somebody takes out
 * of the pre-push hook. Measured after: see docs/ci.md.
 *
 * `isSpace` covers the ASCII whitespace plus NBSP and the byte-order mark. It
 * is NOT every code point `/\s/` matches; an exotic separator inside a case
 * name therefore reads as a computed name, which is the fail-closed direction.
 */
const isIdentStart = (c) => (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || c === 95 || c === 36;
const isIdent = (c) => (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c === 95 || c === 36;
const isSpace = (c) => c === 32 || (c >= 9 && c <= 13) || c === 0xa0 || c === 0xfeff;

const IDENT = /[A-Za-z0-9_$]/;
/** After one of these, a `/` opens a regex rather than dividing. */
const REGEX_PRECEDERS = new Set(['(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '~', '^', '<', '>', '\n']);
const REGEX_KEYWORDS = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'case', 'do', 'else', 'yield', 'await']);

/**
 * The source with every comment, string, template substitution and regex
 * literal replaced by spaces — same length, same line breaks, so an index into
 * the mask is an index into the source.
 *
 * @returns {{ code: string, unparsable: Array<{line:number, reason:string}> }}
 */
export function codeOnly(source) {
  const n = source.length;
  // A char array joined at the end, rather than string concatenation: V8's
  // rope strings make `+=` fast but the mask is read by index afterwards, and
  // flattening a 12 MB rope on first index costs more than the join.
  const out = new Array(n);
  const unparsable = [];
  let i = 0;
  let line = 1;
  // A template literal can hold a substitution that holds a template literal.
  const templates = [];
  let lastSignificant = '\n';
  let beforeSignificant = '\n';
  let lastWord = '';

  const keep = (ch) => { out[i] = ch; };
  const blank = (ch) => { out[i] = ch === '\n' ? '\n' : ' '; };

  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '\n') line += 1;

    // INSIDE A TEMPLATE LITERAL'S TEXT — checked before everything else.
    //
    // MEASURED, and it is why this block is first: with the quote cases above
    // it, the apostrophe in `the squatter's token ${x}` opened a string state
    // and 107 files in one corpus reported "unterminated ' string" and became
    // CANNOT VERIFY. Template text is not code; nothing in it is.
    const tpl = templates.length > 0 && !templates[templates.length - 1].inSubstitution
      ? templates[templates.length - 1] : null;
    if (tpl !== null) {
      if (ch === '\\') {
        blank(ch); i += 1;
        if (i < n) { if (source[i] === '\n') line += 1; blank(source[i]); i += 1; }
        continue;
      }
      if (ch === '`') {
        templates.pop(); blank(ch); i += 1;
        beforeSignificant = lastSignificant; lastSignificant = 'x';
        continue;
      }
      if (ch === '$' && next === '{') {
        tpl.inSubstitution = true;
        tpl.braceDepth = 0;
        blank(ch); i += 1; blank(source[i]); i += 1;
        continue;
      }
      blank(ch); i += 1;
      continue;
    }

    // line comment
    if (ch === '/' && next === '/') {
      while (i < n && source[i] !== '\n') { blank(source[i]); i += 1; }
      continue;
    }
    // block comment
    if (ch === '/' && next === '*') {
      const startLine = line;
      let closed = false;
      while (i < n) {
        if (source[i] === '\n') line += 1;
        if (source[i] === '*' && source[i + 1] === '/') {
          blank(source[i]); i += 1; blank(source[i]); i += 1; closed = true; break;
        }
        blank(source[i]); i += 1;
      }
      if (!closed) unparsable.push({ line: startLine, reason: 'unterminated block comment' });
      continue;
    }
    // quoted strings
    if (ch === "'" || ch === '"') {
      const quote = ch;
      const startLine = line;
      blank(ch); i += 1;
      let closed = false;
      while (i < n) {
        if (source[i] === '\\') { blank(source[i]); i += 1; if (i < n) { if (source[i] === '\n') line += 1; blank(source[i]); i += 1; } continue; }
        if (source[i] === quote) { blank(source[i]); i += 1; closed = true; break; }
        if (source[i] === '\n') { line += 1; break; } // a bare newline ends it: not a legal string
        blank(source[i]); i += 1;
      }
      if (!closed) unparsable.push({ line: startLine, reason: `unterminated ${quote} string` });
      beforeSignificant = lastSignificant; lastSignificant = 'x';
      continue;
    }
    // A new template literal opens here. Inside one, see the block ABOVE the
    // comment and string cases: its text is not code, and that order is the
    // whole fix for an apostrophe in template text.
    if (ch === '`') {
      templates.push({ inSubstitution: false, braceDepth: 0, line });
      blank(ch); i += 1;
      continue;
    }
    // regex literal
    if (ch === '/' && opensRegex(lastSignificant, beforeSignificant, lastWord)) {
      const startLine = line;
      blank(ch); i += 1;
      let inClass = false;
      let closed = false;
      while (i < n) {
        const c = source[i];
        if (c === '\n') { line += 1; break; }
        if (c === '\\') { blank(c); i += 1; if (i < n) { blank(source[i]); i += 1; } continue; }
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) { blank(c); i += 1; closed = true; break; }
        blank(c); i += 1;
      }
      if (!closed) unparsable.push({ line: startLine, reason: 'unterminated regex literal' });
      while (i < n && isIdent(source.charCodeAt(i))) { blank(source[i]); i += 1; } // flags
      beforeSignificant = lastSignificant; lastSignificant = 'x';
      continue;
    }
    // ordinary code
    keep(ch);
    const sub = templates.length > 0 && templates[templates.length - 1].inSubstitution
      ? templates[templates.length - 1] : null;
    if (sub !== null) {
      // An object literal inside a substitution has braces of its own; closing
      // the substitution on the first `}` would hand the rest of the literal's
      // text to the code scanner.
      if (ch === '{') sub.braceDepth += 1;
      else if (ch === '}') {
        if (sub.braceDepth > 0) sub.braceDepth -= 1;
        else sub.inSubstitution = false;
      }
    }
    if (!isSpace(source.charCodeAt(i))) {
      beforeSignificant = lastSignificant;
      lastSignificant = ch;
      lastWord = isIdent(source.charCodeAt(i)) ? lastWord + ch : '';
    } else if (ch === '\n') {
      lastSignificant = '\n';
      lastWord = '';
    } else {
      lastWord = '';
    }
    i += 1;
  }
  for (const t of templates) unparsable.push({ line: t.line, reason: 'unterminated template literal' });
  return { code: out.join(''), unparsable };
}

function opensRegex(lastSignificant, beforeThat, lastWord) {
  if (REGEX_KEYWORDS.has(lastWord)) return true;
  // A POSTFIX `!` is TypeScript's non-null assertion, so what follows is
  // division: `meta.width! / meta.height!`. A PREFIX `!` negates, so what
  // follows can be a regex: `!/\.ts$/.test(f)`. The character before the `!`
  // tells them apart, and without this the scanner reported an unterminated
  // regex literal and failed the file closed.
  if (lastSignificant === '!') {
    return !(IDENT.test(beforeThat) || beforeThat === ')' || beforeThat === ']');
  }
  return REGEX_PRECEDERS.has(lastSignificant);
}

/**
 * Every case in one file.
 *
 * @param {string} source the file's text
 * @param {{suiteHeads?:string[], testHeads?:string[], watchHeads?:string[]}} [opts]
 */
export function listCases(source, opts = {}) {
  const suiteHeads = new Set(opts.suiteHeads ?? DEFAULT_SUITE_HEADS);
  const testHeads = new Set(opts.testHeads ?? DEFAULT_TEST_HEADS);
  const watchHeads = new Set((opts.watchHeads ?? DEFAULT_WATCH_HEADS).filter(
    (h) => !suiteHeads.has(h) && !testHeads.has(h),
  ));

  const { code, unparsable } = codeOnly(source);
  const cases = [];
  const unresolved = [];
  const foreign = [];
  const suites = [];        // { name, closeDepth }
  const enclosures = [];    // { closeDepth, kind }
  let depth = 0;            // bracket depth, all three kinds
  let pendingLoopBody = false;

  const lineAt = lineCounter(source);

  let i = 0;
  while (i < code.length) {
    const ch = code[i];
    if (ch === '(' || ch === '[' || ch === '{') {
      depth += 1;
      if (pendingLoopBody && ch === '{') {
        enclosures.push({ closeDepth: depth, kind: 'loop' });
        pendingLoopBody = false;
      }
      i += 1;
      continue;
    }
    if (ch === ')' || ch === ']' || ch === '}') {
      while (suites.length > 0 && suites[suites.length - 1].closeDepth >= depth) suites.pop();
      while (enclosures.length > 0 && enclosures[enclosures.length - 1].closeDepth >= depth) enclosures.pop();
      depth -= 1;
      i += 1;
      continue;
    }
    const cc = code.charCodeAt(i);
    if (!isIdentStart(cc) || (i > 0 && isIdent(code.charCodeAt(i - 1)))) { i += 1; continue; }
    // An identifier reached THROUGH A DOT is a member call, never a head. A
    // dotted head is resolved forward from its base identifier below, so
    // nothing is lost — and `/\.ts$/.test(entry)` stops being read as a case
    // called `test` whose name is not a literal. MEASURED: that one mistake
    // accounted for most of 734 "the name is not a literal" findings in one
    // corpus, every one of them a regex match in a helper.
    //
    // One member matters anyway: a callback-taking method ENCLOSES whatever is
    // inside it, and its receiver is often not an identifier at all
    // (`['lt', 'en'].forEach(…)`), so this is the only place that sees it. The
    // member-skip rule above had silently disabled the enclosure test.
    if (previousSignificant(code, i) === '.') {
      let e = i;
      while (e < code.length && isIdent(code.charCodeAt(e))) e += 1;
      const member = code.slice(i, e);
      const openAt = skipSpace(code, e);
      if (CALLBACK_METHODS.has(member) && code[openAt] === '(') {
        depth += 1;
        enclosures.push({ closeDepth: depth, kind: 'callback' });
        i = openAt + 1;
        continue;
      }
      i = e;
      continue;
    }

    // an identifier, possibly dotted, possibly a call
    let j = i;
    while (j < code.length && isIdent(code.charCodeAt(j))) j += 1;
    const word = code.slice(i, j);

    if (word === 'for' || word === 'while') {
      // `for (…) { … }` — the body may generate cases
      let k = skipSpace(code, j);
      if (code[k] === '(') {
        const close = matchBracket(code, k);
        if (close !== -1) { pendingLoopBody = true; i = close + 1; continue; }
      }
      i = j;
      continue;
    }

    const chain = [];
    let k = j;
    for (;;) {
      const at = skipSpace(code, k);
      if (code[at] !== '.') break;
      const m = skipSpace(code, at + 1);
      if (m >= code.length || !isIdentStart(code.charCodeAt(m))) break;
      let e = m;
      while (e < code.length && isIdent(code.charCodeAt(e))) e += 1;
      chain.push(code.slice(m, e));
      k = e;
    }
    const open = skipSpace(code, k);
    if (code[open] !== '(') { i = j; continue; }

    // The LONGEST declared head wins: Playwright's suite head is `test.describe`
    // and its case head is `test`, so reading only the first identifier turns
    // every `test.describe(` into "unknown modifier `.describe`" — 662 of them
    // in one measured corpus.
    let head = null;
    let modifiers = chain;
    for (let take = chain.length; take >= 0; take -= 1) {
      const candidate = [word, ...chain.slice(0, take)].join('.');
      if (suiteHeads.has(candidate) || testHeads.has(candidate) || watchHeads.has(candidate)) {
        head = candidate;
        modifiers = chain.slice(take);
        break;
      }
    }
    if (head === null) { i = open; continue; }

    const isSuite = suiteHeads.has(head);
    const isTest = testHeads.has(head);
    const isWatched = watchHeads.has(head);

    const line = lineAt(i);
    if (isWatched) {
      // A WATCHED head is an identifier whose role nobody declared, so it only
      // matters when it is called directly. `context.newPage()` and
      // `context.get(…)` are member calls on a Playwright or Nest object that
      // merely shares a name with a mocha suite head — 74 of them in one
      // corpus, every one a false CANNOT VERIFY.
      //
      // A DECLARED head with an unknown member is the opposite case and is
      // handled below: `test.extend({…})` renames the head, so it must fail
      // closed rather than be skipped.
      const runnerish = modifiers.length === 0
        || KNOWN_MODIFIERS.has(modifiers[0]) || MULTIPLYING_MODIFIERS.has(modifiers[0]);
      if (runnerish) foreign.push({ line, head });
      i = open;
      continue;
    }
    // A hook or a fixture declaration on a head: not a case, not a defect.
    if (modifiers.length > 0 && HOOK_MEMBERS.has(modifiers[0])) { i = open; continue; }

    const chainText = modifiers.length > 0 ? `${head}.${modifiers.join('.')}` : head;
    const bad = modifiers.find((m) => !KNOWN_MODIFIERS.has(m) && !MULTIPLYING_MODIFIERS.has(m));
    const multiplying = modifiers.find((m) => MULTIPLYING_MODIFIERS.has(m));
    const name = literalArgument(source, code, open);

    if (bad !== undefined) {
      unresolved.push({ line, head: chainText, reason: `unknown modifier \`.${bad}\`` });
    } else if (multiplying !== undefined) {
      unresolved.push({ line, head: chainText, reason: `\`.${multiplying}\` generates one case per row, named by the runner` });
    } else if (name === null) {
      unresolved.push({ line, head: chainText, reason: 'the name is not a literal in the source' });
    } else if (enclosures.length > 0) {
      unresolved.push({ line, head: chainText, reason: `inside a ${enclosures[enclosures.length - 1].kind}, so the multiplicity is unknown` });
    } else if (isSuite) {
      depth += 1;
      suites.push({ name, closeDepth: depth });
      i = open + 1;
      continue;
    } else {
      const inert = modifiers.find((m) => INERT_MODIFIERS.has(m)) ?? null;
      cases.push({
        name: [...suites.map((s) => s.name), name].join(' > '),
        title: name,
        key: caseKey(suites.map((s) => s.name), name),
        suites: suites.map((s) => s.name),
        line,
        head,
        modifiers: [...modifiers],
        inert,
      });
    }
    i = open;
  }

  const enumerable = unresolved.length === 0 && foreign.length === 0 && unparsable.length === 0;
  return {
    enumerable,
    cases,
    unresolved,
    foreign,
    unparsable,
    count: enumerable ? cases.length : null,
    /** `.only` / `.skip` / `.todo` found on a case whose name IS in the text.
     *  Reported even when the file is not enumerable: an inert case is a fact
     *  about the text, not about the count. */
    inert: cases.filter((c) => c.inert !== null),
  };
}

/** `<innermost suite>::<case>` — the outer suites are cut on purpose. */
export function caseKey(suites, name) {
  const inner = suites.length > 0 ? suites[suites.length - 1] : '';
  return `${inner}::${name}`;
}

/**
 * Two listings, compared by key.
 *
 * `comparable` is false when either side was not enumerable: the caller must
 * then read CANNOT VERIFY, because "no cases found" and "cases we could not
 * name" are the same empty list and must never be the same verdict.
 */
export function caseDiff(before, after) {
  const comparable = before.enumerable && after.enumerable;
  const byKey = (l) => new Map(l.cases.map((c) => [c.key, c]));
  const a = byKey(before);
  const b = byKey(after);
  const added = [...b.values()].filter((c) => !a.has(c.key));
  const removed = [...a.values()].filter((c) => !b.has(c.key));
  const kept = [...b.values()].filter((c) => a.has(c.key));
  return {
    comparable,
    added,
    removed,
    kept,
    /** A case that is in both listings but whose line moved: not a change of
     *  the case, and the reason a diff of keys is not a diff of text. */
    moved: kept.filter((c) => a.get(c.key).line !== c.line),
    nowInert: kept.filter((c) => c.inert !== null && a.get(c.key).inert === null),
  };
}

/** The last non-whitespace character of `code` before `at`, or '\n'. */
function previousSignificant(code, at) {
  for (let i = at - 1; i >= 0; i -= 1) {
    if (!isSpace(code.charCodeAt(i))) return code[i];
  }
  return '\n';
}

function skipSpace(s, at) {
  let i = at;
  while (i < s.length && isSpace(s.charCodeAt(i))) i += 1;
  return i;
}

function matchBracket(s, at) {
  const open = s[at];
  const close = open === '(' ? ')' : open === '[' ? ']' : '}';
  let d = 0;
  for (let i = at; i < s.length; i += 1) {
    if (s[i] === open) d += 1;
    else if (s[i] === close) { d -= 1; if (d === 0) return i; }
  }
  return -1;
}

/**
 * The first argument of the call opening at `open`, when it is a plain string
 * or a template literal with no substitution. `null` for anything else — a
 * variable, a concatenation, a computed template.
 *
 * Read from the SOURCE at offsets the MASK proved are a literal: the mask
 * blanked the literal's body, so an unmasked body here would mean the scanner
 * and the reader disagree about where code is.
 */
function literalArgument(source, code, open) {
  // In the MASK the quote and the whole body are spaces, so skipping whitespace
  // there walks past the literal to the comma. The opening quote has to be
  // found in the source. A comment between `(` and the name therefore reads as
  // a computed name — unresolved, which is the safe direction.
  const at = skipSpace(source, open + 1);
  const quote = source[at];
  if (quote !== "'" && quote !== '"' && quote !== '`') return null;
  let i = at + 1;
  let value = '';
  while (i < source.length) {
    const ch = source[i];
    if (ch === '\\') {
      value += unescape(source[i + 1]);
      i += 2;
      continue;
    }
    if (ch === quote) {
      // whatever follows must end the argument, or the name is computed
      const after = skipSpace(code, i + 1);
      return code[after] === ',' || code[after] === ')' ? value : null;
    }
    if (quote === '`' && ch === '$' && source[i + 1] === '{') return null;
    if (quote !== '`' && ch === '\n') return null;
    value += ch;
    i += 1;
  }
  return null;
}

const ESCAPES = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' };
const unescape = (ch) => (ch === undefined ? '' : (ESCAPES[ch] ?? ch));

function lineCounter(source) {
  const starts = [0];
  for (let i = 0; i < source.length; i += 1) if (source[i] === '\n') starts.push(i + 1);
  return (index) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= index) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}
