---
name: review
description: Adversarially review a finished branch on this machine and produce the review artifact, as somebody who did not write it. Step 4 of the spec-first flow — run it in a FRESH session that did not implement the ticket, and report findings rather than fixes.
---

# review

The last phase, and the only one a person owns. Your job here is to be an
**adversary**, not a second author.

Assume the gates passed — they did, or this branch would not be in front of you.
What you are looking for is what no gate can check.

## You did not write this

A self-review is not a review. The reviewer is not the author of the commits
under review, and the gate that will check this refuses an artifact whose author
is the commit author.

If you implemented this ticket, say so and stop. The agent whose code is being
judged is the least neutral party there is — the same reason the implementation
phase does not get to resolve a spec conflict.

## In scope: exactly what the gates do not cover

The gates have already said that the spec is hardened, that the tests were red
before the code, that nothing was bent, that the links resolve and that the
board agrees with itself. None of them can see:

- whether a test asserts the **spec's claim** or merely what the code happens
  to do;
- whether an invariant is **enforced** or only promised in prose;
- whether a boundary the diff crossed was **declared**;
- whether the prose this branch carries still describes the behaviour;
- domain correctness against the ticket — the thing the spec was *about*;
- authorisation, scoping and anything money-shaped;
- the quality of user-facing or translated text;
- a conscious shortcut nobody wrote down.

## The four ways agent-written code degrades, in the order of damage

Work through them in this order. It is the order of what the defect costs, not
the order of what is easy to spot.

1. **Vacuous tests.** Does each test assert the observable the spec names, or
   what the code happens to do? Do not read this one — **measure it**: pick two
   tests, mutate the implementation by hand (flip a comparison, drop a filter,
   remove the branch the test names) and confirm a test actually fails. If
   nothing fails, the test proves nothing, and that is a blocker however green
   the suite is.
2. **Invariants that are prose.** A comment promising "callers must pass a
   unique key" is not an invariant; a constraint is. Find every claim about
   money, ownership, isolation or uniqueness and locate the thing that enforces
   it. A cross-module promise is either enforced on the other side or written
   down as debt — never left as a sentence.
3. **Boundaries by accident.** Is the dependency this diff added declared
   anywhere? Is the logic in the layer that owns it, or in the adapter where it
   was quicker? A rule implemented at the edge is a rule no test of the inside
   can judge.
4. **Prose drift.** Does any spec, decision record, convention file or readme
   now describe behaviour this diff changed? Quote the stale line, with its
   path.

## Procedure

1. **Check out the head and record the SHA.** Everything below is about that
   commit. A later push invalidates the review — see the limits at the end.
2. **Read the spec and the tests first, the implementation second.** In the
   other order you review the design you have just absorbed, which is how a
   reviewer becomes a second author without noticing.
3. **Find per dimension, then refute.** Go dimension by dimension rather than
   file by file, and then try to **break each finding you have** before it
   counts. Measured on this pattern: roughly a quarter of first-pass reviewer
   findings do not survive that step. A finding that survives is `CONFIRMED`; a
   finding you could neither confirm nor refute is `PLAUSIBLE`, and it is
   labelled that way rather than rounded up.
4. **Re-run the gates yourself, on that commit.** Do not trust a pasted block:
   a verification block is a claim about a run somebody else did, and the whole
   point of this phase is that claims get checked. Say which gates you ran and
   which could not run here, and why.
5. **Write the findings** (next section).
6. **A finding that will not be fixed now becomes a numbered row in whatever
   ledger this repository keeps.** Nothing stays as an unresolved comment — an
   unresolved comment is a finding with no owner, and it is gone the moment the
   thread is resolved.
7. **Produce the artifact** and hand it over. Your approval as a person is a
   separate act from the artifact, and you do not give it while your own review
   has a blocker standing.

## What a finding is

| field | |
|---|---|
| where | `file:line` — the place, not the pattern |
| severity | **blocker** (correctness, money, isolation, or a test that proves nothing) · **should-fix** (a real defect that is not a blocker) · **nit** (taste) |
| failure scenario | concrete inputs or state, and the wrong output or the crash they produce |
| verdict | `CONFIRMED` or `PLAUSIBLE` |

Three rules about the shape, and each of them is a thing reviewers get wrong:

- **State the defect, not the fix.** A finding is a statement that something is
  wrong, with the scenario that shows it. A suggested remedy may follow, marked
  as a suggestion — but a recommendation standing in the place of a finding
  gives the author nothing to check and everything to apply.
- **A finding you cannot make concrete is a question, not a finding.** Ask it as
  one.
- **Verify the premise before reporting.** "This query is unscoped" needs *the
  query*, not the pattern. "This will deadlock" needs the two orders. A finding
  whose premise was never checked is how a review spends somebody's afternoon.

If the diff is clean, say so. Do not invent findings — a review that always
finds something is a review nobody can read for signal.

