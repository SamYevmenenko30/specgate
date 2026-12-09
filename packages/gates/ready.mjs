#!/usr/bin/env node
/**
 * ready — one command that runs the others, and one block a person can paste.
 *
 * ── THIS FILE CHECKS NOTHING ITSELF ────────────────────────────────────────
 *
 * Every verdict in the block belongs to another gate. This file spawns them as
 * child processes, captures each child's OWN exit status, reads each child's
 * OWN machine verdict, and prints a block. It parses no spec, reads no
 * repository, re-judges nothing. The single thing it decides is the header:
 * READY or NOT READY.
 *
 * ── THE HEADER IS AN AND OVER MACHINE STATUSES, NEVER OVER PROSE ───────────
 *
 * In one source repository the equivalent block counted red markers with a
 * **regexp over the child's prose**. Re-word one line in a gate and the block
 * reads "0 red" under a READY header while the child was refusing. That is not
 * reproducible here, because a step's status comes from two machine facts and
 * never from a line of output:
 *
 *   1. **the child's own exit status**, captured with no pipe. `cmd | head`
 *      hands back `head`'s status; that lie was measured three times in the
 *      sessions that built these gates — most recently while building
 *      red-check, hours after I had written the rule into two skills.
 *      `code !== 0` ⇒ FAILED, whatever any JSON says. Fail-closed, and
 *      one-directional on purpose.
 *   2. **the child's own `--json`**, which every gate here emits: `{status,
 *      findings, …}`. `1` and `2` both make the step FAILED — a gate that could
 *      not run is not a gate that passed. JSON that is missing, unparsable or a
 *      shape nobody recognises reads CANNOT VERIFY, never pass, because a
 *      verdict nobody can read is not a verdict.
 *
 * A step's own text is echoed, indented, and that echo is the only use this
 * file makes of it.
 *
 * ── TWO KINDS OF STEP, AND THE BLOCK SAYS WHICH ────────────────────────────
 *
 * A **gate** has a machine verdict, so both facts above apply. A **command** —
 * the repository's own lint, typecheck, build or test run — has only an exit
 * status, and the block marks it so that nobody reads a command's zero as a
 * gate's verdict. That distinction is what lets one ordered list hold both,
 * which is what the four source repositories were really disagreeing about.
 *
 * ── THE PROBE LEDGER ───────────────────────────────────────────────────────
 *
 * A gate whose probes do not exist is **cannot verify**, whatever it said — and
 * since 2026-12-02 so is one whose probes did not RUN, which is `RD02` and a
 * different claim: the first is a fact about the checkout, the second about
 * this commit, and the sentence was always read as the second. That
 * is the machine form of this framework's second rule — a gate without probes
 * is not a gate — and it is the reason three gates in one repository could be
 * dead for weeks with their rows still in the table. The ledger counts the
 * probes declared per gate; it cannot tell whether a probe has ever been
 * *observed* to fail, and says so rather than implying it.
 *
 * Usage:
 *   specgate ready  [--quick] [--base <ref>] [--json] [--config <f>] [--root <d>]
 *   specgate lights [--json]      the lane table, without running anything
 */

import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXIT, say, loadConfig, ConfigError, parseArgv, ArgvError, VERSION, withVersion,
  ORDER, QUICK, NEEDS_BASE, plan, stepVerdict, applyLedger, probeLaneRan, probesAsked,
  fingerprint, suspicious, readLedger, compareRuns, levelOf, hardenFrom, markOf,
  unitsOf, unsafeUnit, outcomeOf, withholds, RERUN,
} from './_core.mjs';

const NAME = 'ready';

export { ORDER, QUICK, NEEDS_BASE, plan, stepVerdict, applyLedger, probeLaneRan, probesAsked };

const CLI = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'cli', 'bin', 'specgate.mjs');

/**
 * The recorded runs, newest first, with what differs from the newest.
 *
 * Without this the ledger is write-only, which is the same failure as a
 * fingerprint nobody reads: "it passed yesterday and fails now" has an answer
 * in the record and no way to ask it. `specgate ready --history`.
 */
