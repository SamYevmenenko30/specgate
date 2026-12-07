#!/usr/bin/env node
/**
 * merge-check — the gate that reads the tree nobody has yet.
 *
 * W8 is the weak spot where **both sides of a merge are right and the result is
 * wrong**, and nine cases of it are on record. The one that recurs: two
 * branches both allocate the next migration number. `0128_add_chats.sql` and
 * `0128_add_covers.sql` are different paths, so nothing conflicts, `git
 * merge-tree` is clean, every gate on either branch passes, and the merged tree
 * has two migrations claiming one position in an ordered sequence.
 *
 * The reason no gate sees this class is structural and it is the whole design
 * of this file: **a gate that runs on a branch reads a tree that will never
 * exist.** CI checks out the merge ref for the tests and then every gate asks
 * its question of one side. So this one builds the merge result first —
 * `git merge-tree --write-tree`, which writes a tree object without touching
 * the working tree, without a merge commit and without a second checkout — and
 * asks its three questions there.
 *
 * ── Three lanes, one tree ─────────────────────────────────────────────────
 *
 *   numbers    Number spaces, derived from the tree rather than hand-kept, and
 *              the numbers claimed twice in them. Automatic for a number in a
 *              FILE NAME (migrations, ADRs, debt files); declared for a number
 *              claimed inside a file (a finding id), because `I-33` in prose is
 *              indistinguishable from a version or a date.
 *   index      A count stated in prose, checked against the records it counts.
 *              Measured in this repository: `backlog/README.md` said "Fourteen
 *              are done … SG-A1, …" while nineteen cards said `status: done`,
 *              and the board gate printed `done 19` in the same breath because
 *              it parses the cards and never reads the index.
 *   citations  `file:line` in prose. One recorded case was CORRECT on both
 *              sides and wrong after the merge, because the cited line moved in
 *              somebody else's file — so a reference by line number is refused
 *              and a reference by name is asked for instead.
 *
 * Two of the three would answer on one tree as well, and the index lane's
 * measured defect was found on one. They are here because the merge result is
 * the tree the answer has to be true of, and because asking on either side
 * alone has already missed this class nine times.
 *
 * ── What it reads, and why from git rather than from disk ─────────────────
 *
 * Every lane reads the TREE, through `git cat-file --batch`, never the working
 * directory. The merge result is a git object by definition — it is not on
 * disk anywhere — and a gate that read half its answer from the working tree
 * would be answering about a tree that is neither side nor the merge. When the
 * base adds nothing the merge result IS this commit's tree, which is honest
 * rather than a dodge: the two coincide, and the verdict says which case it
 * was. Uncommitted changes are therefore invisible, so the gate counts them
 * and says so.
 *
 * Usage:
 *   specgate merge-check [--base <ref>] [--json] [--config <file>] [--root <dir>]
 */

import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXIT, say, loadConfig, ConfigError, parseArgv, ArgvError, VERSION, withVersion, globMatcher,
  ruled, verdict, hardenFrom, markOf,
  splitFrontMatter, parseYamlSubset,
  nameSpaces, compileSpace, contentClaims, collisions, spaceLabel, RegistryError,
  blocks, statedClaims, checkIndex, citationsIn, blobReader,
} from './_core.mjs';

const NAME = 'merge-check';

