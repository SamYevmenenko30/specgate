/**
 * architecture.mjs — the module model, as data, and the checks over it.
 *
 * One checker, two sources, and which one wins is decided rather than guessed
 * (Q1, by the owner, 2026-11-26):
 *
 *   the MAP       `architecture.yaml` — coarse navigation. It goes into an
 *                 agent's context whole, so it is the file whose staleness is
 *                 most expensive: the reader is confident and wrong.
 *   the PASSPORT  `module.yaml` beside each module — the detail, read on demand
 *                 once you are inside one. **Authoritative**, for a mechanical
 *                 reason and not an aesthetic one: its derivable half is
 *                 regenerated from the code, so it is the only one of the two
 *                 that cannot go stale silently.
 *
 * A disagreement between them is a **finding**, not a tie-break. A gate that
 * read two equal sources would be the shape SG-B3 refused in the config: it
 * runs the one nobody edited.
 *
 * Either source alone is a usable adoption. A repository with one hand-written
 * map and no passports gets the map's checks; a repository with passports and
 * no map gets the strict ones. With neither, the gate says CANNOT RUN — never a
 * pass, because "no model" and "the model agrees" are not the same answer.
 *
 * ── What is generic, and what was left behind on purpose ──────────────────
 *
 * The base copy (corpus B, 208 lines) is one repository's architecture written as a
 * gate: tenant-isolation tests, a row-level-security role, `<name>.module.ts`,
 * events in `src/contracts`. Every one of those is a real rule and none of them
 * is this framework's business — they are that repository's shape, and porting
 * them would make this a fork with a config file. What came over is the half
 * that is about ANY module model:
 *
 *   - a directory that is not declared, and a declaration with no directory;
 *   - every cross-module import declared, with declared-but-unused as a note;
 *   - a layer that may depend on no module at all;
 *   - the files a module must have, and what its root may hold;
 *   - a public surface that may not re-export from a named directory;
 *   - **a cycle**, which the base copy does not check at all;
 *   - the passport's exports against the module's own index — the one check
 *     only the strict tier can make.
 *
 * Everything in that first list is config. A repository with no modules sets
 * `architecture.map` and `architecture.passports` to null and the gate says so
 * rather than being forked.
 */

/** A module's name, from the map or from the directory that holds a passport. */
export class ModelError extends Error {}

/**
 * Normalise whatever the two sources said into one shape:
 *
 *   {modules: Map<name, {name, dependsOn, exports, from, dir}>,
 *    layers: [{name, path}], errors: []}
 *
 * `from` is `'map'`, `'passport'` or `'both'`, which is what makes a
 * disagreement reportable rather than merely resolved.
 */
export function buildModel({ map = null, passports = [], keys, normalise = (x) => x }) {
  const modules = new Map();
  const errors = [];

  for (const entry of asList(map?.[keys.modules])) {
    const name = typeof entry === 'string' ? entry : entry?.[keys.name];
    if (typeof name !== 'string' || name.trim() === '') {
      errors.push({
        message: `the map declares a module with no \`${keys.name}\`: `
          + `${JSON.stringify(entry).slice(0, 80)}. A module nothing can name cannot be checked.`,
      });
      continue;
    }
    if (modules.has(name)) {
      errors.push({ message: `the map declares \`${name}\` twice` });
      continue;
    }
    modules.set(name, {
      name,
      dependsOn: list(entry?.[keys.dependsOn]).map(normalise),
      exports: null,
      from: 'map',
      dir: null,
    });
  }

  for (const { name, dir, data } of passports) {
    const existing = modules.get(name);
    // NORMALISED, and this is where it has to happen: a passport declares its
    // dependencies the way the repository writes imports, which in the largest
    // one is a PACKAGE name (`@acme/catalog`) while the edges found in the
    // code are module names (`catalog`). Without this every declared edge read
    // as unused and every real one as undeclared — 56 false findings and 15
    // false notes on a correct repository, which is how this was found.
    const fromPassport = {
      dependsOn: list(data?.[keys.dependsOn]).map(normalise),
      exports: data?.[keys.exports] === undefined ? null : list(data[keys.exports]),
    };
    if (existing === undefined) {
      modules.set(name, { name, ...fromPassport, from: 'passport', dir });
      continue;
    }
    // THE DECISION, here and nowhere else: the passport's value is the one the
    // checks use, and the map's is kept so the disagreement can be named.
    modules.set(name, {
      name,
      dependsOn: fromPassport.dependsOn,
      exports: fromPassport.exports,
      from: 'both',
      dir,
      mapSaid: existing.dependsOn,
    });
  }

  return { modules, layers: list(map?.[keys.layers]).map(layer), errors };
}

