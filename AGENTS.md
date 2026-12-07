# specgate — agent guide

Read this before changing anything here. This repository is a framework for a
spec-first pipeline, so it holds itself to the pipeline's own rules.

## Four rules that are not negotiable

1. **Nothing ships that does not run.** An unported gate exits 2 and names its
   backlog item. Do not add a gate, a reader or an adapter as a copied file that
   has never been executed here — a framework full of non-working copies is the
   same defect as a stub rendering invented data, and it is the reason the four
   source repositories cannot help each other.
2. **A gate without probes is not a gate.** Every refusal a gate claims gets a
   probe that plants exactly that defect and asserts the gate's **text** as well
   as its exit code, plus a baseline probe on an unmodified tree. See
   `packages/gates/probes/_harness.mjs` — its header is the contract.
3. **Measure the repository, not your idea of it.** Every number in `docs/` was
   counted on a real checkout and says when. The ported gate was wrong four
   times about the real corpora, each time in a way that looked obviously
   correct: front matter is optional, an answer can be an inline `→`, an AC
   row's first column is prose, `ACME-821 S27` is somebody else's statement.
   Before you believe a rule, run it over `docs/specs` in all four repositories.
4. **A decision that is a person's stays a person's.** A defect whose fix would
   reverse somebody's choice goes into a backlog item's open question, not into
   a default. `S3a` is the current example (SG-A2).

## Layout

```
packages/core      the spec grammar, the config contract, argv, EXIT codes, VERSION,
                   the runner seam's two halves — readers.mjs (what a run SAYS)
                   and adapters.mjs (how a file is RUN, and what the runner
                   admits it cannot do) — forge.mjs (where a pull request
                   lives), review.mjs (what a review artifact covers), and
                   yaml.mjs + architecture.mjs (the module model, as data, and
                   the subset of YAML this reads — where NOTHING is skipped),
                   and wave.mjs (every judgement a wave makes, with no process
                   in it — the status precedence, the taint test, the reducer,
                   and since SG-E7 the money: what a month has been charged,
                   what stops the next launch, and what a secret looks like in
                   a file or in a log)
packages/gates     the executable gates + probes/ (the gate that checks the
                   rest) + wave.mjs, which is a harness and not a gate: one of
                   its phases spends money, unattended — and cost.mjs, which
                   judges nothing and prices a CI run in minutes
packages/cli       `specgate <command>`; unported commands exit 2 by name
presets/           a measured dialect, as data (three stay private)
skills/            the phases as markdown instructions: specgate, spec-harden,
                   tests-from-spec, implement-to-green, review
templates/         spec, ADR, board card, PR checklist, CI workflows
examples/demo/     a corpus the gate runs green against
docs/              method · gates · weak-spots · adapters · physarum ·
                   adoption · ci · credentials (a wave's money and key) ·
                   skill-triggers (whether a skill fires, run by hand)
spec/              the format and the verdict vocabulary — the contracts
tools/             adoption-report.mjs (what adoption would cost a repository) ·
                   adoption-dashboard.mjs (whether the rollout is working, from
                   each repository's own ready ledger)
```

## Commands

**There is nothing to install.** This package has no dependencies and nothing in
it is imported by package name, so `npm`, `pnpm`, `yarn`, `bun` and no package
manager at all are the same here. That is a property, not a convenience: it is
what lets `npx specgate` work in any JavaScript repository, and two probes hold
it in place (`no-bare-specifiers`, `runs-with-no-install`).

```bash
node packages/gates/probes/run.mjs   # every probe there is; it prints the count
npm run verify                       # probes, then the three tree gates on this repo
npm run verify                       # the umbrella: every lane this repo declares
npm run quick                        # the inner loop — tree gates, no probe set
npm run lights                       # the lane table, running nothing
npm run adoption                     # the four source repositories, through their presets
npm run release-check                # the changelog, the tags and the rule ledger
```

`npm run verify` must be green before any commit. If a probe fails, the gate is
wrong until proven otherwise — that is what happened the first time, when a
probe caught an argv off-by-one that made `spec-gate <file>` scan the whole
directory and exit 0.

Measured 2026-11-30: every gate and all 376 probes then in the set run on Node **18, 20, 22 and
24** — the whole set on each, on a frozen tree and a quiet machine, not a
previous port's result carried forward.