export async function mergeCheck({
  cwd = process.cwd(), configPath = null, root = null, base = null,
} = {}) {
  let config;
  try {
    config = await loadConfig({ startDir: cwd, path: configPath });
  } catch (err) {
    if (err instanceof ConfigError) return cannotRun('MC00', err.message);
    throw err;
  }
  if (root !== null) config = { ...config, root: resolve(cwd, root) };
  const mc = config.mergeCheck;
  if (!existsSync(config.root)) return cannotRun('MC00', `${config.root} does not exist`);

  const git = (...args) => spawnSync('git', ['-C', config.root, ...args], {
    encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  });
  if (git('rev-parse', '--git-dir').status !== 0) {
    return cannotRun('MC00', `${config.root} is not a git repository — there is no merge to read`);
  }

  let spaces;
  try {
    spaces = (mc.registries ?? []).map((raw) => compileSpace(raw, { where: 'mergeCheck.registries' }));
  } catch (err) {
    if (err instanceof RegistryError) return cannotRun('MC00', err.message);
    throw err;
  }

  // An EMPTY `SPECGATE_BASE_REF` is a variable nobody set, not a ref whose
  // name is the empty string. MEASURED on the first CI run this repository
  // ever had: `gates.yml` fills that variable from `github.base_ref`, which is
  // empty on a push event, `??` kept the empty string, and `resolveBase` then
  // reported `"" is not a commit` — 30 of this pack's 34 probes, every one
  // that reads a merge. The four other gates that read the same variable
  // guard it with `named ? [named] : [...fallbacks]` and were green; this one
  // handed it straight to `resolveBase`. An explicit `--base ""` is left to
  // say what it says: the defect is reading the ENVIRONMENT as a ref.
  const fromEnv = process.env.SPECGATE_BASE_REF?.trim() || null;
  const ref = base ?? mc.base ?? fromEnv;
  const resolved = resolveBase(git, ref);
  if (resolved.error !== null) return cannotRun('MC00', resolved.error);

  const merged = mergeTree(git, resolved.ref);
  if (merged.error !== null) return cannotRun(merged.code, merged.error);

  const notes = [];
  notes.push(merged.kind === 'same'
    ? `${resolved.ref} is this commit, so the merge result is this tree`
    : merged.kind === 'ff'
      ? `${resolved.ref} has nothing this branch lacks, so the merge result is this tree — `
        + 'a number claimed by both sides cannot exist yet'
      : `the merge result of ${resolved.ref} and HEAD, which is a tree no checkout holds`);

  const tree = treeAt(git, merged.oid);
  if (tree.error !== null) return cannotRun('MC00', tree.error);
  const reader = blobReader(config.root, merged.oid);

  const sides = pathSides(git, config.root, resolved.ref);
  const findings = [];
  const counts = {
    files: tree.paths.length, spaces: 0, claims: 0, citations: 0, skipped: 0, dirty: 0,
  };

  // ── numbers ────────────────────────────────────────────────────────────
  // TWO exclusion lists, and keeping them apart is a measurement rather than a
  // taste. The largest corpus needs `docs/specs/**` out of the number spaces,
  // because one ticket may carry several specs (`ACME-430-fe.md`,
  // `ACME-430-be.md`) and that is its documented file-name rule — and the same
  // directory is where ELEVEN broken citations live. One shared list silently
  // dropped all eleven the moment the space was excluded.
  const notSpace = globMatcher(mc.notSpaces);
  const claimsIn = (paths, at) => {
    const found = [];
    const kept = paths.filter((p) => !notSpace(p));
    if (mc.spaces === 'auto') {
      const discovered = nameSpaces(kept, { minFiles: mc.minFiles, skipDirs: mc.skipDirs });
      if (at === reader) counts.spaces += discovered.length;
      for (const space of discovered) found.push(...space.claims);
    }
    for (const space of spaces) {
      if (at === reader) counts.spaces += 1;
      const matches = globMatcher([space.files]);
      const files = kept.filter((p) => matches(p));
      at.prime(files);
      for (const path of files) {
        const text = at.read(path);
        if (text !== null) found.push(...contentClaims(space, path, text));
      }
    }
    return found;
  };
  const claims = claimsIn(tree.paths, reader);
  // HOW MANY TIMES each number was claimed at the base, which is what decides
  // whose problem a duplicate is. The path alone cannot: a branch that edits
  // one document so that two of its sections carry the same number has added a
  // claim without adding a file, and keying on the path called that
  // pre-existing. Counting claims covers both shapes with one rule.
  const beforeCount = new Map();
  for (const claim of claimsIn(sides.basePaths, sides.baseReader)) {
    const key = `${claim.space}\u0000${claim.number}`;
    beforeCount.set(key, (beforeCount.get(key) ?? 0) + 1);
  }
  const already = [];
  for (const clash of collisions(claims, { sideOf: (p) => sides.of(p) })) {
    const where = clash.at
      .map(({ path, line }) => `${path}${line === null ? '' : `:${line}`}`
        + `${sides.of(path) === null ? '' : ` (${sides.of(path)})`}`)
      .join(' and ');
    if (clash.acrossMerge) {
      findings.push({
        code: 'MC01',
        level: 'fail',
        path: clash.at[0].path,
        line: clash.at[0].line ?? 1,
        message: `${spaceLabel(clash.space)} — ${describe(clash)} is claimed by BOTH SIDES of this `
          + `merge: ${where}. Each side is clean on its own, which is why nothing else reports it; `
          + 'one of the two has to be renumbered',
      });
      continue;
    }
    // A duplicate THIS BRANCH introduced is its to fix; one that was already
    // in the base is not, and failing a branch for it is how a gate gets
    // turned off on the day it is adopted. Measured: the first run against the
    // largest corpus found 20 numbers claimed twice in a debt ledger, every
    // one of them years older than the branch — and that repository's own
    // index already says so in prose ("ten files share three IDs"), which is
    // the card's thesis rather than a reason to refuse the branch.
    if (clash.at.length <= (beforeCount.get(`${clash.space}\u0000${clash.number}`) ?? 0)) {
      already.push(clash);
      continue;
    }
    const mine = clash.at.find(({ path }) => sides.of(path) === 'this branch') ?? clash.at[0];
    findings.push({
      code: clash.space.endsWith('#') ? 'MC02' : 'MC03',
      level: 'fail',
      path: mine.path,
      line: mine.line ?? 1,
      message: `${spaceLabel(clash.space)} — ${describe(clash)} is claimed twice, and this branch `
        + `added one of them: ${where}`,
    });
  }
  if (already.length > 0) {
    const bySpace = new Map();
    for (const clash of already) {
      if (!bySpace.has(clash.space)) bySpace.set(clash.space, []);
      bySpace.get(clash.space).push(claimName(clash));
    }
    notes.push(`${already.length} number(s) are already claimed twice on both sides, so not this `
      + `branch's doing — ${[...bySpace.entries()]
        .map(([space, names]) => `${spaceLabel(space)}: ${names.slice(0, 6).join(', ')}`
          + `${names.length > 6 ? `, and ${names.length - 6} more` : ''}`)
        .join(' · ')}`);
  }

  // ── index ──────────────────────────────────────────────────────────────
  const CODE = {
    'count-mismatch': 'MC04', 'wrong-status': 'MC05', missing: 'MC06', unknown: 'MC07',
  };
  for (const spec of mc.indexes ?? []) {
    const index = spec === 'board'
      ? boardIndex(config, tree.paths, reader)
      : declaredIndex(spec, tree.paths, reader);
    if (index.note !== null) { notes.push(index.note); continue; }
    for (const file of index.files) {
      const text = reader.read(file);
      if (text === null) continue;
      const stated = blocks(text)
        .flatMap((b) => statedClaims(b, { statuses: index.statuses, idPattern: index.idPattern }));
      counts.claims += stated.length;
      for (const f of checkIndex(stated, index.records)) {
        findings.push({
          code: CODE[f.kind] ?? 'MC04', level: 'fail', path: file, line: f.line, message: f.message,
        });
      }
    }
  }

  // ── citations ──────────────────────────────────────────────────────────
  if (mc.citations) {
    const ignored = globMatcher(mc.ignore);
    const prose = tree.paths.filter((p) => p.endsWith('.md')
      && !p.split('/').slice(0, -1).some((d) => mc.skipDirs.includes(d))
      && !ignored(p));
    // What the BASE already said. With no base commits of its own there is
    // nothing this branch could have introduced, so the set is null and the
    // form rule says nothing rather than refusing prose nobody touched.
    const before = merged.kind === 'same'
      ? null
      : citationSet(git, config.root, merged.base, prose);
    const inTree = new Set(tree.paths);
    const dirs = directoriesOf(inTree);
    reader.prime(prose);
    const seen = [];
    for (const file of prose) {
      const text = reader.read(file);
      if (text === null) continue;
      for (const cite of citationsIn(text)) {
        const target = resolveCitation(cite.path, file, inTree, dirs);
        if (target === null) {
          // Not a citation this gate can judge: the path names no directory
          // that exists in the tree, so it is as likely to be an example as a
          // broken reference. Counted, so the number is visible, never
          // reported — a gate that guesses here reports every illustration.
          counts.skipped += 1;
          continue;
        }
        counts.citations += 1;
        seen.push({ file, cite, target });
      }
    }
    reader.prime([...new Set(seen.filter((s) => inTree.has(s.target)).map((s) => s.target))]);
    for (const { file, cite, target } of seen) {
      if (!inTree.has(target)) {
        findings.push({
          code: 'MC08', level: 'fail', path: file, line: cite.line,
          message: `cites \`${cite.raw}\` and ${target} is not in the merge result`,
        });
        continue;
      }
      const length = lineCount(reader.read(target) ?? '');
      // A RANGE is checked at both ends. `reader.spec.ts:364-381` against a
      // 360-line file is caught by either, but `:355-381` is past the end only
      // at the end — and a citation whose last line does not exist is as
      // broken as one whose first does not.
      const past = Math.max(cite.at, cite.to ?? 0);
      if (past > length) {
        findings.push({
          code: 'MC09', level: 'fail', path: file, line: cite.line,
          message: `cites \`${cite.raw}\` and ${target} has ${length} line(s) in the merge result`,
        });
        continue;
      }
      if (before !== null && !before.has(cite.raw)) {
        findings.push({
          code: 'MC10', level: 'fail', path: file, line: cite.line,
          message: `cites \`${cite.raw}\` — a line number is the one reference this gate cannot `
            + 'check, because the line can move while every word on both sides stays correct. '
            + 'Name what is there (a function, a step, a job) or drop the number',
        });
      }
    }
  }

  const dirty = git('status', '--porcelain');
  if (dirty.status === 0) {
    counts.dirty = dirty.stdout.split('\n').filter((l) => l.trim() !== '').length;
    if (counts.dirty > 0) {
      notes.push(`${counts.dirty} uncommitted change(s) are NOT in what was checked — this gate `
        + 'reads git objects, because the merge result is one');
    }
  }

  const graded = ruled(findings, hardenFrom(config));
  return {
    status: verdict(graded),
    findings: graded,
    notes,
    base: resolved.ref,
    mergeKind: merged.kind,
    tree: merged.oid,
    counts,
  };
}

