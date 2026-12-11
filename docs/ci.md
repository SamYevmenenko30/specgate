# CI: one workflow, two callers, a measurement, and where the money goes

A gate that only runs on the author's machine is a suggestion. This is how the
gates run in CI — once, from one file, for every repository that adopts them.

## The split that matters is not cheap against expensive

It is **what a gate reads**.

| | reads | needs | where it runs |
|---|---|---|---|
| **tree gates** | the working tree as it stands | a config file | every push, and locally in `npm run verify` |
| **branch gates** | the commits between the merge base and HEAD | full history, a base ref, sometimes the PR's labels | the pull request |

`spec-gate`, `docs-links`, `board` and `gate-probes` are tree gates: they say
the same thing on a laptop and on a runner, and a shallow checkout is enough
for most of them. `gate-change`, `test-guard` and `red-check` are branch gates
— and that is why none of the three is in `npm run verify`. Their subject
is what the branch has committed, so an edit you have not committed yet cannot
satisfy them: a tree-level version would be red for the whole time you were
working and green the moment you stopped. `gate-change` reports working-tree
edits as a note and judges the commits.

`test-guard` is a branch gate with one tree-level question inside it: whether a
committed test RUNS. A `.only` left anywhere silences its file for everybody
from then on, so that part reads the tree rather than the diff — and it reads
the working tree, which in CI is the checkout of the commit under test and in a
pre-commit hook is the edit you are about to make.

The second axis is cost, and here it is lopsided in a way worth knowing.
Measured on this machine, this repository and the largest source corpus. The
rows that read THIS repository were re-measured on 2026-12-03 from the run
ledger's last green full run (load 5.08 on 16 CPUs), because what they read had
grown underneath them — 35 cards to 40, 68 links to 347, three gate-change globs
to eight — and a table of times against stale inputs reads as a slowdown that
never happened:

| | time | what it read |
|---|---|---|
| `spec-gate` | 127 ms | the demo corpus |
| `docs-links` | 193 ms | 347 links in 72 files |
| `board` | 160 ms | 40 cards |
| `gate-change` | 702 ms | 8 globs, one `git diff` each |
| `test-guard` | 330 ms | this repository's own history |
| `red-check` | 1.26 s | 3 added test files, a worktree, `node --test` on each |
| `ready --quick` | **0.62 s** | the three tree gates, no probe set — the inner loop |
| `ready` | **7.1 min** | ten lanes on this repository, of which the probe set is 426 s — and 77.67 to 600.02 s across its own 45 recorded runs |
| `spec-gate` on the big corpus | 366 ms | 161 specs, 3 527 statements |
| `spec-gate --touched` there | 230 ms | the 3 specs that branch changed |
| `docs-links` there | 470 ms | 3 125 links in 550 files |
| **`arch-check` on the two corpora** | **1.4 s** / 310 ms | 17 passports + 39 edges in 1 626 files; 6 modules + 7 edges in 127 |
| `arch-check` here | 152 ms | 3 packages, 3 edges, 62 files |
| **`merge-check` on the big corpus** | **1.7 s** | the merge result of 3 819 files: 4 number spaces, 908 citations — 16 findings and 33 collisions it declined to blame on the branch |
| `merge-check` here | 573 ms | 145 files, one declared space in one document, two prose claims |
| **`citations` on the big corpus** | **2.0 s** | 12 233 citations in 1 167 test files against 3 159 statements: 51 that do not resolve, **44 orphans**, 1 506 statements no test cites |
| **`mutants --plan` on the big corpus** | **10.3 s** | 3 527 statements → 1 603 measurable and **9 027 mutants**, which is 9 027 test runs. Nothing is run by `--plan`, and that is the point: see below |
| `mutants --plan --touched` there | 5.4 s | the branch's own specs: 206 statements, 111 measurable, **616 mutants** |
| `mutants --plan --spec <one>` there | 990 ms | 5 statements, 3 measurable, **18 mutants** |
| **`test-guard` there** | **2.8–3.3 s** | 31 guarded changes, **and 1 167 test files read** |
| **`gate-probes`** | **368 s at load 4.9** · 410 s at load 5.7–10.3 · and once, 7.3 HOURS | one process per probe — the per-group table below has what each one costs, and the seven hours are explained under it |

