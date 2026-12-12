# The gate set

Seventeen questions, each answered by a script. Fifteen check the work, one
checks the branch that is editing the other sixteen, and the last one checks
them all.

Four commands in this framework are **not** gates and are not in the table:
`audit` (it calls a model and never exits 1), `review-post` (it writes the
artifact another gate reads), `wave` (the harness — one of its phases spends
money, in a loop, unattended; the others run test runners) and `cost` (there is
no cost that is a failure, and a threshold would be somebody else's budget —
see [ci.md](ci.md)). `specgate gates` lists the gates, and
[docs/physarum.md](physarum.md) is the wave.

| gate | the question it answers | it fails when | needs from your repo | here |
|---|---|---|---|---|
| spec-gate | Is there a spec, with no open question? | a question is unanswered and unclaimed; an id repeats; a criterion maps to nothing | section titles, ticket prefix | **ported** |
| red-check | Do the new tests test anything? | a new test file passes at the merge base, or cannot be run | one command that runs one test file | **ported** |
| test-guard | Was a test bent, removed or switched off? | an undeclared edit, delete or rename; a committed `.only`/`.skip` | nothing, for the default tier | **ported** |
| arch-check | Does the code still match its model? | an undeclared cross-module import; a stale passport; a cycle; a layer that knows a module | a module model — a map, passports, or both | **ported** |
| mutants | Does the test that cites a statement NOTICE the defect? | nothing yet — it REPORTS, until `failOnSurvivor` | a command that runs one test, and specs with statements | **ported** — six kinds since 2026-12-02 |
| citations | Is every statement tested, does every citation resolve, is any citation orphaned? | a citation names a statement its ticket does not define; a statement its spec withdrew still has a live test; (reported) a statement no test cites | specs with statements, and tests whose titles name them | **ported** |
| merge-check | Does the MERGE RESULT hold? | two sides allocate one number; a count in prose disagrees with the records it counts; a reference by line number | nothing — a base branch to merge into | **ported** |
| lint | Did a layer boundary get crossed? | a domain file importing the framework or the ORM | the repo's own linter | adapter |
| board | Is the board honest? | front-matter and folder disagree; two cards in progress | a board directory | **ported** |
| docs-links | Do the cross-references resolve? | a relative link points at a file that does not exist | nothing | **ported** |
| review-present | Did a non-author review the code on this branch? | no artifact, a self-review, or files the review never covered | a forge and a token | **ported** |
| audit-present | Was the branch's PROSE audit answered? | a finding carries no decision; prose the branch changed was never audited; a forged coverage list; fewer runs than required | a forge and a token, and an agent for the audit itself | **ported** |
| gate-change | Is this branch editing the gates that judge it? | a gate file changes with no label and no trailer; a declaration with nothing behind it | a list of globs naming your gates | **ported** |
| release-check | Is the version number a promise anybody can read back? | the changelog and the manifest disagree; a dated entry with no tag; a code with no row in the rule ledger; a rule hardening less than one minor after it arrived | nothing for the ledger half; a changelog for the other | **ported** |
| predictions | Did the REVIEWER predict the behaviour, and does the prediction hold? | a prediction that does not hold and nobody has disposed of; a case that already passed at the base; a required path with no prediction; a body edited after its own run | a command that runs one case, and a review artifact | **ported** |
| gate-probes | Do the gates work at all? | a planted violation does not turn its gate red | nothing | **ported** |
| ready | Is this commit ready? | any declared lane fails, cannot run, or has no probes behind it | a list of the lanes you require | **ported** |
| lights | Which lanes does this repository require? | — it runs nothing | the same list | **ported** |
| doctor | Can each gate run here at all? | — it reports; only a missing or invalid config stops it | nothing | **ported** |

`doctor` carries a row for the wave harness as well, although it is not a gate:
it has more prerequisites than anything else here — a digger, a hard check, a
per-month ceiling, a command that runs one test file, and two directories
outside the repository (both mode 700) — and the alternative to saying so in one
place is an operator meeting them one refusal at a time with a map already
written. **In this repository a wave CANNOT RUN**, for the same reason red-check
cannot: its tests are probe modules run as one group, so no command runs one
test file. What a wave costs, where its key lives and who can read the bill are
[docs/credentials.md](credentials.md).