function layer(entry) {
  if (typeof entry === 'string') return { name: entry, path: entry };
  return { name: entry?.name ?? entry?.path ?? '?', path: entry?.path ?? entry?.name ?? null };
}

/** A list, or nothing. A map's module list may be absent entirely — see the
 *  gate's AC13 note — and a key holding a map is not one. */
function asList(value) {
  return Array.isArray(value) ? value : [];
}

/** A value that should be a list of strings, however the file spelled it. An
 *  absent key is an empty list; a scalar is a list of one. */
export function list(value) {
  if (value === undefined || value === null || value === '') return [];
  if (Array.isArray(value)) return value.filter((x) => typeof x === 'string' || typeof x === 'number').map(String);
  if (typeof value === 'object') return Object.keys(value);
  return [String(value)];
}

/**
 * The map and the passports, compared. The passport wins; this is what says so
 * out loud.
 *
 * Only `dependsOn` is compared, and that is deliberate: it is the one field
 * both sources carry AND the one a stale map misleads about. A map that lists
 * no exports is not disagreeing with a passport that lists fifty — it is a map,
 * and the decision says the map holds only what is derivable.
 */
export function mapAgreesWithPassports(model) {
  const findings = [];
  for (const m of model.modules.values()) {
    if (m.from !== 'both') continue;
    const said = new Set(m.mapSaid);
    const holds = new Set(m.dependsOn);
    const onlyMap = [...said].filter((d) => !holds.has(d));
    const onlyPassport = [...holds].filter((d) => !said.has(d));
    if (onlyMap.length === 0 && onlyPassport.length === 0) continue;
    findings.push({
      module: m.name,
      onlyMap,
      onlyPassport,
      message: `the map and \`${m.name}\`'s passport disagree about what it depends on`
        + (onlyMap.length > 0 ? `; the map adds ${onlyMap.join(', ')}` : '')
        + (onlyPassport.length > 0 ? `; the passport adds ${onlyPassport.join(', ')}` : '')
        + '. The passport is authoritative because its derivable half is regenerated from the '
        + 'code, so the map is what to fix — it is also the file that reaches an agent whole, '
        + 'where a stale map is the most expensive kind.',
    });
  }
  return findings;
}

/**
 * Which module a path belongs to, given the directory modules live in. `null`
 * for anything outside it.
 *
 * **ANCHORED at the start of the path, and that is a measured fix.** The base
 * copy matches `src/modules/<name>` anywhere in the path, and so did this until
 * it ran against the largest repository: that checkout has a **nested git
 * worktree** under `.claude/worktrees/`, so files in
 * `.claude/worktrees/<id>/libs/modules/payments/…` were attributed to the real
 * `payments` — and a correct repository came back with four undeclared
 * couplings and three stale-model notes. A vendored copy, a fixture tree or a
 * second checkout does the same thing.
 *
 * `relPath` is relative to the root and `dir` is relative to the root, so the
 * anchor is simply what the two already mean.
 */
export function moduleOfPath(relPath, dir) {
  const prefix = `${dir.replace(/^\/+|\/+$/g, '')}/`;
  const path = String(relPath).replace(/^\/+/, '');
  if (!path.startsWith(prefix)) return null;
  const rest = path.slice(prefix.length);
  const cut = rest.indexOf('/');
  const name = cut < 0 ? rest : rest.slice(0, cut);
  return name === '' ? null : name;
}

/**
 * Every import specifier in a file's text. Not a parse — a scan, because this
 * package has no dependencies and a regex over `from '…'` is what every source
 * copy uses.
 *
 * `export … from` counts, and that is a measured distinction from one of the
 * sources: a re-export is a dependency, and a gate that only looked at
 * `import` missed the way a facade hands out somebody else's type.
 */
export function importsOf(text) {
  const out = [];
  const src = String(text ?? '');
  const pattern = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)['"]([^'"\n]+)['"]/g;
  for (const m of src.matchAll(pattern)) out.push(m[1]);
  return out;
}

