/**
 * groups.mjs — the one table of probe groups.
 *
 * It is a module of its own because TWO things need it: the runner, and the
 * `coverage` group that asks whether every gate has a pack. With the table
 * inside the runner, `coverage` had to parse the runner's source as text to see
 * it — and importing the runner back would be a cycle.
 *
 * This file and `coverage.mjs` form a cycle, because the table holds that
 * group. I wrote "and it is benign" here and MEASURED it wrong: a top-level
 * `const GROUPS = [… coverageProbes …]` reads the binding **while the module is
 * evaluating**, and with `coverage` as the entry point that throws
 * `ReferenceError: Cannot access 'coverageProbes' before initialization`.
 *
 * So the table is a FUNCTION. Its body runs after every module has finished
 * initialising, which is what makes the cycle harmless — laziness, not the
 * absence of an `await`. The cycle that deadlocked on SG-A7 was a different
 * animal (one around a top-level await, whose only symptom was exit 13), and
 * the rule that covers both is: a cycle is safe exactly when nothing reads
 * across it during evaluation.
 */
import { probes as specGateProbes } from './spec-gate.mjs';
import { probes as docsLinksProbes } from './docs-links.mjs';
import { probes as boardProbes } from './board.mjs';
import { probes as gateChangeProbes } from './gate-change.mjs';
import { probes as testFilesProbes } from './test-files.mjs';
import { probes as testCasesProbes } from './test-cases.mjs';
import { probes as testGuardProbes } from './test-guard.mjs';
import {
  probes as redCheckProbes, serviceProbes, perCaseProbes, causeProbes,
} from './red-check.mjs';
import { probes as readyProbes } from './ready.mjs';
import { probes as packageProbes } from './package.mjs';
import { probes as skillsProbes } from './skills.mjs';
import { probes as contractProbes } from './contract.mjs';
import { probes as readerProbes } from './readers.mjs';
import { probes as adapterProbes } from './adapters.mjs';
import { probes as reviewPresentProbes } from './review-present.mjs';
import { probes as archCheckProbes } from './arch-check.mjs';
import { probes as fingerprintProbes } from './fingerprint.mjs';
import { probes as rerunProbes } from './rerun.mjs';
import { probes as mergeCheckProbes } from './merge-check.mjs';
import { probes as mutantProbes } from './mutants.mjs';
import { probes as auditProbes } from './audit.mjs';
import { probes as citationProbes } from './citations.mjs';
import { probes as waveProbes } from './wave.mjs';
import { probes as waveBudgetProbes } from './wave-budget.mjs';
import { probes as costProbes } from './cost.mjs';
import { probes as adoptionProbes } from './adoption.mjs';
import { probes as releaseProbes } from './release-check.mjs';
import { probes as predictionProbes } from './predictions.mjs';
import { probes as planProbes } from './plan.mjs';
import { probes as coverageProbes } from './coverage.mjs';

