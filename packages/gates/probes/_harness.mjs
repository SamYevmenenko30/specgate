/**
 * _harness.mjs — the fixture machinery for gate probes.
 *
 * A probe plants ONE known defect in a scratch repository and asserts what the
 * gate says about it. Two rules, both learned the hard way:
 *
 *   1. A PROBE NEVER ASSERTS ONLY AN EXIT CODE. A gate that died on an
 *      unresolved import also exits non-zero. Every probe reads the gate's own
 *      text, and every assertion message carries that text.
 *   2. THE PROBE SET CONTAINS A BASELINE. A gate that fails everything passes
 *      every probe that only ever plants defects.
 */

import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync, symlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const GATES = resolve(HERE, '..');

export const BASE_SPEC = `---
id: DEMO-1
kind: feature
---

## Statements

- **S1 — the gate reads a statement**
- **S2 — the gate reads a second one**

## Acceptance criteria

| criterion | statements |
|---|---|
| AC1 | S1 |
| AC2 | S2 |

## Open questions

- **Q1 — is one answered question enough?**
  - **Answer:** yes, and this line is what makes it answered.
`;

/**
 * @param {{ config?: object, specs?: Record<string,string>, realpath?: boolean }} opts
 *   `realpath: false` leaves the directory at its /var spelling instead of
 *   /private/var. It is NOT on its own the shape that disabled six gates in a
 *   source repository — measured: with the gate reached by its real path the
 *   string compare in a naive main guard is still true, so a probe resting on
 *   the working directory alone passes with the bug in place. The trap needs
 *   the GATE's path to be non-canonical: `runGateViaSymlink`. The symlink
 *   probes use both.
 */
export function scratch({
  config = {}, specs = { 'DEMO-1.md': BASE_SPEC }, files = {}, realpath = true,
} = {}) {
  const raw = mkdtempSync(join(tmpdir(), 'specgate-probe-'));
  const dir = realpath ? realpathSync(raw) : raw;
  if (config !== null) {
    writeFileSync(
      join(dir, 'specgate.config.mjs'),
      `export default ${JSON.stringify({ ticketPrefixes: ['DEMO'], ...config }, null, 2)};\n`,
    );
  }
  const specsDir = join(dir, 'docs', 'specs');
  mkdirSync(specsDir, { recursive: true });
  for (const [name, body] of Object.entries(specs)) {
    writeFileSync(join(specsDir, name), body);
  }
  // Anything else the probe needs, at its own path: the markdown a link gate
  // reads, the cards a board gate reads. `specs` stays for the spec corpus
  // because every spec probe wants it and none of them wants a path.
  for (const [name, body] of Object.entries(files)) {
    const at = join(dir, name);
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, body);
  }
  return {
    dir,
    /** One more file after the fixture is built — the shape a probe needs when
     *  the point is that the file is NOT committed. */
    write(name, body) {
      const at = join(dir, name);
      mkdirSync(dirname(at), { recursive: true });
      writeFileSync(at, body);
    },
    cleanup: () => rmSync(raw, { recursive: true, force: true }),
  };
}

/**
 * A scratch GIT repository: the base state committed on `main`, then a branch
 * with whatever the probe wants changed.
 *
 * `--touched` is the scope every source gate uses, so a probe for it needs real
 * history — a fixture directory cannot have a merge base. The git here is
 * pinned: no global config, no template hooks, no signing. A probe that picks
 * up the machine's git configuration is a probe that passes or fails for
 * reasons nobody wrote down.
 */
export function gitScratch({
  config = {}, specs = { 'DEMO-1.md': BASE_SPEC }, files = {},
  branch = {}, branchFiles = {}, message = 'work', realpath = true, commits = [],
  baseCommits = [],
} = {}) {
  const s = scratch({ config, specs, files, realpath });
  const git = (...args) => {
    const res = spawnSync('git', ['-C', s.dir, ...args], {
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_SYSTEM: '/dev/null',
        GIT_AUTHOR_NAME: 'probe', GIT_AUTHOR_EMAIL: 'probe@example.invalid',
        GIT_COMMITTER_NAME: 'probe', GIT_COMMITTER_EMAIL: 'probe@example.invalid',
      },
    });
    if (res.status !== 0) {
      throw new ProbeFailure(`git ${args.join(' ')} failed in the fixture:\n${res.stdout}${res.stderr}`);
    }
    return (res.stdout ?? '').trim();
  };
  git('init', '--template=', '-b', 'main', '-q');
  git('add', '-A');
  git('-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'base');
  git('checkout', '-q', '-b', 'work');
  let changed = false;
  for (const [name, body] of Object.entries(branch)) {
    const file = join(s.dir, 'docs', 'specs', name);
    if (body === null) rmSync(file, { force: true });
    else writeFileSync(file, body);
    changed = true;
  }
  // `branchFiles` is the same thing at an arbitrary path: a gate probe needs to
  // change a gate, which does not live under docs/specs.
  for (const [name, body] of Object.entries(branchFiles)) {
    const file = join(s.dir, name);
    if (body === null) {
      rmSync(file, { force: true });
    } else {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, body);
    }
    changed = true;
  }
  if (changed) {
    git('add', '-A');
    git('-c', 'commit.gpgsign=false', 'commit', '-q', '-m', message);
  }
  // `commits` is the same thing one step at a time, because some shapes only
  // exist ACROSS commits: a test added by one commit and bent by a later one
  // looks like an addition to `git diff base..HEAD`, and a one-commit fixture
  // cannot plant it at all.
  for (const commit of commits) {
    for (const [name, body] of Object.entries(commit.files ?? {})) {
      const file = join(s.dir, name);
      if (body === null) {
        rmSync(file, { force: true });
      } else {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, body);
      }
    }
    for (const [from, to] of commit.renames ?? []) {
      git('mv', from, to);
    }
    git('add', '-A');
    git('-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', commit.message ?? 'work');
  }
  // `baseCommits` is the shape W8 lives in and NOTHING ELSE here could plant:
  // commits that land on the BASE after this branch left it, so that both
  // sides have moved. Every other fixture in this file gives the base no
  // commits of its own, which makes the merge a fast-forward — and a
  // fast-forward cannot hold a number claimed by two sides.
  if (baseCommits.length > 0) {
    git('checkout', '-q', 'main');
    for (const commit of baseCommits) {
      for (const [name, body] of Object.entries(commit.files ?? {})) {
        const file = join(s.dir, name);
        if (body === null) {
          rmSync(file, { force: true });
        } else {
          mkdirSync(dirname(file), { recursive: true });
          writeFileSync(file, body);
        }
      }
      git('add', '-A');
      git('-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', commit.message ?? 'base moves on');
    }
    git('checkout', '-q', 'work');
  }
  return { ...s, git };
}

