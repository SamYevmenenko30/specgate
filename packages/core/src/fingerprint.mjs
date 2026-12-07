/**
 * fingerprint.mjs — what the machine was doing while the verdict was formed.
 *
 * W11 is the weak spot under every other one: nine distinct causes of flaky
 * runs are recorded, and a gate verdict inherits all of them. A verdict whose
 * answer depends on which suite ran first, or on whether the laptop slept, is
 * not a verdict — and the trouble is that it looks exactly like one.
 *
 * This is not an attempt to fix anybody's suite. It is the cheaper half that
 * nobody does: record enough about the run that a verdict can be **disqualified
 * instead of believed**, and so that two runs that disagree can be compared.
 *
 * ── The three shapes it can actually tell apart ───────────────────────────
 *
 * Measured causes, and what distinguishes each from the others:
 *
 * 1. **The host slept, or the run was starved.** One recorded run took 8h10m of
 *    wall clock against 4h20m of work. The discriminator is arithmetic: wall
 *    clock against the SUM of what ran. Nothing else in the record separates it
 *    from an ordinary slow run, and without it the failure shape is identical
 *    to two other causes.
 *
 * 2. **The machine was loaded.** Lived on 2026-11-29: two probes came back
 *    SIGTERM on Node 24 while the other three versions passed, and the question
 *    "is this a Node 24 defect?" took a separate measurement to answer — both
 *    passed alone. Load average per CPU is the number that would have said so
 *    from the record.
 *
 * 3. **A lane took wildly longer than it ever has.** Needs history, which the
 *    ledger is. A lane at ten times its own median is the shape of a cache that
 *    was cold, a database that was contended, or a suite that is now waiting on
 *    something — all of which make a verdict about the code less than it looks.
 *
 * ── What it deliberately does NOT claim ───────────────────────────────────
 *
 * The card asks for cache hits. **This framework cannot see them**: a cache
 * belongs to the repository's own build tool, and a number invented for the
 * field would be worse than an absent one. The field is absent, and this
 * paragraph is why — the same rule as `counts: null` in SG-B2.
 *
 * Two of W11's nine causes are already refused outright rather than
 * fingerprinted (SG-B4): a database that is not provably a test database, and a
 * HEAD that moved mid-run. Those are `cannot run` — the verdict is withheld
 * rather than disqualified afterwards, which is strictly better and is why they
 * are not here.
 *
 * And a fingerprint is **evidence, not a verdict about the code**. A
 * disqualified run is not a failing run: it is a run nobody should read, which
 * is the third exit code and not the second.
 *
 * ── Which shapes disqualify, and which only explain ───────────────────────
 *
 * Every reason carries `disqualifies`, and the split is what keeps this
 * adoptable rather than switched off:
 *
 *   unaccounted-time  **disqualifies** — the measurement is broken. Time passed
 *                     that no step accounts for, so every duration in the run
 *                     is meaningless and a timeout may be a lane that was given
 *                     no CPU.
 *   lane-outlier      **disqualifies** — ten times its own median over at least
 *                     five recorded runs is a lane that was waiting.
 *   loaded-machine    **explains**. A CI runner is often loaded and a run that
 *                     PASSED at load 3 is a fine run. Disqualifying those would
 *                     get the whole check turned off, which is worse than not
 *                     having it. Its job is to answer "defect or machine?" from
 *                     the record instead of from a second measurement.
 */

import { cpus, freemem, loadavg, totalmem, platform, arch } from 'node:os';

/** Everything the run can know about itself, cheaply and without a password. */
export function fingerprint({ steps = [], wallMs = null, now = Date.now } = {}) {
  const cpuCount = cpus().length || 1;
  const load = loadavg();
  // The INNERMOST measure available per step: what the child itself reported
  // when it reported anything, otherwise the caller's stopwatch. That
  // distinction is the whole of shape 1 — a caller that times its own children
  // can never see a gap, because its stopwatch and their durations are the same
  // clock around the same work. A probe caught this check measuring nothing.
  const sumMs = steps.reduce(
    (n, s) => n + (Number.isFinite(s.innerMs) ? s.innerMs : (Number.isFinite(s.ms) ? s.ms : 0)),
    0,
  );
  return {
    // The arithmetic that catches shape 1. `wallMs` is the caller's own clock
    // around the whole run; `sumMs` is what the steps reported.
    wallMs,
    sumMs,
    unaccountedMs: wallMs === null ? null : Math.max(0, wallMs - sumMs),
    // Shape 2. Per CPU, because 8 on a 10-core machine and 8 on a 2-core one
    // are different facts.
    load1: round(load[0]),
    loadPerCpu: round(load[0] / cpuCount),
    cpus: cpuCount,
    freeMemRatio: round(freemem() / (totalmem() || 1)),
    node: process.version,
    platform: `${platform()}-${arch()}`,
    at: new Date(now()).toISOString(),
  };
}

const round = (n) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : null);

/**
 * The defaults, and each one is a measurement rather than a feeling.
 *
 * `unaccountedRatio` at 0.25: the recorded sleep was 8h10m against 4h20m — a
 * ratio of 0.47 unaccounted — and an ordinary run on a busy laptop sits under
 * 0.1. `unaccountedMs` at 60 s so a short run is never disqualified for a
 * rounding error: 25% of a 200 ms run is 50 ms and means nothing.
 *
 * `loadPerCpu` at 2: the probe set went from 39 s idle to 145 s at a load
 * average of 20.75 on 10 cores — 2.1 per CPU — and the two SIGTERMs of
 * 2026-11-29 happened at 11 on 8, which is 1.4. So 2 is above what was survived
 * and below what was fatal; it is a threshold for SUSPICION, not for failure.
 */
