/**
 * rerun.mjs — does this lane's failure reproduce when the failing unit is run
 * alone? (SG-E9, weak spot W11.)
 *
 * The fingerprint (SG-D7) answers "could this run be read at all" from facts
 * about the MACHINE: wall clock against reported work, load per CPU, free
 * memory. Of the nine recorded causes of flaky runs it reaches four — the host
 * sleeping disqualifies, load explains, and two are refused before the run by
 * SG-B4. The rest are properties of the SUITE: a build cache deleting `dist`
 * under a running suite, a migration hole below the watermark, failures that
 * accumulate only inside a long run. In every one of those the machine was
 * fine, so no field about the machine will ever see them, and the verdict is a
 * flat exit 1 — a refusal citing a defect nobody introduced.
 *
 * ── The discriminator is isolation, and it is the only one that worked ─────
 *
 * Measured on the largest repository: five pairwise-disjoint failure sets
 * inside ONE long run, every failure transport-level (`socket hang up`,
 * `ECONNRESET`, 426, 401, 404). Two mechanisms were proposed from the run's own
 * output — worker cross-talk and connection exhaustion — and both were false;
 * the database reported zero `too many clients`. Serialising the suite did not
 * fix it. Running the one file alone identified it: green 2 of 2.
 *
 * So this asks the only question that separated the two cases: **run the
 * failing unit by itself.** A unit that fails alone is a defect. A unit that
 * passes alone failed in COMPANY — of another test, of a cache, of the clock —
 * which is not a pass and not a defect. It is a verdict nobody can read, and
 * this framework has a word for that.
 *
 * ── Four outcomes, and three of them keep the refusal ─────────────────────
 *
 *   reproduced      at least one failing unit failed alone too. The lane is red
 *                   for a reason: `fail`, unchanged. Units that passed alone
 *                   are still reported, because noise on top of a real defect
 *                   is worth knowing about.
 *   did-not-reproduce
 *                   EVERY failing unit was asked and every one passed alone.
 *                   Nothing survived isolation, so the lane's verdict is
 *                   unreadable: `cannot run`, exit 2, naming the units that
 *                   disagreed with themselves.
 *   not-re-run      the lane declares no way to run one of its units alone, or
 *                   named no unit this gate could isolate. `fail`, and the
 *                   block says it was never asked rather than implying an
 *                   answer.
 *   partial         the budget stopped the asking. Every unit asked passed
 *                   alone and some were never asked, so the failure is neither
 *                   readable nor dismissible: `fail`, and the block says how
 *                   many were left and which setting decides it.
 *
 * The asymmetry is deliberate and fail-closed. `cannot run` requires that
 * nothing at all held up alone; everything short of that keeps the refusal.
 *
 * ── Two things it does NOT claim ──────────────────────────────────────────
 *
 * **That the isolated failure is the SAME failure.** An isolated run has an
 * exit status, and a unit that fails alone for an unrelated reason — it cannot
 * even start by itself, say — counts as `reproduced` and keeps the refusal.
 * That is the safe direction, and it is the same limitation W4 names for
 * crash-red: a status proves absence, not aboutness.
 *
 * **That a unit passing alone proves the suite is at fault.** It proves the
 * verdict depended on context. The context might be a real defect that only
 * appears under concurrency — which is exactly why this is `cannot run` and
 * not `pass`.
 */

/** A unit name goes into a shell template, so it has to be a name. */
const SAFE_UNIT = /^[A-Za-z0-9._@+:/-]+$/;

export const MAX_UNIT_LENGTH = 200;

export const OUTCOME = {
  REPRODUCED: 'reproduced',
  FLAKY: 'did-not-reproduce',
  NOT_ASKED: 'not-re-run',
  PARTIAL: 'partial',
};

export const DEFAULTS = {
  /** How many failing units may be re-run in one `ready` run, across every
   *  lane. A re-run costs a second run on the worst day — when something is
   *  already failing — so the cap is low and the budget is shared. */
  maxUnits: 3,
  /** And how much wall clock the asking may take in all. */
  maxMs: 120_000,
};

/**
 * How a lane's failing units are named and how one is run alone, or why it
 * cannot be asked. Pure: the caller does the spawning.
 *
 * `gate-probes` is the one lane with a built-in answer, because its `--json`
 * lists every probe with an id and an `ok`, and its CLI already runs exactly
 * one (`--probe <id>`). A command lane declares its own:
 *
 *   { name: 'test', run: 'npm test',
 *     rerun: { units: '^FAIL (\\S+)', run: 'npm test -- {unit}' } }
 */
