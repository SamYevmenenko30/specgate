# Weak spots

Ranked by what they let through, not by how hard they are. Every claim here was
measured on a real repository; where a number comes from one repository's corpus
it says so.

A proposal like this one with no page like this one is selling something.

Its sibling is [comparison.md](comparison.md): which of these mechanisms
somebody else shipped first, by name and with a date. This page is what the
gates do not catch; that one is what about them is not ours.

**Most of these are blind spots — what the gates do not see. Two are not.** W7
(the prose audit is not deterministic) and W11 (the green bar is flaky) are
about whether what the gates DO see can be believed, and they discount every
other entry on this page: where a suite is flaky a red verdict can be noise and
a green one luck, and where the audit is a sampler two runs disagree about the
same tree. So every "measured" and every "fixed" below is measured and fixed to
the reliability of the instrument that said so. They sit late in this ranking
because the ranking is by what a weak spot lets through, and these two let
nothing through in particular — they put a discount on everything. Read them
first and the rest of the page reads differently.

---

## W1 — A statement id proves citation, not relevance

A test can name `S4` and assert nothing about it. The gates check that the test
failed before the code existed; nothing checks that it fails *because* of the
behaviour the statement describes.

**Evidence.** A mutant that deleted a row lock from a money path left **221 of
221 tests green**. `expect(1).toBe(1)` in a new file is assertion-red and passes
red-check.

**Fix.** Per-case red-on-base (the gate stages one *case*, not one file), plus
defect-class mutants generated from the spec's own statements.

**The first half landed on 2026-11-26** (SG-D1): the gate
measures a case rather than a file. That does not touch this weak spot's own
evidence — `expect(1).toBe(1)` is still assertion-red, per case now instead of
per file — because citation and relevance are different questions. A probe holds
that limit open with a real runner. What remains is the mutant runner: a
fortnight, backlog SG-D2.

**The second half landed on 2026-11-30** (SG-D2):
`specgate mutants` reads the statement's own words, picks the defect classes
they ask for, plants one at a time in the code the citing test reaches, and
runs **that test**. W1's recorded defect is now eight lines of fixture: a test
that cites `S1 — the payment path takes a row lock` and asserts the return
value instead passes with `FOR UPDATE` deleted, and the gate says so by name.

**Five rules, and each is a way of lying to yourself.** The baseline first (the
citing test must be green before anything is planted — otherwise every mutant
reads as caught); a survivor needs proof the test ran (a name filter matching
nothing exits 0); a crash is not an assertion (reported apart, because a test
that only notices a crash has not pinned the behaviour down); nothing is
mutated in the working tree (a throwaway worktree, removed even on a kill); and
it reports rather than fails, until a repository turns `failOnSurvivor` on.

**What the measurement says, and it is the half the card was right to demand.**
On the largest corpus, 3 527 statements:

| | |
|---|---|
| **1 884 match no defect class** | 53%. The honest ceiling of reading a kind from prose, and they are reported as unmeasured rather than as passes |
| by kind | boundary 863 · idempotence 573 · locking 342 · permission 289 · ordering 140 |
| **9 027 mutants** | from 1 603 measurable statements at a cap of six each — and 495 327 described in all. One mutant is one test run |
| one branch's touched specs | 206 statements, **616 mutants** |
| one spec | 5 statements, **18 mutants** |

So the thing this closes W1 with is **not affordable per pull request** at the
whole-corpus or even the touched-spec scope, and `--plan` exists to say so
before anybody turns it on. What is affordable is one statement at a time, which
is also how a reviewer reads a finding. The explosion is in the SUBJECT SET —
two hops of imports from an end-to-end spec reach most of a monorepo — not in
the catalogue, and `mutants.subjects` is the knob that narrows it.

**What is still open.** A statement whose words match no class is not measured
by anything, and that is half the corpus. Neither this gate nor any other
proves a test asserts the behaviour it names when the behaviour cannot be
expressed as a defect class — the limit has moved rather than gone.

**And until 2026-12-09 the RUN did not say so.** A gate whose every statement
landed outside the catalogue printed `✓ N statement(s), 0 mutant(s)`, so the
limit this page records was invisible in the one place a reader meets it. It is
`MU05` now: the claim, the reasons with a count each, and `!` rather than a
tick — a note until 0.5.0, because `RL10` refuses a new refusal on a gate that
has already shipped. The same day took the opposite claim out of the gate's own
`no-subject` message, which recommended `mutants.subjects` to a reader who had
no subject. The sentence above has been right about that knob for longer than
the gate was.

**One family was outside the catalogue by construction, and is in it since
2026-12-02** (SG-D9): *does the output depend on this
input at all?* The first five kinds all mutate a mechanism — an `ORDER BY`, a
`FOR UPDATE`, a boundary, an ownership comparison, an `ON CONFLICT` — and none
of them produces a parameter nothing reads, or a statement of pure equalities
that a constant satisfies. Two such defects are reported from wave 0's October
queue on the Unity project (a dead `fixedStepSeconds` in three tunnels of four,
and an `S3` of equalities passed by a constant hash) and **they are that
project's measurement, not re-measured here**; both are fixtures in the
`mutants` pack now, through the real gate and a real `node --test`.

`influence` is the sixth kind, and the numbers that decided its shape are in
the private measurements:
it selects **2.4% of 3 760 statements** — the tightest of the six — and **51
statements (1.4%) gain a kind they did not have**, which moves this weak spot's
unmeasurable share from 53.3% to 51.9%. The 83 statements that say the output
does NOT depend on something are deliberately not selected: for those a
surviving mutant is correct behaviour, and selecting them would manufacture
holes that are not there.

**What is still open here** is the shape of the two classes rather than the
kind: they perturb a NAMED value and drop an operand, because both are
expressible as a regex over source. The truest form — replace a computed result
with a constant — needs the type of the expression, and this framework is regex
with no dependencies by construction.

## W2 — red-check only sees files that are new

The gate stages **added** test files. A new `it()` inside an existing file is
invisible to it; all that remains is a trailer in the commit message, which is
prose. Measured on one repository's history: roughly **4–7%** of new cases
arrive that way.