So the expensive part of this pipeline is not running the gates — it is
**proving they still work**. Every gate in the set together is under five
seconds on the largest corpus available; the probe set is ten times that,
because each probe spawns a process, several initialise a git repository, and
eight copy the whole package into a fake `node_modules` to prove it runs with no
install in any config dialect.
That is still nothing, and it is the number to watch as the remaining gates are
ported, and **nothing is left to port**: the `wave` harness came over on
2026-11-30 (SG-E1) and is the one pack that is genuinely slow, because its
probes clone a repository several times and run a test runner inside each clone.
The probe
count is not written here: `specgate gate-probes` prints it, and three cards in
a row left a stale one in this file's prose.

**The probe set's wall clock is not a property of the probe set**, and that is
worth stating because it is the one number here somebody will quote. The same
157 probes on the same tree, four times on one machine within an hour: **39 s,
76 s, 122 s, 145 s**. Nothing changed but the load average, which was **20.75**
during the slowest run. Every probe spawns a process and the heaviest groups
also initialise a git repository per fixture, so the set is process-spawn and
I/O bound and it measures whatever else the machine is doing. The ledger says
the same thing over a longer window: **77.67 to 401.92 s across this lane's own
34 recorded runs**, which is why `specgate cost` reports a lane's last run and
its spread and never their mean.

**And once, on 2026-12-01, 7.3 HOURS** — the same 654 probes that take six and a
half minutes, with six of them dying on spawnSync timeouts. All six passed in
isolation afterwards: the host slept inside the run. Worth recording because it
defeats this repository's own instrument for exactly that. The run fingerprint
(SG-D7) catches time a run spent not working by comparing the umbrella's
stopwatch against the probes' own `sumMs` — and when the sleep lands INSIDE each
probe's measured region, both numbers grow together and agree. `sumMs` was
26 263 052 against 7.3 hours of wall clock: consistent, and wrong. What catches
it is a per-probe time against its own history — 40 s average where these
probes average 0.6 s — which is the other reason `gate-probes --json` carries
per-probe timings now.

What to read instead is the per-group cost. Re-measured 2026-12-01 on the whole
set — **715 probes, 366.0 s of probe time**, at a load average of 5.6 (795
since then; the per-group split below is not re-timed) — with every number
taken from `gate-probes --json`, which carries a per-probe time for exactly
this reason.

What was added after that measurement: SG-D8, SG-E8, SG-D9 and SG-D10; the
README-count probe and the one that pins the pair below; the three that hold a
NARROWED probe lane to the gates it asked about; the one that holds every
reader of `SPECGATE_BASE_REF` to treating an empty one as unset; the one that
makes a gate absent from the default set say why; the three that refuse a
mutation run which planted nothing; the one that holds `mutants.subjects` to
what it actually does; the three that ask of a crash-red CASE what this
framework has always asked of a crash-red file; and the one that holds
`assertion-red` to carrying the message it was given; and the twelve of the
`plan` pack, three of which are output defects that gate had the first time it
was pointed at a real corpus.

Three rows of an earlier version of this table had the
wrong probe count in them, and the version before that still said "the set is
207 now":

