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
 * The gates this framework CARRIES that ORDER does not run, each with the
 * reason and which kind of reason it is.
 *
 * ORDER is what a repository gets when it declares no steps, so a gate in
 * neither list is a gate nobody is told they have: eight of the fifteen in
 * `READY_GATES` were absent from the default with nothing written down
 * anywhere, and a silent absence reads as "this framework has seven gates".
 * That is W6 one level up from the gate — not a gate nobody has seen fail, a
 * gate nobody has seen at all.
 *
 * The eight are not one thing, and the kind is the half that matters:
 *
 *   'cannot'     no default can give it what it needs — a forge, a runner that
 *                isolates one case, a budget. `doctor` says which, per
 *                repository, and naming the missing capability is the whole row.
 *   'undecided'  it is usable in this repository and absent from the default
 *                because nobody decided. UNDECIDED_PINNED below is the count,
 *                exactly, so deciding one means lowering it and parking a ninth
 *                gate here means raising it. Either way somebody writes a line.
 */
export const DEFAULT_ABSENT = {
  plan: {
    kind: 'cannot',
    why: 'needs the paths a change will touch — given on the command line, or `--touched` on a '
      + 'branch — and two directories a repository must point it at: `plan.decisionsDir` and '
      + '`plan.debtDir` are null by default, so a default lane would print a module\'s declared '
      + 'dependencies and nothing else, which is the half an author already knows.',
  },
  'review-present': {
    kind: 'cannot',
    why: "it reads a pull request's comments and writes a commit status, so it needs"
      + ' `reviewPresent.forge`; no default can reach a forge from the repository alone.',
  },
  'audit-present': {
    kind: 'cannot',
    why: 'the same forge as review-present, and the artifact it reads comes from a model'
      + ' sampler this framework discounts on purpose: a default lane would price a paid run'
      + ' into every branch that touches prose.',
  },
  predictions: {
    kind: 'cannot',
    why: 'it needs a command that runs ONE CASE (`redCheck.runCase`, or an adapter with'
      + ' `runCase`), and `predictions.paths` ships empty — as a default it would cost a lane'
      + ' and refuse nothing.',
  },
  mutants: {
    kind: 'cannot',
    why: 'it needs a command that runs a test, and its catalogue is minutes to hours — 9 027'
      + ' mutants on the largest corpus measured — which is what `--plan` exists to say before'
      + ' anybody turns it on.',
  },
  'merge-check': {
    kind: 'undecided',
    why: 'usable here, and it needs a merge base. A push to the default branch, which is where'
      + ' most CI runs, has none, so promoting it to the default turns those runs into CANNOT'
      + ' VERIFY rather than into a verdict — that cost is the open decision, not an oversight.',
  },
  citations: {
    kind: 'undecided',
    why: 'usable here. Its orphan lane hard-fails and is the only such lane in this framework'
      + ' with no declaration trailer of its own, so as a default it refuses a correct branch'
      + ' in the middle of withdrawing a statement. The tier split is the open decision.',
  },
  'release-check': {
    kind: 'undecided',
    why: 'usable here on the rule ledger alone, with or without a changelog. Whether a'
      + ' repository that makes no version promise should carry the lane at all is undecided.',
  },
  'arch-check': {
    kind: 'undecided',
    why: 'usable here and quick enough for the inner loop. It needs a module model to say'
      + ' anything, and whether a repository without one should get the lane — reading a tree'
      + ' against no model — was never decided.',
  },
};

/**
 * How many rows of `DEFAULT_ABSENT` may say `undecided`, exactly. A pin and not
 * a maximum: a count nobody has to lower is a count that drifts, and this
 * repository's own measurement is that nine of sixteen hand-maintained counts
 * in its README were wrong when a probe first read them.
 */
export const UNDECIDED_PINNED = 4;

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
export function applyLedger(steps, counts, { probesRan = true, asked = null } = {}) {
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
      continue;
    }
    // The lane RAN, and ran NARROWED. `asked` is what it actually asked about,
    // read from its own `--json`; a gate the narrowing skipped is in exactly
    // the position RD02 names, one level finer than per run. Measured before
    // this branch existed: a config of `[{gate:'docs-links'},{gate:'gate-probes',
    // args:['--gate','coverage']}]` printed READY, status 0, and credited
    // docs-links with its 11 tree probes while the 13 asked were coverage's.
    if (asked !== null) {
      const ran = asked.get(step.gate) ?? 0;
      step.probesAsked = ran;
      if (ran === 0) {
        step.disqualified = 'the probe set ran NARROWED in this run and asked nothing about this '
          + `gate, so nothing checked that it still works — ${declared} probe(s) exist and none `
          + 'of them was asked';
        step.verdict = 'cannot verify';
      }
    }
  }
  return steps;
}

/**
 * What the probe lane actually ASKED ABOUT, by pack, from its own `--json`.
 *
 * `null` when there is nothing to read — no lane, or a lane whose verdict a
 * machine could not parse — because an unreadable answer must not be read as
 * "it asked about everything". The key is the probe row's `pack`, which is the
 * gate a group is about (`for ?? gate`), the same key `probeCounts()` uses, so
 * the two sides of the comparison cannot mean different things.
 */
export function probesAsked(json) {
  const rows = Array.isArray(json?.probes) ? json.probes : null;
  if (rows === null) return null;
  const by = new Map();
  for (const row of rows) {
    const pack = typeof row?.pack === 'string' ? row.pack : null;
    if (pack === null) continue;
    by.set(pack, (by.get(pack) ?? 0) + 1);
  }
  return by;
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