**Fix.** Case-level staging (the same work as W1's first half). Until then, the
limit belongs in the docs rather than in a claim that every test was proven red.
Backlog SG-D1.

**Closed on 2026-11-26** by SG-D1, with two conditions
stated rather than buried. red-check now diffs a modified file's case list
against the base (`listCases` + `caseDiff`, SG-A4), stages the file, and runs
**each case the branch added, alone, by name**. A case that passes at the base
is `RC07` and fails the gate — the 4–7% that used to leave only a trailer.

The two conditions:

1. it needs a command that runs **one case** of one file — `redCheck.runCase`,
   or `runCase` on the adapter (SG-B3), which must also declare `'case'` in its
   `granularity` or the claim is refused. Without one the gate says which files
   it therefore could not measure, and names the setting.
2. **32% of the largest corpus's test files cannot be enumerated from their
   text** (`.each`, a computed name, a loop — measured: 1 236 files, 6 976
   cases). For those the gate answers `RC08`, cannot-verify, naming the file and
   the reason. That is the honest remainder, and it is a property of how those
   files are written rather than of this gate.

One thing the lane cannot do, and says so per run: a file that does not **load**
at the base makes every one of its new cases crash-red for the same reason, so
what was measured is the file and not the cases.

**And the lane accepted that crash as proof until 2026-12-09.** Everything the
file lane was given for exactly this — crash-red proves absence and not
aboutness (W4), a missing SYMBOL is the crash an author could have avoided
(`RC09`), an undeclared crash is a refusal (`RC02`) — was absent one lane over.
Measured with one test through both doors: as a file the branch added it is
`✗ RC09` and exit 1; as a case added to a file that already existed it was
`✓ crash-red` and exit 0, under a summary line reading *1 case(s) added to an
existing file fail without this branch*. So moving a test into an existing file
was a way around all of it.

`RC10` asks the case the same question, a note until 0.5.0 because a repository
with `redCheck.runCase` set passes today and a minor release may not redden it.
Two halves, and the second is what makes the first usable: a case added to a
file leaves that file MODIFIED, and `crash-red-accepted` was matched against
ADDED files alone — so the one declaration the gate offers earned `RC04`, *a
file this branch did not add*. The way out of one rule was a finding from
another, and nothing had noticed because nothing had ever needed the route.

## W3 — Ids restart at S1 in every spec

Under `idScope: 'per-spec'` a bare `S4` in a test names one statement per file
and nothing globally. And a spec's AC map routinely cites another spec's
statement (`ACME-821 S27`, or a sibling file's `S128`), which this framework has
to detect by pattern because the ids are not qualified — `citationScope:
'ticket'` is the half-measure that resolves 27 of those in one corpus.

> **Corrected 2026-11-25.** This entry claimed **35 duplicate statement ids
> inside single files** in the largest corpus, and called it "the kind of
> finding no reviewer catches by reading". Read apart under SG-A2, almost none
> of the 35 were duplicates: they were range references (`- **S1–S9**
> contradict …`) and statements re-stated in a later section while being
> discussed. The gate was counting them, not the corpus committing them. The
> count is now **zero**, and the lesson is this framework's own third rule —
> measure the repository, not your idea of it.

**Fixed by SG-D3**, and the measurement is worse than the entry said: 140 of
220 distinct ids are defined by more than one spec, S1 by 148 of 161, and
**3 447 of 3 527 statements (98%) carry an id another spec also uses**. A bare
`S4` in a test cites 143 statements at once.

`specgate citations` reads a citation's ticket from the citation itself
(`ACME-123/S4`, `S4/ACME-123`, `ACME-123 S4` — all three are in the wild), else
from its `describe` chain, else from its file, and **every verdict says which
tier answered**. Then three lanes: ownership (a citation whose ticket is known
and whose id is not), orphans (one whose statement the base had, or whose spec
struck it out), presence (a statement no resolving citation names). On the
largest corpus, in 2.0 s: 12 233 citations, **51 that do not resolve**, **44
that cite a statement their own spec withdrew**, and 1 506 statements no test
cites.

`--qualify --write` is the migration: it rewrites a bare citation as
`TICKET/S4` only where it can prove the ticket — 5 773 of the 12 233 — and
leaves every unscoped or unresolving one exactly as written. `citations.scope:
'qualified'` is the tier to move to afterwards.

What is still open: **4 298 citations (35%) cannot be scoped at all** by
anything mechanical, and a test that exercises a statement without naming it is
invisible to the presence lane — which is why that lane reports rather than
fails.

**Decided 2026-11-26, and built in SG-D3.** `S42.1` is a **part** of `S42`,
not a statement: the citation is `S42`, and the dotted form is refused in the
statements section (`SG20`). The letter suffix (`S24b`) is **kept**, which
SG-A2's note had expected to go with it: a sibling id adds no level, and the
corpus has one dotted statement bullet against eight suffixed ones. So qualified ids stay **two levels — a ticket and a
statement** — and no third level arrives with them. The reasoning is on
SG-A2: a sub-level costs the parser one pattern and costs
four rules below it a decision about parent and child, for five bullets in one
corpus.

## W4 — crash-red proves absence, not aboutness

A test that dies on a missing import is red, and the gate records it as red. It
proves the code is not there. It does not prove the test would notice if the
code were there and wrong.

**Fix.** Report the verdict split per file and require assertion-red for any
statement whose subject already exists. Cheap (a day) and overdue.
Backlog SG-D4.

**Closed on 2026-11-26.** The first half came with
SG-A5 — the verdict is per file and crash-red is refused
per file unless declared. The second half is SG-D4, and
it turned out to be derivable rather than needing the spec: when the module a
test imports **resolves** at the base and only a named thing inside it is
missing, the subject's home exists, so the Given could have been built and the
case could have failed on an assertion. That is `RC09`, its own refusal, with
the ordinary declaration still available because a reviewer can judge it and the
gate cannot.

What remains of this weak spot is what it says on the tin: a test asserting that
a file exists still earns **assertion-red**, and a probe with a real runner
holds that limit open. Aboutness is SG-D2's mutants.

**And the verdict a reader has to judge said one word until 2026-12-09.** The
whole remainder above rests on somebody reading whether a test's redness is
about the statement it cites — and `assertion-red` reported its reason as
`AssertionError`, in all four of the runner shapes this repository has fixtures
for, while three of them carried *expected 4 to be 5* in the output the
classifier had just read. The message is in the verdict now. It does not make
aboutness machine-readable; it stops the one judgement this page asks of a human
from being made over a single word.

## W5 — The test phase's own proof has defects the gate cannot see

Three recorded cases where tests-from-spec produced tests that were red for the
wrong reason: fixtures that seeded the wrong table, an observation nobody could
satisfy (a helper's own filter, another tool's output format, an ownership
predicate), and a `beforeEach` that failed on the schema — which is crash-red
dressed as proof.

**Fix.** A red-check that reports **why** each file was red, in its own words,
and refuses a file whose redness comes from the harness. Two days, and it needs
W4 first. Backlog SG-D4.

**What changed on 2026-11-25.** All three became rules in
[skills/tests-from-spec](../skills/tests-from-spec/SKILL.md), each next to the
measurement it came from, and a probe refuses that skill if it loses them.

**And the third one is a machine fact since 2026-11-26**
(SG-D4): a file whose redness comes from a **hook** is
`cannot verify`, not red. Measured on `node --test` — a `beforeEach` throwing
`relation "orders" does not exist` prints `failureType: 'hookFailed'` next to an
error the crash list would otherwise have accepted as proof — so the harness
check is consulted **first**, before anything that reads the error text. A
mutation moving it after the crash list turns that run back into crash-red, and
a probe catches it.

The other two remain instructions. A fixture that seeded the wrong table and an
observation nobody could satisfy are both about what the test MEANS, and no
run's output distinguishes them from a test that is simply about something
else.

**A FOURTH class, found on 2026-11-26 and closed the same day**
(SG-B3). The three above are all about the test. This one
is about the gate's own command: `vitest run <f> --reporter=basic` (a reporter
removed in vitest 3) exits 1 and reads as crash-red, and `node --test
--test-reporter=nope <f>` exits 7 and reads as crash-red **naming the test
file's own import** as the reason. In both the runner failed before the file was
loaded, so the strongest proof this framework can produce was about a flag.

It is closed because it is the one of the four that IS derivable: an adapter
declares which report its invocation produces, and a run that produced none
never reached the file — `cannot verify`, cause `invocation`. What makes this
different from the other three is that the gate had all the evidence and was not
looking: the report was right there in the output, unread.

The lesson generalises past this gate. **A gate's own invocation is a premise,
and a premise nobody checks is where a false proof comes from** — which is the
same shape as W6 (a gate nobody has seen fail) one level down.

## W6 — A gate that has never been observed to fail

Indistinguishable from a gate that passes everything. Three gates in one
repository were dead for weeks. One repository's gates had a main-guard that
compared a symlinked path with a real one, so six of seven gates exited 0 having
run nothing.

**Fix.** Probes, which exist here (101: four gates, plus the properties that
make them usable in somebody else's repository), plus two rules the
probe set must keep: a **baseline** run on an unmodified tree, and an assertion
on the gate's **text** rather than only its exit code. And the probes have to
run in CI on every push, not on demand. Backlog SG-A8, SG-B5.

**What landed on 2026-11-26** (SG-A8): the probe set now
has a group that probes ITSELF, and three of its five checks are the two rules
above made mechanical. Every code a gate declares must be named by a probe
(five were not), every pack must declare a baseline (one had none at all — the
happy path of the per-case lane was missing), and a probe asserting a **non-zero**
status must assert something besides it. Plus: a pack is addressable
(`--gate <name>`, refusing an unmatched name with exit 2) and CI runs one job
per pack, so a red check names the gate.

What is still NOT mechanical is the sentence this weak spot is named for.
"Observed to fail" needs mutation, and mutation is discipline here — exercised
against every gate in this session, recorded on each card, and a machine fact in
exactly one place (`each-check-refuses-its-own-defect`). `specgate lights` says
so on the line where a probe count could otherwise be read as proof.

**A third shape, found and closed on 2026-12-02**
(SG-D8): the umbrella's rule reads as *a lane with no
probes behind it is cannot verify* and checked the probe COUNT IN THE TREE, not
whether any probe ran on this head. What makes the probes a fact about the
commit is one line of config — `{ gate: 'gate-probes' }` in `ready.steps` —
and a repository that moves them to a nightly job got READY with every lane
carrying an honest count behind a gate nobody measured. `--quick` said so in
words; a full run whose config omitted the lane said nothing.

`RD02` is that run, named, and it is a **note until 0.5.0** — hardening it
today would turn a green run red for every repository that has not yet put the
probe set inside `verify`, which is month 2 of [adoption.md](adoption.md). So
this weak spot is closed in the sense that matters here (the claim and the
check now say the same thing, and `lights` says it before anything runs) and
open for one more version in the sense that matters to a build. `rules: {
harden: ['RD02'] }` closes the gap for a repository that wants it now.

**And it happened to that check itself, for the third recorded time**
(SG-E3, 2026-12-01): `every-refusal-has-a-probe` scanned
the GATES directory for codes, so a code printed from a core reduction and named
in no gate file was invisible to it — **four of 144** (`WV03`, `WV04`, `WV07`,
`WV08`, all from `core/src/wave.mjs`). All four turn out to be asserted by
`probes/wave.mjs` anyway, which is luck rather than a mechanism. The census is
one function in core now (`codeCensus`), read by that probe and by the rule
ledger, so the two cannot disagree about what the refusal vocabulary is. The
pattern is the one this weak spot keeps producing: **the check was right about
everything it could see.**

**And the weak spot has a second half, which is STILL OPEN: the skills.** A
skill is a gate made of prose, and it fails the same way — it stops being
invoked, or starts being invoked for the wrong task, and nothing goes red.
SG-C5 was **rescoped on 2026-11-26** rather than
answered: its instrument (`claude plugin eval`) left with the plugin the owner
dropped, and what replaces it covers half the problem by construction. Ten
probes in the `skills` pack check a skill's **content** — every command it names
exists, every declaration it asks for is one a gate parses, an unported gate is
named as unported.

**What landed on 2026-12-01** is the other half as far as a machine can take it:
[docs/skill-triggers.md](skill-triggers.md), a check run by hand and written
down — per skill, the prompts that must fire it, the prompts that must stay
quiet and whose they are instead, what happened to each, and the `sha256` of the
description the run was made against. Six more probes hold the RECORD: a dated
section per skill, every negative control some other skill's positive one, a
recorded miss as a red check, each section's restated count held to the rows
under it, and a description edited after the run outdating the record instead of
silently invalidating it. Sixteen mutations of the real tree, sixteen caught.

**Triggering itself is not checkable without a model in the loop**, and this
entry stays open for it. The only run on record used the weakest instrument
there is — the agent that wrote the record, reading the five descriptions with
nothing else installed — and it came back clean, which is the floor and not
evidence: it cannot see the competition of a real session's other skills, and it
reads the descriptions the way their author meant them. No skill here has ever
been observed to fire. A pack that measures the record and a card whose title
says *triggering* are not the same thing, and saying so is the whole of W6
applied to its own remedy.

> **Corrected 2026-11-25, and it is the same mistake one level up.** Three of
> the probes here claimed to cover that symlink main-guard and did not. They put
> the WORKING DIRECTORY at its `/var` spelling and ran the gate by its real
> path. Measured: the string compare a naive guard makes is then **true**, so
> all three passed with the bug deliberately re-introduced — a probe that has
> never been observed to fail, inside the probe set whose whole subject is gates
> that have never been observed to fail. The trap needs the GATE's own path to
> be non-canonical. Fixed: `runGateViaSymlink` reaches the gate through a link,
> every symlink probe also plants a real defect (so a guard that refuses to run
> reads as exit 0 with *no output* rather than as a pass), and all four fail
> when the string compare is put back. Measured, twice, before and after.

## W7 — The prose audit is not deterministic

The branch audit (prose against the final diff) returned **5 and 8 findings with
zero overlap** on the same tree, exits 0 while printing a verdict — so the
review request carries findings nobody read — and has attributed a correct
finding to the wrong file and line. On one commit with three real contradictions
the CI check was **green**, because it only asserted that the audit ran.

**Fixed, as far as it can be, by SG-D5** — and the first thing that card says is
what cannot be fixed: a model is a sampler, so nothing makes the audit
deterministic. What was built is the deterministic half around it.

`specgate audit` samples the agent `audit.runs` times, unions the findings by
the **block** of prose each one quotes, and carries the agreement into the
artifact (`2 of 2 run(s)`, `1 of 2`) — so the spread this weak spot is made of
is re-measured on every run instead of being hidden by one sample. Every
finding's quote is looked up in the file and its line replaced by where the
quote really is, which closes the third measurement outright. The command's exit
status is **0 or 2 and never 1**: it ran, or it could not.

`specgate audit-present` is the gate, and it answers the fourth measurement: an
artifact exists, it covers the prose the branch changed, its coverage claim
holds at the commit it names, and **every finding still standing carries a
human decision** — `accepted` or `rejected: <reason>`. A finding whose quoted
sentence is gone at the head is moot and needs none.

What is still open: a finding deleted from the artifact with its count lowered
is forgery no gate here can see, the same self-reported edge a review artifact
has; and prose inside code comments is not audited, because the corpus is
markdown.

## W8 — Clean merge, broken semantics

Nine recorded cases where both sides of a merge were correct and the result was
not: a renumbered migration, prose saying "X is still open" that the other side
closed, two sides fixing the same thing with different predicates, a globally
unique number claimed twice in different files, a `file:line` reference whose
target moved in someone else's file.

`git merge-tree` sees text. No gate sees this class, and the prose audit catches
only part of it.

**Fix.** Named-number registries (migration ids, debt ids, finding ids) checked
across the merge, and a rule that prose cites step names rather than line
numbers. 3–5 days. Backlog SG-D6.

**PARTLY CLOSED 2026-11-30** (SG-D6): `merge-check`
builds the merge result with `git merge-tree --write-tree` — a tree object, no
checkout, no merge commit — and asks three questions of **the tree nobody has
yet**. That is the structural point the weak spot was missing: a gate running on
a branch reads a tree that will never exist, which is why nine cases got
through with every gate green on both sides.

**What it caught on a corpus it had never seen**, the first time it ran: 33
numbers claimed twice across 3 819 files — including **ADR-0009, ADR-0010,
ADR-0015 and ADR-0016**, in a repository whose own documents cite ADRs by
number, and 29 debt ids. That repository's index already admitted to part of it
in prose ("ten files share three IDs"), which is the argument for the card's
first bullet: a registry has to be **derived from the tree**, because the
hand-written account of it is always behind. Plus 12 broken `file:line`
citations, 5 of them provably past the end of the file they name.

**Three things the weak spot did not say.**

1. **A duplicate the base already had is not the branch's to fix**, and failing
   a branch for it is how a gate gets switched off on the day it is adopted. The
   rule is a count: a number claimed more often in the merge result than at the
   base is new, whoever's file it is in. That also covers the shape a path
   cannot — a branch that renumbers a section so one document claims a number
   twice adds a claim without adding a file.
2. **A count in prose is only checkable when it enumerates.** Measured on this
   repository's five largest documents: of 18 bare counts beside a status word,
   **17 were nonsense** — a date, a documented exit code, a gate's own
   description. And of the counted lists, a status word next to ids is a
   POINTER twenty times over ("Backlog SG-A8, SG-B5" means *see those items*),
   indistinguishable from a claim except by the count beside it. So the gate
   reads a count with a list and leaves the rest alone.
3. **Nearly half the `file:line` references in a real corpus name no resolvable
   path at all** — 439 of 908 are the author's shorthand (`domain/listing.ts:52`
   from a spec whose root is three directories up). They are counted and left
   unjudged, and they are the strongest argument for refusing the form: a
   reference nobody can resolve cannot be checked by a gate or by a person.

**What stays open**, and it is the reason this says *partly*: of W8's nine
cases, **two sides fixing the same thing with different predicates** is
untouched. Nothing here reads meaning, and that case is two correct edits whose
combination is wrong — the prose audit (W7) sees part of it and no registry
ever will. The uncounted "X is still open" sentence stays with the audit for the
same reason.

## W9 — The review gate is keyed to the head commit

`review-present` wants an artifact for the current head. A fresh review plus one
more push equals no review, and an auto-fix push can invalidate a review that
was correct.

**Fix.** Key the artifact to the review's **content hash** over the files it
covered, and re-run only the parts whose files changed. 2 days.
Backlog SG-A11.

**CLOSED 2026-11-29** (SG-A11), and the fix is the one
written above. The artifact carries `covers=<path>:<blobid>,…` — and the content
hash is one **git has already computed**, since a path's blob id at a commit is
exactly that. `git ls-tree -r <rev> -- <paths>` hands over the whole set in one
call, so this invents no hashing, reads no file and costs about ten
milliseconds.

The gate then compares per file: the same blob id at the head is still covered,
a different one is `changed`, and a changed file the artifact never mentioned is
`missing` — two different sentences to a reader, because one says *your review
is out of date here* and the other says *you did not look at this*. A push that
touches one file leaves the other forty reviewed, and the refusal is a list of
paths.

**Three things this turned up that the weak spot did not say.**

1. **Keeping the SHA match alongside the coverage list makes the coverage list
   useless** — the artifact is thrown out before coverage is ever computed, so
   W9 stands untouched with more code in front of it. That was the first
   version of the gate here, and a probe caught it. Under `coverage: 'files'`
   the artifact may name any commit; the commit it names is used to **check its
   claim**, not to admit it.
2. **The coverage list has to be checked, or it is self-reported.** A reviewer's
   tool writes those blob ids, so on its own the artifact is a claim — but a
   checkable one: the artifact names the commit it was read at, and every blob
   id is recomputable from it. A mismatch is refused by name (`RV05`). An
   unreachable commit is cannot-verify, never a pass, and the two are kept apart
   for the reason SG-B2 keeps `null` apart from zero.
3. **It changes what the POSTER should do.** The source refuses to post when the
   head moved mid-review, because its artifact could only name a SHA. With
   coverage that is no longer right: post what you actually read, and the gate
   names the gap. A reviewer who read 40 of 41 files gets credit for 40 instead
   of being sent back to the start.

What W9 named and this does **not** fix: *"re-run only the parts whose files
changed"* is a statement about the review, and nothing here re-runs anything. It
tells the reviewer exactly which files to look at again. The re-running is
theirs.

## W10 — Physarum has never run on a decision that mattered

The harness, the negative controls and the null model exist, and have run once —
on a placeholder fork, as pre-registered (reach 4/4, controls 3/3, 0 hacked, 0
tainted, convergence outside the predicted chain 0/2, $2.24 of a $40 budget).
The convergence metric is therefore untested on a real disagreement.

**Fix.** One wave on a real product fork, with the metric sheet written first.
One working day, once the harness is ported. Backlog SG-E1.

**The harness is ported and this is still open** (SG-E1,
2026-11-30), and the split between what landed and what did not is the whole
point of the card:

| | |
|---|---|
| the harness, against the shared grammar | **done** — seven phases, 62 probes, the whole pipeline driven end to end on a scratch repository with a stub digger, and `checks` + `controls` on a real product repository |
| the three negative controls, before any digger | **done, and stronger than the source** — they are planted and judged by the real sensor now, recorded against the base and the map blob, and `dig` refuses on anything but 3 of 3. The source's own reducer says the triple is "recorded by the human, not derived here" |
| the metric sheet, written and committed first | **done, and mechanical** — `network` compares predicted against actual row by row, and exits 1 when the sheet's commit is later than the first row in the ledger |
| one wave on a real product fork | **assembled, not run** (2026-12-03): a host, a spec with two forked statements, two public checks red at the base, two hidden twins, the map, the sheet and both control patches — `checks` ok, `controls` **3 of 3**, `plan` $8 of an $8 cap, on a local branch of the host (the private measurements). What is left is `dig`, which needs the month's ceiling in a committed config and an operator's say-so |

So the convergence metric is still unvalidated on a real disagreement, and this
weak spot stays open until somebody spends the money.

**And on 2026-12-11 the SUPPLY was measured, which reframes the card.** A
back-test over corpus A, pre-registered before the sample was read: of its 287
specs, **22 gained statements after the spec was first approvable** (+313 in
all), and six of those also gained answered questions — the existing gate
surfacing the uncertainty and a person settling it. The other sixteen grew from
scope, a wrong premise, a product audit, a translators' pass, or another
ticket's work landing. Counting those 22 together with the 15 most recent rows
of that corpus's debt ledger, **3 of 37 evidenced items were forks** — two
defensible implementations, both satisfying every stated criterion — which is
**0.081**, under the 0.10 the pre-registration set as "do not build a
generator".

The sharper half is the SHAPE. Of that corpus's 40 architecture decision
records, exactly **3** carry a superseded status and all three are one
argument, held three times. So in about five months, one architecture decision
was made and reversed — and a wave cannot dig it: a wave's unit is one
statement in one spec whose check is already red at the base, and that fork
spanned dozens of specs with no base-commit check that discriminates its
branches. **Zero specs in that corpus declare a fork and no wave map exists in
any of the three corpora**, and this is why: not that nobody writes them down,
but that the decisions this mechanism is good at arrive about once, and get
recorded as a decision record instead.

That does not close this weak spot — the metric is still unvalidated. It
changes what would validate it, from "spend the money" to "find one
statement-level fork worth digging", and nothing measured so far says the
second is easier than the first. What changed is that
the pre-registration is checked rather than asserted, and the four numbers a
wave reports now come with it.

**A second back-test the same day asked the question the first one was not
asking** — whether a pass at ticket-open could GROOM a ticket rather than
decide between two implementations of an agreed statement. That is
[W14](#w14--the-gate-that-does-the-grooming-had-five-ways-through-it) and
[grooming.md](grooming.md), and its finding points back here: 60% of its
refutations say the question was *already raised* at ticket-open, which is the
existing phase doing the work a generator was supposed to do.

**"Nothing else is in the way" was too confident, and 2026-12-03 measured
where.** The reflex is that the pipeline has run on itself since 2026-11-29, so
the wave should run on itself too, and the harness refuses that by name: a
diagnostic map for SG-1 was written and `wave checks` refused it six ways
(the private measurements).
Three of the six are structural here:

| | what it refuses | why this repository cannot move it |
|---|---|---|
| `WV04` | a sugar's public check that is not a test file by this repository's own classifier | there are none — the tests here are probe modules, which is **Q1** of [specs/SG-1.md](specs/SG-1.md) and the same hole that makes `red-check` CANNOT RUN |
| `WV08` | a spec with an unanswered open question | SG-1 has exactly one and it is Q1, so the only open fork here is one the harness declines to dig: a wave's fork is a disagreement about how to implement an AGREED statement |
| `WV07` | a map with fewer than two forks | one recorded open decision is not two; SG-A1's three and SG-A2's grammar question were all answered in November |

The other three (`WV11` no `wave.hard` declared, `WV05` no sensor store,
`WV10` a sheet with no counting rules) are setup any host does anyway. So the
host for this measurement needs all of: real test files and a runner that can
isolate one, a spec with no open questions, and at least two statements whose
implementation is genuinely disputed. **This repository has none of the three**,
and the money is therefore not the binding constraint — the host is.

**The host that does qualify, checked the same day**
(the private measurements):
the repository the rehearsal already ran on. Its runner isolates a file and the
shipped `vitest` adapter carries the commands (`checks` 7.0 s and `controls`
3 of 3 there on 2026-11-30); its corpus passes its own dialect at 15 specs and
153 statements; and the rehearsal's two sugars turn out to be a real fork rather
than one written for the occasion — `Money.plus` and `Money.split` are **absent**
from a 66-line domain class that already holds both integer minor units and
decimal strings, and no test mentions either. Its own `arch-check` is green, so
`blocked` is reachable.

**And the caveat is the one that keeps this weak spot honest.** Nobody has asked
for those two methods: that board is 0 backlog · 0 in-spec · 0 in-tests ·
0 in-progress · 1 in-review · 16 done. A wave there would be a real
disagreement about real code — which is what the paragraph above asks for — but
not a decision anybody was waiting on, which is what this weak spot's own TITLE
asks for. The run would validate the metric; it would settle nothing. Choosing a
different fork there does not fix that, because there is no wanted-but-undecided
work on that board either.

## W11 — The green bar underneath all of this is flaky

**Not a blind spot: this one is about whether the instrument can be believed,
so it conditions every other entry here** — see the note at the top of the
page. A gate that answers correctly on a suite that answers differently each
run has not answered.

Nine distinct causes of flaky runs are recorded in the largest repository, from
a shared test database to a build cache deleting `dist` under running suites to
the host sleeping mid-run. Red-check and the green bar both inherit every one of
them: a gate whose answer depends on which suite ran first is not a gate.

**Fix.** Not this framework's job to fix the suites, but it is its job to
**detect** it: a per-run fingerprint (wall clock vs the sum of targets, database
name and port, cache hits) attached to every gate verdict, so a verdict can be
disqualified instead of believed. 2–3 days. Backlog SG-D7.

**The fingerprint landed on 2026-11-29** (SG-D7): every
`ready` verdict now records what the machine was doing while it was formed —
wall clock against the work the lanes report, load average per CPU, free memory,
Node version and platform — and a reason that **disqualifies** turns READY into
**CANNOT VERIFY**, the third exit code, because a run nobody should read is not
a failing run. It is in the ledger, and `specgate ready-history` reads it back
with the fields that differ between runs.

Three shapes, and which ones disqualify is itself a decision:

| shape | what it catches | effect |
|---|---|---|
| `unaccounted-time` | wall clock against what the lanes reported doing — the recorded 8h10m against 4h20m. Only a lane that reports its OWN total of work can be compared against, which is `gate-probes` and nothing else, so for a repository whose lanes are commands this shape is structurally silent — the paragraph below the table is where that was found and it belongs in the row | **disqualifies**: every duration in the run is then meaningless |
| `lane-outlier` | a lane at ten times its own median over at least five recorded runs | **disqualifies**: it was waiting on something |
| `loaded-machine` | load average per CPU | **explains**. A CI runner is often loaded and a run that PASSED at load 3 is a fine run; disqualifying those gets the check turned off, which is worse than not having it |

Two things it deliberately does not claim. **Cache hits are absent**, because a
cache belongs to the repository's own build tool and a number invented for the
field would be worse than no field. And building it turned up a defect in the
first version worth keeping: `wall − Σ steps` is **structurally zero** when the
caller times its own children, which `ready` does — so shape 1 was measuring
nothing until a child was asked to report its own total of work. `gate-probes`
does now, and that lane is where the gap appears. Lived the same day: a lane
whose probes reported 150 s took **2h33m** of wall clock on a loaded laptop.

**Two of the nine are refused outright since 2026-11-25**
(SG-B4): a run whose database is not provably a test
database — host, port **and** name — and a run during which HEAD moved. Both
are `cannot run`, so the verdict is withheld rather than disqualified
afterwards. One of them is named in `db-guard.mjs` as something this guard
structurally cannot see: a database at the right address that is migrated
**past the merge base**, which makes every schema-level test green at the
"base" for reasons unrelated to it.

**What is left is not more fingerprint, and that is the finding.** Of the nine
causes: the host sleeping is `unaccounted-time` and disqualifies; CPU
starvation is `loaded-machine` and only explains, deliberately; two are refused
before the run. The rest are properties of the SUITE — a build cache deleting
`dist` under a running suite, a migration hole below the watermark, failures
that accumulate only inside a long run — and a field about the machine cannot
see any of them, because the machine was fine. So the routing that was missing
was never a new reason in the fingerprint:

> **a lane that fails on a healthy machine exits 1**, and the three-valued
> vocabulary invented for "I cannot tell" is not reached, because nothing asks
> whether the failure reproduces.

Measured on the largest repository, the only thing that separated a flaky
failure from a real one was **running the one failing file alone**: five
pairwise-disjoint failure sets across one long run, every failure transport-level
(`socket hang up`, `ECONNRESET`, 426, 401, 404), the suspected mechanisms
(worker cross-talk, connection exhaustion) both false, and the file green 2 of 2
in isolation. Serialising the run did not fix it; isolating the file identified
it.

**That question landed on 2026-12-03** (SG-E9, `RD03`): a
lane may declare how one of its failing units runs alone — `rerun: true` for
`gate-probes`, whose units are its own probe ids, or `rerun: { units, run }` for
a command lane — and a failed lane is then asked. A unit that fails alone is a
defect. A unit that passes alone failed **in company**, which is not a pass and
not a defect; when EVERY failing unit was asked and every one passed by itself,
nothing survived isolation and `ready` withholds the verdict: `CANNOT VERIFY`,
exit 2, naming the units that disagreed with themselves.

The asymmetry is the whole design and it is fail-closed. One unit that fails
alone keeps the refusal, because a defect under some noise is still a defect.
A unit never asked keeps it too — the budget (`ready.rerun.maxUnits`, `maxMs`,
shared across lanes) stops the asking, and a partial answer dismisses nothing.
A lane that declared no way to isolate a unit keeps it and says it was never
asked. Only the one outcome withholds, and that is what the probes are mostly
for: the mutation that matters is not a deleted line but a weakened asymmetry,
since a re-run that turned every red into CANNOT VERIFY would hand every branch
a way to stop being refused.

Three things it does not claim, each of them deliberate. It does not say the
**suite** is at fault — a unit that only fails under concurrency may be a real
defect, which is exactly why this is `cannot run` and not `pass`. It does not
check that the isolated failure is the **same** failure: an isolated run has an
exit status, so a unit that fails alone for an unrelated reason keeps the
refusal, the same limitation W4 names for crash-red. And it reaches only what a
lane can name: `gate-probes` has units, the gates that read the tree do not, and
a repository's own suite has them only if it prints them.

One run of it against a real lane rather than a fixture:
the private measurements
of this repository's own pack, read out of the lane's `--json` by id, re-run
alone, failing again, and the refusal standing — **183 ms to ask, against a
21.7 s lane**. The card had priced the asking as a second run of the whole
lane; with a unit the lane can name it is a thousandth of that. The WITHHELD
path has only ever run against a fixture, because demonstrating it on a real
lane would mean manufacturing a flaky probe, which is evidence about nothing.

It arrives as a **note** until 0.5.0 for everybody but this repository, and the
reason is worth recording: `RL10` — the rule that a check added to a gate people
already run ships as a note first — refused it at 0.4.0, and the refusal was
obeyed rather than patched. The case for hardening it today was real (the rule
is unreachable without a config key that did not exist, and it can only turn
exit 1 into exit 2, never a green run red), and weakening a release-policy gate
so that the author's own new rule may bite is the wrong trade. This repository
takes the strict behaviour through the hatch every adopter is pointed at:
`rules: { harden: ['RD03'] }`.

## W12 — Nobody has priced a gate run

One repository's browser suite was **84% of its CI minutes**, running 13 shards
on every push, with a claim of roughly €1 000 a month attached. The fix was to
run the smoke set plus the changed specs on a PR and the full set once at the
merge point.

A framework that spreads gates to more repositories spreads that bill. The gate
set must carry its own cost model: minutes per gate per PR, and a documented
"what runs on a PR vs at the merge point" split. 2 days, and it is the first
question management will ask. Backlog SG-E5.

**Partly answered 2026-11-25 (SG-B5).** Every gate here is timed, and the split
is written down in [ci.md](ci.md). The surprise is where the cost sits: all four
gates together are under two seconds on the largest corpus available, and the
**probe set is 18 seconds** — ten times the thing it checks, because each probe
spawns a process. So the number to watch as the remaining gates are ported is
the probes', not the gates'. What is still missing for W12 is a price per
runner-minute and a per-PR total, which needs a repository with CI actually
running: SG-E5 keeps it.

**Answered 2026-12-01 (SG-E5), and the premise was wrong.** Three repositories
measured through the GitHub Actions API, per job
(the private measurements, reproducible with
`specgate cost --repo owner/name`):

- a real pull request in the largest source repository costs **82.8
  runner-minutes** over 22 jobs, and **the gates are 8.3 of them — 10%**. The
  bill is the browser suites (51%) and the build (36%). The 84%-in-one-suite
  claim this weak spot was written around is reproduced **at the merge point**,
  where the shards are 86.3% of 161 minutes — and that suite was never a gate.
- **what a framework spreads is PROBE minutes.** In the smallest repository,
  the one that adopted the probe discipline, `gate-probes` is **73% of a pull
  request's CI**. That is SG-B5's local finding with a price on it.
- **a zero is not free, and there are two kinds.** The expensive repository's
  runners are self-hosted, so GitHub bills `"billable": {}`; the cheap one is
  public, so GitHub bills 0. `specgate cost` prints which, and prints money
  only when given a rate — a minute of a hosted runner has a published price
  and a minute of somebody's own cluster does not.
- the default split is written down and declared: `ready.steps[].when` with
  `push`, `merge` and `demand`, totalled by `cost` and held to this
  repository's workflows by a probe. Writing it down found **three declared
  lanes that no workflow ran at all**.

**What is still an estimate**, and will be until this repository has a remote
(SG-E6): its own per-PR number. 16.92 runner-minutes across 28 jobs, built from
69 recorded local runs plus a per-job overhead taken from the two measured
repositories' cheapest jobs — 14.85 across 26, then 15.14 across 27 when SG-E3
added a pack on 2026-12-01, then this on 2026-12-03, when SG-D10 added another
and the set went from 715 probes and 366 s of probe time to 741 and 452 s. Most
of that rise is the probe time rather than the extra job, and each figure is this
paragraph being re-measured rather than re-read. The lane behind it is also the least stable number
here — 77.67 to 401.92 s across its own 34 recorded runs — which is why `cost`
reports a lane's last run and its spread and never their mean.

**Re-measured on 2026-12-03**, after the two probes this paragraph's own drift
produced: **16.66 across the same 28 jobs**, from 72 runs and 742 probes. Lower
than the figure above it, and the reason is the sentence above: the probe lane's
last run was 429.01 s against the 452 s the 16.92 was built on. A series that
moves in both directions is the argument for pinning the pages that quote it
rather than the number itself — the README sat at the FIRST entry, 14.85 across
26, through both later steps, because nothing compared the two pages.

**Measured on 2026-12-09**, once the repository had a remote: five runs, 30
jobs each, 6.68 to 7.97 runner-minutes through the Actions API. The estimate
this paragraph tracks was 2.1 to 2.5 times that, and 9.33 of its 16.66 minutes
was the 20 s per-job overhead nobody in the series questioned. Every probe
above pins one page to another; none of them could have caught this, and the
repair is not a further probe — it is that a figure nobody has measured says so
in the sentence that carries it.

---

## W13 — The review gate proves presence, not understanding

`review-present` asks whether a non-author produced an artifact covering the
files the branch changed, and the gate's own documentation is explicit that
**findings are advisory; the artifact's presence is not.** That is a gate of
ownership. Responsibility without understanding is empty, and three levels are
distinguishable here:

| level | checked by |
|---|---|
| it runs, and it was red before the code | red-check, the repository's own lanes |
| somebody is responsible for these files | review-present, audit-present |
| somebody can predict the behaviour on an input nobody tried | **`predictions`**, since 2026-12-02 — and only on the paths a repository names |

The third level is the one that would catch a reviewer who signed an artifact
over code they skimmed, and no count of findings reaches it: a review with
twelve nits and no model of the mechanism passed every gate in this set until
`predictions` — and still does on every path nobody has named in
`predictions.paths`, which is empty by default.

**The third level has a gate since 2026-12-02** (SG-D10):
`predictions`. A prediction is an input and the observable expected from it,
recorded in the review artifact and run **by a script** — pre-registration
([physarum.md](physarum.md) §4.3) applied to reading, and structurally the
wave's **hidden twin** moved out of a rare wave into every pull request on the
paths where being wrong is expensive.

The constraint that decides whether it works is the one the card was written
around, and it is checked rather than asked for: the case must **not already
pass at the merge base**. Otherwise the mechanism degenerates into "the
reviewer writes another test", which is a chore that gets delegated back to the
author. `pass` at the head and `absent`/`fail` at the base is the whole shape,
and it is red-check's rule pointed at the reviewer.

And a prediction that does not hold is **not a failure**. An **undisposed** one
is: either the reviewer's model was wrong and they say so, or the behaviour is
wrong and that is the finding the mechanism exists to produce. That is
`audit-present`'s arithmetic, which refuses a finding nobody decided.

**What is still open here, and it is the half that matters most.** A reviewer
who read the implementation first can derive a correct prediction from the
code — then it proves reading rather than understanding of the intent, and no
gate can see where anybody looked. What is held is the ORDER (a digest in the
artifact's marker, so a body edited to match a run no longer matches its own
marker) and the NOVELTY (by the base).

**And this entry still carries an argument rather than a number**, which is
unusual for this file: whether a reviewer understood has no observable in any
of the four corpora, so the gate is proven on fixtures and the human half is
unmeasured. The first real measurement is one branch, one prediction, and
whether it found anything the review's own findings did not — which needs a
forge, a runner and a reviewer who is not me.

## W14 — The gate that does the grooming had five ways through it

The measurement in [grooming.md](grooming.md) found that the pipeline's
planning value is concentrated in one refusal: **a question with no answer and
no criterion declaring what it blocks**. Of the 63 refuted claims in that
back-test, 38 — 60% — were refuted on the ground that the pass had *already
raised* the thing at ticket-open. That refusal is the mechanism doing it.

It had five ways through, and they were **reproduced by running 0.4.0** rather
than read out of it:

| what passed | cost to the author | 0.4.0 | now |
|---|---|---|---|
| a question "answered" with a bare `→` and nothing after it | **one character** | exit 0, with a tick | `SG21` |
| *control:* the same question with no arrow | | exit 1, the refusal fires | unchanged |
| a question open at the merge base, **deleted** at the head | one deletion | exit 0 — the refusal's subject is gone, and this gate never read the base | `SG24` |
| …or the whole spec file deleted | one deletion | exit 0, *and* `✓ no spec touched on this branch` | `SG24` |
| `blocked: Q9` where the spec defines no `Q9` | one token | exit 0 — it parses as a block, so a criterion is parked behind a question nobody can ever answer | `SG22` |
| `blocked: Q1` where `Q1` is already answered | nothing | exit 0 — a criterion parked behind a settled decision | `SG23` |
| an arrow inside the **question's own text**: `- **Q1 — does A → B hold?**` | **zero characters** | exit 0, with a tick — the pattern reads the whole line, not what follows the question | `SG25` |

The arrow form itself is right and was measured: **291 questions** in the
largest corpus read as unanswered without it, and every one of them had its
answer on the same line. The arrow may also end the line with the answer
written below it — [spec-format](../spec/spec-format.md) provides for that, and
one corpus writes it that way. What was wrong is the branch of the pattern that
accepted an arrow followed by nothing **and nothing under it**.

### The second version of each check is the one that shipped

The release policy's own rule is that *the first release of a check is a
measurement, not a verdict* ([releasing.md](releasing.md)). Both halves of that
were earned here. The instrument: the real gate, run per commit on the specs
that commit touched, over every commit of two corpora that touches a spec.

| round | what it reported | what was actually wrong |
|---|---|---|
| 1 | `SG21` × **10** over the largest corpus's history | every hit was `- **Decision:**` with the decision in a nested list under it. The check read the marker's line alone |
| 1 | `SG22` × **1** | a criterion `blocked: Q1` where the ticket *does* ask Q1 — in a bullet the parser cannot read, which `SG14` already refuses. True of the parse, false of the document; that corpus writes 349 of its question bullets that way |
| 2 | **0 and 0** | nothing. 158 commits and 685 spec blobs of corpus A, 20 commits of corpus B, each under its own config |

Round 2 added the indentation look-ahead (`contentFollows`) and made `SG22`
defer to `SG14`. Both are probed, and both probes die when the mechanism is
deleted — fourteen such mutations were run, one per mechanism, and each killed
its probe.

**`SG24`'s zero is weaker than the other four**, and the difference is the
instrument: each snapshot is a `git archive` of one commit, so it has no history
and the base pass cannot run inside it. Its number comes from a simulation of
the rule — the ticket's open questions at the first parent against its question
ids at the commit, over the same 162 commits — not from the gate. Zero there,
too, and the gate's own behaviour is held by the fixtures instead.

**The instrument was proven rather than trusted.** Zero findings is also what a
broken harness reports: planting a bare-arrow question into a real spec of
corpus A prints `! SG21` on its own line and counts it in the summary. The first
attempt at that plant produced nothing, because it had replaced only the first
line of a wrapped bullet and left the arrow in the middle of it — a bad plant,
not a dead check.

### What the measurement cannot tell you

**The subject is nearly absent from these corpora.** In corpus A's committed
history, `## Open questions` — the only section its config treats as questions —
carries **4 questions across 685 spec blobs** — every commit's touched specs,
read against its first parent, which is the denominator every corpus number in
this section shares. The other **2 183** live in
`## Answered questions`, which the config deliberately does not read (reading it
reported 57 unanswered questions in one corpus, not one of them open). With both
sections in scope there are 174 questions open at some commit, and the four
checks still report nothing.

So these five are measured for **false positives** and not for **yield**: they
are guards against a fake, not finders of existing mess. And the sharper version
of the same fact belongs to the claim in [grooming.md](grooming.md): on corpus A,
`SG13` — the refusal that back-test credits — has no subject in the committed
history either. This measurement cannot see it refusing anything. It also cannot
rule out that the refusal is *why* the section is empty: a question answered
before the commit lands is exactly what a gate wired to that section would
produce. Both readings fit, and the flattering one does not get the benefit of
the doubt.

### The fifth way, and the zero that means most

A question whose **own text** contains an arrow read as answered with no answer
at all: `- **Q1 — does A → B hold?**` exited 0, because the pattern looked at
the whole line rather than at what follows the question. It costs **zero
characters** — cheaper than the one-character fake above. It is `SG25`, on the
same schedule as `SG21`.

Its zero is the one that means most here, because the **shape is there**. Over
the same 685 blobs, **16 of 2 027** inline-arrow answers carry an arrow inside
the question, in two documents and two forms:

```markdown
- **Q60 — The Favourites → Authors tab?** Out of scope (→ Non-goals).
- **Q1: A→B and B→A, or one direction?** → **buyer → seller only** (…)
```

All sixteen are questions that have an answer, so the check asks for one thing:
that **nothing follow the question**. An arrow and a decision, prose, a bullet
beneath it, an `Answer:` further down — each of those is an answer, and the
first line above is why. Reporting it would be false, even though the parser,
lacking an arrow after the question, would not have called that tail an answer
either.

**One dialect is left open on purpose.** `- **Q1** does A → B hold?` carries the
same hole and nothing marks where the question ends, so the parser cannot tell
an arrow inside the question from the arrow introducing an answer. **468 of the
2 715** questions measured are written that way. The heuristic that suggests
itself — the text after the last arrow still ends in a question mark — matches
nothing in either corpus, and it is the kind of guess that produced both false
positives above; the gap is recorded here rather than closed with it. A probe
holds the abstention, so closing it later means deleting a probe on purpose.

What the fix does **not** do is narrow `answered`. That would route these
questions into `SG13`, a failure since 0.3.0, and redden a green build on the
upgrade — the one thing `RL10` forbids. `SG25` stands beside `SG13` instead, and
says the more precise thing.

### What is fixed, and how it arrives

`SG21`, `SG22`, `SG24` and `SG25` are **notes at 0.4.0 and refusals at
0.5.0**; `SG23`
is an advisory with no schedule, because "not in this ticket" is a legitimate
answer that leaves a criterion correctly blocked and no gate can read which kind
of answer it was. `rules: { harden: ['SG21'] }` refuses any of them today.
`RL10` is what forced the schedule, as it did for `MU05` and `RD03`: a check
added to a gate that has shipped since 0.3.0 may change what the output says,
not what somebody's build does.

`SG24` runs only where the caller asked about a branch — `--touched`, or
`--base <ref>`. That is a decision and not an oversight: `spec-gate` is the one
gate in this set that needs nothing but markdown and the first one a repository
adopts, and making every run of it require git would trade that for a check only
a branch can fail. Where a base was asked for and cannot be read, it is a note
now and **cannot-run** from 0.5.0 — never a pass.
