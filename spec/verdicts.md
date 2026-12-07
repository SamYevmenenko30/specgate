# Verdicts, exit codes and declarations

The vocabulary every gate shares. Changing any of it is a gate change.

## Exit codes

| code | meaning | who must act |
|---|---|---|
| 0 | pass | nobody |
| 1 | fail — the gate found what it exists to find | the author |
| 2 | **could not run** — the gate did not reach a verdict | whoever owns the gate |

Two is never folded into one, and never into zero. A gate that could not run
must not read like a gate that passed; that is how three gates in one repository
stayed dead for weeks while their rows stayed in the table.

## Finding levels

Every finding carries a level, and **the exit code comes from the levels, never
from the count** — nine gates derived it from `findings.length` until 2026-12-01,
which made a finding that does not fail impossible to express.

| level | prints | fails the gate | what it is |
|---|---|---|---|
| `fail` | `✗` | yes | the thing the gate exists to find |
| `note` | `!` | **no** | printed and counted. Either an advisory, or a check that becomes a failure in a named version |
| `cannot-run` | `✗ … CANNOT RUN` | exit 2 | a statement about the RUN, not about a rule |
| `survivor` | gate-specific | `mutants` decides | a mutant that lived — a verdict of its own |

`warn` was the old word for `note` and is normalised to it: one word for one
thing. A renderer or a counter asks `NOTE_LEVELS`, never a word — measured, by
leaving one comparison behind, which printed two notes as failures beside an
exit 0.

**Which codes are notes is data, not a judgement call**: one row per code in
[`packages/core/rules.json`](../packages/core/rules.json), and the level is
computed from the version it arrived in and the version it hardens in against
the running version. A repository can make a note bite early
(`rules: { harden: ['CODE'] }`); nothing can soften a failure. The policy, and
what a major, a minor and a patch may do to a build that was green, is
[docs/releasing.md](../docs/releasing.md).

## red-check verdicts

| verdict | what happened | counts as proof |
|---|---|---|
| **assertion-red** | the test ran at the merge base and an assertion failed | yes |
| **crash-red** | the test died before asserting | only that the code is absent |
| **cannot verify** | the harness could not run it | no — fail closed |

`expect(1).toBe(1)` in a new file is assertion-red. The gate proves the test
failed before the code existed; it does not prove the test is about the right
thing (weak spot W1).

Every verdict also carries **why**, because "red" is not one thing:

| cause | means | verdict |
|---|---|---|
| `assertion` | an assertion failed | **assertion-red** |
| `import` | a module the file imports is absent at the base | crash-red |
| `symbol` | the module **resolved** and a named thing inside it did not | crash-red, refused by name: the Given could have been built |
| `fixture` | the absent path is the file's own support or snapshot | crash-red, and it says nothing about the subject |
| `harness` | a **hook** failed — `beforeEach`, `beforeAll`, a setup file | **cannot verify**: a setup that cannot run is a broken harness |
| `environment` | a service was not reachable | cannot verify |
| `collection` | no test ran — read from the run's own report where there is one | cannot verify |
| `timeout`, `spawn` | the command did not finish, or did not start | cannot verify |
| `invocation` | the run promised a report and produced none — the runner failed before the file was loaded | cannot verify |
| `prepare` | the adapter's `prepare` could not ready the base worktree | cannot verify, for **every** file |
| `unreadable` | it exited non-zero and named no error class the gate knows | cannot verify |

The order they are consulted in is a rule, not a setting. Of everything that
reads the run's error text, `harness` comes first: measured on `node --test`, a
hook throwing `relation "orders" does not exist` prints that error next to
`failureType: 'hookFailed'`, and a classifier that reads the error text first
calls it a legitimate crash-red. `import` comes
before anything that reads assertion text, because a runner echoes the failing
line and `toBe(…)` appears in a crash's output too.

And `collection` consults the run's **machine-readable report** before any
pattern, where the output is a format a reader knows (TAP, jest/vitest JSON,
JUnit XML). A report that counts tests **overrules** a text match claiming none
ran, and the disagreement is printed rather than resolved silently: either could
be the lie.

