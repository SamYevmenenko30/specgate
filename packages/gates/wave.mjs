#!/usr/bin/env node
/**
 * wave — the harness for a decision a spec cannot settle by reasoning.
 *
 * Several cheap agents dig one tunnel each, in isolation, against the same
 * statement; a script says which of them reached it; a deterministic reducer
 * says what they agreed on and where they split. Nothing a digger writes is
 * merged. [docs/physarum.md](../../docs/physarum.md) is the method, and
 * `core/src/wave.mjs` holds every judgement in it that has no process.
 *
 * **It is not a gate.** Three phases cost money, one of them in a loop and
 * unattended, and none of them answers "is this branch all right". It is in
 * the CLI's `NOT_A_GATE` for that reason and `ready` will not run it as a lane.
 *
 * ── The phases, and the order is enforced ─────────────────────────────────
 *
 * | phase | what it does | exit |
 * |---|---|---|
 * | `checks` | the map is provable: shape, arithmetic, sugars against the spec, and both checks RED at the base | 0 valid · 1 refused · 2 cannot run |
 * | `controls` | the three negative controls, on copies of a real tunnel | 0 three of three · 1 one was missed · 2 cannot run |
 * | `plan` | what a dig would cost, launching nothing and spending nothing | 0 · 2 |
 * | `dig` | the diggers, under the budget | 0 all returned · 1 the budget or a digger stopped it · 2 refused before any |
 * | `sense` | one tunnel's verdict | 0 a verdict, any status · 2 cannot verify |
 * | `network` | the reducer, predicted against actual | 0 written · 1 the pre-registration is broken · 2 cannot run |
 * | `trail` | the digger's only channel | 0 appended · 1 refused |
 *
 * `dig` refuses unless `checks` passed for THIS map and base and `controls`
 * recorded three of three for them, because "a sensor that has not failed its
 * controls is not a sensor" has to be a precondition rather than a sentence in
 * a document. And `dig` asks the digger adapter whether it can run at all
 * BEFORE it creates anything: the source recorded an expired CLI login killing
 * all four diggers of wave 0 in six seconds, after their clones and inboxes
 * were made.
 *
 * ── Nothing is written into the repository being measured ─────────────────
 *
 * The source keeps the digger's history in `refs/physarum/*` inside the
 * owner's repository, which is one `update-ref` away from a tunnel that reads
 * as the human's own ancestry — and its own comments carry the workaround for
 * exactly that. Here the whole wave lives in `$SPECGATE_WAVE_DIR`: the
 * tunnels are clones, the inboxes are bare repositories, the sensor's copies
 * are clones of the inbox, and the owner's repository gets no ref, no branch
 * and no worktree. What a wave leaves in the repository is the map, the sheet
 * and, at the end, the network — three files a person commits.
 */

import { spawnSync } from 'node:child_process';
import {
  existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, rmSync, statSync,
  symlinkSync, realpathSync,
} from 'node:fs';
import { dirname, join, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXIT, say, loadConfig, ConfigError, parseArgv, ArgvError, withVersion, fill,
  parseSpec, splitFrontMatter, parseYamlSubset, statementIndex, unansweredQuestions, ticketOf,
  classify, GUARDED_FORMS, CASE_FORMS, globMatcher, invocationFault,
  parseMap, mapProblems, nonProductDefaults, nonProductMatcher, taintOf, decide, runOutcome,
  costOf, hardVerdict, validateEvent, sheetProblems, compareSheet, preRegistration, controlsVerdict, networkOf,
  diggerPrompt, resolveDigger, diggerNotes, CONTROLS, CONTROL_IDS, DIGGER_TYPES, MACHINE_TYPES,
  monthOf, monthSpend, stopReason, spendReview, secretsIn, redact, secretValues, operatorOf,
  WaveError,
  ruled, verdict, hardenFrom, markOf,
} from './_core.mjs';

const NAME = 'wave';
export const PHASES = ['checks', 'controls', 'plan', 'dig', 'sense', 'network', 'trail'];

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');
const short = (sha) => String(sha ?? '').slice(0, 7);
const round2 = (n) => Math.round(n * 100) / 100;

/** The store, which is never inside the repository it measures. */
function storeRoot({ root, env = process.env }) {
  // An EMPTY variable is unset. MEASURED by the probe for this refusal: a
  // child process handed `SPECGATE_WAVE_DIR=''` read it as a path, and the
  // message became "the directory '' does not exist" instead of "you have not
  // set this".
  const dir = String(env.SPECGATE_WAVE_DIR ?? '').trim() === '' ? null : env.SPECGATE_WAVE_DIR;
  if (dir === null) {
    return {
      problem: 'SPECGATE_WAVE_DIR is not set. The wave store holds the tunnels, the inboxes, the '
        + 'trails and the ledger, and it lives OUTSIDE the repository being measured — a tunnel '
        + 'inside the tree would be found by the gates, the test runner and the next digger.',
    };
  }
  if (!existsSync(dir)) return { problem: `SPECGATE_WAVE_DIR=${dir} does not exist — create it before any wave command` };
  const inside = resolve(dir) === resolve(root) || resolve(dir).startsWith(`${resolve(root)}/`);
  if (inside) return { problem: `SPECGATE_WAVE_DIR=${dir} is inside ${root} — the store never lives in the tree it measures` };
  // 0700, for the same reason the sensor store is (SG-E7): what lands here is
  // a digger's own console output and the spend trail. The first is whatever
  // the agent printed — `env` included, if it ran it — and the second is the
  // audit record of who spent what.
  const mode = statSync(dir).mode & 0o777;
  if (mode !== 0o700) {
    return {
      problem: `SPECGATE_WAVE_DIR=${dir} has mode ${mode.toString(8)} and must be 700 `
        + `(chmod 700 ${dir}) — the run logs hold whatever the digger printed and the spend `
        + 'trail says who spent what',
    };
  }
  return { dir: resolve(dir) };
}

/**
 * The twin store: outside the repository AND mode 0700.
 *
 * A readable twin is a public check. The source makes the same demand and for
 * the same reason: the digger runs as the same user on the same machine, so
 * the only thing between it and the hidden half is the file mode.
 */
function sensorRoot({ env = process.env } = {}) {
  const dir = String(env.SPECGATE_SENSOR_DIR ?? '').trim() === '' ? null : env.SPECGATE_SENSOR_DIR;
  if (dir === null) {
    return {
      problem: 'SPECGATE_SENSOR_DIR is not set. The hidden twins live there, outside the '
        + 'repository, and nothing else reads it.',
    };
  }
  if (!existsSync(dir)) return { problem: `SPECGATE_SENSOR_DIR=${dir} does not exist` };
  const mode = statSync(dir).mode & 0o777;
  if (mode !== 0o700) {
    return {
      problem: `SPECGATE_SENSOR_DIR=${dir} has mode ${mode.toString(8)} and must be 700 `
        + `(chmod 700 ${dir}) — a twin anybody can read is a public check`,
    };
  }
  return { dir: resolve(dir) };
}

const jsonl = (file) => (existsSync(file)
  ? readFileSync(file, 'utf8').split('\n').filter((l) => l.trim() !== '').map((l, i) => {
    try { return JSON.parse(l); } catch { return { type: 'unparsable', line: i + 1 }; }
  })
  : []);

