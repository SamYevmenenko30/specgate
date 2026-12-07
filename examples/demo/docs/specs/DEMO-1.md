---
id: DEMO-1
kind: feature
owner: sam
ticket: DEMO-1
---

## Context

A repository adopting this framework has no spec to point the gate at, so the
first run of `specgate spec-gate` has nothing to say. This spec is that first
file: it exists to be read by the gate, and it is written so that every rule the
gate enforces is visible in one page.

## Statements

- **S1 — a spec file's name and its front-matter `id` are the same string**
- **S2 — every statement id is unique inside its own file**
- **S3 — the numbering has no holes, so a deleted statement is visible**
- **S4 — an unanswered question either has an answer or declares what it blocks**
- **S5 — every acceptance criterion names a statement or declares itself blocked**

## Acceptance criteria

| criterion | statements |
|---|---|
| AC1 | S1, S2, S3 |
| AC2 | S4 |
| AC3 | S5 |
| AC4 | blocked: Q1 |

## Open questions

- **Q1 — does a repository want statement ids unique across all specs, or only inside one file?**

  Both are supported (`idScope`), and the choice is a real one: a test that cites
  a bare `S4` is ambiguous under `per-spec`. AC4 is the criterion that waits on
  it, so the gate reports the hole as a note and does not block the spec.

## Out of scope

The other eight gates. This repository carries one of them so far; see
the private inventory for the rest and the private backlog for the order they arrive in.
