/**
 * umbrella.mjs — the umbrella's rules, as pure functions.
 *
 * They are here rather than in the gate for one structural reason: the gate
 * imports the probe runner to count probes, and the probe runner imports the
 * probe groups, one of which has to be able to assert these rules. With the
 * rules in the gate that is a cycle, and a cycle around a top-level `await`
 * deadlocks — measured: every subprocess probe exited **13**, "unsettled
 * top-level await", with no other symptom.
 *
 * Which is also the better shape. The umbrella decides exactly one thing, the
 * header, and these three functions are that decision with no process, no
 * filesystem and no prose anywhere near them.
 */

import { EXIT } from './exit.mjs';

/**
 * The canonical order, a rule rather than a setting: the probes first, because
 * a dead gate set makes every verdict below it meaningless; then the gates that
 * read the working tree; then the ones that read the branch's commits, which
 * need a base and cost the most.
 */
export const ORDER = [
  'gate-probes', 'spec-gate', 'docs-links', 'board', 'gate-change', 'test-guard', 'red-check',
];

/**
 * Which lanes belong in the inner loop — the tree gates, and NOT the probe set.
 * Measured on this repository: `gate-probes` was 216 s of a 217 s `--quick`,
 * because it spawns a process per probe and several of them check out a
 * repository. An inner loop that costs four minutes is not an inner loop (one
 * source repository holds its pre-commit path under 15 s).
 *
 * So `--quick` runs with the gate set UNCHECKED, and the block says so in the
 * same breath as saying it is not enough for a pull request. "Probes first" is
 * a rule about the full run.
 */
export const QUICK = new Set(['spec-gate', 'docs-links', 'board']);

/** Which lanes need a merge base. */
export const NEEDS_BASE = new Set([
  'gate-change', 'test-guard', 'red-check', 'merge-check', 'audit-present',
]);

/** The steps a repository asks for, in the canonical order. */
export function plan(config, quick) {
  const declared = config.ready.steps;
  const steps = declared === null
    ? ORDER.map((gate) => ({
      kind: 'gate', gate, name: gate, run: null, quick: QUICK.has(gate), args: [], rerun: null,
    }))
    : declared.map((step) => ({
      kind: step.gate ? 'gate' : 'command',
      gate: step.gate ?? null,
      name: step.name ?? step.gate,
      run: step.run ?? null,
      quick: step.quick === true,
      args: step.args ?? [],
      // SG-E9. This projection is deliberate — a step carries only what the
      // umbrella reads — and `rerun` had to join it: left out, every lane that
      // declared one was silently never asked, and the block said so in the
      // words of a lane that had declared nothing. Measured, by the probes
      // written for the mechanism before this line existed.
      rerun: step.rerun ?? null,
    }));
  // One opinion, and it is declared: the probes run first whatever order the
  // list is in. A gate set nobody checked makes every verdict under it
  // meaningless, so it must not be a step somebody puts last by accident.
  const ordered = [
    ...steps.filter((s) => s.gate === 'gate-probes'),
    ...steps.filter((s) => s.gate !== 'gate-probes'),
  ];
  return quick ? ordered.filter((s) => s.quick) : ordered;
}

/**
 * THE LAW. Two inputs and nothing else: the child's exit status and the child's
 * own JSON. No argument of this function is prose.
 *
 * In one source repository the equivalent block counted red markers with a
 * **regexp over the child's prose**, so re-wording a line in a gate made the
 * block read "0 red" under a READY header while the child was refusing.
 *
 *   status !== 0        FAILED, whatever the JSON says. Fail-closed and
 *                       one-directional on purpose.
 *   JSON unreadable     CANNOT VERIFY, even on a zero status — a verdict
 *                       nobody can read is not a verdict.
 *   the two disagree    the stricter of the two wins, and the block says they
 *                       disagreed.
 */
export function stepVerdict(status, stdout) {
  let parsed = null;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    parsed = null;
  }
  if (status !== 0) {
    const cannot = parsed?.status === EXIT.CANNOT_RUN || status === EXIT.CANNOT_RUN;
    return {
      verdict: cannot ? 'cannot verify' : 'fail',
      status,
      findings: parsed?.findings ?? [],
      note: parsed === null ? 'the gate printed no verdict a machine can read' : null,
    };
  }
  if (parsed === null || typeof parsed.status !== 'number') {
    return {
      verdict: 'cannot verify',
      status,
      findings: [],
      note: 'exited 0 and printed no verdict a machine can read, so there is nothing to trust',
    };
  }
  if (parsed.status !== EXIT.OK) {
    return {
      verdict: parsed.status === EXIT.CANNOT_RUN ? 'cannot verify' : 'fail',
      status,
      findings: parsed.findings ?? [],
      note: 'the exit status and the verdict disagree — the verdict is the stricter of the two',
    };
  }
  return { verdict: 'pass', status: 0, findings: [], note: null };
}

/**
 * THE PROBE LEDGER. A gate whose probes do not exist is **cannot verify**,
 * whatever it said about the repository — the machine form of this framework's
 * second rule, and the reason three gates in one repository could be dead for
 * weeks with their rows still in the table.
 *
 * Applied AFTER every step has its own verdict, and it never rewrites one: it
 * disqualifies, visibly, so a reader can still see that the gate itself passed.
 *
 * `gate-probes` is exempt because it IS the probe runner. Nothing probes it,
 * and that is the deepest form of weak spot W6 rather than something this
 * function can fix.
 *
 * TWO DIFFERENT CLAIMS, and until 2026-12-02 only the first was checked
 * (SG-D8):
 *
 *   `declared === 0`   no probe EXISTS for this gate. A fact about the tree,
 *                      which `loadProbeCounts` gets by importing the modules.
 *   `probesRan: false` the probe set did not RUN in this run, because the
 *                      config has no `gate-probes` lane. A fact about the
 *                      commit — and the one the sentence above reads as.
 *
 * The second disqualifies only when `RD02` has hardened, because turning it on
 * today would make a repository that gets READY without a probe lane go red on
 * upgrade. That is what the rule ledger's note period is for, and `ready` is
 * what decides the level; this function takes the answer.
 */
export function applyLedger(steps, counts, { probesRan = true } = {}) {
  const byGate = new Map(counts ?? []);
  for (const step of steps) {
    if (step.kind !== 'gate' || step.gate === 'gate-probes') continue;
    const declared = byGate.get(step.gate) ?? 0;
    step.probes = declared;
    if (declared === 0) {
      step.disqualified = 'no probe declares what this gate does, so its verdict cannot be trusted';
      step.verdict = 'cannot verify';
      continue;
    }
    if (!probesRan) {
      step.disqualified = 'the probe set did not run in this run, so nothing checked that this '
        + `gate still works — ${declared} probe(s) exist and none of them was asked`;
      step.verdict = 'cannot verify';
    }
  }
  return steps;
}

/**
 * Is the probe set part of THIS run?
 *
 * `--quick` is excluded on purpose and not by accident: it skips the probe set
 * deliberately and prints a footer that says so, in the words this rule would
 * otherwise repeat. A flag somebody typed is a different thing from a lane
 * nobody declared — which is the whole of SG-D8.
 */
export function probeLaneRan(steps, { quick = false } = {}) {
  if (quick) return true;
  return (steps ?? []).some((s) => s.gate === 'gate-probes');
}
