#!/usr/bin/env node
/**
 * plan — the constraint set an author is handed before the first statement.
 *
 * WHY THIS GATE EXISTS, and it is the only gate here that exists because
 * something larger was measured and refused.
 *
 * The proposal was a swarm of cheap agents at design time: enumerate N ways a
 * task could develop in this repository and check each for problems that show
 * up later. A back-test, pre-registered before the sample was read, asked the
 * question that decides it — of the things the pipeline MISSED and fixed later,
 * how many were forks, two defensible implementations both satisfying every
 * stated criterion? Over the largest corpus: of 287 specs, 22 gained statements
 * after the spec was first approvable (+313 in all), and six of those also
 * gained ANSWERED QUESTIONS, which is the existing gate working. Counting those
 * 22 with the fifteen most recent ledger rows: **3 forks of 37 evidenced items,
 * 0.081**, under the 0.10 the pre-registration had named as the threshold for
 * building a generator at all. And all three had been recorded at the time — as
 * decision records or ledger rows. Noticing was never the scarce step.
 *
 * What an author actually lacks at the moment they open a ticket is the
 * constraint set that already exists in the repository, in files, unread. That
 * is what this prints, and every line of it is a LOOKUP:
 *
 *   - what the touched modules declare they depend on, from their passports;
 *   - who declares them back, which is the question "what breaks if I change
 *     this" and the one authors get wrong;
 *   - which decision records name the area, each with its status, so a reversed
 *     decision is not read as the current one;
 *   - what is already owed there, from the ledger.
 *
 * NO MODEL IS INVOLVED. That is the whole difference between this gate and the
 * thing the measurement refused, and it is why this is a gate rather than a
 * report: a lookup has an exit code.
 *
 * FOUR REFUSALS, each one a defect somebody already hit.
 *
 *   `PL02` a touched path belongs to no module the model declares. The
 *          checklist would then be SILENT about that path, and a silent
 *          checklist reads exactly like a clean one — the same shape as
 *          `MU05`, where a mutation run that planted nothing printed a tick.
 *   `PL03` a record whose status says it was superseded and names no successor.
 *          An author sent to read it finds a reversed decision and no current
 *          one, which is worse than finding nothing.
 *   `PL04` two records in one directory claim the same id, so every reference
 *          by that id is ambiguous. MEASURED 2026-12-11 on the largest corpus:
 *          five of forty decision records share a number with another file
 *          (0009, 0010, 0015, 0016, 0021), thirty-one ledger ids name more than
 *          one row, and sixteen ticket ids name two spec files each. The number
 *          is handed out on a branch and collides at merge; the slug is the
 *          identity, as one of those very rows says about itself.
 *   `PL05` an open ledger row touches a module this change touches. A NOTE, not
 *          a refusal: debt is a decision somebody already took, and a gate that
 *          failed for it would be refusing the ledger's whole purpose.
 *
 * The modules come from `architecture.passports` — the strict tier — because
 * that is what declares a module in every corpus measured. A repository whose
 * model lives only in the coarse map gets CANNOT RUN naming the setting, rather
 * than a checklist built from half a model.
 *
 * Usage:
 *   specgate plan <path>… [--touched] [--base <ref>] [--json]
 *                 [--config <file>] [--root <dir>]
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  EXIT, say, loadConfig, ConfigError, parseArgv, ArgvError, VERSION, withVersion,
  parseModel, moduleOfPath, touchedPaths, list,
  ruled, verdict, hardenFrom, markOf,
} from './_core.mjs';

const NAME = 'plan';

export async function plan({
  cwd = process.cwd(), configPath = null, root = null, paths = [], touched = false, base = null,
} = {}) {
  let config;
  try {
    config = await loadConfig({ startDir: cwd, path: configPath });
  } catch (err) {
    if (err instanceof ConfigError) return cannotRun('PL01', err.message);
    throw err;
  }
  if (root !== null) config = { ...config, root: resolve(cwd, root) };
  const p = config.plan;
  const a = config.architecture;

  if (a.modulesDir === null) {
    return cannotRun('PL01',
      '`architecture.modulesDir` is null, so no path can be resolved to a module and a checklist '
      + 'built from no model would print an empty one.');
  }
  if (a.passports === null && a.map === null) {
    return cannotRun('PL01',
      'both `architecture.passports` and `architecture.map` are null, so nothing declares a '
      + 'module. There is no model to look anything up in.');
  }
  const modulesRoot = join(config.root, a.modulesDir);
  if (!existsSync(modulesRoot)) {
    return cannotRun('PL01',
      `architecture.modulesDir is '${a.modulesDir}', which does not exist under ${config.root}.`);
  }

  // ── what the author touched ──────────────────────────────────────────────
  let want = [...paths];
  if (touched) {
    try {
      want = [...want, ...touchedPaths(config.root, '.', base)];
    } catch (err) {
      return cannotRun('PL01', `${err.message}`);
    }
  }
  want = [...new Set(want.map((x) => String(x).replace(/^\.\//, '')))].filter((x) => x !== '');
  if (want.length === 0) {
    return cannotRun('PL01',
      'no paths given. Name the files the change will touch, or pass --touched to read them from '
      + 'the branch. A checklist for nothing is not an empty checklist — it is no answer.');
  }

  // ── the model: the passports where there are any, else the coarse map ────
  //
  // BOTH ADOPTIONS, and the second one was added because of the first run on
  // this gate's OWN repository: it declares three packages in
  // `spec/architecture.yaml` and no passport per package — deliberately, since
  // a passport would restate what each `index.mjs` says — so a passports-only
  // gate answered CANNOT RUN here. Its own config says why that matters: "a
  // gate that has never run on its own repository is the weakest kind."
  //
  // The map is read for its module list alone, not cross-checked against the
  // passports: that comparison is `arch-check`'s whole job and a second copy of
  // it here would be a second answer.
  const model = new Map();
  let from = 'passports';
  if (a.passports !== null) {
    const dirs = readdirSync(modulesRoot).filter((d) => {
      try { return statSync(join(modulesRoot, d)).isDirectory(); } catch { return false; }
    }).sort();
    for (const name of dirs) {
      const at = join(modulesRoot, name, a.passports);
      if (!existsSync(at)) continue;
      const parsed = parseModel(readFileSync(at, 'utf8'), { path: a.passports });
      if (parsed.value === null) continue;
      model.set(name, { name, dependsOn: list(parsed.value[a.keys.dependsOn]).map(norm(a)) });
    }
  }
  if (model.size === 0 && a.map !== null) {
    from = 'map';
    const at = join(config.root, a.map);
    if (!existsSync(at)) {
      return cannotRun('PL01', `architecture.map points at ${a.map}, which does not exist.`);
    }
    const parsed = parseModel(readFileSync(at, 'utf8'), { path: a.map });
    if (parsed.value === null) {
      return cannotRun('PL01',
        `${a.map} could not be read, so nothing declares a module here.`);
    }
    // `list()` keeps STRINGS and numbers and drops objects — it is for a
    // `dependsOn`, not for a module list whose entries are records. Measured
    // on this repository's own map: three modules in, zero out.
    const declared = parsed.value[a.keys.modules];
    for (const entry of Array.isArray(declared) ? declared : []) {
      const name = typeof entry === 'string' ? entry : entry?.[a.keys.name];
      if (typeof name !== 'string' || name.trim() === '') continue;
      model.set(name, {
        name,
        dependsOn: list(typeof entry === 'string' ? [] : entry?.[a.keys.dependsOn]).map(norm(a)),
      });
    }
  }
  if (model.size === 0) {
    return cannotRun('PL01',
      `nothing declares a module: no passport named '${a.passports ?? '(none configured)'}' was `
      + `read under ${a.modulesDir}, and ${a.map === null ? 'no map is configured' : `${a.map} `
      + 'declares no module list'}.`);
  }

  // Who declares whom, which is the direction an author cannot see from their
  // own module's file.
  const dependedOnBy = new Map([...model.keys()].map((m) => [m, []]));
  for (const m of model.values()) {
    for (const dep of m.dependsOn) {
      if (dependedOnBy.has(dep)) dependedOnBy.get(dep).push(m.name);
    }
  }

  const findings = [];
  const touchedModules = new Map();
  const homeless = [];
  for (const path of want) {
    const name = moduleOfPath(path, a.modulesDir);
    if (name === null || !model.has(name)) { homeless.push(path); continue; }
    if (!touchedModules.has(name)) touchedModules.set(name, []);
    touchedModules.get(name).push(path);
  }
  if (homeless.length > 0) {
    findings.push({
      code: 'PL02', level: 'fail', path: null, line: null,
      message: `${homeless.length} path(s) belong to no module this model declares, so the `
        + 'checklist says nothing about them — which reads exactly like a clean checklist:\n'
        + homeless.slice(0, 8).map((x) => `           ${x}`).join('\n')
        + (homeless.length > 8 ? `\n           … and ${homeless.length - 8} more` : '')
        + `\n         A path under ${a.modulesDir}/<module>/ is looked up; anything else needs a `
        + 'module of its own, or it is work this gate cannot brief.',
    });
  }

  // ── the records, and whether they still hold ─────────────────────────────
  const records = p.decisionsDir === null ? [] : readRecords(config.root, p.decisionsDir, p);
  const debt = p.debtDir === null ? [] : readRecords(config.root, p.debtDir, p);
  const notes = [];
  if (p.decisionsDir === null) {
    notes.push('`plan.decisionsDir` is null, so no decision record is looked up and an author is '
      + 'told nothing about what already governs this area.');
  }
  if (p.debtDir === null) {
    notes.push('`plan.debtDir` is null, so nothing says what is already owed here.');
  }

  // SCOPED TO WHAT THE CHECKLIST ACTUALLY NAMED, and it took three tries to get
  // this right. The first version reported every duplicate id in the
  // repository — true about the ledger, no answer to the question asked. The
  // second scoped it to records whose text names a touched module, and in the
  // largest corpus half the ledger mentions `checkout`: sixteen findings for
  // one file. What misleads an author is an id THE CHECKLIST TOLD THEM TO READ
  // that names two files, so that is the refusal; the ledger's own duplicates
  // are counted into the note instead, where hygiene belongs.
  const mine = [...touchedModules.keys()];
  const relevant = (r) => mine.some((m) => r.names(m));
  const ambiguous = (rows) => {
    const byId = new Map();
    for (const r of rows.filter((x) => x.id !== null)) {
      if (!byId.has(r.id)) byId.set(r.id, []);
      byId.get(r.id).push(r.file);
    }
    return byId;
  };
  const decisionIds = ambiguous(records);
  const debtIds = ambiguous(debt);
  for (const r of records.filter((x) => relevant(x) && x.id !== null)) {
    const files = decisionIds.get(r.id) ?? [];
    if (files.length < 2) continue;
    if (findings.some((f) => f.code === 'PL04' && f.message.startsWith(`${r.id} `))) continue;
    findings.push({
      code: 'PL04', level: 'cannot-run', path: `${p.decisionsDir}/${files[0]}`, line: null,
      message: `${r.id} names ${files.length} files in ${p.decisionsDir} — ${files.join(', ')}. `
        + 'The checklist below tells an author to read it and cannot say which one governs. The '
        + 'number was handed out on a branch and collided at merge; the slug is the identity.',
    });
  }
  for (const r of records.filter((x) => x.superseded && x.successor === null && relevant(x))) {
    findings.push({
      code: 'PL03', level: 'fail', path: `${p.decisionsDir}/${r.file}`, line: r.statusLine,
      message: `${r.id ?? r.file} says it was superseded and names no successor ("${r.status}"). An `
        + 'author sent here finds a reversed decision and no current one, which is worse than '
        + 'finding nothing. Name what replaced it.',
    });
  }

  // ── the checklist itself ─────────────────────────────────────────────────
  const rows = [];
  for (const [name, files] of [...touchedModules].sort()) {
    const mod = model.get(name);
    const mine = (rs) => rs.filter((r) => r.names(name));
    const governing = mine(records).filter((r) => !r.superseded);
    const reversed = mine(records).filter((r) => r.superseded);
    const owed = mine(debt).filter((r) => r.open);
    rows.push({
      module: name,
      files,
      dependsOn: mod.dependsOn,
      dependedOnBy: dependedOnBy.get(name) ?? [],
      governing: governing.map((r) => ({ id: r.id ?? r.file, status: r.status })),
      reversed: reversed.map((r) => ({ id: r.id ?? r.file, status: r.status })),
      owed: owed.map((r) => ({ id: r.id ?? r.file, status: r.status })),
    });
    // ONE NOTE PER MODULE. The first version wrote one per row and a single
    // module in the largest corpus owes 53 of them: a checklist longer than a
    // screen has already failed its purpose.
    if (owed.length > 0) {
      findings.push({
        code: 'PL05', level: 'note', path: p.debtDir, line: null,
        message: `${name} already owes ${owed.length} open ledger row(s) — `
          + `${owed.slice(0, 5).map((r) => r.id ?? r.file).join(', ')}`
          + `${owed.length > 5 ? `, and ${owed.length - 5} more` : ''}. Deciding the same thing `
          + 'twice, in two directions, is what a ledger exists to prevent.'
          + (() => {
            const dup = [...new Set(owed.filter((r) => (debtIds.get(r.id) ?? []).length > 1)
              .map((r) => r.id))];
            return dup.length === 0 ? ''
              : ` ${dup.length} of those ids name more than one row (${dup.slice(0, 4).join(', ')}`
                + `${dup.length > 4 ? ', …' : ''}), so a reference by number does not resolve.`;
          })(),
      });
    }
  }
  if (p.minNameLength > 0) {
    const short = [...touchedModules.keys()].filter((n) => n.length < p.minNameLength);
    if (short.length > 0) {
      notes.push(`${short.join(', ')} ${short.length === 1 ? 'is' : 'are'} shorter than `
        + `plan.minNameLength (${p.minNameLength}), so no record was matched by name for `
        + `${short.length === 1 ? 'it' : 'them'}: on two corpora a three-letter name matched a word `
        + 'in half the records. Its dependencies are still listed.');
    }
  }

  const graded = ruled(findings, hardenFrom(config));
  const cannot = graded.some((f) => f.level === 'cannot-run');
  return {
    status: verdict(graded, { cannot }),
    findings: graded,
    notes,
    rows,
    modules: model.size,
    from,
    paths: want.length,
    records: records.length,
    debt: debt.length,
  };
}

const norm = (a) => (dep) => {
  if (a.packagePattern === null) return dep;
  const m = new RegExp(a.packagePattern).exec(String(dep));
  return m === null ? dep : m[1];
};

/**
 * A directory of numbered markdown records, each reduced to what a checklist
 * needs: its id (from the FILENAME, so a reference by id can be checked for
 * ambiguity), its status line, and whether its text names a given module.
 *
 * The status is the `**Status:**` line, which is how every corpus measured
 * writes it. A row with no such line is kept — it is still a record — with a
 * null status, because dropping it would make the ambiguity check blind to it.
 */
