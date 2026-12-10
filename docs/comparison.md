# What this shares with everything else

This page exists because the rest of the repository never said it. It describes
the gates and never said which of them anybody else already ships — and every
one of the mechanisms below was easier to find in somebody else's repository
than the sentence admitting it was here.

**It is a dated, named comparison, not a claim about a field.** Everything
below was read on **2026-12-10 and 2026-12-11**, from a tool's own source, docs or merged pull
request rather than from a blog post about it, and every row carries the name
and the date so a reader can check it. "How this differs from spec-driven
development as it is practised" would be unfalsifiable — practised by whom,
measured when. What follows is: here is what these particular tools do, here is
what this does, and here is the short list that is left.

The sibling page is [weak-spots.md](weak-spots.md), which is what this one does
not catch. Read them together or neither.

## This is a spec-driven pipeline, and that is not a difference

Spec-driven development in 2026 is an artefact chain with a person between the
links: requirements, design and tasks (AWS Kiro's spec mode), or
`specify → clarify → plan → tasks → analyze → implement` (GitHub's Spec Kit),
written as markdown, approved by a human at each boundary, with the agent asked
to comply. [method.md](method.md) describes a pipeline of exactly that shape.
The three phases, the fresh session per phase, the written statements, the
human who answers the open questions — none of that is a difference, and
fresh-context-per-phase in particular is published design elsewhere (Capital
One's Context Specs, 2026-06).

What those products check mechanically is file presence. Spec Kit's
`check-prerequisites.sh` exits 1 when the feature directory is missing, when
`plan.md` is missing or empty, and — under the matching flag — when `spec.md`
or `tasks.md` is missing: presence and non-emptiness, nothing about content.
Its `[NEEDS CLARIFICATION]` marker appears in templates, prompts and
documentation and in no file under `scripts/` or `src/`, so an unanswered
question never fails anything; `/speckit-analyze` is declared read-only and
emits a report. In Kiro, Tessl, Junie, Antigravity, Copilot, Codex and Claude
Code, spec quality is a model's review whose findings a human may dismiss.

## The axis, and who else is on it

The axis is **what a tool checks with an exit code** versus what it asks a
model or a person to do. A prompt, a template, a steering document, a
checklist and an LLM review are on the second side of that line.

This framework is on the first side, and it is **not alone there**. A
deterministic-gate layer has grown around the same practice, mostly in the last
quarter, and it has independently produced a great deal of what is here:

- **vurnix** ([shiersa/vurnix](https://github.com/shiersa/vurnix), HEAD
  2026-09-20) — `0 PASS / 1 BLOCK / 2 usage / 3 UNPROVEN`, documented in almost
  the same words as this framework's own rule: a check that cannot run is not a
  check that passed, and UNPROVEN is "never reported as success". It also
  detects tests weakened to go green, refuses padded suites, mutates
  implementation source, and refuses to score a mutation run whose baseline was
  already red.
- **spec-gates** ([schwichtgit/spec-gates](https://github.com/schwichtgit/spec-gates),
  v0.7.1, HEAD 2026-12-09) — 21 canaries plant a known defect each in a
  disposable sandbox and require the real gate to reject it; a probe that was
  accepted fails the suite and names the broken gate; CI runs it on every
  build. Same mechanism and the same stated reason as the probe set here.
- **Keelen** ([keelen.ai](https://keelen.ai/answers/review-ai-written-code/),
  pages read 2026-12-10) — a commercial product whose pages claim red-first
  proof, an adversarial reviewer that cannot see the development run, and the
  project's own tests re-run on a clean checkout. Three of this pipeline's four
  sessions. No docs, changelog or source, so it is a product claim rather than
  a read mechanism — in both directions.

## Not differences

Each row is something this repository does and somebody else did first, with an
exit code. The list is long on purpose: a shorter one would read as curated.

| what | who got there first |
|---|---|
| a three-valued exit vocabulary, could-not-run never a pass | ESLint's documented exit contract; mypy 2; Semgrep 2; pytest 5 (no tests collected); Bazel 4/36/37; automake 99/77; `git bisect` 125; Nagios UNKNOWN 3; SMT-LIB `sat/unsat/unknown` with `:reason-unknown`; SARIF's `executionSuccessful`; XCCDF `notchecked`; Jenkins `NOT_BUILT`; **vurnix** UNPROVEN; cargo-mutants' exit table, which has a code for "the baseline was already failing" |
| refusing a specification statement nothing could fail | **OpenSpec** 2.3.0 (`validate --strict`: a requirement with no scenario is an ERROR; no SHALL/MUST, a scenario with no WHEN/THEN, or an unwritten `## Purpose` fail under strict); **BMAD-METHOD** 7.2.1 (`spec_lint.py --fail-on-findings` refuses vague qualifiers — *fast*, *seamless*, *robust*, *as appropriate* — and non-EARS clause shape) |
| requirement quality as prose — vagueness, passive voice, immeasurable quantities | EARS linters, QVscribe, IBM RQA, against INCOSE rules. This framework's "undecidable" refusal is structural (numbered, parses, cited, carries no placeholder marker). On the testability of prose the market is ahead of it |
| numbered items, duplicate and missing ids, an item traced to nothing | **Doorstop** (2013), **OpenFastTrace** (4.12.1, 2026-11-27), **Reqflow**, **StrictDoc** |
| an approval invalidated when the thing approved changes | **Doorstop** compares a stored SHA-256 of the reviewed text |
| a new test must fail at the base revision | **has-useful-tests-action** (2020); **SWE-bench** `FAIL_TO_PASS` (2023) and the **SWT-Bench** / **TDD-Bench Verified** harnesses, which grade tests written before a fix exists |
| each **added test file** run alone against the merge base, in its own process, with a three-valued exit | **isumitjha/fails-first** (v0.2.0, pushed 2026-12-08): two detached worktrees, one run per changed file, `pytest` exit 2–5 counted as could-not-check rather than red |
| each **added test case**, by name, against the merge base | **cdeust/zetetic-team-subagents** `tools/fail-before-checker.sh` (diffs the set of `def test_*` names, runs `file::name` in a detached base worktree, any added node passing is blocked); **quadseven/loom** `bus/vacuous.py` (one subprocess per test name); **romerogroup/pyprocar** PR #300 (merged 2026-10-04) |
| the red-at-base proof run in a phase where the implementation does not exist | **dfinson/cohortex** `skills/spec-delivery/scripts/gate.py`: commits the tests, refuses unless the critical check fails, and only then writes the product files |
| grades of red at the base — assertion versus crash versus a missing name | **HarperZ9/flywheel** PR #324 (merged 2026-10-03) sorts each new test function into `red-assert`, `red-missing-symbol`, `red-error`, `skipped`, `green`, `indeterminate`; **kilotronic/red-on-logic** (2026-11-21) splits a merge-base failure into a wrong answer versus "red on import, not logic" |
| a declared exception carried in a commit trailer | **kilotronic/red-on-logic** reads `red-on-logic: not applicable (<reason>)` from a commit message or a label and refuses a missing or placeholder reason; **psalm** PR #13469 proposed `// guard:` |
| mutation testing that reports a survivor instead of failing | Stryker ships `break: null`; PIT documents no default threshold; Google has surfaced surviving mutants as dismissible review findings on changed, covered lines since 2018 |
| one mutant at a time, in a throwaway worktree, running only the tests in scope | Stryker `coverageAnalysis: perTest`; PIT discards tests that do not exercise the mutated line; mutmut 3; **lodge-data/lodge-mutation-gate** (diff-scoped, exit 0 clean / 1 survivor / separate code for not-measured); **melodic-software/claude-code-plugins** `seed-faults` (as a prompt) |
| mutation scoped to a requirement, aimed at the test that cites it, survivor reported as vacuous | **AWS SpecLens / spec-validator** (blog 2026-12-08): one requirement at a time, only the tests annotated to that requirement, a constraint-type-to-mutation-type table, report-not-fail. It is a 246-line markdown steering document for a model, mutating the requirement text and diffing an LLM-regenerated test, with no exit code — so the difference here is deterministic versus prompted, not that nobody does it. Academically: Property-Based Mutation Testing (ICST 2023), RESTestBench's per-requirement metric (2026-04) |
| planting a known defect to prove the checker still refuses it | ESLint's `RuleTester`; Error Prone's `// BUG: Diagnostic contains:`; Semgrep's `ruleid:`/`ok:`; CodeQL `.expected`; Clippy's `//~ ERROR` with a documented watch-it-be-red workflow; `eslint-plugin-unicorn` asserting that every rule has a test file; **spec-gates**' 21 canaries in CI on every build |
| a ledger pairing the version a rule appeared in with the version it starts failing | **Python `__future__`** has paired `OptionalRelease` with `MandatoryRelease` per feature since 2001; **RuboCop** makes `VersionAdded` mandatory for all 613 checks, ships 161 as `Enabled: pending`, and computes enablement from the pinned version; **FairwindsOps/pluto** carries deprecated-in, removed-in and replacement-available-in and computes exit 2/3/4 from them; **golangci-lint** pairs each linter's `Since` with an escalating deprecation; **gbourgeat/ddd-ts-kit** ships `meta.docs.transition`, "the version in which it becomes an error" |
| a ledger checked against the code and the documents in CI, with schedule arithmetic | **Kubernetes** `versioned_feature_list.yaml` + `hack/verify-featuregates.sh`, which exits 1 when the ledger drifts and when a feature would be removed earlier than `specVer.AddMinor(3)`; **Go** `internal/godebugs` + `godebugs_test.go` |
| a release step that reacts to a rule becoming an error by default | **zernie/paperlint** `scripts/release-type.ts` (PR #679, merged 2026-11-25) diffs `default-rules.json` against the last release tag and forces a major when a default rule newly reaches error |
| prose checked against the change, with an exit code | **kevin-burns/adrcheck** (created 2026-11-09) reads the ADRs already committed, takes `--range origin/main..HEAD --as-one`, exits 2 on a verified conflict between a changed line and a quoted sentence of the record's decision and 3 when nothing could be evaluated, and mechanically drops any model claim whose cited line is not in the change or whose quote is not verbatim; **mr-min-max/staledocs** (AST, no API key, exit 1 when a doc section naming a changed public symbol was not updated); **TarcisioPhilips/doc-lag**; **oarisur/knowledge-diff**, whose default globs already include `AGENTS.md`, `CLAUDE.md` and `.cursor/rules/**` |
| voiding a run on machine conditions, with its own code | **QwenLM/qwen-code** PR #16987 (merged 2026-11-12): six load-average samples against a ratio of CPUs, a breach fails the step as an infrastructure signature, an unreadable load admits the run with a warning; **brianreborn/familia** reserves exit 78 for host conditions; **orieg/expanse** voids a run on CPU load it cannot attribute to its own process tree |
| re-running a failure alone to see whether it reproduces | **iDFlakies** (ICST 2019) classifies victim / brittle / NOD by exactly that; retry-and-quarantine is in Bazel, cargo-nextest, Surefire, Datadog, Trunk |
| a non-author's review of the code on the branch now, per file, blocking the merge | **Reviewable**'s default completion condition — every file marked reviewed at the most recent revision by someone who is not the author; it holds a merge back where its own commit status is configured as a required check, and not otherwise; **Perforce Swarm** clears a per-file read flag when content changes and rejects a submit whose content does not match the approved review; **Gerrit** `copyCondition has:unchanged-files`; **GitHub rulesets** require approval of the most recent push by a non-pusher; **elecnix/cite** PR #188 skips files whose blob SHA matches a completed review; **jbhirsh/ci** PR #13 carries reviewed files across pushes by patch-id; **gittuf** binds an approval to a pre-computed merge tree |
| refusing a build on an unresolved question marker | **AG3NTZ3R0/agents** `workflows/guarded-sdd/check` (merged 2026-09-30, since removed from HEAD): exit 1 on either Spec Kit marker form or any unticked box, exit 2 on a missing artefact; **sphinx-needs** `needs_warnings` + `needs_warnings_always_warn` + `sphinx -W` fails a build on a filter such as `status == "open"` — configured, not default; **garden-co/jazz** `dev/gates/spec-open-questions.mjs` (57 lines) exits 1 on a 🔶 line with no issue link |

One honest observation about that table rather than an excuse: a good part of
the nearest prior art is itself late-2026 agent-built tooling — small
repositories, a handful of stars, some archived within days. That says
something about the moment and nothing about whether it counts. It ships, so it
counts.

## What is left

Not a list of differences. **One boundary, drawn in four places nobody else
draws it**, and the boundary itself is the thing: a refusal at **every** unit
rather than at one, could-not-verify kept as a third outcome instead of being
rounded towards a pass, and every weakening recorded as a numbered code with a
declaration instead of a silent discard.

**1. Every unit, not one.** `fails-first` runs each changed test file against
the base and asks that **at least one** of them fail; `flywheel` and `pyprocar`
go per case and report. Here, **every** added file that passes at the merge base
is a refusal, and so is **every** added case — and the refusal fails the build.
What that costs is measured and is in [weak-spots.md](weak-spots.md) W2: **32%
of the largest corpus's test files cannot be enumerated from their text** (1 236
files, 6 976 cases — `.each`, a computed name, a loop), and for those the answer
is `RC08`, cannot-verify, by name. And the adapter's own claim is held both
ways: a `runCase` template without `case` in its declared `granularity`, or the
declaration without a template, is a config error — one of the two is a lie and
the config cannot tell which.

**2. The weak grade of red is acceptable — if something declares why.** Grading
red is prior art (`flywheel` has had `red-missing-symbol` as its own category
since October; `red-on-logic` splits a wrong answer from red-on-import). What we
could not find anywhere is a **declaration path**: everyone else discards the
weak grade. Here a crash-red file is accepted when a commit trailer says why no
assertion was reachable at the base, and a missing SYMBOL from a module that
**did** resolve is `RC09` — its own code, because the subject's home exists, so
the Given could have been built — with the declaration still open, because a
reviewer can judge that and the gate cannot.

And one rule is **inverted** relative to the nearest tool, which is a real
disagreement a reader can check: `fails-first` counts a missing fixture at the
base as red, i.e. as proof. Here a redness produced by a test **hook** is not
red at all but could-not-verify, because a setup that cannot run says nothing
about whether the test would have failed.

**3. An open question may stand — if a criterion names what it blocks.**
Refusing a build on an unresolved MARKER is shipped and is not the claim.
`garden-co/jazz` fails its own spec lint on a 🔶 line that carries no GitHub
issue link — a question must point OUTWARD to a tracker, which is the opposite
direction; `AG3NTZ3R0/agents`' guarded-SDD check exited 1 on Spec Kit's
`[NEEDS CLARIFICATION` in a spec, plan or research file (written because headless
Spec Kit steps leave markers and exit 0) and is gone from that repository's HEAD;
`sphinx-needs` can fail a build on a need whose status is open through
`needs_warnings` plus `sphinx -W`, which is configuration rather than a default.

What we could not find shipped anywhere is the CONDITIONAL half: an unanswered
question is **re-admitted as a note** when at least one acceptance criterion in
the same file declares itself `blocked: Qn` — that is `SG12`, and the spec is
approvable while those criteria are not. Only a question that nothing claims as
blocking is the refusal, `SG13`. The gate's subject is not the marker; it is
whether somebody wrote down what the hole holds up.

The honest caveat, because it is one search away: **the shape is expressible in
`sphinx-needs`' schema engine** — `needs_schema_definitions` can select on a
property value and require a link type at severity `violation`, so "a need whose
status is open must carry a `blocks` link" is a few lines of committed config.
A search for a repository actually shipping that rule found none. What is ours
is the shipped rule and the question-to-criterion vocabulary, not the idea that
a dependency can license an open item.

**4. A run's wall clock against the work its own lanes reported.** Load per CPU
is shipped (`qwen-code`, `familia`), and so is re-running a failure alone
(`iDFlakies`, 2019). The part we could not find anywhere is **internal**: time
the run cannot account for, computed from what the lanes themselves report
having done, rather than from a host threshold — and used to withhold a
verdict. Every mainstream retry path turns the same observation into green
(`TRY 2 PASS`); here a failure that stops reproducing in isolation **withholds**
the lane's verdict, and is neither a defect nor a pass.

**And one mechanism that is deterministic where its counterpart is prompted.**
The defect **kind** is read from a numbered statement's own words by a
**substring vocabulary** — `lock`, `concurrent`, `race`, *at the same time* —
and the report prints the word it matched, which is the whole defence against
mis-classification: a reader who sees `locking (matched "concurrent")` on a
statement about sort order can see the mistake, and `mutants.vocabulary` is a
config key. Six kinds over sixteen mutation classes. AWS's SpecLens does the
same job by asking a model; Stryker exposes no operator-selection plugin of this
shape at all, and PIT selects operators by name. The claim is the word
"deterministic", not "nobody does this".

## Degree, not kind

Stated as degree, because that is what it is:

- **772 probes** in 28 packs, one CI job each, against `spec-gates`' 21
  canaries. Same mechanism, different scale — and **20 260 of the 45 479 lines**
  under `packages/` are the probe set, which is the only number that says what
  the ratio costs.
- **167 numbered refusal codes** in one ledger, against a linter's rule set.
- **16 gates** across all three phases plus review, in one exit vocabulary.
  Keelen's pages claim three of the four; no tool above whose mechanism could
  actually be read covers more than two.
- **5 of the 167 codes are notes today**, scheduled to start failing at 0.5.0,
  and two more are notes with no schedule at all. Two of the five were written
  in the two days before this page, and `RL10` is what made them notes: it
  refused both of them as refusals — a check added to a gate that has already
  shipped fails somebody's build on the upgrade — and sent them back. That is
  the only evidence that the rule is exercised rather than written down.

## What this page does not claim

The measured holes, so a reader does not have to find them:

- The per-case half does not reach **32%** of a real corpus's test files
  (above), and says so per file.
- The prose audit is **not deterministic**: the same tree returned **5 and 8
  findings with zero overlap** (W7). What the gate enforces is disposition — an
  artefact exists, covers the prose the branch changed, its coverage claim holds
  at the commit it names, and every standing finding is accepted or rejected
  with a reason — not truth. The deterministic tools in the table above
  (`staledocs`, `doc-lag`) catch less and catch it reliably.
- Review **presence is not understanding** (W13), and the review gate is keyed
  to the head commit (W9).
- The relevance gate reaches **1 603 of 3 527 statements** on the largest
  corpus. The rest match no defect class and are reported unclassified, which
  since 2026-12-09 is `MU05` — a note, not a tick.

## How to move a row

Name a shipped thing that does one of the four with an exit code — any
obscurity, any star count, popularity is irrelevant and shipping is not — and
the row moves up into *Not differences* with your name on it. The four
falsifiers, in one sentence each:

1. a base-revision gate that refuses **every** passing added case rather than
   asking that one fail;
2. one that **accepts** the weak grade of red against a declared reason, or
   that treats a hook failure as could-not-verify rather than as red;
3. one whose committed config or script makes an unresolved item PASS because
   another item declares what it blocks — a `needs_schema_definitions` entry
   selecting `status: open` and requiring a `blocks` link would do it;
4. one that judges a run's wall clock against the work its own lanes reported.