/** What the collided number is called where it was found: `ADR-0009`, `0128`,
 *  `I-33` — the spelling a reader can grep for, never a normalised integer. */
function claimName(clash) {
  if (!clash.space.endsWith('#')) return clash.label;
  const body = clash.space.slice(0, -1);
  return `${body.slice(body.lastIndexOf('/') + 1)}${clash.label}`;
}

const describe = (clash) => (clash.space.endsWith('#')
  ? `number \`${claimName(clash)}\``
  : `\`${clash.label}\``);

/** The base ref, and it is never guessed silently: a gate that falls back to
 *  the wrong base compares against nothing and passes. */
function resolveBase(git, ref) {
  const candidates = ref !== null ? [ref] : ['origin/main', 'origin/master', 'main', 'master'];
  for (const candidate of candidates) {
    if (git('rev-parse', '--verify', '--quiet', `${candidate}^{commit}`).status === 0) {
      return { ref: candidate, error: null };
    }
  }
  return {
    ref: null,
    error: ref !== null
      ? `${ref} is not a commit in this repository`
      : `no base branch found (looked for ${candidates.join(', ')}) — set mergeCheck.base or `
        + 'pass --base. Without a base there is no merge to read, and this gate will not '
        + 'compare a branch with itself and call it checked',
  };
}

