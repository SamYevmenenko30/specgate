---
name: tests-from-spec
description: Write failing tests from an approved spec, before the implementation exists, and prove each one red. Step 2 of the spec-first flow — run it in a FRESH session that has never seen an implementation plan. From the commit that adds them, the tests are the spec.
---

# tests-from-spec

A test written by the same context as the code inherits its blind spots and
mirrors the implementation: it asserts the optimistic window rather than the
stored row, or re-derives the rule under test from the same misreading. This
phase breaks that. The tests are an independent formalisation of the spec,
written before the code they will judge.

So: **you do not write the implementation, and you do not read or write an
implementation plan in this session.** A session that has designed the code
writes the test its design satisfies, which is the failure this phase exists to
prevent.

## Step 0 — the spec is green, and it is signed

```bash
specgate spec-gate <the spec file>
```

Green, or `SG12` notes only. An **open question stops you**: its answer changes
the tests, and a test written against an unanswered question is work that will
be deleted. `SG12` means a question is open and some criteria are blocked by it
— those criteria get no tests, and you say so in the handover.

If the repository requires a signature on the spec, that is its rule and it
comes before this step; `specgate.config.mjs` and the repository's own process
notes say whether it has one.

## What you may read, and what you may not

**Allowed**: the spec, **up to** its appendix heading; the repository's testing
conventions; the existing test support files and fixtures; neighbouring specs as
a style reference.

**Forbidden**: the spec's appendix — it is the implementation plan, parked there
so that you stay blind to it; stop reading at that heading — and the feature's
plan or code from anywhere else. For a change to EXISTING behaviour you may read
the current code to aim at it, but the assertions come from the spec, not from
what the code happens to do.

**The domain comes from the spec and from nothing else.** If an assertion needs
a value the spec does not give, that is a spec question — not a fixture you
invent. Improvising the value is how a test ends up describing your guess.

## Write

**One test per statement, at least.** The statement's id goes in the file name
and in every case name, so the gap list is greppable and a reader can go from a
failing case to the sentence it came from.

**Assert the observable the statement names** — the status code, the stored row,
the balance, the rendered text, the error body. Never a private method, never a
log line. And before you write an observation, check that something can
**produce** it: an assertion on a helper's own filter, on another tool's output
format, or on a predicate nobody computes is an assertion no implementation can
satisfy, and it will be deleted later by whoever has to make it pass.

**Test what the statement says, not what is convenient.**

- "persisted" is asserted after a reload or a re-fetch, never on the optimistic
  window; "restored" is asserted after a real round-trip through the real
  serialiser, never on the in-memory object.
- "after ten steps" is ten calls of the stepping API. Never a sleep. Never
  advancing fake timers in place of a domain step — that makes "after ten
  steps" green without stepping the domain once.
- Never wait for state that is synchronous: a retry around a broken write turns
  a bug into a slow path.
- If the statement pins an artifact — a migration, an algorithm, a generated
  file — the test **executes that artifact**, never a transcribed copy of its
  logic.
- A destructive flow (delete, deactivate, refund) gets at least one full-submit
  path against a disposable fixture. Cancel-only coverage is not coverage.

**One more, and it is the one most worth keeping in front of you while writing
fixtures:** if an assertion is only true for one set of fixture values, it
describes the fixture and not the rule. Use a table with at least two rows.

## The naming contract, and why it is mechanical

The gates enumerate the cases in a file **from its text, without running it** —
on the base revision the implementation does not exist, so collection by the
runner is an import that throws. That enumerator is exact only if you keep to
this:

- a case title is a **string literal**. A computed title — a template with a
  substitution, a variable, a concatenation — cannot be read from the source, so
  the case count becomes unknowable and every gate downstream reads CANNOT
  VERIFY for the file;
- a parameterised table is a **literal** table. One built in a loop or from a
  variable has the same effect, and the runner formats the row into the name
  anyway, so the name in the artifact is the runner's and not yours;
- one top-level suite per file, named for the spec and the statement;
- the call heads the repository's runner actually defines
  (`testCases.suiteHeads` / `testHeads` in `specgate.config.mjs`). A head the
  runner does not define is an undefined identifier: the file throws at module
  scope and yields a collection failure, which is the hardest red to read.

## The forbidden subset

Each of these erases a distinction the gates are built on.

- **A failing-test modifier that inverts the verdict** (`it.failing`,
  `test.failing`) — the worst one here. Measured: a case written that way with a
  deliberately false assertion is reported **passed**. A spec test written that
  way is green exactly when its assertion fails, so nothing could ever prove it
  red and the phase means nothing.
- **Snapshots.** A missing snapshot is *written* on the first run and green for
  ever after, and an `--update` later rebases the assertion onto whatever the
  code then does. A snapshot holds the expected value: writing it is writing the
  assertion.
- `.only`, `.skip`, `.todo` — `.only` silences every sibling, the other two
  leave the suite green while asserting nothing. `test-guard` refuses all three
  in a commit.
- `@ts-expect-error`, `@ts-nocheck`, `as any` — they silence exactly the
  diagnostics a red-check classifies by.
- A clock or a dice: `new Date()` with no argument, `Date.now()`,
  `Math.random()`, `performance.now()`. A literal date is fine. Fake timers only
  with both a fixed time and a teardown that restores the real ones — without
  the teardown they leak into the next file.
