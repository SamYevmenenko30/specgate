/**
 * test-tree.mjs — every test file in a tree, sorted, with the classifier that
 * decided.
 *
 * Extracted from `mutants` when `citations` needed the same thing. Two callers
 * is below this repository's usual threshold for moving code into core, and the
 * reason it moves anyway is not the fifteen lines of walk: it is `SKIP_DIRS`.
 * Which directories hold no source is a POLICY, and a policy with two
 * implementations has two answers — a gate that reads `dist/` and a gate that
 * does not, in one repository, with nothing saying which is right.
 */

import { existsSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

import { classifier } from './test-files.mjs';

/**
 * Directories that hold no source a gate should read. `.claude` is agent state
 * — one measured repository keeps 29 558 markdown files there — and
 * `.specgate` is where the reusable workflow checks the framework out, so a
 * gate that read it would judge the framework instead of the adopter.
 */
export const SKIP_DIRS = [
  'node_modules', '.git', '.claude', 'dist', 'build', 'coverage', '.specgate', '.nx',
];

/**
 * @param {{root: string, testFiles: object}} config
 * @returns {{files: Array<{path: string, abs: string}>, cls: object}}
 *
 * A nested repository is not walked: a git checkout inside the tree (a
 * worktree, a vendored dependency) is somebody else's corpus, and its tests are
 * not this one's.
 */
export function testTree(config, { skipDirs = SKIP_DIRS } = {}) {
  const cls = classifier(config.testFiles);
  const files = [];
  const walk = (dir) => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (skipDirs.includes(entry.name)) continue;
        if (existsSync(join(abs, '.git')) && abs !== config.root) continue;
        walk(abs);
        continue;
      }
      const path = relative(config.root, abs).split('\\').join('/');
      if (cls.classify(path).form !== 'test') continue;
      files.push({ path, abs });
    }
  };
  walk(config.root);
  // SORTED, and not in filesystem order: a gate whose findings come out in
  // whatever order the directory hands back is a gate whose output churns
  // between machines, and a probe that depends on which file is read first has
  // no premise at all.
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { files, cls };
}
