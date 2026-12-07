/**
 * registry.mjs — number spaces, and the numbers claimed in them.
 *
 * W8's most frequent case, measured in the largest of the four repositories:
 * **two branches both allocate the next migration number.** Each side is
 * correct. `0128_add_chats.sql` and `0128_add_covers.sql` are different paths,
 * so the merge is clean, nothing conflicts, and the result is a tree with two
 * migrations claiming one position in an ordered sequence.
 *
 * The same shape, four more times in the record: a globally unique finding id
 * (`I-33`) claimed by both sides in different files, a debt id, an ADR number,
 * a review's issue number. One family, one mechanism.
 *
 * ── Derived, not hand-kept ────────────────────────────────────────────────
 *
 * The card's first bullet is "a registry per number space, **derived** not
 * hand-kept", and that distinction is the whole design. A file listing the
 * allocated numbers is one more thing to merge, and it goes stale in exactly
 * the way it exists to prevent — this repository has already shipped that
 * defect three times, in a list of gates, a list of ready lanes and a list of
 * commands that are not gates.
 *
 * So the registry is **computed from the tree every time**, and what is
 * configured is only where to look. Two tiers:
 *
 *   TIER 1, automatic.  A number in a FILE NAME needs no declaration: a
 *     directory holding three or more files whose names begin with the same
 *     optional alphabetic prefix and two or more digits IS a number space.
 *     That finds migrations (`0128_…`), ADRs (`ADR-0026-…`) and debt files
 *     (`TD-0207.md`) in the measured repositories without a line of config.
 *   TIER 2, declared.  A number claimed INSIDE a file cannot be guessed —
 *     `I-33` in prose is indistinguishable from a version, a date or a part
 *     number — so a content space is declared with the regex that matches its
 *     ALLOCATION site (a heading, a table's first cell) rather than a mention.
 *     A mention is a reference and must not count; a probe holds that.
 */

/**
 * `0128_add_chats.sql` → prefix '', digits '0128'. `ADR-0026-three-markets.md`
 * → prefix 'ADR-', digits '0026'. `TD-0207.md` → prefix 'TD-', digits '0207'.
 *
 * The lookahead matters: without it `SG-A11.md` would be read as prefix `SG-A`
 * and number 11, and the backlog's cards are not a number space — their ids
 * are epic-letter plus number and the board gate already refuses duplicates.
 */
const NUMBERED = /^([A-Za-z]{0,8}[-_]?)(\d{2,})(?=[-_.])/;

/**
 * A dated file name is NOT a number space. `2026-11-26-notes.md` matches the
 * pattern above with number 2026, so a directory of dated notes would read as
 * a space in which every note written on one day collides — and two notes on
 * one day are fine. Measured on a real notes directory before this line
 * existed.
 */
const DATED = /^\d{4}-\d{2}-\d{2}/;

const dirOf = (path) => {
  const i = path.lastIndexOf('/');
  return i === -1 ? '' : path.slice(0, i);
};
const baseOf = (path) => path.slice(path.lastIndexOf('/') + 1);

/**
 * Number spaces discovered from a list of paths.
 *
 * @param {string[]} paths tree-relative, slash-separated
 * @returns {{id: string, dir: string, prefix: string, claims: Claim[]}[]}
 *
 * A claim is `{space, number, label, path}` — `number` is the integer the
 * digits mean, so `0001` and `1` are the same claim, and `label` is what the
 * file actually spells, because a finding has to name both files as they are.
 */
export function nameSpaces(paths, { minFiles = 3, skipDirs = [] } = {}) {
  const groups = new Map();
  for (const path of paths) {
    const name = baseOf(path);
    if (DATED.test(name)) continue;
    const m = NUMBERED.exec(name);
    if (m === null) continue;
    const dir = dirOf(path);
    if (skipDirs.some((d) => dir === d || dir.startsWith(`${d}/`) || `${dir}/`.includes(`/${d}/`))) continue;
    const prefix = m[1];
    const id = `${dir || '.'}/${prefix}#`;
    if (!groups.has(id)) groups.set(id, { id, dir, prefix, claims: [] });
    groups.get(id).claims.push({
      space: id, number: Number.parseInt(m[2], 10), label: m[2], path,
    });
  }
  // A single numbered file is not a sequence anybody is allocating from, and a
  // pair is not evidence either: the threshold is what keeps this from
  // reporting an accident as a registry. It is `minFiles` so a repository with
  // a two-file space can say so.
  return [...groups.values()].filter((g) => distinctPaths(g.claims) >= minFiles);
}

const distinctPaths = (claims) => new Set(claims.map((c) => c.path)).size;

export class RegistryError extends Error {}

