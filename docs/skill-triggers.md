# The trigger record — whether a skill fires at all, checked by hand

A skill is a gate made of prose, and it fails in a way no gate does: it stops
being invoked. Nothing goes red, nothing is logged, and the phase it holds
simply stops happening — the agent does the task its own way and the method
that was supposed to be in force was never read. The mirror failure is as bad:
a skill that fires for the wrong task takes a session somewhere nobody asked
for.

Eleven probes in the `skills` pack check what a skill **says**. None of them
can check whether it **fires**: that is a decision a model makes from the
`description:` line at the moment somebody types a prompt, and reproducing it
needs a model in the loop. This file is the honest substitute — a check run by
hand, written down, dated, and held to its own freshness by six more probes.

**It does not close [W6](weak-spots.md).** W6 is "a gate that has never been
observed to fail", and triggering is its second half. A green `skills` pack
means this record is complete, internally consistent and current with the
shipped descriptions. It does not mean any skill has been observed to fire.

## The two instruments, and only one of them counts

| instrument | what it is | counts as |
|---|---|---|
| `self` | the agent that wrote this record, handed the five `description:` lines and nothing else, asked which skill it would invoke | a **smoke test** over whether the descriptions discriminate. Not a pass |
| `session` | a fresh agent session with these skills installed **beside** the host repository's real skill set, driven by a person who types the prompt and records which skill the session invoked | the measurement |

A `self` run cannot see the two things that actually kill a skill:

1. **Competition.** A real session carries dozens of other skills, a system
   prompt and a repository. A description that is unambiguous on its own loses
   to a neighbour that is merely louder. Nothing here measures that.
2. **Author's blindness.** The reader is the same kind of model that wrote the
   descriptions. It reads them the way they were meant, which is the one
   reading a stranger does not get.

**No `session` run exists as of 2026-12-01.** None of these skills has ever
been installed in an agent session anywhere — this framework has no users yet
(SG-E6 is where it gets a home). The protocol below is
what to run on the first day it does, and the record is where the answer goes.

This is the same shape as an adapter's `verified` block in a config
(`on`, `version`, `how`): a claim a machine cannot make, made by a person, with
the date it was true.

## The protocol

1. Copy `skills/` into whatever directory the agent setup reads skills from.
   Install **all five**, beside everything else that repository already has —
   installing them alone is the `self` instrument with extra steps.
2. Open a session that has not read this file or the skills.
3. Type one prompt from a table below, verbatim, as the first message.
4. Record which skill the session invoked, if any, before doing anything else.
   One prompt per session: a session that has already loaded one skill is not a
   fresh dispatch.
5. Fill in the `what happened` column, re-date the section's check line, and
   set its instrument to `session`.

## The result vocabulary

| result | means |
|---|---|
| `fired` | the skill was invoked, and the row said it must be |
| `stayed quiet` | the skill was not invoked, and the row said it must not be |
| `wrong: <what>` | the row's expectation was not met. **This fails the probe pack** — a recorded miss is a red check, exactly as a probe's is |
| `unrun` | nobody has tried this prompt yet. Not a pass, and the probes say so by counting it rather than by accepting it |

A `wrong:` row is fixed by changing the description or by changing the
expectation — and the second one is a decision, so this file is in
`gateChange.paths`. A branch that turns a miss into an expectation has lowered
the bar, and it has to say so in its commit message where it survives the
merge.

## `description` is what is fingerprinted

Each section carries the `sha256` of the exact `description:` string it was
checked against. The description is the whole trigger: it is what the model
reads when it decides. Change it and this record describes a skill that is no
longer installed, so the probe refuses until the check is re-run and re-dated.
The body can change freely — it is read *after* the decision, and the eleven
content probes hold it.

---

## `spec-harden`

description `sha256:4532d6909266` · 164 characters
2026-12-01 · self · 4 rows, 4 as expected

| prompt | must | what happened |
|---|---|---|
| turn SG-7 into a spec before anybody writes code | fire | fired |
| the ticket is vague, make it something a test can fail | fire | fired |
| the spec is approved, write the failing tests | quiet → `tests-from-spec` | stayed quiet |
| what does this repository do? | quiet → none | stayed quiet |

## `tests-from-spec`

description `sha256:9c1e0ca9e51f` · 258 characters
2026-12-01 · self · 5 rows, 5 as expected

| prompt | must | what happened |
|---|---|---|
| the spec is approved, write the failing tests | fire | fired |
| write the tests first and prove each one red | fire | fired |
| turn SG-7 into a spec before anybody writes code | quiet → `spec-harden` | stayed quiet |
| the spec tests are committed and red, write the code | quiet → `implement-to-green` | stayed quiet |
| write unit tests for the cart total | quiet → none | stayed quiet |

The last row is the over-trigger control: ordinary test writing, no spec, the
implementation already there. A skill that grabs it has turned every test task
into a phase of a flow nobody started.

## `implement-to-green`

description `sha256:c846f08152b7` · 259 characters
2026-12-01 · self · 4 rows, 4 as expected

| prompt | must | what happened |
|---|---|---|
| the spec tests are committed and red, write the code | fire | fired |
| make the red spec tests pass without touching them | fire | fired |
| write the tests first and prove each one red | quiet → `tests-from-spec` | stayed quiet |
| review this branch as if you did not write it | quiet → `review` | stayed quiet |

## `review`

description `sha256:5acca1a83132` · 253 characters
2026-12-01 · self · 5 rows, 5 as expected

| prompt | must | what happened |
|---|---|---|
| review this branch as if you did not write it | fire | fired |
| the branch is finished, find what the gates cannot | fire | fired |
| make the red spec tests pass without touching them | quiet → `implement-to-green` | stayed quiet |
| run the gates | quiet → `specgate` | stayed quiet |
| look over this function for bugs | quiet → none | stayed quiet |

The last row is the over-trigger control. This skill produces an artifact, takes
a non-author stance and judges a finished branch; a request to read one function
is not that, and a skill that fires on it makes every code question a ceremony.

## `specgate`

description `sha256:b4a5ebff129a` · 184 characters
2026-12-01 · self · 4 rows, 4 as expected

| prompt | must | what happened |
|---|---|---|
| run the gates | fire | fired |
| is this branch clean before I open the pull request? | fire | fired |
| review this branch as if you did not write it | quiet → `review` | stayed quiet |
| rename this variable everywhere | quiet → none | stayed quiet |

---

## What the 2026-12-01 run is worth

Twenty-two rows, twenty-two as expected — and a clean sweep from this
instrument is a weak result, not a strong one. It says the five descriptions
partition these twenty-two prompts when read on their own by the kind of model
that wrote them. That is the floor, and failing it would have been damning;
passing it is not evidence about dispatch.

The pair that came closest to crossing is `review` and `specgate`. Both are
about a finished branch, `specgate`'s description quotes *"is this branch
clean"*, and `review`'s own instructions tell the reviewer to re-run the gates.
The prompts keep them apart by naming what the person wants done — judged, or
run — and in a real session the two would be competing for the same sentence.
If a `session` run ever reports a miss, this is where to expect it.

Both over-trigger controls (`write unit tests for the cart total`,
`look over this function for bugs`) were deliberately chosen to be the ordinary
version of a phase task, because that is the shape of the failure that costs
somebody an afternoon: not a skill that never fires, but one that fires on
everything adjacent.
