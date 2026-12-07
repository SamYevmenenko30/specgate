#!/usr/bin/env node
/**
 * cost — what a gate run costs, in minutes, and in money only if you say what
 * a minute costs (SG-E5, weak spot W12).
 *
 * NOT A GATE. It judges nothing: there is no cost that is a failure, and a
 * threshold would be somebody else's budget. It exits 0 with a report, or 2
 * when it cannot measure — never 1.
 *
 * Two sources, and keeping them apart is most of the work:
 *
 *   --repo owner/name   a REAL run, through `gh`. Runner minutes summed from
 *                       every job of every workflow at one commit, with
 *                       GitHub's own billable minutes beside them and the
 *                       reason printed when those are zero. This is the only
 *                       honest answer to "what does CI cost", and it needs a
 *                       repository whose CI has actually run.
 *   (no --repo)         THIS repository's recorded runs — `.specgate/ready.jsonl`
 *                       — priced as CI would run them: one job per probe pack
 *                       plus the tree lanes. An ESTIMATE, labelled as one,
 *                       because a recorded local run is not a billable
 *                       minute: only `--repo` reads those.
 *
 * `gh` is a dependency of the first mode only, the same way `review-present`
 * depends on it: absent or unauthenticated is CANNOT RUN naming the fix, not a
 * zero.
 *
 * Usage:
 *   specgate cost [--repo owner/name] [--sha <sha>] [--event pull_request|push]
 *                 [--rate <per-minute>] [--currency EUR] [--json]
 *                 [--probes <file>] [--overhead <seconds>] [--config <f>] [--root <d>]
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXIT, say, loadConfig, ConfigError, parseArgv, ArgvError, withVersion,
  hostingOf, runnerMinutes, freeBecause, money, laneSpread, packCost, splitTotals, BUCKETS,
} from './_core.mjs';

const NAME = 'cost';

/** Codes, because a reader of a red check should not have to read this file.
 *  CS00 is the cannot-run that every gate here spells the same way. */
const CODES = {
  CS00: 'cannot run',
};

export async function cost({
  cwd = process.cwd(), configPath = null, root = null, repo = null, sha = null,
  event = 'pull_request', rate = null, currency = null, probesFile = null,
  overhead = 20, json = false,
} = {}) {
  let config;
  try {
    config = await loadConfig({ startDir: cwd, path: configPath });
  } catch (err) {
    if (err instanceof ConfigError) return cannotRun(err.message);
    throw err;
  }
  if (root !== null) config = { ...config, root: resolve(cwd, root) };

  if (repo !== null) return priceRepo({ repo, sha, event, rate, currency });
  return priceHere({ config, rate, currency, probesFile, overhead, json });
}

// ── a real run, through `gh` ────────────────────────────────────────────────

/**
 * One `gh api` call, PROJECTED.
 *
 * Both halves of this were defects found by running the command against a real
 * repository rather than a fixture:
 *
 *   A `--jq` projection, always. One page of 100 workflow runs from a busy
 *   repository is megabytes — every run carries its actor, its triggering
 *   actor, its head commit and two repository objects — and spawnSync's
 *   1 MB maxBuffer killed the call, which arrived here as `status: null`.
 *   Asking for the five fields that decide something makes the same answer
 *   about 100 times smaller.
 *   A CAPPED error. The payload is one line of JSON, so "the first line of the
 *   output" was the whole megabyte, and a refusal that prints a megabyte is
 *   not a refusal anybody reads.
 */
function gh(path, jq) {
  const args = ['api', path, '--jq', jq];
  const res = spawnSync('gh', args, { encoding: 'utf8', timeout: 120_000, maxBuffer: 64 * 1024 * 1024 });
  if (res.error !== undefined && res.error.code === 'ENOENT') {
    return { ok: false, why: '`gh` is not on PATH. Install the GitHub CLI, or run with no --repo to price this repository\'s own recorded runs.' };
  }
  const where = `\`gh api ${path.split('?')[0]}\``;
  if (res.status !== 0) {
    const text = `${res.stderr ?? ''}${res.stdout ?? ''}`.trim().replace(/\s+/g, ' ').slice(0, 200);
    return { ok: false, why: `${where} exited ${res.status}${res.signal ? ` on ${res.signal}` : ''}: ${text}` };
  }
  const out = String(res.stdout).trim();
  if (out === '') return { ok: true, data: null };
  try {
    return { ok: true, data: JSON.parse(out) };
  } catch {
    return { ok: false, why: `${where} did not answer JSON: ${out.slice(0, 200)}` };
  }
}

