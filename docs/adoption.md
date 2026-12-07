# Adoption — day one in a new repository

The order matters. Every step is reversible by deleting a file, and no step
blocks anybody until somebody decides it should.

## Step 0 — get the gates (1 minute)

One devDependency, zero transitive dependencies, any package manager:

```bash
npm i -D specgate      # or pnpm add -D / yarn add -D / bun add -d
```

Then `npx specgate <gate>` from anywhere in the project. Until the package is on
a registry (SG-E6), `npm i -D file:../specgate`, a git URL, or no install at all:

```bash
node /path/to/specgate/packages/cli/bin/specgate.mjs spec-gate --root .
```

All three shapes are the same code. **Nothing is added to the project beyond the
one devDependency** — no lockfile churn from transitive packages, no build step,
no workspace, and no opinion about which package manager you use. The gates
import each other by relative path for exactly this reason; a bare specifier
would need an install to resolve, and a probe holds the property in place.

**Pin it, and read the changelog when you move the pin.** The promise a version
number carries here is about verdicts rather than signatures — *a minor or patch
release may not turn a passing repository red* — and a check that is about to
start failing prints as a **note** for one minor version first.
`specgate doctor` lists every pending note with the version it bites in, and
`rules: { harden: ['CODE'] }` makes one fail today so the cost of the next minor
is a number before you take it. [releasing.md](releasing.md) is the whole
policy.

Measured: every gate and every probe runs on **Node 18, 20, 22 and 24** — the
376 of 2026-11-30 and SG-D6's 34 and SG-D2's 27 in later batches the same day, each probe on
each version, and **716 re-measured on 2026-12-02 in a fresh clone with no
install**, which is the shape that matters for you: it checks the commit rather
than somebody's working tree. Node 20's two timeouts in that batch were a load
average of 11.3 and pass in isolation.

Every gate's verdict line ends with ` · specgate <version>`, read from the
package's own manifest even when it is installed under a project that has a
different version of its own. Quote it when two repositories disagree about
what a gate said.

The skills in [`skills/`](../skills/) are plain markdown — copy them wherever
your agent setup reads skills from. This step is optional: a repository that
only wants the CI check needs none of it.

What does not come with them is any evidence that they will be INVOKED in your
setup, where they compete with everything else you have installed. Copy
[`docs/skill-triggers.md`](skill-triggers.md) too, run its protocol once, and
write your own answers into your copy — the probes in the `skills` pack read
this repository's record, not yours, because the skills a prompt is judged
against are the ones installed beside it.

If you take only one, take
[`implement-to-green`](../skills/implement-to-green/SKILL.md). It is the phase
where the temptation is to edit the failing test, and it is the half
`test-guard` cannot do: the gate refuses an undeclared edit, and the skill is
what an agent reads while it is deciding whether to make one — including the
cheaper disguises that are the same move (an `as any` over the diagnostic the
test was written to raise, an exact assertion loosened into a containment one, a
suite run with `--update`).

## Is it working? (SG-E4)

Four weeks in, somebody asks. The answer is a command, not a slide:

```bash
node tools/adoption-dashboard.mjs          # one row per repository
node tools/adoption-dashboard.mjs --write  # and record it, so the trend survives
```

Every number comes from a file somebody else wrote: the specs and statements
from the tree, the usable gates from the config, and the verdicts from that
repository's own `ready` ledger — which is the only column that is evidence of
anything having happened, and the only one a repository can be missing. A
repository that has never run the umbrella shows **no ledger**, with the reason,
and no amount of enthusiasm turns that into a pass. The standing output is a
generated table the repository commits; this framework keeps its own in the
private repository.

**If you put the dashboard on a schedule, read this first.** The run ledger
(`ready.ledger`) is local by default and usually gitignored, so a CI runner's
checkout does not have it. The dashboard therefore distinguishes three answers
rather than two — the ledger was **read**, the config declares **none**, or one
is declared and is **not visible to this host** — and a host that could not see
a ledger never replaces the numbers of one that did. Without that, the first
scheduled run turns the only row with any evidence in it into `— no ledger`,
written by a host that was never able to look (SG-E8).

## Step 0b — ask whether the adoption is correct (1 minute)

