# Can this do the grooming?

The question, in the owner's words: a ticket arrives, the pipeline works it out
in several variants, the team picks the best one and builds that — so a team
spends less on a business analyst, on grooming and on planning sessions.

It is the right question to ask of a spec-first pipeline, and it deserved a
measurement rather than an opinion. This page is that measurement, the prior art
it has to concede first, and what came out of it.

**The answer in one line.** The pipeline already does the grooming, and the
corpus can prove it per item; what it does *not* do is bind the result, and
binding — not generating variants — is the only part of this an exit code can
hold.

## What was measured

An earlier back-test ([W10](weak-spots.md)) asked a narrower question: were the
pipeline's later fixes **forks** — two defensible implementations of an agreed
statement, which is the unit a [wave](physarum.md) digs? F = 0.081, under the
0.10 that said do not build a generator.

That is not the owner's question. Deciding between two implementations is a
small part of grooming; raising the thing nobody had thought of is most of it.
And the first back-test's own taxonomy said so in its right-hand column — it
scored `MISSING-REQUIREMENT` as "no, a person had to be asked". A machine that
cannot **answer** a question can still be the thing that **asks** it, and an
asked question is what a grooming session produces.

So: a second back-test, pre-registered on 2026-12-11 before any item of the
sample was read, with two independent numbers.

| | |
|---|---|
| **R** | of the misses the pipeline had to fix later, the share a pass run at ticket-open would have **raised** — stated as a question to answer or a named option to choose. Not decided. Raised. |
| **M** | of those, the share raisable **from the repository alone** — a sibling spec, a schema column, a decision record, a ledger row, a module passport — without a person who knows the product. |

R is grooming's yield. **M is the one that decides whether a business analyst is
saved**, because an item only a person could have raised is an item that person
still has to attend.

The frame was mechanical and judgement-free: every spec of corpus A whose
statement set grew after the spec first became approvable (22 of 287, the whole
population rather than a sample), every revision line in its specs (76), the 15
most recently added rows of its debt ledger, and corpus B as an external check.
113 items in corpus A, every one carrying a quoted line and a path or commit;
none had to be dropped for want of evidence.

Each item was classified once, and **every yes was then handed to a reader told
to refute it** and to default to refuted when uncertain — the direction fixed in
advance, because a classifier that flatters the idea cannot answer the question
it was built to answer.

### R = 1 of 113

64 items were claimed raisable. **63 were refuted.** R = 0.009, against a
pre-registered floor of 0.20 for "build it".

A 98% refutation rate is itself suspect — an instrument can saturate on a
default — so the refuter was measured too: **58 of the 63 refutations cite a
path or a commit**, and exactly one rests on the uncertainty default alone. The
instrument was not saturated. It was reading files.

### M = 0 of 1

The single surviving raisable item claimed a repository source, and the check
killed it by counting what the source contained: the claim called cursor
pagination the house shape of the contract, and at that commit **2 of 8 list
envelopes carried a cursor and 6 were flat**. The shape it invoked did not
exist yet.

So M has no surviving numerator. Nothing in this data says any machine-raisable
claim withstands an attack.

### What did the refuting

| primary route | share of the 63 |
|---|---|
| **it was already raised at ticket-open** | **38 (60%)** |
| the input did not exist yet — a design, a policy, an audit, another ticket landing | 11 (17%) |
| it needed product knowledge, not a lookup | 5 (8%) |
| the claim's own premise was false against the file | 2 (3%) |
| knowable only after the implementation was attempted | 1 (2%) |
| it came from outside the ticket | 1 (2%) |
| no single route named | 5 (8%) |

Sixty per cent. Not "a planning pass could not have raised it" — **"the pass
already did"**. Item after item, the approval-time snapshot carries the question
with both branches named and a person's answer underneath it, and what happened
later was that the answer changed, or an input arrived that did not exist when
the question was asked.