/** How far back the runs list reaches, named rather than implied: a commit
 *  older than this window is "not in the window", which is not the same answer
 *  as "its CI never ran". */
const WINDOW = 100;

function priceRepo({ repo, sha, event, rate, currency }) {
  if (!/^[^/\s]+\/[^/\s]+$/.test(repo)) {
    return cannotRun(`--repo wants owner/name, not ${JSON.stringify(repo)}`);
  }
  const meta = gh(`repos/${repo}`, '{visibility: .visibility, private: .private}');
  if (!meta.ok) return cannotRun(meta.why);
  const visibility = meta.data?.visibility ?? (meta.data?.private === true ? 'private' : null);

  const runsCall = gh(
    `repos/${repo}/actions/runs?event=${event}&status=completed&per_page=${WINDOW}`,
    '[.workflow_runs[] | {id, name, head_sha, run_attempt, conclusion}]',
  );
  if (!runsCall.ok) return cannotRun(runsCall.why);
  const all = Array.isArray(runsCall.data) ? runsCall.data : [];
  if (all.length === 0) {
    return cannotRun(
      `${repo} has no completed ${event} run — nothing has been measured, which is not a cost of zero`,
    );
  }
  // One COMMIT, not one run: a pull request's cost is every workflow that
  // fired for it, and nine of them fired for the commit this was measured on.
  // Pricing a single workflow is how a pipeline looks cheap.
  const head = sha ?? all[0].head_sha;
  const runs = all.filter((r) => String(r.head_sha ?? '').startsWith(head));
  if (runs.length === 0) {
    return cannotRun(
      `${repo} has no completed ${event} run at ${head} in the most recent ${WINDOW}. That is a `
      + 'window, not a verdict: an older commit\'s runs are there and this call cannot see them.',
    );
  }

  const workflows = [];
  let jobs = [];
  let billableMs = 0;
  let billableReported = 0;
  for (const run of runs) {
    const timing = gh(
      `repos/${repo}/actions/runs/${run.id}/timing`,
      '[.billable[]?.total_ms] | add // 0',
    );
    const jobsCall = gh(
      `repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`,
      '[.jobs[] | {name, conclusion, started_at, completed_at, labels}]',
    );
    if (!jobsCall.ok) return cannotRun(jobsCall.why);
    const mine = Array.isArray(jobsCall.data) ? jobsCall.data : [];
    const totals = runnerMinutes(mine);
    const billable = timing.ok && typeof timing.data === 'number' ? timing.data : null;
    if (billable !== null) { billableMs += billable; billableReported += 1; }
    workflows.push({
      name: run.name ?? '?',
      id: run.id,
      attempt: run.run_attempt ?? 1,
      conclusion: run.conclusion ?? null,
      ...totals,
      billableMinutes: billable === null ? null : round2(billable / 60_000),
    });
    jobs = jobs.concat(mine);
  }

  const totals = runnerMinutes(jobs);
  const hosting = hostingOf(
    jobs.flatMap((j) => (Array.isArray(j.labels) ? j.labels : [])),
  );
  const billableMinutes = billableReported === 0 ? null : round2(billableMs / 60_000);
  return {
    status: EXIT.OK,
    mode: 'measured',
    repo,
    head: String(head).slice(0, 8),
    event,
    visibility,
    hosting,
    workflows: workflows.sort((a, b) => b.seconds - a.seconds),
    ...totals,
    billableMinutes,
    freeBecause: billableMinutes === 0 || billableMinutes === null
      ? freeBecause({ hosting, visibility })
      : null,
    rate,
    currency,
    cost: money(totals.minutes, rate),
    findings: [],
  };
}

// ── this repository, from what it has recorded ──────────────────────────────