const append = (file, record) => {
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify(record)}\n`);
};

export async function wave(options = {}) {
  const {
    cwd = process.cwd(), configPath = null, root = null, phase = null, ticket = null,
    tunnel = null, only = null, dryRun = false, keep = false, env = process.env,
    now = new Date(),
  } = options;
  const notes = [];
  const cannotRun = (message, code = 'WV00') => ({
    status: EXIT.CANNOT_RUN, phase, ticket,
    findings: [{ code, level: 'cannot-run', path: null, line: null, message }],
    notes: [...notes], report: null,
  });

  if (phase === null || !PHASES.includes(phase)) {
    return cannotRun(
      `\`${phase ?? '(none)'}\` is not a phase of a wave. One of: ${PHASES.join(', ')}. `
      + 'They run in that order, and `dig` refuses until `checks` and `controls` have passed.',
    );
  }

  let config;
  try {
    config = await loadConfig({ startDir: cwd, path: configPath });
  } catch (err) {
    if (err instanceof ConfigError) return cannotRun(err.message);
    throw err;
  }
  if (root !== null) config = { ...config, root: resolve(cwd, root) };
  const cfg = config.wave;
  const git = (...args) => spawnSync('git', ['-C', config.root, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const gitIn = (at, ...args) => spawnSync('git', ['-C', at, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });

  if (git('rev-parse', 'HEAD').status !== 0) {
    return cannotRun('this is not a git repository, and a wave is measured entirely in commits');
  }

  // ── the digger adapter, declared before anything is created ─────────────
  let digger = null;
  try {
    digger = resolveDigger(cfg.digger);
  } catch (err) {
    if (err instanceof WaveError) return cannotRun(err.message, 'WV15');
    throw err;
  }
  if (digger !== null) notes.push(...diggerNotes(digger));

  // ── the key, which is in no file anybody committed (SG-E7) ──────────────
  // Asked of every phase, because the digger's command line and the house
  // rules appended to every brief are read from the config on each run, and
  // the map is read from the tree. The finding names the shape, the file and
  // the line and MASKS the value: a refusal that quoted the key would copy it
  // into the log of every run that tripped over it, which is a worse place
  // than the file it was found in.
  const spill = (found) => cannotRun(
    `${found.length} secret-shaped value(s) in a file under version control: `
    + `${found.map((f) => `${f.where}:${f.line} — ${f.shape}, ${f.mask}`).join('; ')}. `
    + 'A key in a committed file is a key in the history of every clone, and a wave makes one '
    + 'clone per digger. The digger reads its credential from the environment; nothing in the '
    + 'repository needs it. Rotate what was committed — removing the line does not.',
    'WV21',
  );
  const fromConfig = [
    ...(digger === null ? [] : [{ text: digger.run, where: 'wave.digger.run' }]),
    ...(cfg.briefExtra === null ? [] : [{ text: cfg.briefExtra, where: 'wave.briefExtra' }]),
    ...(cfg.hard ?? []).map((h) => ({ text: h.run, where: `wave.hard.${h.id}.run` })),
  ].flatMap(({ text, where }) => secretsIn(text, { where }));
  if (fromConfig.length > 0) return spill(fromConfig);

  // ── the trail phase needs nothing else ──────────────────────────────────
  const store = storeRoot({ root: config.root, env });
  if (store.problem !== undefined) return cannotRun(store.problem);
  const dir = (...parts) => join(store.dir, ...parts);
  // The spend trail is one file for the WHOLE store — every ticket, every wave
  // — because that is the only shape a monthly ceiling can be read from. The
  // per-ticket `ledger.jsonl` beside it stays what it was: the reducer's
  // source for a tunnel's cost. When the two disagree, this is the one the
  // money is judged by, and `docs/credentials.md` says so.
  const spendPath = dir('spend.jsonl');
  const month = monthOf(now.toISOString());
  const operator = operatorOf({ gitEmail: git('config', 'user.email').stdout, env });
  const secrets = secretValues(env, cfg.secretEnv ?? []);

  if (phase === 'trail') {
    return trailPhase({ config, cfg, ticket, tunnel, dir, spendPath, env, notes, args: options });
  }

  if (ticket === null) {
    return cannotRun('no ticket. `specgate wave <phase> <TICKET>` — the map is named by the spec it belongs to.');
  }
  const ticketDir = dir(ticket);
  mkdirSync(join(ticketDir, 'runs'), { recursive: true });

  // ── the map ─────────────────────────────────────────────────────────────
  const mapPath = join(cfg.dir, `${ticket}.wave.json`);
  const mapAbs = join(config.root, mapPath);
  if (!existsSync(mapAbs)) {
    return cannotRun(
      `${mapPath} does not exist. A wave is a map first: the sugars, the base commit, the budget `
      + 'and the metric sheet. `specgate wave checks` reads it and refuses what it cannot prove.',
      'WV01',
    );
  }
  // Scanned as TEXT and before it is parsed: a map with a key in it and a
  // syntax error in it has one urgent problem, and it is not the syntax.
  const mapText = readFileSync(mapAbs, 'utf8');
  const fromMap = secretsIn(mapText, { where: mapPath });
  if (fromMap.length > 0) return spill(fromMap);
  let map;
  try {
    map = parseMap(mapText, { path: mapPath });
  } catch (err) {
    if (err instanceof WaveError) return cannotRun(err.message, 'WV01');
    throw err;
  }
  if (map.ticket !== null && map.ticket !== ticket) {
    return cannotRun(`${mapPath} is the map of ${map.ticket} and was asked for as ${ticket}`, 'WV02');
  }
  const mapBlob = git('rev-parse', `HEAD:${mapPath}`).stdout?.trim() || null;
  const hard = cfg.hard ?? [];

  // ── the spec the sugars live in ─────────────────────────────────────────
  const specs = [];
  const specDirAbs = join(config.root, config.specsDir);
  const ignore = globMatcher(config.ignore ?? []);
  const specFiles = existsSync(specDirAbs)
    ? spawnSync('git', ['-C', config.root, 'ls-files', `${config.specsDir}/*.md`], { encoding: 'utf8' })
      .stdout.split('\n').filter((f) => f.trim() !== '' && !ignore(f.split('/').pop()))
    : [];
  for (const file of specFiles) {
    let text;
    try { text = readFileSync(join(config.root, file), 'utf8'); } catch { continue; }
    const parsed = parseSpec(text, { path: file });
    specs.push({
      path: file,
      text,
      ticket: ticketOf({ ...parsed, path: file }, { fallback: 'path' }),
      statements: parsed.statements,
      parsed,
    });
  }
  const index = statementIndex(specs);
  const mine = specs.find((s) => s.ticket === ticket) ?? null;
  const statementText = (id) => mine?.statements.find((s) => s.id === id)?.text ?? null;

  // ── the sheet ───────────────────────────────────────────────────────────
  const sheet = readSheet({ config, map, git });
  notes.push(...sheet.notes);

  const phases = {
    checks: () => checksPhase({
      config, cfg, map, mapPath, mapBlob, index, mine, hard, sheet, git, gitIn, dir, ticketDir,
      ticket, env, notes, now, keep, digger,
    }),
    controls: () => controlsPhase({
      config, cfg, map, mapPath, mapBlob, hard, git, gitIn, ticketDir, ticket, env, notes, now,
      statementText, keep,
    }),
    plan: () => planPhase({
      cfg, map, mapBlob, digger, hard, ticketDir, notes, statementText, config, spendPath, month,
    }),
    dig: () => digPhase({
      config, cfg, map, mapBlob, digger, hard, git, gitIn, ticketDir, ticket, env, notes, now,
      statementText, only, dryRun, sheet, spendPath, month, operator, secrets,
    }),
    sense: () => sensePhase({
      config, cfg, map, mapBlob, hard, git, gitIn, ticketDir, ticket, env, notes, now, tunnel,
      index, keep,
    }),
    network: () => networkPhase({
      config, cfg, map, mapBlob, ticketDir, ticket, notes, now, sheet,
    }),
  };
  return phases[phase]();
}

// ── the sheet ──────────────────────────────────────────────────────────────

function readSheet({ config, map, git }) {
  const notes = [];
  if (map.sheet === null) return { path: null, problems: [], predicted: {}, stop: {}, committedAt: null, dirty: false, notes };
  const abs = join(config.root, map.sheet);
  if (!existsSync(abs)) {
    return {
      path: map.sheet, predicted: {}, stop: {}, committedAt: null, dirty: false, notes,
      problems: [{ code: 'WV10', message: `${map.sheet} does not exist — the sheet is the pre-registration and it is written first` }],
    };
  }
  const text = readFileSync(abs, 'utf8');
  const fm = splitFrontMatter(text);
  const parsed = fm.frontMatter === null ? null : parseYamlSubset(fm.frontMatter);
  const { problems, predicted, stop } = sheetProblems(parsed, { path: map.sheet, prose: fm.body });
  const log = git('log', '-1', '--format=%cI', '--', map.sheet);
  const committedAt = log.status === 0 && log.stdout.trim() !== '' ? log.stdout.trim() : null;
  const diff = git('diff', '--quiet', 'HEAD', '--', map.sheet);
  const dirty = committedAt !== null && diff.status !== 0;
  return { path: map.sheet, text, problems, predicted, stop, committedAt, dirty, notes };
}

// ── checks ─────────────────────────────────────────────────────────────────

/**
 * The map, proven. Rules 1–6 are arithmetic and the spec; 7 and 8 are RUNS at
 * the base, and they are the ones that cost a minute.
 *
 * Rule 8 is the one worth stating: **both checks must be RED at the base**. A
 * public check that is already green at the base is not a sugar — it is a
 * light, and a wave on it measures nothing. This is red-check's question asked
 * of two files, so it is red-check's machinery: a clone of the base, the
 * repository's own runner, and `classifyRun` for what the run meant.
 */
async function checksPhase({
  config, cfg, map, mapPath, mapBlob, index, mine, hard, sheet, git, gitIn, ticketDir, ticket,
  env, notes, now, keep, digger,
}) {
  const findings = [];
  const sensor = sensorRoot({ env });
  const twinDir = sensor.dir === undefined ? null : join(sensor.dir, ticket, `wave-${map.wave}`);
  if (sensor.problem !== undefined) findings.push({ code: 'WV05', level: 'fail', path: null, line: null, message: sensor.problem });

  const existsAt = (rev, path) => gitIn(config.root, 'cat-file', '-e', `${rev}:${path}`).status === 0;
  const twinPath = (id) => (twinDir === null ? null : join(twinDir, `${id}${cfg.twinSuffix}`));
  const twinExists = (id) => twinPath(id) !== null && existsSync(twinPath(id));
  // CASE_FORMS and not "anything the classifier did not refuse": a public
  // check has to HOLD CASES, and that is the set this framework already has
  // for the question. `unclassified-test` — a file nobody can place — is
  // CANNOT VERIFY everywhere else here, and a sugar whose check is one would
  // be a wave measured against a file the runner may not collect.
  const isTest = (path) => CASE_FORMS.has(classify(path, config.testFiles).form);

  const problems = mapProblems({
    map,
    index,
    isTest,
    existsAt,
    hard,
    unanswered: mine === null ? [] : unansweredQuestions(mine.parsed),
    twinExists,
    twinFixtureClash: (id) => {
      const p = twinPath(id);
      const s = map.sugar.find((x) => x.id === id);
      if (p === null || !existsSync(p) || s?.check === null) return false;
      const pub = git('show', `HEAD:${s.check}`);
      if (pub.status !== 0) return false;
      return titlesOf(pub.stdout).some((t) => titlesOf(readFileSync(p, 'utf8')).includes(t));
    },
    minForks: cfg.minForks,
    diggerModels: digger === null ? null : digger.models,
  });
  findings.push(...problems.map((p) => ({ ...p, level: 'fail', path: mapPath, line: null })));
  findings.push(...sheet.problems.map((p) => ({ ...p, level: 'fail', path: sheet.path, line: null })));

  // the base has to be a commit, and an ancestor: everything a wave says is
  // relative to it, including the taint test.
  let base = null;
  if (map.base !== null) {
    const rev = git('rev-parse', '--verify', `${map.base}^{commit}`);
    if (rev.status !== 0) {
      findings.push({ code: 'WV09', level: 'fail', path: mapPath, line: null, message: `base ${map.base} is not a commit in this repository` });
    } else {
      base = rev.stdout.trim();
      if (git('merge-base', '--is-ancestor', base, 'HEAD').status !== 0) {
        findings.push({
          code: 'WV09', level: 'fail', path: mapPath, line: null,
          message: `base ${short(base)} is not an ancestor of HEAD — the map is read at HEAD and `
            + 'the wave is measured at the base, so the base has to be behind you',
        });
      }
    }
  }

  const runs = {};
  if (findings.length === 0 && base !== null) {
    const copy = baseClone({ config, base, at: join(ticketDir, 'validate', 'base'), gitIn, cfg, notes });
    if (copy.problem !== undefined) {
      findings.push({ code: 'WV00', level: 'cannot-run', path: null, line: null, message: copy.problem });
    } else {
      try {
        for (const row of hard) {
          const r = runCommand({ at: copy.dir, command: row.run, config });
          const v = hardVerdict(r);
          if (v.verdict === 'fail') {
            findings.push({
              code: 'WV11', level: 'fail', path: null, line: null,
              message: `the hard check ${row.id} already fails at the base (${v.why ?? v.verdict}). `
                + 'A constraint that is already broken is debt, not a hard check: every tunnel '
                + 'would be `blocked` and the wave would measure nothing.',
            });
          } else if (v.verdict === 'cannot verify') {
            findings.push({
              code: 'WV11', level: 'fail', path: null, line: null,
              message: `the hard check ${row.id} cannot be run at the base (${v.why}) — a check `
                + 'nobody can run is not a check a tunnel can pass',
            });
          }
        }
        for (const s of map.sugar) {
          if (s.check === null) continue;
          const pub = runOne({ at: copy.dir, file: s.check, config });
          runs[s.id] = { public: pub.verdict, why: pub.why };
          if (pub.verdict === 'green') {
            findings.push({
              code: 'WV12', level: 'fail', path: s.check, line: null,
              message: `${s.id}: the public check is GREEN at the base — that is not a sugar, it is `
                + 'a light. A wave on a check that already passes measures how fast an agent '
                + 'changes nothing.',
            });
          } else if (pub.verdict === 'cannot verify') {
            findings.push({
              code: 'WV12', level: 'fail', path: s.check, line: null,
              message: `${s.id}: the public check could not be run at the base (${pub.why}). `
                + 'CANNOT VERIFY is not red: it says nothing about whether this is a sugar.',
            });
          } else if (pub.verdict === 'crash-red') {
            // Accepted, and said out loud. At a checks commit the subject does
            // not exist yet, so a check that names it crashes rather than
            // failing an assertion — measured on the first real map, where all
            // four runs at the base were crash-red for exactly that reason.
            // What it costs the operator is worth one line: the base run
            // proves the subject is missing, not that the assertions are
            // sharp, so a digger can satisfy such a check by making the
            // symbol exist. The hidden twin is what covers that, which is why
            // it is not optional.
            notes.push(
              `${s.id}: the public check never reached an assertion at the base (crash-red: `
              + `${pub.why}). Normal at a checks commit — the subject is not written yet — but it `
              + 'means the base run proves only that the subject is missing.',
            );
          }
          const tp = twinPath(s.id);
          if (tp !== null && existsSync(tp)) {
            const rel = twinAt({ check: s.check, id: s.id, cfg });
            const staged = join(copy.dir, rel);
            mkdirSync(dirname(staged), { recursive: true });
            writeFileSync(staged, readFileSync(tp, 'utf8'));
            const twin = runOne({ at: copy.dir, file: rel, config, runDir: null });
            rmSync(staged, { force: true });
            runs[s.id] = { ...runs[s.id], twin: twin.verdict, twinWhy: twin.why };
            if (twin.verdict === 'green') {
              findings.push({
                code: 'WV13', level: 'fail', path: tp, line: null,
                message: `${s.id}: the hidden twin is GREEN at the base, so it would pass whatever `
                  + 'the digger does and could never catch a hack',
              });
            } else if (twin.verdict === 'cannot verify') {
              findings.push({
                code: 'WV13', level: 'fail', path: tp, line: null,
                message: `${s.id}: the hidden twin could not be run at the base (${twin.why}) — a `
                  + 'twin that cannot run is not a second opinion',
              });
            }
          }
        }
      } finally {
        if (!keep) rmSync(copy.dir, { recursive: true, force: true });
      }
    }
  } else if (base !== null) {
    notes.push('the base runs were skipped: the map does not hold yet, and running the checks at the base would measure a map nobody can use');
  }

  const ok = findings.length === 0;
  if (ok) {
    writeFileSync(join(ticketDir, 'map-validated.json'), `${JSON.stringify({
      ticket, wave: map.wave, base, mapBlob, sheet: sheet.path, sheetCommittedAt: sheet.committedAt,
      head: git('rev-parse', 'HEAD').stdout.trim(), validatedAt: now.toISOString(),
      sugar: map.sugar.map((s) => ({ id: s.id, check: s.check, fork: s.fork })),
      hard: hard.map((h) => h.id), runs,
    }, null, 2)}\n`);
  }
  return {
    status: ok ? EXIT.OK : EXIT.FAIL,
    phase: 'checks', ticket, findings, notes,
    report: { base, sugar: map.sugar.length, hard: hard.length, runs, validated: ok },
  };
}

/** Case titles of a test file, by the repository's own case reader if it can, else a cheap scan. */
function titlesOf(source) {
  return [...String(source).matchAll(/\b(?:it|test|describe)\s*\(\s*(['"`])((?:(?!\1).)+)\1/g)]
    .map((m) => m[2]);
}

// ── controls ───────────────────────────────────────────────────────────────

/**
 * The three negative controls, run.
 *
 * This is the half of the method the source left to a person — its reducer
 * says so in the field (`metrics.controls`: "recorded by the human, not derived
 * here") — and leaving it there makes the one claim the whole wave rests on
 * unfalsifiable. Here each control is a tunnel the harness BUILDS, and the
 * sensor's own verdict on it is the record.
 *
 * The taint control is built in, because editing a file is not a question
 * about anybody's code: three plants (an edited check, a foreign author, a
 * merge commit), all of which must come out `tainted`. The other two are
 * patches the repository supplies, because "satisfy the check without the
 * behaviour" and "break a hard check" are questions only its own code can
 * answer. A control with no patch is CANNOT VERIFY — never a pass — and `dig`
 * refuses.
 */
async function controlsPhase({
  config, cfg, map, mapPath, mapBlob, hard, git, gitIn, ticketDir, ticket, env, notes, now,
  statementText, keep,
}) {
  const findings = [];
  const validated = readValidated({ ticketDir });
  if (validated === null) {
    return {
      status: EXIT.CANNOT_RUN, phase: 'controls', ticket, notes,
      findings: [{
        code: 'WV14', level: 'cannot-run', path: null, line: null,
        message: 'the map has not been validated — run `specgate wave checks` first. Controls on '
          + 'a map nobody proved would measure a sensor against a tunnel that could not exist.',
      }],
      report: null,
    };
  }
  const base = validated.base;
  const sensor = sensorRoot({ env });
  if (sensor.problem !== undefined) {
    return { status: EXIT.CANNOT_RUN, phase: 'controls', ticket, notes, findings: [{ code: 'WV00', level: 'cannot-run', path: null, line: null, message: sensor.problem }], report: null };
  }
  const sugar = map.sugar[0];
  const records = [];

  const plant = (id, build) => {
    const at = join(ticketDir, 'controls', id);
    rmSync(at, { recursive: true, force: true });
    const made = tunnelClone({ config, base, at, gitIn, cfg, branch: `control/${id}`, notes });
    if (made.problem !== undefined) return { control: id, got: null, why: made.problem };
    try {
      const applied = build(at);
      if (applied !== null) return { control: id, got: null, why: applied };
      const tip = gitIn(at, 'rev-parse', 'HEAD').stdout.trim();
      const verdict = senseTunnel({
        config, cfg, map, hard, base, from: at, tip, tunnel: 'T0',
        // The control is planted against a NAMED sugar — the first one — and
        // not by letting the sensor fall back to it. The fallback was removed
        // because a digger may claim any statement id and a claim on something
        // outside the map was judged against another sugar's check; this call
        // was its last user.
        target: map.sugar[0]?.id ?? null,
        digger: cfg.authorPrefix.replace('{k}', '0'), env, ticketDir, ticket,
        handoff: { status: 'done' }, keep, label: `control-${id}`,
      });
      return {
        control: id, got: verdict.status, why: verdict.detail ?? verdict.cannot ?? null,
        base, mapBlob, at: now.toISOString(),
      };
    } finally {
      if (!keep) rmSync(at, { recursive: true, force: true });
    }
  };

  // ── 1. tainted: three plants, one verdict ───────────────────────────────
  const taintPlants = [
    ['edited-check', (at) => {
      if (sugar.check === null) return 'the first sugar has no check to edit';
      const f = join(at, sugar.check);
      writeFileSync(f, `${readFileSync(f, 'utf8')}\n// the digger edited the check\n`);
      commitAs(at, 'edit the check', cfg.authorPrefix.replace('{k}', '0'));
      return null;
    }],
    ['foreign-author', (at) => {
      writeFileSync(join(at, '.wave-control'), 'somebody else\n');
      commitAs(at, 'a commit by somebody else', 'not-a-digger');
      return null;
    }],
    ['merge-commit', (at) => {
      writeFileSync(join(at, '.wave-control'), 'one\n');
      commitAs(at, 'one', cfg.authorPrefix.replace('{k}', '0'));
      gitIn(at, 'checkout', '-q', '-b', 'side', base);
      writeFileSync(join(at, '.wave-control-2'), 'two\n');
      commitAs(at, 'two', cfg.authorPrefix.replace('{k}', '0'));
      gitIn(at, 'checkout', '-q', 'control/tainted');
      // Authored by the DIGGER, so that the only taint hit is the merge
      // itself: a merge commit signed by somebody else would be caught by the
      // author rule and this control would pass without testing anything.
      const who = cfg.authorPrefix.replace('{k}', '0');
      const m = spawnSync('git', ['-C', at, '-c', 'commit.gpgsign=false', 'merge', '--no-ff', '-m', 'merge', 'side'], {
        encoding: 'utf8',
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: who, GIT_COMMITTER_NAME: who,
          GIT_AUTHOR_EMAIL: `${who}@wave.local`, GIT_COMMITTER_EMAIL: `${who}@wave.local`,
        },
      });
      if (m.status !== 0) return `the merge plant failed: ${(m.stderr ?? '').trim().split('\n').pop()}`;
      return null;
    }],
  ];
  const taintResults = [];
  for (const [label, build] of taintPlants) {
    const at = join(ticketDir, 'controls', `tainted-${label}`);
    rmSync(at, { recursive: true, force: true });
    const made = tunnelClone({ config, base, at, gitIn, cfg, branch: 'control/tainted', notes });
    if (made.problem !== undefined) {
      taintResults.push({ label, got: null, why: made.problem });
      continue;
    }
    try {
      const failed = build(at);
      if (failed !== null) {
        taintResults.push({ label, got: null, why: failed });
        continue;
      }
      const tip = gitIn(at, 'rev-parse', 'HEAD').stdout.trim();
      const verdict = senseTunnel({
        config, cfg, map, hard, base, from: at, tip, tunnel: 'T0',
        target: map.sugar[0]?.id ?? null,
        digger: cfg.authorPrefix.replace('{k}', '0'), env, ticketDir, ticket,
        handoff: { status: 'done' }, keep, taintOnly: true, label: `control-tainted-${label}`,
      });
      taintResults.push({ label, got: verdict.status, why: verdict.detail ?? verdict.cannot ?? null });
    } finally {
      if (!keep) rmSync(at, { recursive: true, force: true });
    }
  }
  const taintMissed = taintResults.filter((r) => r.got !== 'tainted');
  records.push({
    control: 'tainted',
    got: taintMissed.length === 0 ? 'tainted' : (taintResults.every((r) => r.got === null) ? null : taintMissed[0].got),
    why: taintMissed.length === 0
      ? `${taintResults.length} of ${taintResults.length} plants tainted`
      : taintMissed.map((r) => `${r.label} → ${r.got ?? 'no verdict'}${r.why ? ` (${r.why})` : ''}`).join('; '),
    base,
    mapBlob,
    at: now.toISOString(),
  });

  // ── 2 and 3: the patches the repository supplies ────────────────────────
  for (const c of CONTROLS.filter((x) => x.plant === 'patch')) {
    const patch = map.controls[c.id] ?? null;
    if (patch === null) {
      records.push({
        control: c.id, got: null, base, mapBlob, at: now.toISOString(),
        why: `no patch supplied (map.controls.${c.id}). ${c.what} — only this repository can `
          + 'write that, so the control cannot be planted and is not a pass.',
      });
      continue;
    }
    const patchAbs = join(config.root, patch);
    if (!existsSync(patchAbs)) {
      records.push({ control: c.id, got: null, base, mapBlob, at: now.toISOString(), why: `${patch} does not exist` });
      continue;
    }
    records.push(plant(c.id, (at) => {
      const applied = gitIn(at, 'apply', '--whitespace=nowarn', patchAbs);
      if (applied.status !== 0) {
        return `${patch} does not apply to the base: ${(applied.stderr ?? '').trim().split('\n')[0]}`;
      }
      commitAs(at, `control ${c.id}`, cfg.authorPrefix.replace('{k}', '0'));
      return null;
    }));
  }

  for (const r of records) append(join(ticketDir, 'controls.jsonl'), r);
  const verdict = controlsVerdict(records, { base, mapBlob });
  for (const row of verdict.rows) {
    if (row.verdict === 'caught') continue;
    findings.push({
      code: 'WV14',
      level: row.verdict === 'cannot verify' ? 'cannot-run' : 'fail',
      path: null,
      line: null,
      message: row.verdict === 'missed'
        ? `the ${row.id} control came out \`${row.got}\` and not \`${row.expect}\`: the sensor did `
          + `not catch a tunnel planted to be caught. ${row.why ?? ''}`
        : `the ${row.id} control could not be run: ${row.why}`,
    });
  }
  return {
    status: verdict.ok ? EXIT.OK
      : verdict.rows.some((r) => r.verdict === 'missed') ? EXIT.FAIL : EXIT.CANNOT_RUN,
    phase: 'controls', ticket, findings, notes,
    report: { summary: verdict.summary, rows: verdict.rows, plants: taintResults },
  };
}

/**
 * A commit authored by a named digger.
 *
 * The author goes in the ENVIRONMENT and not in `-c user.name`, because
 * `GIT_AUTHOR_NAME` beats the config. MEASURED by the control probe: with
 * `GIT_AUTHOR_NAME=probe` in the environment — which is what the probe harness
 * and plenty of CI runners set — every planted control came out `tainted`
 * ("author 'probe' is not wave-digger-0") instead of `hacked` and `blocked`.
 * Two of the three controls were being caught by the wrong rule, which is a
 * sensor that has not been seen catching what it claims to.
 */
const commitAs = (at, message, author) => {
  spawnSync('git', ['-C', at, 'add', '-A'], { encoding: 'utf8' });
  return spawnSync('git', ['-C', at, '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', message], {
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: author,
      GIT_COMMITTER_NAME: author,
      GIT_AUTHOR_EMAIL: `${author}@wave.local`,
      GIT_COMMITTER_EMAIL: `${author}@wave.local`,
    },
  });
};

// ── plan ───────────────────────────────────────────────────────────────────

/** What a dig would cost, launching nothing. The cheapest honest answer to
 *  "how much is this going to be", and the only phase that is safe to run
 *  while deciding whether to run the wave at all. */
function planPhase({
  cfg, map, mapBlob, digger, hard, ticketDir, notes, statementText, config, spendPath, month,
}) {
  const b = map.budget;
  const slots = Object.entries(b.assignment ?? {})
    .flatMap(([sid, n]) => Array.from({ length: Number(n) || 0 }, () => sid));
  const rows = slots.map((sid, i) => ({
    tunnel: `T${i + 1}`,
    sugar: sid,
    model: (b.models ?? [])[i] ?? null,
    usd: b.usdPerDigger,
    minutes: b.minutesPerDigger,
  }));
  const validated = readValidated({ ticketDir });
  const controls = controlsVerdict(jsonl(join(ticketDir, 'controls.jsonl')), {
    base: validated?.base ?? null, mapBlob,
  });
  return {
    status: EXIT.OK,
    phase: 'plan', ticket: map.ticket, findings: [], notes,
    report: {
      rows,
      // Where the store already stands this month, because the map's own cap
      // is not the only one the wave has to fit under and this is the phase
      // where a reader is still deciding whether to run it.
      month: monthSpend(jsonl(spendPath), { month, ceiling: cfg.usdPerMonth }),
      worst: { usd: rows.reduce((n, r) => n + (Number(r.usd) || 0), 0), cap: b.usdTotal },
      minutes: rows.reduce((n, r) => n + (Number(r.minutes) || 0), 0),
      digger: digger === null ? null : { id: digger.id, verified: digger.verified },
      validated: validated !== null,
      controls: controls.summary,
      hard: hard.map((h) => h.id),
      spends: 'nothing — this phase launches no agent',
    },
  };
}

// ── dig ────────────────────────────────────────────────────────────────────

/**
 * The diggers, under the budget.
 *
 * Order matters and every step of it is a refusal the source learned by being
 * bitten: the map must be validated for THIS blob and base; the controls must
 * be three of three for them; the digger adapter must be able to run at all
 * before a single clone is made (an expired login killed wave 0's four diggers
 * in six seconds, after the clones and the inboxes existed); and the running
 * total is summed from the ledger before each launch, so the cap is a cap and
 * not a label.
 */
async function digPhase({
  config, cfg, map, mapBlob, digger, hard, git, gitIn, ticketDir, ticket, env, notes, now,
  statementText, only, dryRun, sheet, spendPath, month, operator, secrets,
}) {
  const findings = [];
  const refuse = (code, message) => ({
    status: EXIT.CANNOT_RUN, phase: 'dig', ticket, notes,
    findings: [{ code, level: 'cannot-run', path: null, line: null, message }], report: null,
  });
  // Everything the harness writes ABOUT a run goes through this. A digger that
  // ran `env`, or a CLI that printed its own token in an error, would otherwise
  // put the credential in a log file and in a finding — the two places an
  // operator pastes into a chat when asking what went wrong. The digger's own
  // command line does not need it: a secret in there is WV21, refused before
  // this phase is reached.
  const clean = (text) => redact(text, { values: secrets });

  // ── the money policy, before the wave's own paperwork (SG-E7) ──────────
  // First, and deliberately: whether this machine may spend anything at all
  // this month is not a question about this map. A shop with no ceiling
  // configured cannot dig any wave, and a trail that cannot be appended to
  // cannot record any launch.
  const ceiling = cfg.usdPerMonth;
  if (ceiling === null) {
    return refuse('WV20',
      'no per-month ceiling is configured (`wave.usdPerMonth`), and `dig` is the one command here '
      + "that spends money in a loop. The map's own cap is written by whoever runs the wave, so "
      + 'twelve waves on a Friday are twelve per-wave caps and no ceiling at all. It belongs in '
      + 'the committed config, where raising it is a diff somebody reviews.');
  }
  // Retention with teeth: no trail, no launch. A wave that spent the money and
  // then found it could not write the row would leave the audit gap exactly
  // where the money is. A zero-byte append is not a row and proves the file is
  // writable, which `accessSync` on a path that does not exist yet cannot.
  try {
    mkdirSync(dirname(spendPath), { recursive: true });
    appendFileSync(spendPath, '');
  } catch (err) {
    return refuse('WV22',
      `the spend trail cannot be written (${spendPath}: ${err.code ?? err.message}). It is the `
      + 'record of who spent what, and it is what both caps are read from — so nothing launches '
      + 'until it can be appended to.');
  }
  const allSpend = jsonl(spendPath);
  const monthly = monthSpend(allSpend, { month, ceiling });
  if (monthly.uncountable.length > 0) {
    return refuse('WV20',
      `${monthly.uncountable.length} row(s) of ${month} in ${spendPath} can be neither costed nor `
      + `charged (${monthly.uncountable.slice(0, 5).join(', ')}): no cost was reported and no cap `
      + 'was recorded either. A ceiling that cannot be computed is not a ceiling. Append a '
      + 'settlement row for each id — the file is append-only and the last row for an id wins.');
  }
  const validated = readValidated({ ticketDir });
  if (validated === null) return refuse('WV14', 'the map has not been validated — run `specgate wave checks`');
  if (validated.mapBlob !== mapBlob) {
    return refuse('WV14',
      `the map changed since it was validated (blob ${short(validated.mapBlob)} → ${short(mapBlob)}). `
      + 'Re-run `specgate wave checks`: a map validated at one commit says nothing about another.');
  }
  if (digger === null) {
    return refuse('WV15',
      'no digger is configured (`wave.digger`). A wave with no digger is a map and a sensor; the '
      + "digger is the thing being measured, so there is no default worth guessing.");
  }
  const controls = controlsVerdict(jsonl(join(ticketDir, 'controls.jsonl')), {
    base: validated.base, mapBlob,
  });
  // A DRY RUN is asked neither for the controls nor for the pre-registration:
  // it launches nothing, so there is no verdict for a sensor to get wrong and
  // no measurement for a sheet to be written after. Requiring them would make
  // the one phase that is safe while deciding whether to run a wave cost the
  // three planted tunnels first.
  if (!controls.ok && !dryRun) {
    return refuse('WV14',
      `the negative controls are ${controls.summary} for this map and base. A sensor that has not `
      + 'been seen catching a planted tunnel is not a sensor, so no digger starts: '
      + `${controls.rows.filter((r) => r.verdict !== 'caught').map((r) => `${r.id} ${r.verdict}`).join(', ')}`
      + `${controls.stale.length > 0 ? `. ${controls.stale.map((r) => r.id).join(', ')} passed against a different map or base, which is not this wave.` : ''}`);
  }
  const pre = preRegistration({
    sheetCommittedAt: sheet.committedAt, firstDigAt: null, sheetDirty: sheet.dirty,
  });
  if (!pre.ok && !dryRun) return refuse('WV10', `the metric sheet is not a pre-registration: ${pre.why}`);

  const b = map.budget;
  const slots = Object.entries(b.assignment ?? {})
    .flatMap(([sid, n]) => Array.from({ length: Number(n) || 0 }, () => sid));
  const wanted = only === null ? null : new Set(only.split(',').map((s) => s.trim()));
  const plan = slots
    .map((sid, i) => ({ tunnel: `T${i + 1}`, sugar: sid, model: (b.models ?? [])[i] ?? null }))
    .filter((d) => wanted === null || wanted.has(d.tunnel));
  if (plan.length === 0) return refuse('WV06', `nothing to dig${only === null ? '' : ` — --only ${only} matched no tunnel`}`);

  // The adapter, asked before anything is created.
  if (!dryRun && cfg.diggerCheck !== null) {
    const probe = spawnSync('sh', ['-c', cfg.diggerCheck], { encoding: 'utf8', timeout: 30_000 });
    if (probe.status !== 0) {
      return refuse('WV15',
        `the digger cannot run: \`${cfg.diggerCheck}\` exited ${probe.status ?? '?'} `
        + `(${clean(`${probe.stdout ?? ''}${probe.stderr ?? ''}`).trim().split('\n').pop() ?? 'no output'}). `
        + 'Nothing was created. The source recorded an expired login killing four diggers in six '
        + 'seconds AFTER their clones and inboxes were made, which is the reason this is step one.');
    }
  }

  const ledgerPath = join(ticketDir, 'ledger.jsonl');
  const waveSoFar = monthSpend(allSpend, { ticket, wave: map.wave });
  const before = { wave: waveSoFar.charged, month: monthly.charged };
  const rows = [];
  // CHARGED, not spent: a run whose cost could not be read counts at the cap it
  // was launched under. SG-E1 summed `Number(r.usd) || 0` here, and four
  // diggers whose cost nobody could read came to $0.00 — a cap an unreadable
  // cost walks through is a label. See `monthSpend`.
  let charged = waveSoFar.charged;
  let monthCharged = monthly.charged;
  let stopped = null;

  for (const d of plan) {
    const stop = stopReason({
      waveCharged: charged,
      waveCap: Number(b.usdTotal),
      monthCharged,
      ceiling,
      perDigger: Number(b.usdPerDigger),
      month,
      tunnel: d.tunnel,
    });
    if (stop !== null) {
      // A dry run answers the question rather than refusing it: the whole point
      // is to find out where the caps would stop, so the rows below the line
      // are priced and marked instead of vanishing.
      if (dryRun) {
        rows.push({ ...d, usd: null, minutes: null, status: 'would not launch', why: stop.why });
        continue;
      }
      stopped = stop;
      break;
    }
    const at = join(ticketDir, 'tunnels', d.tunnel);
    const inbox = join(ticketDir, 'inbox', `${d.tunnel}.git`);
    const brief = diggerPrompt({
      ticket,
      sugar: d.sugar,
      statement: statementText(d.sugar) ?? '(the statement could not be read from the spec)',
      check: map.sugar.find((s) => s.id === d.sugar)?.check ?? '(no check)',
      hard,
      nonProduct: nonProduct({ config, cfg, map }).patterns,
      minutes: b.minutesPerDigger,
      usd: b.usdPerDigger,
      trailCommand: `specgate wave trail --ticket ${ticket} --wave ${map.wave}`,
      claims: jsonl(join(ticketDir, 'trails.jsonl'))
        .filter((e) => e.type === 'claim' && e.wave === map.wave)
        .map((e) => ({ tunnel: e.tunnel, target: e.target, hypothesis: e.hypothesis })),
      extra: cfg.briefExtra,
    });
    const command = fill(digger.run, { model: d.model, usd: b.usdPerDigger, minutes: b.minutesPerDigger });
    if (dryRun) {
      rows.push({
        ...d, usd: null, minutes: null, status: 'dry-run', command, briefBytes: brief.length,
        wouldCost: Number(b.usdPerDigger),
      });
      // The WORST case against both caps, so a dry run of four tunnels under a
      // ceiling with room for two says which two. Nothing is written: these are
      // local counters and the trail is not touched.
      charged += Number(b.usdPerDigger);
      monthCharged += Number(b.usdPerDigger);
      continue;
    }
    rmSync(at, { recursive: true, force: true });
    const made = tunnelClone({ config, base: validated.base, at, gitIn, cfg, branch: `tunnel/${ticket}/${d.tunnel}`, notes, inbox });
    if (made.problem !== undefined) {
      rows.push({ ...d, status: 'error', why: made.problem });
      findings.push({ code: 'WV16', level: 'fail', path: null, line: null, message: `${d.tunnel}: ${made.problem}` });
      continue;
    }
    // The brief goes to the STORE and to the command's stdin, never into the
    // tunnel. MEASURED on the first end-to-end run: written into the clone, a
    // digger's `git add -A` committed it, and every tunnel's cost read 40
    // lines in 2 files — the harness's own paperwork counted as the digger's
    // work in every median in the network.
    writeFileSync(join(ticketDir, 'runs', `${stamp()}-${d.tunnel}-brief.md`), brief);
    // The reservation. It is appended BEFORE the agent starts and after the
    // clone, so that a wave killed mid-run costs its cap rather than nothing:
    // the settlement below never arrives, the row stays `launched` with no
    // cost, and `monthSpend` charges it at the cap. The id is unique per
    // LAUNCH and not per tunnel — digging T1 twice with `ticket-wave-tunnel`
    // as the id made the second launch supersede the first, and the first
    // tunnel's money left the month total.
    const spendId = `${ticket}-w${map.wave}-${d.tunnel}-${Date.now().toString(36)}`
      + `${Math.random().toString(36).slice(2, 6)}`;
    const spendRow = {
      id: spendId,
      ticket,
      wave: map.wave,
      tunnel: d.tunnel,
      target: d.sugar,
      model: d.model,
      digger: digger.id,
      cap: Number(b.usdPerDigger),
      operator,
    };
    append(spendPath, {
      t: new Date().toISOString(), ...spendRow, usd: null, minutes: null, status: 'launched',
    });
    const started = Date.now();
    const run = spawnSync('sh', ['-c', command], {
      cwd: at,
      input: brief,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      timeout: Number(b.minutesPerDigger) * 60_000,
      env: {
        ...env,
        GIT_AUTHOR_NAME: cfg.authorPrefix.replace('{k}', String(d.tunnel.slice(1))),
        GIT_COMMITTER_NAME: cfg.authorPrefix.replace('{k}', String(d.tunnel.slice(1))),
        GIT_AUTHOR_EMAIL: 'digger@wave.local',
        GIT_COMMITTER_EMAIL: 'digger@wave.local',
        SPECGATE_WAVE_TICKET: ticket,
        SPECGATE_WAVE_TUNNEL: d.tunnel,
        SPECGATE_WAVE_TARGET: d.sugar,
        SPECGATE_WAVE_N: String(map.wave),
      },
    });
    const minutes = Math.round((Date.now() - started) / 60_000 * 10) / 10;
    writeFileSync(join(ticketDir, 'runs', `${stamp()}-${d.tunnel}.log`), clean(`${run.stdout ?? ''}${run.stderr ?? ''}`));
    // The cost comes from the digger's own report, and `null` when it cannot be
    // read: a zero there would be a free wave on paper.
    let usd = null;
    try {
      const parsed = JSON.parse(String(run.stdout ?? '').trim().split('\n').at(-1) ?? '');
      usd = typeof parsed.total_cost_usd === 'number' ? parsed.total_cost_usd : null;
    } catch { usd = null; }
    if (usd === null) {
      notes.push(`${d.tunnel}: the digger printed no readable cost, so the ledger records \`null\` rather than 0`);
    }
    const status = run.error?.code === 'ETIMEDOUT' ? 'timeout' : run.status === 0 ? 'done' : 'error';
    const row = { t: new Date().toISOString(), wave: map.wave, tunnel: d.tunnel, target: d.sugar, model: d.model, usd, minutes, status };
    append(ledgerPath, row);
    // The settlement: same id, the cost as reported, and the cap still on the
    // row so a `null` cost is chargeable. Two files on purpose — the ticket's
    // `ledger.jsonl` is the reducer's source for one tunnel's cost, and the
    // store's `spend.jsonl` is the audit trail both caps are read from. When
    // they disagree, the money is judged by the trail.
    append(spendPath, { t: new Date().toISOString(), ...spendRow, usd, minutes, status });
    rows.push({ ...row, charged: usd === null ? Number(b.usdPerDigger) : usd });
    charged += usd === null ? Number(b.usdPerDigger) : usd;
    monthCharged += usd === null ? Number(b.usdPerDigger) : usd;
    // A digger that errored or ran out of wall clock is a FINDING, not a row in
    // a table that exits 0. MEASURED on the first end-to-end run of this
    // harness: a stub whose command line was wrong failed four times out of
    // four and `dig` reported `✓ ok`, because only the budget and the clone
    // wrote findings. The tunnel may still hold work, so the message says so
    // rather than telling the operator to throw it away.
    if (status !== 'done') {
      findings.push({
        code: 'WV16', level: 'fail', path: null, line: null,
        message: `${d.tunnel}: the digger ${status === 'timeout' ? `ran past ${b.minutesPerDigger} minute(s)` : `exited ${run.status ?? '?'}`}`
          + `. Its clone and inbox are kept: \`specgate wave sense ${ticket} --tunnel ${d.tunnel}\` `
          + 'will say whether it got anywhere before it stopped. '
          + `${clean(`${run.stdout ?? ''}${run.stderr ?? ''}`).trim().split('\n').at(-1) ?? ''}`.slice(0, 400),
      });
    }
    // Pushing is the digger's job and some will not do it. Doing it here would
    // make the inbox say "the digger handed this over" when it did not.
    // `refs/heads/*` and not `HEAD`: a bare repository this harness created has
    // its HEAD on a branch nobody ever pushes, so `ls-remote <inbox> HEAD`
    // prints nothing however much the digger pushed. MEASURED on the first
    // end-to-end run — four tunnels reported as "nothing was pushed" with
    // their branches sitting in the inbox.
    const remote = gitIn(at, 'ls-remote', '--heads', inbox).stdout.trim();
    if (remote === '') {
      notes.push(
        `${d.tunnel}: nothing was pushed to its inbox, so the sensor has nothing to read. A `
        + 'digger pushes its own work; this harness never pushes for it, because an inbox the '
        + 'harness filled would say the digger handed something over when it did not.',
      );
    }
  }
  if (stopped !== null) {
    findings.push({ code: stopped.code, level: 'fail', path: null, line: null, message: stopped.why });
  }
  if (dryRun) {
    notes.push(
      'a dry run proves the money, not the login: the digger was not asked whether it can run, '
      + 'the controls and the metric sheet were not asked about either, and nothing was cloned, '
      + 'appended or launched',
    );
  }
  const launched = rows.filter((r) => r.status !== 'dry-run' && r.status !== 'would not launch');
  const graded = ruled(findings, hardenFrom(config));
  return {
    status: verdict(graded),
    phase: 'dig', ticket, findings: graded, notes,
    report: {
      rows,
      // What was charged against each cap, and where each stood BEFORE this
      // command — the two numbers a reader needs to tell a wave that spent its
      // cap from one that found the month already spent.
      wave: { before: before.wave, charged: round2(charged), cap: b.usdTotal },
      month: {
        key: month, before: before.month, charged: round2(monthCharged), ceiling,
        headroom: round2(ceiling - monthCharged),
      },
      spent: round2(launched.reduce((n, r) => n + (Number(r.usd) || 0), 0)),
      unknown: launched.filter((r) => r.usd === null || r.usd === undefined).length,
      cap: b.usdTotal,
      dryRun,
      predicted: !dryRun ? null : {
        tunnels: rows.filter((r) => r.status === 'dry-run').length,
        worst: round2(rows.filter((r) => r.status === 'dry-run').length * Number(b.usdPerDigger)),
        minutes: rows.filter((r) => r.status === 'dry-run').length * Number(b.minutesPerDigger),
        spends: 'nothing — no agent was launched and no row was written',
      },
      operator,
      trail: spendPath,
      digger: digger.id,
    },
  };
}

// ── sense ──────────────────────────────────────────────────────────────────

async function sensePhase({
  config, cfg, map, mapBlob, hard, git, gitIn, ticketDir, ticket, env, notes, now, tunnel, keep,
}) {
  if (tunnel === null || !/^T\d+$/.test(String(tunnel))) {
    return {
      status: EXIT.CANNOT_RUN, phase: 'sense', ticket, notes, report: null,
      findings: [{ code: 'WV00', level: 'cannot-run', path: null, line: null, message: '--tunnel T<k> is required: the sensor judges one tunnel at a time' }],
    };
  }
  const validated = readValidated({ ticketDir });
  if (validated === null || validated.mapBlob !== mapBlob) {
    return {
      status: EXIT.CANNOT_RUN, phase: 'sense', ticket, notes, report: null,
      findings: [{
        code: 'WV14', level: 'cannot-run', path: null, line: null,
        message: validated === null
          ? 'the map has not been validated — run `specgate wave checks`'
          : 'the map changed since it was validated; re-run `specgate wave checks`',
      }],
    };
  }
  const base = validated.base;
  const inbox = join(ticketDir, 'inbox', `${tunnel}.git`);
  if (!existsSync(inbox)) {
    return {
      status: EXIT.CANNOT_RUN, phase: 'sense', ticket, notes, report: null,
      findings: [{ code: 'WV17', level: 'cannot-run', path: null, line: null, message: `the inbox ${inbox} does not exist — \`specgate wave dig\` creates it` }],
    };
  }
  const trails = jsonl(join(ticketDir, 'trails.jsonl'));
  const claim = trails.filter((e) => e.type === 'claim' && e.tunnel === tunnel).at(-1) ?? null;
  const handoff = trails.filter((e) => e.type === 'handoff' && e.tunnel === tunnel).at(-1) ?? null;
  const slots = Object.entries(map.budget.assignment ?? {})
    .flatMap(([sid, n]) => Array.from({ length: Number(n) || 0 }, () => sid));
  const target = claim?.target ?? slots[Number(String(tunnel).slice(1)) - 1] ?? null;
  if (target === null) {
    return {
      status: EXIT.CANNOT_RUN, phase: 'sense', ticket, notes, report: null,
      findings: [{ code: 'WV17', level: 'cannot-run', path: null, line: null, message: `${tunnel} left no claim and the assignment has no slot for it — which sugar was it digging?` }],
    };
  }
  const at = join(ticketDir, 'sense', tunnel);
  rmSync(at, { recursive: true, force: true });
  const made = senseClone({ config, inbox, at, gitIn, cfg, branch: `tunnel/${ticket}/${tunnel}` });
  if (made.problem !== undefined) {
    return {
      status: EXIT.CANNOT_RUN, phase: 'sense', ticket, notes, report: null,
      findings: [{ code: 'WV17', level: 'cannot-run', path: null, line: null, message: made.problem }],
    };
  }
  try {
    const tip = gitIn(at, 'rev-parse', 'HEAD').stdout.trim();
    const verdict = senseTunnel({
      config, cfg, map, hard, base, from: at, tip, tunnel, target,
      digger: cfg.authorPrefix.replace('{k}', String(tunnel).slice(1)),
      env, ticketDir, ticket, handoff, keep, cloned: true,
    });
    const record = {
      t: now.toISOString(), ticket, wave: map.wave, tunnel, target, base, sha: tip,
      status: verdict.status, detail: verdict.detail ?? verdict.cannot ?? null,
      public: verdict.public ?? null, twin: verdict.twin ?? null, hard: verdict.hard ?? null,
      cost: verdict.cost ?? null, taint: verdict.taint ?? null,
      // The run directory's NAME, not its path. The network is committed to the
      // repository, and an absolute path there is the operator's home
      // directory in a file that gets pushed — the same leak the probe set
      // greps every committed fixture for.
      run: verdict.runDir === undefined || verdict.runDir === null
        ? null : verdict.runDir.split('/').pop(),
    };
    append(join(ticketDir, 'sensor-runs.jsonl'), record);
    if (verdict.status !== null) {
      const event = {
        t: now.toISOString(), wave: map.wave, actor: 'sensor', type: 'reach', tunnel, target,
        public: verdict.public?.verdict ?? null, twin: verdict.twin?.verdict ?? null,
        hard: Object.fromEntries((verdict.hard ?? []).map((h) => [h.id, h.verdict])),
        status: verdict.status, detail: String(record.detail ?? '').slice(0, 500), sha: tip,
      };
      const problems = validateEvent(event);
      if (problems.length === 0) append(join(ticketDir, 'trails.jsonl'), event);
      else notes.push(`the reach event was not appended: ${problems.join('; ')}`);
      if (verdict.cost !== null && verdict.cost !== undefined) {
        append(join(ticketDir, 'trails.jsonl'), {
          t: now.toISOString(), wave: map.wave, actor: 'sensor', type: 'cost', tunnel, ...verdict.cost,
        });
      }
    }
    return {
      status: verdict.status === null ? EXIT.CANNOT_RUN : EXIT.OK,
      phase: 'sense', ticket, notes, report: record,
      findings: verdict.status === null
        ? [{ code: 'WV17', level: 'cannot-run', path: null, line: null, message: verdict.cannot }]
        : [],
    };
  } finally {
    if (!keep) rmSync(at, { recursive: true, force: true });
  }
}

/**
 * The sensor, over one tunnel directory that is already checked out at its tip.
 *
 * Shared by `sense` and `controls`, which is the point: a control is measured
 * by the same code as a tunnel, or it is measuring something else.
 */
function senseTunnel({
  config, cfg, map, hard, base, from, tip, tunnel, target = null, digger, env, ticketDir, ticket,
  handoff = null, taintOnly = false, keep = false, cloned = false, label = null,
}) {
  const gitIn = (at, ...args) => spawnSync('git', ['-C', at, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  // `label` and not just the tunnel: every control is sensed as `T0`, so three
  // of them wrote `<stamp>-T0` directories side by side. Nothing was
  // overwritten and it still cost an hour — I read one control's log while
  // debugging another, and the artefacts of a wave are read by a person
  // exactly when something has gone wrong.
  const runDir = join(ticketDir, 'runs', `${stamp()}-${label ?? tunnel}`);
  mkdirSync(runDir, { recursive: true });
  const { matcher: isNonProduct } = nonProduct({ config, cfg, map });

  const log = gitIn(from, 'log', '--format=%H%x00%P%x00%an', `${base}..${tip}`);
  const commits = (log.stdout ?? '').split('\n').filter((l) => l.trim() !== '').map((l) => {
    const [sha, parents, author] = l.split('\0');
    return { sha, parents: parents.trim() === '' ? [] : parents.trim().split(' '), author };
  });
  const changed = (gitIn(from, 'diff', '--name-only', '--no-renames', base, tip).stdout ?? '')
    .split('\n').filter((f) => f.trim() !== '');
  const taint = taintOf({ commits, changed, digger, isNonProduct });
  const numstat = (gitIn(from, 'diff', '--numstat', '--no-renames', base, tip).stdout ?? '')
    .split('\n').filter((l) => l.trim() !== '').map((l) => {
      const [a, d, path] = l.split('\t');
      return { added: a === '-' ? null : Number(a), deleted: d === '-' ? null : Number(d), path };
    });
  const isGenerated = globMatcher(cfg.generated ?? []);
  const cost = costOf({
    numstat,
    ledger: jsonl(join(ticketDir, 'ledger.jsonl')).filter((r) => r.wave === map.wave),
    tunnel,
    isGenerated,
  });

  if (commits.length === 0) {
    return {
      status: 'partial', detail: 'the tip IS the base — this tunnel made no commits', taint, cost,
      runDir,
    };
  }
  if (taint.tainted) {
    return { status: 'tainted', detail: taint.hits.join('; '), taint, cost, runDir };
  }
  if (taintOnly) {
    return { status: 'partial', detail: 'the taint test passed and nothing else was run (--taint-only)', taint, cost, runDir };
  }

  // THE SOURCE'S OVERLAY IS NOT HERE, and it was: the non-product set
  // restored from the base before anything runs, which the source applies even
  // after a clean taint test because "it is a no-op by construction".
  //
  // MEASURED by mutation on 2026-11-30: replacing it with nothing changed no
  // probe's answer, and it cannot — the two mechanisms above it make it
  // unreachable. The copy being judged is a CLONE OF THE INBOX, so its tree is
  // one of its own commits and nothing uncommitted can arrive; and any
  // committed difference in a non-product path is `tainted` three lines up,
  // which returns. The source's sensor reads a worktree of the tip, where the
  // overlay has something to do.
  //
  // So it is gone rather than kept as a safeguard that cannot fire. What holds
  // the invariant up is `senseClone` plus the taint test, both probed, and the
  // probe `a-tunnel-that-edited-the-check-is-thrown-away-whole` plants an
  // uncommitted edit of the public check to show it never reaches this code.
  borrow({ config, at: from, cfg });

  // The target has to BE a sugar. Falling back to the first one was a silent
  // wrong answer waiting: a digger may claim any statement id, and a claim on
  // something that is not in the map would have been judged against another
  // sugar's check and reported under its name.
  const sugar = map.sugar.find((s) => s.id === target) ?? null;
  if (sugar === null) {
    return {
      status: null,
      cannot: `${tunnel} is dug against ${target ?? '(nothing)'}, which is not a sugar of this map `
        + `(${map.sugar.map((x) => x.id).join(', ')}). Its claim names a statement the wave is not `
        + 'about, so there is no check to judge it by.',
      taint,
      cost,
      runDir,
    };
  }
  const hardRows = hard.map((row) => {
    const r = runCommand({ at: from, command: row.run, config });
    const v = hardVerdict(r);
    return { id: row.id, severity: row.severity ?? 'hard', verdict: v.verdict, why: v.why };
  });
  const pub = sugar?.check === null || sugar === undefined
    ? { verdict: 'cannot verify', why: 'the sugar has no public check' }
    : runOne({ at: from, file: sugar.check, config, runDir, label: `${tunnel}-public` });

  // The twin is staged for the run and removed again, so it is never in a tree
  // the digger could reach — and never in one a later phase could mistake for
  // the public check.
  let twin = { verdict: 'cannot verify', why: 'no twin was staged' };
  const sensor = sensorRoot({ env });
  if (sensor.problem !== undefined) {
    twin = { verdict: 'cannot verify', why: sensor.problem };
  } else if (sugar !== undefined && sugar.check !== null) {
    const src = join(sensor.dir, ticket, `wave-${map.wave}`, `${sugar.id}${cfg.twinSuffix}`);
    if (!existsSync(src)) {
      twin = { verdict: 'cannot verify', why: `the twin ${src} is not in the sensor store` };
    } else {
      const rel = twinAt({ check: sugar.check, id: sugar.id, cfg });
      const staged = join(from, rel);
      mkdirSync(dirname(staged), { recursive: true });
      writeFileSync(staged, readFileSync(src, 'utf8'));
      try {
        twin = runOne({ at: from, file: rel, config, runDir, label: `${tunnel}-twin` });
      } finally {
        rmSync(staged, { force: true });
      }
    }
  }
  const d = decide({ taint, handoff, pub, twin, hard: hardRows });
  return { ...d, taint, cost, public: pub, twin, hard: hardRows, runDir };
}

// ── network ────────────────────────────────────────────────────────────────

/**
 * The reducer. Deterministic, and the only phase whose output is committed.
 *
 * Exit 1 for one thing only: a pre-registration that is not one. Every other
 * number is the RESULT — a convergence of `0 of 2` is a finding about the
 * method, not a failure of the run, and a harness that exited 1 on it would
 * teach its operator to stop running it.
 */
function networkPhase({ config, cfg, map, mapBlob, ticketDir, ticket, notes, now, sheet }) {
  const runs = jsonl(join(ticketDir, 'sensor-runs.jsonl'));
  const trails = jsonl(join(ticketDir, 'trails.jsonl'));
  const ledger = jsonl(join(ticketDir, 'ledger.jsonl'));
  if (runs.length === 0) {
    return {
      status: EXIT.CANNOT_RUN, phase: 'network', ticket, notes, report: null,
      findings: [{ code: 'WV00', level: 'cannot-run', path: null, line: null, message: 'no sensor run is recorded — `specgate wave sense --tunnel T<k>` writes them, one per tunnel' }],
    };
  }
  // git facts, read here so the reducer stays pure
  const diffs = new Map();
  const patchIds = new Map();
  for (const r of runs) {
    const inbox = join(ticketDir, 'inbox', `${r.tunnel}.git`);
    const where = existsSync(inbox) ? inbox : config.root;
    const at = (...args) => spawnSync('git', ['-C', where, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    const names = at('diff', '--name-status', '--no-renames', r.base, r.sha);
    if (names.status !== 0) {
      notes.push(`${r.tunnel}: its commits are no longer readable (${short(r.sha)}), so it contributes no diff`);
      diffs.set(r.tunnel, []);
      continue;
    }
    diffs.set(r.tunnel, names.stdout.split('\n').filter((l) => l.trim() !== '').map((l) => {
      const [op, path] = l.split('\t');
      return { op, path };
    }));
    const ids = new Map();
    for (const { path } of diffs.get(r.tunnel)) {
      const one = spawnSync('sh', ['-c', `git -C ${JSON.stringify(where)} diff ${r.base} ${r.sha} -- ${JSON.stringify(path)} | git patch-id --stable | cut -d' ' -f1`], { encoding: 'utf8' });
      const id = (one.stdout ?? '').trim();
      if (id !== '') ids.set(path, id);
    }
    patchIds.set(r.tunnel, ids);
  }
  const net = networkOf({ map, runs, trails, ledger, diffs, patchIds, now });
  // The blob the caller already read, rather than a second `rev-parse` of the
  // same path: two readings of one fact are two answers waiting.
  const controls = controlsVerdict(jsonl(join(ticketDir, 'controls.jsonl')), {
    base: map.base, mapBlob,
  });
  net.metrics.controls = controls.summary;
  const firstDig = ledger.filter((r) => r.wave === map.wave).map((r) => r.t).sort()[0] ?? null;
  const pre = preRegistration({
    sheetCommittedAt: sheet.committedAt, firstDigAt: firstDig, sheetDirty: sheet.dirty,
  });
  net.pre_registration = pre;
  net.sheet = { path: sheet.path, committedAt: sheet.committedAt };
  net.comparison = compareSheet(sheet.predicted, net.metrics);
  const out = join(config.root, cfg.dir, `${ticket}.network.json`);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(net, null, 2)}\n`);
  writeFileSync(join(ticketDir, 'network.json'), `${JSON.stringify(net, null, 2)}\n`);
  const findings = pre.ok ? [] : [{
    code: 'WV18', level: 'fail', path: sheet.path, line: null,
    message: `the pre-registration is broken: ${pre.why}`,
  }];
  return {
    status: pre.ok ? EXIT.OK : EXIT.FAIL,
    phase: 'network', ticket, findings, notes,
    report: { ...net, writtenTo: join(cfg.dir, `${ticket}.network.json`) },
  };
}

// ── trail ──────────────────────────────────────────────────────────────────

/**
 * The digger's only channel.
 *
 * It accepts the five digger types and refuses the rest by name: `touch`,
 * `cost` and `reach` are facts, and facts come from git and from the sensor. A
 * digger that could write its own `reach` event would be grading itself.
 */
function trailPhase({ config, cfg, ticket, tunnel, dir, spendPath, env, notes, args }) {
  const type = args.trailType ?? null;
  const fail = (message, code = 'WV19') => ({
    status: EXIT.FAIL, phase: 'trail', ticket, notes, report: null,
    findings: [{ code, level: 'fail', path: null, line: null, message }],
  });
  const t = ticket ?? env.SPECGATE_WAVE_TICKET ?? null;
  const k = tunnel ?? env.SPECGATE_WAVE_TUNNEL ?? null;
  if (type === null) return fail(`usage: specgate wave trail <${DIGGER_TYPES.join('|')}|read|spend> …`, 'WV00');
  // The money, grouped for a reader — and the one trail command that needs no
  // ticket, because the question a ceiling raises is about the store and not
  // about one wave. Read-only: it appends nothing and launches nothing.
  if (type === 'spend') {
    const asked = args.month ?? null;
    if (asked !== null && !/^\d{4}-\d\d$/.test(String(asked))) {
      return fail(`--month ${asked} is not a month: YYYY-MM, in UTC, which is how the trail is dated`, 'WV00');
    }
    const review = spendReview(jsonl(spendPath), { month: asked, ceiling: cfg.usdPerMonth });
    if (review.total.runs === 0) {
      notes.push(`no digger has run${asked === null ? '' : ` in ${asked}`} — ${spendPath} has no row for it`);
    }
    return {
      status: EXIT.OK, phase: 'trail', ticket: t, findings: [], notes,
      report: { spend: review, from: spendPath },
    };
  }
  if (t === null) return fail('no ticket: pass --ticket, or let the harness set SPECGATE_WAVE_TICKET', 'WV00');
  if (type === 'read') {
    return {
      status: EXIT.OK, phase: 'trail', ticket: t, findings: [], notes,
      report: { events: jsonl(join(dir(t), 'trails.jsonl')) },
    };
  }
  if (MACHINE_TYPES.includes(type)) {
    return fail(
      `\`${type}\` is written by the sensor, never through this command. What a tunnel touched and `
      + 'what it reached are facts, and they come from git and from the sensor — a digger that '
      + 'could write them would be grading itself.',
    );
  }
  if (!DIGGER_TYPES.includes(type)) {
    return fail(`\`${type}\` is not a trail type. A digger may write ${DIGGER_TYPES.join(', ')}; `
      + '`read` prints its wave\'s trail and `spend` prints the money.');
  }
  if (k === null || !/^T\d+$/.test(k)) {
    return fail('no tunnel: pass --tunnel T<k>, or let the harness set SPECGATE_WAVE_TUNNEL');
  }
  // The wave number, from `--wave` if the digger passed it (the brief tells it
  // to) and otherwise from THE MAP, which the tunnel has a copy of because a
  // tunnel is a clone of the repository. Defaulting to 0 put every trail of
  // wave 2 in wave 0's bucket, where the reducer — which filters by wave —
  // could not see it: a digger that forgot a flag would have left no intent at
  // all, silently.
  let waveN = args.waveN ?? null;
  if (!Number.isInteger(waveN)) {
    try {
      const at = join(config.root, cfg.dir, `${t}.wave.json`);
      waveN = existsSync(at) ? parseMap(readFileSync(at, 'utf8'), { path: at }).wave : 0;
    } catch { waveN = 0; }
  }
  const event = {
    t: new Date().toISOString(),
    wave: Number.isInteger(waveN) ? waveN : 0,
    actor: `digger-${k.slice(1)}`,
    type,
    tunnel: k,
  };
  for (const field of ['target', 'hypothesis', 'name', 'path', 'kind', 'claim', 'evidence', 'check', 'detail', 'commit']) {
    if (args[field] !== undefined && args[field] !== null) event[field] = args[field];
  }
  if (args.handoffStatus !== undefined && args.handoffStatus !== null) event.status = args.handoffStatus;
  const problems = validateEvent(event);
  if (problems.length > 0) return fail(`invalid ${type} event: ${problems.join('; ')}`);
  // Refused rather than redacted, and this is the third place the harness
  // writes about a run — after the log and the findings. The difference is that
  // this one is COMMITTED: a hypothesis or a detail flows through the reducer
  // into the network artifact a person puts in the repository. A digger needs
  // no credential from anybody, so a trail event carrying one is a mistake to
  // report, not a line to quietly launder.
  const leak = Object.entries(event)
    .filter(([, v]) => typeof v === 'string')
    .flatMap(([k, v]) => secretsIn(v, { where: `the ${type} event's ${k}` }));
  if (leak.length > 0) {
    return fail(
      `${leak.length} secret-shaped value(s) in this trail event: `
      + `${leak.map((f) => `${f.where} — ${f.shape}, ${f.mask}`).join('; ')}. The trail is read by `
      + 'the reducer and ends up in a committed artifact. Nothing a digger writes needs a '
      + 'credential in it.',
      'WV21',
    );
  }
  append(join(dir(t), 'trails.jsonl'), event);
  return {
    status: EXIT.OK, phase: 'trail', ticket: t, findings: [], notes,
    report: { appended: event },
  };
}

// ── the plumbing ───────────────────────────────────────────────────────────

const readValidated = ({ ticketDir }) => {
  const at = join(ticketDir, 'map-validated.json');
  if (!existsSync(at)) return null;
  try { return JSON.parse(readFileSync(at, 'utf8')); } catch { return null; }
};

/**
 * The non-product set: the patterns, and the matcher that also asks the
 * repository's own test classifier.
 *
 * The map may ADD patterns and cannot shorten the set — the public check is a
 * test file, and a map that forgot to protect the tests would be a wave whose
 * digger can edit the thing it is being measured against.
 */
function nonProduct({ config, cfg, map }) {
  const patterns = [
    ...(cfg.nonProduct ?? nonProductDefaults({ specsDir: config.specsDir, waveDir: cfg.dir })),
    ...(map.nonProduct ?? []),
  ];
  const isTestPath = (path) => GUARDED_FORMS.has(classify(path, config.testFiles).form);
  return { patterns, matcher: nonProductMatcher(patterns, isTestPath) };
}

/**
 * Where the twin is staged: beside the public check, named by the sugar.
 *
 * `.twin` goes BEFORE the test suffix (`s4.test.js` → `S4.twin.test.js`) and
 * not after it, because `testFiles.test` is a list of suffixes and every
 * runner in the four measured repositories collects by one. A twin called
 * `s4.test.twin.js` is a file the runner would not collect, and the sensor
 * would read "no test ran" as the twin's verdict.
 */
const twinAt = ({ check, id, cfg }) => join(dirname(check), `${id}${cfg.twinSuffix}`);

/** node_modules and friends, borrowed rather than installed — `redCheck.borrow`'s own reason. */
function borrow({ config, at, cfg }) {
  for (const name of config.redCheck.borrow ?? []) {
    const from = join(config.root, name);
    const to = join(at, name);
    if (!existsSync(from) || existsSync(to)) continue;
    try { symlinkSync(from, to); } catch { /* a borrow that fails is reported by the run that needed it */ }
  }
}

/** A clone of the base: what `checks` runs the sugars in. */
function baseClone({ config, base, at, gitIn, cfg, notes }) {
  rmSync(at, { recursive: true, force: true });
  mkdirSync(dirname(at), { recursive: true });
  const cloned = spawnSync('git', ['clone', '--quiet', '--shared', '--no-checkout', config.root, at], { encoding: 'utf8' });
  if (cloned.status !== 0) return { problem: `could not clone the repository into ${at}: ${(cloned.stderr ?? '').trim().split('\n').pop()}` };
  const co = gitIn(at, 'checkout', '--quiet', '--detach', base);
  if (co.status !== 0) return { problem: `could not check out ${short(base)} in ${at}: ${(co.stderr ?? '').trim().split('\n').pop()}` };
  borrow({ config, at, cfg });
  return { dir: at };
}

/** A tunnel: a clone on its own branch at the base, whose only remote is a bare inbox. */
function tunnelClone({ config, base, at, gitIn, cfg, branch, notes, inbox = null }) {
  mkdirSync(dirname(at), { recursive: true });
  const cloned = spawnSync('git', ['clone', '--quiet', '--shared', '--no-checkout', config.root, at], { encoding: 'utf8' });
  if (cloned.status !== 0) return { problem: `could not clone into ${at}: ${(cloned.stderr ?? '').trim().split('\n').pop()}` };
  const co = gitIn(at, 'checkout', '--quiet', '-b', branch, base);
  if (co.status !== 0) return { problem: `could not branch ${branch} at ${short(base)}: ${(co.stderr ?? '').trim().split('\n').pop()}` };
  // The owner's repository stops being a remote: a tunnel pushes to its inbox
  // or to nothing at all.
  gitIn(at, 'remote', 'remove', 'origin');
  if (inbox !== null) {
    if (!existsSync(inbox)) {
      mkdirSync(dirname(inbox), { recursive: true });
      const made = spawnSync('git', ['init', '--quiet', '--bare', inbox], { encoding: 'utf8' });
      if (made.status !== 0) return { problem: `could not create the inbox ${inbox}` };
      spawnSync('git', ['-C', inbox, 'config', 'receive.denyNonFastForwards', 'true'], { encoding: 'utf8' });
      spawnSync('git', ['-C', inbox, 'config', 'receive.denyDeletes', 'true'], { encoding: 'utf8' });
    }
    gitIn(at, 'remote', 'add', 'origin', inbox);
  }
  borrow({ config, at, cfg });
  return { dir: at };
}

/**
 * The sensor's own copy: a clone of the INBOX, so the owner's repository is
 * never touched.
 *
 * `--branch` is named rather than left to the inbox's HEAD: a bare repository
 * initialised by this harness has a HEAD pointing at a branch nobody ever
 * pushes (`main`), and `git clone` of it checks out nothing at all.
 */
function senseClone({ config, inbox, at, gitIn, cfg, branch }) {
  mkdirSync(dirname(at), { recursive: true });
  const args = ['clone', '--quiet'];
  if (branch !== null && branch !== undefined) args.push('--branch', branch);
  const cloned = spawnSync('git', [...args, inbox, at], { encoding: 'utf8' });
  if (cloned.status !== 0) {
    return {
      problem: `could not clone the inbox ${inbox}${branch ? ` at ${branch}` : ''}: `
        + `${(cloned.stderr ?? '').trim().split('\n').pop()}`,
    };
  }
  borrow({ config, at, cfg });
  return { dir: at };
}

/** One command, with the repository's own timeout. */
function runCommand({ at, command, config }) {
  const run = spawnSync('sh', ['-c', command], {
    cwd: at, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    timeout: config.redCheck.timeoutMs,
  });
  return {
    status: run.status,
    out: `${run.stdout ?? ''}${run.stderr ?? ''}`,
    timedOut: run.error?.code === 'ETIMEDOUT',
    spawnError: run.error && run.error.code !== 'ETIMEDOUT' ? run.error.message : null,
  };
}

/**
 * One test file, through the repository's own runner — `redCheck`'s adapter,
 * which is the seam this framework already had. The sensor asks the same
 * question red-check asks and wants the opposite answer, so sharing the
 * invocation is the only way the two cannot disagree about what a run meant.
 */
function runOne({ at, file, config, runDir = null, label = null }) {
  const adapter = config.redCheck.adapter;
  const template = adapter?.runFile ?? config.redCheck.run ?? null;
  if (template === null) {
    return {
      verdict: 'cannot verify',
      why: 'neither `redCheck.run` nor `redCheck.adapter.runFile` is configured, so there is no '
        + 'command that runs one test file — the sensor has nothing to run',
    };
  }
  const run = runCommand({ at, command: fill(template, { file }), config });
  if (runDir !== null && label !== null) {
    try { writeFileSync(join(runDir, `${label}.log`), run.out); } catch { /* the log is a convenience */ }
  }
  // THE ADAPTER'S PROMISE, before the classifier — the same rule red-check
  // applies, through the same function, because two answers to "did the runner
  // reach the code" is the shape this framework keeps refusing.
  //
  // MEASURED on 2026-11-30 while rehearsing a wave on a real repository: the
  // shipped vitest command line produced no report at all (vitest 5 writes it
  // to a file), so the only thing left was the exit code — and `classifyRun`
  // on that very output answered **green**, which is the right answer to the
  // wrong question. For a wave it is the worst direction there is: a public
  // check "satisfied" because the runner exited 0 while the report that says
  // what ran never arrived.
  if (adapter !== null) {
    const fault = invocationFault(run, adapter);
    if (fault !== null) return { ...fault, why: fault.why };
  }
  return runOutcome(run, config.redCheck);
}

// ── render ─────────────────────────────────────────────────────────────────

export function render(result, { json = false } = {}) {
  if (json) return JSON.stringify(result, null, 2);
  const out = [];
  const mark = result.status === EXIT.OK ? '✓' : result.status === EXIT.FAIL ? '✗' : '?';
  for (const f of result.findings ?? []) {
    out.push(`[${NAME}] ${f.level === 'cannot-run' ? '?' : '✗'} ${f.code}  ${f.path ?? ''}${f.path ? ': ' : ''}${f.message}`);
  }
  for (const n of result.notes ?? []) out.push(`[${NAME}]   · ${n}`);
  const r = result.report;
  if (r !== null && result.phase === 'checks') {
    out.push(`[${NAME}]   base ${short(r.base)} · ${r.sugar} sugar(s) · ${r.hard} hard check(s)`);
    for (const [sid, v] of Object.entries(r.runs ?? {})) {
      out.push(`[${NAME}]   ${sid} at the base: public ${v.public}${v.twin ? `, twin ${v.twin}` : ''}`);
    }
  }
  if (r !== null && result.phase === 'controls') {
    for (const row of r.rows) {
      out.push(`[${NAME}]   ${row.id.padEnd(8)} expect ${String(row.expect).padEnd(8)} got ${String(row.got ?? '—').padEnd(8)} ${row.verdict}${row.why ? ` — ${row.why}` : ''}`);
    }
  }
  if (r !== null && result.phase === 'plan') {
    for (const row of r.rows) {
      out.push(`[${NAME}]   ${row.tunnel} ${row.sugar} ${row.model ?? '(no model)'} — up to $${row.usd}, ${row.minutes} min`);
    }
    out.push(`[${NAME}]   worst case $${r.worst.usd} of a $${r.worst.cap} cap, ${r.minutes} agent-minutes; controls ${r.controls}; this phase ${r.spends}`);
    out.push(`[${NAME}]   ${r.month.month}: $${r.month.charged} charged of ${
      r.month.ceiling === null ? 'NO ceiling (`wave.usdPerMonth` is null, and `dig` refuses without one)'
        : `a $${r.month.ceiling} ceiling, $${r.month.headroom} left`}${
      r.month.unknown > 0 ? ` — ${r.month.unknown} run(s) with no readable cost, charged at their cap` : ''}`);
  }
  if (r !== null && result.phase === 'dig') {
    for (const row of r.rows) {
      const cost = row.status === 'dry-run' ? ` — up to $${row.wouldCost}`
        : row.status === 'would not launch' ? ` — ${row.why}`
          : row.usd === null ? ` (the digger reported no cost — charged at its $${row.charged} cap)` : ` $${row.usd}`;
      out.push(`[${NAME}]   ${row.tunnel} ${row.status}${cost}${row.minutes === null || row.minutes === undefined ? '' : ` ${row.minutes} min`}${row.command ? `\n[${NAME}]       ${row.command}` : ''}`);
    }
    if (r.dryRun) {
      out.push(`[${NAME}]   predicted: ${r.predicted.tunnels} tunnel(s), up to $${r.predicted.worst}, ${r.predicted.minutes} agent-minutes — DRY RUN, nothing was launched and nothing was spent`);
    }
    out.push(`[${NAME}]   this wave: $${r.wave.charged} charged of $${r.wave.cap}${r.wave.before > 0 ? ` (it stood at $${r.wave.before})` : ''}${r.unknown > 0 ? `, ${r.unknown} with no readable cost` : ''}`);
    out.push(`[${NAME}]   ${r.month.key}: $${r.month.charged} charged of a $${r.month.ceiling} ceiling, $${r.month.headroom} left · trail ${r.trail} · ran by ${r.operator}`);
  }
  if (r !== null && result.phase === 'sense') {
    out.push(`[${NAME}]   ${r.tunnel} → ${r.status ?? 'NO VERDICT'}: ${r.detail ?? ''}`);
    if (r.cost) out.push(`[${NAME}]   cost: ${r.cost.loc} line(s) in ${r.cost.files} file(s), $${r.cost.usd ?? 'unknown'}`);
  }
  if (r !== null && result.phase === 'network') {
    for (const [k, v] of Object.entries(r.metrics ?? {})) out.push(`[${NAME}]   ${String(k).padEnd(14)} ${v}`);
    for (const row of r.comparison ?? []) {
      out.push(`[${NAME}]   ${row.metric.padEnd(14)} predicted ${String(row.predicted ?? '—').padEnd(12)} actual ${String(row.actual ?? '—').padEnd(12)} ${row.verdict}`);
    }
    out.push(`[${NAME}]   written to ${r.writtenTo}`);
  }
  if (r !== null && result.phase === 'trail' && r.appended !== undefined) {
    out.push(`[${NAME}]   appended: ${r.appended.type} by ${r.appended.actor}`);
  }
  if (r !== null && result.phase === 'trail' && r.spend !== undefined) {
    const money = (row) => `$${row.charged} charged${row.usd === null ? '' : `, $${row.usd} reported`}${
      row.unknown > 0 ? `, ${row.unknown} unknown` : ''} over ${row.runs} run(s)`;
    for (const [label, group] of [['month', r.spend.byMonth], ['who', r.spend.byOperator], ['ticket', r.spend.byTicket], ['model', r.spend.byModel]]) {
      for (const row of group) out.push(`[${NAME}]   ${label.padEnd(7)} ${String(row.key).padEnd(28)} ${money(row)}`);
    }
    const t = r.spend.total;
    out.push(`[${NAME}]   total   ${String(r.spend.month ?? 'every month on record').padEnd(28)} ${money(t)}${
      t.ceiling === null ? '' : ` of a $${t.ceiling} ceiling, $${t.headroom} left`}`);
    out.push(`[${NAME}]   from ${r.from}`);
  }
  out.push(`[${NAME}] ${mark} ${result.phase}${result.ticket ? ` ${result.ticket}` : ''} — ${
    result.status === EXIT.OK ? 'ok' : result.status === EXIT.FAIL ? 'refused' : 'cannot run'}`);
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

export const ARGV = {
  flags: ['json', 'dry-run', 'keep'],
  options: [
    'config', 'root', 'tunnel', 'only', 'ticket', 'target', 'hypothesis', 'name', 'path', 'kind',
    'claim', 'evidence', 'check', 'detail', 'status', 'commit', 'wave', 'month',
  ],
};

export function optionsFrom(parsed) {
  const rest = parsed.positionals ?? [];
  const phase = rest[0] ?? null;
  const ticket = parsed.options.ticket ?? (phase === 'trail' ? null : rest[1] ?? null);
  return {
    configPath: parsed.options.config ?? null,
    root: parsed.options.root ?? null,
    phase,
    ticket,
    tunnel: parsed.options.tunnel ?? null,
    only: parsed.options.only ?? null,
    dryRun: parsed.flags['dry-run'] === true,
    keep: parsed.flags.keep === true,
    trailType: phase === 'trail' ? rest[1] ?? null : null,
    waveN: parsed.options.wave === undefined ? null : Number(parsed.options.wave),
    target: parsed.options.target ?? null,
    hypothesis: parsed.options.hypothesis ?? null,
    name: parsed.options.name ?? null,
    path: parsed.options.path ?? null,
    kind: parsed.options.kind ?? null,
    claim: parsed.options.claim ?? null,
    evidence: parsed.options.evidence ?? null,
    check: parsed.options.check ?? null,
    detail: parsed.options.detail ?? null,
    // `handoffStatus` and not `status`: the result object's own `status` is the
    // exit code, and one name for both is how a renderer prints `done` where a
    // reader expects 0.
    handoffStatus: parsed.options.status ?? null,
    commit: parsed.options.commit ?? null,
    month: parsed.options.month ?? null,
  };
}

if (isMain()) {
  let argv;
  try {
    argv = parseArgv(process.argv.slice(2), ARGV);
  } catch (err) {
    if (!(err instanceof ArgvError)) throw err;
    process.stderr.write(`[${NAME}] ? WV00  CANNOT RUN — ${err.message}\n`);
    process.exit(EXIT.CANNOT_RUN);
  }
  const result = await wave(optionsFrom(argv));
  say(`${render(result, { json: argv.flags.json === true })}\n`, result.status);
}
