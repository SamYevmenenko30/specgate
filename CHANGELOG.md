# Changelog

Entries may name files that stay in the private repository this one is
exported from — the backlog cards (`SG-*`), the inventory and the measurements.

What changed, and what it will cost you to take it. The format is fixed because
a gate reads it: `## <version> — <YYYY-MM-DD>` for a release, `## <version> —
unreleased` for the one being prepared, `## <version> — never released` for a
version number that existed and shipped to nobody. `specgate release-check`
refuses a heading it cannot read, an entry out of order, a dated entry with no
tag, and a tag with no entry.

The policy those versions obey — what a major, a minor and a patch may do to a
build that was green — is [docs/releasing.md](docs/releasing.md). The short
form: **a minor release may not turn a passing repository red.** A new or
tightened check arrives as a note, and the release that makes it fail says so
in its entry here.

## 0.4.0 — unreleased

### Added

- **`plan`, a new gate: the constraints that already govern the area a change
  touches.** From the paths a change will touch — named on the command line, or
  read from the branch with `--touched` — it prints, per module: what the
  module's passport declares it depends on, **who declares it back**, which
  decision records name the area and whether each still holds, and what is
  already owed there. No model is involved; every line is a lookup, which is
  what makes it a gate rather than a report.

  It exists because a measurement refused something larger. The proposal was a
  swarm of cheap agents at design time, enumerating N ways a task could develop
  and checking each for problems that show up later. A back-test, pre-registered
  before the sample was read, asked how many of the things the pipeline missed
  and fixed later were FORKS — two defensible implementations, both satisfying
  every stated criterion. Over the largest corpus: of 287 specs, 22 gained
  statements after the spec was first approvable, six of those alongside
  ANSWERED QUESTIONS, which is the existing gate working. Counting those 22 with
  the fifteen most recent ledger rows, **3 forks of 37 evidenced items — 0.081**,
  under the 0.10 the pre-registration had set as the threshold for building a
  generator at all; and all three had been recorded at the time. Noticing was
  never the scarce step. What an author lacks is the constraint set that already
  exists, in files, unread.

  Four refusals and a note, each one a defect somebody already hit. `PL02` a
  path belonging to no module the model declares, because a checklist silent
  about a path reads exactly like a clean one. `PL03` a record that says it was
  superseded and names no successor. `PL04` two records claiming one id, so a
  reference by that id cannot resolve — measured the same day: five of forty
  decision records in that corpus share a number, thirty-one ledger ids name
  more than one row, sixteen ticket ids name two spec files each. `PL05`, a
  note and not scheduled to harden: an open ledger row in the area, because a
  gate that failed for debt would be refusing the ledger's whole purpose.

  It reads the module list from the passports where a repository has them and
  from the coarse map where it does not — both adoptions, because the first
  version read passports only and therefore answered CANNOT RUN on its own
  repository, which declares three packages in a map and no passport per
  package. This repository's own config says why that is the worst outcome: a
  gate that has never run on its own repository is the weakest kind. Pointed at
  itself it now prints `gates depends on core, depended on by cli`, and says in
  two notes that nothing governs or is owed here because this repository keeps
  no decision records or ledger.

  Twelve probes, each check proven by deleting the mechanism it names. Three of
  them are output defects the gate had the first time it was pointed at a real
  corpus — a status line three amendments long printed whole, every duplicate id
  in the repository reported for one touched file, one note per ledger row where
  a single module owes fifty-three. It is absent from the default lane set and
  says why: `plan.decisionsDir` and `plan.debtDir` are null until a repository
  points them somewhere.

  **A second back-test, on 2026-12-11, asked the question the first one was not
  asking** — whether a pass at ticket-open could GROOM a ticket, rather than
  decide between two implementations of an agreed statement. Pre-registered the
  same way, over 113 evidenced items of the same corpus, with every yes handed
  to a reader told to refute it: **1 of 113 survived** against a floor of 0.20,
  and no machine-raisable claim survived at all. The route that did the
  refuting is the finding — **38 of 63, 60%, were refuted because the question
  had ALREADY been raised at ticket-open** and a person had answered it under
  the bullet that asked. The grooming is not missing from this pipeline; it is
  the phase that already runs. [docs/grooming.md](docs/grooming.md) is the
  measurement, the seventy-five tools it concedes to first, and why every check
  that would judge an option SET dies to a one-line fake. It also reports five
  ways through the refusal that does the work, reproduced against this release —
  [W14](docs/weak-spots.md), the cheapest of them costing no characters at all.
  All five are closed in this version, as the five notes below.