export async function history({ cwd = process.cwd(), configPath = null, root = null, limit = 10 } = {}) {
  let config;
  try {
    config = await loadConfig({ startDir: cwd, path: configPath });
  } catch (err) {
    if (err instanceof ConfigError) return cannotRun(err.message);
    throw err;
  }
  if (root !== null) config = { ...config, root: resolve(cwd, root) };
  if (config.ready.ledger === null) {
    return cannotRun(
      'ready.ledger is null, so no run is on record and there is nothing to compare. "It passed '
      + 'yesterday" is then not a checkable statement.',
    );
  }
  const past = pastRuns(config);
  if (past.lines.length === 0) {
    return cannotRun(
      `no run is recorded in ${config.ready.ledger} yet. Run \`specgate ready\` first — a history `
      + 'of nothing is not a pass.',
    );
  }
  const newest = past.lines[0];
  return {
    status: EXIT.OK,
    verdict: 'HISTORY',
    findings: [],
    runs: past.lines.slice(0, limit).map((line, i) => ({
      when: line.when,
      head: line.head,
      verdict: line.verdict,
      quick: line.quick === true,
      fingerprint: line.fingerprint ?? null,
      suspicious: line.suspicious ?? [],
      differs: i === 0 ? [] : compareRuns(newest.fingerprint ?? null, line.fingerprint ?? null),
    })),
    unreadable: past.unreadable,
  };
}

export function renderHistory(result, { json = false } = {}) {
  if (json) return JSON.stringify({ ...result, version: VERSION }, null, 2);
  if (result.status === EXIT.CANNOT_RUN) {
    return withVersion([`[${NAME}] ✗ ${result.findings[0].code}  CANNOT RUN — ${result.findings[0].message}`]);
  }
  const out = [];
  for (const run of result.runs) {
    const fp = run.fingerprint;
    out.push(
      `[${NAME}] ${run.verdict === 'READY' ? '✓' : run.verdict === 'NOT READY' ? '✗' : '?'} `
      + `${run.when.slice(0, 19).replace('T', ' ')}  ${(run.head ?? '???????').slice(0, 7)}  `
      + `${run.verdict.padEnd(13)}${run.quick ? ' --quick' : ''}`
      + (fp ? `  ${seconds(fp.wallMs)} wall` : '  (no fingerprint)')
      + (fp && fp.unaccountedMs > 0 ? `, ${seconds(fp.unaccountedMs)} unaccounted` : '')
      + (fp ? `  load ${fp.loadPerCpu}/cpu  ${fp.node}` : ''),
    );
    if (run.suspicious.length > 0) out.push(`[${NAME}]       suspicious: ${run.suspicious.join(', ')}`);
    if (run.differs.length > 0) {
      out.push(
        `[${NAME}]       differs from the newest: `
        + run.differs.map((d) => (d.field === 'fingerprint'
          ? 'this run predates the fingerprint, so nothing can be compared'
          : `${d.field} ${JSON.stringify(d.b)} → ${JSON.stringify(d.a)}`)).join(', '),
      );
    }
  }
  if (result.unreadable > 0) {
    out.push(`[${NAME}]   note: ${result.unreadable} ledger line(s) were not JSON and were skipped`);
  }
  out.push(
    `[${NAME}] ✓ ${result.runs.length} recorded run(s). A fingerprint is evidence about the RUN, `
    + 'never about the code — it says whether a verdict can be believed, not whether it was right.',
  );
  return withVersion(out);
}

