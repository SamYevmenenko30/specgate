# specgate

A spec-first pipeline for agent-written code: three phases, the gates that
judge them, and a probe set that proves the gates still work.

Zero dependencies, any package manager, Node 18+.

**Most of the mechanisms here, somebody shipped first.**
[docs/comparison.md](docs/comparison.md) names them, with dates, and it is
longer than the list of what is left. What is left is one boundary drawn in
four places: a refusal at EVERY unit rather than at one, could-not-verify kept
as a third outcome instead of being rounded towards a pass, and every
weakening recorded as a numbered code with a declaration instead of a silent
discard.

## What it is for

An agent writes code that passes. What a reviewer cannot see in the diff is
whether the tests it added could ever have failed, whether the spec it worked
from was decidable before the work started, and whether the behaviour it
changed is the behaviour somebody asked for.

specgate makes each of those a script with an exit code — **0 pass, 1 refuse,
2 could not run** — and "could not run" is never a pass. The verdict is the
product: a gate that cannot answer says so and names what is missing, rather
than passing quietly.

The same pipeline had been built four times before this existed, in four
stacks: **45 169 lines of gate code in 105 files**, and exactly one spec
section title common to all four. The two copies that were compared file by
file share **16 export names out of 107, and not one implementation**. The
copies could not learn from one another — one of them knew that a gate reached
through a symlinked path exits 0 having run nothing, and the other three still
had that bug. This is that pipeline once.

## The three phases

Each one runs in a fresh agent session and ends at a gate a script can decide.

| phase | the agent's job | what the gate asks |
|---|---|---|
| **spec-harden** | turn the ticket into numbered statements a test can fail | is every statement decidable, is every acceptance criterion mapped to one, and is every open question either answered or declared as blocking |
| **tests-from-spec** | write the tests while no implementation exists | does every added test file fail at the merge base — one at a time, in a worktree of its own, and every case added to a file that already existed one case at a time, by name |
| **implement-to-green** | write code until those tests pass | is the test still the one the spec asked for: not edited, not deleted, not renamed into something that passes, and no committed `.only` |

A fourth session reviews, as an adversary rather than as a second author, and
the review has to be present on the code that is on the branch **now** — per
file, by content hash, so a push costs only the files it touched.

[docs/method.md](docs/method.md) is the method in full.

## The gates

Seventeen of the commands below are gates. `audit` is not (it asks a model and
never exits 1), nor are `review-post`, `wave` and `cost` —
[docs/gates.md](docs/gates.md) says why. `specgate gates` is the live list, and
`specgate doctor` says which of them can answer in YOUR repository and what
each one is missing, running none of them.

