/**
 * Probes for arch-check, and for the YAML subset it reads.
 *
 * Two halves, and the split is the lesson of this card:
 *
 * 1. **Planted defects** in scratch repositories — an undeclared import, a
 *    stale passport, a cycle, a facade leak. One per refusal.
 *
 * 2. **The eight defects that two real corpora found**, each as its own probe.
 *    This gate and its parser were run against the model file and all 17
 *    passports of the repositories it was ported from, and **eight defects came
 *    out of that and none out of reading the grammar** — four in the YAML
 *    subset, two in the export scanner, one in how a declared dependency is
 *    spelled, one in which files belong to a module at all.
 *
 * Those corpora are other people's repositories and are not committed, so no
 * probe here reads them: a pack that goes red on another machine is worse than
 * one that is honest about what it covers. What is committed is each defect as
 * a case the probe below can plant — synthesised from the construct the real
 * file used, which is strictly better, because it runs everywhere. The run
 * itself, with its numbers, is the card's evidence rather than a probe's.
 */

import {
  gitScratch, runGate, assertStatus, assertOut, assertNotOut, ProbeFailure,
} from './_harness.mjs';

import {
  parseModelYaml, parseModel, buildModel, mapAgreesWithPassports, moduleOfPath,
  importsOf, targetModuleOf, cycles, exportsOf, list,
} from '../_core.mjs';

const KEYS = { modules: 'modules', name: 'name', dependsOn: 'dependsOn', exports: 'exports', layers: 'platform' };

/** A module, as files. */
function mod(name, { deps = [], extra = {}, exportsLine = null } = {}) {
  const imports = deps.map((d) => `import { thing } from '../${d}/index.mjs';`).join('\n');
  return {
    [`src/modules/${name}/index.mjs`]: exportsLine ?? `${imports}\nexport const ${name} = () => thing;\n`,
    [`src/modules/${name}/domain/rule.mjs`]: 'export const rule = 1;\n',
    ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [`src/modules/${name}/${k}`, v])),
  };
}

function mapYaml(modules) {
  const body = modules.map(({ name, deps = [] }) =>
    `  - name: ${name}\n    dependsOn: [${deps.join(', ')}]`).join('\n');
  return `version: 1\nmodules:\n${body}\n`;
}

function repo({ map = null, passports = null, files = {}, config = {} } = {}) {
  return gitScratch({
    config: {
      ticketPrefixes: ['DEMO'],
      architecture: {
        map: map === null ? null : 'architecture.yaml',
        passports,
        modulesDir: 'src/modules',
        sourceExtensions: ['.mjs'],
        ...config,
      },
    },
    files: { ...(map === null ? {} : { 'architecture.yaml': map }), ...files },
  });
}

const run = (s, args = []) => runGate(s.dir, 'arch-check', args);

function verdict(s, args = []) {
  const res = runGate(s.dir, 'arch-check', ['--json', ...args]);
  try {
    return { res, parsed: JSON.parse(res.out) };
  } catch (err) {
    throw new ProbeFailure(`--json did not produce JSON (${err.message}):\n${res.out.slice(0, 600)}`);
  }
}

/** Every construct the subset refuses, one row each. */
const YAML_REFUSALS = [
  {
    id: 'an-anchor',
    text: 'modules:\n  - name: a\n    dependsOn: &deps [b]\n',
    needle: 'anchor or alias',
    why: 'the value is elsewhere in the file, so ignoring it would read this key as empty while '
      + "it holds another key's content",
  },
  {
    id: 'a-second-document',
    text: 'modules:\n  - name: a\n---\nmodules:\n  - name: b\n',
    needle: 'a second YAML document',
    why: 'the second would be silently dropped and which one is the model would be a guess',
  },
  {
    id: 'a-tab-in-the-indentation',
    text: 'modules:\n\t- name: a\n',
    needle: 'contains a TAB',
    why: 'an editor renders it as whatever width it likes, so the nesting a human sees is not the '
      + 'nesting a parser computes',
  },
  {
    id: 'an-unclosed-flow-list',
    text: 'modules: [a, b\n',
    needle: 'never closes',
    why: 'the rest of the file would be swallowed into it',
  },
  {
    id: 'a-value-and-a-block',
    text: 'modules: a\n  b: c\n',
    needle: 'has a value on its own line AND an indented block',
    why: 'one of the two is a mistake and nothing can tell which',
  },
  {
    id: 'a-line-nothing-can-place',
    text: 'modules:\n  - name: a\nthis is not yaml at all\n',
    needle: 'nothing here can place it',
    why: 'a skipped line is how a dropped `dependsOn` turns an undeclared import into a pass',
  },
];

