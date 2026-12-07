#!/usr/bin/env node
/**
 * doctor — "is my adoption correct?", answered without running a single gate.
 *
 * Before this, the only way to ask was to run everything and read seven
 * verdicts, most of which would be CANNOT RUN for reasons that are about the
 * config rather than about the repository. This command separates those two
 * questions:
 *
 *   `specgate doctor`  can each gate run here at all, and if not, what is
 *                      missing — a config question, answered in milliseconds
 *   `specgate lights`  which lanes does this repository REQUIRE, and what
 *                      probes are behind them (SG-A7)
 *   `specgate ready`   what do those lanes say about this commit
 *
 * It reads the config and the filesystem. It runs no gate, so it cannot tell
 * you that a gate PASSES — only that it would be able to answer.
 *
 * Exit codes, and the shape is deliberate: **0 even when gates are unusable**,
 * because "red-check needs a command and you have not given it one" is
 * information about an adoption in progress, not a failure. `2` when the
 * config is missing or invalid, because then doctor itself could not run. It
 * never exits 1: there is no finding here that is the repository's fault.
 *
 * Usage: specgate doctor [--json] [--config <file>] [--root <dir>]
 */

import { existsSync, statSync } from 'node:fs';
import { realpathSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXIT, say, loadConfig, ConfigError, parseArgv, ArgvError, VERSION, withVersion, CONFIG_NAMES,
  pendingNotes,
  cannotIsolate, adapterNotes, forgeNotes, agentNotes,
} from './_core.mjs';

const NAME = 'doctor';

/**
 * What each gate needs before it can answer anything. One row per gate, and
 * the `needs` is the exact config key — a reader should go from "cannot run"
 * to the line they have to write without opening anything else.
 */