| group | cost | probes | ms each | why |
|---|---|---|---|---|
| `wave` | **104.0 s** | 62 | 1 678 | the dearest by a long way: a scratch repository cloned several times per probe, with a real test runner inside each clone |
| `wave-budget` | 34.9 s | 24 | 1 453 | the money and the key — cheap rules, but most of them still drive a whole phase |
| `review-present` | 29.4 s | 43 | 684 | 27 of them build a git repository, write a stub forge's canned thread and run the gate |
| `audit-present` | 26.5 s | 73 | 363 | half pure functions over real model output, half a repository with a stub agent on the command line |
| `merge-check` | 24.7 s | 34 | 727 | every probe builds a git repository, and four give the BASE commits of its own |
| `mutants` | 22.1 s | 27 | 820 | every probe builds a repository and runs a real `node --test`, several of them twice |
| `red-check` | 16.2 s | 17 | 952 | a git repository **and a second checkout of it**, plus a command per added file |
| `test-guard` | 12.1 s | 23 | 528 | a git repository with two or three commits each |
| `causes` | 12.0 s | 7 | **1 717** | why a file was red — the dearest probes in the set, a real runner each |
| `adapters` | 11.2 s | 31 | 360 | 13 pure-function refusals; the rest a repository and a real `node --test` |
| `gate-change` | 10.2 s | 17 | 599 | the same shape as test-guard |
| `citations` | 9.1 s | 50 | 182 | half pure functions over the citation grammar, half a git repository |
| `per-case` | 8.9 s | 7 | 1 277 | a repository, a second checkout, and a real runner once per case |
| `spec-gate` | 8.3 s | 50 | 167 | a scratch directory and one process each |
| `guards` | 7.9 s | 12 | 656 | the service and HEAD guards, most of them a full gate run |
| `ready` | 6.9 s | 17 | 528 | ten scratch repositories, two pure-function checks of the law, one 600-link fixture for the pipe, and four for SG-D8's probe-ran rule |
| `arch-check` | 6.4 s | 32 | 200 | half pure functions over the YAML subset and the export scanner, half a scratch repository with a model in it |
| `fingerprint` | 5.0 s | 14 | 356 | the three flake shapes are pure functions; the five end-to-end ones each run a real `ready` |
| `package` | 3.7 s | 9 | 413 | three of them copy the whole package into a fake `node_modules` |
| `board` | 3.0 s | 15 | 199 | some with history |
| `cost` | 1.9 s | 16 | 119 | eleven pure; five drive the CLI, one of them with a stub `gh` on PATH |
| `release-check` | 4.5 s | 28 | 161 | twenty-two pure reductions over a changelog and a ledger; six drive the gate against scratch repositories, one of them against this one |
| `docs-links` | 1.3 s | 11 | 116 |  |
| `skills` | 1.1 s | 17 | 63 | string scans over five files and one hand-run record |
| `adoption` | 0.9 s | 18 | 68 | twelve pure reductions over a ledger; six drive the dashboard against scratch repositories, one of them hiding a ledger between runs (SG-E8) |
| `contract` | 0.4 s | 9 | 42 | the config contract and `doctor`, mostly pure |
| `coverage` | 0.4 s | 10 | 35 | reads this repository's own tables and workflows |
| `test-files`, `test-cases`, `readers` | **under 50 ms** | 49 | **1** | pure functions: no process, no fixture, no git |

**Thirty-three groups, twenty-nine CI jobs**, and the difference is worth knowing
before you price the matrix: `guards`, `per-case` and `causes` are red-check's
and run in its one job, and `contract` is doctor's. Billing the matrix by group
charged 29 checkouts against a matrix that has 26 — measured while writing
`specgate cost`, which is why the runner now reports a probe's pack as well as
its group.

The `adapters` row is from a different run (load 16.8 against the table's own
conditions) and is in the table rather than beside it because its SHAPE is the
lesson: 13 of its 29 probes are pure-function refusals costing nothing, and the
mean of 524 ms is entirely the other half, which each build a repository and run
`node --test` in it — two of them twice, because the pair IS the measurement. A mean over two populations three orders of magnitude apart
is a number about the mix, not about the work — which is the same warning the
paragraph above gives about the set's wall clock.

The spread is the lesson for porting the rest: **0.7 ms** for a probe over a
pure function, ~560 ms once it needs a git repository, ~1 400 ms once it needs a
second checkout and a real runner. Three orders of magnitude. All three are
worth having; only the first is worth having fifty of — 24 of them together cost
**1.2% of one** per-case probe.

`red-check` is the most expensive gate to probe for the same reason it is the
most expensive to run: every probe makes a repository, checks the merge base out
again beside it, and runs a command per added file. Its own gate run is 1.26 s
for three files against `node --test`; a real suite's startup is what sets that
number in a real repository, and it is per file by design.