function priceHere({ config, rate, currency, probesFile, overhead, json }) {
  // BOTH of these are the shipped defaults (`steps: null`, `ledger: null`), so
  // an adopting repository that has not configured `ready` would have reached
  // a TypeError here rather than a verdict. A command that cannot measure says
  // so with a code.
  if (config.ready.ledger === null) {
    return cannotRun(
      'no ready.ledger in the config, so nothing records what a lane costs here. Declare one '
      + '(`ready: { ledger: \'.specgate/ready.jsonl\' }`) and run `specgate ready`, or price a '
      + 'repository whose CI has run with --repo owner/name.',
    );
  }
  const ledgerPath = join(config.root, config.ready.ledger);
  const rows = existsSync(ledgerPath)
    ? readFileSync(ledgerPath, 'utf8').split('\n').filter((l) => l.trim() !== '')
      .map((l) => { try { return JSON.parse(l); } catch { return null; } })
      .filter((r) => r !== null)
    : [];
  if (rows.length === 0) {
    return cannotRun(
      `no recorded runs in ${config.ready.ledger} — run \`specgate ready\` once. An estimate `
      + 'built from no measurement is the thing this command exists not to print.',
    );
  }

  // The LANES COME FROM THE LEDGER and their buckets from the config, which is
  // the right way round: the ledger is the record of what ran, and `steps` can
  // be `null` (meaning "every ported gate") without this having to resolve
  // that list a second time. A lane the config does not mention gets the
  // default bucket, which is `push`.
  const whenOf = new Map(
    (config.ready.steps ?? []).map((step) => [step.name ?? step.gate, step.when ?? 'push']),
  );
  const names = [];
  for (const row of rows) {
    for (const step of Array.isArray(row.steps) ? row.steps : []) {
      if (typeof step?.name === 'string' && !names.includes(step.name)) names.push(step.name);
    }
  }
  const lanes = names.map((name) => {
    const spread = laneSpread(rows, name);
    return {
      name,
      when: whenOf.get(name) ?? 'push',
      seconds: spread.last === null ? null : round2(spread.last / 1000),
      runs: spread.runs,
      minMs: spread.min,
      maxMs: spread.max,
    };
  });
  if (lanes.length === 0) {
    return cannotRun(
      `${rows.length} recorded run(s) in ${config.ready.ledger} and not one named a lane — the `
      + 'ledger is there and says nothing about cost, which is not a cost of zero',
    );
  }

  // The probe set is one job per PACK in CI, so its cost is not one lane's
  // wall clock: `--probes <file>` is a `gate-probes --json` run, and without
  // one the lane is priced as the single process it is locally, which
  // UNDERSTATES the bill by the per-job overhead times the number of packs.
  let packs = null;
  if (probesFile !== null) {
    try {
      const data = JSON.parse(readFileSync(probesFile, 'utf8'));
      packs = packCost(Array.isArray(data?.probes) ? data.probes : data, { overheadSeconds: overhead });
    } catch (err) {
      return cannotRun(`--probes ${probesFile}: ${err.message}`);
    }
  }

  let split;
  try {
    split = splitTotals(lanes);
  } catch (err) {
    return cannotRun(err.message);
  }

  // What a pull request costs if CI runs the matrix: every lane but the probe
  // one, plus one job per pack.
  const withoutProbes = lanes
    .filter((l) => l.name !== 'gate-probes' && l.when === 'push')
    .reduce((n, l) => n + (l.seconds ?? 0), 0);
  const perPr = packs === null ? null : round2((withoutProbes + packs.runnerSeconds) / 60);
  return {
    status: EXIT.OK,
    mode: 'estimate',
    ledger: config.ready.ledger,
    runs: rows.length,
    lanes,
    split,
    packs,
    perPrMinutes: perPr,
    overheadSeconds: overhead,
    rate,
    currency,
    cost: money(perPr ?? split.perPush, rate),
    json,
    findings: [],
  };
}

function cannotRun(message) {
  return { status: EXIT.CANNOT_RUN, findings: [{ code: 'CS00', message }], mode: null };
}

