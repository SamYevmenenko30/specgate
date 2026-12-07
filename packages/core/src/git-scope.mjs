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
  const git = (...args) => {
    const res = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
    if (res.error) throw new Error(`git could not be run (${res.error.code}) — --touched needs git on PATH`);
    return { ok: res.status === 0, out: (res.stdout ?? '').trim() };
  };
  if (!git('rev-parse', '--git-dir').ok) {
    throw new Error(`${root} is not a git repository — --touched has nothing to compare against`);
  }
  const candidates = [base, process.env.SPECGATE_BASE_REF, 'origin/main', 'main', 'master'].filter(Boolean);
  let mergeBase = null;
  for (const ref of candidates) {
    const r = git('merge-base', ref, 'HEAD');
    if (r.ok && r.out) { mergeBase = r.out; break; }
  }
  if (mergeBase === null) {
    const root1 = git('rev-list', '--max-parents=0', 'HEAD');
    if (!root1.ok || !root1.out) {
      throw new Error(
        `no merge base against ${candidates.join(', ')} and no root commit — ` +
        'name one with --base <ref>',
      );
    }
    mergeBase = root1.out.split('\n').pop().trim();
  }
  const diff = git('diff', '--name-only', '--diff-filter=d', `${mergeBase}..HEAD`, '--', pathspec);
  if (!diff.ok) throw new Error(`git diff against ${mergeBase.slice(0, 8)} failed — --touched cannot tell what changed`);
  return diff.out.split('\n').filter(Boolean);
}
