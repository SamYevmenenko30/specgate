---
name: implement-to-green
description: Write code until the spec tests pass, without touching them. Step 3 of the spec-first flow — run it in a FRESH session, after tests-from-spec has committed red tests. The spec tests are read-only; a disagreement is a declared commit and a stop, never an edit.
---

# implement-to-green

The tests are the specification now. Write code until they pass.

Inputs: the spec, the red tests, and the conventions of every part you will
touch — this repository's `AGENTS.md`, its architecture notes, the ADRs the
ticket names. **Nothing about how this repository runs its tests is in this
file.** Read `specgate.config.mjs` and the repository's own scripts; a skill
that hard-codes a command is a skill that is wrong in the next repository.

## The one hard rule

**You do not edit the spec test files. Ever. Silently.**

If a test looks wrong — it asserts something the spec does not say, it uses a
wrong fixture, it contradicts an ADR — you are holding a *spec conflict*, and
the whole point of the phase boundary is that **you do not get to resolve it**.
The agent whose code a test blocks is the least neutral party there is.

1. Stop implementing against that test.
2. Write the conflict down: which test, which statement, what you believe is
   wrong, and what the code would have to do to satisfy it **as written**.
3. Commit it, with the trailer `test-guard` reads:
   `spec-conflict: <file> — <one line of why>`, and the detail in the body. One
   line per conflicting file, and it must **begin its own line**: quoted,
   indented, bulleted or inside a sentence it is prose about the mechanism and
   waives nothing.
4. Continue with the other tests. A human resolves the conflict — or a
   `spec-harden` revision followed by a `tests-from-spec` fix, each in its own
   session.

Editing the test instead is how "assert after the save/load round-trip" becomes
"assert the in-memory object", and how "assert after the toast" becomes "assert
the optimistic flip". That is the one failure this whole method exists to
prevent.

## The same move, in cheaper disguises

Each of these turns a red test green without appearing to edit an assertion.
They are the same move:

- a `@ts-expect-error` or an `as any` over the diagnostic the test was written
  to raise;
- loosening an exact assertion into a containment one (`toBe` →
  `expect.objectContaining`, an exact count → "at least");
- wrapping a synchronous assertion in a retry (`await waitFor(…)`), so a
  broken write becomes a slow one;
- running the suite with `--update` so a snapshot rebases onto what the code
  now does — a snapshot holds the expected value, so rewriting it IS rewriting
  the assertion;
- `.skip`, `.only` or `.todo` on the case that will not pass;
- deleting the case, deleting the file, or renaming the file and editing it in
  the same commit.

`specgate test-guard` refuses all of them, including the last three, which are
not edits to a test's text at all. It is not there to catch you; it is there so
that the choice is a declared one.

## What is NOT a spec conflict

The tests are the contract. **Everything else is evidence.** A disagreement
with a benchmark, a profiler, a library's documentation, a code generator or
your own reading of the code is not a conflict — it is a reason to look again.

And when the spec itself told you a test would change — an obsolete case that a
statement says is replaced — nothing is wrong, so declare it as what it is:
`spec-change: <file> — <what behaviour changed and why>`. Using the conflict
trailer for a sanctioned change inflates a signal a reviewer reads as "the two
phases disagreed".

A test the spec never mentioned, for a case the spec missed, you may **add**.
That touches none of the existing ones and it is welcome.

## Procedure

1. Read the spec, then the red tests, then the conventions of every part you
   will touch. Put each thing where this repository puts that kind of thing —
   if it has a layering rule, a module boundary or a purity rule, that rule
   decides, not convenience. A rule implemented at the edge because that was
   quicker is a rule no test of the inside can judge.
2. Work statement by statement. Run the narrowest thing that can fail after
   every edit — one file, one case — and the repository's own full command
   before you claim anything.
3. **Read the verdict from the output, never from the exit code.** No tests
   collected, a suite whose skipped count equals its total, a missing report, a
   crash before the first assertion: each is CANNOT VERIFY — not green, and not
   red either. Say "cannot verify" in those words rather than picking the
   nearer of the two.
4. Never pipe the output of the tool you are judging. `| head` and `| tail`
   report the exit code of `head`, which is 0 — measured twice, in two
   repositories, each time over a real failure.
5. Commit per statement, or per small group, naming the statement in the
   message. Keep the conflicts and the behaviour in separate commits.
6. When the behaviour you ship contradicts any prose the branch already
   carries — an ADR, a tech-debt entry, an `AGENTS.md`, a knowledge document,
   the spec's own premise-check section — update that prose **in the same
   commit** as the behaviour. A comment in code may state an invariant this
   module enforces; a promise another module has to keep belongs in that
   module's own rules or in the ledger, never as prose here.

## Rules of the edit

- **No dependency enters a manifest from this phase.** A missing dependency is
  a question for the human, who adds it by hand. "It is only a dev dependency"
  is not an argument — in a JavaScript repository a dev dependency executes
  code.
- **Do not widen a declared surface to go green.** A test config's `include`,
  an ignore pattern, a lint exception, a `tsconfig` path, a coverage threshold:
  each is a boundary a gate reads. Changing one is its own declared decision,
  made by a person, never a step in making a test pass. `specgate test-guard`
  guards the test configs for exactly this reason.
- An interface or contract file the test phase wrote is a **spec question**;
  giving it an implementation is your job.
- Never hand-edit a generated file, and never cite one as evidence.
- When a gate fails, read what it says before changing anything. **A gate that
  fails for a reason you do not understand is a finding, not an obstacle.**

## Finish

Run the gates in this order — cheapest and most fundamental first, because a
dead gate set makes every verdict below it meaningless:

```bash
specgate gate-probes
specgate spec-gate --touched --base origin/main
specgate test-guard --base origin/main
```

`test-guard` must be **0**. Exit 1 means something in the list above happened
and was not declared: go and declare it, or undo it — do not re-run the gate
hoping for a different answer. Exit 2 means the gate did not run, which is not
a pass; fix the cause or say plainly that it did not run.

Then the repository's own full command — whatever `specgate.config.mjs` and its
`package.json` say that is — and the repository's own red-check, if it has one.

Or let one command run all of it in order and print one block:

```bash
specgate ready --base origin/main
```

Its verdict comes from each gate's exit status **and** each gate's own machine
verdict, never from counting markers in anybody's prose. `--quick` is the inner
loop — the tree gates, without the probe set — and the block says in those words
that it is not enough for a pull request.

Hand the output to the human in chat. **Do not push, do not open a pull
request, do not post anything.** The last word on a phase is a person's.

## What you must not do

- Edit a spec test, in any of the disguises above, declared or not, to see
  whether the gate notices.
- Resolve a spec conflict yourself, even when you are sure. Being sure is the
  symptom.
- Report "the tests pass" from a run you did not read, or from a run of a
  subset you chose.
- Change a gate, a probe or the config so that a gate stops refusing your work.
  If a gate is wrong about this repository, that is a finding about the gate —
  say so and stop. `specgate gate-change` exists because this one is tempting.