- **`SG21`–`SG25`: the five ways through the refusal that does the grooming.** Each was reproduced by running this release before it was
  closed. `SG21` a question "answered" by a marker with nothing after it and
  nothing under it — a bare `→` exited 0 with a tick while the same question
  with no arrow at all exited 1, so the fake cost **one character**. `SG22` a
  criterion `blocked:` by a question the ticket does not ask, which is a
  citation and was the only one nothing checked. `SG23` a criterion still
  blocked by a question that is answered. `SG24` a question open at the base and
  gone at the head — the refusal has a subject and a branch could delete it in
  one line, or delete the whole spec file and reach `✓ no spec touched on this
  branch`. `SG25` an arrow inside the QUESTION's own text — `- **Q1 — does A → B
  hold?**` — which the pattern finds anywhere on the line, so the question reads
  as answered with no answer at all, for **zero characters**.

  **The first version of two of them was wrong**, which is the release policy's
  own rule about a new check working as intended. Run as the real gate over
  every commit of two corpora that touches a spec: `SG21` reported ten hits on
  the largest corpus's history and **every one** was `- **Decision:**` with the
  decision in a nested list under it; `SG22` reported one, a criterion blocked
  by a question that corpus *does* ask in a bullet the parser cannot read —
  which `SG14` already refuses. With the indentation look-ahead and the
  deferral to `SG14`: **zero findings across 158 commits and 685 spec blobs of
  corpus A and 20 commits of corpus B**, each under its own config. Zero is also
  what a broken harness reports, so the instrument was proven by planting a
  bare-arrow question into a real spec and watching `! SG21` appear and be
  counted.

  Sixteen probes, and fourteen mutations — one per mechanism, each killing its
  probe.
  One of them killed a renderer defect this change introduced: a branch that
  deletes a spec earns a finding against the base and has no spec at the head,
  and the summary line printed `✓ no spec touched on this branch` over a
  non-zero exit.

  **Notes until 0.5.0** for `SG21`, `SG22`, `SG24` and `SG25`; `SG23` is an advisory
  with no schedule at all, because "not in this ticket" is an answer that leaves
  a criterion correctly blocked and no gate can read which kind of answer it
  was. `RL10` forced that, as it did for `MU05` and `RD03`: `spec-gate` has
  shipped since 0.3.0. `rules: { harden: ['SG21'] }` refuses any of them today.
  `SG24` reads a base only where the caller asked about a branch (`--touched`,
  or `--base <ref>`), and where a base was asked for and cannot be read it is a
  note now and **cannot-run** from 0.5.0 — never a pass.

  `SG25`'s zero is the strongest of the five, because its shape is THERE: 16 of
  2 027 inline-arrow answers over that history carry an arrow inside the
  question, and all sixteen are questions that have an answer — so the check
  asks only that NOTHING follow the question. It is reported only where the bold
  span wraps the whole question and the parser can see that; the dialect that
  bolds the id alone (468 of 2 715 questions) is left alone on purpose, with a
  probe holding the abstention. `answered` is deliberately not narrowed: that
  would route these questions into `SG13`, a failure since 0.3.0, and redden a
  green build on the upgrade.
- **`--touched` found nothing where the specs are not at the repository root.**
  Git has three path vocabularies and all three meet in this code: `ls-files`
  and `ls-tree --name-only` print paths relative to the CWD, `diff --name-only`
  prints them from the top of the tree, and `rev:path` resolves from the top
  unless spelled `rev:./path`. With `--root` pointing at a subdirectory — which
  is how a shared preset reaches a monorepo — the scope resolved
  `sub/docs/specs/X.md` against `<root>/sub` and matched nothing, so every gate
  that takes `--touched` reported *no spec touched on this branch* and passed.
  It has been there since the function was written, and no probe saw it because
  at the repository root the fix (`--relative`) is a no-op. **This can redden a
  build that was green**: a repository running `--touched` under `--root` was
  being gated on nothing and will now be gated on its branch. The probe is a
  two-level fixture, because nothing shallower reproduces it.
- **`RC10`: a crash-red CASE is worth what a crash-red file is worth.** Measured
  with one test through both doors — a case importing a symbol the base module
  does not export. In a file the branch added: `✗ RC09`, exit 1. As a case added
  to a file that already existed: `✓ crash-red`, exit 0, under a summary line
  reading *1 case(s) added to an existing file fail without this branch*.
  Everything the file lane was given for this — crash-red proves absence and not
  aboutness, a missing symbol is the crash an author could have avoided, an
  undeclared crash is a refusal — was absent one lane over, so moving a test
  into an existing file was a way around all of it.

  Two halves, and the second is what makes the first usable: a case added to a
  file leaves that file MODIFIED, and `crash-red-accepted` was matched against
  ADDED files alone, so the one declaration the gate offers earned `RC04` — *a
  file this branch did not add*. It now matches a file whose cases were
  measured, and `RC05` holds its reason to a sentence like any other. The pass
  line also names the case verdicts (`1 crash-red`, `1 assertion-red`) instead
  of claiming all of them "fail without this branch".

  **A note until 0.5.0**, and a separate code for that reason: `RC09` and `RC02`
  harden since 0.3.0, while a repository with `redCheck.runCase` set passes
  today and a minor release may not redden it. `rules: { harden: ['RC10'] }`
  refuses it now.
- **`MU05`: a mutation run that planted nothing says so, instead of printing a
  tick.** Five states reach the end of `mutants` without a mutant — a statement
  whose words match no defect class, one no test cites, one whose class the
  catalogue does not cover, one whose test reaches no implementation file, and
  one whose baseline is not green. Each printed a `?` line of its own, and the
  summary line underneath them still read
  `✓ N statement(s), 0 mutant(s): 0 caught, 0 survived`. The cheapest way to
  see it is an ordinary UI statement — *the page shows a heading* — so a
  repository adopting this gate on specs of that shape read a tick from the
  relevance gate for every run it ever made. The run now carries the claim (`!`
  and `NOTHING WAS MEASURED`), the reasons with a count each, and — on any run
  that measured something — how many statements reached no mutant at all.

  **A note until 0.5.0**, because `RL10` refused it at 0.4.0: `mutants` has
  shipped since 0.3.0, and a check added to a gate somebody already runs fails
  their build on the upgrade. What changes today is what the output says;
  `rules: { harden: ['MU05'] }` makes it CANNOT RUN now.
- **`RD03`: a failed lane is asked whether its failure REPRODUCES when the
  failing unit runs alone.** The run fingerprint (0.4.0's `RD01`) reads the
  MACHINE — time nothing accounts for, load per CPU — and reaches four of the
  nine recorded causes of flaky runs. The rest are properties of the suite,
  where the machine was fine, and for those the verdict was a flat exit 1: a
  refusal citing a defect nobody introduced. A lane now declares how one of its
  units runs alone (`rerun: true` for `gate-probes`, whose units are its own
  probe ids; `rerun: { units: <regexp over its output>, run: <command with
  {unit}> }` for a command lane), and a shared budget caps the cost
  (`ready.rerun.maxUnits`, `maxMs`) because it lands on the run where something
  is already failing. A unit that fails alone is a defect; one that passes alone
  failed in company, which is neither a pass nor a defect. When EVERY failing
  unit was asked and every one passed by itself, `ready` withholds the verdict:
  `CANNOT VERIFY`, exit 2, naming the units. Three outcomes keep the refusal —
  one unit that failed alone, a unit never asked, a lane that declared nothing —
  and that asymmetry is what the 14 probes are mostly for
  (SG-E9, weak spot W11).

  **It cannot turn a green run red, and it arrives as a note anyway.** The rule
  is unreachable without `ready.steps[].rerun`, a key that did not exist before
  this release, and it only ever turns exit 1 into exit 2 — but `RL10` refused
  hardening it at 0.4.0 and the refusal was obeyed rather than patched. It
  hardens in 0.5.0; `rules: { harden: ['RD03'] }` withholds the verdict today,
  which is what this repository does to itself.

- **`predictions`, a new gate: the reviewer's model, run as a check.** On the
  paths where being wrong is expensive, the review names a statement, a case it
  adds, and what it expects — and the case is run at the head **and at the
  merge base**, because one that already passed at the base is a restatement
  rather than a prediction. A prediction that does not hold is not a failure;
  an **undisposed** one is, which is `audit-present`'s arithmetic applied to a
  reviewer's model. `predictions.paths` is empty by default, so no branch is
  required to carry one until somebody names the paths
  (SG-D10, weak spot W13).
- **a sixth defect kind for `mutants`: `influence`** — *does the output depend
  on this input at all?* The five kinds all mutate a mechanism, so a parameter
  nothing reads and a statement of equalities that a constant satisfies were
  outside the catalogue. Two classes under it: a **named** configured value
  perturbed, and an operand dropped from a `*`/`/` expression. It selects 2.4%
  of 3 760 statements — the tightest of the six — and makes 51 of them (1.4%)
  measurable at all (SG-D9, numbers in
  the private measurements).
  `mutants` still reports rather than fails by default, so nothing about this
  can turn a build red.
- **`RD02`** — `ready` says when the probe set did not run in this run. Until
  now the umbrella's rule read as *a lane with no probes behind it is cannot
  verify* and checked a COUNT of probes in the tree, never whether any of them
  ran: take `{ gate: 'gate-probes' }` out of `ready.steps` and the block printed
  READY with every lane carrying an honest count behind a gate nobody measured
  (SG-D8).

  **It is a NOTE until 0.5.0.** A repository whose config has no probe lane gets
  READY today, and hardening this would turn that green run red on upgrade —
  which is what the note period is for. `rules: { harden: ['RD02'] }` makes it
  disqualify every gate lane now, which is how you find out what the upgrade
  costs. `--quick` is unaffected: it skips the probe set deliberately and says
  so in its own footer.

  **Measured PER GATE since 2026-12-09.** "The probe set ran" was read from the
  lane's presence, so a lane that ran NARROWED — `--gate`, `--probe` — credited
  every gate in the block with the probes that exist in the tree rather than
  with the ones it asked about. The count now comes from the lane's own
  `--json`, keyed by pack, and a gate nothing asked about is named in the note
  (or disqualified, when the rule is hardened). Same rule, same code, same
  schedule: the sentence above already said it and a narrowed lane did not do
  it.

### Fixed

- **`assertion-red` reported the word `AssertionError` and nothing else.** The
  strongest verdict this framework produces — the one that licenses a whole
  phase — had a reason of one word, while the message sat in the output the
  classifier had just read. Measured over the four committed fixtures, which
  are output from real runs: `node --test`'s TAP, vitest's JSON report, junit
  XML and a vitest console run all classified correctly, and all four said
  `AssertionError` while three of them carried *expected 4 to be 5* a few
  characters away. It now reads the message from whichever of the three places
  the runner put it — the report's own failure message, the console line where
  the class was matched, or TAP's `error:` block — clipped to one line, with
  the bare class kept when the output genuinely carries nothing else.

  It matters where this framework cannot help: W1 and W4 both end with a human
  reading whether a test's redness is ABOUT the statement it cites, and
  `assertion-red  assertion  file.spec.ts` with one word under it gives that
  reader nothing to judge. The same string is what `mutants` prints for a
  caught mutant and what a wave prints for a hidden twin that failed.
- **A withheld run printed one line and threw away its own block.** `ready`
  returned early on any `EXIT.CANNOT_RUN`, which is right when nothing RAN — a
  config it cannot read — and wrong for a run that completed and was then
  withheld: the reader got the reason and no lane table, no fingerprint, no
  durations. **True of `RD01` since 0.3.0** and never seen, because the
  fingerprint's probes read the `--json`, where every field was correct. Found
  by SG-E9's probes, which asked what the block says; the disqualification's own
  probe now asserts it too.
- **`lights` invited the wrong arithmetic.** Its summary read `N lane(s)
  declared, M probe(s) behind them`, which a reader takes as "M behind those
  N" — so they sum the per-lane column and get a third number with no name
  (10, 743 and 210 when this was found — the set is one bigger for this
  entry's own probe), while `doctor` prints `10 of 16
  gate(s)` in the same breath about a DIFFERENT list of ten. Each number now
  says what it counts, the column's own sum is printed rather than left to the
  reader, and the line says where the rest of the set went: the counts are
  disjoint, and most of the set probes gates a given declaration does not run.
  Found by a review of the walkthrough, not by a gate.
- **docs/weak-spots.md read as if all thirteen were blind spots.** Two are not:
  W7 (the prose audit is a sampler) and W11 (the green bar is flaky) are about
  whether the gates' answers can be believed, which discounts every other entry
  on the page — a red verdict can be noise and a green one luck. Both are now
  marked as that class at the top and in place. W11's residue was also wrong in
  the direction that flatters it and the direction that does not: a run the
  fingerprint disqualifies has exited **2** since SG-D7, ahead of the failure
  branch, and two causes are refused before the run by SG-B4 — but the
  remaining causes are properties of the suite, not of the machine, so "they
  still need the fingerprint" was false. What they need is a re-run, priced in
  SG-E9 and not built.

- **The README's headline cost was two steps behind its own page.** It said
  `14.85 runner-minutes, over 26 jobs` and `2.3 s of that is the gates` while
  docs/ci.md said 16.92 over 28 and 2.8 s — the series had moved twice (SG-E3
  added a pack, then SG-D10) and nothing compared the two pages. Re-measured
  the way the README documents, with `gate-probes --json` into `cost --probes`:
  **16.66 runner-minutes over 28 jobs, ~$0.13**, from 72 recorded runs. Lower
  than that morning's 16.92 because the probe lane's last run was 429 s against
  452 s, which is its own spread and not a cheaper pipeline. Both pages, and
  W12's series, now say so.
- **Pinned as a chain rather than as a number**, because the estimate moves
  with every recorded run and a probe cannot know what a pull request costs:
  the README is held against docs/ci.md, ci.md's two copies of the figure are
  held against each other, and the JOB count is held against the tree, since a
  pack is one CI job. Six planted defects, six distinct refusals — including
  the one that matters most, both pages agreeing on a number the tree
  contradicts.

- **`docs/ci.md` said "Thirty groups, twenty-seven CI jobs" while two other
  places in the same file said twenty-eight.** `predictions` moved both numbers
  the day the sentence was written about, and nothing read it. Corrected, and
  pinned: `coverage` now checks the pair against `allGroups()` and ci.md's two
  copies of the probe TOTAL against the probes inside it — the sibling of the
  probe that pins the README's per-gate counts. Deliberately not pinned: the
  dated re-measurement's own `715 probes, 366.0 s`, and the changelog and
  weak-spot sentences that record a transition. Those are records of a run, and
  a record that moves is a record destroyed.

- `tools/adoption-report.mjs` and `tools/adoption-dashboard.mjs` counted notes
  by the level word `warn`, which 0.3.0 normalised to `note` — the report's
  `note` column printed 0 over the largest corpus's 69 notes, and its by-code
  line filed every note as a failure.
- **the adoption dashboard would have emptied its own best row on the first
  scheduled run.** Appending stopped a runner DELETING the rows it cannot see;
  it did not stop one OVERWRITING a row with a less informative line. The run
  ledger is local and usually gitignored, so a runner filed a row with no
  ledger, that line was newer, and the newest line won whole. `carryLedger`
  keeps the numbers with the date and host that read them, and the tool now
  reads the ledger's path from the repository's own config instead of guessing
  `.specgate/ready.jsonl` — which is what let it say "the umbrella has never
  run here" about a repository whose ledger it simply could not see
  (SG-E8).
- a captured reader fixture (`fixtures/tsc.log`) was never committed: `*.log` in
  `.gitignore` swallowed it, so **the committed tree failed its own probe set**
  and a fresh clone said NOT READY. `every-fixture-this-pack-reads-is-tracked-
  by-git` is the probe that keeps it.
- **nine of the sixteen probe counts in the README's command table were wrong.**
  Five were off by one and in BOTH directions, which is what a table maintained
  by hand looks like after a year; four were this version's own cards (`ready`
  said 12 against 17, `mutants` 27 against 31, `predictions` 10 against 12). The
  table is the only place a reader learns how much evidence stands behind a
  gate, and nothing checked a number in it until
  `the-probe-counts-in-the-readme-are-the-real-ones`, whose authority is
  `probeCounts()` — the same count CI runs as one job and the ledger reads. It
  caught itself on its first run: adding it made the set 741 while the headline
  still said 740.

## 0.3.0 — 2026-12-01

The first version anybody could install, and therefore the first one whose
contents are a promise. It is large because the two numbers before it were
never released: 0.1.0 and 0.2.0 were a manifest field in a repository with no
remote, and **the field said `0.2.0` for 34 of the 39 commits** while the gates
went from four to eighteen and the refusal vocabulary from 39 codes to 139.

### Added

- **Fifteen more commands**, to nineteen. The gates: `test-guard`,
  `red-check`, `arch-check`, `merge-check`, `citations`, `mutants`,
  `review-present`, `audit-present`, `release-check`, the `ready` umbrella and
  `doctor`. And four that judge nothing and never exit 1 — `audit`,
  `review-post`, `cost` and the `wave` harness. `specgate gates` lists which is
  which, with what each one needs.
- **`specgate ready`** — one ordered list of lanes, each lane's verdict from its
  own exit status and `--json`, a ledger per run, and a **run fingerprint** that
  turns a verdict formed on a machine nobody should trust into `CANNOT VERIFY`
  rather than a pass.
- **The probe set**: 715 probes in 27 packs, one pack per gate, each pack
  planting the defect its gate claims to refuse. `specgate gate-probes --gate
  <name>` runs one.
- **The adapter seam** — five report readers, runner adapters that declare what
  they can isolate and whether anybody has ever executed them, a VCS adapter
  with a merge-base worktree, and a test-database guard that reads host, port
  and name.
- **`rules.harden`** and the rule ledger: see *Deprecations*.
- **`release-check`**, this file's own gate.

### Changed

- **A gate's exit status comes from its findings' levels, never from their
  count.** Nine gates counted findings, which made a non-failing finding
  impossible to express; `verdict()` now reads levels in all of them. A gate's
  own `--json` is unchanged, and so is every exit code it produced before.
- `warn` is gone as a level word; a finding that does not fail is a **note**.
  It affects two codes, `CT03` and `CT04`, which printed `✗` while exiting 0.
- `specgate verify` is `specgate ready`; `npm run verify` here calls it.

### Deprecations

Nothing fails in 0.3.0 that passed in 0.2.0 — which is only a claim about a
version nobody had, and is made properly from here on.

- **`CT04` becomes a failure in 0.4.0.** A citation that names no ticket
  resolves to nothing: measured on the largest corpus, **98% of statement ids
  are defined by more than one spec**, so a bare `S4` cites 143 statements at
  once and the gate cannot answer what the test covers. It is a note until
  0.4.0. `specgate citations --qualify --write` does the ones it can prove
  (5 773 of 12 233 there); `rules: { harden: ['CT04'] }` makes it fail today, so
  you can price the upgrade before you take it.
- **`AC04`** — a declared dependency no import uses — is a note and is **not
  scheduled to harden**: the usual cause is work in progress, and nothing here
  has measured what hardening it would cost a real model. `declaredUnused:
  'fail'` has always made it bite and still does.

### Not in this release

- No workflow in this repository has ever executed: there is no remote (SG-E6).
  The CI files, this gate's job and the weekly adoption job are rehearsed prose
  until one exists.
- `npm publish` refuses: the manifest is `private` and `UNLICENSED`. Who
  publishes, and where, is the other half of SG-E6.

## 0.2.0 — never released

No tag, no publish, no remote — nobody could install it. The number was bumped
on 2026-11-25 for the packaging change (one JavaScript package, `npx specgate`,
no install and no lockfile) and then stood still while most of the framework was
written under it. Everything it contained ships in 0.3.0.

## 0.1.0 — never released

The first shape, on 2026-11-24: `spec-gate` ported and reconciled against four
real corpora, `docs-links`, `board`, `gate-change`, one reusable CI workflow,
and the method written down. Never tagged, never published.