**Re-measured 2026-12-02 at 716 probes, and in a FRESH CLONE rather than in a
working tree** (`git clone . /tmp/x`, no install): all 716 pass on Node **18,
22 and 24**. On Node **20** two of them timed out — `wave`'s
`an-uncommitted-change-in-the-tunnel-never-reaches-the-sensor` and
`wave-budget`'s `every-launch-is-in-the-trail-with-who-ran-it-and-what-it-cost`,
both at a 180 s command timeout — at a load average of **11.3**, and **both pass
in isolation on Node 20**. So the version is clean and the machine was not,
which is the paragraph below happening again rather than a finding about Node 20.
The clone is the part that was new, and it is the part that found something: see
the `*.log` entry in `.gitignore`.

**Measure on a quiet machine, and mean it.** The run before this one, at load
11, came back with two timeouts on Node 24 while the other three versions
passed — and both probes passed in **isolation** on Node 24, so the failures
were the machine and not the version. A load-induced timeout and a real defect
look identical in the summary; the discriminator is isolation, and
`specgate gate-probes --probe <id>` is what makes it two commands instead of two
full runs. Since SG-D7 the run's own fingerprint records the load, so the
question is answerable from the record rather than from a second measurement.

Re-measure when you add a pack. The first attempt at one of these ran against a
tree I was still editing, which measures nothing. Keep it that way — `engines` says `>=18`, and a Node-22-only API in a gate
is a silent adoption cost.

## When you change a gate's rules

A rule change is a decision, so it carries its reasoning: add it to
`docs/gates.md` → "Deliberate differences from the four source gates", add the
probe that pins it, and re-run `npm run adoption` and record the new numbers in
the inventory, which is kept in the private repository (§6).

**Every code a gate can print needs a row in the rule ledger**
(`packages/core/rules.json`). `specgate release-check --write` files the ones
that are missing and measures each `since` from the first tag containing the
commit that introduced it; the schedule is yours to write. Two rules, and both
are arithmetic rather than review habits:

- **A check added to a gate that has already shipped is a tightening**, and a
  tightening ships as a **note** for one minor version first — `hardens` at
  least one minor after `since`, never on a patch. `RL10` refuses the straight-
  to-failure form, and `RL08` refuses a schedule that is too close.
- **The release that ends a note period names the code in its changelog
  entry** (`RL09`). The note is only a warning if the release says so in the
  one file people read before upgrading.

The level of a rule is never stored: it is computed from `since` and `hardens`
against the running version, so a note promotes itself. Adding a config key
that SOFTENS a failure is not an option — see
[docs/releasing.md](docs/releasing.md) for why that is the shape of the config
rather than a check.

A new config block needs its line in `config.mjs`'s merge
(`merged.<block> = { ...DEFAULTS.<block>, ...(raw.<block> ?? {}) }`), or every
key a repository did not set is thrown away. Measured by doing it:
`every-block-of-defaults-is-actually-merged` is the probe.

## What this repository does not have yet

A corpus of its own (SG-E2). The name, the licence (proprietary — `LICENSE`,
with `private: true` kept in the manifest) and the gate-change rule were
decided on 2026-11-26; the reasoning is on card SG-E6, in the private
repository. **No workflow here had ever run** while there was no remote.

**Every gate in the table is ported** as of 2026-11-29, and since 2026-11-30
(SG-E1) the `wave` harness is here too — not a gate, and in `NOT_A_GATE` for a
reason with a price on it: one of its phases spends money, running agents in a
loop, unattended — under a per-wave cap, a per-month ceiling and an append-only
spend trail since SG-E7 ([docs/credentials.md](docs/credentials.md)). `PENDING` in the CLI is now empty and the table
stays, because `specgate <something nobody built>` must be an honest 2 that
names the card rather than "unknown command".

And since SG-E2 the gates read **this repository's own corpus**: `docs/specs`
with `ticketPrefixes: ['SG']`, the demo under a lane that names it. Specs here
carry their own numbering (`SG-1`) and the front matter's `ticket:` names the
card, because `spec-gate` wants an id of the form `PREFIX-<digits>` and the
cards are `SG-A9`. What SG-E2 could NOT do is run phase 2's gate: `red-check` is
CANNOT RUN here, so a card's red tests are proven **by hand** and the handover
has to say so. Do that.

`review-present` is ported (SG-A11, 2026-11-29) and is CANNOT RUN **here** for
the same no-remote reason: it reads a pull request's comments and writes a
commit status. Do not read that verdict as a defect — it is what the gate is
supposed to say where it cannot answer.

Say so plainly when asked; the README does.

That said "six of the ten gates" until 2026-11-26, when the gate table in
[docs/gates.md](docs/gates.md) said three unported and this said six. A count in
prose beside the records it counts goes stale silently (see SG-D6), so what is
missing is **named** here rather than totted up — which is why porting
review-present three days later cost one word rather than a hunt for every
number that implied two.