One command runs all of them, and since SG-A7 it is the same command here as in
the two source repositories that built one: **`specgate ready`**, which this
repository's `npm run verify` now calls. It runs the lanes this repository
declares — the whole probe set, **four** tree gates against this repository itself
(spec-gate, docs-links, board, and since SG-A9 arch-check over its own three
packages) and the three branch gates — and prints one block with each lane's
verdict, the commit it ran on, and the duration.

Its verdict comes from each lane's **exit status and that lane's own `--json`**,
never from its text. One source repository counted red markers with a regexp
over the child's prose, so re-wording a line in a gate made the block read "0
red" under a READY header while the child was refusing.

`npm run quick` is the inner loop: the tree gates, **without** the probe set
(216 s of a 217 s `--quick`, measured), and the block says in those words that
nothing in it checked that the gates still work.

`specgate lights` prints the lane table and runs nothing. `specgate doctor`
answers the other question an adopter has — **can each gate run here at all,
and if not, which key is missing** — also without running one. The three are
deliberately separate: doctor is about the config, lights about what you
require, `ready` about this commit.

`specgate schema` writes [spec/pipeline.schema.json](../spec/pipeline.schema.json)
from the defaults, and `--check` refuses a committed copy that is not what they
produce. A schema written by hand beside a validator is two answers to "what may
this key be", and the one people edit against is the one that is wrong.

One pack at a time: `specgate gate-probes --gate test-guard`. CI runs one job
per pack, so a red check names the gate that stopped doing what its row claims
rather than saying the set is red. A pack name nothing matches is exit 2, never
zero probes and a zero.

`gate-change`, `test-guard` and `red-check` judge the branch's commits, so an
uncommitted edit cannot satisfy them and they are **not** in `npm run quick` —
the inner loop would otherwise be red for as long as you were working. They are
in `npm run verify` (the full umbrella) and on the pull request. Which gate runs
where, and what each costs, is [docs/ci.md](ci.md).

## Exit codes are a vocabulary, not a convention

`0` pass · `1` fail · `2` could not run. Two is never folded into one. A gate
that could not run must not read like a gate that passed — that is how three
gates in one repository stayed dead for several weeks.

Every gate's verdict line ends with ` · specgate <version>`, read from the
package manifest — once one gate set judges several repositories, *which version
said that* is the first question on any disagreement, and the answer has to be
in the line somebody pastes into a pull request. `unknown` means the gates were
vendored without the manifest, which is the honest answer rather than `0.0.0`.

A finding marked **`!` is a note**: printed, counted, and not a failure. Some
are advisory for ever; others are a check that **becomes a failure in a named
version**, which is the deprecation rule — *a check that becomes a failure
ships as a note for one minor version first*. Which rule is which is data in
[`packages/core/rules.json`](../packages/core/rules.json), the level is computed
from it rather than stored, and `specgate doctor` lists every pending note with
the version it bites in. [releasing.md](releasing.md) is the policy, the ledger
and the upgrade path.

## What `predictions` enforces here

A prediction is a row in the review: a **statement**, a **case** the branch
adds, and what the reviewer **expects**. The gate runs that case twice.

| code | refuses |
|---|---|
| PD01 | a branch that touches a `predictions.paths` path and carries no prediction |
| PD02 | a statement nothing defines, a bare id, or one its own spec struck out |
| PD03 | a case no test at the head is called |
| PD04 | a prediction that does not hold and **nobody has said which** of the two that is — the model, or the behaviour |
| PD05 | a case that already passed at the merge base: a restatement, not a prediction |
| PD06 | a body whose rows do not hash to the `predicts=` digest in its own marker |
| PD07 | a row with no statement, no case, or nothing it expects |
| PD08 | a case that could not be run at either end — unmeasured, never a pass |
| PD00 | *cannot run* — no artifact, no `runCase`, no base |

**`pass` at the head and NOT `pass` at the base.** The second half is what
makes it a prediction rather than another test: a case that already passed
before the branch existed describes behaviour somebody else had built. It is
red-check's rule, pointed at the reviewer instead of the author.

**What no gate can do**, and the card says it first: a reviewer who read the
implementation can derive a correct prediction from the code, and then it
proves reading rather than understanding. What is held is the ORDER (the rows
are fixed by a digest in the marker) and the NOVELTY (by the base).

## What `release-check` enforces here