function readRecords(root, dir, p) {
  const at = join(root, dir);
  if (!existsSync(at)) return [];
  const idRe = new RegExp(p.recordIdPattern);
  const out = [];
  for (const file of readdirSync(at).filter((f) => f.endsWith('.md')).sort()) {
    let text;
    try { text = readFileSync(join(at, file), 'utf8'); } catch { continue; }
    const lines = text.split('\n');
    const i = lines.findIndex((l) => /^\s*\*\*Status:?\*\*/i.test(l));
    // ONE LINE, CLIPPED. Measured on the largest corpus: one record's status is
    // three amendments long, and printed whole it is the checklist. A reader
    // needs to know whether the decision still holds, not its history.
    const raw = i < 0 ? null : lines[i].replace(/^\s*\*\*Status:?\*\*\s*/i, '').trim();
    const status = raw === null ? null
      : (raw.length > 100 ? `${raw.slice(0, 97)}…` : raw);
    const idMatch = idRe.exec(file);
    const low = (raw ?? '').toLowerCase();
    out.push({
      file,
      id: idMatch === null ? null : idMatch[1],
      status: status ?? '(no status line)',
      statusLine: i < 0 ? null : i + 1,
      superseded: p.supersededMarkers.some((m) => low.includes(String(m).toLowerCase())),
      open: p.openMarkers.some((m) => low.includes(String(m).toLowerCase())),
      // A successor is named when the status points at ANOTHER record by id.
      // Its own id does not count: a status that merely repeats the record's
      // number while saying it was superseded names no replacement.
      successor: successorIn(raw, p, idMatch === null ? null : idMatch[1]),
      names: (module) => module.length >= p.minNameLength
        && new RegExp(`\\b${module.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text),
    });
  }
  return out;
}

/** The first record id in a status line that is not the record's own. */
function successorIn(status, p, own) {
  const re = new RegExp(p.recordIdPattern.replace(/^\^/, ''), 'g');
  for (const m of String(status ?? '').matchAll(re)) {
    if (m[1] !== own) return m[1];
  }
  return null;
}

function cannotRun(code, message) {
  return {
    status: EXIT.CANNOT_RUN,
    findings: [{ code, level: 'cannot-run', path: null, line: null, message }],
    notes: [], rows: [], modules: 0, paths: 0, records: 0, debt: 0,
  };
}

export function render(result, { json = false } = {}) {
  if (json) return JSON.stringify({ ...result, version: VERSION }, null, 2);
  const out = [];
  if (result.rows.length === 0 && result.findings[0]?.level === 'cannot-run') {
    out.push(`[${NAME}] ? ${result.findings[0].code}  CANNOT RUN — ${result.findings[0].message}`);
    return withVersion(out);
  }
  const names = (xs) => (xs.length === 0 ? '(none)' : xs.join(', '));
  for (const r of result.rows) {
    out.push(`[${NAME}] ${r.module}  ${r.files.length} file(s)`);
    out.push(`[${NAME}]   depends on:     ${names(r.dependsOn)}`);
    out.push(`[${NAME}]   depended on by: ${names(r.dependedOnBy)}`);
    const shown = r.governing.slice(0, 6);
    out.push(`[${NAME}]   governed by:    ${r.governing.length === 0 ? '(nothing names it)'
      : shown.map((d) => `${d.id} — ${d.status}`).join('\n' + `[${NAME}]                   `)}`);
    if (r.governing.length > shown.length) {
      out.push(`[${NAME}]                   … and ${r.governing.length - shown.length} more that `
        + 'name it; the six above are the ones a reader gets through');
    }
    if (r.reversed.length > 0) {
      out.push(`[${NAME}]   REVERSED, do not build on: `
        + r.reversed.map((d) => `${d.id} — ${d.status}`).join('; '));
    }
    if (r.owed.length > 0) {
      out.push(`[${NAME}]   already owed:   ${r.owed.length} row(s) — `
        + `${r.owed.slice(0, 6).map((d) => d.id ?? d.file).join(', ')}`
        + `${r.owed.length > 6 ? `, and ${r.owed.length - 6} more` : ''}`);
    }
  }
  for (const f of result.findings) {
    const mk = f.level === 'cannot-run' ? '?' : markOf(f.level);
    out.push(`[${NAME}] ${mk} ${f.code}  ${f.path === null ? '' : `${f.path}  `}${f.message}`);
  }
  for (const n of result.notes) out.push(`[${NAME}]   note: ${n}`);
  const fails = result.findings.filter((f) => f.level === 'fail').length;
  const mark = result.status === EXIT.CANNOT_RUN ? '?' : result.status === EXIT.OK ? '✓' : '✗';
  out.push(`[${NAME}] ${mark} ${result.rows.length} module(s) from ${result.paths} path(s), `
    + `declared by the ${result.from ?? 'passports'}, `
    + `${result.records} record(s) and ${result.debt} ledger row(s) read`
    + `${fails > 0 ? `, ${fails} finding(s)` : ''}`);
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

export const ARGV = { flags: ['json', 'touched'], options: ['config', 'root', 'base'] };

export function optionsFrom(parsed) {
  return {
    configPath: parsed.options.config ?? null,
    root: parsed.options.root ?? null,
    base: parsed.options.base ?? null,
    touched: parsed.flags.touched === true,
    paths: parsed.positionals,
  };
}

if (isMain()) {
  let argv;
  try {
    argv = parseArgv(process.argv.slice(2), ARGV);
  } catch (err) {
    if (err instanceof ArgvError) {
      say(`[${NAME}] ✗ ${err.message}`);
      process.exit(EXIT.CANNOT_RUN);
    }
    throw err;
  }
  const result = await plan(optionsFrom(argv));
  // `say` writes and EXITS with the code it is given. A `process.exit` after it
  // never runs, which is how this gate printed `? PL01 CANNOT RUN` and exited
  // 0 — caught by its own probes before it was committed.
  say(`${render(result, { json: argv.flags.json === true })}\n`, result.status);
}