The two `ready` rows are the whole argument for `--quick`. The umbrella's own
work is milliseconds — it spawns six children and reads six JSON documents — so
its cost IS its lanes, and **the probe set is 99% of the full run**. A first
version of `--quick` included the probes and measured 216 s of a 217 s run; an
inner loop that costs four minutes is not one, so the probes are not in it and
the block says so rather than letting a fast run look complete.

`test-guard` is the first gate whose cost is not constant, and it is worth
knowing where it goes. Of its 2.8 s on the big corpus, **1.2 s is reading and
scanning every tracked test file** — 12.7 MB at about 10 MB/s — because the
rule that a committed `.only` silences its whole file is a question about the
tree's present state, not about who last touched it. That scan was 2.4 s before
the case scanner's hot loop stopped calling a regex per character; the rest of
the gate is five `git` invocations. A repository with ten thousand test files
would pay about ten seconds, which is the point at which
`testGuard.inertScope: 'branch'` stops being an adoption setting and becomes a
cost one. The scan still reads the whole tree in that mode, deliberately — the
findings outside the branch become a note, because "you have twenty-three
switched-off tests elsewhere" is exactly what an adopter needs to see once.

## What it costs in a repository whose CI actually runs

Everything above is a laptop. On 2026-12-01 three real repositories were
measured through the GitHub Actions API — the full numbers are in
the private measurements,
and `specgate cost --repo owner/name` reproduces any of them. Runner minutes
here are the sum of each job's own duration, which is what somebody paid for;
a run's wall clock is a different and much smaller number.

| | a pull request | the merge point | the gates' share |
|---|---|---|---|
| the largest source repository, self-hosted | **82.8 min**, 22 jobs | **161.1 min**, 30 jobs | **10.0%** — 8.3 of the 82.8 |
| the smallest, GitHub-hosted, public | **9.0 min**, 4 jobs | — | 20%, and the PROBE SET is 73% |
| this repository | an estimate: **17.06 min**, 29 jobs | — | all of it |

The two real rows are from 2026-12-01. This repository's own row is not a
measurement and moves with every recorded run: **re-run on 2026-12-03** from 72
recorded runs and a 742-probe `gate-probes --json`, which is lower than the
16.92 it said that morning. The fall is the probe lane's own spread — 77.67 to
600.02 s across its 48 runs — and not a cheaper pipeline. A probe holds the
README's headline against this row, because the README was two steps behind the
series ([weak-spots.md](weak-spots.md), W12) until one was written.

**Measured, 2026-12-09.** This repository now has runs of its own: five, 30
jobs each, **6.68 to 7.97 min** summed job by job through the Actions API, so
the row above is 2.1 to 2.5 times the lowest of them. Twenty-eight jobs of the
20 s per-job overhead the estimate assumes come to 9.67 min on their own, more
than any real run cost in total. The row stays, labelled an estimate, because
the probe chain is built on it and because what it got wrong is the lesson:
[weak-spots.md](weak-spots.md), W12.

Three things in that table are worth more than the numbers.

**The gates are not the bill.** The claim this document carried since November —
84% of one repository's CI minutes in one browser suite — is reproduced, and it
was never a gate: it is a Playwright suite, and calling it a gate was this
document's own mistake. At the merge point the browser shards are **86.3%** of
161 minutes. On a pull request they are **29.9%** of 83, because that
repository moved the full suite to the merge point and kept the changed-spec
shards on the PR. The gates it runs — spec-gate, red-check, test-guard, a
gate-guard, a PR checklist, review-present — come to **8.3 minutes of 82.8**.

**What a framework spreads is probe minutes, not gate minutes.** In the
smallest repository, which adopted the probe discipline, `gate-probes` is
**73% of a pull request's CI** — 392 s of 538. That is the number to watch as
this spreads, and it is the one SG-B5 found locally and could not price.

**A zero is not free.** The expensive repository's runners are self-hosted, so
GitHub's billable minutes are **`"billable": {}`** — nothing. The cheap one is
public, so its billable minutes are **0** as well. The same zero, for opposite
reasons, and `specgate cost` prints which one it is rather than a currency
symbol. With no `--rate` it reports minutes and no money at all: a minute of a
hosted runner has a published price and a minute of your own cluster does not.