/**
 * The merged tree's oid.
 *
 * `--write-tree` arrived in git 2.38. Older git has a `merge-tree` that prints
 * a diff and cannot produce a tree at all, so the answer there is CANNOT RUN
 * with the version in it — not a pass.
 */
function mergeTree(git, ref) {
  const head = git('rev-parse', 'HEAD');
  if (head.status !== 0) {
    return { error: 'HEAD is not a commit — an empty repository has no merge result', code: 'MC00' };
  }
  const baseSha = git('rev-parse', ref).stdout.trim();
  const headSha = head.stdout.trim();
  const kind = baseSha === headSha
    ? 'same'
    : git('merge-base', '--is-ancestor', baseSha, headSha).status === 0 ? 'ff' : 'merge';

  const res = git('merge-tree', '--write-tree', ref, 'HEAD');
  const oid = (res.stdout ?? '').split('\n')[0].trim();
  if (res.status === 0 && /^[0-9a-f]{40,64}$/.test(oid)) {
    return { oid, kind, base: baseSha, error: null, code: null };
  }
  const err = `${res.stderr ?? ''}`.trim();
  if (/unknown option|usage: git merge-tree/i.test(err)) {
    const version = spawnSync('git', ['--version'], { encoding: 'utf8' }).stdout.trim();
    return {
      error: `this git cannot write a merge tree (${version || 'version unknown'}); `
        + '`git merge-tree --write-tree` needs 2.38 or newer. The merge result cannot be read, '
        + 'so nothing here is checked — which is not the same as passing',
      code: 'MC00',
    };
  }
  if (res.status === 1) {
    return {
      error: `merging ${ref} into HEAD conflicts, so the merge result does not exist yet:\n`
        + `${conflicted(res.stdout)}\nResolve the conflict and run again. A conflicted merge is `
        + 'not a tree anybody can check',
      code: 'MC11',
    };
  }
  return { error: `git merge-tree failed: ${err || `exit ${res.status}`}`, code: 'MC00' };
}