export async function ready({
  cwd = process.cwd(), configPath = null, root = null, base = null, quick = false,
  probeCounts = null,
} = {}) {
  let config;
  try {
    config = await loadConfig({ startDir: cwd, path: configPath });
  } catch (err) {
    if (err instanceof ConfigError) return cannotRun(err.message);
    throw err;
  }
  if (root !== null) config = { ...config, root: resolve(cwd, root) };

  const steps = plan(config, quick);
  if (steps.length === 0) {
    return cannotRun(
      quick
        ? 'no step in ready.steps is marked quick, so --quick would run nothing. A command that ' +
          'runs nothing must not print READY.'
        : 'ready.steps is empty — this command would print READY having run nothing.',
    );
  }

  const head = gitHead(config.root);
  const probes = probeLedger(probeCounts);
  const results = [];
  // The caller's own clock around the WHOLE run (SG-D7). The steps report
  // their own durations; the difference between their sum and this is the only
  // thing in the record that separates a host that slept from an ordinary slow
  // run — one recorded case was 8h10m of wall clock against 4h20m of work.
  const wallStart = Date.now();

  for (const step of steps) {
    const started = Date.now();
    const res = step.kind === 'gate'
      ? runGate(config, step, base)
      : runCommand(config, step);
    results.push({ ...step, ...res, ms: Date.now() - started });
  }

  // ── SG-E9: does a failed lane's failure reproduce when the unit is alone? ─
  //
  // After every lane, so the budget is spent on the run's real failures rather
  // than on the first one, and before anything reads a verdict.
  // The rule's level decides whether an unreadable lane WITHHOLDS the verdict
  // or only says so: `note` until 0.5.0, and `rules: { harden: ['RD03'] }`
  // makes it withhold today, which is how a repository prices the upgrade
  // before taking it. The asking happens either way — a measurement nobody
  // acts on yet is still a measurement, and the record is the point.
  const rd03 = levelOf('RD03', hardenFrom(config));
  const reran = askReruns(config, results, rd03);

  // ── RD02: did the probe set RUN, not does it exist (SG-D8) ──────────────
  //
  // The level comes from the rule ledger, so this arrives as a NOTE and
  // hardens in 0.5.0: a repository whose config has no probe lane gets READY
  // today, and disqualifying it now would turn that green run red on upgrade.
  // `rules: { harden: ['RD02'] }` makes it bite immediately, which is how an
  // adopter prices the change before it arrives.
  const probesRan = probeLaneRan(steps, { quick });
  // A lane that RAN is not the same as a lane that asked about this gate. The
  // rule's own sentence is "the probe set did not RUN in this run, which is a
  // different claim from the probe COUNT" — and a narrowed lane does not run
  // for the gates it skipped, which is that same claim one level finer.
  // `--quick` is excluded here for the reason it is excluded above: a flag
  // somebody typed is a different thing from a lane nobody declared.
  const asked = quick || !probesRan ? null
    : probesAsked(results.find((r) => r.kind === 'gate' && r.gate === 'gate-probes')?.json ?? null);
  const laneGates = results
    .filter((r) => r.kind === 'gate' && r.gate !== 'gate-probes').map((r) => r.gate);
  // The LANES this run has, not every pack in the tree: a repository that runs
  // two gates and the two packs behind them has had its probe set run, and a
  // rule that compared against the tree would refuse it for the 30 packs it
  // has no lane for.
  const skipped = asked === null ? [] : laneGates.filter((g) => !asked.has(g));
  const rd02 = probesRan && skipped.length === 0 ? null : levelOf('RD02', hardenFrom(config));
  applyLedger(results, [...probes.byGate], {
    probesRan: probesRan || rd02 !== 'fail',
    asked: rd02 === 'fail' ? asked : null,
  });

  // ── the fingerprint, and what it is allowed to do to the verdict ─────────
  //
  // W11: a verdict whose answer depends on whether the laptop slept is not a
  // verdict, and the trouble is that it looks exactly like one. So the run
  // records what the machine was doing, and a reason that `disqualifies` turns
  // READY into CANNOT VERIFY — the third exit code, because a run nobody
  // should read is not a failing run.
  // `innerMs` where a child reported its own total: the umbrella's stopwatch
  // around a lane minus what the lane says it did is the gap that catches a
  // run which spent its time not working. Without it `wall − Σ steps` is
  // structurally ~0, because this gate times its own children — a probe caught
  // exactly that, and the check was measuring nothing.
  // The re-runs happened inside the caller's own clock, so they have to be
  // accounted work: without this, asking about a flaky lane would show up as
  // time no step accounts for and `unaccounted-time` would disqualify the run
  // for the cost of its own diagnosis. A pseudo-lane rather than a field,
  // because `sumMs` is the only thing the fingerprint keeps and it means "work
  // this run accounts for" — nothing records a lane that does not exist.
  const accounted = reran.spentMs > 0
    ? [...results, { name: 'the re-runs (SG-E9)', ms: reran.spentMs }]
    : results;
  const fp = fingerprint({ steps: accounted, wallMs: Date.now() - wallStart });
  const history = pastRuns(config);
  const reasons = suspicious(fp, {
    limits: config.ready.fingerprint, history: history.lines, steps: results,
  });
  const disqualifying = config.ready.fingerprint.disqualify
    ? reasons.filter((r) => r.disqualifies)
    : [];

  const failed = results.filter((r) => r.verdict !== 'pass');
  // RD03: a lane whose every failing unit passed when run alone. Nothing
  // survived isolation, so the lane's verdict cannot be read — which is not
  // the same as the code being right, and is why this withholds rather than
  // passes. Everything short of that (one unit that failed alone, a unit never
  // asked, a lane that declared nothing) keeps the refusal.
  const unreadable = results.filter((r) => withholds(r.isolation?.outcome));
  const withheld = rd03 === 'fail' ? unreadable : [];
  const findings = disqualifying.map((r) => ({
    code: 'RD01', level: 'cannot-run', path: null, line: null, message: r.message,
  }));
  for (const r of unreadable) {
    findings.push({
      code: 'RD03', level: rd03 === 'fail' ? 'cannot-run' : 'note', path: null, line: null,
      message: `${r.name}: ${r.isolation.why} — ${r.isolation.flaky.join(', ')}. A failure that `
        + 'only happens in company is not a defect and not a pass, and the one thing it is not is '
        + 'a verdict. What it does NOT say: that the suite is at fault, or that the isolated run '
        + 'failed for the same reason it failed in the lane.'
        + (rd03 === 'note'
          ? '\n         A NOTE until 0.5.0, so this lane is still NOT READY: '
            + '`rules: { harden: [\'RD03\'] }` withholds the verdict today.'
          : ''),
    });
  }
  if (rd02 !== null) {
    const unchecked = results.filter((r) => r.kind === 'gate' && r.gate !== 'gate-probes');
    findings.push({
      code: 'RD02', level: rd02, path: null, line: null,
      message: (skipped.length > 0
        ? `ready.steps runs \`gate-probes\` NARROWED — it asked about ${asked.size} pack(s) and `
          + `not about ${skipped.join(', ')} — so nothing checked that ${skipped.length} `
          + `gate(s) of this run still work.\n`
        : `ready.steps has no \`gate-probes\` lane, so the probe set did not run and nothing `
          + `checked that ${unchecked.length} gate(s) still work — `
          + `${probes.total} probe(s) exist in the tree and none of them was asked.\n`)
        + '         A probe COUNT is a fact about the checkout; this run is a fact about the '
        + 'commit, and only the second one is what "a lane with no probes behind it is cannot '
        + 'verify" was ever read as saying.'
        + (rd02 === 'note'
          ? '\n         A NOTE until 0.5.0: '
            + (skipped.length > 0
              ? 'widen the lane — its `--gate` or `--probe` argument is the narrowing'
              : 'add `{ gate: \'gate-probes\' }` to `ready.steps`')
            + ', or `rules: { harden: [\'RD02\'] }` to make it disqualify the gate lanes '
            + 'nothing asked about today.'
          : ''),
    });
  }
  const result = {
    status: disqualifying.length > 0 || withheld.length > 0
      ? EXIT.CANNOT_RUN
      : failed.length === 0 ? EXIT.OK : EXIT.FAIL,
    verdict: disqualifying.length > 0 || withheld.length > 0
      ? 'CANNOT VERIFY'
      : failed.length === 0 ? 'READY' : 'NOT READY',
    head,
    quick,
    steps: results,
    probesDeclared: probes.total,
    probeGroups: [...probes.byGate].map(([gate, count]) => ({ gate, count })),
    fingerprint: fp,
    fingerprintNotes: reasons.filter((r) => !r.disqualifies || disqualifying.length === 0),
    history: { runs: history.lines.length, unreadable: history.unreadable },
    rerun: { spentMs: reran.spentMs, unitsAsked: reran.unitsAsked, maxUnits: config.ready.rerun.maxUnits },
    findings,
  };
  writeLedger(config, result);
  return result;
}