## A remedy you suggest is checked like a defect

This is the phase's own recorded failure mode, and it is measured rather than
imagined. On one project, **three times**, a reviewer's recommended fix was
applied verbatim and was itself wrong. And once the mirror case: a finding that
was correct, whose fix — written by somebody else, on the strength of the
finding — introduced a new defect.

So:

- check your own suggested fix against the tests **before** recommending it, at
  the same standard you applied to the code you are reviewing;
- when a finding of yours is accepted, **review the fix as a change of its
  own**. A correct finding does not make its fix correct, and the authority your
  finding earned is exactly what stops anybody looking at the patch.

## The artifact

A review is evidence only if somebody else can read it later. The artifact
carries:

- the **commit** it covers;
- **who** reviewed, and with what model at what reasoning effort. Self-reported
  and honest: this rests on accountability, not on proof, and a review done
  cheaply and labelled as a deep one is worse than no review;
- a one-line **verdict** (`2 blockers, 5 should-fix, 3 nits`, or `clean`);
- the findings, in the shape above.

**Post it with `specgate review-post <pr>`**, which puts it where the gate
reads it — a comment on the pull request — and adds the one part a gate can
check: the commit you read, and the **content hash of every file you covered**.

```bash
specgate review-post 42 --head <the sha you reviewed> --model <m> --effort <e> \
  --verdict "2 blockers, 5 should-fix" --findings review.md
```

`--head` matters: give it the SHA you actually checked out. If the author pushed
while you were reading, the artifact says what you read rather than certifying
the new head — and the gate then names exactly which files the later push left
uncovered. **Do not re-post a wider claim than you read**; the coverage list is
checked against the commit it names, and an artifact claiming content that
commit does not have is refused as forged.

If this repository has configured no forge, `specgate review-post` exits **2**,
which is **not a pass** — it means nothing was posted and nothing is checking
that a review happened. Put the artifact where the repository's own process
notes say, and say in the handover where you put it and that the gate could not
record it.

## A prediction, where the repository asks for one

On the paths a repository names in `predictions.paths` — the ones where being
wrong is expensive — the artifact carries one more block, and `specgate
predictions --artifact <file>` runs it. The table is found by its header CELLS,
so the heading above it is yours to word:

```markdown
## Predictions

| statement | case | expected |
|---|---|---|
| TICKET-12/S4 | S4 removing one offer leaves the other seller alone | the other seller keeps 10 and no new key appears |
```

The statement is **qualified** (`TICKET/S4`), because a bare `S4` names 143
statements in the largest corpus. The case is a test case **this branch adds**,
by the name the runner matches. The expected is what you believe you will see.

The gate runs that case **twice**: at the head, where it must pass if your model
of the code is right, and at the **merge base**, where it must not. A case that
already passed before the branch existed describes behaviour somebody else
built — a restatement rather than a prediction — so the strongest prediction is
about a case that does not exist at the base at all.

**Write the row before you run it.** A prediction that turns out wrong costs the
branch nothing and costs you nothing to say; what fails the gate is a prediction
nobody disposed of. Under one that did not hold, write exactly one:

```markdown
### Prediction: S4 removing one offer leaves the other seller alone

**Decision:** wrong-prediction — I had the accumulator keyed by offer, not seller.
```

or `**Decision:** finding — src/money/cart.mjs:14`, which is the thing this whole
mechanism exists to produce. Any other word is not a disposition, and the refusal
quotes it back.

The rows are hashed into the artifact's marker (`predicts=`), so a body edited
after the run no longer matches its own marker. That is the whole of what a
machine can hold here. A reviewer who ran the case first and then wrote the row
is indistinguishable from one who predicted it, and **a prediction derived from
the implementation you have just read proves reading rather than understanding
of the intent.** The value of this block is yours to take or to waste.

## Honest limits

- **A push costs you the files it touched, and nothing more.** The gate compares
  the content hash of every file your artifact covered against the head's, so a
  later commit invalidates only what it actually changed and names it. When the
  head has moved under you, review the **delta** and post again — the rest of
  your review still counts, which is new since 2026-11-29 and the whole of what
  weak spot W9 asked for. What is still true: do not re-certify blind. The gate
  checks your coverage claim against the commit you named, so a wider claim than
  you read is refused rather than believed.
- **Nothing here runs in CI.** Review is a reviewer's own machine, at a
  reasoning effort nobody can verify from the outside. That is a deliberate
  trade — a cheap automated once-over is what this phase replaced — and it is
  the reason the artifact names the model.

## What you must not do

- Review your own work, or re-certify a commit you did not look at.
- Report a finding whose premise you did not check, or whose scenario you cannot
  write down.
- Hand over a fix in the place of a finding.
- Approve while a blocker of your own is standing.
- Claim a gate ran when it did not. "Could not run here" is a sentence; a silent
  omission is not.