| code | refuses |
|---|---|
| RL01 | the manifest and the newest changelog entry disagree, or that entry says nothing |
| RL02 | an entry heading nothing can read — reported, never skipped |
| RL03 | entries out of order, by version or by date |
| RL04 | a dated entry with no tag; a tag no entry names; a `never released` entry that has one |
| RL05 | two versions in flight at once, or one in flight below a released entry |
| RL06 | a code a gate can print with no row in the ledger — or a row no gate can print; a code two gates print; a code from a core reduction whose prefix no gate claims |
| RL07 | a `since` naming a version nobody could install |
| RL08 | a rule hardening in its own minor series, on a patch, or before it existed |
| RL09 | a rule that starts failing in this version and is not named in its changelog entry |
| RL10 | a check added to a gate that had already shipped, going straight to a failure |
| RL00 | *cannot run* — no config, a configured changelog that is missing, or a manifest that is not JSON |

## What `ready` adds on top of its lanes

| code | refuses |
|---|---|
| RD01 | a run the fingerprint disqualifies — a verdict formed on a machine nobody should trust |
| RD03 | a lane whose failure did not survive isolation: every failing unit was re-run ALONE and every one passed, so the lane's verdict cannot be read (W11). Opt-in per lane with `rerun`, and a **note** until 0.5.0; `rules: { harden: ['RD03'] }` withholds the verdict today |
| RD02 | a run with no `gate-probes` lane: the gates answered and nothing checked that they work. A **note** until 0.5.0, because a declaration without that lane passes today; `rules: { harden: ['RD02'] }` makes it disqualify every gate lane now |
| RD00 | *cannot run* — no config, an unknown flag, or `ready.steps` empty |

`RD03` is the other half of the fingerprint's question, and the halves divide
cleanly: the fingerprint reads the MACHINE (time nothing accounts for, load per
CPU), and this reads the FAILURE. A lane declares how one of its failing units
runs alone — `rerun: true` for `gate-probes`, whose units are its own probe
ids, or `rerun: { units: <regexp over the lane's output>, run: <command with
{unit}> }` for a command lane — and a shared budget (`ready.rerun.maxUnits`,
`maxMs`) caps what the asking may cost, because it lands on the run where
something is already failing. Three of the four outcomes KEEP the refusal:
a unit that fails alone too, a unit never asked, a lane that declared nothing.
Only "every failing unit was asked and every one passed alone" withholds.

A probe COUNT and a probe RUN are different facts, and `ready` prints both: the
count beside each lane comes from importing the probe modules in this checkout,
and `RD02` is whether any of them was asked on this commit.

The ledger half runs with no configuration at all, because its subject is the
copy of the gates you are running. The changelog half needs
`releases.changelog` and knows nothing about specgate: entries, order and tags
are the same questions in any repository.

## What `spec-gate` enforces here

Codes are stable; probes assert on them. `SG00` is cannot-run.

| code | refuses |
|---|---|
| SG01 | front matter that opens and never closes |
| SG02 | no front matter, where the config requires some |
| SG03 | a required front-matter key missing |
| SG04 | the file name carries no spec id, or the id in the heading disagrees with it |
| SG05 | an id that is not `PREFIX-123`, or a prefix the config does not allow |
| SG06 | a required section missing (any-of titles supported) |
| SG07 | fewer statements than `minStatements` |
| SG08 | a statement defined outside the statements section *(note)* |
| SG09 | a bullet that opens with an S-id and parses as neither dialect |
| SG10 | a duplicate statement id, inside the statements section |
| SG11 | a hole in the numbering |
| SG12 | an open question that declares what it blocks *(note)* |
| SG13 | an open question with no answer and nothing declaring what it blocks |
| SG14 | a bullet that opens with a Q-id and does not parse |
| SG15 | an acceptance section that maps nothing |
| SG16 | a criterion that is not homed: no statement, no declaration, nothing in its home column |
| SG17 | a criterion citing a statement its `citationScope` does not define |
| SG18 | the same id in two specs, under `idScope: 'global-unique'` |
| SG19 | a statement or question still carrying `TODO` / `TBD` / `FIXME` / `XXX` |
| SG20 | a dotted id (`S42.1`): a part of a statement, which nothing can cite |
| SG21 | a question "answered" by a marker with nothing after it and nothing under it *(note until 0.5.0)* |
| SG22 | a criterion `blocked:` by a question the ticket does not ask *(note until 0.5.0)* |
| SG23 | a criterion still `blocked:` by a question that is answered *(note, no schedule)* |
| SG24 | a question open at the base and gone at the head — needs `--touched` or `--base` *(note until 0.5.0; cannot-run from 0.5.0 where no base is readable)* |
| SG25 | an arrow inside the question's own text, read as an answer to it *(note until 0.5.0)* |