Corpus A records this position in its own decision record on its ticket
orchestrator: writing the spec first *is* the grooming. The measurement agrees
with it, per item, at commit granularity.

### The deviations, and which way each cuts

- **One refuter per claim, where the pre-registration asked for two.** Fewer
  skeptics is *more* generous to a yes, and 63 of 64 fell anyway — so the
  "do not build" reading is the conservative one. Only the single survivor is
  undertested: it survived one reader, not two.
- **The completeness critic recomputed R at 0.509 / 0.298 / 0.000** depending on
  how it treated unchecked claims — because its input was truncated at 180 000
  characters by the script that fed it, so it saw 57 of the 113 items and
  believed one population had no refutation at all. That is a defect in the
  harness, not in its reasoning: on the full data, refutation coverage is 64 of
  64. Its structural findings stand, and one of them killed a claim on dates —
  a named source created 44 days after the ticket opened.
- **Eight tickets appear in two populations**; de-duplicating them takes the
  denominator from 113 to 105 and R from 0.009 to 0.010.
- **The frame can only see misses that were written down.** A grooming that
  would have stopped a ticket from being opened leaves no trace. That bias
  **under**-counts R, and it was stated in the pre-registration so the number is
  not read as a ceiling.
- **And the external check found a worse version of that limit.** Corpus B was
  measured under the same rules and its stop condition fired at once — 4
  evidenced items against a pre-registered minimum of 20, so it is
  `CANNOT-VERIFY` and its ratios are not reported as numbers. What it did
  establish is a habit the frame is blind to: **ten of its fourteen specs are
  byte-identical from birth to head**, and the corpus files its misses in four
  places other than the spec that missed them — a *new* spec, the board card,
  the debt file, and commit trailers. Its clearest case is a seventeen-statement
  spec created solely to carry another ticket's misses; because it was born
  approvable, the frame scores it as a spec that did not grow, while it **is**
  that growth under a new number. A corpus that grooms badly and files tidily
  and a corpus that grooms well can look identical from here. That is the
  sharpest limit on this page, and it widens the uncertainty rather than moving
  R, since a miss filed elsewhere is absent from the numerator and the
  denominator alike.

## What the market already ships

Seventy-five tools and papers were swept before any claim was made here. The
honest order is to concede first ([comparison.md](comparison.md) is the same
discipline).

| | | |
|---|---|---|
| **GitHub Spec Kit `assess`** | v0.13.0, 2026-07-17 | the closest prior art, and it covers most of the mechanism: a pass over an incoming idea, 2–3 named options with trade-offs, a recommendation, the blocking unknowns named. **Prompts only** — every stage is a skill whose output is prose. |
| **QOC / Design Space Analysis** | 1991 | "options, and the questions they force" is Questions–Options–Criteria. The concept we would be naming was published thirty-five years ago. |
| **CoCoADvISE / ADvISE** (Vienna) | 2015 | four of the five parts, and it *enforces*: options per decision, the follow-on questions each one reveals, constraints checked automatically. Driven by a hand-authored decision model rather than a repository, and it gates a radio button rather than the start of work. |
| **nubos ADR-0032 Plan Consistency Gate** | 2026-08-10 | enforces, by name and by exit code: a plan that contradicts a recorded decision is a critical finding. |
| **MADR**, **mdbook-lint ADR016**, **adrlint MADR01c**, **madr-lint**, **structured-madr** | 2017 → 2026 | the decision artifact must list two or more named options, and a linter fails CI when it does not. |
| **story-quality-gate** | 2026-10-26 | the refusal-at-ticket-open shape itself: a machine check on the ticket's planning text, and the ticket is not created when it fails. |
| **Jira DoR validators, required fields, checklist transition blocks; Azure DevOps work-item rules; GitHub issue forms** | long-standing | how teams actually enforce a definition of ready today: no transition into work until the planning fields exist. |
| **Cline plan/act** (v3.2.0, 2025-01-21), **Cursor plan mode**, **Claude Code `ExitPlanMode`**, **Antigravity `/plan`**, **Kiro specs**, **OpenSpec `--strict`**, **Archgate**, **gate-oriented-sdd** | 2025–2026 | planning as a *state* the tool refuses to leave, and plan-versus-decision linting in CI. |

