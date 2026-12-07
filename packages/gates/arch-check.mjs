#!/usr/bin/env node
/**
 * arch-check — the source tree agrees with the module model.
 *
 * The linter enforces the SHAPE of an architecture: which ring may import
 * which. This gate enforces the MODEL: which modules exist, what each one is
 * allowed to depend on, and whether a module's declared public surface is the
 * one its index actually has.
 *
 * The distinction is what makes it worth having. A boundary lint rule is
 * generic, so it would happily allow one module to start importing another
 * tomorrow. Declaring the edge means a new coupling cannot appear without the
 * model changing, which a reviewer sees in the diff.
 *
 * ── Two sources, one checker, and which one wins is decided ───────────────
 *
 * Q1, by the owner, 2026-11-26:
 *
 *   the MAP       `architecture.map` — coarse navigation, read whole by an
 *                 agent. The file whose staleness costs most, because its
 *                 reader is confident and wrong.
 *   the PASSPORT  `architecture.passports` beside each module — the detail, and
 *                 **authoritative**: only its derivable half is regenerated
 *                 from the code, so only it cannot go stale silently.
 *
 * A disagreement is `AC11`, a finding, not a tie-break. Either source alone is
 * a usable adoption. Neither is CANNOT RUN, because "no model" and "the model
 * agrees" are different answers and a gate must not spell them the same way.
 *
 * ── What the base copy had that is NOT here ───────────────────────────────
 *
 * corpus B's 208 lines are one repository's architecture written as a gate: a
 * tenant-isolation test per module, which database role that test connects as,
 * `<name>.module.ts`, events in `src/contracts`. Every one is a real rule and
 * none is this framework's business. What came over is the half that is about
 * any module model at all, and all of it is config — a repository with no
 * modules sets `map` and `passports` to null rather than forking a gate.
 *
 * One thing is here that the base copy does not check at all: **cycles**. A
 * cycle is the model defect no single module's diff reveals, because every edge
 * in it looks reasonable on its own.
 *
 * Usage: specgate arch-check [--json] [--config <file>] [--root <dir>]
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { realpathSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXIT, say, loadConfig, ConfigError, parseArgv, ArgvError, VERSION, withVersion,
  parseModel, buildModel, mapAgreesWithPassports, moduleOfPath, importsOf,
  targetModuleOf, cycles, exportsOf, list, globMatcher,
  ruled, verdict, hardenFrom, markOf, NOTE_LEVELS,
} from './_core.mjs';

const NAME = 'arch-check';

export async function archCheck({ cwd = process.cwd(), configPath = null, root = null } = {}) {
  const cannotRun = (message) => ({
    status: EXIT.CANNOT_RUN,
    findings: [{ code: 'AC00', level: 'cannot-run', path: null, line: null, message }],
    modules: [], notes: [], counts: {},
  });

  let config;
  try {
    config = await loadConfig({ startDir: cwd, path: configPath });
  } catch (err) {
    if (err instanceof ConfigError) return cannotRun(err.message);
    throw err;
  }
  if (root !== null) config = { ...config, root: resolve(cwd, root) };
  const a = config.architecture;

  if (a.map === null && a.passports === null) {
    return cannotRun(
      'architecture.map and architecture.passports are both null, so there is no model to check '
      + 'the tree against. Point `map` at your model file, or name the `passports` file beside '
      + 'each module, or both — the passport wins where they disagree. A repository with no '
      + 'modules leaves them null and does not run this gate: no model is CANNOT RUN rather than '
      + 'a pass, because "nothing declared" and "the tree agrees" are different answers.',
    );
  }

  const findings = [];
  const notes = [];
  const fail = (code, message, path = null) => findings.push({ code, level: 'fail', path, line: null, message });

  // ── the map ──────────────────────────────────────────────────────────────
  let map = null;
  if (a.map !== null) {
    const at = join(config.root, a.map);
    if (!existsSync(at)) {
      return cannotRun(
        `architecture.map points at ${a.map}, which does not exist. A gate pointed at nothing `
        + 'would read a model of no modules and pass every tree.',
      );
    }
    const parsed = parseModel(readFileSync(at, 'utf8'), { path: a.map });
    if (parsed.value === null) {
      return cannotRun(
        `${a.map} could not be read, so nothing was checked:\n`
        + parsed.errors.slice(0, 5).map((e) => `         ${a.map}:${e.line} — ${e.message}`).join('\n')
        + '\n         Nothing here is skipped on purpose: a dropped `dependsOn` would read as a '
        + 'module that declares no dependencies, turning an undeclared import into a PASS. The '
        + 'subset this reads is documented in core/src/yaml.mjs; `.json` has no subset.',
      );
    }
    map = parsed.value;
    // A map with no module list is NOT a refusal, and finding that out cost a
    // run against the largest repository: its `architecture.yaml` declares
    // apps, layers, dependency rules by tag and web domains, and **no modules
    // at all** — every module is declared by its passport alone. The decision
    // on SG-A9 describes a map that carries the derivable list; that is the
    // target, not what the file is today, and a gate that refused the file
    // would be refusing a correct repository for disagreeing with a plan.
    //
    // So it is a note, and the note says what is therefore unchecked.
    if (!Array.isArray(map[a.keys.modules])) {
      if (a.passports === null) {
        return cannotRun(
          `${a.map} has no \`${a.keys.modules}\` list and no passports are configured, so nothing `
          + 'declares a module and there is no model to check. Name the list with '
          + '`architecture.keys.modules`, or set `architecture.passports`.',
        );
      }
      notes.push(
        `${a.map} declares no \`${a.keys.modules}\` list, so the passports are the whole model `
        + 'and nothing cross-checks them. That is a usable adoption — the strict tier without the '
        + 'coarse one — and it means AC11 can never fire: a map that held the derivable list '
        + 'would be checked against the passports, which is what SG-A9 decided it should hold.',
      );
    }
  }

  // ── what is on disk ──────────────────────────────────────────────────────
  const modulesRoot = join(config.root, a.modulesDir);
  const onDisk = existsSync(modulesRoot)
    ? readdirSync(modulesRoot).filter((d) => {
      try {
        return statSync(join(modulesRoot, d)).isDirectory();
      } catch {
        return false;
      }
    }).sort()
    : [];
  if (!existsSync(modulesRoot)) {
    return cannotRun(
      `architecture.modulesDir is '${a.modulesDir}', which does not exist under ${config.root}. `
      + 'Every check that reads the code needs it.',
    );
  }

  // ── the passports ────────────────────────────────────────────────────────
  const passports = [];
  if (a.passports !== null) {
    for (const name of onDisk) {
      const at = join(modulesRoot, name, a.passports);
      if (!existsSync(at)) continue;
      const parsed = parseModel(readFileSync(at, 'utf8'), { path: a.passports });
      if (parsed.value === null) {
        fail(
          'AC00',
          `${a.modulesDir}/${name}/${a.passports} could not be read, so this module's passport `
          + `checked nothing:\n         `
          + parsed.errors.slice(0, 3).map((e) => `${e.line} — ${e.message}`).join('\n         '),
          `${a.modulesDir}/${name}/${a.passports}`,
        );
        continue;
      }
      passports.push({ name, dir: join(modulesRoot, name), data: parsed.value });
    }
  }

  // A declared dependency may be spelled as a package or as a bare module
  // name; both go through the pattern the imports go through, so the two sides
  // of every comparison are the same kind of thing.
  const normalise = (dep) => {
    if (a.packagePattern !== null) {
      const m = new RegExp(a.packagePattern).exec(dep);
      if (m && m[1]) return m[1];
    }
    return dep;
  };
  const model = buildModel({ map, passports, keys: a.keys, normalise });
  for (const e of model.errors) fail('AC12', e.message, a.map);

  // Every declared module that HAS a directory gets it, whoever declared it.
  // `buildModel` only knows a directory for a module it found a passport in, so
  // without this the per-module checks — required files, root hygiene, the
  // facade leak, the passport's own exports — silently did not run for a
  // map-only module. Two probes caught it: a module missing a required file and
  // holding a stray one came back green.
  for (const m of model.modules.values()) {
    if (m.dir !== null) continue;
    const at = join(modulesRoot, m.name);
    if (existsSync(at)) m.dir = at;
  }

  // ── AC01 / AC02: the model and the directory listing ─────────────────────
  for (const dir of onDisk) {
    if (a.passports !== null && !existsSync(join(modulesRoot, dir, a.passports))) {
      // A directory with no passport, in a repository that uses them. Only a
      // finding when the map does not declare it either — otherwise the map is
      // the model for that module and AC01 would be a second complaint about
      // one thing.
      if (!model.modules.has(dir)) {
        fail(
          'AC01',
          `${a.modulesDir}/${dir} exists and is declared nowhere — it has no \`${a.passports}\` `
          + `and the map does not list it. A module nothing declares is a module no reviewer sees `
          + 'arrive.',
          `${a.modulesDir}/${dir}`,
        );
      }
      continue;
    }
    if (!model.modules.has(dir)) {
      fail(
        'AC01',
        `${a.modulesDir}/${dir} exists but the model does not declare it. Add it, or remove the `
        + 'directory — an undeclared module is a coupling nobody approved.',
        `${a.modulesDir}/${dir}`,
      );
    }
  }
  const present = new Set(onDisk);
  for (const m of model.modules.values()) {
    if (!present.has(m.name)) {
      fail(
        'AC02',
        `the model declares \`${m.name}\` and ${a.modulesDir}/${m.name} does not exist. A model `
        + 'may describe the target; it may not be wrong about the present.',
        a.map,
      );
    }
  }

  // ── the code: imports, by module ─────────────────────────────────────────
  const ignore = globMatcher(a.ignore);
  const files = [];
  walk(config.root, config.root, files, a.sourceExtensions, ignore);
  const resolveRelative = (fromFile, spec) => relative(config.root, resolve(dirname(join(config.root, fromFile)), spec));

  const actual = new Map();
  const noModuleDeps = globMatcher(a.noModuleDeps);
  for (const file of files) {
    const from = moduleOfPath(file, a.modulesDir);
    const text = readFileSync(join(config.root, file), 'utf8');
    for (const spec of importsOf(text)) {
      const to = targetModuleOf(spec, {
        fromFile: file,
        modulesDir: a.modulesDir,
        packagePattern: a.packagePattern,
        resolveRelative,
      });
      if (to === null || !present.has(to)) continue;
      if (a.noModuleDeps.length > 0 && noModuleDeps(file)) {
        fail(
          'AC05',
          `${file} imports the module \`${to}\`, and it is under a path that may depend on no `
          + 'module at all. A shared layer that knows about a module is no longer shared.',
          file,
        );
        continue;
      }
      if (from === null || from === to) continue;
      if (!actual.has(from)) actual.set(from, new Set());
      actual.get(from).add(to);
    }
  }

  // ── AC03 / AC04: declared edges against real ones ────────────────────────
  for (const m of model.modules.values()) {
    const declared = new Set(m.dependsOn);
    const found = actual.get(m.name) ?? new Set();
    for (const dep of [...found].sort()) {
      if (!declared.has(dep)) {
        fail(
          'AC03',
          `${m.name} imports ${dep} and ${m.from === 'map' ? 'the map' : 'its passport'} does not `
          + `declare it in \`${a.keys.dependsOn}\`. A new coupling is a reviewed decision, so it `
          + 'has to appear in a diff.',
          m.dir === null ? a.map : relative(config.root, join(m.dir, a.passports ?? '')),
        );
      }
    }
    for (const dep of [...declared].sort()) {
      if (found.has(dep)) continue;
      // ONE finding whatever its level: this used to be `fail('AC04', …)` when
      // the config said so and a bare sentence in `notes` otherwise, which made
      // the soft form uncountable, unprobeable and invisible to --json. The
      // ledger decides the level now (AC04 is a note that is not scheduled to
      // harden), and `declaredUnused: 'fail'` is the same thing as
      // `rules.harden: ['AC04']` — kept because removing a config key is a
      // major version, and this one shipped.
      fail('AC04',
        `${m.name} declares a dependency on ${dep} that no import uses — a stale model. The `
        + 'usual cause is work in progress; the other is a coupling that was removed and never '
        + 'undeclared.');
    }
  }

  // ── AC09: cycles ─────────────────────────────────────────────────────────
  // Over what the CODE does, not what the model declares: a cycle the model
  // merely permits is not one, and a cycle in the code is one whether or not
  // every edge is declared.
  for (const path of cycles(actual)) {
    fail(
      'AC09',
      `a dependency cycle: ${path.join(' → ')}. Every edge in it looks reasonable on its own, `
      + 'which is why no single diff shows it — break it with an event or a shared type that '
      + 'neither module owns.',
    );
  }

  // ── per module: the files, the root, the facade, the passport ────────────
  for (const m of model.modules.values()) {
    if (m.dir === null || !existsSync(m.dir)) continue;
    const rel = relative(config.root, m.dir);

    // `{name}` is the module's own name. MEASURED on the base copy's
    // repository: every module there legitimately holds `<name>.module.ts` at
    // its root, and a list of literal names could not express that without
    // naming all six modules in the config — which is the fork this seam
    // exists to avoid. Six false AC07 findings on a correct tree.
    const own = (entry) => entry.replaceAll('{name}', m.name);

    for (const required of a.requireFiles) {
      if (!existsSync(join(m.dir, own(required)))) {
        fail('AC06', `${rel}: missing ${own(required)}, which every module here must have.`, rel);
      }
    }

    if (a.rootAllows.length > 0) {
      const allowed = a.rootAllows.map(own);
      for (const entry of readdirSync(m.dir)) {
        if (statSync(join(m.dir, entry)).isDirectory()) continue;
        if (allowed.includes(entry)) continue;
        fail(
          'AC07',
          `${rel}/${entry}: a module root holds only ${allowed.join(', ')} — everything else `
          + 'belongs inside.',
          `${rel}/${entry}`,
        );
      }
    }

    for (const publicFile of a.publicFiles) {
      const at = join(m.dir, publicFile);
      if (!existsSync(at)) continue;
      const text = readFileSync(at, 'utf8');
      for (const dir of a.mayNotReExport) {
        const leak = new RegExp(`^export\\s[^;]*\\sfrom\\s+['"][^'"]*${dir}/`, 'm').exec(text);
        if (leak) {
          fail(
            'AC08',
            `${rel}/${publicFile} re-exports from ${dir}/ (\`${leak[0].trim().slice(0, 60)}\`). A `
            + "module's public surface may not hand out what lives there. Publish what the caller "
            + 'needs as a value instead.',
            `${rel}/${publicFile}`,
          );
        }
      }
    }

    // ── AC10: the passport's exports against the index ────────────────────
    if (m.exports === null) continue;
    const index = a.indexFiles.map((f) => join(m.dir, f)).find((f) => existsSync(f));
    if (index === undefined) {
      fail(
        'AC10',
        `${rel}: its passport declares ${m.exports.length} export(s) and none of `
        + `${a.indexFiles.join(', ')} exists, so the declaration is checked against nothing.`,
        rel,
      );
      continue;
    }
    const { names, star } = exportsOf(readFileSync(index, 'utf8'));
    const indexRel = relative(config.root, index);
    if (star) {
      // `export *` cannot be enumerated without resolving the whole module
      // graph, so the passport is unverifiable rather than wrong. Said, never
      // assumed away: this is the honest-unknown contract that SG-B2 set for
      // counts.
      findings.push({
        code: 'AC00',
        level: 'cannot-run',
        path: indexRel,
        line: null,
        message: `${indexRel} has a bare \`export *\`, so its public surface cannot be `
          + 'enumerated without resolving every file it re-exports. The passport is therefore '
          + 'unchecked rather than correct. Name the exports, or accept that this module has no '
          + 'machine-checked surface and say so in the passport.',
      });
      continue;
    }
    const have = new Set(names);
    const want = new Set(m.exports);
    const undeclared = names.filter((n) => !want.has(n));
    const absent = m.exports.filter((n) => !have.has(n));
    if (undeclared.length > 0) {
      fail(
        'AC10',
        `${indexRel} exports ${undeclared.length} name(s) its passport does not declare: `
        + `${undeclared.slice(0, 8).join(', ')}${undeclared.length > 8 ? ', …' : ''}. The passport `
        + "is this module's public contract; a name not in it is a surface nobody agreed to keep.",
        indexRel,
      );
    }
    if (absent.length > 0) {
      fail(
        'AC10',
        `${rel}/${a.passports} declares ${absent.length} export(s) the index does not have: `
        + `${absent.slice(0, 8).join(', ')}${absent.length > 8 ? ', …' : ''}. A passport that `
        + 'promises what is gone is the stale half of a boundary.',
        `${rel}/${a.passports}`,
      );
    }
  }

  // ── AC11: the map against the passports ──────────────────────────────────
  for (const d of mapAgreesWithPassports(model)) {
    fail('AC11', d.message, a.map);
  }

  const counts = {
    declared: model.modules.size,
    onDisk: onDisk.length,
    passports: passports.length,
    edges: [...actual.values()].reduce((n, s) => n + s.size, 0),
    files: files.length,
  };
  const cannot = findings.some((f) => f.level === 'cannot-run');
  const graded = ruled(findings, {
    harden: [...hardenFrom(config).harden, ...(a.declaredUnused === 'fail' ? ['AC04'] : [])],
  });
  return {
    status: verdict(graded, { cannot }),
    findings: graded,
    notes,
    counts,
    modules: [...model.modules.values()].map((m) => ({
      name: m.name, from: m.from, dependsOn: m.dependsOn, exports: m.exports?.length ?? null,
    })),
    sources: { map: a.map, passports: a.passports === null ? null : passports.length },
  };
}

/** Every source file under `dir`, as paths relative to the root. */
function walk(dir, root, out, extensions, ignore) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    const rel = relative(root, full);
    if (ignore(rel)) continue;
    if (entry.isDirectory()) {
      if (entry.name === '.git') continue;
      // A directory holding its own `.git` is a SEPARATE checkout — a nested
      // worktree, a vendored repository, a submodule. Its files are not this
      // tree's, and `moduleOfPath` being anchored already stops them being
      // attributed to a module; skipping them also stops them being read at
      // all, which is 37 983 files down to the ones that matter.
      if (full !== root && existsSync(join(full, '.git'))) continue;
      walk(full, root, out, extensions, ignore);
    } else if (extensions.some((ext) => entry.name.endsWith(ext))) {
      out.push(rel);
    }
  }
}

