/**
 * yaml.mjs — the YAML subset this framework reads, and the refusals that keep
 * it honest.
 *
 * Why there is a parser here at all: the architecture model is **data in a file
 * the repository already has** (`architecture.yaml`, `module.yaml`), this
 * package has no dependencies, and `parseYamlSubset` in `front-matter.mjs`
 * reads a spec's front matter — `key: scalar`, a list of scalars, one level of
 * sub-keys. A model is a list of maps whose values are lists, which is past it.
 *
 * ── The rule that shapes everything below ─────────────────────────────────
 *
 * **Nothing is skipped.** `parseYamlSubset` ignores a line it cannot place,
 * which is right for front matter — a stray line in a spec's header is not
 * worth a refusal. It would be fatal here: a skipped `dependsOn:` reads as *a
 * module that declares no dependencies*, so an undeclared cross-module import
 * would come back as a **pass**. That is the exact shape of failure this
 * framework exists to end, so every line this parser cannot place is an error
 * carrying its line number, and the caller gets `{value: null, errors}`.
 *
 * A gate reading a model it could not parse says CANNOT VERIFY, never a pass.
 *
 * ── What is in the subset ─────────────────────────────────────────────────
 *
 *   key: scalar                     quoted or bare; a trailing `# comment` goes
 *   key: [a, b, c]                  flow list, and it may span lines
 *   key:                            block list of scalars
 *     - a
 *   key:                            block list of MAPS — the model's own shape
 *     - name: a
 *       dependsOn: [b, c]
 *   key: { a: 1, b: "x, y" }        flow map; commas inside quotes are safe
 *   key: >                          folded, and `|` literal: the indented block
 *     some prose                    is joined and kept as a string
 *   key:                            a nested block map, one level
 *     sub: scalar
 *
 * ── What is refused, and why these and not others ─────────────────────────
 *
 * - **anchors and aliases** (`&a`, `*a`): the value is somewhere else in the
 *   file, so a parser that ignored them would read a module as having no
 *   exports when it shares another's.
 * - **more than one document** (`---` after the first line): the second would
 *   be silently dropped, and which one is the model is then a guess.
 * - **a tab in the indentation**: YAML forbids it, and editors render it as
 *   whatever width, so the nesting a human sees is not the nesting a parser
 *   computes.
 * - **anything else this cannot place**, by line number, with the text.
 *
 * Deep nesting past what is listed above is refused rather than flattened. The
 * subset is meant to be enough for a model and no more; a repository whose file
 * needs more writes the model as `.json`, which has no subset.
 */

export class YamlError extends Error {}

/**
 * @returns {{value: object|null, errors: Array<{line: number, message: string}>}}
 *   `value` is `null` whenever `errors` is non-empty. There is no partial
 *   answer: half a model is the thing that turns a refusal into a pass.
 */
export function parseModelYaml(text) {
  const errors = [];
  const push = (line, message) => errors.push({ line, message });
  const raw = String(text ?? '');

  // ── line preparation: comments off, continuations joined ────────────────
  const lines = [];
  const src = raw.split('\n');
  // Inside a folded (`>`) or literal (`|`) block the content is RAW TEXT:
  // quotes, `#` and `&` mean nothing there. MEASURED on the base copy's own
  // model — `mapping between an operator's player id and ours.` inside a
  // `purpose: >` block opened a quote that never closed, and the whole file was
  // refused for a reason that was about this parser. A `#` in such prose would
  // have been cut as a comment and an `&` read as an anchor, so this one fix
  // closes three false refusals.
  let blockAt = null;
  for (let i = 0; i < src.length; i += 1) {
    const lineNo = i + 1;
    let line = src[i];

    if (blockAt !== null) {
      const indentHere = line.length - line.trimStart().length;
      if (line.trim() === '' || indentHere > blockAt) {
        if (line.trim() !== '') lines.push({ no: lineNo, indent: indentHere, text: line.trim(), raw: true });
        continue;
      }
      blockAt = null;
    }

    if (/^\s*#/.test(line) || line.trim() === '') continue;
    if (/^---\s*$/.test(line) && lines.length > 0) {
      push(lineNo, 'a second YAML document starts here. Which one is the model would be a guess, '
        + 'so this is refused rather than resolved.');
      continue;
    }
    if (/^---\s*$/.test(line) || /^\.\.\.\s*$/.test(line)) continue;
    if (/^\t| \t/.test(line.slice(0, line.length - line.trimStart().length + 1))
      && /^[ \t]*\t/.test(line)) {
      push(lineNo, 'the indentation contains a TAB. YAML forbids it, and an editor renders it as '
        + 'whatever width it likes — so the nesting you see is not the nesting a parser computes.');
      continue;
    }
    if (/(^|\s)[&*][A-Za-z0-9_-]+/.test(stripStrings(line))) {
      push(lineNo, 'an anchor or alias (`&name` / `*name`) puts the value somewhere else in the '
        + 'file. A parser that ignored it would read this key as empty while it holds another '
        + "key's content, so it is refused.");
      continue;
    }

    line = stripComment(line);
    if (line.trim() === '') continue;

    // A flow collection may span lines. Join until it closes, so everything
    // below sees one line per logical entry.
    const indent = line.length - line.trimStart().length;
    let joined = line;
    let startedAt = lineNo;
    while (unclosed(joined) !== null) {
      const open = unclosed(joined);
      i += 1;
      if (i >= src.length) {
        push(startedAt, `an unclosed \`${open}\` — the `
          + `${open === '[' || open === '{' ? 'flow collection' : 'quoted value'} that opens here `
          + 'never closes.');
        joined = null;
        break;
      }
      // Inside an open QUOTE a `#` is part of the string, so the comment
      // stripper must not run on the continuation.
      const next = open === '[' || open === '{' ? stripComment(src[i]) : src[i];
      if (next.trim() !== '') joined += ` ${next.trim()}`;
    }
    if (joined === null) continue;
    lines.push({ no: startedAt, indent, text: joined.trim() });
    // A `key: >` or `key: |` opens a raw block, and everything more indented
    // than this key belongs to it.
    if (/:\s*[>|][-+]?\s*$/.test(joined)) blockAt = indent;
  }

  if (errors.length > 0) return { value: null, errors };

  const { value } = block(lines, 0, 0, lines.length, push, 0);
  return errors.length > 0 ? { value: null, errors } : { value, errors };
}

/**
 * `key:` or `"key with: a colon":` — the quoted form is not decoration. A key
 * that contains a colon MUST be quoted in YAML, and the largest repository's
 * model uses it for its lint tags (`"type:app": [...]`). The parser refused the
 * file over it, correctly and uselessly, until this existed.
 */
const KEY = /^(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_.$@/-]+))\s*:(?:\s+(.*))?$/;