Every row above does at most four of the five parts, and the one with four is
from 2015.

## The one gap nobody filled, and why it is empty

Searched verbatim — "options are not meaningfully different", "degenerate
options", "straw man alternative", option-diversity checks, MECE overlap checks:
**no tool, shipped or in the literature, refuses work because an option set is
degenerate.** Every options check in existence counts the options or checks that
a heading is present. What exists beyond that is human rubric language and a
case-competition textbook's two human tests.

So there is an open gap, and the temptation is to claim it. Three independent
design passes were run against our own framework to see what could fill it, each
told to attack its own proposals and to price the cheapest fake. They converged,
separately, on the same verdict:

> every check that judges the option set **as a set** — the count, the
> distinctness, the straw men, the discriminators, "which is better" — dies to a
> one-line fake.

"Option 3: do nothing" is one line. Making two identical options differ is one
extra path token that already exists in the tree. Inventing a name for a
discriminating case is one token, and it reads as the strongest proof the
framework can produce. A check whose fake is cheaper than the work is not a
check.

**The gap is empty because it cannot be filled at grooming time.** The option
set is author-written text, and every straw-man detector reads fields its author
controls. We do not claim it either.

## What is refusable: the binding, not the generation

What survived the three attacks was never about the variants. It is about the
**fate** of a plan — and there the cheapest fake *is* the work:

- **A predicate whose subject this repository does not have** — a module no
  passport declares, a table no passport lists, an event no contract defines, an
  endpoint the committed contract has no operation for. The fake is to name real
  objects, which means performing the lookup the groom exists to perform.
  (Feasible: corpus A commits 24 module passports, 145 tables listed in them, 79
  event contracts and 304 contract operations.)
- **An option that already holds at the merge base** — it commits to nothing, so
  no run could ever disagree with it. The same rule the prediction gate applies
  to a test case, pointed at a plan.
- **The option set and the pick sitting in the merge base**, where the
  implementing branch cannot author them. The fake is to get the grooming merged
  first — which is the workflow, stated out loud: the groom becomes its own
  reviewed artefact.
- **A head commit where a false-at-base predicate of the *picked* option does
  not hold** — the plan that was chosen is not the plan that was built. The only
  way past it is to build the thing.
- **A pick justified by a decision record whose own status line says it was
  superseded**, without naming the successor. `specgate plan` already prints
  `REVERSED, do not build on:` for the area, so no fake is cheaper than the
  lookup.
- **A path the branch changed that lies under no scope any acceptance row
  declared** — the groom said where the work would land; the diff says it landed
  somewhere nobody groomed. Its cheapest fake is to widen the declaration, which
  is why it ships with a companion note printing every declared scope the diff
  never touched: a 24-module footprint then arrives as 24 lines in a reader's
  hands.
- **A question the groom raised that no spec of the ticket carries** — answered,
  open or declared blocking. The fake is to paste the question into the spec,
  where the existing refusals judge it.

None of these counts variants. All of them bind a plan to what the repository
can check.

## Five holes measured in the shipped release

The gate doing 60% of the work in the table above is the one that refuses an
unanswered question. It has five ways through it, found by the same design pass
and then **reproduced by running 0.4.0**, not by reading it:

| | the fixture | 0.4.0 |
|---|---|---|
| a question "answered" with a bare `→` and nothing after it | one character | **exit 0, with a tick** |
| the same question with no arrow at all — the control | | exit 1, the refusal fires |
| a question open at the merge base and simply **deleted** at the head | | **exit 0** — the refusal's subject is gone, and the gate never reads the base |
| `blocked: Q9` where the spec defines no `Q9` | | **exit 0** — it parses as a block, so a criterion is parked behind a question nobody can ever answer |
| `blocked: Q1` where `Q1` is already answered | | **exit 0** — a criterion parked behind a settled decision |
| an arrow inside the **question's own text**: `- **Q1 — does A → B hold?**` | zero characters | **exit 0, with a tick** |