## The default split: every push, the merge point, on demand

The axis above is what a gate READS. This one is what it COSTS, and it is the
only question management will ask.

| bucket | what belongs in it | here |
|---|---|---|
| **every push** (and every PR) | anything whose cost is in seconds: every gate in this framework, and the one probe per pack that proves the pack is not dead | the nine lanes that are not the probe set — **2.8 s in all** — and `--probe baseline`, 21 probes in **21.9 s** |
| **the merge point** (push to the default branch) | anything whose cost is in minutes and whose signal is about the merged result rather than about this edit | the full probe set: 795 probes — 784 when the 7.2 min of probe time and the **17.06 runner-minutes** across 29 jobs were measured |
| **on demand** | anything that spends money, or hours | `specgate wave` (an API key, in a loop), `specgate mutants` (9 027 mutants on the largest corpus), `specgate audit` (a model) |

A lane declares its bucket where the lane is declared — `ready.steps[].when`,
one of `push`, `merge` or `demand`. `push` is the default, deliberately the
expensive direction: a lane whose bucket nobody wrote should run more often
rather than less, because a cost default that silently stops checking is the
wrong way round. `ready` ignores `when` and runs every lane a repository
declares — it is what an author runs before a pull request. The readers are
`specgate cost`, which totals the buckets, and a probe that holds this
repository's own workflows to them.

**The threshold, since the card asks for one:** move a lane to `merge` when its
runner minutes per push are worth more than the hours between a defect landing
and the merge point catching it. In the measured repository that was the browser
suite at 139 minutes a push. **In this repository nothing crosses it** — the
whole probe set is 15.14 runner-minutes, $0.12 at GitHub's published Linux rate
and nothing at all for a public repository — and this is
the one repository where almost every branch edits a gate, so the planted-defect
probes belong on the pull request. Everything here is declared `push`, and that
is a measurement rather than an oversight.

**What this document got wrong until 2026-12-01**, found by writing the split
down: three of the nine lanes `ready` declared then — `arch-check`, `merge-check` and
the demo corpus — were in **no workflow at all**. `npm run verify` was green, CI
was green, and three of the things this repository says it requires ran on
whoever happened to run the umbrella. `arch-check` is in the tree caller now,
`merge-check` with the branch gates, the demo corpus has a job of its own, and
`every-push-lane-runs-in-ci` in the coverage pack is what keeps it that way.

## A third workflow, and it is not a gate

`adoption.yml` (SG-E4) is a weekly job, a button and a push trigger that runs
`tools/adoption-dashboard.mjs --write` and commits what it measured. **It is
not in this repository**: it reads a list of local checkouts and commits a
generated table, and both of those stay private. What follows is its design.
It measures and never fails a branch — there is no adoption number that is a build
failure, and a threshold here would be somebody else's rollout plan.

It is the one place in this repository where a `paths:` filter is safe, and the
reason is the rule's own shape: the trap is a REQUIRED check that never
reports, because a check GitHub never hears about blocks for ever while a
`skipped` one counts as satisfied. This job reports no required check at all,
so filtering it costs nothing.

What a runner can SEE is why the dashboard appends rather than rewrites: it has
a checkout of this repository and nothing else, so the four source
repositories' rows come from a developer's machine and go visibly stale — with
a date — instead of being deleted every Monday. The committed file is a view of
`docs/measurements/adoption.jsonl`, which is the trend.

It has never run — it is not in this repository — and it carries one decision
nobody has made: `contents: write` and a bot identity committing to the
default branch. The alternative is an artifact somebody commits by hand,
which keeps the history human and loses the schedule's point. It belongs
with whoever ends up running the schedule.

## The shortest version: two lines in the job you already have

The gates are one zero-dependency package, so a repository that installs it
needs nothing from this document:

```yaml
      - run: npx specgate gate-probes
      - run: npx specgate spec-gate --touched --base "origin/${{ github.base_ref }}"
```

No install step of ours, no setup, no workflow to adopt. Everything below is for
repositories that would rather not touch their `package.json` at all — the gates
are then checked out from the framework's own repository and run against yours,
which also means the branch under test cannot edit them.