export function runGate(dir, gate = 'spec-gate', args = [], env = null) {
  return runScript(dir, join(GATES, `${gate}.mjs`), args, env);
}

/**
 * A script in `tools/` — the measurement commands, which run only from a
 * checkout and are not part of the published package.
 *
 * It exists because a tool nobody can point at a fixture is a tool nobody can
 * probe: `adoption-dashboard.mjs` grew `--repo`, `--ledger` and `--out` for
 * this, and the three of them are useful to an operator for the same reason.
 */
export function runTool(dir, tool, args = [], env = null) {
  return runScript(dir, join(GATES, '..', '..', 'tools', `${tool}.mjs`), args, env);
}

/** The CLI itself, for the commands that are not a gate file of their own
 *  (`lights`, `gates`, `init`). */
export function runCli(dir, args = [], env = null) {
  return runScript(dir, join(GATES, '..', 'cli', 'bin', 'specgate.mjs'), args, env);
}

/**
 * The same gate, reached THROUGH A SYMLINK — the shape that silently disabled
 * six gates in one of the source repositories, where the main guard compared
 * `process.argv[1]` with `fileURLToPath(import.meta.url)` as strings. Measured
 * here: through a link those two differ (`/var/…/gate.mjs` against
 * `/Users/…/gate.mjs`), the guard reads false, and the gate exits 0 having run
 * nothing.
 *
 * The earlier version of these probes only put the WORKING DIRECTORY at a /var
 * spelling and ran the gate by its real path. Measured: the string compare is
 * then TRUE, so the probe passed with the broken guard in place and proved
 * nothing. Every symlink probe plants a real defect as well, so a guard that
 * refuses to run shows up as exit 0 with no output rather than as a pass.
 */
export function runGateViaSymlink(dir, gate, args = [], env = null) {
  const link = join(dir, `${gate}-via-link.mjs`);
  rmSync(link, { force: true });
  symlinkSync(join(GATES, `${gate}.mjs`), link);
  return runScript(dir, link, args, env);
}

function runScript(dir, script, args = [], env = null) {
  const res = spawnSync(process.execPath, [script, ...args], {
    cwd: dir, encoding: 'utf8', timeout: 30_000,
    // `env` only where a probe needs it: a gate that reads CI's environment
    // (the PR's labels) has to be probed through that environment, not around
    // it. `null` keeps the process's own, which is what every other probe wants.
    ...(env ? { env: { ...process.env, ...env } } : {}),
  });
  return {
    status: res.status,
    out: `${res.stdout ?? ''}${res.stderr ?? ''}`,
    signal: res.signal,
  };
}

export class ProbeFailure extends Error {}

export function assertStatus(res, want, what) {
  if (res.status !== want) {
    throw new ProbeFailure(
      `${what}: expected exit ${want}, got ${res.status}${res.signal ? ` (signal ${res.signal})` : ''}\n` +
      `--- gate output ---\n${res.out || '(nothing)'}`,
    );
  }
}

/**
 * Whitespace is collapsed on BOTH sides before matching.
 *
 * MEASURED, three times in one day: a probe asserted a phrase that was present
 * in the gate's output and split across a line break, and reported it missing.
 * Those probes were checking the reflow, not the claim — and a probe that fails
 * when a sentence rewraps teaches people to stop rewrapping sentences.
 *
 * A probe that genuinely cares about layout asserts on `res.out` itself.
 */
export function assertOut(res, needle, what) {
  const flat = (t) => String(t).replace(/\s+/g, ' ');
  if (!flat(res.out).includes(flat(needle))) {
    throw new ProbeFailure(
      `${what}: expected the output to mention ${JSON.stringify(needle)}\n` +
      `--- gate output ---\n${res.out || '(nothing)'}`,
    );
  }
}

export function assertNotOut(res, needle, what) {
  const flat = (t) => String(t).replace(/\s+/g, ' ');
  if (flat(res.out).includes(flat(needle))) {
    throw new ProbeFailure(
      `${what}: the output must NOT mention ${JSON.stringify(needle)}\n` +
      `--- gate output ---\n${res.out}`,
    );
  }
}

/** Replace exactly once, and fail loudly if the anchor is not there — a probe
 *  whose mutation silently did nothing is a probe that proves nothing. */
export function mutate(text, from, to) {
  const i = text.indexOf(from);
  if (i === -1) throw new ProbeFailure(`probe fixture has no anchor ${JSON.stringify(from)}`);
  if (text.indexOf(from, i + from.length) !== -1) {
    throw new ProbeFailure(`probe anchor ${JSON.stringify(from)} is not unique`);
  }
  return text.slice(0, i) + to + text.slice(i + from.length);
}