export function render(result, { json = false } = {}) {
  if (json) return JSON.stringify({ ...result, version: VERSION }, null, 2);
  const out = [];
  if (result.findings[0]?.code === 'AC00' && result.modules.length === 0) {
    out.push(`[${NAME}] ✗ AC00  CANNOT RUN — ${result.findings[0].message}`);
    return withVersion(out);
  }
  for (const f of result.findings) {
    out.push(`[${NAME}] ${f.level === 'cannot-run' ? '?' : markOf(f.level)} ${f.code}  ${f.message}`);
  }
  for (const n of result.notes) out.push(`[${NAME}]   note: ${n}`);
  const c = result.counts;
  // A note means the tree does NOT fully agree — AC04 is a declared edge
  // nothing imports — so the phrase is conditional on there being no findings
  // at all, not on the exit code. Before the ledger this could not happen: the
  // soft form of AC04 was a sentence in `notes` and never a finding, so an
  // exit 0 really did mean agreement. It does not any more.
  const notes = result.findings.filter((f) => NOTE_LEVELS.includes(f.level)).length;
  out.push(
    `[${NAME}] ${result.status === EXIT.OK ? '✓' : result.status === EXIT.FAIL ? '✗' : '?'} `
    + `${c.declared} module(s) declared, ${c.onDisk} on disk, ${c.passports} passport(s), `
    + `${c.edges} cross-module edge(s) in ${c.files} file(s)`
    + (notes > 0 ? `, ${notes} note(s)` : '')
    + (result.status === EXIT.OK && notes === 0 ? ' — the tree agrees with the model.' : ''),
  );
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

export const ARGV = { flags: ['json'], options: ['config', 'root'] };

export function optionsFrom(parsed) {
  return {
    configPath: parsed.options.config ?? null,
    root: parsed.options.root ?? null,
  };
}

if (isMain()) {
  let argv;
  try {
    argv = parseArgv(process.argv.slice(2), ARGV);
  } catch (err) {
    if (!(err instanceof ArgvError)) throw err;
    process.stderr.write(`[${NAME}] ✗ AC00  CANNOT RUN — ${err.message}\n`);
    process.exit(EXIT.CANNOT_RUN);
  }
  const result = await archCheck(optionsFrom(argv));
  say(`${render(result, { json: argv.flags.json === true })}\n`, result.status);
}