```bash
npx specgate doctor
```

Per gate: usable, or the **config key that is missing**, named. It runs no gate,
so it answers in milliseconds and cannot tell you anything passes — which is the
question `specgate ready` answers once the keys are filled in. Two commands, two
questions, and `doctor` is the one to run while you are still editing the config.

Your editor can complete that file:
[`spec/pipeline.schema.json`](../spec/pipeline.schema.json) is generated from the
defaults and committed. It is for completion, not a second gate — the rules a
schema cannot express are in `validate()` and described on their keys.

## Step 1 — a config and a first spec (20 minutes)

```bash
cd ~/work/your-repo
node ~/work/specgate/packages/cli/bin/specgate.mjs init --prefix ABC
```

That writes `specgate.config.mjs` and `docs/specs/ABC-1.md` from the template.
The gate will fail on the template until it is filled in, which is the point.

A repository that already has specs starts from a shipped preset instead and
overrides what differs:

```js
// specgate.config.mjs
import physarum from '../specgate/presets/physarum.mjs';
export default { ...physarum, ticketPrefixes: ['ABC'] };
```

Then measure before you decide anything:

```bash
node ~/work/specgate/packages/cli/bin/specgate.mjs spec-gate --json > /tmp/first-run.json
```

Then read them apart, which is what `tools/triage.mjs` is for — it prints each
finding with the source line that produced it, grouped by code:

```bash
node ~/work/specgate/tools/triage.mjs --root ~/work/your-repo --config ~/work/your-repo/specgate.config.mjs --code SG16
```

**Expect most of the first run to be the gate's fault, not the corpus's.**
Measured on the four repositories this framework was built from: 700 failures
on day one, 98 after reading them apart — **466 were defects in this
framework**, 136 were conventions the corpora already had and the config can
name, and 98 were real
(the private inventory). A corpus with
history will have its own version of that split, and the only way to find it is
to look at the lines.

## Step 1b — the branch scope, so history is not a wall

A corpus written before the rules existed will never be clean on day one, and
waiting for it to be is how adoption dies. `--touched` asks the question all
four source gates ask — *did THIS branch leave a spec unclean?* — measured from
the merge base:

```bash
node ~/work/specgate/packages/cli/bin/specgate.mjs spec-gate --touched --base origin/main
```

On the largest corpus that is 3 specs instead of 161. This is the form that
goes in CI; the corpus scope is the form that gives you a backlog.

## Step 2 — reporting only (week 1)

Run `spec-gate` and `gate-probes` in CI with the job allowed to fail.
Nothing blocks, nothing is required, everybody can see what it would have said.
This has been a day's work three times now.

Two files, copied from [`templates/ci/`](../templates/ci/) with the owner and a
pinned ref filled in — nothing is added to the project itself, no dependency and
no script:

```yaml
jobs:
  specgate:
    uses: <owner>/specgate/.github/workflows/gates.yml@<tag>
    with:
      specgate-repository: <owner>/specgate
      specgate-ref: <tag>
      gates: 'gate-probes spec-gate docs-links'
```

The second file exists because it watches label events and a workflow's triggers
cannot differ per job; [ci.md](ci.md) has the reason that matters (a job skipped
by an `if` reports `skipped`, which GitHub counts as a required check being
satisfied). Also in ci.md: which gates read the tree and which read the branch,
and what each one costs.

## Step 2b — name your own gates (10 minutes)

The moment any of this is required, the branch can edit it. Fill in
`gateChange.paths` — for a repository that consumes the gates rather than
containing them, that is the caller workflow and the config file, because the
config is the part that can turn a check off:

```js
gateChange: { paths: ['.github/workflows/*.yml', 'specgate.config.mjs'] },
```

Globs, where `*` stops at a slash. An empty list is **cannot run**, not a pass.

## Step 2c — what test-guard says on day one (5 minutes)

It needs no configuration: any file whose name carries a test suffix is
guarded, and the declarations are commit trailers
([spec/verdicts.md](../spec/verdicts.md)). Run it once on a branch and read two
things.

