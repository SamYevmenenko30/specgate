/**
 * git-scope.mjs — what this branch touched, as a pathspec.
 *
 * Moved out of spec-gate when the THIRD caller appeared (SG-D2's mutant
 * runner, after `--touched` and the merge base). Three gates asking git the
 * same question three ways is three answers to "what is the base", and the
 * answer matters: a gate that silently picks the wrong base compares a branch
 * with itself and passes.
 *
 * The candidate order is the one every gate here uses — an explicit `--base`,
 * then `SPECGATE_BASE_REF`, then origin/main, main, master — and the ROOT
 * COMMIT is the last resort rather than an error, because a repository whose
 * first branch has no merge base still has a history to diff against.
 */

import { spawnSync } from 'node:child_process';

/**
 * The files this branch touched, and the merge-base it is measured against.
 *
 * This is the SCOPE every one of the four source gates uses and the port did
 * not: they ask "did this branch leave a spec unclean", the port asked "is this
 * corpus clean". On a corpus that was only ever gated per branch the second
 * question returns the backlog of everything written before the rules existed —
 * 621 findings in the largest one, against 98 once the port's own defects were
 * out. Both questions are legitimate; only one of them can go in CI on day one.
 *
 * The git here is deliberately three commands and no worktree: the merge-base
 * worktree the other gates need is the VCS adapter, backlog SG-B4.
 */
export function touchedPaths(root, pathspec, base) {
  const git = runner(root, '--touched');
  const mergeBase = mergeBaseOf(root, base, '--touched');
  // `--relative`, and it is not cosmetic: GIT HAS THREE PATH VOCABULARIES in
  // these three commands. `ls-files` and `ls-tree --name-only` print paths
  // relative to the CWD; `diff --name-only` prints them from the top of the
  // tree unless asked otherwise; `rev:path` resolves from the top unless
  // spelled `rev:./path`. Where `root` is a subdirectory — `--root`, which is
  // how a shared preset reaches a monorepo — this returned `sub/docs/specs/X.md`,
  // the caller resolved it against `root` and got `sub/sub/…`, nothing matched,
  // and `--touched` reported "no spec touched on this branch". A gate that
  // silently scopes itself to nothing is the W6 class, and it has been in this
  // function since it was written. At the repository root the flag is a no-op,
  // which is why no probe ever saw it. Measured on 2026-12-12 in a two-level
  // fixture; `SG24-under-root` is the probe.
  const diff = git('diff', '--relative', '--name-only', '--diff-filter=d', `${mergeBase}..HEAD`, '--', pathspec);
  if (!diff.ok) throw new Error(`git diff against ${mergeBase.slice(0, 8)} failed — --touched cannot tell what changed`);
  return diff.out.split('\n').filter(Boolean);
}

/** One git runner, so the error a caller gets names the flag the caller has. */
function runner(root, what) {
  return (...args) => {
    const res = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
    if (res.error) throw new Error(`git could not be run (${res.error.code}) — ${what} needs git on PATH`);
    return { ok: res.status === 0, out: (res.stdout ?? '').trim() };
  };
}

/**
 * THE merge base — one resolver, because two callers picking a base two ways is
 * two answers to "what is the base", and a gate that picks the wrong one
 * compares a branch with itself and passes.
 *
 * It throws rather than returning null: a caller that wanted a base and did not
 * get one has a cannot-run on its hands, not a pass. `touchedPaths` has used
 * exactly this resolution since it was written; it is lifted out here so the
 * base-reading callers below cannot drift from it.
 */
export function mergeBaseOf(root, base, what = '--base') {
  const git = runner(root, what);
  if (!git('rev-parse', '--git-dir').ok) {
    throw new Error(`${root} is not a git repository — ${what} has nothing to compare against`);
  }
  const candidates = [base, process.env.SPECGATE_BASE_REF, 'origin/main', 'main', 'master'].filter(Boolean);
  for (const ref of candidates) {
    const r = git('merge-base', ref, 'HEAD');
    if (r.ok && r.out) return r.out;
  }
  // An explicit ref that resolves to nothing is an ERROR, not a cue to fall
  // back: `--base v9.9.9` means the caller has a particular comparison in mind,
  // and silently comparing against the root commit instead answers a different
  // question while looking like the one that was asked.
  if (base) {
    throw new Error(
      `no merge base between \`${base}\` and HEAD — ${what} cannot tell what this branch changed`,
    );
  }
  const root1 = git('rev-list', '--max-parents=0', 'HEAD');
  if (!root1.ok || !root1.out) {
    throw new Error(
      `no merge base against ${candidates.join(', ')} and no root commit — ` +
      'name one with --base <ref>',
    );
  }
  return root1.out.split('\n').pop().trim();
}

/**
 * A file as of a revision, or `null` where that revision does not carry it.
 *
 * `null` is not an error: a spec the branch ADDED has no base version, and that
 * is the ordinary case rather than a problem to report.
 *
 * `rev:./path` AND NOT `rev:path`, and the difference is a silent pass in a
 * monorepo. Git's two path vocabularies disagree here and `root` may be a
 * subdirectory (`--root`, a shared preset): `ls-tree --name-only` prints paths
 * relative to the CWD, while `rev:path` resolves from the top of the tree — so
 * feeding one to the other fails with *path 'sub/docs/specs/A.md' exists, but
 * not 'docs/specs/A.md'*, this function returns null, and the caller reads that
 * as "the base does not carry this spec". The `./` form is the documented
 * cwd-relative spelling and it is correct at the repository root too; measured
 * on 2026-12-12 in a two-level fixture, both ways round.
 */
export function fileAtRev(root, rev, path, what = '--base') {
  const git = runner(root, what);
  const r = git('show', `${rev}:./${path}`);
  return r.ok ? r.out : null;
}

/** The paths a revision carries under a directory, relative to `root`. */
export function pathsAtRev(root, rev, dir, what = '--base') {
  const git = runner(root, what);
  const r = git('ls-tree', '-r', '--name-only', rev, '--', dir);
  if (!r.ok) throw new Error(`\`git ls-tree ${rev}\` failed — ${what} cannot read the base tree`);
  return r.out.split('\n').filter(Boolean);
}
