# Adapters — where a stack plugs in

A gate asks a question about a repository. Four of the nine need to know
something about the stack to ask it, one needs to know where its pull requests
live, and the rest need only markdown and git. The seam is what makes this a
framework instead of a fifth copy, so it is drawn explicitly here, and
the inventory in the private repository (§3) is the evidence that it is drawn
in the right place.

## The seven seams

### 1. Config — the repository's own shape

One file at the root (`specgate.config.mjs`). Paths, ticket prefixes, section
titles, id source, statement minimum, id scope. Any-of titles, because one
corpus can carry two conventions. An unknown key is refused: a misspelled key
silently turns a check off, which is the same hazard as a dead gate.

Status: **done** ([`packages/core/src/config.mjs`](../packages/core/src/config.mjs)), with four
measured presets in [`presets/`](../presets/) — and since SG-B1 the contract is
finished rather than merely working:

- every closed set is `ENUMS`, declared once, read by the validator **and** by
  the schema generator, so the two cannot give different answers;
- [`spec/pipeline.schema.json`](../spec/pipeline.schema.json) is generated from
  the defaults and committed, with `specgate schema --check` refusing a drifted
  copy;
- `specgate doctor` answers "is my adoption correct?" per gate, naming the key
  that is missing, in milliseconds and without running a gate;
- a probe loads every preset, because nothing was checking that the four files
  which prove the seam works still satisfy it.

### 2. Test discovery — what counts as a test, and which kind

Is this path a test, a snapshot, a support file, a config that decides what
runs? Which lane does it belong to? Is it implementation at all?

The two newest copies shared six exported helpers out of 33, which made this the
narrowest and most forked seam of the four. It turned out to have **two tiers**,
and that is the part no copy had: a suffix list that needs no configuration at
all, and an opt-in `lanes` declaration under which an unplaceable file becomes
CANNOT VERIFY. The strictness is the value of a lane, and making it
unconditional would have made the gate unadoptable in a repository that never
asked for it.

The same seam carries the case scanner: which call heads this repository's
runner defines (`testCases.suiteHeads` / `testHeads` / `watchHeads`). The
defaults cover jest, vitest, node:test and Playwright; a mocha repository
declares `context` and `specify`, and until it does they are *watched* — seen,
reported, never counted.

Status: **done** ([`test-files.mjs`](../packages/core/src/test-files.mjs),
[`test-cases.mjs`](../packages/core/src/test-cases.mjs)) — SG-A3, SG-A4. A C#
layout is still expressible through it with no C# in the framework, which is the
only cheap evidence that the vocabulary is not accidentally JavaScript-shaped.

### 3. Runner — how one test file is executed and read

Two halves:

- **run one file at the merge base**: `pnpm vitest run <file>`,
  `npx jest <file>`, `dotnet test --filter`, Unity's batch-mode test runner.
- **read the result**: jest JSON, JUnit XML, NUnit XML, `tsc` log, lint JSON.

The reader half is the one with a fixture corpus already: corpus C keeps sample
outputs under `tools/gates/fixtures/` and probes the readers against them, which
is exactly how this should be structured here.

Status: the **reader** half is done — SG-B2:
[`core/src/readers.mjs`](../packages/core/src/readers.mjs), five formats
(`tap`, `jest-json`, `junit-xml`, `tsc-log`, `eslint-json`) normalising to one
shape, each with a fixture **captured from the real tool** and 24 probes. NUnit
is not among them: it is .NET, and this is a JavaScript stack.

The rule those probes exist for: **`counts` is `null` when the input could not
be read, never zeroes** — zeroes read as `failed === 0`, which reads as
success. Empty, truncated, wrong-format and self-contradicting inputs are a
probe each, per format.

The **runner** half is done too — SG-B3:
[`core/src/adapters.mjs`](../packages/core/src/adapters.mjs), 31 probes. It was a
command template in `redCheck.run`, which is enough for a verdict and not enough
for three things a template cannot say.

An adapter is **four verbs and four declarations**, and it is data: there is no
code per runner, which is what makes "a repository supplies its own" true
rather than aspirational — a repository's adapter is the same object literal as
a built-in, through the same validator.

```js
redCheck: {
  adapter: 'vitest',            // a built-in: vitest · jest · node-test
}
redCheck: {
  adapter: {                    // or your own, held to the same contract
    id: 'my-runner',
    prepare: 'pnpm build',      // once per base worktree, or null
    runFile: 'my-runner {file}',
    runCase: null,
    cleanup: null,
    granularity: ['file'],      // project · group · file · case
    reads: 'junit-xml',         // the report this invocation PROMISES
    cannot: ['run two files in one process'],
    verified: { on: '…', version: '…', how: '…' },
  },
}
```

