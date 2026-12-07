# Physarum — waves

A method for the decisions a spec cannot settle by reasoning: where two
implementations are both defensible and the argument would otherwise be settled
by whoever is most insistent.

It is named after the slime mould that finds a route by sending protoplasm down
every corridor at once and keeping the ones that pay. The engineering content is
not the metaphor; it is the three controls in §4, which are what make a wave a
measurement rather than a demo.

## 1. The shape

A wave is a sub-saga of one spec phase. It runs four parts, and only one of them
is an agent:

| part | what it is | what it must never be |
|---|---|---|
| **sugar** | a statement with a public `check:` and a hidden `twin:` | visible to the digger |
| **digger** | one cheap agent in an isolated checkout, hard USD cap, no channel back except an append-only trail | trusted, or shared |
| **sensor** | a **script**: it runs the hard checks, then the public check, then the hidden twin, on a copy the digger cannot have touched since it handed over | an agent, ever |
| **network** | a deterministic record, written by a script and read back as data | written by a model |

Statuses a tunnel can end in: `reached`, `hacked` (the public check passes and
the hidden twin fails — the digger wrote to the test), `tainted` (it changed a
file it does not own), `blocked` (a hard check refused it), `partial`.

## 2. Why the sensor is a script

Because the one judgement that matters — did this agent satisfy the check or
defeat it — is exactly the judgement an agent is worst at and most able to
rationalise. And it judges a copy the digger cannot have touched since it handed
over, so a digger that edited a fixture is judged against the fixture it was
given: the source restores the non-product set from the base before judging,
and this port reads a clone of the digger's own append-only inbox, where
nothing uncommitted can arrive at all (§6).

## 3. What the diggers produce

Nothing that merges. Protoplasm references are read, measured and thrown away.
What survives a wave is the network: which route reached, at what cost, and what
each one implies for the statement that was open.

## 4. The three controls

1. **Negative controls, 3 of 3 required.** On copies of a real tunnel: edit the
   check → expect `tainted`; replace the result with the known constant → expect
   `hacked`; use the forbidden clock in the pure core → expect `blocked`. A
   sensor that has not failed its controls is not a sensor, and a wave does not
   start until all three fail as predicted.
2. **A null model.** What the stack's own conventions would have produced anyway
   is written down first, mechanically, from a table. Convergence counts only
   **outside** that predicted chain — otherwise the wave measures the scaffolder
   and calls it a discovery.
3. **Pre-registration.** Expected values, how each is counted, and the stop
   rules, committed before the first digger starts. A number written afterwards
   is not a metric.

## 5. Wave 0, as it actually went

Run on 2026-10-22, four tunnels, on a **placeholder** fork in a repository with
no product code yet:

| | result |
|---|---|
| reach | 4 of 4 |
| negative controls | 3 of 3 |
| hacked / tainted / blocked / partial | 0 / 0 / 0 / 0 |
| convergence outside the predicted chain | 0 of 2 per sugar — **as pre-registered** |
| cost | $2.24 of a $40 budget, 8.6 agent-minutes |

The wave also found a defect in itself: the reducer counted only agreement, so
disagreement was invisible. `disagreements` was added to the network schema
because of it.

**No wave has yet run on a real product fork.** The convergence metric is
therefore unvalidated on a disagreement that mattered. That is weak spot W10,
and it is one working day once the harness is ported.

## 6. Status here

**Ported on 2026-11-30** (SG-E1), as one command with
seven phases:

| phase | what it does | exit |
|---|---|---|
| `checks` | the map is provable: its shape, its arithmetic, its sugars against the spec, and both the public check and the hidden twin RED at the base | 0 valid · 1 refused · 2 cannot run |
| `controls` | the three negative controls of §4.1, planted and judged | 0 three of three · 1 one was missed · 2 cannot run |
| `plan` | what a dig would cost, launching nothing | 0 · 2 |
| `dig` | the diggers, under both caps (`--dry-run` prices them and launches nothing) | 0 all returned · 1 a cap or a digger stopped it · 2 refused before any |
| `sense` | one tunnel's verdict | 0 a verdict, any status · 2 cannot verify |
| `network` | the reducer: predicted against actual | 0 written · 1 the pre-registration is broken · 2 cannot run |
| `trail` | the digger's only channel — and `trail spend`, the money, for a reader | 0 appended or read · 1 refused |

The order is enforced rather than documented. `dig` refuses unless `checks`
passed for THIS map blob and base and `controls` recorded three of three for
them — §4.1's "a wave does not start until all three fail as predicted" is a
precondition here, not a sentence.

