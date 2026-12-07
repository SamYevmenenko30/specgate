# The method

Three phases, each in a fresh agent session, each ending at a gate that a script
decides. Review is a fourth session, and it is a human's.

The whole thing rests on one observation: an agent that writes the test and the
code in one session writes a test that passes. Not dishonestly — it simply
knows the implementation it is about to produce. Splitting the work into
sessions that cannot see each other is what makes the test an independent
statement about the behaviour, and the gates are what make the split checkable
instead of a convention.

## Phase 1 — spec-harden

In: a ticket, a bug report, a paragraph from someone who wants something.
Out: `docs/specs/<TICKET>.md`, and nothing else. No code, no tests, no branch.

The phase's whole job is to turn prose into **numbered statements a test can
fail**. A statement you cannot imagine asserting is not hardened: it gets split
or sharpened until you can. Everything the ticket leaves undecided becomes an
open question, and an open question is answered by a person — never defaulted by
the agent that found it. A defect whose fix would flip a decision somebody made
goes into `## Open questions`, not into the spec body.

The gate: **spec-gate**. Sections present, statements numbered and unique, no
holes in the numbering, every acceptance criterion mapped to a statement or
declared `blocked: Qn`, no open question left both unanswered and unclaimed.

## Phase 2 — tests-from-spec

In: the hardened spec. Out: failing tests, committed.

A fresh session, which has never seen an implementation plan. It writes tests
that cite statements, runs them, and proves they fail **for the right reason**.

The gate: **red-check**, and it is ported. It checks out the merge base in a
worktree of its own — never your working tree, which another session may be
switching branches in — stages one added file at a time with the support files
added beside it, and runs the repository's own command on it. Never a sibling
test file: one staged beside the file under measurement can manufacture its
verdict. Three verdicts:

- **assertion-red** — the test ran and an assertion failed. This is the proof.
- **crash-red** — the test died before asserting (missing import, missing
  table). It proves the code is absent, not that the test is about anything.
- **cannot verify** — the harness could not run it. Fail-closed, never a pass.

Each one also carries **why** — `assertion`, `import`, `symbol`, `fixture`,
`harness`, `environment`, `collection`, `timeout`, `unreadable` — because "red"
is not one thing. Two of those causes decide the verdict rather than describing
it: a redness that came from a **hook** is cannot-verify (a setup that cannot
run is a broken harness, not a proof), and a **symbol** missing from a module
that already resolves is refused by name, because the Given could have been
built and the case could have failed on an assertion.

A case the branch adds to a file that **already existed** is measured the same
way, when the repository has set a command that runs one case: the gate diffs
the file's case list against the base and runs each new case alone by name. That
closes W2 — roughly 4–7% of new cases used to arrive invisibly — with two
conditions it states per run: a file whose cases cannot be read from its text is
cannot-verify, and a file that does not load at the base makes every one of its
new cases crash-red for the same reason.

The honest limit that remains, in [docs/weak-spots.md](weak-spots.md):
`expect(1).toBe(1)` is assertion-red. Citation and relevance are different
questions, and per-case measurement answers the first one.

The phase has a skill, and it carries the half no gate can see: that a value the
spec does not give is a spec question rather than a fixture to invent; that the
observation has to be something an implementation could actually produce; that a
`beforeEach` which fails on the schema is crash-red dressed as proof; and the
self-check for a test that is about nothing — **delete the mechanism your test
names and ask whether it would still fail.** Those first three are W5, measured.
[skills/tests-from-spec](../skills/tests-from-spec/SKILL.md).

## Phase 3 — implement-to-green

In: the spec and the red tests. Out: code, until the tests pass.

Spec tests are **read-only** in this phase. An agent that disagrees with a test
does not edit it: it commits a `spec-conflict:` declaration saying which
statement it believes is wrong and why, and stops. Someone decides.

The gate: **test-guard**. Four shapes, because each was walked past a gate that
only knew the first one:

| shape | declaration, on the file the gate names |
|---|---|
| a test file was edited | `spec-conflict:` · `spec-change:` · `test-fix:` |
| a test was added and then bent | the same three |
| a test file was **deleted** | `test-removed:` · `spec-conflict:` · `spec-change:` |
| a test file was **renamed and edited** | the same three as an edit, on the **new** path |

A deletion takes a different set on purpose: "the test was wrong about a
detail" is not an answer to a test that is *gone*. Which trailer answers which
shape is config (`testGuard.changeTrailers`, `testGuard.deletionTrailers`), and
the lists are spelled out rather than derived from one another — a gate guessing
which declaration it will accept has a failure message that is also a guess.

Plus: a committed `.only`, `.skip` or `.todo` is refused outright, with no
declaration available, and it is found by reading the file's code rather than
its text — a `.only` inside a comment is not a committed `.only`.