The arrow form itself is justified and measured: 291 questions in the largest
corpus read as unanswered without it, every one with its answer on the same
line. What is not justified is the branch of that pattern which accepts an arrow
followed by nothing.

All five are **closed** — `SG21`, `SG22`, `SG23`, `SG24`, `SG25` — and the release
policy decided how they land: a tightening of a gate somebody already runs
arrives as a **note** first, never as a refusal on the upgrade. `SG23` has no
schedule at all, because "not in this ticket" is an answer that leaves a
criterion correctly blocked and no gate can read which kind of answer it was.
The full account, including the two rounds of false positives the first versions
produced and the fourteen mutations that prove the probes, is
[W14](weak-spots.md).

**And closing them turned up the hardest fact on this page.** Measured over
corpus A's committed history: `## Open questions`, the only section its config
treats as questions, carries **4 questions across 685 spec blobs**; the other
**2 183** are in `## Answered questions`, which the config deliberately does not
read. So `SG13` — the refusal the 60% above is about — **has no subject in that
corpus's committed history**, and this measurement cannot see it refusing
anything.

Two readings fit. Either the refusal is doing its work before each commit lands,
which is exactly what a gate wired to that section would produce; or the
grooming is done by the spec-harden *phase* writing the question and its answer
together, and the gate is along for the ride. Nothing measured here separates
them, and the flattering one does not get the benefit of the doubt. What it does
settle is the direction of the claim: the asking is the phase's, and the gate's
contribution is to refuse the forms of *not* asking — which is why hardening it
was worth a day and why the five were each measured against the corpora before
they shipped (zero findings, after two rounds that were not zero).

## What this buys, and what it does not

The pass itself is cheap — cents to about a dollar a ticket, dominated by the
size of the spec it reads, on prices read on 2026-12-11.

What there is no evidence for is the saving. Corpus A evidences **no** grooming
cost at all: searched across its whole documentation tree, "grooming" appears
three times and every one is a Jira workflow status, never a meeting. There are
no meeting notes, no definition-of-ready document, no estimates and no story
points. So the break-even cannot honestly be stated in money, and it is not
stated here.

And M = 0 means this: **the business analyst is not saved by this mechanism.**
What the measurement supports is a narrower and still useful claim — the
questions get asked at ticket-open, in writing, where a gate can tell whether
they were answered.

## The decision

1. **Do not build variant generation as a gate.** R = 0.009 against a
   pre-registered 0.20, and independently every set-level check dies to a
   one-line fake. Generating options is a prompt; a prompt is the thing this
   project says is not its boundary. The market shipped that prompt in July
   2026 and the concept in 1991.
2. **Say that the grooming already runs**, and say it with this measurement
   rather than as a slogan — 38 of 63 refutations are "the pass already raised
   it", and the corpus's own decision record says the spec *is* the grooming.
3. **~~Close the five holes in the gate that does it~~ — done**, as notes under
   the release policy (`SG21`–`SG25`); the one-character bypass was first and
   the zero-character one last. Each was measured against both corpora before
   shipping, and the first version of two of them was wrong. One dialect of the
   fifth is left open on purpose, with a probe holding the abstention: see
   [W14](weak-spots.md).
4. **Then build the binding, not the generation** — the plan's scope against the
   diff it produced, the answer that left no mark, the question dropped between
   phases, the pick edited after the fact, the pick built on a reversed
   decision. One gate, codes earning their place one at a time, each with the
   probe that plants its defect.
5. **Claim nothing about saving a business analyst** until a corpus evidences
   what one costs there.