/** `--write-tree` prints the tree, then the conflicted entries, then a blank
 *  line and the informational messages. Only the paths are wanted. */
function conflicted(stdout) {
  const lines = String(stdout ?? '').split('\n').slice(1);
  const paths = [];
  for (const line of lines) {
    if (line.trim() === '') break;
    const path = line.split('\t').pop().trim();
    if (path !== '' && !paths.includes(path)) paths.push(path);
  }
  return paths.length === 0 ? '  (git named no path)' : paths.map((p) => `  ${p}`).join('\n');
}

/** Lines, counted the way `wc -l` and every editor count them: a trailing
 *  newline ends the last line rather than starting another. Measured against
 *  the real corpus — the naive split was one too many, which makes a citation
 *  to the line AFTER the end read as valid. */
function lineCount(text) {
  const parts = String(text).split('\n');
  return parts.length - (parts[parts.length - 1] === '' ? 1 : 0);
}

function directoriesOf(paths) {
  const dirs = new Set();
  for (const p of paths) {
    const i = p.lastIndexOf('/');
    if (i !== -1) dirs.add(p.slice(0, i));
  }
  return dirs;
}

function treeAt(git, oid) {
  const res = git('ls-tree', '-r', '--name-only', '-z', oid);
  if (res.status !== 0) return { paths: [], error: `could not list the merge tree ${oid.slice(0, 8)}` };
  return { paths: res.stdout.split('\u0000').filter((p) => p !== ''), error: null };
}

/**
 * The tree's files, as text.
 *
 * `prime` fetches a whole set in ONE `cat-file --batch`, because the prose
 * lanes read every markdown file in the repository twice — this tree and the
 * base's — which is 126 files here and several thousand in the largest corpus,
 * and a spawn each would make the gate slower than the test suite it guards.
 * `read` falls back to a single fetch for the stragglers the scan discovers,
 * which are the cited files.
 */

/** Which side of the merge a path came from, or null when both sides have it —
 *  plus the base's own paths and a reader for them, because what the base
 *  already claimed is the other half of the question. */
function pathSides(git, root, ref) {
  const list = (rev) => {
    const res = git('ls-tree', '-r', '--name-only', '-z', rev);
    return res.status === 0 ? new Set(res.stdout.split('\u0000').filter((p) => p !== '')) : null;
  };
  const inBase = list(ref);
  const inHead = list('HEAD');
  return {
    basePaths: inBase === null ? [] : [...inBase],
    baseReader: blobReader(root, ref),
    of(path) {
      if (inBase === null || inHead === null) return null;
      const b = inBase.has(path);
      const h = inHead.has(path);
      if (b && h) return null;
      if (h) return 'this branch';
      if (b) return `${ref}`;
      return null;
    },
  };
}

/** Every `file:line` citation the BASE already carries, so that only the ones
 *  this branch introduces are refused. Matched as text rather than by diff: a
 *  rewrapped paragraph moves every line, and a citation that survived the
 *  rewrap is not a new one. */
