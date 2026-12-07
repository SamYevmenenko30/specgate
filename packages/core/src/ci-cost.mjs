/**
 * What a gate run costs (SG-E5, weak spot W12).
 *
 * The pure half: durations in, minutes out. No processes, no `gh`, no clock —
 * the command in `packages/gates/cost.mjs` fetches and this decides.
 *
 * Three rules hold the whole file up, and each came out of a measurement
 * rather than a preference:
 *
 *   MINUTES ARE MEASURED, MONEY IS SUPPLIED. A minute of a GitHub-hosted
 *   runner has a published price; a minute of somebody's own Kubernetes node
 *   does not, and the two were measured four hours apart on 2026-12-01 in two
 *   real repositories. So nothing here invents a rate: with no `--rate` the
 *   answer is minutes, and the money is `null`. An unpriced minute is a
 *   minute, not a guess — the same rule as a wave's unreadable cost.
 *
 *   BILLABLE ZERO IS NOT FREE. GitHub's own timing endpoint answered
 *   `"billable": {}` for a private repository whose CI is the most expensive
 *   thing in it, because its runners are self-hosted, and `total_ms: 0` for a
 *   public one, because public repositories are free. Printing €0 in either
 *   case would be a confident wrong answer, so a zero is classified and the
 *   reason is carried with it.
 *
 *   A SINGLE TIMING IS A LIE UNDER LOAD. SG-B5 measured the same probe set on
 *   the same tree four times within an hour: 39 s, 76 s, 122 s, 145 s, with
 *   nothing different but the load average. So a lane's cost is reported as
 *   the last run AND the spread across every recorded run, never as one
 *   number.
 */

/**
 * The runner label families GitHub hosts and charges for. A label outside this
 * list is somebody's own machine — `acme-ci-docker`, measured — and the
 * bill for it is not GitHub's.
 *
 * Prefixes rather than an exhaustive list: the hosted images are versioned
 * (`ubuntu-22.04`, `ubuntu-latest`, `macos-14`, `windows-2022`) and new sizes
 * appear as `ubuntu-latest-4-cores`. A list of exact names would classify next
 * year's image as self-hosted and quietly stop pricing it.
 */
export const HOSTED_PREFIXES = ['ubuntu', 'windows', 'macos'];

/** `self-hosted` is a label GitHub itself requires on a self-hosted runner,
 *  but only by convention in most setups — the measured ones carried neither
 *  it nor a hosted prefix. So the test is the prefix, and this list only makes
 *  an explicit claim explicit. */
export const SELF_HOSTED_LABELS = ['self-hosted'];

/**
 * Who owns the machine a job ran on, from its labels.
 *
 * `null` when the labels say nothing — a job GitHub reported without them, or
 * an older run. `null` is not "hosted": a default of hosted would price
 * somebody's own cluster at GitHub's rate and hand them a number that is wrong
 * in both directions at once.
 */
export function hostingOf(labels) {
  if (!Array.isArray(labels) || labels.length === 0) return null;
  const names = labels.filter((l) => typeof l === 'string').map((l) => l.toLowerCase());
  if (names.length === 0) return null;
  if (names.some((n) => SELF_HOSTED_LABELS.includes(n))) return 'self-hosted';
  if (names.some((n) => HOSTED_PREFIXES.some((p) => n === p || n.startsWith(`${p}-`)))) {
    return 'github-hosted';
  }
  return 'self-hosted';
}

/**
 * One job's seconds, or `null` when they cannot be read.
 *
 * `null` and not 0, for the reason the whole file exists: a job whose duration
 * nobody can read is an unknown cost, and a zero would make the total smaller
 * than the truth while looking like an answer.
 *
 * A job that was SKIPPED is 0 and not unknown — it ran nowhere and cost
 * nothing, which is a fact rather than a gap.
 *
 * A NEGATIVE duration is clamped to 0 and counted as clamped. Measured, not
 * imagined: `main-e2e-alert` in run 46494106483 of one real repository reports
 * `completed_at` one second BEFORE `started_at`. Two timestamps rounded to the
 * second on two machines; the honest reading is "under a second", and a
 * negative number in a sum of costs is worse than useless.
 */
