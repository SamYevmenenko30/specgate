/**
 * Is the rollout working? (SG-E4)
 *
 * The pure half: ledger lines and tree counts in, one repository's row out.
 * No files, no processes — `tools/adoption-dashboard.mjs` gathers and this
 * decides.
 *
 * The card asked for "verdict distribution over the last hundred PRs", and the
 * first thing this module has to do is refuse that phrasing. **The ledger
 * records RUNS, not pull requests.** One pull request can hold a dozen runs,
 * most runs here are a developer's laptop, and 17 of this repository's first 52
 * were `--quick`, which skips the probe set and every gate that reads history.
 * A dashboard that averaged those into "85% ready" would be the assertion the
 * card's own title objects to. So:
 *
 *   A RUN IS NOT A PULL REQUEST, and the window is named in runs and dates.
 *   A QUICK RUN IS NOT A FULL RUN, and the two are never added together.
 *   NO LEDGER IS NOT A CLEAN RECORD. A repository that has never run the
 *   umbrella reports `null`, not zero — the same rule as a wave's unreadable
 *   cost and a commit whose CI never ran.
 *   WHAT A GATE COULD DO IS NOT WHAT IT HAS DONE. `doctor` says a gate is
 *   usable against a config; only the ledger says it ran. Those are two
 *   columns, labelled, and never one.
 */

/** Where a number in a row came from. Printed beside it, because a reader who
 *  cannot tell a count of files from a count of runs cannot read the table. */
export const SOURCES = Object.freeze({
  tree: 'counted from the files as they are now',
  config: 'what the gates could do against this config, having run none of them',
  ledger: 'recorded by `specgate ready`, one line per run',
  absent: 'nothing to read',
});

/** The run verdicts `ready` writes. Taken from the umbrella rather than from
 *  what this repository's own ledger happens to contain: `CANNOT VERIFY` has
 *  never appeared in 52 runs here, and a vocabulary built from observations
 *  would have no slot for it the first time a run is disqualified. */
export const RUN_VERDICTS = ['READY', 'NOT READY', 'CANNOT VERIFY'];

/** The step verdicts inside a run. */
export const STEP_VERDICTS = ['pass', 'fail', 'cannot verify'];

/**
 * The window the numbers describe, named rather than implied.
 *
 * `lines` is newest-first, as `readLedger` returns it. A window shorter than
 * what was asked for says so — "the last 100" over 52 runs is 52 runs, and
 * a reader who is not told that will compare it with a repository that has 100.
 */
export function window(lines, limit = 100) {
  const all = Array.isArray(lines) ? lines.filter((l) => l !== null && typeof l === 'object') : [];
  const taken = all.slice(0, limit);
  const dates = taken.map((l) => Date.parse(l.when ?? '')).filter((n) => !Number.isNaN(n));
  return {
    runs: taken.length,
    asked: limit,
    short: taken.length < limit,
    newest: dates.length === 0 ? null : new Date(Math.max(...dates)).toISOString(),
    oldest: dates.length === 0 ? null : new Date(Math.min(...dates)).toISOString(),
    days: dates.length < 2 ? null : round1((Math.max(...dates) - Math.min(...dates)) / 86_400_000),
    lines: taken,
  };
}

/**
 * The verdict distribution of a window — split by `quick`, never pooled.
 *
 * A `--quick` run and a full run answer different questions: the quick lane
 * list here is three tree gates out of nine, and it prints its own warning
 * saying it is not enough for a pull request. Adding them would let a
 * repository raise its ready rate by running the cheap half more often.
 */
export function verdictMix(lines) {
  if (lines === null || lines === undefined) {
    return { ledger: false, runs: null, full: null, quick: null, versions: [], disqualified: null };
  }
  const w = Array.isArray(lines) ? lines : [];
  const split = { full: blank(), quick: blank() };
  const versions = new Set();
  let disqualified = 0;
  for (const line of w) {
    if (line === null || typeof line !== 'object') continue;
    const into = line.quick === true ? split.quick : split.full;
    into.runs += 1;
    const verdict = RUN_VERDICTS.includes(line.verdict) ? line.verdict : 'unrecognised';
    into.byVerdict[verdict] = (into.byVerdict[verdict] ?? 0) + 1;
    if (typeof line.version === 'string') versions.add(line.version);
    // A run the fingerprint flagged is counted apart from its verdict: the
    // umbrella already turned a disqualified run into CANNOT VERIFY, and
    // counting it as a failure too would charge one run twice.
    if (Array.isArray(line.suspicious) && line.suspicious.length > 0) disqualified += 1;
  }
  return {
    ledger: true,
    runs: split.full.runs + split.quick.runs,
    full: split.full,
    quick: split.quick,
    versions: [...versions].sort(),
    disqualified,
  };
}