const TABLE = () => [
  { gate: 'spec-gate', probes: specGateProbes },
  { gate: 'docs-links', probes: docsLinksProbes },
  { gate: 'board', probes: boardProbes },
  { gate: 'gate-change', probes: gateChangeProbes },
  // Not a gate either: the classifier every test-shaped gate reads a path
  // through. These assert AGREEMENT with the four forked copies rather than a
  // planted defect — see the file's own header.
  { gate: 'test-files', probes: testFilesProbes },
  { gate: 'test-cases', probes: testCasesProbes },
  { gate: 'test-guard', probes: testGuardProbes },
  { gate: 'red-check', probes: redCheckProbes },
  // The VCS and service guards (SG-B4): what a gate must refuse to measure
  // against, rather than what it measures.
  { gate: 'guards', for: 'red-check', probes: serviceProbes },
  // The per-case lane (SG-D1): the cases a branch adds to a file that already
  // existed, which `--diff-filter=A` cannot see.
  { gate: 'per-case', for: 'red-check', probes: perCaseProbes },
  // Why a file was red, which is the difference between a proof and a broken
  // harness (SG-D4).
  { gate: 'causes', for: 'red-check', probes: causeProbes },
  { gate: 'ready', probes: readyProbes },
  // Not a gate's rules: the properties that make the set usable in somebody
  // else's JavaScript repository at all.
  { gate: 'package', probes: packageProbes },
  // Not a gate's rules either: a skill is what an agent reads INSTEAD of a
  // gate, at the moment it is deciding whether to edit a failing test.
  { gate: 'skills', probes: skillsProbes },
  // The config contract: the presets that prove the seam, the generated schema
  // that must not be a second answer, and `doctor`.
  { gate: 'contract', for: 'doctor', probes: contractProbes },
  // One reader per output format, each against output from a real run.
  { gate: 'readers', probes: readerProbes },
  // The other half of the runner seam: how one file is EXECUTED, and what the
  // runner admits it cannot do. Two of these replay a measured false proof —
  // an invocation that failed before the file loaded, read as crash-red.
  { gate: 'adapters', probes: adapterProbes },
  // The gate whose whole job is to call an external tool, so the stub is the
  // probe: a stub forge adapter for the logic, and a stub `gh` on PATH for the
  // shipped command lines nobody would otherwise exercise.
  { gate: 'review-present', probes: reviewPresentProbes },
  // The last gate, and the pack carries the YAML subset it reads as well: eight
  // defects came out of running both against two real model corpora, and each
  // is a case here rather than a path on one machine.
  { gate: 'arch-check', probes: archCheckProbes },
  // The checklist gate, and three of its probes are output defects found by
  // running it against a real corpus before it had a pack: a status printed
  // whole, every duplicate id in the repository, one note per ledger row.
  { gate: 'plan', probes: planProbes },
  { gate: 'merge-check', probes: mergeCheckProbes },
  { gate: 'mutants', probes: mutantProbes },
  // The prose audit (SG-D5), which neither half of this repository can run: no
  // remote for the gate, and an unauthenticated client for the command. So the
  // pack is three mechanisms — the pure functions called directly, a stub agent
  // reading the prompt on stdin, and the stub forge from SG-A11.
  { gate: 'audit-present', probes: auditProbes },
  // Half a grammar and half a corpus gate (SG-D3): which forms of a qualified
  // citation are read, what scopes a bare one, and what a missing id means.
  // Four of these replay a defect the gate had on the largest corpus before the
  // measurement killed it.
  { gate: 'citations', probes: citationProbes },
  // The wave harness (SG-E1), and the only pack here that runs a whole
  // multi-phase command on a scratch repository with a stub agent in place of
  // the model. The expensive half of it is deliberate: the three negative
  // controls are the one claim the method rests on, and this is where they
  // stop being a sentence in a document.
  { gate: 'wave', probes: waveProbes },
  // The money and the key (SG-E7), split off from the pack above because these
  // rules hold when nothing else about a wave does — no ceiling configured, no
  // trail to write — and because most of them cost milliseconds where that one
  // clones a repository per probe.
  { gate: 'wave-budget', probes: waveBudgetProbes },
  // What a run of all this COSTS (SG-E5), which is the question a company asks
  // before the second repository adopts it. Mostly pure arithmetic over job
  // durations measured in two real repositories; the `gh` half runs against a
  // stub on PATH, like the forge's.
  { gate: 'cost', probes: costProbes },
  // Whether the rollout is working (SG-E4), which is the question the cost
  // above gets asked next. Mostly pure reductions over a `ready` ledger; five
  // drive the dashboard command against scratch repositories, because a tool
  // nobody can point at a fixture is a tool nobody can probe.
  { gate: 'adoption', probes: adoptionProbes },
  // Versioning, the changelog and the rule ledger (SG-E3). Mostly arithmetic,
  // because the card's subject is a PROMISE — "a minor release will not turn
  // your build red" — and a promise cannot be probed by running it once.
  { gate: 'release-check', probes: releaseProbes },
  // The reviewer's model, run as a check (SG-D10). Four of these drive the
  // gate against a real git repository with a real `node --test`, because its
  // two claims are about RUNS: the case passes at the head, and it did not
  // already pass at the base.
  { gate: 'predictions', probes: predictionProbes },
  // The only thing here that judges the RUN rather than the repository: the
  // three recorded flake shapes, and what a disqualified run looks like.
  { gate: 'fingerprint', probes: fingerprintProbes },
  // The other half of that question (SG-E9), and `ready`'s because the rule is
  // RD03: not "could this run be read" but "does this failure reproduce when
  // the unit is alone". Its own pack because the asymmetry is the subject —
  // three outcomes keep the refusal and one withholds it — and because every
  // probe here spawns a suite twice.
  { gate: 'rerun', for: 'ready', probes: rerunProbes },
  // One level up: is there a probe for each thing a gate claims to refuse, and
  // does each probe rest on more than an exit code? Weak spot W6.
  { gate: 'coverage', probes: coverageProbes },
];

/** The table, built on first call. See the header for why it is a function. */
export function allGroups() {
  return TABLE();
}

/**
 * Which probes a filter picks, answered WITHOUT running one (SG-1 S3, S4).
 *
 * Here rather than in `run.mjs` because a PROBE has to be able to import it,
 * and `run.mjs` as an entry point has a pending top-level await while probes
 * run — see that file's note on exit 13. This module has no top-level await,
 * so importing it from a probe is safe at any time.
 *
 * Separate from running, because a probe that asserts what a filter selects
 * should not have to execute 361 probes to find out. The first version of that
 * probe called the runner, and the set ran itself recursively, which hung.
 *
 * `gate` matches a pack, or what a pack declares it probes `for`. `probe`
 * matches an id **exactly**: a prefix match would make `--probe baseline` and
 * `--probe base` two questions with one answer, and nobody could tell which
 * they had asked.
 */
export function selectProbes({ gate = null, probe = null } = {}) {
  const picked = [];
  for (const group of allGroups()) {
    // A pack is addressable by the gate it probes, so CI can run one per job
    // and a red check names the gate instead of "the probe set".
    if (gate && group.gate !== gate && (group.for ?? null) !== gate) continue;
    for (const p of group.probes) {
      if (probe !== null && p.id !== probe) continue;
      picked.push({ group, probe: p });
    }
  }
  return picked;
}

/** Every probe there is, for the summary's denominator: a subset's green must
 *  not read as the set's green (SG-1 S6). */
export function probeTotal() {
  return allGroups().reduce((n, g) => n + g.probes.length, 0);
}

/** The pack names, for CI's matrix and for `--gate`. */
export function probePacks() {
  return [...new Set(allGroups().map((g) => g.for ?? g.gate))];
}

/**
 * How many probes each gate declares — the probe ledger's input (SG-A7).
 *
 * Keyed by the GATE a group probes, not by the group's own name: `guards` and
 * `per-case` are red-check's, and a ledger that counted them separately would
 * report that gate as having 17 probes when it has 35. Groups that probe no
 * gate are left out — the ledger's question is "does this gate have probes",
 * and they are not a gate's.
 */
export function probeCounts() {
  const byGate = new Map();
  for (const g of allGroups()) {
    const owner = g.for ?? g.gate;
    byGate.set(owner, (byGate.get(owner) ?? 0) + g.probes.length);
  }
  return [...byGate];
}