## Two callers, and the second one is not optional

[`.github/workflows/gates.yml`](../.github/workflows/gates.yml) is the reusable
workflow: `on: workflow_call`, inputs for the gate subset, the checkout depth,
the base ref and where the gates live. The callers decide *when*.

This repository has two, and an adopting repository needs the same two
([templates](../templates/ci/)):

- [`ci.yml`](../.github/workflows/ci.yml) — code events only, the tree gates.
- [`gate-change.yml`](../.github/workflows/gate-change.yml) — the same events
  **plus `labeled` and `unlabeled`**, the branch gates: `gate-change` and
  `test-guard`. Both read a declaration that can arrive as a label, so a label
  applied after the run has to re-run them.

They cannot be one file, because a workflow's triggers cannot differ per job. A
label event re-runs every job in the workflow it reaches, and the obvious fix —
a job-level `if` that skips the expensive gates on label events — is worse than
the cost it saves:

> A job skipped by an `if` reports conclusion **`skipped`**. GitHub counts
> `skipped` as satisfying a required check, and the ruleset keeps only the
> **latest** run per check name. One label click then re-reports a gate as
> skipped on the same head SHA, overwriting a red verdict, and the merge button
> lights up.

A required check that never reports at all **blocks**, which is the safe
direction. A required check that reports `skipped` does not. So: a workflow that
watches labels holds only gates cheap enough to re-run for free, and no job in
it carries an `if`.

### Two opposite failures, and they are easy to conflate

They are not the same mistake, and the fix for one is the cause of the other.
The template this repository shipped before today had both claims in it — rule
1 in its header describing the first, and a job-level `if` in its second job
causing the second — which is how it got deleted.

| you write | what happens | the required check |
|---|---|---|
| a **workflow-level** `paths:` filter | the workflow never starts, so the check never exists | **never reports → the pull request waits forever** |
| a **job-level** `if:` | the workflow runs, the job reports conclusion `skipped` | **counted as satisfied → the merge unblocks** |

Hence the rule the sources arrived at: *a paths filter belongs inside the job.*
The job always runs and always reports; a step inside it decides whether to do
the expensive part. There is no paths filter here at all — every gate in this
set is under half a second, so there is nothing to skip — and that is the honest
state of it rather than a design: the rule is written down for the gate that
will need it (red-check, SG-A5), not demonstrated by this YAML.

The same rule names the checks. A caller job's name and the called job's name
make the check name together — `tree / gates` and `branch / gates` here — and
two workflows must never produce the same one.

## What the workflow refuses to get wrong

**The three-way verdict survives.** A `run:` step collapses every non-zero exit
into "the step failed", which throws away the distinction the whole exit
vocabulary exists for. So the workflow reads the code and names it: `pass`,
**FAIL**, **CANNOT RUN — not a pass**, **CRASHED (exit n) — the gate itself is
broken**. All of them except the first block the merge; a human reading the job
summary can still tell whether to fix a spec or fix a checkout. A crash is its
own word because a gate that dies with 127 is not a gate that found something.

**The gates can come from outside the branch.** With `specgate-repository` set,
the gate code is checked out from the framework's repository and the branch
under test cannot touch it. Without it, the caller *is* the framework — which is
this repository's own situation, and why `gate-change` exists.

## gate-change, and what it can and cannot do

On a pull request, CI runs the workflows and the gate code **from the branch**.
A branch that weakens a gate is therefore checked by the weakened gate. Probes
do not help: they run from the branch too. Nothing a machine does inside that
branch closes the hole — so the gate's job is to make it **loud**, never quiet:

- the `gate-change` **label** — the decision where a reviewer sees it;
- a `Gate-change: <why>` **commit trailer** — the same decision, with a reason,
  in the history for good. A label can be peeled off after the merge and leave
  no trace that anyone decided anything.

Either satisfies it. The trailer must carry a reason (at least a sentence, the
same threshold the board asks of a spec waiver); a label has no room for one,
which is why it is enough alone.

