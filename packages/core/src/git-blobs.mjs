/**
 * git-blobs.mjs — the contents of many paths at one revision, in one spawn.
 *
 * Three gates ask git this question — `merge-check` reads the tree a merge
 * would produce, `audit` reads the prose at the commit it is recording, and
 * `citations` reads the spec corpus at the merge base — and the shape has a
 * trap in it that each of them would have to learn separately.
 *
 * THE TRAP, measured on 2026-11-30 while writing the second copy: `git cat-file
 * --batch` prints `<oid> blob <size>\n<contents>\n`, and **the size is in
 * BYTES**. Reading that stream as a UTF-8 string makes the offsets string
 * indices, so it desyncs at the first multi-byte character — an em dash, a
 * check mark — and every file after it comes back as garbage. In the copy where
 * it happened the symptom was a corpus-wide answer of "no prose mentions
 * anything this branch changed", which looks exactly like a true answer.
 *
 * So the buffer stays a buffer until each blob is sliced out of it.
 */

import { spawnSync } from 'node:child_process';

/**
 * A lazy reader with a cache.
 *
 * `prime(paths)` fetches a batch in one spawn, `read(path)` returns a string or
 * `null` — and `null` means "not a readable blob at this revision", which
 * covers a missing path, a directory and a submodule. A caller that needs to
 * tell those apart is asking a different question and should use `treePaths`.
 */
export function blobReader(root, rev) {
  const cache = new Map();
  const fetch = (paths) => {
    const ask = paths.filter((p) => !cache.has(p));
    if (ask.length === 0) return;
    const res = spawnSync('git', ['-C', root, 'cat-file', '--batch'], {
      input: ask.map((p) => `${rev}:${p}`).join('\n'),
      maxBuffer: 512 * 1024 * 1024,
    });
    if (res.status !== 0 || res.stdout === null) {
      for (const p of ask) cache.set(p, null);
      return;
    }
    const buf = res.stdout;
    let at = 0;
    for (const p of ask) {
      const nl = buf.indexOf(0x0a, at);
      if (nl === -1) { cache.set(p, null); continue; }
      const header = buf.slice(at, nl).toString('utf8');
      const size = /\bblob\s+(\d+)\s*$/.exec(header);
      // `missing` or a non-blob (a submodule, a path that is a directory): the
      // header is one line and there is no body to skip.
      if (size === null) { cache.set(p, null); at = nl + 1; continue; }
      const start = nl + 1;
      const end = start + Number.parseInt(size[1], 10);
      cache.set(p, buf.slice(start, end).toString('utf8'));
      at = end + 1;
    }
  };
  return {
    prime: fetch,
    read(path) {
      if (!cache.has(path)) fetch([path]);
      return cache.get(path) ?? null;
    },
    /** What has been fetched, for a caller that wants the whole batch. */
    all() {
      return new Map([...cache].filter(([, v]) => v !== null));
    },
  };
}

/** Every path at one revision, or `null` when the revision is not readable. */
export function treePaths(root, rev) {
  const res = spawnSync('git', ['-C', root, 'ls-tree', '-r', '--name-only', '-z', rev], {
    encoding: 'utf8', maxBuffer: 256 * 1024 * 1024,
  });
  if (res.status !== 0) return null;
  return res.stdout.split('\0').filter(Boolean);
}

/** `{path: blobId}` at one revision — the blob id IS the content hash, and git
 *  has already computed it. */
export function blobIds(root, rev, paths) {
  const out = {};
  if (paths.length === 0) return out;
  const res = spawnSync('git', ['-C', root, 'ls-tree', '-r', rev, '--', ...paths], {
    encoding: 'utf8', maxBuffer: 256 * 1024 * 1024,
  });
  if (res.status !== 0) return out;
  for (const line of res.stdout.split('\n')) {
    const tab = line.indexOf('\t');
    if (tab < 0) continue;
    const bits = line.slice(0, tab).split(/\s+/);
    if (bits[1] !== 'blob') continue;
    out[line.slice(tab + 1)] = bits[2];
  }
  return out;
}