`adapter` and `run` together are refused: two sources for one invocation is the
config shape where the gate runs the one nobody edited. A bare `run` keeps
working unchanged — the four presets use it — and is synthesised into the same
shape internally with `reads: null`.

#### The four rules, and why each one is a refusal

1. **`file` must be in `granularity`** or the per-file lane says CANNOT RUN,
   naming the grain the runner *does* have. **This repository is that case**:
   its tests are probe modules run in one process by `probes/run.mjs`,
   addressable as a group and never as a file, so its own config declares
   `granularity: ['group']` — and `runFile` is `null`, because a runner that
   cannot isolate a file has no command that runs one. That pair of refusals is
   a rule the contract learned by being adopted here.

2. **`case` must be in `granularity`** for the per-case lane (SG-D1). A
   `runCase` without the declaration, or the declaration without a command, is
   refused in either direction: one of the two is a lie and nothing can tell
   which.

3. **A promised report that did not arrive is `cannot verify`, never red** —
   the rule that turns SG-B2's readers from a convenience into a check, and the
   reason B3 depends on B2. Two measurements, 2026-11-26, both false proofs:

   | invocation | exit | read as | truth |
   |---|---|---|---|
   | `vitest run <f> --reporter=basic` (removed in vitest 3) | 1 | crash-red, cause `crash` | the file was never loaded |
   | `node --test --test-reporter=nope <f>` | 7 | crash-red, cause **`import`** | the *reporter* is missing, not an import |

   The second one blames the test file's own import, so the author declares
   `crash-red-accepted:` on a run that measured nothing.

4. **A failed `prepare` makes every verdict cannot-verify.** Not red. It is the
   worktree-level form of W5's third class: a setup that cannot run says nothing
   about whether a test would have failed. Until SG-B3 there was nowhere to say
   that a repository's tests need something built, generated or started first —
   the worktree borrows `node_modules` and nothing else happened.

   **Where `prepare` puts its output decides whether it works at all**, and this
   was measured rather than reasoned about. The base worktree is reset with `git
   clean -fdx` before every file, excluding only `redCheck.borrow`:

   | `prepare` writes | the test asserting it exists comes back |
   |---|---|
   | into the worktree (`generated.txt`) | **assertion-red** — it was cleaned |
   | into a borrowed directory (`node_modules/…`) | **green** — it survived |

   So `prepare` is for state outside the per-file reset: a service, a database,
   a cache under `node_modules`. A typegen or build step whose output belongs in
   the tree must name that output in `borrow`, or every file will be measured
   without it. Both rows are probes, because the verb looks finished either way.

#### `verified`, and the two adapters that are NOT here

`verified` is SG-B2's honest-unknown contract applied to an invocation:
`{on, version, how}` when this framework has executed it, `null` when it has
not, and the gate prints the difference. `node-test` and `vitest` carry a
verification measured on this machine (node 22.19.0; vitest 5.1.1 in a
repository with two `projects` — where a bare file path resolves to the project
whose `include` matches, so `--project` is not needed for one file). **`jest`
carries `null`**: its output was measured in SG-B2 (the fixture came out of jest
30.5.2) and its command line has never been run from here. Saying so is cheaper
and truer than dropping it or pretending.

SG-B3's card asks for `dotnet` and Unity batch-mode adapters as well. They are
not shipped, and that is a decision rather than an oversight: the owner's scope
decision of 2026-11-25 is **"one JavaScript package, universal in any JavaScript
repository"** (SG-C4), confirmed again on 2026-11-26 —
**web development is the priority and Unity is not, for now** — and an adapter for a runner that
is installed nowhere this framework runs would carry `verified: null` for ever —
which is the ground on which SG-B2 refused the NUnit reader. What the card
wanted from those rows survives as the rules: Unity's limit ("cannot run a
single file in isolation without an assembly filter") is rule 1, spelled

```js
{ id: 'unity-batch', granularity: ['project'],
  cannot: ['run one file in isolation without an assembly filter'] }
```

and a repository with `dotnet test --filter` writes its own:

```js
{ id: 'dotnet',
  runFile: 'dotnet test --filter FullyQualifiedName~{file} --logger "junit"',
  granularity: ['file'],
  reads: 'junit-xml',
  cannot: ['filter one case without its fully-qualified name, which this template does not build'],
  verified: null }
```

