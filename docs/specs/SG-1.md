---
id: SG-1
kind: chore
owner: sam
ticket: SG-E2
---

## Context

A framework for a spec-first pipeline that is not itself built spec-first is an
argument against itself. Today this repository's `specsDir` points at
`examples/demo`, so `specgate spec-gate` in `verify` reads a **fixture** and
says nothing about this repository. That is the whole of the card's evidence.

Two things, therefore. The corpus becomes this repository's own, with the demo
kept under a lane of its own rather than standing in for it. And one real piece
of work goes through all three phases here, in this repository, using these
gates — because the bullet that matters is not "a directory exists" but "the
flow works where it is written".

The work chosen for that is `--probe <id>`: running one probe by name. It is
small, it is genuinely wanted (the whole of SG-A9 was spent running 33-probe
packs to look at one), and it is the first step toward the finer grain this
repository's test-phase gate needs — see Q1, which it does not reach.

## Statements

- **S1 — `specgate spec-gate` reads this repository's own `docs/specs`, and the
  ticket prefix it accepts is this repository's own card id**
- **S2 — the demo corpus is still checked on every `verify`, by a lane that
  names it rather than by being the corpus**
- **S3 — `specgate gate-probes --probe <id>` runs every probe whose id is that
  string, in whichever pack it lives, and no others**
- **S4 — `--probe` and `--gate` together narrow to the intersection: the probes
  with that id inside that pack**
- **S5 — a `--probe` id that matches nothing is CANNOT RUN, naming how many
  probes exist; an empty run that exits 0 is the failure this framework is
  about**
- **S6 — a narrowed run reports how many of the whole set it ran, so its green
  cannot be read as the set's green**

## Acceptance criteria

| criterion | statements |
|---|---|
| AC1 | S1, S2 |
| AC2 | S3, S4 |
| AC3 | S5 |
| AC4 | S6 |
| AC5 | blocked: Q1 |

## Open questions

- **Q1 — can this repository run its own test-phase gate at all?**

  `red-check` is CANNOT RUN here and says why: this repository's tests are probe
  **modules**, run in one process and addressable as a pack, so the adapter
  declares `granularity: ['group']` and the per-file lane refuses to answer.
  Phase 2 of the flow therefore cannot be *measured* here — the red tests of
  this very card were proven red by hand, which is the manual proof the
  `tests-from-spec` skill asks for in writing and nothing checks.

  Two ways out, and neither is this card's: declare each probe through a call
  head (`probe({...})`) so the case scanner can enumerate them, which is a
  refactor of 358 probes; or give red-check a `group` lane, which is a new
  verdict vocabulary for a coarser grain. AC5 is the criterion that waits on
  the answer, so the gate reports it as a note and does not block the spec.

- **Q2 — should the spec id grammar be configurable?**

  Found while writing this file, which is the flow working: `spec-gate` requires
  a spec id of the form `PREFIX-<digits>`
  (`/^([A-Z][A-Z0-9]{1,9})-(\d+)$/`), and **this repository's own card ids are
  `SG-A9`, `SG-E2` — a letter and a number.** All four measured corpora happen
  to use a letter prefix and digits, so nothing noticed until a fifth
  repository tried, and the fifth is this one.

  Answer: configured around, not changed. Specs here carry their own numbering
  (`SG-1`) and the front matter's `ticket:` names the card, which is what that
  field is for. A gate whose id grammar is a constant is a real rigidity, and
  changing it is a gate change with its own statements and its own probes — not
  this card's, and recorded here so it is not lost.

  A third finding came out of writing that paragraph: an answer is recognised by
  an `Answer:` line or an arrow, and **the demo spec does not demonstrate
  either** — its only question is deliberately left open. So the first author to
  answer a question in place writes prose, gets SG13, and has to go and read
  `spec/spec-format.md` to find out why. Cheap to fix in the demo; noted rather
  than fixed here, because the demo is a probe fixture and changing it is a
  change to what nine probes read.

## Out of scope

The remaining backlog. This card changes where the gates look and proves the
flow runs here; it does not put the other twelve items through it.