Notes (`SG08`, `SG12`, `SG23`) are printed and counted and do **not** fail the
gate. `SG21`, `SG22`, `SG24` and `SG25` are notes at 0.4.0 under the release
policy — a
tightening of a gate that has shipped since 0.3.0 cannot redden a build on the
upgrade (`RL10`) — and `rules: { harden: ['SG21'] }` refuses any of them today.
The five were [measured before they shipped](weak-spots.md): zero findings
across 158 commits of the largest corpus and 20 of the next, after two rounds
of false positives. `SG25`'s zero is the strongest of them: the shape it looks
for occurs sixteen times in that history, and every one of the sixteen is a
question that has an answer.

## What `docs-links` and `board` enforce here

| code | refuses |
|---|---|
| DL01 | a relative link that resolves to nothing |
| DL02 | a link that resolves outside the repository — it works on one machine |
| BD01 | a card with no front matter |
| BD02 | a card with no id |
| BD03 | two cards with the same id |
| BD04 | a file name that does not start with its card's id |
| BD05 | the folder and the front matter disagree about the column |
| BD06 | a column that is not one of `board.columns` |
| BD07 | a dependency on something that is not a card |
| BD08 | work past the backlog depending on something still in it |
| BD09 | more cards in the WIP column than `board.wipLimit` |
| BD10 | a card past `specFromColumn` with neither a spec nor a waiver with a reason |
| BD11 | a `Ticket:` trailer on this branch naming a card that does not exist |
| GC01 | a branch changing a file that IS a gate, with no label and no trailer |
| GC02 | a declaration with no gate change behind it — a stray exemption |
| GC03 | a `Gate-change:` trailer whose reason is not a reason |
| TG01 | a test that existed at the base and was modified here |
| TG02 | a test this branch added and then bent in an implementation commit |
| TG03 | a test that was **deleted** — the suite goes green because of it |
| TG04 | a test **renamed and edited** in one commit |
| TG05 | a committed `.only`, which disables every sibling. No declaration exists |
| TG06 | a committed `.skip` or `.todo`: green while asserting nothing |
| TG07 | one declaration naming two changed files, so it waives neither |
| TG08 | a declaration whose reason is not a reason |
| TG09 | *cannot run* — a path inside a lane that no form places |
| MU10 | a mutant of the statement's own defect class that the citing test did not notice |
| MU01 | *cannot run* — no command runs a test, so a mutant can be planted and nothing asked |
| MU02 | *cannot run* — no spec, or no statement by that name |
| MU03 | *cannot run* — no test files, so nothing cites anything |
| MU04 | *cannot run* — the throwaway worktree could not be made or prepared |
| MC01 | a number **both sides of the merge** allocate — each side clean on its own |
| MC02 | a number claimed by two files, one of them added here |
| MC03 | a declared id claimed in two places, one of them written here |
| MC04 | a count in prose that disagrees with its own list |
| MC05 | an id listed under a status its own record does not carry |
| MC06 | a counted list that leaves records out — the one measured in this repository |
| MC07 | an id listed in an index that is no record at all |
| MC08 | a `file:line` citation whose file is not in the merge result |
| MC09 | a `file:line` citation past the end of the file it names |
| MC10 | a `file:line` citation this branch ADDS — the one reference nothing can check |
| MC11 | *cannot run* — merging conflicts, so the merge result does not exist yet |
| RC01 | an added test file that **passes** at the merge base: it does not need the branch |
| RC02 | a **crash-red** file with no declaration — per file, never excused by an assertion-red sibling |
| RC03 | *cannot run* — a file the runner could not execute at the base |
| RC04 | a declaration naming a file this branch did not add |
| RC05 | a declaration whose reason is not a reason |
| RC06 | `--require-tests` on a branch that adds no test file |
| RC07 | a case the branch ADDED to an existing file, which passes at the merge base |
| RC08 | *cannot run* — a modified file whose cases cannot be enumerated from its text |
| RC09 | a crash-red whose cause is a **symbol** missing from a module that already exists |
| RV01 | no review artifact on the pull request for this branch |
| RV02 | the only artifact was posted by the pull request's **author** |
| RV03 | files the review does not cover: changed since it was read, or never read |
| RV04 | an artifact with no coverage list, under `coverage: 'files'` |
| RV05 | an artifact claiming content the commit it names does not have — forged or hand-edited |
| RV06 | *cannot run* — the verdict was computed and the commit status could not be written |
| RD00 | *cannot run* — `ready` with no lane to run, which must not print READY |
| RD01 | *cannot run* — the run's **fingerprint** disqualifies it: time no lane accounts for, or a lane far outside its own history (W11) |
| RD03 | *cannot run* — a failed lane whose every failing unit passed when run **alone**: the failure happened in company, which is neither a defect nor a pass (W11) |
| DR00 | *cannot run* — `doctor` with no config to read, or an invalid one |
| RC00 | *cannot run* — no runner, no base, **a service that is not provably yours**, or HEAD moving mid-run |
| RV00 | *cannot run* — no forge, no pull request, a forge that answered in the wrong shape, or a reviewed commit this repository does not have |
| AC01 | a module directory the model does not declare |
| AC02 | a declared module with no directory — a model may describe the target, not be wrong about the present |
| AC03 | a cross-module import the model does not declare in `dependsOn` |
| AC04 | a declared edge no import uses — a stale model. A **note** by the rule ledger, with no hardening scheduled; `declaredUnused: 'fail'` is the same thing as `rules.harden: ['AC04']` |
| AC05 | a layer that may depend on no module, importing one |
| AC06 | a module missing a file every module here must have |
| AC07 | a module root holding something other than what it may |
| AC08 | a public file re-exporting from a directory it may not |
| AC09 | a dependency **cycle** — the one defect no single diff reveals |
| AC10 | a passport whose declared exports are not its index's |
| AC11 | the map and a passport disagree; the **passport** is authoritative |
| AC12 | a model that names no module, or one name twice |
| AC00 | *cannot run* — no model, a model nothing could parse, a missing `modulesDir`, or an index whose surface is an unenumerable `export *` |

