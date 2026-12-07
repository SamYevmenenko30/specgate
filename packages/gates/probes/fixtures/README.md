# Reader fixtures — real output, and where each one came from

A reader with no fixture is a parser nobody has tested against real output.
Every file here was produced by **running the real tool**, on 2026-11-26, and
none of it was written by hand — that is the point, and it is the one thing
about a fixture corpus that cannot be faked after the fact.

The project they were run against is three cases in one file, deliberately one
of each kind, so every reader has something to disagree about:

```js
describe('sum', () => {
  it('S1 adds two numbers', () => { expect(1 + 2).toBe(3); });   // passes
  it('S2 fails on purpose', () => { expect(2 + 2).toBe(5); });   // fails
  it.skip('S3 is skipped', () => {});                            // skipped
});
```

| fixture | tool | command |
|---|---|---|
| `tap.txt` | `node --test` (Node 22.19.0) | `node --test tap.test.mjs` |
| `vitest-json.json` | vitest | `vitest run --reporter=json` |
| `jest-json.json` | jest 30.5.2 | `jest --json --ci` |
| `junit.xml` | vitest | `vitest run --reporter=junit` |
| `tsc.log` | TypeScript 5.9.3 | `tsc --noEmit --pretty false bad.ts` |
| `eslint-json.json` | eslint | `eslint -f json` with two rules |

The runners were the ones installed in the measured repositories, invoked
against the scratch project above rather than against those repositories — so
the fixtures carry this framework's own test names and none of anybody else's
code.

## What was redacted, and why that is a rule

Output from a real run carries the environment it ran in. Before committing:

- **the machine's hostname** — JUnit XML puts it in a `hostname=` attribute;
- **absolute paths**, which carried the user's home directory and a session id;
- nothing else: timestamps and durations stay, because they are part of what
  makes these real.

A fixture is committed and may go public, so capturing one is also a privacy
step. The scrub is deterministic and was checked for leaks by searching the
result for the username, the hostname and the temp root.

## Why four formats for three cases

Every reader normalises to `{tests: 3, passed: 1, failed: 1, skipped: 1}` —
four formats, three tools, one shape. A probe asserts that agreement, which is
what "the same normalised shape" means in practice rather than in a type.

The one honest difference: **TAP reports four cases where the others report
three**, because `node --test` emits the enclosing `describe` as a testcase of
its own. The counters agree; the case lists do not. `depth` on each case is how
a caller tells a leaf from its wrapper, and a probe holds that too — a reader
that quietly dropped the wrapper would be inventing a shape the runner did not
report.
