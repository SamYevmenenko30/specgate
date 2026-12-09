/**
 * Probes over the probe set.
 *
 * Every other group here plants a defect in a repository and asserts that a
 * gate reports it. This group asks the question one level up, which is weak
 * spot **W6**: is there a probe for each thing a gate claims to refuse, and
 * does each probe rest on something more than an exit code?
 *
 * W6 has already been right twice about this set:
 *
 *   - three symlink probes claimed to cover a main-guard defect that silently
 *     disabled six of seven gates in a source repository, and did not: they put
 *     the WORKING DIRECTORY at its `/var` spelling and ran the gate by its real
 *     path, where the naive string compare is **true**. All three passed with
 *     the bug deliberately re-introduced.
 *   - a skills check could not be made to fail by hand, because the skill said
 *     the same thing a second way. That is why `each-check-refuses-its-own-
 *     defect` exists, and it is the only place in this set where "has been
 *     observed to refuse something" is a machine fact rather than a habit.
 *
 * What this group can check is **coverage and shape**. What it cannot check is
 * whether a probe would fail if its gate broke — that needs mutation, which is
 * discipline here and is stated as such rather than implied. The one thing that
 * keeps it honest is that a gap here is a gap in the one file a reader checks.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { allGroups } from './groups.mjs';
import { declaredCodes } from '../release-check.mjs';
import {
  ProbeFailure, scratch, gitScratch, runCli, runGate, assertStatus, assertOut, assertNotOut,
} from './_harness.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const GATES = resolve(HERE, '..');
const ROOT = resolve(GATES, '..', '..');

/** Gate files, excluding the one-line hop into core. */
function gateFiles() {
  return readdirSync(GATES)
    .filter((f) => f.endsWith('.mjs') && f !== '_core.mjs')
    .map((f) => ({ gate: f.replace(/\.mjs$/, ''), source: readFileSync(join(GATES, f), 'utf8') }));
}

function probeSources() {
  return readdirSync(join(GATES, 'probes'))
    .filter((f) => f.endsWith('.mjs'))
    .map((f) => ({ file: f, source: readFileSync(join(GATES, 'probes', f), 'utf8') }));
}

/**
 * Does this probe body assert a NON-ZERO exit status anywhere?
 *
 * The second argument of `assertStatus`, found by balancing parentheses rather
 * than by a regex — `assertStatus(runGate(s.dir, 'x'), 1, …)` has a comma
 * inside its first argument, and a `[^,]+` pattern stops there and sees
 * nothing. Measured, by planting exactly that probe: the check passed.
 */
function assertsNonZero(body) {
  const CALL = 'assertStatus(';
  for (let at = body.indexOf(CALL); at !== -1; at = body.indexOf(CALL, at + 1)) {
    let depth = 0;
    for (let i = at + CALL.length - 1; i < body.length; i += 1) {
      const ch = body[i];
      if (ch === '(' || ch === '[' || ch === '{') depth += 1;
      else if (ch === ')' || ch === ']' || ch === '}') {
        depth -= 1;
        if (depth === 0) break;            // the call closed with one argument
      } else if (ch === ',' && depth === 1) {
        const rest = body.slice(i + 1).trimStart();
        const m = /^(\d+)/.exec(rest);
        if (m === null) break;             // not a literal status: nothing to read
        if (m[1] !== '0') return true;
        break;
      }
    }
  }
  return false;
}

/** The same shape anywhere in a probe's text, quoted or not. */
const codesAsserted = (source) => new Set([...source.matchAll(/\b([A-Z]{2}\d\d)\b/g)].map((m) => m[1]));