const REQUIREMENTS = [
  {
    gate: 'spec-gate',
    check: (c) => (existsSync(join(c.root, c.specsDir))
      ? null
      : `specsDir '${c.specsDir}' does not exist. It is where the specs live; a gate pointed at nothing reads every spec it finds, which is none.`),
  },
  {
    gate: 'docs-links',
    check: () => null,
    note: 'needs nothing — it reads the markdown that is there',
  },
  {
    gate: 'board',
    check: (c) => {
      if (c.board.dir === null) {
        return 'board.dir is null, so this repository has no board in git. The gate says CANNOT RUN, which is not the same as passing — three of five measured repositories are in exactly this state.';
      }
      if (!existsSync(join(c.root, c.board.dir))) return `board.dir '${c.board.dir}' does not exist`;
      return c.board.columns.length === 0 ? 'board.dir is set and board.columns names no column' : null;
    },
  },
  {
    gate: 'gate-change',
    check: (c) => (c.gateChange.paths.length === 0
      ? 'gateChange.paths is empty — nothing here is declared to BE a gate, so the check would pass every branch. Name the files, or do not run it.'
      : null),
  },
  {
    gate: 'test-guard',
    check: () => null,
    note: 'needs nothing for its default tier: a file whose name carries a test suffix is guarded',
  },
  {
    gate: 'red-check',
    check: (c) => {
      const { adapter, run } = c.redCheck;
      if (adapter === null && run === null) {
        return 'neither redCheck.adapter nor redCheck.run is set — there is no way to run one test file, so nothing can be measured. Name an adapter (`vitest`, `node-test`, `jest`, or an object of your own) or give a command line with `{file}` in it.';
      }
      // An adapter that cannot isolate a file says so itself, and repeating the
      // old `run is not set` here would be this command's own stale prose.
      return adapter === null ? null : cannotIsolate(adapter, 'file');
    },
    extra: (c) => {
      const { adapter, runCase, services } = c.redCheck;
      const out = [];
      const perCase = adapter === null ? runCase : adapter.runCase;
      if (perCase === null) {
        out.push('nothing runs ONE CASE, so a case ADDED to a file that already existed is not measured (W2). Roughly 4–7% of new cases arrive that way.');
      }
      if (services.length === 0) {
        out.push('redCheck.services declares nothing, so no database this run talks to is checked for host, port and name.');
      }
      // What the runner admits it cannot do, and whether anybody has ever run
      // it — the two things SG-B3 added that a command line could not say.
      if (adapter !== null) out.push(...adapterNotes(adapter));
      return out;
    },
  },
  {
    gate: 'arch-check',
    check: (c) => (c.architecture.map === null && c.architecture.passports === null
      ? 'architecture.map and architecture.passports are both null, so there is no model to check the tree against. Point `map` at your model file (`.yaml`, `.yml` or `.json`), name the `passports` file beside each module, or both — the passport wins where they disagree. A repository with no modules leaves them null and does not run this gate.'
      : null),
    extra: (c) => {
      const out = [];
      const a = c.architecture;
      if (a.passports === null) {
        out.push("architecture.passports is null, so nothing checks a module's declared public surface against its index — the strict tier (AC10) is off, and a map alone cannot see a stale export.");
      }
      if (a.map === null) {
        out.push('architecture.map is null, so the passports are the whole model and nothing cross-checks them (AC11 can never fire).');
      }
      if (a.publicFiles.length === 0) {
        out.push('architecture.publicFiles and mayNotReExport are empty, so a facade handing out an adapter is not refused (AC08).');
      }
      if (a.noModuleDeps.length === 0) {
        out.push('architecture.noModuleDeps is empty, so no layer is held to depending on no module at all (AC05).');
      }
      return out;
    },
  },
  {
    gate: 'merge-check',
    // Nothing is REQUIRED, and that is the honest row: with no configuration at
    // all this gate discovers number spaces from file names, reads the board's
    // index if there is one and refuses a new reference by line number. What it
    // cannot do without a base branch is the thing it exists for.
    check: () => null,
    extra: (c) => {
      const out = [];
      const m = c.mergeCheck;
      if (m.spaces === 'off' && m.registries.length === 0) {
        out.push('mergeCheck.spaces is off and no registries are declared, so no number space is checked at all — the lane that catches two branches allocating one number is doing nothing.');
      }
      if (m.registries.length === 0) {
        out.push('mergeCheck.registries is empty, so a number claimed INSIDE a file (a finding id, an issue number in prose) is not checked. Only file names are, and those need no declaration.');
      }
      if (m.indexes.length === 0) {
        out.push('mergeCheck.indexes is empty, so no prose count is checked against the records it counts.');
      } else if (m.indexes.includes('board') && c.board.dir === null) {
        out.push("mergeCheck.indexes names 'board' and board.dir is null, so there are no cards to compare an index with. Declare a record set — { index, records, idFrom, idPattern } — for a ledger you do keep in files.");
      }
      if (!m.citations) {
        out.push('mergeCheck.citations is off, so a reference by line number is allowed, and the one recorded case of it was correct on both sides of a merge and wrong afterwards.');
      }
      return out;
    },
  },
  {
    gate: 'review-present',
    check: (c) => (c.reviewPresent.forge === null
      ? 'reviewPresent.forge is not set — this gate reads a pull request\'s comments and writes a commit status, so it cannot answer from the repository alone. `forge: \'github\'`, or an object of your own with prView, comments and setStatus.'
      : null),
    extra: (c) => {
      const out = [];
      const f = c.reviewPresent.forge;
      if (c.reviewPresent.coverage === 'head') {
        out.push("reviewPresent.coverage is 'head', so ANY push invalidates ANY review — the weaker rule (weak spot W9). 'files' credits the review for the files the push did not touch.");
      }
      if (f !== null && f.postComment === null) {
        out.push(`forge '${f.id}' declares no postComment, so this gate can judge a review and \`specgate review-post\` cannot create one.`);
      }
      if (f !== null) out.push(...forgeNotes(f));
      return out;
    },
  },
  {
    gate: 'citations',
    check: (c) => (c.specsDir === null
      ? 'there is no specsDir, so there are no statements for anything to cite.'
      : null),
    extra: (c) => {
      const out = [];
      const t = c.citations;
      if (t.scope === 'derived') {
        out.push("citations.scope is 'derived', so a bare `S4` is scoped by its describe chain or its file and the verdict says which tier answered. That is the adoptable tier: measured on the largest corpus, 2 001 of 12 233 citations name their ticket and 4 298 cannot be scoped at all. `specgate citations --qualify --write` rewrites what it can prove; 'qualified' is the tier to move to afterwards.");
      }
      if (t.presence === 'report') {
        out.push('citations.presence is \'report\', which is the shipped default: a test can exercise a statement without naming it, so an uncited statement is a gap in the RECORD rather than proof that nothing covers it. On the largest corpus that lane reports 48% of statements.');
      }
      if (t.ownership === 'qualified') {
        out.push("citations.ownership is 'qualified': a citation that NAMES its ticket and misses fails, and one this gate scoped itself is reported. The split is by evidence — 7 against 44 on the largest corpus — because a derived scope is a guess this gate made.");
      }
      if (t.orphans === 'off') {
        out.push('citations.orphans is off, so a citation of a statement that was deleted or withdrawn is reported as an unresolved id instead — the same finding with a worse message.');
      }
      return out;
    },
  },
  {
    gate: 'audit-present',
    check: (c) => (c.audit.forge === null
      ? "audit.forge is not set and neither is reviewPresent.forge — this gate reads a pull request's comments and writes a commit status, so it cannot answer from the repository alone. Name one forge for both; `--artifact FILE` rehearses the check locally and writes no status."
      : null),
    extra: (c) => {
      const out = [];
      const a = c.audit;
      if (a.agent === null) {
        out.push("audit.agent is not set, so `specgate audit` cannot produce an artifact for this gate to read: an audit nobody ran must not look like an audit that found nothing. `agent: 'claude'`, or an object of your own whose `run` command line reads a prompt on stdin.");
      } else {
        out.push(...agentNotes(a.agent));
      }
      if (a.runs < 2) {
        out.push(`audit.runs is ${a.runs}, so the audit cannot measure its own spread — the recorded case is 5 findings and 8 findings with zero overlap on one tree, and one sample looks exactly like a fact.`);
      }
      if (a.areaFrom.length === 0) {
        out.push('audit.areaFrom is empty, so the records that MENTION what this branch changed are found by the basename of each changed file. That half is the one the audit earns its keep on — an older ADR a branch silently invalidated — and a pattern per layout (`^libs/modules/([^/]+)/`) finds it far better than a filename.');
      }
      if (a.forge !== null && a.forge.postComment === null) {
        out.push(`forge '${a.forge.id}' declares no postComment, so this gate can judge an artifact and \`specgate audit --post\` cannot put one up.`);
      }
      return out;
    },
  },
  {
    gate: 'mutants',
    check: (c) => {
      const inv = c.redCheck.adapter;
      if (c.redCheck.run === null && (inv === null || inv.runFile === null)) {
        return 'there is no command that runs a test — `redCheck.run`, or an adapter with `runFile`. A mutant can be planted and nothing can be asked about it, so this gate cannot answer.';
      }
      return null;
    },
    extra: (c) => {
      const out = [];
      const m = c.mutants;
      if (!m.failOnSurvivor) {
        out.push('mutants.failOnSurvivor is false, which is the shipped default: a statement whose mutants nobody catches is REPORTED and does not fail the branch. Turn it on once you have seen what your own suite does with them.');
      }
      if (m.classes.length === 0) {
        out.push('mutants.classes is empty, so only the built-in catalogue runs — five kinds of generic defect. The classes that name YOUR mechanisms (an advisory-lock helper, a tenant clause) are the ones your tests are most likely to be silent about, and no catalogue can guess them.');
      }
      if (m.subjects.length === 0) {
        out.push(`mutants.subjects is empty, so the code under test is found by following the citing test's relative imports ${m.hops} hop(s). Measured on a large corpus, that reaches far more files than the statement is about: 495 327 mutants described where a cap of ${m.maxPerStatement} per statement runs a fraction. Naming where the code lives is what makes the cost per pull request affordable.`);
      }
      if (c.redCheck.runCase === null && (c.redCheck.adapter === null || c.redCheck.adapter.runCase === null)) {
        out.push('no per-case command, so a citing test is measured as a whole FILE: a survivor then means no test in the file noticed, and a catch could be any test in it. `redCheck.runCase` buys the per-case answer.');
      }
      return out;
    },
  },
  {
    // Not a gate, and in here anyway: it is the command with the most
    // prerequisites of anything this framework ships, and the alternative to
    // saying so here is an operator discovering them one refusal at a time
    // with a map already written.
    gate: 'wave',
    check: (c) => {
      const w = c.wave;
      const missing = [];
      if (w.digger === null) missing.push('`wave.digger` (the agent that digs — there is no default worth guessing)');
      if (w.hard.length === 0) missing.push('`wave.hard` (the checks a tunnel must still pass, without which `blocked` can never happen)');
      if (w.usdPerMonth === null) missing.push('`wave.usdPerMonth` (the ceiling on what every wave in the store may spend in one month — `dig` refuses without one, because the map\'s own cap is written by whoever runs the wave)');
      if (c.redCheck.run === null && (c.redCheck.adapter === null || c.redCheck.adapter.runFile === null)) {
        missing.push('a command that runs ONE test file (`redCheck.run` or an adapter with `runFile`) — the sensor runs the public check and the hidden twin through it');
      }
      return missing.length === 0 ? null : `a wave needs ${missing.join('; ')}.`;
    },
    note: 'a wave also needs `SPECGATE_WAVE_DIR` and `SPECGATE_SENSOR_DIR` (both mode 700) in '
      + 'the environment, both outside this repository, and it costs money: `specgate wave plan` '
      + 'prices one and launches nothing, `specgate wave dig --dry-run` prices it against both '
      + 'caps, and `specgate wave trail spend` says who has spent what. The digger\'s credential '
      + 'belongs in the environment and nowhere else — see docs/credentials.md.',
    extra: (c) => {
      const out = [];
      if (c.wave.digger !== null && c.wave.digger.verified === undefined) out.push('');
      if (c.wave.digger !== null && !String(c.wave.digger.run ?? '').includes('{usd}')) {
        out.push("wave.digger's command line does not name `{usd}`, so the digger is never told its per-digger cap: one run is bounded by the wall clock alone. The harness still stops launching at both caps.");
      }
      if (c.wave.nonProduct === null) {
        out.push('wave.nonProduct is null, so what a digger may not touch is derived: the specs directory, the wave directory, the manifests, the lock files, the CI directory and this config — plus every path your own test classifier calls a test, which is not overridable.');
      }
      return out.filter((x) => x !== '');
    },
  },
  {
    gate: 'ready',
    check: (c) => {
      const steps = c.ready.steps;
      if (steps === null) return null;
      return steps.some((s) => s.quick === true)
        ? null
        : 'ready.steps marks no step `quick`, so `--quick` would run nothing and must not print READY.';
    },
    extra: (c) => [
      ...(c.ready.ledger === null
        ? ['ready.ledger is null, so no run is recorded. "The gates were green on this commit" is then not checkable afterwards.']
        : []),
      // SG-E9. The honest default, said out loud: with no lane declaring
      // `rerun`, a failure from a race and a failure from a defect are the
      // same exit 1, and nothing here can tell them apart.
      ...((c.ready.steps ?? []).some((x) => x.rerun !== undefined && x.rerun !== null && x.rerun !== false)
        ? (c.ready.rerun.maxUnits === 0
          ? ['ready.rerun.maxUnits is 0, so a lane that declares `rerun` is never asked after all — every declaration is kept and nothing is spent. Deliberate, and worth knowing.']
          : [])
        : ['no lane declares `rerun`, so no failure is checked for reproduction: a failure from a race and a failure from a defect are the same exit 1 here (W11, RD03). `rerun` on a step decides it, and `gate-probes` needs only `rerun: true`.']),
    ],
  },
  {
    gate: 'predictions',
    check: (c) => {
      const inv = c.redCheck.adapter?.runCase ?? c.redCheck.runCase ?? null;
      if (inv === null) {
        return 'there is no command that runs ONE CASE — `redCheck.runCase`, or an adapter with '
          + '`runCase`. A prediction names a case, and a gate that cannot run one case can only '
          + 'report what the reviewer typed.';
      }
      return null;
    },
    extra: (c) => {
      const out = [];
      if ((c.predictions.paths ?? []).length === 0) {
        out.push('predictions.paths is empty, so no branch is REQUIRED to carry a prediction and '
          + 'this gate reports on the ones it is given. That is the adoptable tier: requiring one '
          + 'everywhere is a quota, and a quota is met with restatements. Name the paths where '
          + 'being wrong is expensive — money, rights, deletion, migrations.');
      }
      out.push('the store is a pull request comment and this gate does not read one: pass '
        + '--artifact FILE. `review-present` and `audit-present` each carry their own forge '
        + 'access, and a third copy is the drift this repository exists to prevent.');
      return out;
    },
  },
  {
    gate: 'release-check',
    // The ledger half always has something to say — it is about the copy of the
    // gates you are running — so this gate never cannot-run for want of
    // configuration. Only the changelog half needs a path.
    check: () => null,
    extra: (c) => {
      const out = [];
      if (c.releases.changelog === null) {
        out.push('releases.changelog is null, so only the rule ledger is checked. Point it at your '
          + 'changelog and the entries, their order and their tags are checked too — that half '
          + 'knows nothing about specgate and works for any repository.');
      }
      // THE UPGRADE PATH, in the one command whose job is configuration advice:
      // every rule that is still only printing, and the version it starts
      // failing in. A note nobody is told about is a surprise with a date on
      // it.
      const notes = pendingNotes({ harden: c.rules.harden });
      for (const n of notes) {
        out.push(`${n.code} (${n.gate}) is a NOTE here: it prints and does not fail`
          + (n.hardens === null
            ? ', and is not scheduled to harden.'
            : `, and becomes a failure in ${n.hardens}. \`rules: { harden: ['${n.code}'] }\` makes it `
              + 'fail today, which is how you find out what the upgrade costs before you take it.')
          + (n.why === null ? '' : ` ${n.why}`));
      }
      if (c.rules.harden.length > 0) {
        out.push(`rules.harden names ${c.rules.harden.join(', ')}: ${c.rules.harden.length === 1 ? 'that rule' : 'those rules'} `
          + 'fails here before the version it was scheduled for, which is this repository being '
          + 'stricter than the framework asks.');
      }
      return out;
    },
  },
];

