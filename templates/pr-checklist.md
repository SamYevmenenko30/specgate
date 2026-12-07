# Pull request

## What changed, and why

<Two or three sentences. The ticket is a link, not an explanation.>

## Gate block

Paste the output of the umbrella command. Not a summary of it — the output.

```
<npm run verify / npx specgate gate-probes / npx specgate spec-gate>
```

## The three claims

- [ ] **There is a spec**, and this branch does not contradict it.
      Statements covered: <S-ids>.
- [ ] **The tests were red before the code**, with the verdict per file
      (assertion-red / crash-red / exempt + why).
- [ ] **No test was bent.** Every changed, deleted or renamed test file carries
      its declaration trailer.

## Prose

- [ ] Every document in this branch that describes the changed behaviour was
      updated **in the same commit** as the behaviour.
- [ ] No prose in this branch says "X is still open" about something this branch
      closes, and no `file:line` reference in it has moved.

## Not done

What is deliberately left, and where it is tracked. A reviewer who finds a gap
you already know about spends their attention on it instead of on the code.