```
specgate spec-gate      — 19 refusals, seven notes, 66 probes, four real
                          dialects, corpus scope or --touched (what this
                          branch changed)
specgate docs-links     — 11 probes; found 230 broken links in the
                          largest repository on its first real run
specgate board          — 15 probes; both board shapes (column folders,
                          or a flat board with the status in front matter)
specgate gate-change    — 17 probes; the branch that edits the gates
                          has to say so, in the history and not only on a label
specgate test-guard     — 23 probes; all four shapes of bending a test
                          (modified, added-then-bent, deleted, renamed+edited)
                          and the committed `.only` that is not a diff at all
specgate red-check      — 47 probes; every added test file must fail at
                          the merge base, one at a time, in a worktree of its
                          own — and every case added to a file that already
                          existed, one case at a time, by name. Every verdict
                          says WHY: a hook that failed is not a proof, and a
                          runner that never loaded the file is not a verdict —
                          it is held to the report its adapter promised
specgate ready          — 35 probes; one command, one block, and a
                          header that comes from machine statuses, never prose.
                          Every verdict carries a run FINGERPRINT (14 probes):
                          wall clock against the work the lanes report, load per
                          CPU, Node and platform — and a run nobody should read
                          is CANNOT VERIFY rather than a failure. A lane may
                          also be asked whether its failure REPRODUCES when the
                          failing unit runs alone (14 probes): one that passes
                          by itself failed in company, which is neither a defect
                          nor a pass
specgate ready-history  — the recorded runs, and what differs between them
specgate lights         — the lane table, running nothing
specgate gate-probes    — the gate that checks the others — 800 probes, one
                          addressable pack per gate and `--probe <id>` for one
                          probe by name. An id nobody matches is CANNOT RUN,
                          and a narrowed run says how many of the set it ran
specgate arch-check     — 32 probes; the tree agrees with the module
                          model — undeclared couplings, stale passports, cycles,
                          and a layer that should know no module. Two sources,
                          and the passport wins
specgate plan <path>…   — 12 probes; the constraints that already govern
                          the area a change touches: what the module declares, who
                          declares it back, which decision still holds, and what is
                          already owed there. No model — every line is a lookup
specgate mutants        — 35 probes; does the test that cites S4 NOTICE
                          the defect? Six defect kinds read from the
                          statement's own words, one planted at a time in a
                          throwaway worktree, judged by whether THAT test
                          failed. `--plan` says what it would cost first
specgate merge-check    — 35 probes; the MERGE RESULT holds no number
                          two sides allocated, no count in prose that disagrees
                          with the records it counts, and no new reference by
                          line number. It reads the tree no checkout holds
specgate review-present — 43 probes; a non-author reviewed the code that
                          is on this branch NOW — per file, by content hash, so
                          a push costs only the files it touched
specgate review-post    — posts a review in the shape that gate reads
specgate audit-present  — 73 probes; the branch's PROSE audit was
                          ANSWERED: every finding accepted or rejected by a
                          person, the prose it covered checked by content hash
specgate audit          — the audit itself — a model, sampled twice, every quote
                          looked up in the file. Never exits 1
specgate citations      — 50 probes; every statement tested, every
                          citation resolving, and no test citing a statement
                          its own spec withdrew. 12 233 citations in 2.0 s
                          --qualify rewrites S4 as TICKET/S4 where it can prove
                          the ticket, and reports what it cannot
specgate wave           — the wave harness — seven phases for a decision a spec
                          cannot settle by reasoning. Not a gate: one phase
                          costs money and runs agents unattended.
                          `plan` and `dig --dry-run` price a wave and launch
                          nothing; a per-wave cap AND a per-month ceiling are
                          enforced between launches, and `trail spend` says who
                          spent what. The key lives in the environment and a
                          secret in a committed file is refused
specgate cost           — what a gate run costs, in MINUTES — and in money only
                          if you say what a minute costs. `--repo owner/name`
                          prices a real commit through the GitHub API, job by
                          job; with no repo it prices this one from its
                          recorded runs and says ESTIMATE. A billable zero is
                          classified (self-hosted, or a public repository)
                          rather than printed as free
specgate doctor         — is my adoption correct? — per gate, running none of them,
                          and every rule that is still only a NOTE with the
                          version it starts failing in
specgate predictions    — 12 probes; did the REVIEWER predict the
                          behaviour? Each prediction names a statement and a
                          case, and the case is run at the head AND at the
                          merge base — `pass` there is a restatement, not a
                          prediction. A prediction that does not hold is not a
                          failure: an undisposed one is
specgate release-check  — 28 probes; is the version number a promise
                          anybody can read back? The changelog against the
                          manifest and the tags, and every code a gate can print
                          against the rule ledger — which is what makes "a minor
                          release will not turn your build red" checkable
specgate init           — writes a config and a first spec
```

## What it costs in CI

**Measured, not estimated: 6.68 to 7.97 runner-minutes over 30 jobs** — every
run this repository had by 2026-12-09, five of them, summed job by job through
the GitHub Actions API. Every one was billed nothing, because the repository is
public. Twenty-eight of those jobs are one probe pack each; the other two are
the tree gates and the same gate pointed at the demo corpus. The gates
themselves are 2.8 s of the total: all the rest is proving they still work.

Until those runs existed this page led with an estimate, 2.1 to 2.5 times the
measurement it has now:
**17.06 runner-minutes**, over 29 jobs — and **2.8 s of that is the gates**,
built from recorded local runs plus 20 s of assumed overhead per job. Those 28
jobs of assumed overhead are 9.67 minutes of the 17.06 on their own — more than
any of the four real runs cost in total. The estimate is still derived in
[docs/ci.md](docs/ci.md), and a probe holds the two pages to one number: a
chain that keeps two pages from drifting apart, and that never had anything to
say about whether the number was right.

`specgate cost --repo owner/name` prices a real commit through the GitHub API,
job by job. Here it refuses — `CS00 CANNOT RUN`, no completed `pull_request`
run, "nothing has been measured, which is not a cost of zero" — because this
repository has never had a pull request. Everything above is a push to the
default branch.