/** The ledger's previous lines, for the outlier check. Absent, unreadable or
 *  turned off is an empty history, which makes that check say nothing rather
 *  than guess from two samples. */
function pastRuns(config) {
  if (config.ready.ledger === null) return { lines: [], unreadable: 0 };
  try {
    const at = resolve(config.root, config.ready.ledger);
    if (!existsSync(at)) return { lines: [], unreadable: 0 };
    return readLedger(readFileSync(at, 'utf8'));
  } catch {
    return { lines: [], unreadable: 0 };
  }
}

/** A gate: the verdict is its exit status AND its own JSON, never its text. */
function runGate(config, step, base) {
  const args = [step.gate, '--json', '--config', config.configFile, '--root', config.root, ...step.args];
  if (NEEDS_BASE.has(step.gate) && base !== null) args.push('--base', base);
  const res = spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: config.ready.timeoutMs,
  });
  const out = `${res.stdout ?? ''}${res.stderr ?? ''}`;
  // A child that reports its OWN total of work keeps it beside the stopwatch
  // (SG-D7). Only `gate-probes` has one today; the rest leave it null, and the
  // fingerprint then falls back to this gate's own measure for that lane.
  let innerMs = null;
  let json = null;
  try {
    const parsed = JSON.parse(res.stdout ?? '');
    json = parsed;
    if (Number.isFinite(parsed.sumMs)) innerMs = parsed.sumMs;
  } catch {
    innerMs = null;
  }
  return { ...stepVerdict(res.status, res.stdout ?? ''), out, innerMs, json };
}