export function unitsOf(step, { json = null, out = '' } = {}) {
  // `null` as well as `undefined`: `plan()` normalises a step the umbrella
  // reads, so an undeclared `rerun` arrives here as null. Reading only
  // `undefined` sent those lanes down the command branch and the block then
  // explained the shape of a declaration nobody had made.
  if (step.rerun === undefined || step.rerun === null || step.rerun === false) {
    return {
      kind: null,
      units: [],
      why: 'this lane does not declare a way to run one of its failing units alone, so nothing '
        + 'asked whether the failure reproduces — `rerun` on the step decides it',
    };
  }
  if (step.kind === 'gate') {
    if (step.gate !== 'gate-probes') {
      return {
        kind: null,
        units: [],
        why: `'${step.gate}' has no unit a re-run could isolate: it reads the tree, and reading it `
          + 'twice answers the same. Only `gate-probes` carries units here',
      };
    }
    const probes = Array.isArray(json?.probes) ? json.probes : null;
    if (probes === null) {
      return {
        kind: null,
        units: [],
        why: 'the lane printed no per-probe list, so there is no unit to isolate — a run that '
          + 'died before any probe reported is not a flaky one',
      };
    }
    return { kind: 'probe', units: probes.filter((p) => p.ok === false).map((p) => p.id), why: null };
  }
  const spec = step.rerun;
  if (spec === null || typeof spec !== 'object' || typeof spec.units !== 'string'
      || typeof spec.run !== 'string') {
    return {
      kind: null,
      units: [],
      why: 'a command lane declares `rerun: { units: <regexp>, run: <command with {unit}> }`, and '
        + 'this one does not — so nothing could be asked',
    };
  }
  let re;
  try {
    re = new RegExp(spec.units, 'gm');
  } catch (err) {
    return { kind: null, units: [], why: `rerun.units is not a regexp: ${err.message}` };
  }
  const units = [];
  for (const m of out.matchAll(re)) {
    const unit = (m[1] ?? m[0]).trim();
    if (unit !== '' && !units.includes(unit)) units.push(unit);
  }
  if (units.length === 0) {
    return {
      kind: null,
      units: [],
      why: 'the lane failed and its own `rerun.units` matched nothing in the output, so no unit '
        + 'could be isolated — which is what a suite that died before running looks like',
    };
  }
  return { kind: 'command', units, template: spec.run, why: null };
}

/** A unit that cannot go into a shell command is not asked, and says so. */
export function unsafeUnit(unit) {
  if (typeof unit !== 'string' || unit === '') return 'an empty name';
  if (unit.length > MAX_UNIT_LENGTH) return `a name of ${unit.length} characters`;
  if (!SAFE_UNIT.test(unit)) return 'a name with characters a shell would read';
  return null;
}

/**
 * What the isolated runs mean together — the asymmetry that keeps this
 * fail-closed. `asked` is `[{unit, reproduced}]` in the order they were run.
 */
export function outcomeOf({ failing = 0, asked = [], skipped = [] } = {}) {
  if (asked.length === 0) {
    return {
      outcome: OUTCOME.NOT_ASKED,
      flaky: [],
      reproduced: [],
      why: skipped.length > 0
        ? `no failing unit could be asked: ${skipped[0].why}`
        : 'nothing was asked',
    };
  }
  const reproduced = asked.filter((a) => a.reproduced).map((a) => a.unit);
  const flaky = asked.filter((a) => !a.reproduced).map((a) => a.unit);
  if (reproduced.length > 0) {
    return {
      outcome: OUTCOME.REPRODUCED,
      flaky,
      reproduced,
      why: `${reproduced.length} of ${asked.length} failing unit(s) failed alone too`,
    };
  }
  if (asked.length < failing) {
    return {
      outcome: OUTCOME.PARTIAL,
      flaky,
      reproduced,
      why: `${asked.length} of ${failing} failing unit(s) were asked and every one passed alone, `
        + `but ${failing - asked.length} were never asked — so this failure is neither readable `
        + 'nor dismissible. `ready.rerun.maxUnits` decides it',
    };
  }
  return {
    outcome: OUTCOME.FLAKY,
    flaky,
    reproduced,
    why: `all ${asked.length} failing unit(s) passed when run alone, so nothing survived `
      + 'isolation and this lane\'s verdict cannot be read',
  };
}

/** Does this outcome withhold the verdict, or keep the refusal? */
export function withholds(outcome) {
  return outcome === OUTCOME.FLAKY;
}