`arch-check` is the only gate with **two sources and a decided winner**, and
the shape is the point. A `map` is coarse navigation, read whole by an agent;
`passports` sit beside each module and are **authoritative**, because only their
derivable half is regenerated from the code. Either alone is a usable adoption —
and both were measured that way, one corpus per tier. A disagreement is `AC11`,
a finding rather than a tie-break: a gate reading two equal sources runs the one
nobody edited.

The model is **data in a file the repository already has**, which with no
dependencies means a parser. The YAML subset this framework reads is documented
in [`core/src/yaml.mjs`](../packages/core/src/yaml.mjs) and `.json` has no
subset. One rule shapes it: **nothing is skipped.** The front-matter parser
ignores a line it cannot place, which is right for a spec's header and fatal
here — a dropped `dependsOn` reads as *a module that declares no dependencies*,
so an undeclared import would come back a **pass**. Every unplaceable line is an
error with its line number, and a model nobody could parse is CANNOT RUN.

`review-present` is the one gate here that **writes** something, and the shape
is worth knowing before you adopt it: it sets a **commit status** on the head
SHA and exits 0 having possibly written `failure`, because that is the only way
posting a review can turn the check green without a new push. Branch protection
requires the status context, never this gate's job. Two consequences are
mechanical rather than stylistic: the job must not be named after the context
(required checks match by bare name across both namespaces, so the job would be
a green twin of the status), and the gate must run from the **base** branch —
with `statuses: write` in hand, gate code from the author's own branch would
self-certify. [templates/ci/specgate-review.yml](../templates/ci/specgate-review.yml)
carries both with the measurements attached.

And `RV03` is where [W9](weak-spots.md) is answered. The artifact carries the
**content hash of every file it covered** — a blob id, which git has already
computed — so a push invalidates only the files it actually touched and the
refusal is a list of paths rather than a verdict about a SHA. `coverage: 'head'`
restores the old SHA rule for an adopter whose existing artifacts have no
coverage list.

The source repository calls the third one `board:check`; the command here is
`board`, and the table names the command — a reference that spells a command
differently from the tool is a reference that sends somebody to "unknown
command". A probe holds the table and the CLI together, and it found both halves
of that the first time it ran: this row, and a gate the CLI had no row for at
all.