export async function doctor({ cwd = process.cwd(), configPath = null, root = null } = {}) {
  let config;
  try {
    config = await loadConfig({ startDir: cwd, path: configPath });
  } catch (err) {
    if (err instanceof ConfigError) {
      return {
        status: EXIT.CANNOT_RUN,
        findings: [{ code: 'DR00', level: 'cannot-run', path: null, line: null, message: err.message }],
        configFile: null, gates: [], paths: [], notes: [],
      };
    }
    throw err;
  }
  if (root !== null) config = { ...config, root: resolve(cwd, root) };

  const gates = REQUIREMENTS.map((req) => {
    const why = req.check(config);
    return {
      gate: req.gate,
      usable: why === null,
      why,
      note: why === null ? (req.note ?? null) : null,
      extra: why === null && req.extra ? req.extra(config) : [],
    };
  });

  // Every key that names a place, checked for being there. A path that is not
  // there is the single most common adoption defect, and the only one a reader
  // cannot see from the config file alone.
  const paths = [
    { key: 'specsDir', value: config.specsDir },
    ...(config.board.dir === null ? [] : [{ key: 'board.dir', value: config.board.dir }]),
    ...config.testFiles.lanes.map((lane, i) => ({ key: `testFiles.lanes[${i}].dir`, value: lane.dir })),
  ].map((p) => {
    const at = join(config.root, p.value);
    return {
      ...p,
      exists: existsSync(at),
      kind: existsSync(at) ? (statSync(at).isDirectory() ? 'directory' : 'file') : null,
    };
  });

  const notes = [];
  if (config.testFiles.lanes.length === 0) {
    notes.push(
      'testFiles.lanes is empty: every test file is the plain `test` form, and nothing here can ' +
      'read CANNOT VERIFY. That is the adoptable default, and it is also why a spec-test lane has ' +
      'to be declared before red-check can tell a case file from a helper.',
    );
  }
  if (config.testFiles.impl.length === 0) {
    notes.push(
      'testFiles.impl is empty, so implementation is defined BY EXCLUSION — anything not guarded ' +
      'and not `neutral`. In a monorepo, name it: otherwise a test-phase commit that touches a ' +
      'lockfile reads as a mixed commit.',
    );
  }

  return {
    status: EXIT.OK,
    findings: [],
    configFile: config.configFile,
    root: config.root,
    gates,
    paths,
    notes,
    unusable: gates.filter((g) => !g.usable).length,
  };
}