It reports MINUTES. Money needs `--rate`, because a minute of a GitHub-hosted
runner has a published price and a minute of your own cluster does not — and a
billable zero means "self-hosted" or "public repository", never "free".

Measured where CI does run: a pull request in the largest of the four source
repositories is **82.8 runner-minutes over 22 jobs, of which the gates are
8.3** — the bill is its browser suites and its build. In the smallest, the one
that adopted the probe discipline, the probe set is **73% of a pull request**.
What a framework like this spreads is not gate minutes, it is **probe minutes**,
and `--repo` is how you find out which, per job, before the second repository
adopts anything.

## Use it in your repository

One devDependency, no transitive dependencies, any package manager:

```bash
npm i -D specgate      # or pnpm add -D / yarn add -D / bun add -d
npx specgate init --prefix ABC
npx specgate spec-gate
```

Nothing here is imported by package name, so there is no install step to get
wrong: a checkout, a git URL and no install at all are the same code, and the
last of those is how CI does it.

```bash
node /path/to/specgate/packages/cli/bin/specgate.mjs spec-gate --root .
```

Every gate and every probe runs on Node 18, 20, 22 and 24.

CI is **one reusable workflow and one `uses:` line**, with nothing added to your
project's manifest ([docs/ci.md](docs/ci.md), [templates/ci/](templates/ci/)).
The three-way verdict survives it: the workflow reads the exit code and reports
it by name, because `run:` collapses every non-zero into "the step failed", and
a gate that could not run is not a gate that passed.

## Configuration

A repository has its own `specgate.config.mjs`, and the gates read it instead
of being forked. [presets/](presets/) is the shape of that: a dialect is data —
which sections a spec must carry, what a statement id looks like, where an
acceptance criterion may be homed, which directories hold test support rather
than tests.

[docs/adoption.md](docs/adoption.md) is the order to turn them on in: reporting
only in week 1, two gates blocking in weeks 2–3, the probe set inside `verify`
in month 2.

## The skills

[`skills/`](skills/) is plain markdown — copy it wherever your agent setup reads
skills from. Five of them: `specgate` (run the gates), one per phase, and
`review`. None hard-codes a path to the gates, and eleven probes hold them to
the same standard as the gates: every command they name exists, and every
declaration they ask an agent to write is one `test-guard` can parse.

Whether a skill **fires** is a decision a model makes from its `description:`,
and no probe reaches it. [`docs/skill-triggers.md`](docs/skill-triggers.md) is
the check run by hand instead — the prompts that must fire each skill, the ones
that must stay quiet, and the fingerprint of the description it was run
against. Dispatch itself stays unmeasured, which is
[W6](docs/weak-spots.md).

## Where to read next

| you want | read |
|---|---|
| the method itself | [docs/method.md](docs/method.md) |
| what each gate asks, and what it needs from your repo | [docs/gates.md](docs/gates.md) |
| how to adopt it, step by step | [docs/adoption.md](docs/adoption.md) |
| what this does **not** do yet, ranked | [docs/weak-spots.md](docs/weak-spots.md) |
| which of these mechanisms somebody else shipped first | [docs/comparison.md](docs/comparison.md) |
| whether this can do the grooming, measured | [docs/grooming.md](docs/grooming.md) |
| how a stack plugs in | [docs/adapters.md](docs/adapters.md) |
| how it runs in CI, and what it costs | [docs/ci.md](docs/ci.md) |
| what a version promises, and what an upgrade costs you | [docs/releasing.md](docs/releasing.md) · [CHANGELOG.md](CHANGELOG.md) |
| the skills, and how a skill gets loaded | [skills/README.md](skills/README.md) |
| the wave method (Physarum) | [docs/physarum.md](docs/physarum.md) |
| what a wave costs, and who holds the key | [docs/credentials.md](docs/credentials.md) |
| the spec file grammar | [spec/spec-format.md](spec/spec-format.md) |
| exit codes, verdicts, declarations | [spec/verdicts.md](spec/verdicts.md) |

## Licence

Proprietary — see [LICENSE](LICENSE). The source is published for reading and
evaluation; using it needs written permission.

This repository is the framework itself. Prose under `docs/` cites decision
cards by id (`SG-E6`, `SG-A2`): those cards, the measured inventory of the four
source repositories and three of the four dialect presets stay in the private
repository this one is exported from, which is why such an id resolves to
nothing here.