- Locale-dependent formatting in an assertion (`toLocaleString` and friends),
  and a float's string form (compare with a tolerance instead).
- Concurrency over shared state.
- A containment matcher as the **only** assertion about a shape, and an `await`
  with no assertion after it — a dangling promise passes.
- In an async case, require that assertions ran at all: a case whose `expect`
  sits inside a callback nobody awaited passes while asserting nothing.

If one of these is genuinely right for a case, say why on the line above it, in
a comment a reviewer will read. The reason is not judged by a gate; it is judged
by a person.

## Three defects this phase has recorded, as rules

[docs/weak-spots.md](../../docs/weak-spots.md) W5 is three real cases where this
phase produced tests that were red **for the wrong reason**. No gate can see any
of them, so they are rules here:

1. **A fixture that seeded the wrong table.** Seed and clean by the tables the
   **code under test writes**, not the ones your fixture happens to know about.
   Clean on the way out as well as on the way in: the victim of state you leave
   behind is somebody else's file, and they will debug it instead of you.
2. **An observation nobody could satisfy** — a helper's own filter, another
   tool's output format, an ownership predicate nothing computes. See "assert
   the observable" above; this is that rule's measurement.
3. **A `beforeEach` that failed on the schema**, which is crash-red dressed as
   proof. A setup that cannot run is a broken harness, not a red test. When a
   test is red, read **why** before claiming it.

And the fourth, which is not in W5 because no run can see it:
`expect(1).toBe(1)` in a new file is a perfectly good assertion-red and proves
nothing. The self-check is cheap — **delete the mechanism your test names and
ask whether this test would still fail.** If it would, the test is about
nothing. A test that is red because the code is absent proves absence, not
aboutness (W4).

## Prove they are red

Run every new case yourself first and **read each failure**. A test you have not
seen fail is not a red test.

Prefer **assertion-red** over a crash: build the Given through what already
exists so the case fails on an assertion rather than on a missing import.

| why it is red | verdict | counts as proof |
|---|---|---|
| an assertion failed | **assertion-red** | yes |
| the symbol does not exist yet | crash-red | only that the code is absent |
| the module does not exist, the harness threw, nothing was collected | **cannot verify** | no — fail closed |

Anything that produced no cases is never red: zero tests collected, a suite
whose skipped count equals its total, a missing report, counters that disagree
between two channels. Say "cannot verify" in those words.

**Group the assertions by where they are red, not by which module owns them.** A
red-check is per file: a file mixing new behaviour with anti-regression
assertions passes, but a file holding only the anti-regression half is green at
the base and fails the gate. Put an assertion in the file whose subject it
shares, even when the criteria map names another home.

Then let the gate do it properly:

```bash
specgate red-check --base origin/main
```

It checks out the merge base in a worktree of its own, stages **each added file
alone** with the support files you added beside it, and runs your repository's
own command on it. Read the **verdict per file**, not the exit code: `0` means
every added file failed without the branch, `1` names the files that did not,
and `2` is cannot-verify — **not a pass**, because a file the gate could not run
is broken rather than undecidable.

A case you add to a test file that **already existed** is measured too, when the
repository has set `redCheck.runCase`: the gate diffs the file's case list
against the base, stages the whole file, and runs each new case alone by name.
Two things follow for you. A new case inside an existing file is no longer
invisible, so you do not need to start a new file to be measured. And a file
that does not **load** at the base — because it imports something the branch
adds — makes every one of its new cases crash-red for the same reason, so the
gate reports that it measured the file rather than the cases; if you want a case
measured on its own merits, add it to a file that loads.

Two of its answers are not the end of the matter:

- **green** at the base is a test that does not need the implementation. Fix it
  or delete it. A declaration exists and a reviewer has to check it:
  `red-check-exempt: <file> — <why the base cannot see the change>`.
- **crash-red** is not proof on its own, **per file**: it says the file cannot
  import the branch, and a test asserting nothing clears that bar. Make it fail
  on an assertion, or declare it with
  `crash-red-accepted: <file> — <why no assertion is reachable at the base>`.
  An assertion-red sibling does not cover it.

If your repository has configured no runner — neither `redCheck.adapter` nor
`redCheck.run` — the gate says so and exits 2, and
the proof is manual and yours: check out the merge base somewhere that is not
your working tree, run each new file alone there, and record the verdict per
file. Say in the handover that the proof was manual — that sentence is the
difference between a measured claim and a remembered one.

## Finish

```bash
specgate spec-gate <the spec file>
specgate red-check --base origin/main
specgate test-guard --base origin/main
```

Commit **the tests alone** — the test files and their own support and fixtures,
nothing else — with the per-file verdicts in the body. From this commit on,
these files **are** the spec: `implement-to-green` may not touch them, and
`test-guard` refuses any later change that carries no declaration.

Hand the result to the human in chat. Do not push and do not open a pull
request. The handover names, per statement: the file, the verdict label
(assertion-red · crash-red · cannot verify), and every statement that got no
test — with the reason.

## What you must not do

- Write production code, or a stub that makes a test pass.
- Improvise a weaker version of a statement you cannot test. That is a spec
  defect: report it, commit `spec-conflict: <S-id> — <what is untestable about
  it>`, and send it back to `spec-harden`. Reinterpreting it quietly is the one
  liberty this phase does not have.
- Write a test for a statement whose question is still open.
- Claim red from a run you did not read, or from a subset you chose.