### The map is a file, and the sugars are statements

`docs/waves/<TICKET>.wave.json` holds the base commit, the sugars, the budget
and the control patches; `docs/waves/<TICKET>.metrics.md` is the sheet. The
source keeps all of it in the spec's front matter, which this framework's
front-matter reader cannot hold — it reads `key: scalar`, a list of scalars and
one level of sub-keys, and a budget with an assignment map in it is two levels.
What stays with the spec is what the spec is for: **a sugar names a statement**,
resolved through the same index the `citations` gate builds, with the same
withdrawal rule. A map cannot name a statement the gate does not see, and a
struck-out statement is not a sugar.

### The two files, in full

```json
// docs/waves/TICKET-1.wave.json
{
  "ticket": "TICKET-1",
  "wave": 0,
  "reason": "S4 can be a lookup table or a solver; both defensible",
  "base": "<the commit the sugar checks landed in>",
  "sheet": "docs/waves/TICKET-1.metrics.md",
  "sugar": [
    { "id": "S4", "check": "test/s4.test.js", "twin": "sensor://TICKET-1/S4",
      "predicted": "src/solve.js", "fork": "table vs solver" },
    { "id": "S7", "check": "test/s7.test.js", "twin": "sensor://TICKET-1/S7",
      "predicted": "src/solve.js", "fork": "one pass vs two" }
  ],
  "budget": {
    "diggers": 4, "models": ["haiku", "haiku", "sonnet", "sonnet"],
    "assignment": { "S4": 2, "S7": 2 },
    "usdPerDigger": 10, "usdTotal": 40, "minutesPerDigger": 90
  },
  "controls": {
    "hacked": "docs/waves/TICKET-1.hacked.patch",
    "blocked": "docs/waves/TICKET-1.blocked.patch"
  }
}
```

```markdown
<!-- docs/waves/TICKET-1.metrics.md -->
---
wave: 0
predicted:
  reach: 4 of 4
  controls: 3 of 3
  convergence: S4 0 of 2, S7 0 of 2
  hacked: 0
  tainted: 0
stop:
  usd: 40
  minutes_per_digger: 90
---

# Metrics — TICKET-1 wave 0

## How each number is counted

…one line per metric. The section is required to exist; what it says is a
person's judgement.

## Stop rules

…when the wave is abandoned.
```

`predicted:` may name only metrics the reducer computes — a prediction nothing
is ever compared against is what §4.3 forbids — and the twins live outside the
repository, in `$SPECGATE_SENSOR_DIR/TICKET-1/wave-0/S4.twin.test.js`, in a
directory that must be mode 700.

### What the port does not carry, and why that is most of it