Every cannot-run line carries its code since SG-A8 — `✗ RC00  CANNOT RUN — …`
— because a refusal a probe cannot name is a refusal nobody has been observed to
reach, and `probes/coverage.mjs` now refuses a code with no probe behind it.

`DL00` / `BD00` / `GC00` / `TG00` / `RC00` / `RD00` are cannot-run — and for `board` that includes the ordinary case
of a repository whose board lives in a tracker. Anchors in links are stripped,
not checked (SG-A10 says why).

## Deliberate differences from the four source gates

A framework that changes a rule silently is worse than four forks. These are the
changes, each of which is a decision somebody may want to reverse:

1. **An unanswered question does not always block.** In the sources, any open
   question blocks the test phase. Here, an open question that at least one
   acceptance criterion claims (`blocked: Q2`) is a **note**: the spec is
   approvable, those criteria are not. An open question that claims nothing is
   still a failure. Rationale: the sources' rule made authors delete questions
   to get through the gate, which loses the question. Reversible with
   `blockOnUnansweredQuestions`.
2. **Numbering holes are a failure by default** (`refuseGaps: true`), which no
   source gate checks. All four presets turn it off, because all four corpora
   have holes. New repositories should leave it on.
3. **An unknown config key or CLI flag is cannot-run**, not an ignored typo.
4. **Malformed statement and question bullets are only reported inside the
   configured sections.** Reading them everywhere produced 3 984 findings in one
   corpus, every one of them prose.
5. **A statement carrying `TODO` is refused** (`SG19`), so the shipped template
   cannot pass the gate it ships with. A blanket `<placeholder>` rule was tried
   first and rejected: it hit 43 legitimate statements across the corpora.

6. **The corpus is the default scope, the branch is the one for CI.** All four
   source gates read only the specs the branch touched. This port read the whole
   directory, which is a different and also useful question — and the reason it
   reported 621 findings against a corpus that had never been checked as a
   whole. Both exist now: `--touched [--base <ref>]` is the source gates'
   question, measured from the **merge base** (against the branch tip it would
   have read 67 specs instead of 3 in one real case), and a branch that touched
   no spec passes saying so rather than reporting cannot-run.
7. **What the gate accepted is printed.** Every rule the gate decided not to
   apply — a criterion homed by a declaration or by prose, a withdrawn
   citation, a reference bullet, an AC table read by position — is counted on an
   `accepted:` line. A rule that is off should be visible, not inferred.

### The four rules the richest dialect has, decided (SG-A2)

| rule | decision |
|---|---|
| a criterion labelled by the requirement sentence it proves (`§6 «…»`) | **ported** — a criterion's label is read from the head of its cell, so a finding says `§6` instead of `row 6`. 11 of 47 anonymous rows in the largest corpus gained a real name |
| the verbatim requirement quote itself, numbered sentence by sentence | **declined here.** `requireSections` already demands the section; checking that the quote matches a ticket means reading the ticket, which is a different gate. Nothing is stranded: the section requirement is in the preset |
| the premise check | **declined here** — the section can be required, but *checking* a premise reads the code. It belongs to arch-check's family, which is ported now (SG-A9) and still does not do this: that gate checks a module model, and a premise is a claim about behaviour. Unbuilt rather than blocked |
| the declared light set | **moved to SG-A7, and answered there at the repository level**: `specgate lights` prints the lanes this repository requires, what is quick, and how many probes are behind each. A light set declared per SPEC — this ticket needs these lanes green — would need a `Lights` section in the spec grammar, and that is not built |
| the derived test lane | **moved to SG-A3/A5**, which named the test-file and runner adapters as what it needed first. Both are done now (SG-A3, SG-A5, SG-B3), so the lane is unbuilt rather than blocked — nobody has asked a spec to derive which test files its statements imply |

## Answered questions in the grammar

- **Is `S42.1` a statement, or a part of `S42`?** **A part** — answered by the
  owner on 2026-11-26. The citation is `S42`, and the dotted form is **refused**
  in the statements section with "renumber, or move it to prose" as the fix.
  Suffixed ids (`S3a`) parse as statements today and that inconsistency goes
  with the implementation. The reasoning, and the flat-namespace alternative
  that was declined, are on SG-A2; the refusal itself is
  **SG-D3**, because a new rule in a gate is its own card.