export const DEFAULTS = {
  unaccountedRatio: 0.25,
  unaccountedMs: 60_000,
  loadPerCpu: 2,
  outlierFactor: 10,
  historyMinimum: 5,
};

/**
 * Why this run should not be believed, as a list. Empty means nothing here is
 * suspicious — which is not the same as the verdict being right.
 *
 * `history` is previous ledger lines, newest first, and may be empty: with
 * fewer than `historyMinimum` of them the outlier check says nothing rather
 * than guessing from two samples.
 */
export function suspicious(fp, { limits = DEFAULTS, history = [], steps = [] } = {}) {
  const reasons = [];
  const lim = { ...DEFAULTS, ...limits };

  if (fp.wallMs !== null && fp.unaccountedMs !== null
    && fp.unaccountedMs > lim.unaccountedMs
    && fp.unaccountedMs / fp.wallMs > lim.unaccountedRatio) {
    reasons.push({
      shape: 'unaccounted-time',
      // The measurement itself is broken: time passed that no step accounts
      // for, so the durations in this run mean nothing and a lane that timed
      // out may have been given no CPU at all.
      disqualifies: true,
      message: `${seconds(fp.unaccountedMs)} of this run's ${seconds(fp.wallMs)} is not accounted `
        + `for by any step (${Math.round((fp.unaccountedMs / fp.wallMs) * 100)}%). The host slept, `
        + 'or the run was starved of CPU. One recorded run took 8h10m of wall clock against 4h20m '
        + 'of work, and nothing else in the record told it apart from an ordinary slow run.',
    });
  }

  if (fp.loadPerCpu !== null && fp.loadPerCpu > lim.loadPerCpu) {
    reasons.push({
      shape: 'loaded-machine',
      // EXPLANATORY, not disqualifying, and the distinction is what keeps this
      // adoptable: a CI runner is often at a high load average, and a run that
      // PASSED at load 3 is a fine run. Disqualifying every loaded run would
      // get the check turned off, which is worse than not having it. What it
      // is for is the question "defect or machine?" — and the answer is in the
      // record instead of in a second measurement.
      disqualifies: false,
      message: `the load average was ${fp.load1} across ${fp.cpus} CPU(s) — ${fp.loadPerCpu} per `
        + 'CPU. A timeout under that load is the machine, not the code, and the two look identical '
        + 'in a summary: the discriminator is to run the failing part alone.',
    });
  }

  // Shape 3 needs history, and says nothing without enough of it.
  if (history.length >= lim.historyMinimum) {
    for (const step of steps) {
      if (!Number.isFinite(step.ms)) continue;
      const past = history
        .flatMap((line) => (line.steps ?? []).filter((s) => s.name === step.name))
        .map((s) => s.ms)
        .filter((n) => Number.isFinite(n) && n > 0);
      if (past.length < lim.historyMinimum) continue;
      const mid = median(past);
      if (mid > 0 && step.ms / mid > lim.outlierFactor) {
        reasons.push({
          shape: 'lane-outlier',
          disqualifies: true,
          message: `\`${step.name}\` took ${seconds(step.ms)}, against a median of `
            + `${seconds(mid)} over ${past.length} recorded runs — ${Math.round(step.ms / mid)}×. `
            + 'A lane that slow was waiting on something, and a verdict formed while waiting is '
            + 'about less than it looks.',
        });
      }
    }
  }

  return reasons;
}

/** Two runs, compared on the things that explain a disagreement. Returns the
 *  fields that differ, which is what somebody asking "why did it pass there
 *  and fail here" actually wants. */
export function compare(a, b) {
  // One side with no fingerprint at all is ONE fact, not six. The ledger has
  // lines that predate the fingerprint, and listing every field as
  // `null → value` for them buries the runs that differ for a real reason.
  if (a === null || b === null) {
    return a === b ? [] : [{ field: 'fingerprint', a: a === null ? null : 'recorded', b: b === null ? null : 'recorded' }];
  }
  const out = [];
  for (const key of ['node', 'platform', 'cpus', 'loadPerCpu', 'wallMs', 'unaccountedMs']) {
    const left = a?.[key] ?? null;
    const right = b?.[key] ?? null;
    if (left === right) continue;
    out.push({ field: key, a: left, b: right });
  }
  return out;
}

function median(xs) {
  const sorted = [...xs].sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/** A duration a person reads. The sleep shape is measured in HOURS, and
 *  `14400 s` is a number nobody converts in their head. */
function seconds(ms) {
  if (!Number.isFinite(ms)) return '?';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 90_000) return `${Math.round(ms / 100) / 10} s`;
  if (ms < 5_400_000) return `${Math.round(ms / 6000) / 10} min`;
  const h = Math.floor(ms / 3_600_000);
  return `${h}h${String(Math.round((ms - h * 3_600_000) / 60_000)).padStart(2, '0')}m`;
}

/** The ledger's previous lines, newest first. A line that is not JSON is
 *  skipped and counted rather than throwing: a truncated append should not stop
 *  a run from reporting. */
export function readLedger(text, { limit = 50 } = {}) {
  const lines = String(text ?? '').split('\n').filter((l) => l.trim() !== '');
  const out = [];
  let unreadable = 0;
  for (const line of lines.reverse()) {
    if (out.length >= limit) break;
    try {
      out.push(JSON.parse(line));
    } catch {
      unreadable += 1;
    }
  }
  return { lines: out, unreadable };
}