The first is the list of committed `.only`, `.skip` and `.todo` in your tree.
Measured across the four source repositories: **1 236 test files, zero of
them**, including the repository that has no such rule at all — so the honest
default is to judge the whole tree. If your list is long, start with
`testGuard: { inertScope: 'branch' }`, which judges the files your branch
touched and reports the rest as a note.

The second is whether it reports anything about files that are not tests. It
defines implementation BY EXCLUSION until you say otherwise, and the verdict
prints that it did. In a monorepo, name it instead — otherwise an ordinary
test-phase commit that also touches a lockfile reads as a mixed commit:

```js
testFiles: { impl: ['packages/*/src/**', 'apps/*/src/**'] },
```

A repository with spec-test lanes (a ticket directory, a case-file naming
convention) declares them in `testFiles.lanes`, and only then does an
unplaceable file inside a lane become **cannot run** — which is the point of a
lane, and the reason it is opt-in.

## Step 3 — spec-gate and test-guard block (weeks 2–3)

Once the corpus is clean enough that a failure means something. Pick **one**
team and take two real tickets through all three phases, in three sessions, with
the skills. red-check stays advisory in this step — it is the gate with the
sharpest edges and the most to say about a repository's test layout.

Before test-guard blocks, agree on one thing in writing: a failing spec test is
not edited. The gate can only make the edit loud, and the declaration it asks
for is a decision somebody has to be willing to make — `spec-conflict:` sends
the ticket back to the spec phase rather than letting the implementation phase
settle it alone.

## Step 4 — red-check blocks, review-present on, probes inside verify (month 2)

At this point the pipeline is load-bearing: a branch cannot merge without a spec,
tests proven red before the code, no bent tests, and a review by somebody who
did not write it.

Before this step, swap `redCheck.run` for `redCheck.adapter` if one of the
built-ins fits (`vitest`, `jest`, `node-test`) — it is the same one line, and it
is what turns on the check that the invocation itself worked. A command line says
how to run a file; an adapter also says which report the run should produce, so a
run that failed before loading the file is CANNOT VERIFY instead of the strongest
verdict this gate has. Measured on two real runners: a reporter name the
installed version does not have exits non-zero and reads as **crash-red**, once
blaming the test file's own import ([docs/adapters.md](adapters.md) §3). That is
a false proof, and it arrives exactly when a gate starts blocking.

## Step 5 — the open problems (month 3)

In the order in [weak-spots.md](weak-spots.md). W1 first, because it is the one
that decides whether the whole thing measures relevance or only provenance.

## Step 6 — a wave, only if you have a disagreement worth paying for (optional)

`specgate wave` is not part of adopting the gates and it is not on this path.
It is for the case where a statement can be implemented two defensible ways and
the argument would otherwise be settled by whoever is most insistent:
[physarum.md](physarum.md). It costs money, in a loop, unattended.

The order to try it in, if you do:

```bash
specgate doctor                   # its wave row: digger, hard checks, a ceiling, a per-file runner
specgate wave plan TICKET-1       # what one wave would cost, and where the month stands
specgate wave checks TICKET-1     # the map, and both checks RED at the base
specgate wave controls TICKET-1   # three negative controls, or no wave happens
specgate wave dig TICKET-1 --dry-run   # which tunnels both caps allow. Launches nothing
specgate wave trail spend         # afterwards: who ran what, at what cost
```

Two of the three controls are patches **you** write once and commit, because
"satisfy the public check without the behaviour" and "break a hard check" are
questions about your own code. Until they are there the controls are
cannot-verify and `dig` refuses — which is the point: a sensor nobody has seen
catch a planted tunnel is not a sensor.

Before the first one, one decision and one row in a file:
[credentials.md](credentials.md) — who owns the key, where it is stored, and
what `wave.usdPerMonth` is. `dig` refuses without that last one, because the
cap in the map is written by whoever runs the wave.

## The three things that have to be agreed up front

They are not technical and they are the whole risk:

1. **One repository to start in.** Not all of them.
2. **A gate change is a declared decision** — its own PR, a label, and somebody
   other than the author approving it. A gate the branch under test can edit is
   not a gate.
3. **Nobody merges around a red gate.** A gate that teams routinely override
   teaches everybody that a red check is a formality, and it is then worse than
   no gate at all.