/**
 * SG-E9: ask every failed lane that declared it whether its failure REPRODUCES
 * when the failing unit runs alone. Annotates each result with `isolation` and
 * returns what it spent.
 *
 * The budget is shared across lanes and checked BEFORE each unit, because the
 * cost lands on the worst day — the run where something is already failing.
 * Nothing here can turn a failing lane into a passing one: the only outcome
 * that changes a verdict withholds it.
 */
function askReruns(config, results, level = 'fail') {
  const limits = config.ready.rerun;
  let unitsLeft = limits.maxUnits;
  let msLeft = limits.maxMs;
  let spentMs = 0;
  for (const r of results) {
    // A lane that is already `cannot verify` has nothing to withhold, and a
    // lane that passed has nothing to ask about.
    if (r.verdict !== 'fail') continue;
    const plan = unitsOf(r, { json: r.json ?? null, out: r.out ?? '' });
    if (plan.kind === null) {
      r.isolation = { outcome: RERUN.NOT_ASKED, why: plan.why, flaky: [], reproduced: [], asked: 0, failing: 0 };
      continue;
    }
    const asked = [];
    const skipped = [];
    for (const unit of plan.units) {
      const unsafe = unsafeUnit(unit);
      if (unsafe !== null) {
        skipped.push({ unit, why: `\`${String(unit).slice(0, 60)}\` is ${unsafe}, and a unit name goes into a command line` });
        continue;
      }
      if (unitsLeft <= 0) {
        skipped.push({ unit, why: `the budget of ${limits.maxUnits} unit(s) per run was spent` });
        continue;
      }
      if (msLeft <= 0) {
        skipped.push({ unit, why: `the budget of ${limits.maxMs} ms of re-running was spent` });
        continue;
      }
      const started = Date.now();
      const status = isolate(config, plan, unit, msLeft);
      const took = Date.now() - started;
      spentMs += took;
      msLeft -= took;
      unitsLeft -= 1;
      // EXIT 2, a signal, or a timeout is this framework's "cannot run", and an
      // isolated run that could not run is not an answer about reproduction.
      // Reading it as `reproduced` would be the safe direction too, but it
      // would claim an answer nobody got.
      if (status === EXIT.CANNOT_RUN || status === null) {
        skipped.push({ unit, why: `running it alone could not run either (exit ${status === null ? 'signal' : status})` });
        continue;
      }
      asked.push({ unit, reproduced: status !== 0, ms: took });
    }
    const verdict = outcomeOf({ failing: plan.units.length, asked, skipped });
    r.isolation = {
      ...verdict,
      asked: asked.length,
      failing: plan.units.length,
      skipped: skipped.map((k) => k.why),
      spentMs,
    };
    if (withholds(verdict.outcome) && level === 'fail') r.verdict = 'cannot verify';
  }
  return { spentMs, unitsAsked: limits.maxUnits - unitsLeft };
}

/**
 * One unit, alone. Returns the isolated run's exit status, or null when it was
 * killed — the caller reads 0 as "passed alone", 2 and null as "no answer",
 * and anything else as "failed alone too".
 *
 * It does NOT compare the two failures: an isolated run has an exit status, so
 * a unit that fails alone for an unrelated reason keeps the refusal. That is
 * the same limitation W4 names for crash-red, in the safe direction.
 */
function isolate(config, plan, unit, msLeft) {
  const timeout = Math.max(1, Math.min(config.ready.timeoutMs, msLeft));
  if (plan.kind === 'probe') {
    const args = [
      'gate-probes', '--probe', unit, '--json',
      '--config', config.configFile, '--root', config.root,
    ];
    const res = spawnSync(process.execPath, [CLI, ...args], {
      encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout,
    });
    return res.status;
  }
  const res = spawnSync(plan.template.replaceAll('{unit}', unit), {
    cwd: config.root, shell: true, encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024, timeout,
  });
  return res.status;
}

/** A repository command: an exit status is all there is, and the block says so. */
function runCommand(config, step) {
  if (step.run === null) {
    return { verdict: 'cannot verify', status: null, findings: [], note: 'no command to run', out: '' };
  }
  const res = spawnSync(step.run, {
    cwd: config.root, shell: true, encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024, timeout: config.ready.timeoutMs,
  });
  return {
    verdict: res.status === 0 ? 'pass' : 'fail',
    status: res.status,
    findings: [],
    note: null,
    out: `${res.stdout ?? ''}${res.stderr ?? ''}`,
  };
}