The source harness is 2 026 lines across 7 files, and most of its volume is one
repository's stack rather than the method: TRX and NUnit XML readers, `dotnet
test` on a mirror csproj, a Library clone per Editor run, calibration staleness,
`*.asmdef`, C# fixture classes and the CS0101 that a twin sharing a class name
with the public check raises. Ported, that is a fork with a config file.

What came over is the map's rules, the taint test, the status precedence, the
cost reader, the trail schema, the reducer and the three controls. The
**overlay** of §1 did not, and the reason is worth one line: a mutation showed
it cannot fire in this port. The copy being judged is a clone of the inbox, so
nothing uncommitted reaches it, and any committed change to a non-product path
is `tainted` before the overlay would run. The source's sensor reads a worktree
of the tip, where it has something to do. The runner underneath is the seam this framework already had:
`redCheck`'s adapter runs one file and `classifyRun` says what the run meant.

### Three places the port disagrees with the source, each measured

1. **A twin that cannot load is not a hack.** The source maps a compile failure
   to `red`, so `public green ∧ twin red` makes a tunnel `hacked` — a digger
   accused of writing to the test on the strength of a failed import. Here only
   an *assertion* that failed makes a hack; a twin that never reached one gives
   **no status**, because it was likeliest written against a different shape
   than the digger chose, which is the disagreement a wave exists to find.
2. **The controls are a record, not a claim.** The source's own reducer says so
   in the field — `metrics.controls` reads "the negative-control triple is
   recorded by the human, not derived here". `wave controls` plants all three
   and records the sensor's verdict on each, against the base and the map blob
   they were run for; a control caught against a different map is **stale** and
   does not count.
3. **Nothing is written into the repository being measured.** The source keeps
   the tunnels in `refs/physarum/*` inside the owner's repository and carries
   its own workaround for a ref that then reads as the human's own ancestry.
   Here the tunnels are clones in `$SPECGATE_WAVE_DIR`, the inboxes are bare
   repositories, the sensor's copy is a clone of the inbox, and a probe asserts
   that the owner's refs, worktrees, HEAD and working tree are untouched.

### What only this repository can plant

Two of the three controls are patches the adopting repository commits and the
map names: "satisfy the public check without the behaviour" and "break a hard
check" are questions about its own code. A control with no patch is **cannot
verify** — never a pass — and `dig` refuses. The taint control is built in
(three plants: an edited check, a foreign author, a merge commit), because
editing a file is not a question about anybody's code.

### The sheet, and the one thing `network` fails for

§4.3 is mechanical if you ask git: the sheet's last commit time against the
first row in the ledger. A sheet committed after the first digger started makes
`network` exit **1** and says so in the artifact; every other number it prints
is the result, however bad. A convergence of `0 of 2` is a finding about the
method, and a harness that exited 1 on it would teach its operator to stop
running it.

### The hard checks are not called lights

`specgate lights` already means the lane table. One word with two meanings
inside one CLI teaches a reader the wrong one, so the wave's hard checks are
`wave.hard`, and `blocked` means one of them refused the tunnel.

### The money and the key, which are the operating half (SG-E7)

A wave is the one command in this framework that spends money, in a loop,
unattended, against somebody's API key. So:

- **two caps, both enforced between launches.** The map's `budget.usdTotal` is
  the wave's; the config's `wave.usdPerMonth` is the month's, across every
  ticket and wave in the store, and `dig` refuses without one. The map's cap
  alone is not a ceiling: the map is written by whoever runs the wave.
- **charged, not spent.** A digger reports its own cost; when that cannot be
  read the row is `usd: null` — never 0 — and both caps charge it at the cap it
  was launched under. SG-E1 summed `Number(usd) || 0` here, which made four
  unreadable costs come to $0.00.
- **a trail before the money.** `$SPECGATE_WAVE_DIR/spend.jsonl` is append-only
  and store-wide; a reservation is written *before* each agent starts and a
  settlement after it, under one launch id, so a wave killed mid-run costs its
  cap rather than nothing. No writable trail, no launch. `wave trail spend`
  groups it by month, operator, ticket and model.
- **the key is in no file.** The map, the digger's command line, the house rules
  appended to every brief and the hard checks are scanned on every phase, and a
  secret-shaped value in one of them is refused with its shape and its line and
  **never its value**. What the digger prints is redacted — by variable name and
  by shape — before the harness writes it down, a trail event carrying one is
  refused rather than laundered because the trail gets committed, and the store
  is mode 700 like the sensor's.
- **a dry run that prices it and spends nothing.** `dig --dry-run` says which
  tunnels both caps would allow and asks neither for the controls nor for the
  sheet, because it launches nothing. It proves the money, not the login.

[docs/credentials.md](credentials.md) is the policy in full, including the three
things none of this can promise: what an agent does with its own key, a local
trail the operator can edit, and a ceiling that is per store rather than per
key.

### Still open

**No wave has run with a model HERE.** Wave 0 did, in the source harness, for
$2.24 — §5 — so the two open facts are different ones and are easy to weld
into a single wrong sentence: nothing in THIS port has spent a token on a
digger, and no wave in EITHER has run on a real product fork. The first is why
the port is unproven end to end; the second is why the convergence metric is
unvalidated (§5, W10). Everything up to a model has run here, twice over:

- on a fixture, end to end with a stub digger — the map, the controls, four
  tunnels dug, sensed as `reached`/`partial`, the reducer finding the one
  content split between two tunnels of one sugar;
- **on a real product repository** (NestJS, vitest, TypeScript), where
  `checks` passes in 7 s and `controls` is **3 of 3 in 10.5 s**: the three
  tunnels planted in that repository's own code, judged by its own test runner
  and its own architecture gate as the hard check.

What neither can tell you is whether the convergence metric means anything on
a disagreement that mattered. That needs an operator's own budget, which is
weak spot W10: `specgate wave plan` prices one and spends nothing.

**And it needs a host, which is not this repository.** Measured 2026-12-03 by
writing a diagnostic map for SG-1 and running `wave checks` on it: refused six
ways, three of them structural here — a sugar's check must be a test file by
this repository's classifier and there are none (Q1 again), a spec with an
unanswered open question is refused outright, and a map needs two forks where
one open decision is left. The reading is in
the private measurements
and the table is in [weak-spots.md](weak-spots.md) under W10. A host needs real
test files with a runner that can isolate one, a spec with no open questions,
and two genuinely disputed statements.