/**
 * Which lanes have actually run, and how they came out.
 *
 * This is the column the card calls "which gates are on and in which mode",
 * answered from the ledger — a lane nobody has ever run is not on, whatever
 * the config declares. Quick runs are included here and the lane's own `runs`
 * count is what says whether it was in them.
 */
export function laneMix(lines) {
  const byLane = new Map();
  for (const line of Array.isArray(lines) ? lines : []) {
    for (const step of Array.isArray(line?.steps) ? line.steps : []) {
      const name = typeof step?.name === 'string' ? step.name : null;
      if (name === null) continue;
      const lane = byLane.get(name) ?? {
        lane: name, runs: 0, pass: 0, fail: 0, cannotVerify: 0, unrecognised: 0, lastVerdict: null, ms: [],
      };
      lane.runs += 1;
      if (step.verdict === 'pass') lane.pass += 1;
      else if (step.verdict === 'fail') lane.fail += 1;
      else if (step.verdict === 'cannot verify') lane.cannotVerify += 1;
      else lane.unrecognised += 1;
      // Newest first, so the first one seen is the last one run.
      if (lane.lastVerdict === null) lane.lastVerdict = step.verdict ?? null;
      if (typeof step.ms === 'number' && step.ms >= 0) lane.ms.push(step.ms);
      byLane.set(name, lane);
    }
  }
  return [...byLane.values()].map((lane) => ({
    ...lane,
    medianMs: median(lane.ms),
    ms: undefined,
  })).sort((a, b) => b.runs - a.runs || a.lane.localeCompare(b.lane));
}

/**
 * One repository's row.
 *
 * Every group carries its own source, and a group that could not be read is
 * `null` with the reason — not a zero. `tree` and `config` describe what
 * adopting would cost; `ledger` is the only one that describes what happened.
 */
export function adoptionRow({
  name, key = null, visible = true, why = null, tree = null, gates = null, ledger = null, limit = 100,
} = {}) {
  if (!visible) {
    return {
      name, key, visible: false, why: why ?? 'not on this machine', tree: null, gates: null, runs: null,
    };
  }
  const w = ledger === null ? null : window(ledger, limit);
  const mix = verdictMix(w === null ? null : w.lines);
  return {
    name,
    key,
    visible: true,
    why: null,
    tree: tree === null ? null : {
      specs: tree.specs ?? null,
      statements: tree.statements ?? null,
      fail: tree.fail ?? null,
      warn: tree.warn ?? null,
      source: 'tree',
    },
    gates: gates === null ? null : {
      usable: gates.filter((g) => g.usable).length,
      unusable: gates.filter((g) => !g.usable).length,
      of: gates.length,
      source: 'config',
    },
    window: w === null ? null : { runs: w.runs, asked: w.asked, short: w.short, newest: w.newest, oldest: w.oldest, days: w.days },
    verdicts: mix,
    lanes: w === null ? null : laneMix(w.lines),
    adopted: mix.ledger === true && mix.runs > 0,
  };
}

/**
 * What the table cannot tell you, carried with the table.
 *
 * Not a disclaimer: these are the four questions a reader of a dashboard asks
 * next, and a dashboard that leaves them to be guessed is how a rollout gets
 * reported as working. Each line is only emitted when the data actually has
 * that shape, so this list shrinks as a rollout becomes real.
 */
export function caveats(rows) {
  const out = [];
  const seen = Array.isArray(rows) ? rows : [];
  const withLedger = seen.filter((r) => r.verdicts?.ledger === true);
  const withoutLedger = seen.filter((r) => r.visible && r.verdicts?.ledger !== true);
  if (withoutLedger.length > 0) {
    out.push(
      `${withoutLedger.length} of ${seen.filter((r) => r.visible).length} visible repositories have `
      + 'no ledger: they have never run `specgate ready`, so their rows say what adopting would '
      + 'cost and nothing about what happened. That is not a clean record, it is no record.',
    );
  }
  const quick = withLedger.filter((r) => (r.verdicts.quick?.runs ?? 0) > 0);
  if (quick.length > 0) {
    out.push(
      'a `--quick` run is not a full run — it skips the probe set and every gate that reads '
      + 'history, and prints so — so the two are counted apart here and must not be added: '
      + quick.map((r) => `${r.name} ${r.verdicts.quick.runs} quick / ${r.verdicts.full.runs} full`).join(', '),
    );
  }
  if (withLedger.length > 0) {
    out.push(
      'a RUN is not a pull request. The ledger has one line per `specgate ready`, most of them a '
      + 'developer\'s laptop; nothing here counts pull requests, and a repository running the '
      + 'umbrella in a loop would look busier rather than better.',
    );
  }
  const notVisible = seen.filter((r) => !r.visible);
  if (notVisible.length > 0) {
    out.push(
      `${notVisible.length} repositories could not be read from this host and are not in the `
      + 'numbers at all: ' + notVisible.map((r) => r.name).join(', '),
    );
  }
  return out;
}

