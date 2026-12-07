/**
 * front-matter.mjs — the two primitives every gate needs before it can read a
 * spec: where the front matter ends, and what the handful of keys in it say.
 *
 * Deliberately NOT a YAML parser. The subset is: `key: scalar`, `key:` followed
 * by `  - scalar` list items, and one level of `key:` + `  sub: scalar`. A spec
 * whose front matter needs more than that is a spec doing something the format
 * does not promise, and the gate says so instead of guessing.
 */

const FENCE = /^---\s*$/;
const KEY = /^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/;

/**
 * @returns {{ frontMatter: string|null, body: string, bodyLine: number,
 *             unterminated?: boolean }}
 *   `bodyLine` is 1-based, so a finding can cite the file as `path:line`.
 */
export function splitFrontMatter(text) {
  const lines = text.split('\n');
  if (lines.length === 0 || !FENCE.test(lines[0])) {
    return { frontMatter: null, body: text, bodyLine: 1 };
  }
  for (let i = 1; i < lines.length; i += 1) {
    if (FENCE.test(lines[i])) {
      return {
        frontMatter: lines.slice(1, i).join('\n'),
        body: lines.slice(i + 1).join('\n'),
        bodyLine: i + 2,
      };
    }
  }
  // An opening fence with no closing one: the whole file would read as front
  // matter, which is never what the author meant. Report it as absent and say
  // so, rather than silently swallowing the document.
  return { frontMatter: null, body: text, bodyLine: 1, unterminated: true };
}

export function parseYamlSubset(raw) {
  if (raw === null || raw === undefined) return {};
  const out = {};
  let open = null; // { key, items: [], map: {} } — a `key:` awaiting its block

  const close = () => {
    if (open === null) return;
    if (open.items.length > 0) out[open.key] = open.items;
    else if (Object.keys(open.map).length > 0) out[open.key] = open.map;
    else out[open.key] = '';
    open = null;
  };

  for (const line of String(raw).split('\n')) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    const indented = line.length - line.trimStart().length > 0;

    if (indented && open !== null) {
      if (trimmed.startsWith('- ')) {
        open.items.push(scalar(trimmed.slice(2)));
        continue;
      }
      const sub = KEY.exec(trimmed);
      if (sub) {
        open.map[sub[1]] = scalar(sub[2]);
        continue;
      }
      continue;
    }

    const m = KEY.exec(trimmed);
    if (!m) continue;
    close();
    if (m[2] === '') open = { key: m[1], items: [], map: {} };
    else out[m[1]] = scalar(m[2]);
  }
  close();
  return out;
}

function scalar(v) {
  let s = v.trim();
  if (s.startsWith('#')) return '';
  if ((s.startsWith("'") && s.endsWith("'")) || (s.startsWith('"') && s.endsWith('"'))) {
    return s.slice(1, -1);
  }
  const hash = s.indexOf(' #');
  if (hash !== -1) s = s.slice(0, hash).trim();
  return s;
}
