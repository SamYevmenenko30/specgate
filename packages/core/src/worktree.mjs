/**
 * worktree.mjs — a throwaway checkout of the merge base, which is where
 * red-check does its measuring.
 *
 * This is the VCS half of the adapter seam. It is here rather than inside the
 * gate because the two recorded failures it exists to prevent are not about
 * red-check at all — they are about any gate that checks out a second copy of
 * a repository while somebody is working in the first one:
 *
 *   - **another session switched branches in the shared tree mid-run.** A gate
 *     that measures "the working tree" measures whatever the other session was
 *     doing at the time. So nothing here ever touches the working tree: the
 *     base is checked out somewhere else, detached, and reset between files.
 *   - **a fixed worktree name collided.** A git worktree is registered under
 *     its BASENAME in the shared `.git/worktrees`, so one fixed name cannot be
 *     used by two runs of the same repository — which is exactly what happens
 *     when a gate's own probes run it. The name carries the process id.
 *
 * `node_modules` is BORROWED from the working tree by symlink, deliberately.
 * The base-ness this gate asserts is about the source under test, not about the
 * dependency tree: installing at the base would measure a different question,
 * take minutes, and fail in any repository whose install needs a network. The
 * honest cost is stated where it matters — a test that writes through
 * `node_modules` reaches the real one, and running the branch's test code IS
 * the measurement, so what the reset buys is that every other channel is shut.
 *
 * NOT done here, and it is backlog SG-B4: the database guard. A recorded
 * failure in one repository was a guard that checked a test database's NAME and
 * not its PORT, so a gate talked to the development database and believed the
 * answer. Any repository whose tests need a service has to decide that for
 * itself until B4 lands, and `redCheck.run` is where it would go.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export class WorktreeError extends Error {}

/**
 * A detached checkout of `base`, with the given paths symlinked in from `root`.
 *
 * @returns {{
 *   dir: string,
 *   reset: () => void,
 *   stage: (path: string) => void,
 *   remove: () => void,
 * }}
 */
export function baseWorktree({ root, base, borrow = ['node_modules'], dir = null } = {}) {
  const git = (...args) => spawnSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const at = dir ?? join(root, '.specgate', `red-check-${process.pid}`);

  rmSync(at, { recursive: true, force: true });
  git('-C', root, 'worktree', 'prune');
  mkdirSync(dirname(at), { recursive: true });
  const added = git('-C', root, 'worktree', 'add', '--detach', at, base);
  if (added.status !== 0) {
    throw new WorktreeError(
      `could not check out ${base.slice(0, 8)} into ${at}: ${(added.stderr ?? '').trim()}`,
    );
  }

  // Removed even when the caller dies: a leaked worktree makes the NEXT run
  // fail on a name that is already registered, and the failure names a
  // directory nobody remembers creating.
  let removed = false;
  const remove = () => {
    if (removed) return;
    removed = true;
    rmSync(at, { recursive: true, force: true });
    git('-C', root, 'worktree', 'prune');
  };
  const onExit = () => remove();
  process.once('exit', onExit);

  for (const name of borrow) {
    const from = join(root, name);
    const to = join(at, name);
    if (!existsSync(from) || existsSync(to)) continue;
    try {
      symlinkSync(from, to);
    } catch (err) {
      throw new WorktreeError(`could not borrow ${name} into the base worktree: ${err.message}`);
    }
  }

  return {
    dir: at,
    /** Back to the base exactly, keeping what was borrowed. One reset per
     *  measurement: whatever an earlier run left behind can manufacture the
     *  verdict of the next one. */
    reset() {
      const co = git('-C', at, 'checkout', '-f', '--detach', base);
      if (co.status !== 0) {
        throw new WorktreeError(`could not reset the base worktree: ${(co.stderr ?? '').trim()}`);
      }
      git('-C', at, 'clean', '-fdx', ...borrow.flatMap((b) => ['-e', b]));
    },
    /** One file from HEAD, written into the base worktree. */
    stage(path) {
      const shown = git('-C', root, 'show', `HEAD:${path}`);
      if (shown.status !== 0) {
        throw new WorktreeError(`could not read ${path} from HEAD: ${(shown.stderr ?? '').trim()}`);
      }
      const dest = join(at, path);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, shown.stdout);
    },
    remove() {
      process.removeListener('exit', onExit);
      remove();
    },
  };
}