/**
 * How many probes each gate declares. Counted by IMPORTING the probe groups,
 * not by running them: the question is whether a gate has probes at all, and
 * running them is `gate-probes`'s own step.
 *
 * Empty where the probes are not shipped beside the gates — a vendored copy
 * without them reports every gate as unprobed, which is the honest answer and
 * not a crash.
 */
let PROBE_COUNTS = [];

export async function loadProbeCounts() {
  try {
    const mod = await import('./probes/run.mjs');
    PROBE_COUNTS = mod.probeCounts();
  } catch {
    PROBE_COUNTS = [];
  }
  return PROBE_COUNTS;
}

export function probeLedger(counts = null) {
  const byGate = new Map();
  let total = 0;
  for (const [gate, count] of counts ?? PROBE_COUNTS) {
    byGate.set(gate, count);
    total += count;
  }
  return { byGate, total };
}

function gitHead(root) {
  const res = spawnSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
  return res.status === 0 ? res.stdout.trim() : null;
}

/** One JSON line per run: gate, verdict, duration, head. */
function writeLedger(config, result) {
  const dir = config.ready.ledger;
  if (dir === null) return;
  try {
    const at = resolve(config.root, dir);
    mkdirSync(dirname(at), { recursive: true });
    appendFileSync(at, `${JSON.stringify({
      when: new Date().toISOString(),
      version: VERSION,
      head: result.head,
      quick: result.quick,
      verdict: result.verdict,
      // SG-D7's third bullet: in the ledger, so two runs that disagree can be
      // compared on the things that explain it rather than argued about.
      fingerprint: result.fingerprint ?? null,
      suspicious: (result.fingerprintNotes ?? []).map((r) => r.shape),
      steps: result.steps.map((s) => ({
        name: s.name, kind: s.kind, verdict: s.verdict, ms: s.ms,
        probes: s.probes ?? null, disqualified: s.disqualified ?? null,
        isolation: s.isolation?.outcome ?? null,
      })),
    })}\n`, 'utf8');
  } catch (err) {
    result.ledgerError = String(err.message);
  }
}

function cannotRun(message) {
  return {
    status: EXIT.CANNOT_RUN,
    verdict: 'CANNOT RUN',
    head: null, quick: false, steps: [], probesDeclared: 0, probeGroups: [],
    findings: [{ code: 'RD00', level: 'cannot-run', path: null, line: null, message }],
  };
}

const MARK = { pass: '✓', fail: '✗', 'cannot verify': '?' };

/** A duration a person reads, same shape as the fingerprint's own. */
function seconds(ms) {
  if (!Number.isFinite(ms)) return '?';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 90_000) return `${Math.round(ms / 100) / 10} s`;
  if (ms < 5_400_000) return `${Math.round(ms / 6000) / 10} min`;
  const h = Math.floor(ms / 3_600_000);
  return `${h}h${String(Math.round((ms - h * 3_600_000) / 60_000)).padStart(2, '0')}m`;
}

