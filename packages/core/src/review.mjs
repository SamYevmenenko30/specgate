/**
 * review.mjs — the review artifact: what it says, and what it still covers.
 *
 * The adversarial review does not run in CI. It is non-deterministic, it burns
 * a shared token, and the one source that tried a shallow single pass in CI
 * measured it missing real findings. So a reviewer runs it on their own machine
 * and posts an artifact; the gate is the deterministic half, and all it can
 * check is that an artifact exists, from somebody who is not the author, for
 * the code that is actually on the branch now.
 *
 * ── W9, and why this module exists at all ─────────────────────────────────
 *
 * The source gate keys the artifact to the head SHA alone, and
 * [weak-spots.md](../../../docs/weak-spots.md) W9 is the consequence: **a fresh
 * review plus one more push equals no review.** A typo fix, an auto-fix commit,
 * a rebase — any of them throws away a review that was correct about 40 files
 * because the 41st changed. Reviewers learn to review late, or to re-post
 * without re-reading.
 *
 * So an artifact carries **what it covered**, file by file, as the file's
 * content hash at the reviewed commit — and the content hash is one git already
 * computed: a path's blob id. `git ls-tree <rev> -- <paths>` hands over the
 * whole set in one call, so this costs nothing and invents no hashing.
 *
 * The gate then compares, per file:
 *
 *   same blob id at the head  →  still covered, however many pushes landed
 *   different, or gone        →  uncovered, named
 *   in the diff, not in the artifact  →  uncovered, named
 *
 * A push that touches one file leaves the other forty reviewed. That is W9's
 * fix as the weak spot states it — *"re-run only the parts whose files
 * changed"* — and the gate's refusal becomes a list of files rather than a
 * verdict about a SHA.
 *
 * ── The part that is NOT self-reported ────────────────────────────────────
 *
 * A reviewer's tool writes those blob ids, so on its own the artifact is a
 * claim. It is a **checkable** claim: the artifact names the commit it was read
 * at, and if that commit is still in the repository the gate recomputes every
 * blob id from it. A mismatch is a forged or stale artifact and is refused by
 * name. Unreachable commit (force-pushed away, or a shallow CI clone) is
 * `cannot verify` — never a pass, and the message says which it was.
 *
 * What stays self-reported is everything about the review's QUALITY: the model,
 * the effort, whether the reviewer actually read what they claim. No gate
 * reaches that, here or in the source, and pretending otherwise is the failure
 * this framework is about. The artifact says who, at what commit, over which
 * files, with what findings; accountability does the rest.
 */

/** The marker's own fields, in the order they are written. `head` and
 *  `reviewer` are what the gate cannot work without.
 *
 *  `marker` and `parseMarker` take the name and the field list as options
 *  because the PROSE AUDIT's artifact (SG-D5) is the same shape with different
 *  words in it — `specgate-audit`, `auditor`, `runs` — and a second copy of
 *  "read a key=value marker anchored at the start of a comment" would be a
 *  second place for the anchoring lesson below to be forgotten. */
export const MARKER_FIELDS = ['head', 'reviewer', 'model', 'effort', 'covers'];

/**
 * The marker, as a line. It opens the comment body and nothing may precede it.
 *
 * MEASURED in the source repository (its review #52, finding 5): a discussion
 * comment that QUOTES an artifact — pasted, or inside a code fence — counted
 * as one, because the pattern was searched anywhere in the body. So the match
 * is anchored to the start, and a quoted copy is inert.
 */
export function marker(fields, { name = 'specgate-review', order = MARKER_FIELDS } = {}) {
  const pairs = order
    .filter((k) => fields[k] !== undefined && fields[k] !== null && fields[k] !== '')
    .map((k) => `${k}=${fields[k]}`);
  return `<!-- ${name} ${pairs.join(' ')} -->`;
}

/**
 * Read a marker off the START of a comment body, or `null`.
 *
 * No regex for the field list: a key=value scan is shorter than a pattern that
 * has to stay in step with `MARKER_FIELDS`, and it cannot drift from it.
 */
export function parseMarker(body, {
  name = 'specgate-review', require = ['head', 'reviewer'],
} = {}) {
  const text = String(body ?? '');
  const open = `<!-- ${name} `;
  if (!text.startsWith(open)) return null;
  const end = text.indexOf('-->');
  if (end < 0) return null;
  const fields = {};
  for (const token of text.slice(open.length, end).trim().split(/\s+/)) {
    const eq = token.indexOf('=');
    if (eq <= 0) continue;
    fields[token.slice(0, eq)] = token.slice(eq + 1);
  }
  for (const key of require) {
    if (typeof fields[key] !== 'string' || fields[key] === '') return null;
  }
  // `head` is the one required field with a SHAPE, and it is checked whenever
  // it is required: every comparison downstream is against a commit id, so a
  // marker whose head is a word would make them all meaningless.
  if (require.includes('head') && !/^[0-9a-f]{7,40}$/.test(fields.head)) return null;
  return fields;
}