/**
 * What module a specifier names, by either route a repository uses: a package
 * name (`@scope/catalog`) or a path that lands inside the modules directory.
 *
 * `resolveRelative` is passed in rather than imported, so this stays a pure
 * function the probes can drive without a filesystem.
 */
export function targetModuleOf(spec, { fromFile, modulesDir, packagePattern, resolveRelative }) {
  if (packagePattern !== null) {
    const m = new RegExp(packagePattern).exec(spec);
    if (m && m[1]) return m[1];
  }
  const path = spec.startsWith('.') ? resolveRelative(fromFile, spec) : spec;
  return moduleOfPath(path.replace(/^\/+/, ''), modulesDir);
}

/**
 * Cycles in the dependency graph, as the shortest cycle through each node that
 * has one. The base copy does not check this at all, and a cycle is the one
 * model defect that no single module's diff reveals: every edge in it looks
 * reasonable on its own.
 *
 * Returned as paths (`a → b → a`), deduplicated by their rotation-independent
 * key so one cycle is reported once rather than once per member.
 */
export function cycles(edges) {
  const seen = new Set();
  const found = [];
  for (const start of edges.keys()) {
    // Breadth-first from `start` back to `start`: the first path found is the
    // shortest, which is the one worth printing.
    const queue = [[start]];
    const visited = new Set([start]);
    while (queue.length > 0) {
      const path = queue.shift();
      for (const next of edges.get(path[path.length - 1]) ?? []) {
        if (next === start) {
          const key = canonical(path);
          if (!seen.has(key)) {
            seen.add(key);
            found.push([...path, start]);
          }
          queue.length = 0;
          break;
        }
        if (visited.has(next)) continue;
        visited.add(next);
        queue.push([...path, next]);
      }
    }
  }
  return found;
}

/** A cycle's identity is independent of where you start reading it. */
function canonical(path) {
  const least = path.indexOf([...path].sort()[0]);
  return [...path.slice(least), ...path.slice(0, least)].join('>');
}

/**
 * The names a module's index exports, scanned from its text.
 *
 * Deliberately a scan and deliberately NARROW: `export { a, b }`,
 * `export { a } from '…'`, `export const a`, `export function a`,
 * `export class a`, `export type a`. What it cannot see is `export *`, and that
 * is reported rather than ignored — a passport cannot be checked against a
 * surface nobody can enumerate, and pretending otherwise would turn this check
 * into a pass.
 */
export function exportsOf(text) {
  const src = String(text ?? '');
  const names = new Set();
  let star = false;

  for (const m of src.matchAll(/export\s*\*\s*(?:as\s+([A-Za-z0-9_$]+)\s+)?from/g)) {
    if (m[1]) names.add(m[1]);
    else star = true;
  }
  // `export type { … }` and `export { type a, b }` — MEASURED against the
  // largest repository's own index: without `(?:type\s+)?` here the scanner saw
  // 31 of catalog's 54 exported names and reported 23 as "declared but not
  // exported", which would have failed a correct passport on every module that
  // publishes a type. Found by running this against that file, not by reading
  // the grammar.
  for (const m of src.matchAll(/export\s*(?:type\s*)?\{([^}]*)\}/g)) {
    // Comments inside the braces, stripped BEFORE the split. MEASURED on the
    // same index: a `// ACME-504: …` line above a name made the comma-separated
    // part `"// ACME-504: … \n  availableFilterSchema"`, which matched no
    // identifier and was dropped — SILENTLY, so a correct passport came back as
    // "declares 3 names the index does not export". Four of the 17 real
    // passports were wrong for this reason alone.
    const body = m[1].replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
    for (const part of body.split(',')) {
      // `type a` inside the braces, and `a as b` — the exported name is the
      // last word either way.
      const name = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/).pop()?.trim();
      if (name && /^[A-Za-z0-9_$]+$/.test(name) && name !== 'type') names.add(name);
    }
  }
  for (const m of src.matchAll(/export\s+(?:declare\s+)?(?:default\s+)?(?:async\s+)?(?:const|let|var|function|class|type|interface|enum|abstract\s+class)\s+([A-Za-z0-9_$]+)/g)) {
    names.add(m[1]);
  }
  return { names: [...names].sort(), star };
}