/**
 * A declared content space, compiled. The regex must carry exactly one capture
 * group — the number — because a pattern with none matches an allocation
 * without saying which number was allocated, which is worse than no check.
 */
export function compileSpace(raw, { where = 'merge.registries' } = {}) {
  const id = String(raw?.id ?? '').trim();
  if (id === '') throw new RegistryError(`${where}: every registry needs an \`id\``);
  const files = raw.files ?? null;
  if (typeof files !== 'string' || files.trim() === '') {
    throw new RegistryError(`${where}[${id}]: \`files\` must be a glob saying where to look`);
  }
  const claim = raw.claim ?? null;
  if (typeof claim !== 'string' || claim.trim() === '') {
    throw new RegistryError(
      `${where}[${id}]: \`claim\` must be a regex matching the line that ALLOCATES a number ` +
      '— a heading or a table\'s first cell. A pattern that matches a mention counts ' +
      'references as claims and reports every discussion as a collision',
    );
  }
  let re;
  try {
    re = new RegExp(claim, 'gm');
  } catch (err) {
    throw new RegistryError(`${where}[${id}]: \`claim\` is not a regex — ${err.message}`);
  }
  if (new RegExp(`${claim}|`).exec('').length - 1 !== 1) {
    throw new RegistryError(
      `${where}[${id}]: \`claim\` must have exactly one capture group, which is the number`,
    );
  }
  return { id, files, re };
}

/**
 * Claims a declared space finds in one file's text.
 *
 * Fenced code is skipped: an example in a code block is not an allocation, and
 * every one of these documents carries examples of its own format.
 */
export function contentClaims(space, path, text) {
  const out = [];
  let fenced = false;
  String(text ?? '').split('\n').forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; return; }
    if (fenced) return;
    space.re.lastIndex = 0;
    for (const m of line.matchAll(space.re)) {
      out.push({ space: space.id, number: m[1], label: m[1], path, line: i + 1 });
    }
  });
  return out;
}

/**
 * Numbers claimed in more than one PLACE.
 *
 * A place is a path, and for a declared content space a path and a line — which
 * is the distinction that makes the check useful at all. A discovered space's
 * claim IS its file name, so one file is one claim. A declared space's claim is
 * a line matching the allocation pattern, and two of those in one document are
 * two allocations: this repository's own weak-spot numbers all live in a single
 * file, and keying on the path alone made that space uncheckable.
 *
 * What is NOT a second claim is the same id twice on one line, or anywhere the
 * pattern does not match: a mention is a reference and the `claim` regex is
 * what separates them.
 *
 * `sideOf` says which side of the merge a path came from, and the result keeps
 * it, because the two cases read differently to whoever has to fix them: a
 * collision the MERGE creates needs one side renumbered, and a collision that
 * was already on one side is an ordinary duplicate.
 */
export function collisions(claims, { sideOf = () => null } = {}) {
  const byNumber = new Map();
  for (const claim of claims) {
    const key = `${claim.space}\u0000${claim.number}`;
    if (!byNumber.has(key)) byNumber.set(key, []);
    byNumber.get(key).push(claim);
  }
  const out = [];
  for (const group of byNumber.values()) {
    const at = [];
    for (const claim of group) {
      const line = claim.line ?? null;
      if (at.some((a) => a.path === claim.path && a.line === line)) continue;
      at.push({ path: claim.path, line });
    }
    if (at.length < 2) continue;
    at.sort((a, b) => (a.path === b.path ? (a.line ?? 0) - (b.line ?? 0) : a.path.localeCompare(b.path)));
    const paths = [...new Set(at.map((a) => a.path))];
    const sides = new Map(paths.map((p) => [p, sideOf(p)]));
    const distinct = new Set([...sides.values()].filter((s) => s !== null));
    out.push({
      space: group[0].space,
      number: group[0].number,
      label: group[0].label,
      at,
      paths,
      sides: Object.fromEntries(sides),
      /** True when the paths come from different sides — the W8 case, where
       *  each side alone is clean and no gate on either branch can see it. */
      acrossMerge: distinct.size > 1,
    });
  }
  return out.sort((a, b) => (a.space === b.space
    ? String(a.number).localeCompare(String(b.number), 'en', { numeric: true })
    : a.space.localeCompare(b.space)));
}

/**
 * What a space is called in a finding.
 *
 * A discovered space's id is `<dir>/<prefix>#`; a declared one's is whatever
 * the config called it, and the trailing `#` is what tells them apart.
 */
export function spaceLabel(space) {
  if (!space.endsWith('#')) return space;
  const body = space.slice(0, -1);
  const i = body.lastIndexOf('/');
  const dir = body.slice(0, i);
  const prefix = body.slice(i + 1);
  return prefix === '' ? `${dir}/` : `${dir}/ (${prefix}…)`;
}