/**
 * The covered set, as the marker carries it: `path:blobid` pairs joined by a
 * comma. It lives in the marker rather than in the prose so the gate reads one
 * line, and the prose below it stays the reviewer's to write.
 *
 * A path with a comma or a colon in it would break this, so such a path is
 * refused at write time (`encodeCovers`) rather than silently mangled — a
 * coverage list that quietly loses a file is worse than none.
 */
export function encodeCovers(files) {
  const bad = files.filter((f) => f.path.includes(',') || f.path.includes(':'));
  if (bad.length > 0) {
    throw new ReviewError(
      `these paths cannot go in a coverage marker because it is comma- and colon-separated: `
      + `${bad.map((f) => f.path).join(', ')}. A coverage list that silently drops a file is `
      + 'worse than no coverage list, so this is refused rather than escaped.',
    );
  }
  return files.map((f) => `${f.path}:${f.blob}`).join(',');
}

export function decodeCovers(value) {
  if (typeof value !== 'string' || value.trim() === '') return [];
  const out = [];
  for (const pair of value.split(',')) {
    const cut = pair.lastIndexOf(':');
    if (cut <= 0) continue;
    const path = pair.slice(0, cut);
    const blob = pair.slice(cut + 1);
    if (/^[0-9a-f]{7,64}$/.test(blob)) out.push({ path, blob });
  }
  return out;
}

export class ReviewError extends Error {}

/**
 * What of this artifact still stands at the head.
 *
 * `atHead` is `{path: blobId}` for the files the branch changed, as the head
 * sees them — a path the head no longer has is simply absent from it.
 *
 * Returns `{covered, changed, missing, uncovered, complete}`:
 *
 *   covered    the artifact's blob id matches the head's
 *   changed    the artifact covered it and the head's content differs
 *   missing    the branch changed it and the artifact never covered it
 *   uncovered  changed + missing, which is what the gate reports
 *   complete   nothing uncovered
 *
 * `changed` and `missing` are kept apart because they are different failures to
 * a reader: one says "your review is out of date here", the other says "you did
 * not look at this file".
 */
export function coverage(covers, atHead) {
  const claimed = new Map(covers.map((c) => [c.path, c.blob]));
  const covered = [];
  const changed = [];
  const missing = [];
  for (const [path, blob] of Object.entries(atHead)) {
    const was = claimed.get(path);
    if (was === undefined) missing.push(path);
    else if (sameBlob(was, blob)) covered.push(path);
    else changed.push(path);
  }
  return {
    covered, changed, missing,
    uncovered: [...changed, ...missing],
    complete: changed.length === 0 && missing.length === 0,
  };
}

/**
 * Whether the artifact's own claim about the commit it read holds.
 *
 * `atReviewed` is `{path: blobId}` recomputed from the reviewed commit, or
 * `null` when that commit is not in the repository. The three answers are
 * deliberately distinct, because only one of them is a pass and the other two
 * are different problems:
 *
 *   {ok: true}                       every claimed blob id matches the commit
 *   {ok: false, forged: [...]}       it does not — the artifact is wrong about
 *                                    the code it says it read
 *   {ok: null, why}                  the commit is unreachable, so nothing was
 *                                    checked — cannot verify, never a pass
 */
export function claimHolds(covers, atReviewed) {
  if (atReviewed === null) {
    return {
      ok: null,
      why: 'the commit this artifact says it was read at is not in this repository, so its '
        + 'coverage claim could not be checked against anything. A force-push can do this, and '
        + 'so can a shallow CI clone — fetch the commit, or treat the review as absent.',
    };
  }
  const forged = [];
  for (const { path, blob } of covers) {
    const actual = atReviewed[path];
    if (actual === undefined || !sameBlob(actual, blob)) {
      forged.push({ path, claimed: blob, actual: actual ?? null });
    }
  }
  return forged.length === 0 ? { ok: true } : { ok: false, forged };
}

/** Blob ids may be abbreviated on either side, so compare by prefix — the same
 *  rule the head SHA already uses. */
function sameBlob(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.length >= 7 && long.startsWith(short);
}

/**
 * The findings table a reviewer's artifact carries, parsed back out.
 *
 * The gate does not judge findings — it cannot — but it does one thing with
 * them that no source copy did: it reads their SEVERITIES, so a verdict can say
 * "3 blockers" instead of "an artifact exists". A table it cannot parse is not
 * an error; the artifact is still an artifact, and `findings` is then `null`
 * rather than an empty list, by the same rule the readers follow in SG-B2.
 */
export function parseFindings(body, { severities }) {
  const lines = String(body ?? '').split('\n');
  const rows = [];
  for (const line of lines) {
    if (!line.startsWith('|')) continue;
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    if (cells.length < 2) continue;
    const sev = cells.find((c) => severities.includes(c.toLowerCase()));
    if (sev === undefined) continue;
    rows.push({ severity: sev.toLowerCase(), cells });
  }
  if (rows.length === 0) return null;
  const counts = {};
  for (const s of severities) counts[s] = rows.filter((r) => r.severity === s).length;
  return { total: rows.length, counts };
}
