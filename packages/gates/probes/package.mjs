/**
 * probes/package.mjs — the claims that make this usable in ANY JavaScript
 * repository, rather than only in the one it was written in.
 *
 * None of these is about a gate's rules. They are the properties that decide
 * whether `npx specgate` works in somebody else's project, and every one of
 * them would rot silently:
 *
 *   1. NO INSTALL, NO WORKSPACE, NO PARTICULAR PACKAGE MANAGER. Nothing here
 *      is imported by package name. A bare specifier resolves through
 *      `node_modules`, which means an install — measured: before the relative
 *      hop existed, a copy of this repository without `node_modules` could not
 *      run a single gate. Two probes guard it: one static (fast, names the
 *      file) and one that actually runs the gates from a tree with no
 *      `node_modules` anywhere.
 *   2. THE INSTALLED LAYOUT WORKS. Under `node_modules/specgate/` the gates
 *      must still find their own version rather than the consumer's, and the
 *      `bin` and `exports` the manifest promises must resolve.
 *   3. A CONFIG IN WHATEVER DIALECT THE REPOSITORY ALREADY USES — `.mjs`,
 *      `.js`, `.cjs`, `.json`. A tool that demands ESM of a CommonJS project
 *      is not universal.
 *   4. THE SKILLS LOAD. A skill whose front matter is wrong is a dead gate with
 *      no error message.
 */

import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';

import { GATES, runGate, assertOut, assertNotOut, assertStatus, ProbeFailure } from './_harness.mjs';

const OK = 0;

const ROOT = resolve(GATES, '../..');

/** What a published copy carries, by the manifest's own `files` list. */
const SHIPPED = ['package.json', 'packages', 'presets', 'templates', 'skills'];

const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const readJson = (p) => JSON.parse(read(p));
const manifest = () => readJson('package.json');

/**
 * A scratch directory holding a consumer project with this package installed
 * under its `node_modules` — the layout `npm i -D specgate` produces, and the
 * one every path in here has to survive.
 *
 * A real copy, never a symlink: Node resolves a symlinked module's realpath, so
 * a symlink would land back in this checkout, find its `node_modules` and its
 * manifest, and the probe would pass while proving nothing.
 */
