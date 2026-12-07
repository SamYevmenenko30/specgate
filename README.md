# specgate

A spec-first pipeline for agent-written code: three phases, fourteen gates that
judge them, and a probe set that proves the gates are alive.

It exists because the same pipeline has now been built four times — in four
repositories, four stacks, four dialects — and the copies cannot learn from one
another. Measured on 2026-11-24:

| | gate code | files | probes | specs | statements |
|---|---|---|---|---|---|
| corpus A (pnpm/Nx, NestJS, React Router) | 6 344 lines | 27 | 75 | 161 | 3 537 |
| corpus B (NestJS, Postgres) | 1 901 | 10 | 35 | 15 | 150 |
| corpus C (Fastify, React, Terraform) | 30 324 | 43 | 140 | 6 | 29 |
| corpus D (Unity 6, C#) | 6 600 + 2 026 (waves) | 25 + 7 | 107 | 3 | 46 |
| **total** | **45 169** | **105** | **357** | **185** | **3 762** |

Four implementations of the same questions. The two newest share 16 of 107
exported helpers **by name**, and none of them by implementation: 1 207 of the
1 907 lines of their shared spec parser differ. One of them knows that a gate
started through a symlinked path exits 0 having run nothing; the other three
still have that bug. That is the cost this repository is meant to remove.

## What is here today

Honest answer: eight gates and the umbrella that runs them, all five phase
skills, one reusable CI workflow, and the method written down.

```
specgate spec-gate      ✓ ported — 19 refusals, 50 probes, four real dialects,
                          corpus scope or --touched (what this branch changed)
specgate docs-links     ✓ ported — 11 probes; found 230 broken links in the
                          largest repository on its first real run
specgate board          ✓ ported — 15 probes; both board shapes (column folders,
                          or a flat board with the status in front matter)
specgate gate-change    ✓ ported — 17 probes; the branch that edits the gates
                          has to say so, in the history and not only on a label
specgate test-guard     ✓ ported — 23 probes; all four shapes of bending a test
                          (modified, added-then-bent, deleted, renamed+edited)
                          and the committed `.only` that is not a diff at all
specgate red-check      ✓ ported — 43 probes; every added test file must fail at
                          the merge base, one at a time, in a worktree of its
                          own — and every case added to a file that already
                          existed, one case at a time, by name. Every verdict
                          says WHY: a hook that failed is not a proof, and a
                          runner that never loaded the file is not a verdict —
                          it is held to the report its adapter promised
specgate ready          ✓ ported — 32 probes; one command, one block, and a
                          header that comes from machine statuses, never prose.
                          Every verdict carries a run FINGERPRINT (14 probes):
                          wall clock against the work the lanes report, load per
                          CPU, Node and platform — and a run nobody should read
                          is CANNOT VERIFY rather than a failure. A lane may
                          also be asked whether its failure REPRODUCES when the
                          failing unit runs alone (14 probes): one that passes
                          by itself failed in company, which is neither a defect
                          nor a pass
specgate ready-history  ✓ the recorded runs, and what differs between them
specgate lights         ✓ ported — the lane table, running nothing
specgate gate-probes    ✓ the gate that checks the others — 758 probes, one
                          addressable pack per gate and `--probe <id>` for one
                          probe by name. An id nobody matches is CANNOT RUN,
                          and a narrowed run says how many of the set it ran
specgate arch-check     ✓ ported — 32 probes; the tree agrees with the module
                          model — undeclared couplings, stale passports, cycles,
                          and a layer that should know no module. Two sources,
                          and the passport wins
specgate mutants        ✓ ported — 31 probes; does the test that cites S4 NOTICE
                          the defect? Six defect kinds read from the
                          statement's own words, one planted at a time in a
                          throwaway worktree, judged by whether THAT test
                          failed. `--plan` says what it would cost first
specgate merge-check    ✓ ported — 34 probes; the MERGE RESULT holds no number
                          two sides allocated, no count in prose that disagrees
                          with the records it counts, and no new reference by
                          line number. It reads the tree no checkout holds
specgate review-present ✓ ported — 43 probes; a non-author reviewed the code that
                          is on this branch NOW — per file, by content hash, so
                          a push costs only the files it touched
specgate review-post    ✓ posts a review in the shape that gate reads
specgate audit-present  ✓ ported — 73 probes; the branch's PROSE audit was
                          ANSWERED: every finding accepted or rejected by a
                          person, the prose it covered checked by content hash
specgate audit          ✓ the audit itself — a model, sampled twice, every quote
                          looked up in the file. Never exits 1
specgate citations      ✓ ported — 50 probes; every statement tested, every
                          citation resolving, and no test citing a statement
                          its own spec withdrew. 12 233 citations in 2.0 s
                          --qualify rewrites S4 as TICKET/S4 where it can prove
                          the ticket, and reports what it cannot
specgate wave           ✓ the wave harness — seven phases for a decision a spec
                          cannot settle by reasoning. Not a gate: one phase
                          costs money and runs agents unattended.
                          `plan` and `dig --dry-run` price a wave and launch
                          nothing; a per-wave cap AND a per-month ceiling are
                          enforced between launches, and `trail spend` says who
                          spent what. The key lives in the environment and a
                          secret in a committed file is refused
specgate cost           ✓ what a gate run costs, in MINUTES — and in money only
                          if you say what a minute costs. `--repo owner/name`
                          prices a real commit through the GitHub API, job by
                          job; with no repo it prices this one from its
                          recorded runs and says ESTIMATE. A billable zero is
                          classified (self-hosted, or a public repository)
                          rather than printed as free
specgate doctor         ✓ is my adoption correct? — per gate, running none of them,
                          and every rule that is still only a NOTE with the
                          version it starts failing in
specgate predictions    ✓ ported — 12 probes; did the REVIEWER predict the
                          behaviour? Each prediction names a statement and a
                          case, and the case is run at the head AND at the
                          merge base — `pass` there is a restatement, not a
                          prediction. A prediction that does not hold is not a
                          failure: an undisposed one is
specgate release-check  ✓ ported — 28 probes; is the version number a promise
                          anybody can read back? The changelog against the
                          manifest and the tags, and every code a gate can print
                          against the rule ledger — which is what makes "a minor
                          release will not turn your build red" checkable
specgate init           ✓ writes a config and a first spec
```

## What it costs per pull request

**16.66 runner-minutes**, over 28 jobs — and **2.8 s of that is the gates**.
Everything else is proving they still work. At GitHub's published Linux rate
that is **$0.13 a pull request**, and nothing at all for a public repository.

That number is this repository's own estimate, from 72 recorded local runs plus
a per-job overhead measured in two repositories whose CI really runs. A probe
holds it against [docs/ci.md](docs/ci.md), which derives it: this line was two
steps behind that page until one was written. It regenerates:

```bash
specgate gate-probes --json > /tmp/probes.json && specgate cost --probes /tmp/probes.json --rate 0.008 --currency USD
```

It says ESTIMATE because this checkout has no remote and its workflows have
never executed.

Measured where CI does run, on 2026-12-01: a real pull request in the largest
source repository is **82.8 runner-minutes over 22 jobs — of which the gates
are 8.3, ten per cent**; the bill is its browser suites and its build. In the
smallest, the one that adopted the probe discipline, the probe set is **73% of a
pull request**. So what a framework like this spreads is not gate minutes, it is
**probe minutes** — and `specgate cost --repo owner/name` is how you find out
which, per job, before the second repository adopts anything.

It reports minutes. Money needs `--rate`, because a minute of a GitHub-hosted
runner has a published price and a minute of your own cluster does not — and a
billable zero means "self-hosted" or "public repository", never "free".
[docs/ci.md](docs/ci.md) has the default split: what runs on every push, what
waits for the merge point, what waits to be asked.

**Nothing is unported.** There was a last line here reading
`wave   ✗ not ported` until 2026-11-30, and `lights` and `ready` were in it
until 2026-11-26 — two lines under their own `✓ ported`. Nothing read it, which
is the argument for the gates rather than against the list.

`review-present` is the one gate that writes: it sets a **commit status** on the
head SHA, so posting a review turns the check green without a new push. It needs
a forge and a token, which means **here it is CANNOT RUN** — this checkout has
no remote. That is the same honest verdict `red-check` gives here, for the same
kind of reason. `audit-present` is the second, and the same holds for it.

`audit` is the one command here that is **not deterministic**, and it is not a
gate: it asks a model whether the branch's prose is still true about the
branch's code. Nothing makes a sampler deterministic, so it samples twice,
unions by the block of prose each finding quotes, and carries the disagreement
into the artifact. Every quote is looked up in the file and the line replaced by
where the quote really is. It exits 0 or 2 — never 1, because an exit status is
the one thing that provably cannot carry this verdict (W7).

CI is one reusable workflow and two caller files — `uses:` and nothing added to
your project ([docs/ci.md](docs/ci.md), [templates/ci/](templates/ci/)). It has
never run: this repository has no remote yet.

It is **one zero-dependency npm package**, and that is the whole distribution
story: `npx specgate <gate>`. No install step, no lockfile, no workspace, no
opinion about npm against pnpm against yarn against bun. Measured: every gate
and every probe runs on Node 18, 20, 22 and 24 — the 376 then in the set, and
716 re-measured in a fresh clone on 2026-12-02 (Node 20's two timeouts there
were a loaded machine and pass in isolation; AGENTS.md carries the numbers)
re-measured after that port rather than inherited from the last one, and each
pack since (SG-D6's 34, SG-D2's 27, SG-D5's 73, SG-D3's 50) on the same four as
it landed.

An unported gate exits **2** (could not run) and names its backlog item.
Nothing in here pretends to work. A framework that ships non-working copies of
other people's scripts is the same defect as a stub that renders invented data.

## Use it in your repository

One devDependency, zero transitive dependencies, any package manager:

```bash
npm i -D specgate      # or pnpm add -D / yarn add -D / bun add -d
npx specgate init --prefix ABC
npx specgate spec-gate
```

One package, no transitive dependencies: `npm pack --dry-run` says 34 files,
63.6 kB. Until there is a registry entry (SG-E6 — the name is still free on
npm), the same thing from a checkout or a git URL:

```bash
npm i -D file:../specgate      # or: npm i -D git+<url>
```

and from no install at all, which is how CI does it:

```bash
node ~/work/specgate/packages/cli/bin/specgate.mjs spec-gate --root .
```

The skills in [`skills/`](skills/) are plain markdown — copy them wherever your
agent setup reads skills from. **All five exist**: `specgate` (run the gates),
`spec-harden` (phase 1), `tests-from-spec` (phase 2), `implement-to-green`
(phase 3, the one where the temptation is to edit the test) and `review`
(phase 4, where the agent is an adversary rather than a second author). None
hard-codes a path to the gates, and **eleven probes** hold them to the same
standard as the gates: every command they name exists, every declaration they ask for is one
`test-guard` parses, an unported gate is named as unported, and none carries a
source repository's own script.

Whether a skill **fires** is a decision a model makes from its `description:`,
and no probe reaches it. [`docs/skill-triggers.md`](docs/skill-triggers.md) is
the check run by hand instead — the prompts that must fire each skill, the ones
that must stay quiet, what happened, and the fingerprint of the description it
was run against — and six more probes keep that record complete, consistent
and current. Dispatch itself stays unmeasured, which is
[W6](docs/weak-spots.md).

## Start, as a checkout

```bash
node packages/gates/probes/run.mjs   # every probe; no install needed first
npm run verify                       # probes, then the three tree gates on this repo
npm run doctor                       # can each gate run here, and what is missing
npm run verify                       # the umbrella: every lane this repo declares
npm run quick                        # the inner loop — tree gates, no probes
node tools/adoption-report.mjs       # what adoption would cost a repository you point it at
node tools/adoption-dashboard.mjs    # whether a rollout is working, per repository
```

There is nothing to install: the repository has no dependencies and nothing in
it is imported by package name, so `npm`, `pnpm`, `yarn` and `bun` are all the
same here, and so is no package manager at all.

For a repository whose specs already exist, start from a preset in
[`presets/`](presets/) and override what differs, rather than forking a gate.

## Where to read next

| you want | read |
|---|---|
| the method itself | [docs/method.md](docs/method.md) |
| what each gate asks, and what it needs from your repo | [docs/gates.md](docs/gates.md) |
| how to adopt it, step by step | [docs/adoption.md](docs/adoption.md) |
| what this does **not** do yet, ranked | [docs/weak-spots.md](docs/weak-spots.md) |
| how a stack plugs in | [docs/adapters.md](docs/adapters.md) |
| how it runs in CI, and what it costs | [docs/ci.md](docs/ci.md) |
| what a version promises, and what an upgrade costs you | [docs/releasing.md](docs/releasing.md) · [CHANGELOG.md](CHANGELOG.md) |
| the skills, and how a skill gets loaded | [skills/README.md](skills/README.md) |
| whether a skill fires, checked by hand | [docs/skill-triggers.md](docs/skill-triggers.md) |
| the wave method (Physarum) | [docs/physarum.md](docs/physarum.md) |
| what a wave costs, and who holds the key | [docs/credentials.md](docs/credentials.md) |
| the spec file grammar | [spec/spec-format.md](spec/spec-format.md) |
| exit codes, verdicts, declarations | [spec/verdicts.md](spec/verdicts.md) |

## Decided on 2026-11-26, and what is still open

The name is **`specgate`** — unclaimed on the public registry when that was
measured on 2026-11-25, and kept. The licence is **proprietary**: `LICENSE` is
all rights reserved, and the manifest keeps `private: true` beside it, which is
the fail-closed state — `npm publish` refuses it. Reading the source is not a
licence to use it. A **gate change** needs its trailer and a
recorded reason; the rule that it needs an approval from somebody who is not its
author is written down and **not** in force, because with one person it has
nobody to approve.

Still open, and it is a backlog item rather than an oversight: nobody has
priced a gate run (W12). The reasoning behind each decision above is on card
SG-E6, which is in the repository this one was exported from.

## What is not in this repository

This is the framework. Three things stay in the repository it was exported
from, and the prose here names them where it used to link them:

- the **backlog** — 36 cards, one file each, sized, each carrying the
  measurement that justifies it. Cited by id (`SG-E6`, `SG-A2`), and those
  ids resolve to nothing here.
- the **inventory** and the **measurements** — the four closed codebases the
  pipeline was extracted from, named and counted per repository.
- the **dialect presets** for three of those four corpora.
  `presets/physarum.mjs` ships because it describes a dialect rather than a
  corpus; the keys every preset is built from are in
  [presets/README.md](presets/README.md).

The corpora appear here as **corpus A–D**, with their stacks and their
counts: the numbers are what the argument rests on, and the names belong to
the people who own those repositories. Ticket ids in fixtures (`ACME-1`,
`SIM-001`) are invented for the fixture.

The workflows in `.github/` had never executed: a repository with no remote
has no Actions to run them on. This one is where that stops being true.
