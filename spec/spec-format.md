# The spec file format

This is the contract. [`packages/core/src/spec-parse.mjs`](../packages/core/src/spec-parse.mjs)
implements it; if the two disagree, the code is wrong.

Every rule below was checked against 185 real specs in four repositories, and
where they disagree with each other the format accepts both and says so.

## The file

`<specsDir>/<PREFIX>-<n>.md`, one spec per ticket. `specsDir`, the allowed
prefixes and everything else configurable live in `specgate.config.mjs`.

## The id

From the first of these the config's `idSource` lists and the file provides:

| source | shape |
|---|---|
| `front-matter` | `---` … `id: ABC-123` … `---` |
| `h1` | `# SPEC: ABC-123 — a title` (the `SPEC:` is optional) |
| `filename` | `ABC-123.md` |

Whichever is used, it must equal the file name — or, under the default
`fileNameRule: 'id-prefix'`, the part of the file name before the first `-`,
`_` or `.` after the id. One ticket carrying several spec files
(`ACME-430.md`, `ACME-430-fe.md`) is how 42 files in the largest corpus are
named; `fileNameRule: 'exact'` refuses it. Three of the four measured corpora
carry **no front matter at all**, which is why `requireFrontMatter: []` is a
supported, ordinary configuration.

## Front matter

An intentionally small YAML subset: `key: scalar`, `key:` plus `  - item`
lists, and one level of `key:` plus `  sub: scalar`. A spec needing more is
doing something the format does not promise.

## Statements

The heart of it: one thing a test can fail, numbered, inside the configured
statements section. Both dialects are accepted:

```markdown
- **S1 — the gate refuses an unanswered question**        ← bold wraps all
- **S2** the gate names the file and the line             ← bold wraps the id
```

In the second form the separator is optional (em dash, colon, or nothing).
Trailing prose after the bold is part of the statement.

**A letter suffix (`S24b`) is an id; a dotted sub-id (`S42.1`) is not.** Since
2026-11-26 that is a **decision** rather than an omission: `S42.1` is a *part*
of `S42`, so the citation is `S42`, and `spec-gate` refuses the dotted form in
the statements section (`SG20`) offering "renumber, or move it into the prose".
A sub-level would cost the parser one pattern and cost four rules below it a
decision about parent and child; the reasoning and the declined flat-namespace
alternative are on SG-A2.

The letter suffix is **kept**, and SG-D3 measured why rather than following the
dot into refusal: `S24b` is a *sibling* of `S24` — "a statement a follow-up
added without renumbering", which is what one of those bullets says in words —
so it adds no level and decides nothing about parents. In the largest corpus
there is **one** dotted statement bullet against **eight** suffixed ones and
seven acceptance-map citations of a suffixed id. A cited `S42.1` reads as
`S42`, which is the decision stated as a parse.

**A bullet is not a line.** A bullet is its line plus the lines that continue
it — indented, non-blank, not opening another bullet — so a statement whose
bold span closes on the next line is a statement:

```markdown
- **S8 — the suites that go through the HTTP surface run as the application
  role, and the ones that do not say why.** Every suite built on …
```

The statement's text may carry inline emphasis (`*after*`): it does not end the
bold span.

**A bold span holding two S-ids is a reference, not a definition.** These are
things being discussed, and reading one as a definition made `S1` a duplicate of
itself:

```markdown
- **S1–S9** contradict the route as it stands
- **S10 and S11** are browser journeys
```

Measured across the four corpora: exactly 10 of 3 762 parsed statements had
that shape, and all ten were references. They are counted on the gate's
`accepted:` line rather than dropped silently.

Rules: unique inside the file; no holes in the numbering when `refuseGaps` is
on; at least `minStatements` of them.

A bullet that **opens** with an S-id and parses as neither dialect is reported
(`SG09`) rather than dropped — a statement the parser cannot see is worse than a
malformed file, because the gate would then pass a spec with fewer statements
than its author wrote. A bullet that merely mentions an id in prose
(`- S1/S3 assume the City list …`) is prose, and is only read inside the
statements section.

## Acceptance criteria

A markdown table, or `- AC1 → S3, S4` bullets. The first column is the
criterion — a label like `AC1` when there is one, otherwise the ticket's own
prose, which is what three of the four corpora use:

```markdown
| Ticket AC | Assertions | Planned home | Notes |
|---|---|---|---|
| Expected: City list = the seller's country | S1, S3 | apps/web (Sell) | |
| (assignee) Settings uses the same order | S7, S8 | apps/web (Profile) | |
```