export const probes = [
  {
    id: 'every-refusal-has-a-probe',
    name: 'a code a gate declares, that no probe names, is a refusal nobody has seen happen',
    run() {
      const asserted = new Set();
      for (const { source } of probeSources()) {
        for (const code of codesAsserted(source)) asserted.add(code);
      }
      // The CENSUS, not this directory: a code printed from a core reduction
      // and named nowhere else was invisible to this check, which is W6
      // happening to the probe that exists to catch W6. Four of 144 were —
      // `WV03`, `WV04`, `WV07`, `WV08`, all from `core/src/wave.mjs` — and all
      // four turned out to be probed anyway, which is luck. The ledger and this
      // check read ONE function now, so they cannot disagree about what the
      // vocabulary is (SG-E3).
      const census = declaredCodes();
      const gaps = [];
      for (const { code, gate, from } of census.codes) {
        if (!asserted.has(code)) gaps.push(`${gate} ${code}${from === 'gate' ? '' : ` (from core/src/${from})`}`);
      }
      for (const { code, from } of census.orphans) {
        gaps.push(`${code} (printed from core/src/${from}, and no gate claims the prefix)`);
      }
      if (gaps.length > 0) {
        throw new ProbeFailure(
          `${gaps.length} refusal(s) no probe names: ${gaps.join(', ')}.\n` +
          'Codes are stable and probes assert on them (docs/gates.md), so a code with no probe is ' +
          'a refusal that has never been observed to happen — which is W6 with a number on it. ' +
          'Assert the code, from --json where the renderer does not print it.',
        );
      }
    },
  },
  {
    id: 'every-pack-has-a-baseline',
    name: 'a set made only of planted defects is passed by a gate that fails everything',
    run() {
      // Declared with a flag rather than guessed from an id: the guess wanted
      // the word "baseline" in the id, and the `guards` pack's baseline is
      // honestly called `a-correct-service-passes-and-is-named`. A check that
      // demands a naming convention teaches people to rename probes rather than
      // to write one.
      const exempt = new Set(['package', 'skills', 'coverage', 'test-files', 'test-cases']);
      for (const group of allGroups()) {
        if (exempt.has(group.gate)) continue;
        // The FLAG and not the id: with `|| p.id === 'baseline'` as a fallback
        // the flag was decoration, and removing it from a pack left this check
        // passing — measured, by planting exactly that.
        const has = group.probes.some((p) => p.baseline === true);
        if (!has) {
          throw new ProbeFailure(
            `the '${group.gate}' pack declares no baseline. A gate that fails EVERYTHING passes ` +
            'a probe set made only of planted defects, so one probe in each pack is an unmodified ' +
            `tree that must pass — mark it \`baseline: true\`. Its ids: ` +
            `${group.probes.map((p) => p.id).join(', ')}`,
          );
        }
      }
    },
  },
  {
    id: 'no-probe-rests-on-an-exit-code-alone',
    name: 'a gate that died on an unresolved import also exits non-zero',
    run() {
      // The harness's own rule, checked rather than trusted — and in its precise
      // form, which took one measurement to find: the reasoning is that **a
      // gate that died on an unresolved import also exits NON-ZERO**. A probe
      // asserting a non-zero status must therefore assert something else too.
      // A probe asserting ZERO needs nothing extra: a crash cannot produce a
      // zero. My first version flagged five probes, three of them for asserting
      // that a gate passed, which is not the defect this rule is about.
      const TEXTUAL = /assertOut|assertNotOut|\.out\b|JSON\.parse|parsed\.|\.includes\(|existsSync|readFileSync|readdirSync/;
      const offenders = [];
      // `run.toString()` and not the file's text: splitting the source on a
      // formatting shape missed a probe written slightly differently —
      // measured, by planting one. The function is what runs, so the function
      // is what to read.
      for (const group of allGroups()) {
        if (group.gate === 'coverage') continue;
        for (const probe of group.probes) {
          const body = String(probe.run);
          if (!assertsNonZero(body)) continue;
          if (TEXTUAL.test(body)) continue;
          offenders.push(`${group.gate} :: ${probe.id}`);
        }
      }
      if (offenders.length > 0) {
        throw new ProbeFailure(
          `${offenders.length} probe(s) assert only an exit code: ${offenders.join(', ')}.\n` +
          'A gate that died on an unresolved import also exits non-zero, so a status alone cannot ' +
          'tell a working gate from a broken one. Assert the text the gate prints, or its --json.',
        );
      }
    },
  },
  {
    id: 'every-pack-runs-in-ci',
    name: 'a pack missing from the matrix is a pack that runs nowhere but here',
    run() {
      // The same drift as the gate table against the CLI, one layer out: the
      // matrix is a list of names in YAML, and adding a pack without touching
      // it would leave the new pack running on a laptop only. Reads this
      // repository's own workflow, like `the-gate-table-agrees-with-the-cli`
      // reads its own gate table — the probe set runs from a checkout.
      const ci = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8');
      const at = ci.indexOf('        pack:');
      if (at === -1) {
        throw new ProbeFailure(
          'no `pack:` matrix in .github/workflows/ci.yml — the packs then run as one step, and a ' +
          'red check says "the probe set is red" instead of naming the gate',
        );
      }
      const block = ci.slice(at, ci.indexOf('    uses:', at));
      const listed = [...block.matchAll(/^\s+- ([a-z-]+)$/gm)].map((m) => m[1]);
      const packs = [...new Set(allGroups().map((g) => g.for ?? g.gate))];
      const missing = packs.filter((x) => !listed.includes(x));
      const stale = listed.filter((x) => !packs.includes(x));
      if (missing.length > 0 || stale.length > 0) {
        throw new ProbeFailure(
          (missing.length > 0 ? `${missing.join(', ')} ${missing.length > 1 ? 'are' : 'is'} a pack CI never runs. ` : '') +
          (stale.length > 0 ? `${stale.join(', ')} is in the matrix and is not a pack — \`--gate\` exits 2 on it. ` : '') +
          `Matrix: ${listed.join(' ')}. Packs: ${packs.join(' ')}`,
        );
      }
    },
  },
  {
    id: 'every-push-lane-runs-in-ci',
    name: 'a lane this repository declares for every push, that no workflow runs, runs on a laptop and nowhere else',
    async run() {
      // The sibling of the probe above, and it found three on its first run
      // (SG-E5): `arch-check`, `merge-check` and the demo corpus were declared
      // lanes of `ready` and were in NO workflow. `npm run verify` was green,
      // CI was green, and three of the nine things this repository says it
      // requires were checked only by whoever happened to run the umbrella.
      //
      // Keyed on the lane's BUCKET (`ready.steps[].when`, SG-E5): a lane
      // declared `merge` or `demand` is not expected in a push-triggered
      // caller, which is the whole point of declaring it.
      const { loadConfig } = await import('../_core.mjs');
      const config = await loadConfig({ startDir: ROOT });
      const dir = join(ROOT, '.github/workflows');
      const inCi = new Set();
      for (const file of readdirSync(dir).filter((f) => f.endsWith('.yml'))) {
        const text = readFileSync(join(dir, file), 'utf8');
        // A reusable workflow declares no trigger of its own, so the gates it
        // names are run by whoever calls it and not by it.
        if (text.includes('workflow_call')) continue;
        if (!/^on:/m.test(text)) continue;
        for (const m of text.matchAll(/gates:\s*'([^']+)'/g)) {
          for (const gate of m[1].trim().split(/\s+/)) inCi.add(gate);
        }
      }
      if (inCi.size === 0) {
        throw new ProbeFailure(
          `no \`gates: '…'\` input in any triggered workflow in ${dir} — either the callers are `
          + 'gone or their shape changed, and either way this check would pass every lane',
        );
      }
      const unrun = (steps, run) => (steps ?? [])
        .filter((s) => s.gate !== undefined && (s.when ?? 'push') === 'push')
        .map((s) => s.gate)
        .filter((gate) => !run.has(gate));
      const missing = unrun(config.ready.steps, inCi);
      if (missing.length > 0) {
        throw new ProbeFailure(
          `${missing.join(', ')} ${missing.length > 1 ? 'are lanes' : 'is a lane'} this repository `
          + 'declares for every push and no workflow runs. A declared lane that only runs locally '
          + `is a gate nobody is held to. In CI: ${[...inCi].sort().join(' ')}`,
        );
      }
      // AND THE BUCKET, on a fixture, because this repository declares every
      // lane `push` — so the `when` filter above has a condition it can never
      // make false here, and a mutation of it survives. The two cases that
      // make the filter mean anything:
      const none = new Set();
      if (unrun([{ gate: 'board', when: 'merge' }], none).length !== 0) {
        throw new ProbeFailure(
          'a lane declared `merge` was reported as missing from the push workflows. Declaring a '
          + 'bucket is how a repository says where a lane runs, and this check would then refuse '
          + 'the declaration it exists to read.',
        );
      }
      if (unrun([{ gate: 'board', when: 'push' }], none).length !== 1) {
        throw new ProbeFailure(
          'a lane declared `push` and absent from every workflow was NOT reported — the filter '
          + 'reads the bucket and nothing else, so it would pass every lane',
        );
      }
      // The `run:` lanes cannot be checked this way and that is said rather
      // than silently skipped: a command step is a shell line, and a workflow
      // job running the same command is not recognisable as the same lane. The
      // demo corpus is one, and it has a job of its own in ci.yml.
    },
  },

  // ── SG-1 S3–S6: running one probe by name ───────────────────────────────
  //
  // Written BEFORE the feature, as phase 2 of the flow, and proven red by hand
  // because this repository cannot run its own red-check (SG-1 Q1). What they
  // found while being written is in the card: `--only` already existed in the
  // runner, was never exposed through the CLI, and a `--only` nobody matched
  // ran zero probes and exited 0 — a green verdict over nothing, which is the
  // shape the comment four lines above it says the runner refuses.
  {
    id: 'one-probe-can-be-selected-by-name',
    name: 'SG-1 S3, S4: the filter picks that probe and no others, across packs or inside one',
    async run() {
      // SELECTION, not execution, and the separation is the point. The first
      // version of this probe called `runProbes` — which, with no filter yet,
      // ran the whole set INCLUDING ITSELF. A probe that runs 358 probes
      // recursively is a bad probe even when it is green, and it was how both
      // earlier versions died: one by timeout, one by hanging.
      //
      // So the runner gained `selectProbes`: which probes a filter picks,
      // answered without running one. That is also the shape every probe here
      // wants, and the only reason it did not exist is that nothing had asked.
      // `groups.mjs`, not `run.mjs`: importing the runner from a probe
      // deadlocks when the runner is the entry point (exit 13, an unsettled
      // top-level await). Green through the CLI and dead run directly — only
      // the Node matrix saw it.
      const { selectProbes } = await import('./groups.mjs');
      const one = selectProbes({ probe: 'a-gate-with-no-pack-is-not-ported' });
      if (one.length !== 1 || one[0].probe.id !== 'a-gate-with-no-pack-is-not-ported') {
        throw new ProbeFailure(
          `naming one probe selected ${one.length}. A filter that widens to the set is worse than `
          + 'no filter: the answer looks like an answer to the question that was asked.',
        );
      }
      // An id several packs share: all of them, because the statement says "in
      // whichever pack it lives".
      const many = selectProbes({ probe: 'baseline' });
      if (many.length < 5) {
        throw new ProbeFailure(
          `'baseline' is an id most packs use, and only ${many.length} were selected — the filter `
          + 'is scoped to one pack where the statement says it is not.',
        );
      }
      // And the INTERSECTION with a pack, not the union. `contract` rather than
      // `coverage`: this pack has no probe called `baseline` — it is one of the
      // five exempt from needing one — and the first version of this probe
      // assumed otherwise, which the implementation then reported as "no probe
      // has that id in that pack". A fixture error, found by running it.
      const both = selectProbes({ gate: 'contract', probe: 'baseline' });
      if (both.length !== 1 || both[0].group.gate !== 'contract') {
        throw new ProbeFailure(
          `--gate and --probe must intersect: got ${both.length} from `
          + `${[...new Set(both.map((x) => x.group.gate))].join(', ')}`,
        );
      }
      // Exact, not a substring: a filter that matched prefixes would make
      // `--probe baseline` and `--probe base` different questions with the
      // same answer, and nobody could tell which they had asked.
      if (selectProbes({ probe: 'baselin' }).length !== 0) {
        throw new ProbeFailure('the id match must be exact, or no two ids are distinguishable');
      }
    },
  },
  {
    id: 'a-probe-id-nobody-matches-is-cannot-run',
    name: 'SG-1 S5: MEASURED — a filter nobody matched ran zero probes and exited 0',
    run() {
      const s = scratch({ config: { ticketPrefixes: ['DEMO'] } });
      try {
        // Bounded by construction: an id nothing matches runs nothing at all.
        const res = runCli(s.dir, ['gate-probes', '--probe', 'zzz-nothing-matches-this']);
        assertStatus(res, 2, 'a probe id nothing matches');
        assertOut(res, 'no probe', 'said plainly');
        assertNotOut(res, 'every planted defect reported', 'and it must NOT read as a green run');
        if (/✓ 0 probe/.test(res.out)) {
          throw new ProbeFailure(
            'it printed `✓ 0 probe(s), every planted defect reported` — a green verdict over '
            + 'nothing. The runner already refuses exactly this for `--gate`, four lines above '
            + 'where `--only` did it.',
          );
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-narrowed-run-says-it-is-narrowed',
    name: 'SG-1 S6: a subset\'s green must not read as the set\'s green',
    run() {
      const s = scratch({ config: { ticketPrefixes: ['DEMO'] } });
      try {
        // Also bounded: one probe, named, and it is a pure-function one.
        const res = runCli(s.dir, ['gate-probes', '--probe', 'a-gate-with-no-pack-is-not-ported']);
        assertStatus(res, 0, 'a one-probe run');
        if (!/of \d+/.test(res.out)) {
          throw new ProbeFailure(
            'the summary does not say how many of the whole set ran. "1 probe(s), every planted '
            + 'defect reported" is true and reads like the set passing — which is the one thing a '
            + `probe summary must never do:\n${res.out.slice(-200)}`,
          );
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'no-probe-imports-the-runner',
    name: 'MEASURED: importing run.mjs from a probe deadlocks it when run directly',
    run() {
      // Exit 13, `Detected unsettled top-level await`, on every Node version —
      // and GREEN through the CLI, which imports the runner rather than being
      // it. Only the version matrix saw it, because only the matrix runs
      // `node packages/gates/probes/run.mjs` as the entry point.
      //
      // Checked as a PROPERTY rather than by behaviour: a probe that spawned a
      // pack containing itself would be the recursion that caused this in the
      // first place. The rule is simply that nothing under probes/ imports the
      // runner — selection and the pack table live in `groups.mjs`, which has
      // no top-level await.
      const dir = HERE;
      const offenders = [];
      for (const name of readdirSync(dir)) {
        if (!name.endsWith('.mjs') || name === 'run.mjs') continue;
        const text = readFileSync(join(dir, name), 'utf8');
        if (/from\s+['"]\.\/run\.mjs['"]|import\(\s*['"]\.\/run\.mjs['"]/.test(text)) {
          offenders.push(name);
        }
      }
      if (offenders.length > 0) {
        throw new ProbeFailure(
          `${offenders.join(', ')} import(s) the runner. When \`run.mjs\` is the entry point its `
          + 'top-level `await runProbes(...)` is pending while the probes run, so importing it '
          + 'from a probe waits for the module that is waiting for the probe — exit 13, and the '
          + 'whole set dies. Import `groups.mjs` instead: it holds the pack table, `selectProbes` '
          + 'and `probeTotal`, and has no top-level await.',
        );
      }
    },
  },
  {
    id: 'a-gate-with-no-pack-is-not-ported',
    name: 'the last bullet of SG-A8, as a machine fact',
    run() {
      const packs = new Set(allGroups().map((g) => g.for ?? g.gate));
      // `gate-probes` is the runner and `lights` runs nothing; both are named
      // here rather than inferred, so adding a gate cannot quietly join them.
      //
      // `review-post` is the third, and its exemption is CONDITIONAL rather
      // than a waiver: it is not a gate — it judges nothing and refuses
      // nothing about the code — and it is driven end to end by the
      // review-present pack, which the next few lines insist on. A command in
      // SIMPLE with nothing exercising it would still fail here.
      // `gate-probes` is the runner and `lights` runs nothing. The rest come
      // from the CLI's own `NOT_A_GATE`, read rather than copied: this set was
      // a third copy of that list, and adding a command made two copies wrong
      // at once.
      const cliSrc = readFileSync(join(ROOT, 'packages/cli/bin/specgate.mjs'), 'utf8');
      const notAGate = [...cliSrc.slice(cliSrc.indexOf('export const NOT_A_GATE = ['))
        .slice(0, 200).matchAll(/'([a-z][a-z-]+)'/g)].map((m) => m[1]);
      if (notAGate.length === 0) {
        throw new ProbeFailure("the CLI's NOT_A_GATE could not be read; this check is exempting nothing");
      }
      const exempt = new Set(['gate-probes', 'lights', ...notAGate]);
      const rvPack = readFileSync(join(ROOT, 'packages/gates/probes/review-present.mjs'), 'utf8');
      if (!rvPack.includes("'review-post'")) {
        throw new ProbeFailure(
          "`review-post` is exempt from needing a pack of its own because the review-present pack "
          + 'drives it, and that pack no longer mentions it. Either it is probed somewhere this '
          + 'check cannot see, or it is a command in the CLI that nothing exercises — which is the '
          + 'thing this probe exists to refuse.',
        );
      }
      const cli = readFileSync(join(ROOT, 'packages/cli/bin/specgate.mjs'), 'utf8');
      const simple = cli.slice(cli.indexOf('const SIMPLE = {'), cli.indexOf('if (Object.prototype.hasOwnProperty.call(SIMPLE'));
      const ported = ['spec-gate', ...[...simple.matchAll(/^\s{2}'?([a-z][a-z-]*)'?:\s*\{/gm)].map((m) => m[1])];
      const unprobed = ported.filter((g) => !packs.has(g) && !exempt.has(g));
      if (unprobed.length > 0) {
        throw new ProbeFailure(
          `${unprobed.join(', ')} is listed as ported and has no probe pack. A gate without probes ` +
          'is not a gate: `ready` already reads it as cannot-verify, and it must not be listed as ' +
          `ported either. Packs: ${[...packs].join(', ')}`,
        );
      }
    },
  },
  {
    id: 'the-probe-counts-in-the-readme-are-the-real-ones',
    name: 'a pack that grew and a row that did not',
    run() {
      // The README's command table is the only place a reader learns how much
      // evidence stands behind a gate, and every number in it is a claim about
      // the tree that nothing checked until now. Measured when this probe was
      // written: NINE of the sixteen rows were wrong — five of them by one, in
      // BOTH directions, which is what a table maintained by hand looks like
      // after a year, and four by the three cards of 2026-12-02 alone
      // (`ready` 12 against 17, `mutants` 27 against 31, `predictions` 10
      // against 12). A count nobody pins drifts in silence, and this is the
      // same class as `the-gate-table-agrees-with-the-cli` one column over.
      //
      // The authority is `probeCounts()` — keyed by the gate a group probes,
      // which is also what CI runs as one job and what the ledger reads.
      const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
      const counts = new Map(allGroups().reduce((acc, g) => {
        const owner = g.for ?? g.gate;
        const found = acc.find((e) => e[0] === owner);
        if (found) found[1] += g.probes.length;
        else acc.push([owner, g.probes.length]);
        return acc;
      }, []));
      const total = [...counts.values()].reduce((a, b) => a + b, 0);
      const rows = [...readme.matchAll(/^specgate ([a-z][a-z-]*) +[^\n]*?(\d+) probes/gm)]
        .map((m) => ({ gate: m[1], claimed: Number(m[2]) }));
      if (rows.length < 10) {
        throw new ProbeFailure(
          `only ${rows.length} row(s) of the README command table carry a probe count; this check `
          + 'reads the `specgate <gate> … — N probes` shape and is now reading almost nothing. '
          + 'Either the table was re-formatted, in which case fix this probe, or the counts were '
          + 'dropped, in which case nothing tells a reader what stands behind a gate',
        );
      }
      const wrong = [];
      for (const { gate, claimed } of rows) {
        // `gate-probes` is the runner, and its row carries the SET's total.
        const real = gate === 'gate-probes' ? total : counts.get(gate);
        if (real === undefined) {
          wrong.push(`${gate} is a row in the table and not a pack`);
        } else if (real !== claimed) {
          wrong.push(`${gate}: the README says ${claimed}, the tree has ${real}`);
        }
      }
      if (wrong.length > 0) {
        throw new ProbeFailure(
          `${wrong.join('; ')}. The README's command table is where a reader learns how much `
          + 'evidence stands behind a gate, so a stale number there overstates or understates the '
          + 'one thing this framework asks to be judged on. `probeCounts()` is the authority',
        );
      }
    },
  },
  {
    id: 'the-group-and-job-pair-in-ci-md-is-the-real-one',
    name: 'a pack added, and the sentence that prices the matrix left behind',
    run() {
      // The sibling of the README-count probe, and it exists because that
      // sentence drifted the day it was written about: SG-D10 added the
      // `predictions` pack, which moved BOTH numbers, and the sentence stayed
      // at thirty / twenty-seven while two other places in the same file said
      // twenty-eight. A reader pricing the matrix reads this one.
      //
      // Only the structural pair is pinned, NOT the per-group table above it:
      // that table's counts are the inputs of a dated measurement, and
      // rewriting them without re-timing the run would attach a measured time
      // to an input size nobody measured. The two are different kinds of
      // claim and only one of them can go stale.
      const WORDS = [
        'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
        'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen',
        'eighteen', 'nineteen',
      ];
      const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
      const spell = (n) => (n < 20
        ? WORDS[n]
        : (n % 10 === 0 ? TENS[Math.floor(n / 10)] : `${TENS[Math.floor(n / 10)]}-${WORDS[n % 10]}`));
      const groups = allGroups();
      const packs = new Set(groups.map((g) => g.for ?? g.gate));
      const ci = readFileSync(join(ROOT, 'docs/ci.md'), 'utf8');
      const m = ci.match(/\*\*([A-Za-z-]+) groups, ([a-z-]+) CI jobs\*\*/);
      if (m === null) {
        throw new ProbeFailure(
          'no `**N groups, M CI jobs**` sentence in docs/ci.md — it is the one place a reader is '
          + 'told why the matrix is smaller than the group list, and this probe is now reading '
          + 'nothing. Either it was re-worded, in which case fix this probe, or it was dropped',
        );
      }
      const claimedGroups = m[1].toLowerCase();
      const wantGroups = spell(groups.length);
      const wantJobs = spell(packs.size);
      const wrong = [];
      const why = 'a pack is a group and a CI job at once, so adding one moves both';
      if (claimedGroups !== wantGroups) wrong.push(`groups: ci.md says ${m[1]}, the tree has ${wantGroups} (${groups.length}) — ${why}`);
      if (m[2] !== wantJobs) wrong.push(`CI jobs: ci.md says ${m[2]}, the tree has ${wantJobs} (${packs.size}) — ${why}`);
      // The README is pinned by the probe above; these are ci.md's two copies
      // of the same CURRENT total, and without them a corrected README would
      // sit next to a stale cost page. Deliberately NOT pinned here: the
      // `715 probes, 366.0 s` of the dated re-measurement, and the sentences
      // in the changelog and in weak-spots.md that record a transition. Those
      // are records of a run, and a record that moves is a record destroyed.
      const total = groups.reduce((n, g) => n + (g.probes ?? []).length, 0);
      // `\\s+` and not a space: a markdown paragraph reflows, and this pin broke
      // when `(772 since` wrapped into `(772\nsince` — a pattern that reads a
      // number out of prose has to survive the prose being re-wrapped.
      for (const [what, re] of [['the parenthetical by the cost table', /\((\d+)\s+since/], ['the merge-point row', /the full probe set:\s+(\d+) probes/]]) {
        const hit = ci.match(re);
        if (hit === null) {
          wrong.push(`${what} in docs/ci.md no longer states a probe total — re-worded, so fix this probe`);
        } else if (Number(hit[1]) !== total) {
          wrong.push(`${what}: ci.md says ${hit[1]} probes, the tree has ${total}`);
        }
      }
      if (wrong.length > 0) {
        throw new ProbeFailure(
          `${wrong.join('; ')}. docs/ci.md is where somebody prices this matrix before paying for `
          + 'it, and the README has a probe of its own while this page had none. `allGroups()` is '
          + 'the authority: its length for groups, its distinct `for ?? gate` for jobs, and the '
          + 'probes inside it for the total',
        );
      }
    },
  },
  {
    id: 'the-cost-headline-in-the-readme-agrees-with-the-cost-page',
    name: 'two pages quoting one estimate, and only one of them maintained',
    run() {
      // The third site of the same drift, and the one a reader meets FIRST:
      // the README's headline cost per pull request. It said 14.85 minutes
      // over 26 jobs while docs/ci.md said 16.92 over 28 — the README was
      // simply the older copy of one number, and nothing compared them.
      //
      // A CHAIN, not a measurement. This probe does not know what a pull
      // request costs and must not pretend to: it holds the README against
      // docs/ci.md, which is the page that derives the figure and carries its
      // provenance, and it holds the JOB count against the tree, because a
      // pack is a CI job. So ci.md answers to the repository and the README
      // answers to ci.md, and each link is checked where it can be.
      const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
      const ci = readFileSync(join(ROOT, 'docs/ci.md'), 'utf8');
      const num = (s) => Number(String(s).replace(',', '.'));
      const rm = readme.match(/\*\*([\d.]+) runner-minutes\*\*, over (\d+) jobs — and \*\*([\d.]+) s of that is the gates\*\*/);
      const cm = ci.match(/\| this repository \| an estimate: \*\*([\d.]+) min\*\*, (\d+) jobs \|/);
      const cs = ci.match(/the nine lanes that are not the probe set — \*\*([\d.]+) s in all\*\*/);
      // ci.md states the same estimate TWICE: the table row above and the
      // merge-point bucket further down. Two copies in one file drift as
      // readily as two copies in two files.
      const cb = ci.match(/\*\*([\d.]+) runner-minutes\*\* across (\d+) jobs/);
      const missing = [];
      if (rm === null) missing.push('the README\'s `**N runner-minutes**, over M jobs — and **S s of that is the gates**` headline');
      if (cm === null) missing.push('docs/ci.md\'s `| this repository | an estimate: **N min**, M jobs |` row');
      if (cs === null) missing.push('docs/ci.md\'s `the nine lanes … **S s in all**` figure');
      if (cb === null) missing.push('docs/ci.md\'s `**N runner-minutes** across M jobs` merge-point row');
      if (missing.length > 0) {
        throw new ProbeFailure(
          `this probe can no longer find ${missing.join(' or ')}. One of them was re-worded, so `
          + 'fix this probe — the alternative is two pages quoting one estimate with nothing '
          + 'comparing them, which is the defect it was written for',
        );
      }
      const packs = new Set(allGroups().map((g) => g.for ?? g.gate));
      const wrong = [];
      if (num(rm[1]) !== num(cm[1])) wrong.push(`minutes: the README says ${rm[1]}, docs/ci.md says ${cm[1]} — ci.md is the page that derives it`);
      if (Number(rm[2]) !== Number(cm[2])) wrong.push(`jobs: the README says ${rm[2]}, docs/ci.md says ${cm[2]}`);
      if (num(rm[3]) !== num(cs[1])) wrong.push(`the gates' own share: the README says ${rm[3]} s, docs/ci.md says ${cs[1]} s`);
      if (num(cb[1]) !== num(cm[1]) || Number(cb[2]) !== Number(cm[2])) {
        wrong.push(`docs/ci.md states it twice and disagrees with itself: the table says ${cm[1]} min over ${cm[2]} jobs, the merge-point row says ${cb[1]} over ${cb[2]}`);
      }
      if (Number(cm[2]) !== packs.size) wrong.push(`jobs: both pages say ${cm[2]} and the tree has ${packs.size} pack(s), one CI job each`);
      if (wrong.length > 0) {
        throw new ProbeFailure(
          `${wrong.join('; ')}. The README's headline is the first number anybody reads about `
          + 'this framework and the last one to get updated, so it is held against the page that '
          + 'owns the estimate rather than against a number of its own',
        );
      }
    },
  },
  {
    id: 'an-empty-base-ref-is-a-variable-nobody-set',
    name: 'the coupling that makes five readers safe is one refactor from making them all wrong',
    run() {
      // MEASURED on 2026-12-07, in CI and nowhere else: `merge-check` read the
      // empty `SPECGATE_BASE_REF` this repository's workflow sets on a push
      // event as a ref whose name is "", and 30 of its 34 probes failed —
      // every one that reads a merge. Hundreds of local probes had never seen
      // it, because a laptop leaves the variable unset.
      //
      // The other readers are safe, and it is worth saying why, because it is
      // not a decision any of them took: each writes `named ? [named] :
      // fallbacks`, and an empty string is falsy, so it lands in the fallback
      // list. `merge-check` compared against `null` instead. ONE refactor from
      // truthiness to `!== null` returns the defect to every one of them at
      // once, and until this probe nothing held that.
      //
      // The census is read from the gate sources rather than listed here, so a
      // reader written next month is covered the day it is written instead of
      // when somebody remembers this probe exists.
      const readers = readdirSync(GATES)
        .filter((f) => f.endsWith('.mjs') && !f.startsWith('_'))
        .filter((f) => readFileSync(join(GATES, f), 'utf8').includes('process.env.SPECGATE_BASE_REF'))
        .map((f) => f.replace(/\.mjs$/, ''))
        .sort();
      if (readers.length === 0) {
        throw new ProbeFailure(
          'no gate reads `process.env.SPECGATE_BASE_REF`, so this probe is checking nothing. '
          + 'Either the variable is gone — in which case the workflow that sets it is too — or '
          + 'the reads moved somewhere this census cannot see.',
        );
      }
      // A duration is the one part of a verdict that differs between two runs
      // of the same gate, so it is the one part not compared.
      const same = (res) => `${res.status} ${String(res.out ?? '').replace(/\d+(\.\d+)? ?ms/g, 'Nms')}`;
      const differs = [];
      const s = gitScratch({ branchFiles: { 'docs/note.md': 'x\n' } });
      try {
        for (const gate of readers) {
          const unset = runGate(s.dir, gate, []);
          const empty = runGate(s.dir, gate, [], { SPECGATE_BASE_REF: '' });
          if (same(unset) !== same(empty)) differs.push(`${gate} (${unset.status} vs ${empty.status})`);
        }
      } finally { s.cleanup(); }
      if (differs.length > 0) {
        throw new ProbeFailure(
          `${differs.join('; ')}: the gate answers differently when SPECGATE_BASE_REF is set to `
          + 'the empty string than when it is unset. A variable a workflow writes on every push '
          + 'and a variable nobody set are the same thing, and a gate that can tell them apart '
          + 'is a gate whose verdict depends on which environment asked it.',
        );
      }
    },
  },
];