`junit-xml` is the format `dotnet test` already emits and the one generalised
first in SG-B2, for exactly this reason.

**A probe validates both of these blocks**, parsed out of this file, so an
example here cannot drift from what the code accepts — and it earned its keep
on its first run. The `dotnet` block above was first written with a `runCase` of
`--filter FullyQualifiedName~{case}` and `granularity: ['file', 'case']`, and
the probe refused it: `runCase` must name `{file}`, or a per-case verdict is
about whatever else the filter matched. Rather than invent a template for a
runner nobody here can run, the example declares the per-case gap as a limit —
which is what `cannot` is for, and is the whole argument of this card in four
lines. Neither example is claimed to work: both carry `verified: null`, which is
the gate's way of saying nobody has run it.

### 4. VCS — a scratch worktree at the merge base

red-check needs the merge base checked out somewhere that is not the working
tree, one file staged at a time, and a guarantee that the test database it talks
to is not the one the working tree is using. Both failure modes are recorded:
another session switching branches mid-run, and a guard that checked the
database *name* but not its *port*.

Status: **done** — [`worktree.mjs`](../packages/core/src/worktree.mjs) (SG-A5)
and [`db-guard.mjs`](../packages/core/src/db-guard.mjs) (SG-B4). The gate runs
in its own detached checkout with `node_modules` borrowed, reset per file, named
per process and removed even when the gate dies; and before anything runs, every
declared service has to be provably not the development one — **host, port and
name**, because the recorded failure was a guard that checked the name and not
the port, in a repository whose development Postgres is on 5433.

What is NOT here, and is named in `db-guard.mjs` rather than left to be found: a
database at the right address that is **migrated past the merge base**, which
makes every schema-level test green at the "base" for reasons unrelated to it.
That needs a migration tool's own journal, and inventing a general form of it
would be guessing — SG-D7.

### 5. Forge — where the pull request lives

One gate cannot answer from the repository at all. `review-present` looks for an
artifact that is a **comment on a pull request** and writes a verdict that is a
**commit status**; both live in a forge, and neither is in git.

Three operations, each a command line, each promising a shape — the same idea as
a runner adapter's `reads`, for the same reason: a command that produced
something else failed before it answered, and that is not a verdict.

```js
reviewPresent: {
  forge: 'github',              // or an object of your own
}
```

```js
{ id: 'github',
  repo:      'gh repo view --json nameWithOwner -q .nameWithOwner',
  prView:    'gh pr view {pr} … -q \'{head: .headRefOid, author: .author.login}\'',
  comments:  'gh api --paginate repos/{repo}/issues/{pr}/comments --jq \'…\'',
  setStatus: 'gh api -X POST /repos/{repo}/statuses/{sha} -f state={state} …',
  postComment: 'gh pr comment {pr} --repo {repo} --body-file -',   // optional
  whoami:      'gh api user -q .login',                            // optional
  cannot: ['write a status with a read-only token'], verified: null }
```

| operation | promises |
|---|---|
| `prView` | one JSON object: `{head, author}` |
| `comments` | NDJSON — one `{body, login}` per line |
| `setStatus` | an exit status, nothing else |
| `postComment` · `whoami` | **optional**: needed by `review-post`, not by the gate. A forge without them can judge a review and not post one, and the command says so by name |

Status: **done** — SG-A11,
[`core/src/forge.mjs`](../packages/core/src/forge.mjs). `verified: null` on the
built-in and it will stay that way: these commands act on a real pull request
under a real token, so no probe runs them and the flag is not something to
clear by running them. What IS probed is the shape — a stub `gh` on `PATH`
asserts the gate calls the subcommands the built-in declares, with the
placeholders filled, on the head SHA.

Two measured defects came over with the command lines, both from the source
gate's own review:

- **the full history, not the first page.** A long thread pushed the artifact
  off `pr view`'s bounded page and failed a review that existed.
- **NDJSON, not `--paginate` alone.** `--paginate` concatenates page arrays
  (`[…][…]`), which one `JSON.parse` chokes on — on page two, which is exactly
  the case the paging was added for.

Neither is this framework's discovery, and both would have been rediscovered
from first principles by anybody porting the gate. That is the argument for
copying decisions rather than code, which is what that inventory's §8 is.

### 6. Agent — the audit that no parser can do

One question in this framework cannot be answered by code: **is this sentence
about the code still true?** `specgate audit` asks a model, which makes it the
only thing here that is not deterministic — and the only thing here that is not
a gate. Its verdict is an artifact, read by `audit-present`.