function citationSet(git, root, baseSha, prose) {
  const res = git('ls-tree', '-r', '--name-only', '-z', baseSha);
  if (res.status !== 0) return null;
  const there = new Set(res.stdout.split('\u0000').filter((p) => p !== ''));
  const files = prose.filter((p) => there.has(p));
  const reader = blobReader(root, baseSha);
  reader.prime(files);
  const out = new Set();
  for (const file of files) {
    const text = reader.read(file);
    if (text === null) continue;
    for (const cite of citationsIn(text)) out.add(cite.raw);
  }
  return out;
}

/**
 * A cited path, resolved against the citing document and against the root.
 *
 * `null` means "not judged": the path names no directory that exists in the
 * tree, which makes it as likely to be an illustration as a reference. The
 * alternative — reporting every unresolvable path — turns each document's own
 * examples into findings.
 */
function resolveCitation(cited, from, inTree, dirs) {
  // An ELIDED path is prose, not a reference: `docs/decisions/ADR-0006-...md:132`
  // is how one spec writes a long file name short, and its directory exists, so
  // without this line it reads as a citation to a file that is missing.
  if (cited.includes('...')) return null;
  const candidates = [
    posix.normalize(posix.join(posix.dirname(from), cited)),
    posix.normalize(cited),
  ];
  for (const candidate of candidates) {
    if (candidate.startsWith('..')) continue;
    if (inTree.has(candidate)) return candidate;
  }
  for (const candidate of candidates) {
    if (candidate.startsWith('..')) continue;
    const i = candidate.lastIndexOf('/');
    if (i !== -1 && dirs.has(candidate.slice(0, i))) return candidate;
  }
  return null;
}

/**
 * The board's cards as records, which is the point of the card's fourth
 * bullet: the records are already parsed by a gate, so checking the index that
 * summarises them is a comparison and not new machinery.
 */
function boardIndex(config, paths, reader) {
  const b = config.board;
  if (b.dir === null) {
    return { note: 'no board.dir, so there is no index of cards to check', files: [] };
  }
  const dir = b.dir.replace(/^\.\/|\/$/g, '');
  const cards = paths.filter((p) => p.startsWith(`${dir}/`) && p.endsWith('.md')
    && !INDEX_NAMES.includes(basename(p)));
  reader.prime(cards);
  const records = new Map();
  for (const path of cards) {
    const text = reader.read(path);
    if (text === null) continue;
    const fm = splitFrontMatter(text);
    if (fm.frontMatter === null) continue;
    const parsed = parseYamlSubset(fm.frontMatter);
    const id = String(parsed[b.idKey] ?? '').trim();
    if (id === '') continue;
    records.set(id, { status: String(parsed[b.columnKey] ?? '').trim(), path });
  }
  if (records.size === 0) return { note: `no cards under ${dir}/ in the merge result`, files: [] };
  const files = paths.filter((p) => p.startsWith(`${dir}/`) && INDEX_NAMES.includes(basename(p)));
  if (files.length === 0) {
    return { note: `${dir}/ has no README.md or index.md, so no count is stated there`, files: [] };
  }
  return {
    note: null,
    files,
    records,
    statuses: b.columns,
    idPattern: idPatternFor([...records.keys()]),
  };
}

const INDEX_NAMES = ['README.md', 'index.md'];
const basename = (p) => p.slice(p.lastIndexOf('/') + 1);

/**
 * A declared record set: any directory of files with an id and a status, and
 * the index that summarises them. The board is the built-in supplier because a
 * gate already parses it; this is the same check for the next one — a debt
 * ledger, an ADR index — without a gate of its own.
 */
