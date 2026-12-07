---
id: TICKET-1
kind: feature
owner: 
ticket: 
---

## Context

Two or three sentences: what is true today, and what the ticket wants to be
true instead. No solution here.

## Statements

Each statement is one thing a test can fail. Numbered, unique inside this file,
no holes. If you cannot imagine the assertion, the statement is not hardened
yet — split it or sharpen it.

- **S1 — <TODO: the system does X when Y>**
- **S2 — <TODO: and refuses Z, naming the reason>**

## Acceptance criteria

The ticket's own criteria, mapped onto the statements above. A criterion with no
statement is either out of scope or an unhardened one; a criterion waiting on a
decision declares what blocks it.

| criterion | statements |
|---|---|
| AC1 | S1 |
| AC2 | blocked: Q1 |

## Open questions

A question with an answer is a decision; a question without one blocks whatever
it is declared to block. Nobody but the person who owns the decision writes the
answer.

- **Q1 — <TODO: the thing you cannot decide alone>**

## Out of scope

What a reader would reasonably expect to be here and is not, so a reviewer does
not find it missing and call it a defect.