**The header row says which column is which.** A title matching
`Assertions` / `Statements` / `S-ids` / `proven by` is the citation column, one
matching `Planned home` / `home` / `where` / `module` / `owner` / `lane` is the
home. Only the citation column is read for ids: an `S75` mentioned in Notes is
not a citation, which it was read as ninety times before this rule existed. A
table whose header names neither role is read by position — every cell after
the first — and the gate says so on its `accepted:` line rather than degrading
in silence.

Inside the citation column:

- `S14–S22` is a **range**, and means every id in it;
- `~~S27~~` is **withdrawn** — struck-through is how a revision retires a
  citation — and is counted, not demanded;
- `ACME-821 S27` or `ACME-821/S27` is **another spec's** statement and is not a
  local citation. Under `citationScope: 'ticket'` a sibling spec of the same
  ticket counts as local; qualified ids everywhere would make all of this
  unnecessary, which is backlog SG-D3.

**Every row must be homed**: it cites a statement, or it declares where its
proof is. A declaration opens with one of `acRowHomeMarkers` — `blocked: Qn`,
`deferred: TD-0014`, `out of scope: <why>` — and that vocabulary is the one the
largest corpus's own gate prints in its failure message. Under
`acRowHome: 'declared'` any non-empty home counts, including a module path; a
row with nothing in either column always fails. A criterion's label is read
from the head of its cell, so `AC 4: classic tokens exactly as before` and
`§6 «move.state …»` are named `AC4` and `§6` rather than `row 11`.

## Open questions

```markdown
- **Q1 — exactly ten, or the first page?**
  - **Answer:** ten (Igor, 2026-10-09).

- **Q2 — who owns the registry?** → **platform**, decided 2026-11-02
```

A question is answered by an `Answer:` / `Decision:` line beneath it, or by an
arrow (`→`, `->`, `⇒`) — followed by text on the same line, which is how the
largest corpus does it, or ending the line with the answer written below it,
which is how another does it.

**A marker with nothing under it is not an answer** (`SG21`). The arrow may end
the line, and the `Answer:` may be a line of its own, as long as the answer is
written beneath it — the test is indentation: the first non-blank line after the
marker is its content when it is indented deeper, and is the next item
otherwise. An arrow or an `Answer:` with nothing after it and nothing under it
read as answered through 0.4.0, and the same question with no arrow at all
failed, so the fake cost one character. The first version of the check read the
marker's line alone and reported every `- **Decision:**` with its decision in a
nested list — ten of them in the largest corpus's history, all wrong.

**An arrow inside the question's own text is not an answer to it** (`SG25`).
`- **Q1 — does `metadata.country` → `order.country` hold?**` read as answered
through 0.4.0, because the arrow is found anywhere on the line — a fake that
costs no characters at all. It is reported only where the bold span wraps the
whole question, so the parser can see that nothing follows it; in the dialect
that bolds the id alone (`- **Q1** does A → B hold?`) nothing marks where the
question ends, and 468 of the 2 715 questions measured are written that way.
Anything after the question is an answer — an arrow and a decision, prose, a
bullet beneath it, an `Answer:` further down — and over the largest corpus's
history all sixteen occurrences of the shape had one.

A criterion's `blocked:` pointer is a citation like any other: it must name a
question the ticket's specs ask (`SG22`), and a question that has been answered
no longer blocks anything the gate can verify (`SG23`, an advisory — "not in
this ticket" is an answer that leaves a criterion correctly blocked).

**A question open at the base and gone at the head is neither answered nor
declared** (`SG24`): where the caller asked about a branch (`--touched`, or
`--base <ref>`), the open questions of the base are read and matched by TICKET,
so a question moved to the ticket's other spec file has moved rather than
vanished.

**Only the configured questions section is read.** One corpus numbers items
`Q5` inside `## Assertions` and keeps a `## Answered questions` section whose
items are answered by being there; reading every `Qn` bullet in the file
reported 57 unanswered questions in it, not one of which was in
`## Open questions`.

An unanswered question must be claimed by at least one acceptance criterion
(`blocked: Q2`). Claimed, it is a note and the spec is approvable. Unclaimed, it
fails: a question nobody can name the cost of is a question that will be
forgotten.

A section whose only content is `- none` is deliberately empty, not unfinished.

## Sections

Titles are configuration, with any-of support, because exactly **one** title is
common to all four corpora (`## Open questions`). The vocabulary each repository
actually uses is in the private inventory, and the keys that express it are in
[presets/](../presets/).

Sections the richest dialect adds are decided in
[docs/gates.md](../docs/gates.md): the per-sentence AC label (`§6`) is ported,
the verbatim quote and the premise check can be *required* but not checked
here, and `## Lights` / the derived test lane belong to the umbrella and the
test adapters.

Rules that read only the configured section — statements, duplicates, malformed
bullets, open questions — do so on purpose. A spec's later sections re-state ids
while discussing them, and a gate that counts those is reporting its own reading
as the corpus's defect.