function declaredIndex(spec, paths, reader) {
  const where = 'mergeCheck.indexes';
  const index = String(spec?.index ?? '').trim();
  const recordGlob = String(spec?.records ?? '').trim();
  if (index === '' || recordGlob === '') {
    return { note: `${where}: an entry needs \`index\` and \`records\` — ignored`, files: [] };
  }
  const statusKey = spec.statusKey ?? 'status';
  const idPattern = spec.idPattern ?? null;
  const matches = globMatcher([recordGlob]);
  const files = paths.filter((p) => matches(p));
  reader.prime(files);
  const records = new Map();
  for (const path of files) {
    const text = reader.read(path);
    if (text === null) continue;
    let id = null;
    if (spec.idFrom === 'name') {
      const m = idPattern === null ? null : new RegExp(idPattern).exec(basename(path));
      id = m === null ? null : m[0];
    }
    const fm = splitFrontMatter(text);
    const parsed = fm.frontMatter === null ? {} : parseYamlSubset(fm.frontMatter);
    if (id === null) id = String(parsed[spec.idKey ?? 'id'] ?? '').trim() || null;
    if (id === null) continue;
    records.set(id, { status: String(parsed[statusKey] ?? '').trim(), path });
  }
  if (records.size === 0) return { note: `${where}: ${recordGlob} matched no records`, files: [] };
  if (!paths.includes(index)) {
    return { note: `${where}: ${index} is not in the merge result`, files: [] };
  }
  return {
    note: null,
    files: [index],
    records,
    statuses: spec.statuses ?? [...new Set([...records.values()].map((r) => r.status))].filter(Boolean),
    idPattern: idPattern ?? idPatternFor([...records.keys()]),
  };
}

/**
 * The id grammar, derived from the ids that exist.
 *
 * A pattern wide enough to match an id that is NOT a record is what makes
 * MC11 — "the index names a record that does not exist" — possible at all, so
 * this generalises the shape rather than listing the known ids: the prefixes
 * seen, then letters and digits.
 */
function idPatternFor(ids) {
  const prefixes = [...new Set(ids.map((id) => /^([A-Za-z]+)[-_]/.exec(id)?.[1]).filter(Boolean))];
  if (prefixes.length === 0) return null;
  return `\\b(?:${prefixes.join('|')})-[A-Za-z]{0,3}\\d+\\b`;
}

function cannotRun(code, message) {
  return {
    status: EXIT.CANNOT_RUN,
    findings: [{ code, level: 'cannot-run', path: null, line: null, message }],
    notes: [],
    base: null,
    mergeKind: null,
    tree: null,
    counts: { files: 0, spaces: 0, claims: 0, citations: 0, skipped: 0, dirty: 0 },
  };
}

export function render(result, { json = false } = {}) {
  if (json) return JSON.stringify({ ...result, version: VERSION }, null, 2);
  const out = [];
  if (result.status === EXIT.CANNOT_RUN) {
    out.push(`[${NAME}] ? ${result.findings[0].code}  CANNOT RUN — ${result.findings[0].message}`);
    return withVersion(out);
  }
  for (const f of result.findings) {
    out.push(`[${NAME}] ✗ ${f.path}${f.line ? `:${f.line}` : ''}  ${f.code}  ${f.message}`);
  }
  for (const n of result.notes) out.push(`[${NAME}]   note: ${n}`);
  const c = result.counts;
  const tail = `${c.files} file(s) in the merge result, ${c.spaces} number space(s), `
    + `${c.claims} stated count(s), ${c.citations} citation(s)`
    + (c.skipped > 0 ? ` (${c.skipped} not judged)` : '');
  out.push(result.findings.length === 0
    ? `[${NAME}] ✓ ${tail}`
    : `[${NAME}] ✗ ${result.findings.length} finding(s) — ${tail}`);
  return withVersion(out);
}

function isMain() {
  if (process.argv[1] === undefined) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

export const ARGV = { flags: ['json'], options: ['config', 'root', 'base'] };

export function optionsFrom(parsed) {
  return {
    configPath: parsed.options.config ?? null,
    root: parsed.options.root ?? null,
    base: parsed.options.base ?? null,
  };
}

if (isMain()) {
  let argv;
  try {
    argv = parseArgv(process.argv.slice(2), ARGV);
  } catch (err) {
    if (!(err instanceof ArgvError)) throw err;
    process.stderr.write(`[${NAME}] ? MC00  CANNOT RUN — ${err.message}\n`);
    process.exit(EXIT.CANNOT_RUN);
  }
  const result = await mergeCheck(optionsFrom(argv));
  say(`${render(result, { json: argv.flags.json === true })}\n`, result.status);
}