/**
 * The newest measurement per repository, from an append-only file of them.
 *
 * The dashboard is itself a LEDGER (`docs/measurements/adoption.jsonl`) and
 * the rendered table is a view of it, for a reason that only showed up when
 * the schedule was written: a GitHub runner cannot see the repositories on
 * somebody's laptop, so a scheduled job that rewrote the whole table would
 * delete four rows every week and the trend would alternate between full and
 * empty. Appending what you measured and rendering the newest per repository
 * lets any host update its own rows, and a row nobody has refreshed goes
 * STALE rather than missing — which is the honest failure for a dashboard.
 *
 * Ties go to the later line, so re-running on one day overwrites rather than
 * duplicating.
 */
/**
 * Why a row has no ledger half, and the three answers are not the same answer
 * (SG-E8):
 *
 *   `read`      the file was there and parsed. The only one that is evidence.
 *   `absent`    this repository declares no ledger, or has no config at all —
 *               looked for, genuinely none.
 *   `invisible` a ledger IS declared and the file is not in THIS checkout.
 *               Gitignored (the default, and what this repository does), or a
 *               fresh clone, or a CI runner. It says nothing about whether the
 *               umbrella has ever run there.
 *
 * Until 2026-12-02 the tool had one word for the last two, and it was the wrong
 * one: `no ledger: a config, and the umbrella has never run here`.
 */
export const LEDGER_SEEN = ['read', 'absent', 'invisible'];

/**
 * A measurement that could not read a ledger never replaces one that did.
 *
 * MEASURED by reading the weekly workflow (SG-E8): the runner has a checkout of
 * this repository and `.specgate/` is gitignored, so it would file a line whose
 * ledger half is empty, that line would be newer, and `newestPer` prefers a
 * line WHOLE — the only row in the table with evidence of anything having
 * happened would become `— no ledger`, written by a host that was never able to
 * look.
 *
 * So the ledger half is carried forward from the newest line that actually read
 * one, with its own date and host attached, and the row goes **stale with a
 * date** rather than losing its numbers. That is the property the append-only
 * design already claims for whole rows; this is the same rule one field deeper.
 *
 * Carried only for `invisible`. An `absent` row has nothing to carry: nobody
 * has ever run the umbrella there, and saying so is the point of the table.
 */
export function carryLedger(entries, all, { key = 'key' } = {}) {
  const byKey = new Map();
  for (const line of Array.isArray(all) ? all : []) {
    if (line === null || typeof line !== 'object') continue;
    if (line.ledgerSeen !== 'read') continue;
    const at = Date.parse(line.when ?? '');
    if (Number.isNaN(at)) continue;
    const held = byKey.get(line[key]);
    if (held === undefined || Date.parse(held.when) <= at) byKey.set(line[key], line);
  }
  return (Array.isArray(entries) ? entries : []).map((entry) => {
    if (entry?.ledgerSeen !== 'invisible') return entry;
    const older = byKey.get(entry?.[key]);
    if (older === undefined) return entry;
    return {
      ...entry,
      window: older.window ?? null,
      verdicts: older.verdicts ?? null,
      lanes: older.lanes ?? null,
      carried: { when: older.when, host: older.host ?? null },
    };
  });
}

export function newestPer(lines, { key = 'key' } = {}) {
  const byKey = new Map();
  for (const line of Array.isArray(lines) ? lines : []) {
    if (line === null || typeof line !== 'object') continue;
    const id = line[key];
    if (typeof id !== 'string' || id === '') continue;
    const at = Date.parse(line.when ?? '');
    if (Number.isNaN(at)) continue;
    const held = byKey.get(id);
    if (held === undefined || Date.parse(held.when) <= at) byKey.set(id, line);
  }
  return [...byKey.values()];
}

/** How old a measurement is, in days, against a clock the caller supplies —
 *  because a module that reads the clock cannot be probed on a boundary. */
export function staleness(line, now) {
  const at = Date.parse(line?.when ?? '');
  const ref = Date.parse(now ?? '');
  if (Number.isNaN(at) || Number.isNaN(ref)) return null;
  return round1((ref - at) / 86_400_000);
}

const blank = () => ({ runs: 0, byVerdict: {} });
const round1 = (n) => Math.round(n * 10) / 10;

function median(values) {
  const xs = [...values].sort((a, b) => a - b);
  if (xs.length === 0) return null;
  const mid = Math.floor(xs.length / 2);
  return xs.length % 2 === 1 ? xs[mid] : Math.round((xs[mid - 1] + xs[mid]) / 2);
}