```js
audit: {
  agent: 'claude',              // or an object of your own
  runs: 2,                      // one sample of a sampler is not a measurement
}
```

```js
{ id: 'claude',
  run: "claude -p --model {model} --allowedTools 'Read,Grep,Glob,Bash(git diff:*)'",
  model: 'sonnet',
  cannot: ['be deterministic — it is a sampler'], verified: null }
```

| | |
|---|---|
| `run` | the command line. It reads the **prompt on stdin** and prints the audit on stdout |
| `{prompt}` | **refused in a template.** The prompt is the corpus, the diffstat and the output contract — thousands of characters, and a command line has a length limit. The same rule `postComment` carries for an artifact body, measured there first |
| `{model}` | filled from `model`; naming it with no model set is refused rather than asking for the empty string |
| the tools | **read-only, by declaration.** An audit that can write is not an audit. No contract can enforce this on a command line somebody else writes, so the built-in names a read-only list and `cannot` says the rest |

Status: **done** — SG-D5, [`core/src/audit.mjs`](../packages/core/src/audit.mjs).
`verified: null` on the built-in, and the reason is dated: on 2026-11-30 the
local client answered `Failed to authenticate: OAuth session expired`, so this
framework has still never executed it. What IS probed is everything on this
side of the seam — a stub agent on the command line asserts that the prompt
arrives whole on stdin, that `runs: 2` really runs it twice, that a failed run
is reported rather than averaged away, and that the exit status is 0 or 2 and
never 1.

### 7. Digger — the agent a wave measures

The wave harness (SG-E1) runs several cheap agents in isolation against one
statement, and the thing being measured IS the agent, so it is an adapter with
the same shape as the audit's:

```js
wave: {
  digger: 'claude',                       // or an object of your own
  diggerCheck: 'claude auth status',      // asked BEFORE anything is created
  hard: [{ id: 'H-lint', run: 'npm run lint' }],
  usdPerMonth: 200,                       // the ceiling; `dig` refuses without one
  secretEnv: ['MY_COMPANY_LLM_KEY'],      // extra variable NAMES to keep out of the logs
}
```

```js
{ id: 'claude',
  run: 'claude -p --model {model} --max-budget-usd {usd} --output-format json '
     + "--allowedTools 'Read,Edit,Write,Grep,Glob,Bash(git:*),Bash(node:*),Bash(npm:*)'",
  models: ['haiku'],
  cannot: ['be trusted with the verdict — it is the thing being measured'],
  verified: null }
```

Four differences from the audit's agent, each of them a rule:

| | |
|---|---|
| `models` is a LIST | the map picks one per digger from it. A wave whose four diggers are one model measures one model, and the convergence number then says so in the artifact |
| `{usd}` and the map's own caps | the per-digger cap goes into the command line, which means **the agent** honours it: nothing here can stop a process mid-sentence. What the harness enforces itself is the wall clock, the wave's total and the month's ceiling — summed from the spend trail before each launch, with an unreadable cost charged at its cap. A command line that does not name `{usd}` is accepted and says so on every run: one digger is then bounded by the clock alone. See [credentials.md](credentials.md) |
| `diggerCheck` | a cheap command asked FIRST. The source recorded an expired CLI login killing all four diggers of its only wave in six seconds — **after** their clones and inboxes were made |
| the tools are **write**-capable | an agent that cannot write cannot dig. Nothing in the contract constrains it: the tunnel is a clone whose only remote is a bare inbox, and the taint test is what catches a digger that wrote where it should not |

Status: **done** — SG-E1, [`core/src/wave.mjs`](../packages/core/src/wave.mjs).
`verified: null`, and it stays null until somebody runs a wave with real money:
the probes drive a stub digger that writes the obvious implementation, leaves a
trail and pushes, which measures every mechanism around the model call and
nothing about the model.

## CI

A reusable workflow, not a copied one. Two rules from the sources:

- **Paths filters belong in the job, not in a job-level `if`** — a skipped job
  with a required check never reports, and the PR waits forever.
- **A gate change needs a label.** Editing the gates and running them in the
  same PR is how a gate gets loosened to let its own branch through. The sources
  use a `gate-change` label plus a pathspec; the pathspec in one of them is
  broad enough to catch unrelated fixtures, which is a bug worth fixing on the
  way in.

Status: **not ported** — backlog SG-B5.

## What needs no adapter

spec-gate, docs-links, board:check and the probe harness read markdown, file
names and git. They are the gates a new repository can adopt on day one, and
spec-gate is the one ported here.