Three refusals, and the third is the one the source implementation lacks:
`GC01` an undeclared gate change, `GC02` a declaration with no gate change —
a stray exemption is how an exemption stops meaning anything — and `GC03` a
trailer whose reason is not a reason. An empty `gateChange.paths` is **cannot
run**, never a pass: a watch list of nothing is a gate that passes every branch.

### The pathspec that matched too much

`gateChange.paths` takes **globs**, where `*` stops at a slash, and the gate
turns each into a `:(glob)` pathspec itself. That is not a flourish. Measured in
the source repository:

```
git ls-files -- 'scripts/*.ts'          → 18 files
git ls-files -- ':(glob)scripts/*.ts'   → 12 files
```

In a default git pathspec `*` crosses slashes, so the six extra are
`scripts/legacy-migrate/**` — a migrator's sources and two of its fixtures. The
label was being demanded for editing test data, and a label demanded for
nothing is a label people learn to apply without reading. `gateChange.except`
carves paths back out for exactly that case, in the same dialect; a path
carrying its own pathspec magic is refused, so there is only ever one answer to
"does `*` cross a slash".

The gate prints a **per-glob count** whenever anything matched. An
over-matching glob is invisible in a union of file names and obvious in a count.

### In this repository it fires on almost every commit

`paths` here is `packages/**`, the workflows and the config — and this
repository's product *is* the gates, so nearly every commit touches one. That
is the honest reading, not a misconfiguration: here every branch really can
edit its own judge. What the gate buys is the reason, written into a commit
message that survives the merge. In an adopting repository the list is two or
three lines (the caller workflow, and the config that can turn a check off) and
it fires rarely.

## Adopting it

Two files, copied from [`templates/ci/`](../templates/ci/), with the owner and
a pinned ref filled in. Nothing is added to your project: no dependency, no
script, no `node_modules`. Pin a tag or a commit, never a branch — a floating
gate set changes under you, and the day it does you will be reading your own
diff for the cause.

The framework is checked out into `.specgate` inside the workspace, because
`actions/checkout` cannot write outside it. `.specgate` is therefore in the
default `docsLinks.skipDirs`: without it the link gate would read the
framework's own 56 documents as if they were yours.

**There is no install step in the workflow**, and that is not an omission:
nothing in the package is imported by package name, so there is nothing to
resolve — no lockfile, no workspace, no corepack, and no opinion about your
package manager. The gate runs against an unrelated repository through
`--config` and `--root`:

```
$ node packages/cli/bin/specgate.mjs docs-links --config <that repo's preset> --root ~/work/<that repo>
[docs-links] ✓ 133 relative link(s) in 65 file(s)
```

## What has not been run

**The first real run, 2026-12-07.** 30 jobs, 28 of them green: 26 of the 28
probe packs, plus the tree gates against this repository and the demo corpus. The check names this
page predicts are the ones that appeared — `tree / gates` and
`packs (<name>) / gates`. Two packs were red, and NEITHER defect could appear
on a laptop: `merge-check` read the empty `SPECGATE_BASE_REF` this workflow
sets on a push event as a ref whose name is `""` (30 of its 34 probes), and one
`adoption` probe asserted the host kind of the machine it was written on, which
a runner is not. Both are fixed and each is pinned by a probe that fails
against the old code. What this run still says nothing about: required checks,
`skipped` counting as one, and rulesets — this repository has none of them, so
those claims below still come from the four source repositories.

**Five runs by 2026-12-09.** 30 jobs each; the four of 2026-12-07 and one
since, and every run after the two defects above were fixed is green end to
end. Summed job by job through the Actions API: 7.97, 7.78, 6.83, 6.68 and
6.77 runner-minutes, newest last. That range is this
repository's own cost, and `specgate cost --repo` still refuses to price a pull
request here, because there has not been one.

**None of these workflows had ever executed** while the repository they were
written in had no remote (SG-E6: name, home, licence, owner), so there was no
Actions to run them on, and every claim above about GitHub's behaviour comes
from the four source repositories rather than from this YAML. The sequence the workflow performs —
fresh clone, link-only install, gates against another repository's root — is
rehearsed locally and reported above with its numbers. That is a different
thing from a green check, and it stayed listed as unmet on SG-B5 until there
was somewhere to push.