/** `{key, value}` from a `key: value` line, or `null`. One place, because the
 *  groups above are easy to read off in the wrong order. */
function splitKey(text) {
  const m = KEY.exec(text);
  if (m === null) return null;
  return { key: m[1] ?? m[2] ?? m[3], value: m[4] };
}
const MAX_DEPTH = 6;

/**
 * One block at one indentation, from `from` to `to`. Returns a map, or a list
 * when the block's first entry is `- `.
 */
function block(lines, indent, from, to, push, depth) {
  if (depth > MAX_DEPTH) {
    push(lines[from]?.no ?? 1, `nesting deeper than ${MAX_DEPTH} levels is past the subset this `
      + 'reads. A model does not need it; write the file as `.json` if your data does.');
    return { value: null };
  }
  const own = [];
  for (let i = from; i < to; i += 1) {
    if (lines[i].indent === indent) own.push(i);
    else if (lines[i].indent < indent) break;
  }
  if (own.length === 0) return { value: {} };

  if (lines[own[0]].text.startsWith('- ')) {
    const out = [];
    for (let k = 0; k < own.length; k += 1) {
      const at = own[k];
      const end = k + 1 < own.length ? own[k + 1] : to;
      const head = lines[at].text.slice(2).trim();
      const nested = at + 1 < end ? lines[at + 1].indent : indent;
      const kv = splitKey(head);
      if (kv && at + 1 < end && nested > indent) {
        // `- name: a` followed by more indented keys: one map per item, which
        // is the model's own shape.
        const item = {};
        assign(item, kv.key, kv.value ?? '', lines[at].no, push);
        const rest = block(lines, nested, at + 1, end, push, depth + 1);
        if (rest.value !== null && !Array.isArray(rest.value)) Object.assign(item, rest.value);
        out.push(item);
      } else if (kv && at + 1 >= end) {
        const item = {};
        assign(item, kv.key, kv.value ?? '', lines[at].no, push);
        out.push(item);
      } else if (head === '') {
        const rest = block(lines, nested, at + 1, end, push, depth + 1);
        out.push(rest.value);
      } else {
        out.push(scalar(head, lines[at].no, push));
      }
    }
    return { value: out };
  }

  const out = {};
  for (let k = 0; k < own.length; k += 1) {
    const at = own[k];
    const end = k + 1 < own.length ? own[k + 1] : to;
    const m = splitKey(lines[at].text);
    if (!m) {
      push(lines[at].no, `this line is not \`key: value\`, a \`- item\`, or part of a flow `
        + `collection, and nothing here can place it: ${JSON.stringify(lines[at].text.slice(0, 60))}`);
      continue;
    }
    const inline = (m.value ?? '').trim();
    const hasBlock = at + 1 < end && lines[at + 1].indent > indent;

    if (inline === '>' || inline === '|' || inline === '>-' || inline === '|-') {
      // A folded or literal scalar: the indented block is prose. Joined and
      // kept, because a gate that checked it would be checking prose, and
      // dropping it would make the key look absent.
      const body = [];
      for (let j = at + 1; j < end; j += 1) body.push(lines[j].text);
      out[m.key] = body.join(inline.startsWith('|') ? '\n' : ' ');
      continue;
    }
    if (inline !== '' && hasBlock) {
      push(lines[at].no, `\`${m.key}\` has a value on its own line AND an indented block under it. `
        + 'One of the two is a mistake and nothing here can tell which.');
      continue;
    }
    if (inline !== '') {
      assign(out, m.key, inline, lines[at].no, push);
      continue;
    }
    if (!hasBlock) {
      // `key:` with nothing under it. Empty, and that is a real value — an
      // empty `dependsOn:` means "declares none", which is different from a
      // key nobody wrote.
      out[m.key] = [];
      continue;
    }
    // `key:` whose value is a flow collection beginning on the NEXT line —
    //
    //   tables:
    //     [ book, edition, author ]
    //
    // which is how the largest repository's passports are actually written. The
    // line joiner has already made it one entry; without this it landed in
    // `block` as a line that is neither `key: value` nor `- item` and was
    // refused. Found by running this parser against that file rather than by
    // reading the spec.
    const inner = [];
    for (let j = at + 1; j < end; j += 1) {
      if (lines[j].indent === lines[at + 1].indent) inner.push(j);
    }
    if (inner.length === 1 && inner[0] === at + 1
      && /^[[{]/.test(lines[at + 1].text) && end === at + 2) {
      out[m.key] = scalar(lines[at + 1].text, lines[at + 1].no, push);
      continue;
    }
    const rest = block(lines, lines[at + 1].indent, at + 1, end, push, depth + 1);
    out[m.key] = rest.value;
  }
  return { value: out };
}

function assign(target, key, rawValue, lineNo, push) {
  target[key] = scalar(rawValue, lineNo, push);
}

/** A scalar, a flow list, or a flow map. */
function scalar(text, lineNo, push) {
  const t = text.trim();
  if (t === '') return '';
  if (t.startsWith('[') && t.endsWith(']')) {
    return splitFlow(t.slice(1, -1)).map((x) => scalar(x, lineNo, push));
  }
  if (t.startsWith('{') && t.endsWith('}')) {
    const out = {};
    for (const pair of splitFlow(t.slice(1, -1))) {
      const cut = pair.indexOf(':');
      if (cut <= 0) {
        push(lineNo, `\`${pair.slice(0, 40)}\` inside a flow map is not \`key: value\``);
        continue;
      }
      out[pair.slice(0, cut).trim()] = scalar(pair.slice(cut + 1), lineNo, push);
    }
    return out;
  }
  if ((t.startsWith('"') && t.endsWith('"') && t.length > 1)
    || (t.startsWith("'") && t.endsWith("'") && t.length > 1)) {
    return t.slice(1, -1);
  }
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (t === 'null' || t === '~') return null;
  if (/^-?\d+$/.test(t)) return Number(t);
  return t;
}

/** Split a flow collection's body on commas **outside quotes**. A table name
 *  with a comma in it is rare; a purpose string with one is not. */
function splitFlow(body) {
  const out = [];
  let depth = 0;
  let quote = null;
  let current = '';
  for (const ch of body) {
    if (quote !== null) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; current += ch; continue; }
    if (ch === '[' || ch === '{') depth += 1;
    if (ch === ']' || ch === '}') depth -= 1;
    if (ch === ',' && depth === 0) { out.push(current.trim()); current = ''; continue; }
    current += ch;
  }
  if (current.trim() !== '') out.push(current.trim());
  return out.filter((x) => x !== '');
}

/**
 * What is still open at the end of this text, or `null`: a flow collection, or
 * a quote.
 *
 * The quote case is a **multi-line quoted scalar**, which YAML folds:
 *
 *   Book: "book cards + similar-books composition (ACME-215); add-a-book
 *     modal + client ISBN validation (ACME-501)"
 *
 * The third construct a real model file turned out to use that reading the
 * grammar had not suggested. Without it the continuation line arrived as its
 * own entry, and the key above it looked like one with both an inline value and
 * an indented block — which this refuses. A correct file, refused for a reason
 * that was about the parser.
 */
function unclosed(text) {
  let square = 0;
  let curly = 0;
  let quote = null;
  for (const ch of text) {
    if (quote !== null) { if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '[') square += 1;
    if (ch === ']') square -= 1;
    if (ch === '{') curly += 1;
    if (ch === '}') curly -= 1;
  }
  if (quote !== null) return quote;
  if (square > 0) return '[';
  if (curly > 0) return '{';
  return null;
}

/** A trailing `# comment`, but not a `#` inside quotes. */
function stripComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote !== null) { if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i).replace(/\s+$/, '');
  }
  return line.replace(/\s+$/, '');
}

/** The line with quoted runs blanked, for patterns that must not match inside
 *  a string — an `&` in a purpose sentence is not an anchor. */
function stripStrings(line) {
  let quote = null;
  let out = '';
  for (const ch of line) {
    if (quote !== null) { out += ' '; if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'") { quote = ch; out += ' '; continue; }
    out += ch;
  }
  return out;
}

/**
 * The model from a file's text, by extension. `.json` has no subset and is
 * always read; `.yaml`/`.yml` go through the subset above.
 */
export function parseModel(text, { path = 'model' } = {}) {
  if (/\.json$/i.test(path)) {
    try {
      return { value: JSON.parse(text), errors: [] };
    } catch (err) {
      return { value: null, errors: [{ line: 1, message: `not valid JSON — ${err.message}` }] };
    }
  }
  return parseModelYaml(text);
}