export function jobSeconds(job) {
  if (job === null || typeof job !== 'object') return null;
  if (job.conclusion === 'skipped') return 0;
  const started = Date.parse(job.started_at ?? '');
  const finished = Date.parse(job.completed_at ?? '');
  if (Number.isNaN(started) || Number.isNaN(finished)) return null;
  return Math.round((finished - started) / 1000);
}

/**
 * Runner minutes for a set of jobs: what somebody paid for, whoever that is.
 *
 * The sum of per-job durations and NOT the run's wall clock, and the
 * difference is the whole point of the number. One measured run: eight jobs,
 * 3 325 s of job time, 330 s of wall clock. A reader shown the wall clock
 * concludes the pipeline is cheap; the machines were busy for ten times that,
 * and on self-hosted runners that is ten times the nodes.
 */
export function runnerMinutes(jobs) {
  const list = Array.isArray(jobs) ? jobs : [];
  let seconds = 0;
  let unknown = 0;
  let clamped = 0;
  let skipped = 0;
  for (const job of list) {
    const s = jobSeconds(job);
    if (s === null) { unknown += 1; continue; }
    if (job?.conclusion === 'skipped') { skipped += 1; continue; }
    if (s < 0) { clamped += 1; continue; }
    seconds += s;
  }
  return {
    jobs: list.length,
    seconds,
    minutes: round2(seconds / 60),
    unknown,
    clamped,
    skipped,
    // What the number is NOT, said here rather than in the renderer: a reader
    // who takes a total with unknowns in it as the total has been misled by
    // the shape of the output, not by the arithmetic.
    complete: unknown === 0,
  };
}

/**
 * Why GitHub's billable minutes are zero, when they are.
 *
 * Both answers were measured on 2026-12-01, and they are the two halves of the
 * card this file belongs to:
 *
 *   a private repository on SELF-HOSTED runners → `"billable": {}`. GitHub
 *   charges nothing and the bill is the cluster, which is real money nobody
 *   can read from this API.
 *   a PUBLIC repository on hosted runners → `total_ms: 0` per job. Free, and
 *   actually free.
 *
 * `null` means the zero is unexplained, which is itself worth printing: an
 * unexplained zero is the one a reader will quote.
 */
export function freeBecause({ hosting = null, visibility = null } = {}) {
  if (hosting === 'self-hosted') {
    return 'the runners are self-hosted — GitHub bills nothing and the bill is whatever those '
      + 'machines cost you, which this API cannot see';
  }
  if (visibility === 'public') {
    return 'the repository is public, and GitHub Actions is free for public repositories';
  }
  return null;
}

/** Money, or `null`. A rate of 0 is a rate; a missing rate is not a rate of
 *  0, and this is the one place that distinction decides an output. */
export function money(minutes, rate) {
  if (rate === null || rate === undefined) return null;
  if (typeof rate !== 'number' || Number.isNaN(rate) || rate < 0) return null;
  if (typeof minutes !== 'number' || Number.isNaN(minutes)) return null;
  return round2(minutes * rate);
}

/** The three buckets a lane can run in. `push` is the default everywhere,
 *  because a lane whose bucket nobody declared should run MORE often rather
 *  than less — a cost default that silently stops checking is the wrong way
 *  round. */
export const BUCKETS = ['push', 'merge', 'demand'];

/**
 * The split, totalled: what every push costs, what the merge point adds, what
 * nobody pays for until they ask.
 *
 * Takes lanes of `{ name, seconds, when }`. A lane with no `when` is `push`,
 * and a lane with a `when` outside the vocabulary is refused rather than
 * bucketed — a typo that reads as "on demand" would take a gate out of CI and
 * look like a saving.
 */