export function render(result, { json = false } = {}) {
  if (json) return JSON.stringify({ ...result, version: VERSION }, null, 2);
  const out = [];
  // Nothing RAN — a config that cannot be read, an empty plan — so there is no
  // block to print and the reason is the whole answer.
  //
  // This used to key on the exit status alone, which meant a run that
  // completed and was then WITHHELD printed one line and threw away its own
  // lane table, fingerprint and all. Nobody had seen it: the probes for the
  // disqualified run read the JSON, where every field was correct. Found by
  // SG-E9's probes, which asked what the block says.
  if (result.status === EXIT.CANNOT_RUN && result.steps.length === 0) {
    out.push(`[${NAME}] ✗ ${result.findings[0].code}  CANNOT RUN — ${result.findings[0].message}`);
    return withVersion(out);
  }
  const width = Math.max(...result.steps.map((s) => s.name.length));
  for (const s of result.steps) {
    const kind = s.kind === 'command' ? ' (command: exit status only)' : '';
    out.push(
      `[${NAME}] ${MARK[s.verdict]} ${s.name.padEnd(width)}  ${s.verdict.padEnd(13)} ` +
      `${String(s.ms).padStart(6)} ms${kind}`,
    );
    if (s.disqualified) out.push(`[${NAME}]       ${s.disqualified}`);
    if (s.note) out.push(`[${NAME}]       ${s.note}`);
    if (s.isolation) {
      out.push(
        `[${NAME}]       re-run alone: ${s.isolation.outcome} — ${s.isolation.why}`,
      );
      for (const why of (s.isolation.skipped ?? []).slice(0, 2)) {
        out.push(`[${NAME}]         not asked: ${why}`);
      }
    }
    for (const f of (s.findings ?? []).slice(0, 4)) {
      out.push(`[${NAME}]       ${f.code}  ${String(f.message).split('\n')[0]}`);
    }
    const more = (s.findings ?? []).length - 4;
    if (more > 0) out.push(`[${NAME}]       … and ${more} more, from \`specgate ${s.gate}\``);
  }
  // The fingerprint, one line, always — a record nobody reads is not a record.
  // The numbers that matter are the two that answer "can this verdict be
  // believed": time no step accounts for, and load per CPU.
  const fp = result.fingerprint;
  if (fp) {
    out.push(
      `[${NAME}]   run: ${seconds(fp.wallMs)} wall, ${seconds(fp.sumMs)} in steps`
      + (fp.unaccountedMs > 0 ? `, ${seconds(fp.unaccountedMs)} unaccounted` : '')
      + ` · load ${fp.load1}/${fp.cpus} cpu (${fp.loadPerCpu} each)`
      + ` · ${fp.node} ${fp.platform}`
      + (result.history?.runs ? ` · ${result.history.runs} earlier run(s) on record` : ''),
    );
  }
  if (result.rerun?.spentMs > 0) {
    out.push(
      `[${NAME}]   re-runs: ${result.rerun.unitsAsked} of ${result.rerun.maxUnits} unit(s) `
      + `asked in isolation, ${seconds(result.rerun.spentMs)} — counted as work, not as a gap`,
    );
  }
  for (const r of result.fingerprintNotes ?? []) {
    out.push(`[${NAME}]   note: ${r.message}`);
  }
  // RD02 above the verdict rather than beside a lane: it is a statement about
  // the RUN, like the fingerprint's, and when it is still a note there is no
  // disqualified line under any lane to hang it on.
  // RD01 among them for the same reason: a withheld run that printed no reason
  // left the reader with a `CANNOT VERIFY` header and nothing saying why.
  for (const f of result.findings ?? []) {
    if (f.code !== 'RD01' && f.code !== 'RD02' && f.code !== 'RD03') continue;
    out.push(`[${NAME}] ${markOf(f.level)} ${f.code}  ${f.message}`);
  }
  if (result.ledgerError) {
    out.push(`[${NAME}]   note: the ledger could not be written — ${result.ledgerError}`);
  }
  out.push(
    `[${NAME}] ${result.verdict === 'READY' ? '✓' : '✗'} ${result.verdict} — ` +
    `${result.steps.length} step(s) on ${result.head ? result.head.slice(0, 8) : 'an unknown commit'}` +
    `${result.quick ? ', --quick' : ''}`,
  );
  if (result.quick) {
    const ranProbes = result.steps.some((s2) => s2.gate === 'gate-probes');
    out.push(
      `[${NAME}]   --quick is the inner loop and is NOT sufficient for a pull request: the gates ` +
      'that read the branch\'s commits were not run' +
      (ranProbes ? '.' : ', and neither were the probes — so nothing here checked that these ' +
        'gates still work.'),
    );
  }
  return withVersion(out);
}

/**
 * The lane table: which gates this repository requires, and what is behind
 * each one. Runs nothing — the point is to be readable before anything costs
 * anything, and "which lanes must be green" is a question about the
 * declaration rather than about today's verdicts.
 */
export async function lights({ cwd = process.cwd(), configPath = null, root = null } = {}) {
  let config;
  try {
    config = await loadConfig({ startDir: cwd, path: configPath });
  } catch (err) {
    if (err instanceof ConfigError) return cannotRun(err.message);
    throw err;
  }
  if (root !== null) config = { ...config, root: resolve(cwd, root) };
  await loadProbeCounts();
  const probes = probeLedger();
  const full = plan(config, false);
  const quick = new Set(plan(config, true).map((s) => s.name));
  return {
    status: EXIT.OK,
    verdict: 'declared',
    lanes: full.map((s) => ({
      name: s.name,
      kind: s.kind,
      quick: quick.has(s.name),
      probes: s.gate === null ? null : (probes.byGate.get(s.gate) ?? 0),
    })),
    probesDeclared: probes.total,
    // SG-D8: whether a full run of this declaration would RUN the probes, and
    // what that costs at this version. A declaration is exactly where this
    // belongs — `lights` answers "which lanes must be green" before anything
    // has run, and "nothing will check that they work" is part of the answer.
    probeLane: probeLaneRan(full),
    probeRule: probeLaneRan(full) ? null : levelOf('RD02', hardenFrom(config)),
    findings: [],
  };
}