export const probes = [
  {
    id: 'baseline',
    baseline: true,
    name: 'a tree that agrees with its model passes, and says what it checked',
    run() {
      const s = repo({
        map: mapYaml([{ name: 'alpha', deps: ['beta'] }, { name: 'beta' }]),
        files: { ...mod('alpha', { deps: ['beta'] }), ...mod('beta') },
      });
      try {
        const { res, parsed } = verdict(s);
        assertStatus(res, 0, 'a tree that agrees with its model');
        if (parsed.counts.declared !== 2 || parsed.counts.onDisk !== 2 || parsed.counts.edges !== 1) {
          throw new ProbeFailure(`the counts must be measured, not assumed: ${JSON.stringify(parsed.counts)}`);
        }
        assertOut(run(s), 'the tree agrees with the model', 'and it says so in words');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'no-model-is-cannot-run',
    name: 'no model is CANNOT RUN — "nothing declared" and "the tree agrees" are different answers',
    run() {
      const s = repo({ files: mod('alpha') });
      try {
        const res = run(s);
        assertStatus(res, 2, 'a repository with no model');
        assertOut(res, 'AC00', 'with its own code');
        assertOut(res, 'different answers', 'and why it is not a pass');
        assertNotOut(res, 'agrees with the model', 'it must not look green');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'an-undeclared-import-fails',
    name: 'a cross-module import the model does not declare is AC03',
    run() {
      const s = repo({
        map: mapYaml([{ name: 'alpha' }, { name: 'beta' }]),
        files: { ...mod('alpha', { deps: ['beta'] }), ...mod('beta') },
      });
      try {
        const { res, parsed } = verdict(s);
        assertStatus(res, 1, 'an undeclared coupling');
        if (!parsed.findings.some((f) => f.code === 'AC03')) {
          throw new ProbeFailure(
            'an undeclared cross-module import passed. This is the gate\'s whole reason to exist: '
            + 'a boundary lint rule is generic and would allow the edge, so declaring it is what '
            + `makes a new coupling appear in a diff. Got ${JSON.stringify(parsed.findings.map((f) => f.code))}`,
          );
        }
        assertOut(run(s), 'a reviewed decision', 'and why the declaration matters');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-declared-edge-nobody-uses-is-a-note',
    name: 'a stale model is a note by default, and `fail` makes it a finding',
    run() {
      const fixture = {
        map: mapYaml([{ name: 'alpha', deps: ['beta'] }, { name: 'beta' }]),
        files: { ...mod('alpha'), ...mod('beta') },
      };
      const s = repo(fixture);
      try {
        const { res, parsed } = verdict(s);
        assertStatus(res, 0, 'a declared edge no import uses, under the default');
        // It used to be a bare sentence in `notes`, which made the soft form
        // uncountable, unprobeable and absent from --json — so this probe could
        // only ask whether SOMETHING was said. It is a finding at level `note`
        // now (SG-E3), and asserting the CODE is what the old shape could not
        // do: `every-refusal-has-a-probe` reads codes, and AC04's soft half was
        // invisible to it.
        const note = parsed.findings.find((f) => f.code === 'AC04');
        if (note === undefined || note.level !== 'note') {
          throw new ProbeFailure(
            'a stale declaration is AC04 at level `note`, not a sentence in `notes`: '
            + JSON.stringify(parsed.findings.map((f) => `${f.code}:${f.level}`)),
          );
        }
        // And the summary must not CLAIM agreement over the top of it. The
        // phrase was conditional on the exit code, which a note does not
        // change, so the gate printed "the tree agrees with the model" one
        // line under a note saying a declared edge is unused. Read from the
        // TEXT render, because `verdict()` above asks for --json and a summary
        // line is a thing only the renderer has.
        const text = runGate(s.dir, 'arch-check');
        assertOut(text, '1 note(s)', 'the summary counts the note');
        assertNotOut(text, 'the tree agrees with the model', 'and does not claim agreement over it');
      } finally { s.cleanup(); }
      const strict = repo({ ...fixture, config: { declaredUnused: 'fail' } });
      try {
        const { res, parsed } = verdict(strict);
        assertStatus(res, 1, 'the same tree with declaredUnused: fail');
        if (!parsed.findings.some((f) => f.code === 'AC04')) {
          throw new ProbeFailure(`'fail' must make it AC04: ${JSON.stringify(parsed.findings.map((f) => f.code))}`);
        }
      } finally { strict.cleanup(); }
    },
  },
  {
    id: 'a-cycle-is-found-and-the-base-copy-does-not-check-it',
    name: 'AC09: the one model defect no single diff reveals',
    run() {
      const s = repo({
        map: mapYaml([
          { name: 'alpha', deps: ['beta'] },
          { name: 'beta', deps: ['gamma'] },
          { name: 'gamma', deps: ['alpha'] },
        ]),
        files: {
          ...mod('alpha', { deps: ['beta'] }),
          ...mod('beta', { deps: ['gamma'] }),
          ...mod('gamma', { deps: ['alpha'] }),
        },
      });
      try {
        const { res, parsed } = verdict(s);
        assertStatus(res, 1, 'a three-module cycle in which every edge is declared');
        const found = parsed.findings.filter((f) => f.code === 'AC09');
        if (found.length !== 1) {
          throw new ProbeFailure(
            'a cycle whose every edge is DECLARED must still fail, and be reported ONCE rather '
            + `than once per member. Got ${found.length} AC09 finding(s): `
            + JSON.stringify(parsed.findings.map((f) => f.code)),
          );
        }
        assertOut(run(s), 'looks reasonable on its own', 'and why no single diff shows it');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'an-undeclared-directory-fails',
    name: 'AC01: a module nothing declares is a module no reviewer saw arrive',
    run() {
      const s = repo({ map: mapYaml([{ name: 'alpha' }]), files: { ...mod('alpha'), ...mod('ghost') } });
      try {
        const { res, parsed } = verdict(s);
        assertStatus(res, 1, 'a directory the model does not declare');
        if (!parsed.findings.some((f) => f.code === 'AC01')) {
          throw new ProbeFailure(`expected AC01: ${JSON.stringify(parsed.findings.map((f) => f.code))}`);
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-declaration-with-no-directory-fails',
    name: 'AC02: a model may describe the target; it may not be wrong about the present',
    run() {
      const s = repo({ map: mapYaml([{ name: 'alpha' }, { name: 'planned' }]), files: mod('alpha') });
      try {
        const { res, parsed } = verdict(s);
        assertStatus(res, 1, 'a declared module with no directory');
        if (!parsed.findings.some((f) => f.code === 'AC02')) {
          throw new ProbeFailure(`expected AC02: ${JSON.stringify(parsed.findings.map((f) => f.code))}`);
        }
        assertOut(run(s), 'wrong about the present', 'said in those words');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-shared-layer-may-not-know-a-module',
    name: 'AC05: a platform that imports a module is no longer shared',
    run() {
      const s = repo({
        map: mapYaml([{ name: 'alpha' }]),
        files: {
          ...mod('alpha'),
          'src/platform/db/client.mjs': "import { alpha } from '../../modules/alpha/index.mjs';\nexport const db = alpha;\n",
        },
        config: { noModuleDeps: ['src/platform/**'] },
      });
      try {
        const { res, parsed } = verdict(s);
        assertStatus(res, 1, 'a platform file importing a module');
        if (!parsed.findings.some((f) => f.code === 'AC05')) {
          throw new ProbeFailure(`expected AC05: ${JSON.stringify(parsed.findings.map((f) => f.code))}`);
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-required-files-and-the-module-root',
    name: 'AC06 and AC07: what a module must have, and what its root may hold',
    run() {
      const s = repo({
        map: mapYaml([{ name: 'alpha' }]),
        files: {
          ...mod('alpha', { extra: { 'stray.mjs': 'export const x = 1;\n' } }),
        },
        config: {
          requireFiles: ['index.mjs', 'domain', 'AGENTS.md'],
          rootAllows: ['index.mjs'],
        },
      });
      try {
        const { res, parsed } = verdict(s);
        assertStatus(res, 1, 'a module missing a required file and holding a stray one');
        const codes = parsed.findings.map((f) => f.code);
        if (!codes.includes('AC06')) throw new ProbeFailure(`expected AC06 for the missing AGENTS.md: ${JSON.stringify(codes)}`);
        if (!codes.includes('AC07')) throw new ProbeFailure(`expected AC07 for stray.mjs: ${JSON.stringify(codes)}`);
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-facade-may-not-re-export-an-adapter',
    name: 'AC08: MEASURED in one source — the facade was linted and the wiring file was not',
    run() {
      const s = repo({
        map: mapYaml([{ name: 'alpha' }]),
        files: {
          ...mod('alpha', { exportsLine: "export { Repo } from './adapters/out/repo.mjs';\n" }),
          'src/modules/alpha/adapters/out/repo.mjs': 'export class Repo {}\n',
        },
        config: { publicFiles: ['index.mjs'], mayNotReExport: ['adapters'] },
      });
      try {
        const { res, parsed } = verdict(s);
        assertStatus(res, 1, 'a facade handing out an adapter');
        if (!parsed.findings.some((f) => f.code === 'AC08')) {
          throw new ProbeFailure(`expected AC08: ${JSON.stringify(parsed.findings.map((f) => f.code))}`);
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'half-a-leak-check-is-refused-at-config-load',
    name: 'publicFiles without mayNotReExport looks configured and refuses nothing',
    run() {
      const s = repo({
        map: mapYaml([{ name: 'alpha' }]),
        files: mod('alpha'),
        config: { publicFiles: ['index.mjs'] },
      });
      try {
        const res = run(s);
        assertStatus(res, 2, 'half a leak check');
        assertOut(res, 'refuses nothing', 'said plainly');
      } finally { s.cleanup(); }
    },
  },

  // ── the passport, which is the strict tier ───────────────────────────────
  {
    id: 'a-stale-passport-fails-both-ways',
    name: 'AC10: a declared export that is gone, and an export nobody declared',
    run() {
      const s = repo({
        passports: 'module.yaml',
        files: {
          'src/modules/alpha/index.mjs': 'export const kept = 1;\nexport const undeclared = 2;\n',
          'src/modules/alpha/module.yaml': 'name: alpha\ndependsOn: []\nexports: [kept, gone]\n',
        },
        config: { indexFiles: ['index.mjs'] },
      });
      try {
        const { res, parsed } = verdict(s);
        assertStatus(res, 1, 'a passport that disagrees with its index in both directions');
        const ac10 = parsed.findings.filter((f) => f.code === 'AC10');
        if (ac10.length !== 2) {
          throw new ProbeFailure(
            'the two directions are different defects and must be reported separately: an export '
            + 'nobody declared is a surface nobody agreed to keep, a declaration that is gone is '
            + `the stale half of a boundary. Got ${ac10.length}: ${JSON.stringify(parsed.findings.map((f) => f.code))}`,
          );
        }
        const plain = run(s);
        assertOut(plain, 'undeclared', 'the undeclared name');
        assertOut(plain, 'gone', 'and the one that is gone');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-bare-export-star-is-cannot-verify',
    name: 'an unenumerable surface is unchecked, not correct',
    run() {
      const s = repo({
        passports: 'module.yaml',
        files: {
          'src/modules/alpha/index.mjs': "export * from './domain/rule.mjs';\n",
          'src/modules/alpha/domain/rule.mjs': 'export const rule = 1;\n',
          'src/modules/alpha/module.yaml': 'name: alpha\ndependsOn: []\nexports: [rule]\n',
        },
        config: { indexFiles: ['index.mjs'] },
      });
      try {
        const { res, parsed } = verdict(s);
        assertStatus(res, 2, 'an index whose surface cannot be enumerated');
        if (!parsed.findings.some((f) => f.level === 'cannot-run')) {
          throw new ProbeFailure(
            '`export *` cannot be enumerated without resolving every file it re-exports, so the '
            + 'passport is UNCHECKED. Calling it correct would be the silent pass this framework '
            + `exists to end. Got ${JSON.stringify(parsed.findings)}`,
          );
        }
        assertOut(run(s), 'unchecked rather than correct', 'said in those words');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-passport-wins-and-the-disagreement-is-named',
    name: 'AC11: the decision of 2026-11-26, as a finding rather than a tie-break',
    run() {
      const s = repo({
        map: mapYaml([{ name: 'alpha', deps: ['beta', 'ghost'] }, { name: 'beta' }]),
        passports: 'module.yaml',
        files: {
          ...mod('alpha', { deps: ['beta'] }),
          'src/modules/alpha/module.yaml': 'name: alpha\ndependsOn: [beta]\n',
          ...mod('beta'),
          'src/modules/beta/module.yaml': 'name: beta\ndependsOn: []\n',
        },
        config: { indexFiles: ['index.mjs'] },
      });
      try {
        const { res, parsed } = verdict(s);
        assertStatus(res, 1, 'a map that claims a dependency the passport does not');
        if (!parsed.findings.some((f) => f.code === 'AC11')) {
          throw new ProbeFailure(
            'the map and the passport disagreed and nothing said so. A gate reading two equal '
            + 'sources runs the one nobody edited — which is the shape SG-B3 refused in the '
            + `config. Got ${JSON.stringify(parsed.findings.map((f) => f.code))}`,
          );
        }
        const plain = run(s);
        assertOut(plain, 'passport is authoritative', 'and which one to fix');
        // The passport's value is what the EDGE checks used: `ghost` is only in
        // the map, so there must be no AC03/AC04 about it.
        if (parsed.findings.some((f) => f.code === 'AC03' && /ghost/.test(f.message))) {
          throw new ProbeFailure("the map's value was used for the edge checks; the passport's must be");
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'either-source-alone-is-an-adoption',
    name: 'a map with no module list is a note, not a refusal',
    run() {
      // MEASURED on the largest repository: its `architecture.yaml` declares
      // apps, layers, dependency rules and web domains — and NO modules. The
      // decision on SG-A9 describes a map that carries the derivable list; that
      // is the target, and a gate refusing the file would refuse a correct
      // repository for disagreeing with a plan.
      const s = repo({
        map: 'version: 1\napps:\n  api: the http surface\n',
        passports: 'module.yaml',
        files: {
          ...mod('alpha'),
          'src/modules/alpha/module.yaml': 'name: alpha\ndependsOn: []\n',
        },
        config: { indexFiles: ['index.mjs'] },
      });
      try {
        const { res, parsed } = verdict(s);
        assertStatus(res, 0, 'a map with no module list, beside passports');
        if (!parsed.notes.some((n) => /declares no `modules` list/.test(n))) {
          throw new ProbeFailure(`the note must say what is therefore unchecked: ${JSON.stringify(parsed.notes)}`);
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-map-with-no-modules-and-no-passports-is-cannot-run',
    name: 'the discriminator: nothing declares a module, so there is no model',
    run() {
      const s = repo({ map: 'version: 1\napps:\n  api: x\n', files: mod('alpha') });
      try {
        const res = run(s);
        assertStatus(res, 2, 'a map with no modules and no passports');
        assertOut(res, 'nothing declares a module', 'said plainly');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'an-unreadable-map-is-cannot-run-not-a-pass',
    name: 'a model nobody could parse checked nothing',
    run() {
      const s = repo({
        map: 'modules:\n  - name: alpha\nthis line is not yaml\n',
        files: mod('alpha'),
      });
      try {
        const res = run(s);
        assertStatus(res, 2, 'a model with a line nothing can place');
        assertOut(res, 'could not be read, so nothing was checked', 'said plainly');
        assertOut(res, 'turning an undeclared import into a PASS', 'with the reason nothing is skipped');
      } finally { s.cleanup(); }
    },
  },

  // ── the path rule, which is where a nested checkout got in ───────────────
  {
    id: 'a-nested-checkout-is-not-this-tree',
    name: 'MEASURED: a worktree under the root attributed its files to real modules',
    run() {
      // Eight defects were found by running this gate against two real
      // repositories, and this was the one that produced findings rather than
      // refusals: the largest checkout has a git worktree under
      // `.claude/worktrees/`, and matching `src/modules/<name>` ANYWHERE in a
      // path — which the base copy does — attributed those files to the real
      // modules. A correct repository came back with four undeclared couplings.
      if (moduleOfPath('src/modules/alpha/index.mjs', 'src/modules') !== 'alpha') {
        throw new ProbeFailure('the ordinary case must still work');
      }
      const nested = moduleOfPath('.worktrees/copy/src/modules/alpha/index.mjs', 'src/modules');
      if (nested !== null) {
        throw new ProbeFailure(
          `a path inside a nested checkout was attributed to module '${nested}'. The match has to `
          + 'be ANCHORED: `relPath` and `modulesDir` are both relative to the root, so anything '
          + 'that merely contains the directory name is a different tree — a worktree, a vendored '
          + 'copy, a fixture.',
        );
      }
      // And end to end: a nested repository's module must not count.
      const s = repo({
        map: mapYaml([{ name: 'alpha' }]),
        files: {
          ...mod('alpha'),
          'vendor/other/src/modules/alpha/index.mjs': "import { x } from '../ghost/index.mjs';\nexport const a = x;\n",
          'vendor/other/src/modules/ghost/index.mjs': 'export const x = 1;\n',
        },
      });
      try {
        const { res, parsed } = verdict(s);
        assertStatus(res, 0, "a vendored tree's modules");
        if (parsed.counts.edges !== 0) {
          throw new ProbeFailure(`a vendored tree contributed ${parsed.counts.edges} edge(s) to this model`);
        }
      } finally { s.cleanup(); }
    },
  },

  {
    id: 'a-model-that-names-no-module-is-refused',
    name: 'AC12: a module nothing can name cannot be checked, and a name twice is a model bug',
    run() {
      const s = repo({
        map: 'version: 1\nmodules:\n  - purpose: a module with no name\n  - name: alpha\n  - name: alpha\n',
        files: mod('alpha'),
      });
      try {
        const { res, parsed } = verdict(s);
        assertStatus(res, 1, 'a model with an unnamed module and a duplicate');
        const ac12 = parsed.findings.filter((f) => f.code === 'AC12');
        if (ac12.length !== 2) {
          throw new ProbeFailure(
            'both are model bugs and both must be reported: a module with no name cannot be '
            + 'checked at all, and the same name twice means one of the two declarations is '
            + `being silently discarded. Got ${ac12.length}: ${JSON.stringify(parsed.findings.map((f) => f.code))}`,
          );
        }
      } finally { s.cleanup(); }
    },
  },

  // ── the YAML subset: every refusal, one probe each ───────────────────────
  ...YAML_REFUSALS.map(({ id, text, needle, why }) => ({
    id: `yaml-refuses-${id}`,
    name: `the subset refuses ${id.replaceAll('-', ' ')}`,
    run() {
      const r = parseModelYaml(text);
      if (r.errors.length === 0) {
        throw new ProbeFailure(
          `${JSON.stringify(text)} was parsed without complaint, to `
          + `${JSON.stringify(r.value).slice(0, 90)}. It must not be: ${why}.`,
        );
      }
      if (r.value !== null) {
        throw new ProbeFailure(
          'a refused file came back with a value as well as errors. There is no partial answer '
          + 'here — half a model is what turns a refusal into a pass.',
        );
      }
      if (!r.errors.some((e) => e.message.includes(needle))) {
        throw new ProbeFailure(
          `refused for the wrong reason — wanted ${JSON.stringify(needle)}, got: `
          + r.errors.map((e) => e.message.slice(0, 80)).join(' | '),
        );
      }
      if (!r.errors.every((e) => Number.isInteger(e.line) && e.line > 0)) {
        throw new ProbeFailure('every error must carry a line number, or nobody can find it');
      }
    },
  })),

  // ── the four constructs a real file turned out to use ────────────────────
  {
    id: 'yaml-reads-the-four-constructs-measurement-found',
    name: 'each one refused a correct file until it was measured, not read',
    run() {
      const cases = [
        {
          what: 'a flow list beginning on the NEXT line',
          text: 'tables:\n  [\n    book,\n    edition\n  ]\n',
          check: (v) => Array.isArray(v.tables) && v.tables.length === 2,
        },
        {
          what: 'a quoted key, which a key containing a colon must be',
          text: 'dependencyRules:\n  "type:app": ["type:platform", "type:module"]\n',
          check: (v) => Array.isArray(v.dependencyRules?.['type:app'])
            && v.dependencyRules['type:app'].length === 2,
        },
        {
          what: 'a multi-line quoted scalar, which YAML folds',
          text: 'web:\n  Book: "book cards + similar books (ACME-215); add-a-book\n    modal (ACME-501)"\n',
          check: (v) => typeof v.web?.Book === 'string' && v.web.Book.includes('ACME-501'),
        },
        {
          what: "a folded block whose prose contains an apostrophe, a # and an &",
          text: "modules:\n  - name: identity\n    purpose: >\n      who is calling, and whose player this is — an operator's id & ours #1\n    dependsOn: []\n",
          check: (v) => v.modules?.[0]?.purpose?.includes("operator's")
            && v.modules[0].purpose.includes('&')
            && v.modules[0].purpose.includes('#1')
            && Array.isArray(v.modules[0].dependsOn),
        },
      ];
      for (const { what, text, check } of cases) {
        const r = parseModelYaml(text);
        if (r.errors.length > 0) {
          throw new ProbeFailure(
            `${what} was REFUSED: ${r.errors.map((e) => `L${e.line} ${e.message.slice(0, 70)}`).join(' | ')}\n`
            + 'Each of these appears in a real model file and each refused that file until it was '
            + 'run against it. Reading the grammar suggested none of them.',
          );
        }
        if (!check(r.value)) {
          throw new ProbeFailure(`${what} parsed to something wrong: ${JSON.stringify(r.value).slice(0, 160)}`);
        }
      }
    },
  },
  {
    id: 'an-empty-key-is-an-empty-list-not-an-absent-one',
    name: '`dependsOn:` with nothing under it means "declares none"',
    run() {
      const r = parseModelYaml('modules:\n  - name: a\n    dependsOn:\n');
      if (r.errors.length > 0) throw new ProbeFailure(`refused: ${r.errors[0].message}`);
      const deps = r.value.modules[0].dependsOn;
      if (!Array.isArray(deps) || deps.length !== 0) {
        throw new ProbeFailure(
          `\`dependsOn:\` with no items must be an empty list, got ${JSON.stringify(deps)}. `
          + '"Declares none" and "the key is missing" are different statements, and only one of '
          + 'them is a model.',
        );
      }
    },
  },
  {
    id: 'json-has-no-subset',
    name: 'a model written as .json is read whole, and a broken one says so',
    run() {
      const good = parseModel('{"modules":[{"name":"a","dependsOn":["b"]}]}', { path: 'm.json' });
      if (good.errors.length > 0 || good.value.modules[0].name !== 'a') {
        throw new ProbeFailure(`valid JSON was not read: ${JSON.stringify(good)}`);
      }
      const bad = parseModel('{"modules":[', { path: 'm.json' });
      if (bad.value !== null || bad.errors.length === 0) {
        throw new ProbeFailure('broken JSON must be refused rather than half-read');
      }
    },
  },

  // ── the export scanner, and its two measured defects ────────────────────
  {
    id: 'the-export-scanner-reads-the-forms-a-real-index-uses',
    name: 'two defects, both found by measuring against a real index',
    run() {
      const text = [
        "export { Alpha } from './alpha';",
        'export type { Book } from "./book";',
        'export { type Edition, Work } from "./edition";',
        'export const schema = 1;',
        'export async function build() {}',
        'export class Repo {}',
        'export interface Port {}',
        'export {',
        '  First,',
        '  // ACME-504: a comment inside the braces',
        '  afterAComment,',
        '  /* and a block one */',
        '  afterABlockComment,',
        '} from "./dto";',
        "export { internal as renamed } from './internal';",
      ].join('\n');
      const { names, star } = exportsOf(text);
      const want = ['Alpha', 'Book', 'Edition', 'Work', 'schema', 'build', 'Repo', 'Port',
        'First', 'afterAComment', 'afterABlockComment', 'renamed'];
      const missing = want.filter((n) => !names.includes(n));
      if (missing.length > 0) {
        throw new ProbeFailure(
          `the scanner missed ${missing.join(', ')}.\n`
          + 'Two of these are MEASURED defects, each of which failed a correct passport on the '
          + 'largest repository: `export type { … }` was not matched at all (23 of catalog\'s 54 '
          + 'names), and a comment inside the braces swallowed the name after it — silently, so a '
          + 'correct passport read as "declares names the index does not export".',
        );
      }
      if (star) throw new ProbeFailure('nothing here is a bare `export *`');
      if (!exportsOf("export * from './x';").star) {
        throw new ProbeFailure('a bare `export *` must be reported, because it cannot be enumerated');
      }
      if (!exportsOf("export * as ns from './x';").names.includes('ns')) {
        throw new ProbeFailure('`export * as ns` IS one name and is enumerable');
      }
    },
  },
  {
    id: 'a-declared-dependency-may-be-spelled-as-a-package',
    name: 'MEASURED: 56 false findings because the two sides were different kinds of thing',
    run() {
      // A passport declares `@acme/catalog`; the edges found in the code are
      // module names. Both go through the same pattern, or every declared edge
      // reads as unused and every real one as undeclared.
      const normalise = (d) => (/^@acme\/([a-z-]+)$/.exec(d)?.[1] ?? d);
      const model = buildModel({
        passports: [{ name: 'alpha', dir: '/x/alpha', data: { name: 'alpha', dependsOn: ['@acme/beta'] } }],
        keys: KEYS,
        normalise,
      });
      const deps = model.modules.get('alpha').dependsOn;
      if (deps[0] !== 'beta') {
        throw new ProbeFailure(
          `a package-spelled dependency was not normalised: ${JSON.stringify(deps)}. Without this `
          + 'the largest repository came back with 56 false findings and 15 false notes.',
        );
      }
    },
  },
  {
    id: 'the-edges-come-from-every-import-form',
    name: 'a re-export is a dependency too',
    run() {
      const text = [
        "import { a } from './a';",
        "export { b } from '../beta/index.mjs';",
        "const c = await import('../gamma/index.mjs');",
        "const d = require('../delta/index.mjs');",
      ].join('\n');
      const specs = importsOf(text);
      for (const want of ['./a', '../beta/index.mjs', '../gamma/index.mjs', '../delta/index.mjs']) {
        if (!specs.includes(want)) {
          throw new ProbeFailure(
            `the scan missed ${want}. A gate that looked only at \`import\` would miss the way a `
            + `facade hands out somebody else's type. Got ${JSON.stringify(specs)}`,
          );
        }
      }
      const to = targetModuleOf('../beta/index.mjs', {
        fromFile: 'src/modules/alpha/index.mjs',
        modulesDir: 'src/modules',
        packagePattern: null,
        resolveRelative: (from, spec) => `src/modules/${spec.replace('../', '')}`,
      });
      if (to !== 'beta') throw new ProbeFailure(`a relative specifier did not resolve to a module: ${to}`);
    },
  },
  {
    id: 'one-cycle-is-reported-once',
    name: 'a cycle has no natural starting point, so its identity cannot depend on one',
    run() {
      const edges = new Map([
        ['a', new Set(['b'])], ['b', new Set(['c'])], ['c', new Set(['a'])],
        ['d', new Set(['d'])],
      ]);
      const found = cycles(edges);
      if (found.length !== 2) {
        throw new ProbeFailure(
          `two cycles — a→b→c→a and d→d — must be reported once each, not once per member. `
          + `Got ${found.length}: ${JSON.stringify(found)}`,
        );
      }
      if (cycles(new Map([['a', new Set(['b'])], ['b', new Set()]])).length !== 0) {
        throw new ProbeFailure('an acyclic graph has no cycles');
      }
    },
  },

];