export function splitTotals(lanes) {
  const totals = {};
  for (const bucket of BUCKETS) totals[bucket] = { lanes: [], seconds: 0, minutes: 0 };
  for (const lane of Array.isArray(lanes) ? lanes : []) {
    const when = lane?.when ?? 'push';
    if (!BUCKETS.includes(when)) {
      throw new CostError(
        `lane '${lane?.name ?? '?'}' declares when: ${JSON.stringify(when)} — one of `
        + `${BUCKETS.join(', ')}. A bucket nobody recognises would quietly stop running the lane.`,
      );
    }
    const seconds = typeof lane?.seconds === 'number' && lane.seconds >= 0 ? lane.seconds : null;
    totals[when].lanes.push({ name: lane?.name ?? '?', seconds });
    if (seconds !== null) totals[when].seconds += seconds;
  }
  for (const bucket of BUCKETS) {
    totals[bucket].minutes = round2(totals[bucket].seconds / 60);
    totals[bucket].unknown = totals[bucket].lanes.filter((l) => l.seconds === null).length;
  }
  // What a pull request pays, which is the number the README carries: the push
  // bucket, every push of it. The merge bucket is paid once, by whoever merges.
  totals.perPush = totals.push.minutes;
  totals.perMerge = round2(totals.push.minutes + totals.merge.minutes);
  return totals;
}

/**
 * One lane's cost across every recorded run: the last one, and the spread.
 *
 * Both, always, and never an average. The mean of 39, 76, 122 and 145 is 95,
 * and 95 is a number that happened on none of those runs — it describes a
 * machine nobody has. The last run is what this machine does now; the spread
 * is what the lane can do to somebody else's.
 */
export function laneSpread(rows, name) {
  const times = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    for (const step of Array.isArray(row?.steps) ? row.steps : []) {
      if (step?.name !== name) continue;
      if (typeof step.ms !== 'number' || Number.isNaN(step.ms) || step.ms < 0) continue;
      times.push({ ms: step.ms, when: row.when ?? null, verdict: step.verdict ?? null });
    }
  }
  if (times.length === 0) return { name, runs: 0, last: null, min: null, max: null };
  return {
    name,
    runs: times.length,
    last: times[times.length - 1].ms,
    min: Math.min(...times.map((t) => t.ms)),
    max: Math.max(...times.map((t) => t.ms)),
  };
}

/**
 * Per-pack cost from one probe run's `--json`, which is the only place the
 * number lives: the packs are what CI runs as separate jobs, so the per-pack
 * table IS the per-job table, plus one checkout each.
 *
 * `overheadSeconds` is the part this repository cannot measure, because its
 * workflows have never run (no remote): a job's checkout, Node setup and
 * teardown. The default is measured from two real repositories' cheapest jobs
 * — 15 s for a trivial gate job on a warm self-hosted runner, 32 s for the
 * same shape on GitHub-hosted ubuntu — and it is an INPUT, named as one, not a
 * constant hidden in an estimate.
 */
export function packCost(probes, { overheadSeconds = 20 } = {}) {
  const byPack = new Map();
  for (const p of Array.isArray(probes) ? probes : []) {
    // The PACK and not the group: CI runs one job per pack, and four groups
    // share two jobs (`guards`, `per-case` and `causes` are red-check's,
    // `contract` is doctor's). Grouping by group billed 28 jobs against a
    // matrix of 25 — measured, which is why the runner now carries both.
    const pack = p?.pack ?? p?.gate ?? null;
    if (pack === null) continue;
    const entry = byPack.get(pack) ?? { pack, probes: 0, ms: 0 };
    entry.probes += 1;
    if (typeof p.ms === 'number' && p.ms >= 0) entry.ms += p.ms;
    byPack.set(pack, entry);
  }
  const packs = [...byPack.values()]
    .map((e) => ({ ...e, seconds: round2(e.ms / 1000), each: Math.round(e.ms / e.probes) }))
    .sort((a, b) => b.ms - a.ms);
  const probeSeconds = round2(packs.reduce((n, p) => n + p.seconds, 0));
  const overhead = packs.length * overheadSeconds;
  return {
    packs,
    probes: packs.reduce((n, p) => n + p.probes, 0),
    probeSeconds,
    overheadSeconds,
    // One job per pack, which is what `.github/workflows/ci.yml` declares. The
    // wall clock is the slowest pack; the BILL is the sum, and a matrix makes
    // those two numbers diverge as far as the number of jobs.
    jobs: packs.length,
    runnerSeconds: round2(probeSeconds + overhead),
    runnerMinutes: round2((probeSeconds + overhead) / 60),
    wallSeconds: packs.length === 0 ? 0 : round2(packs[0].seconds + overheadSeconds),
  };
}

export class CostError extends Error {}

const round2 = (n) => Math.round(n * 100) / 100;