export function renderLights(result, { json = false } = {}) {
  if (json) return JSON.stringify({ ...result, version: VERSION }, null, 2);
  if (result.status === EXIT.CANNOT_RUN) {
    return withVersion([`[lights] ✗ ${result.findings[0].code}  CANNOT RUN — ${result.findings[0].message}`]);
  }
  const out = [];
  const width = Math.max(...result.lanes.map((l) => l.name.length));
  for (const l of result.lanes) {
    const probes = l.probes === null
      ? 'a command — no probes, and its exit status is all there is'
      : l.name === 'gate-probes'
        // The deepest form of W6, and it belongs on this line rather than in a
        // footnote: this lane runs every probe in the set, and nothing probes
        // it. A broken probe runner is a green probe runner.
        ? `runs all ${result.probesDeclared} — and nothing probes IT (W6)`
        : l.probes === 0
          ? '0 probes — CANNOT VERIFY in `ready`, whatever it says'
          : `${l.probes} probe(s)`;
    out.push(`[lights] ${l.name.padEnd(width)}  ${l.quick ? 'quick' : '     '}  ${probes}`);
  }
  // Three numbers, three units, and the old form of this line invited the
  // arithmetic that welds them: `N lane(s) declared, M probe(s) behind them`
  // reads as "M behind those N", so a reader sums the column and gets a third
  // number with no name. MEASURED on 2026-12-03 in this repository: 10 lanes,
  // 743 in the set, 210 in the column — and `doctor` prints `10 of 16 gate(s)`
  // about a DIFFERENT list of ten. So each number says what it counts, the
  // column's own sum is printed rather than left to the reader, and the line
  // says where the rest of the set went.
  const column = result.lanes.filter((l) => l.probes !== null && l.name !== 'gate-probes');
  const columnSum = column.reduce((n, l) => n + l.probes, 0);
  out.push(
    `[lights] ${result.lanes.length} lane(s) declared — steps in \`ready.steps\`, which is not `
    + '`doctor`\'s count of gates that can answer here: a different list, and where the two '
    + 'numbers match it is a coincidence.',
  );
  out.push(
    `[lights] ${result.probesDeclared} probe(s) in the set, which the \`gate-probes\` lane runs. `
    + `The column above accounts for ${columnSum} of them across ${column.length} lane(s); the `
    + 'counts are disjoint and do not sum to the set, because most of it probes gates this '
    + 'declaration does not run and parts that are not gates at all. A probe set that passes is '
    + 'not proof that its probes CAN fail (docs/weak-spots.md, W6) — that is what the mutation '
    + 'discipline is for, and no count here measures it.',
  );
  if (result.probeLane === false) {
    out.push(
      `[lights] ${markOf(result.probeRule ?? 'fail')} RD02  and this declaration has no `
      + '`gate-probes` lane, so a full run executes NONE of those probes: every count above is a '
      + 'fact about the checkout, not about the commit'
      + (result.probeRule === 'note'
        ? ' — a note until 0.5.0, and `rules: { harden: [\'RD02\'] }` makes it CANNOT VERIFY today.'
        : ' — every gate lane above is CANNOT VERIFY in `ready`.'),
    );
  }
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

export const ARGV = { flags: ['json', 'quick'], options: ['config', 'root', 'base'] };

export function optionsFrom(parsed) {
  return {
    configPath: parsed.options.config ?? null,
    root: parsed.options.root ?? null,
    base: parsed.options.base ?? null,
    quick: parsed.flags.quick === true,
  };
}

if (isMain()) {
  let argv;
  try {
    argv = parseArgv(process.argv.slice(2), ARGV);
  } catch (err) {
    if (!(err instanceof ArgvError)) throw err;
    process.stderr.write(`[${NAME}] ✗ RD00  CANNOT RUN — ${err.message}\n`);
    process.exit(EXIT.CANNOT_RUN);
  }
  await loadProbeCounts();
  const result = await ready(optionsFrom(argv));
  say(`${render(result, { json: argv.flags.json === true })}\n`, result.status);
}