Ahead of all of it sit the three that are not about the code at all. `spawn` and
`timeout` describe the process; `invocation` describes **the gate's own command**
(SG-B3), and it is consulted before anything that reads the error text —
`harness` included, which is why that rule is stated above as first among the
text-reading causes rather than first outright. When an adapter declares which report its invocation produces, a run
that produced none never reached the file, so no verdict about the file is
available. MEASURED on two real runners, both of them a false proof:

| invocation | exit | read as | truth |
|---|---|---|---|
| `vitest run <f> --reporter=basic` — removed in vitest 3 | 1 | crash-red, cause `crash` | the file was never loaded |
| `node --test --test-reporter=nope <f>` | 7 | crash-red, cause **`import`** | the *reporter* is missing, not an import |

The second one blames the test file's own import. An author reads that, writes
`crash-red-accepted:` and ships, having measured nothing. An adapter with
`reads: null` keeps the exit-code-only path, which is what a bare
`redCheck.run` has always been and stays the adoptable default.

Putting `invocation` ahead of `harness` costs nothing, and that was measured
rather than assumed: a **real** failing `beforeEach` still emits a readable TAP
report, so the promise is kept, rule 3 stands aside and the verdict is
`harness` with its own words. A probe holds that pair, because the two rules
would otherwise be one reordering away from calling every broken setup an
invocation fault.

Two declarations, and they answer different questions:

| trailer | means |
|---|---|
| `red-check-exempt: <file> — <why>` | the file is **green** at the base and that is defensible: its subject is somewhere the base run cannot see. A reviewer has to check it |
| `crash-red-accepted: <file> — <why>` | the file is **crash-red** and no assertion is reachable at the base. Per FILE |

The second one exists because crash-red is not proof on its own: it says the
file cannot import the branch, and a test asserting nothing clears that bar as
soon as it imports something new. The rule is per file, never in aggregate — as
an aggregate, one assertion-red file switched it off for every crash-red
sibling, and a review drove exactly that through with a deliberately broken
implementation and a file-existence assertion as the licence.

Both are refused when their reason is not a sentence, and when they name a file
this branch did not add.

## test-guard declarations

A commit trailer, one per changed test file:

| trailer | means | answers |
|---|---|---|
| `spec-conflict: <S-id> — <why>` | the implementation phase believes a statement is wrong. **Nothing is edited.** Somebody decides. | a change or a deletion |
| `spec-change: <file> — <why>` | the spec changed, so the test changed with it | a change or a deletion |
| `test-fix: <file> — <why>` | the test was wrong about something the spec did not say | a change |
| `test-removed: <file> — <why>` | the test file was deleted | a deletion only |

Four shapes are guarded, because each was walked past a gate that knew only the
first: a modified file, a file added and then bent, a **deleted** file, and a
file **renamed and edited** in one commit. A committed `.only`, `.skip` or
`.todo` is refused with no declaration available.

Which trailer answers which shape is in the third column and is config, not
convention (`testGuard.changeTrailers` and `testGuard.deletionTrailers`). The
split matters: "the test was wrong about a detail" is not an answer to a test
that is **gone**, and a gate that accepted it there would let the easiest move
of all through under the mildest word available.

A declaration **begins its own line**, git-trailer style, and names **one**
file. Quoted, indented or inside a sentence it is prose about the mechanism and
waives nothing — otherwise "we should NOT use `spec-change: foo.spec.ts`" would
waive `foo.spec.ts`. A token matching more than one changed file waives neither.
Both near-misses are reported rather than ignored: the author who believes they
declared something is the one person a silent gate hurts most.

## Probe verdicts

A probe asserts an exit code **and** the gate's own text. A probe that reads
only the exit code cannot tell a working gate from one that died on an
unresolved import. Every probe set carries a **baseline**: an unmodified tree
that must pass. A gate that fails everything passes a probe set made only of
planted defects.