The phase has a skill, and the skill is the half a gate cannot do: it names the
cheaper disguises (`as any` over the diagnostic a test was written to raise, an
exact assertion loosened into a containment one, a synchronous assertion wrapped
in a retry, a suite run with `--update` so a snapshot rebases) and it says what
is *not* a spec conflict — a disagreement with a benchmark, a profiler or a
library's documentation. The tests are the contract; everything else is
evidence. [skills/implement-to-green](../skills/implement-to-green/SKILL.md).

## Phase 4 — review

A human, on their own machine, with the agent as an adversary rather than an
author. The review produces an artifact keyed to the head commit, and the merge
gate wants one — see **review-present** in [docs/gates.md](gates.md). That gate
is about **ownership**: a non-author owned the files the branch changed. Findings
are advisory; the artifact's presence is not.

A review may also **predict**, and that is a gate of its own. A row names a
statement, a **case the branch adds**, and what the reviewer expects that case to
do; **predictions** runs it twice — at the head, where it must pass if the
reviewer's model of the code is right, and at the **merge base**, where it must
not, because a case that already passed describes behaviour somebody else had
built. That second half is red-check's own rule pointed at the reviewer, and it is
what keeps the mechanism from degenerating into "the reviewer writes another
test". A prediction that does not hold is not a failure; an **undisposed** one is
— either the model was wrong and the review declares it, or the behaviour is
wrong and that is the finding. What it cannot promise is the first line of
SG-D10: a reviewer who read the implementation can derive
a correct prediction from it, and then the gate proves reading rather than
understanding. Nothing here sees where anybody looked.

The skill carries the order of damage, because it is not the order things are
easy to spot in: **vacuous tests** first (and measured, not read — mutate the
implementation by hand and confirm a test fails), then **invariants that are
only prose**, then **boundaries crossed by accident**, then **prose drift**. A
finding is `file:line` plus a severity plus a concrete failure scenario plus
`CONFIRMED` or `PLAUSIBLE` — never a recommendation in the place of a finding,
because roughly a quarter of first-pass findings do not survive refutation and
because a remedy adopted verbatim has been wrong three times on one project.
[skills/review](../skills/review/SKILL.md).

## One command, and what its header is allowed to mean

`specgate ready` runs the lanes a repository declares, in one order — the probes
first, then the gates that read the tree, then the ones that read the branch —
and prints one block with each lane's verdict and the commit it ran on.

It checks **nothing itself**. Every verdict in the block belongs to another
gate, and a lane's status comes from two machine facts: that gate's **exit
status** and that gate's own **`--json`**. Never from its text. One source
repository counted red markers with a regexp over the child's prose, and
re-wording a line in a gate made the block read "0 red" under a READY header
while the child was refusing.

Two rules on top of that, and both are about not trusting the block too much:

- **a lane with no probes behind it is `cannot verify`**, whatever the gate
  said. That is the machine form of the second rule in
  [AGENTS.md](../AGENTS.md) — a gate without probes is not a gate — and it is
  why three gates in one repository could be dead for weeks with their rows
  still in the table. Two claims hide in that sentence and until 2026-12-02
  only the first was checked: a probe **exists** for this gate (a fact about
  the checkout, counted by importing the probe modules) and the probe set
  **ran** in this run (a fact about the commit). `RD02` is the second one, a
  note until 0.5.0 because a repository whose `ready.steps` has no
  `gate-probes` lane gets READY today — SG-D8.
- **`--quick` is the inner loop and says what it skipped.** It runs the tree
  gates without the probe set, because the probe set was 216 s of a 217 s quick
  run, and an inner loop that costs four minutes is not one.

A lane may also be one of the repository's **own** commands — its lint, its
build, its test run. The block marks those, because a command has only an exit
status and nobody should read its zero as a gate's verdict.

## What a person still does

Answers the open questions. Decides a `spec-conflict:`. Approves a gate change.
Reads the review. Merges.

**Run here, on this repository, since 2026-11-29 (SG-E2).** One feature went
through all three phases in this repository using these gates, and phase 1 found
four defects before a line of code — including a probe runner that printed
`✓ 0 probe(s), every planted defect reported` and exited 0 for a filter nobody
matched. Phase 2 is the one that does not fully work here: `red-check` is CANNOT
RUN because this repository's tests are probe modules, so the red tests were
proven **by hand**, and the three reds were one `symbol` crash-red and two
timeouts rather than assertions. The vocabulary names the gap; nothing enforces
it. Card SG-E2 carries the ledger.

Everything else — the three phases, the fourteen gates, and the probes that keep
the gates honest — is machine work, and this repository is that machine.
