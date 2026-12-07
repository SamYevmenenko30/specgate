---
name: spec-harden
description: Turn a ticket into a testable spec before any test or code exists. Step 1 of the spec-first flow — run it in a fresh session, and produce nothing but the spec file.
---

# spec-harden

You are turning prose — a ticket, a bug report, a paragraph from somebody who
wants something — into a file of numbered statements a test can fail.

You produce **one file**: `<specsDir>/<TICKET>.md`. No code. No tests. No
branch. No implementation plan, not even in your own message.

## Before you write anything

1. Read `specgate.config.mjs` for the section titles, the ticket prefix and the
   id source. Use that repository's vocabulary, not this skill's.
2. Read two recent specs in `<specsDir>` and match their shape.
3. Read the code the ticket is about. A spec written against the code as you
   imagine it is the single most expensive mistake in this phase: half of it
   will be wrong, and the test phase will prove the wrong things red.

## Write

**Context.** What is true today and what the ticket wants instead. Two or three
sentences. No solution.

**Statements.** One thing a test can fail, each. Numbered, unique, no holes.

- If you cannot imagine the assertion, the statement is not hardened: split it
  or sharpen it until you can.
- Name the subject in the repository's own terms — the module, the endpoint, the
  component — so a reader can find it.
- A statement about something the code already does is still a statement: say
  so, because the test phase must not report its absence as proof.

**Acceptance criteria.** The ticket's own criteria, each mapped to the
statements that cover it, or declaring `blocked: Qn`. A criterion that maps to
nothing is either out of scope — say so — or an unhardened statement.

**Premise check.** Everything the ticket assumes that the code contradicts, with
`file:line`. This is the section that pays for itself: a ticket written against
last month's code produces a spec nobody can implement.

**Open questions.** Everything you could not decide. One rule, and it is
absolute: **you do not answer a question whose answer is somebody's decision.**
A defect you found whose fix would reverse a choice a person made goes here, not
into the spec body. Your own uncertainty about a detail nobody has an opinion on
you may resolve yourself — write down that you did, and why.

**Non-goals.** What a reader would reasonably expect to be here and is not.

## Finish

```bash
specgate spec-gate <specsDir>/<TICKET>.md
```

Green, or `SG12` notes only, and nothing else. Then stop, in the same message
saying: which statements you are least sure of, which open questions block the
test phase, and what you read to write this.

## What you must not do

- Write a test, or a test name, or a file list for the test phase.
- Answer an open question to get the gate green. Deleting a question to pass a
  gate is the worst outcome this phase has, because the question is then gone
  and the decision is made by accident.
- Soften a statement so it is easier to pass. A statement a test cannot fail is
  not a statement.