export function render(result, { json = false } = {}) {
  if (json) return JSON.stringify({ ...result, version: VERSION }, null, 2);
  if (result.status === EXIT.CANNOT_RUN) {
    return withVersion([
      `[${NAME}] ✗ DR00  CANNOT RUN — ${result.findings[0].message}`,
      `[${NAME}]   looked for ${CONFIG_NAMES.join(', ')}`,
    ]);
  }
  const out = [`[${NAME}] ✓ config ${relative(result.root, result.configFile) || result.configFile} is valid`];
  for (const p of result.paths) {
    out.push(
      `[${NAME}] ${p.exists ? '✓' : '✗'} ${p.key.padEnd(24)} ${p.value}` +
      (p.exists ? ` (${p.kind})` : ' — does not exist'),
    );
  }
  const width = Math.max(...result.gates.map((g) => g.gate.length));
  for (const g of result.gates) {
    out.push(`[${NAME}] ${g.usable ? '✓' : '?'} ${g.gate.padEnd(width)}  ${g.usable ? 'usable' : 'cannot run here'}`);
    if (g.why) out.push(`[${NAME}]       ${g.why}`);
    if (g.note) out.push(`[${NAME}]       ${g.note}`);
    for (const e of g.extra) out.push(`[${NAME}]       partly: ${e}`);
  }
  for (const n of result.notes) out.push(`[${NAME}]   note: ${n}`);
  out.push(
    `[${NAME}] ${result.unusable === 0 ? '✓' : '?'} ${result.gates.length - result.unusable} of ` +
    `${result.gates.length} gate(s) can answer here` +
    (result.unusable > 0 ? `, ${result.unusable} cannot — each one says what is missing` : '') +
    '. This command runs no gate, so it cannot tell you one PASSES.',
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
    process.stderr.write(`[${NAME}] ✗ DR00  CANNOT RUN — ${err.message}\n`);
    process.exit(EXIT.CANNOT_RUN);
  }
  const result = await doctor(optionsFrom(argv));
  say(`${render(result, { json: argv.flags.json === true })}\n`, result.status);
}