function installed({ hostVersion = '9.9.9', files = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'specgate-pkg-'));
  const pkg = join(dir, 'node_modules', 'specgate');
  mkdirSync(pkg, { recursive: true });
  for (const entry of SHIPPED) {
    cpSync(join(ROOT, entry), join(pkg, entry), {
      recursive: true,
      // pnpm puts a node_modules in every workspace package, not just the root;
      // the first version of this probe copied three of them and its own guard
      // below caught it.
      filter: (src) => basename(src) !== 'node_modules',
    });
  }
  writeFileSync(join(dir, 'package.json'),
    JSON.stringify({ name: 'host-project', version: hostVersion, private: true }, null, 2));
  for (const [name, body] of Object.entries(files)) {
    const at = join(dir, name);
    mkdirSync(join(at, '..'), { recursive: true });
    writeFileSync(at, body);
  }
  return {
    dir,
    cli: join(pkg, 'packages', 'cli', 'bin', 'specgate.mjs'),
    pkg,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

const run = (cwd, cli, args) => {
  const res = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8', timeout: 30_000 });
  return { status: res.status, out: `${res.stdout ?? ''}${res.stderr ?? ''}` };
};

const LINKED_REPO = {
  'specgate.config.mjs': "export default { ticketPrefixes: ['ABC'] };\n",
  'README.md': 'see [the note](docs/note.md)\n',
  'docs/note.md': 'back to [the readme](../README.md)\n',
};

/** Every gate that takes `--config`. One list: a cross-gate property checked
 *  against four of five gates is a property the fifth quietly does not have. */
const GATES_WITH_A_CONFIG = ['spec-gate', 'docs-links', 'board', 'gate-change', 'test-guard'];

export const probes = [
  {
    id: 'no-bare-specifiers',
    name: 'nothing in the repository is imported by package name',
    run() {
      // The cheap guard, and the one that names the offending file. The probe
      // below proves the consequence; this one finds the cause in 20 ms.
      const offenders = [];
      const walk = (dir) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          if (entry.name === 'node_modules' || entry.name === '.git') continue;
          const at = join(dir, entry.name);
          if (entry.isDirectory()) { walk(at); continue; }
          if (!entry.name.endsWith('.mjs')) continue;
          const text = readFileSync(at, 'utf8');
          for (const m of text.matchAll(/^\s*(?:import|export)[^\n]*?from\s+'(@specgate\/[^']+|specgate)'/gm)) {
            offenders.push(`${at.slice(ROOT.length + 1)} → ${m[1]}`);
          }
        }
      };
      walk(ROOT);
      if (offenders.length > 0) {
        throw new ProbeFailure(
          'imported by package name, which needs an install to resolve:\n' +
          offenders.map((o) => `  ${o}`).join('\n') +
          '\nUse a relative path (see packages/gates/_core.mjs for why).',
        );
      }
    },
  },
  {
    id: 'runs-with-no-install',
    name: 'the gates run from a tree with no node_modules, against a project elsewhere',
    run() {
      const s = installed({ files: LINKED_REPO });
      try {
        const stray = findNodeModules(s.pkg);
        if (stray) throw new ProbeFailure(`the copy still has node_modules at ${stray} — it proves nothing`);
        const res = run(s.dir, s.cli, ['docs-links']);
        if (res.status !== OK) {
          throw new ProbeFailure(
            'the gates do not run without an install — something is imported by package name ' +
            `again.\nexit ${res.status}\n--- output ---\n${res.out || '(nothing)'}`,
          );
        }
        if (!res.out.includes('2 relative link(s)')) {
          throw new ProbeFailure(`the gate ran but read the wrong tree:\n${res.out}`);
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'version-is-this-package-not-the-consumers',
    name: 'installed under node_modules, a gate reports its own version and not the host project\'s',
    run() {
      const s = installed({ hostVersion: '9.9.9', files: LINKED_REPO });
      try {
        const res = run(s.dir, s.cli, ['docs-links']);
        assertOut(res, ` · specgate ${manifest().version}`, 'installed copy reports the wrong version');
        if (res.out.includes('9.9.9')) {
          throw new ProbeFailure(`the gate reported the HOST project's version:\n${res.out}`);
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'version-is-this-package-not-a-nearer-one',
    name: 'a package.json closer to the gate than the root one does not become the version',
    run() {
      // The repository had three inner manifests until the packages collapsed
      // into one. If one ever comes back, the walk must step over it rather
      // than report its version on every verdict line.
      const s = installed({ files: LINKED_REPO });
      try {
        writeFileSync(join(s.pkg, 'packages', 'core', 'package.json'),
          JSON.stringify({ name: '@specgate/core', version: '0.0.1' }));
        const res = run(s.dir, s.cli, ['docs-links']);
        assertOut(res, ` · specgate ${manifest().version}`, 'a nearer manifest decided the version');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'bin-and-exports-resolve',
    name: 'the bin the manifest promises is executable, and every export path exists',
    run() {
      const m = manifest();
      const bin = m.bin?.specgate;
      if (!bin) throw new ProbeFailure('no bin in the manifest — `npx specgate` would not exist');
      const binPath = join(ROOT, bin);
      if (!existsSync(binPath)) throw new ProbeFailure(`bin points at ${bin}, which does not exist`);
      if ((statSync(binPath).mode & 0o111) === 0) {
        throw new ProbeFailure(`${bin} is not executable — npm links it as a command`);
      }
      if (!readFileSync(binPath, 'utf8').startsWith('#!')) {
        throw new ProbeFailure(`${bin} has no shebang — it would be run as a shell script`);
      }
      for (const [subpath, target] of Object.entries(m.exports ?? {})) {
        if (!existsSync(join(ROOT, target))) {
          throw new ProbeFailure(`exports["${subpath}"] points at ${target}, which does not exist`);
        }
      }
      // Everything the manifest promises to ship has to be there to ship.
      for (const entry of m.files ?? []) {
        if (!existsSync(join(ROOT, entry))) {
          throw new ProbeFailure(`files lists ${entry}, which does not exist`);
        }
      }
    },
  },
  {
    id: 'config-in-any-dialect',
    name: 'a config written as .mjs, .js, .cjs or .json all load',
    run() {
      // A tool that demands ESM of a CommonJS project is not universal, and
      // "universal" is the whole claim. `import()` hands back module.exports as
      // the default export, so all four dialects arrive the same way.
      const dialects = {
        'specgate.config.mjs': "export default { ticketPrefixes: ['ABC'] };\n",
        'specgate.config.js': "module.exports = { ticketPrefixes: ['ABC'] };\n",
        'specgate.config.cjs': "module.exports = { ticketPrefixes: ['ABC'] };\n",
        'specgate.config.json': '{ "ticketPrefixes": ["ABC"] }\n',
      };
      const { 'specgate.config.mjs': _esm, ...withoutConfig } = LINKED_REPO;
      for (const [name, body] of Object.entries(dialects)) {
        const s = installed({ files: { ...withoutConfig, [name]: body } });
        try {
          // `.js` is CommonJS here, because the host project declares no type —
          // which is the case this exists for.
          const res = run(s.dir, s.cli, ['docs-links', '--config', join(s.dir, name)]);
          if (res.status !== OK) {
            throw new ProbeFailure(`a ${name} config did not load:\nexit ${res.status}\n${res.out}`);
          }
        } finally { s.cleanup(); }
      }
    },
  },
  {
    id: 'every-gate-stamps-its-version',
    name: 'every gate carries the version on its verdict line',
    run() {
      const version = manifest().version;
      for (const gate of GATES_WITH_A_CONFIG) {
        const res = runGate(ROOT, gate, ['--config', join(ROOT, 'specgate.config.mjs')]);
        assertOut(res, ` · specgate ${version}`, `${gate} does not stamp its version`);
      }
    },
  },
  {
    id: 'the-gate-table-agrees-with-the-cli',
    name: 'every gate in docs/gates.md is one the CLI knows, in the state the table claims',
    run() {
      const table = readFileSync(join(ROOT, 'docs/gates.md'), 'utf8');
      const rows = [];
      for (const line of table.split('\n')) {
        // The gate table's rows, and only those: five cells, the last of which
        // is `**ported**`, a backlog id, or a word like `adapter` for a row
        // that is deliberately somebody else's job.
        const m = /^\|\s*([a-z][a-z:-]*)\s*\|(?:[^|]*\|){3}\s*([^|]+?)\s*\|\s*$/.exec(line);
        if (m) rows.push({ gate: m[1], state: m[2] });
      }
      if (rows.length < 8) {
        throw new ProbeFailure(`parsed only ${rows.length} rows out of the gate table — the parser or the table moved`);
      }
      const res = spawnSync(process.execPath, [join(ROOT, 'packages/cli/bin/specgate.mjs'), 'gates'], {
        encoding: 'utf8', timeout: 30_000,
      });
      if (res.status !== 0) throw new ProbeFailure(`\`specgate gates\` failed: ${res.stdout}${res.stderr}`);
      const cli = new Map();
      for (const line of String(res.stdout).split('\n')) {
        const m = /^(\S+)\s+(ported|not ported)\s+(\S+)/.exec(line.trim());
        if (m) cli.set(m[1], { ported: m[2] === 'ported', card: m[3] });
      }
      for (const { gate, state } of rows) {
        // A row whose "here" column names neither this framework nor a card is
        // a gate somebody else owns (`lint` → the repository's own linter).
        if (!/^\*\*ported\*\*$|^SG-[A-Z]\d+$/.test(state)) continue;
        const known = cli.get(gate);
        if (!known) {
          throw new ProbeFailure(
            `docs/gates.md has a row for \`${gate}\` and the CLI does not know it. Typed as a ` +
            'command it answers "unknown command" instead of exit 2 naming its backlog item — ' +
            'which is exactly the "a dead gate with no error message" shape this set exists to end.',
          );
        }
        const wantPorted = state === '**ported**';
        if (known.ported !== wantPorted) {
          throw new ProbeFailure(
            `docs/gates.md calls \`${gate}\` ${wantPorted ? 'ported' : state} and the CLI says ` +
            `${known.ported ? 'ported' : `not ported (${known.card})`}. One of the two is lying to a reader.`,
          );
        }
        if (!wantPorted && known.card !== state) {
          throw new ProbeFailure(
            `docs/gates.md sends a reader of \`${gate}\` to ${state} and the CLI to ${known.card}`,
          );
        }
      }
    },
  },
  {
    id: 'a-named-config-that-is-not-there',
    name: 'every gate answers 2 for a --config that does not exist, not a stack trace',
    run() {
      for (const gate of GATES_WITH_A_CONFIG) {
        const res = runGate(ROOT, gate, ['--config', join(ROOT, 'does-not-exist.mjs')]);
        assertStatus(res, 2, `${gate} with a config that is not there`);
        assertOut(res, 'no such file', `${gate} must say what is wrong`);
        // The defect this probe exists for: `import()` of a missing path threw
        // ERR_MODULE_NOT_FOUND, which left exit 1 and a stack trace — "fail"
        // where the truth was "this gate never ran". It was in every gate at
        // once, because they all load the config through one function.
        assertNotOut(res, 'ERR_MODULE_NOT_FOUND', `${gate} must not crash`);
      }
    },
  },
];

function findNodeModules(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (entry.name === 'node_modules') return join(dir, entry.name);
    const found = findNodeModules(join(dir, entry.name));
    if (found) return found;
  }
  return null;
}