export function render(result, { json = false } = {}) {
  if (json) return JSON.stringify(result, null, 2);
  const lines = [];
  if (result.status === EXIT.CANNOT_RUN) {
    lines.push(`[${NAME}] ✗ ${result.findings[0].code}  CANNOT RUN — ${result.findings[0].message}`);
    return withVersion(lines);
  }
  const unit = result.currency === null || result.currency === undefined ? '' : ` ${result.currency}`;
  if (result.mode === 'measured') {
    for (const w of result.workflows) {
      lines.push(
        `[${NAME}]   ${w.name.padEnd(22)} ${String(w.minutes).padStart(8)} min  `
        + `${String(w.jobs).padStart(3)} job(s)`
        + (w.unknown > 0 ? `  ${w.unknown} unreadable` : '')
        + (w.clamped > 0 ? `  ${w.clamped} under a second` : ''),
      );
    }
    lines.push(
      `[${NAME}] ✓ ${result.minutes} runner-minute(s) at ${result.repo} ${result.head} `
      + `(${result.event}), ${result.jobs} job(s) in ${result.workflows.length} workflow(s)`
      + (result.complete ? '' : ` — ${result.unknown} job(s) UNREADABLE, so this is a floor`),
    );
    if (result.billableMinutes === null) {
      lines.push(`[${NAME}]   note: GitHub reported no billable minutes for these runs`);
    } else {
      lines.push(`[${NAME}]   GitHub bills ${result.billableMinutes} minute(s)`);
    }
    if (result.freeBecause !== null) {
      lines.push(`[${NAME}]   note: that zero is not free — ${result.freeBecause}`);
    }
    lines.push(
      `[${NAME}]   note: runners are ${result.hosting ?? 'of an unknown kind — the jobs carried no labels'}`
      + (result.visibility === null ? '' : `, the repository is ${result.visibility}`),
    );
  } else {
    for (const lane of result.lanes) {
      const ms = lane.seconds === null ? 'no run on record' : `${lane.seconds} s`;
      lines.push(
        `[${NAME}]   ${lane.name.padEnd(24)} ${String(ms).padStart(16)}  ${lane.when}`
        + (lane.runs > 1 && lane.minMs !== null
          ? `  (${lane.runs} runs: ${round2(lane.minMs / 1000)}–${round2(lane.maxMs / 1000)} s)` : ''),
      );
    }
    if (result.packs !== null) {
      lines.push(
        `[${NAME}]   ${'gate-probes, as CI runs it'.padEnd(24)} `
        + `${String(`${result.packs.runnerMinutes} min`).padStart(16)}  `
        + `${result.packs.jobs} job(s), ${result.packs.probes} probe(s), `
        + `${result.packs.overheadSeconds} s overhead each`,
      );
      lines.push(
        `[${NAME}]   dearest pack: ${result.packs.packs[0].pack} at `
        + `${result.packs.packs[0].seconds} s — the WALL clock is about `
        + `${result.packs.wallSeconds} s, the BILL is the sum`,
      );
    }
    const money2 = result.cost === null ? '' : ` ≈ ${result.cost}${unit}`;
    lines.push(
      `[${NAME}] ✓ ESTIMATE: ${result.perPrMinutes ?? result.split.perPush} runner-minute(s) per `
      + `pull request${money2}, from ${result.runs} recorded run(s) in ${result.ledger}`,
    );
    for (const bucket of BUCKETS) {
      const b = result.split[bucket];
      if (b.lanes.length === 0) continue;
      lines.push(
        `[${NAME}]   ${bucket.padEnd(8)} ${String(b.minutes).padStart(7)} min  `
        + `${b.lanes.length} lane(s)${b.unknown > 0 ? `, ${b.unknown} never recorded` : ''}`,
      );
    }
    if (result.rate === null) {
      lines.push(
        `[${NAME}]   note: no --rate, so no money. A minute of a hosted runner has a published `
        + 'price and a minute of your own cluster does not — an unpriced minute is a minute',
      );
    }
    if (result.packs === null) {
      lines.push(
        `[${NAME}]   note: the probe lane is priced as the ONE local process it is here. CI runs `
        + 'one job per pack, so this understates it by the per-job overhead times the number of '
        + 'packs — pass --probes <a gate-probes --json run> for that number',
      );
    }
    lines.push(
      `[${NAME}]   note: an ESTIMATE, not a measurement: this repository has no remote and its `
      + 'workflows have never run. --repo owner/name prices one whose CI has',
    );
  }
  return withVersion(lines);
}

const round2 = (n) => Math.round(n * 100) / 100;

function isMain() {
  if (process.argv[1] === undefined) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

export const ARGV = {
  flags: ['json'],
  options: ['config', 'root', 'repo', 'sha', 'event', 'rate', 'currency', 'probes', 'overhead'],
};

export function optionsFrom(parsed) {
  return {
    configPath: parsed.options.config ?? null,
    root: parsed.options.root ?? null,
    repo: parsed.options.repo ?? null,
    sha: parsed.options.sha ?? null,
    event: parsed.options.event ?? 'pull_request',
    rate: parsed.options.rate === undefined ? null : Number(parsed.options.rate),
    currency: parsed.options.currency ?? null,
    probesFile: parsed.options.probes ?? null,
    overhead: parsed.options.overhead === undefined ? 20 : Number(parsed.options.overhead),
    json: parsed.flags.json === true,
  };
}

export { CODES };

if (isMain()) {
  let argv;
  try {
    argv = parseArgv(process.argv.slice(2), ARGV);
  } catch (err) {
    if (!(err instanceof ArgvError)) throw err;
    process.stderr.write(`[${NAME}] ✗ CS00  CANNOT RUN — ${err.message}\n`);
    process.exit(EXIT.CANNOT_RUN);
  }
  const result = await cost(optionsFrom(argv));
  say(`${render(result, { json: argv.flags.json === true })}\n`, result.status);
}
