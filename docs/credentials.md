# Credentials and the budget — who pays, who holds the key, who can read the bill

Every gate in this framework reads files and exits. **One command spends
money**: `specgate wave dig` starts an agent, in a loop, unattended, against an
API key that belongs to somebody. One recorded wave cost $2.24 against a $40
cap, which is fine until twelve of them run on a Friday.

So this page is the policy, and most of it is machine-checked. Where it is not,
it says so — a promise with nothing enforcing it is the thing
[`docs/weak-spots.md`](weak-spots.md) exists to list.

---

## 1. The key

### Where it lives

**In the environment of the person or runner that starts the wave, and nowhere
else.** The digger's own CLI reads it from there; see
[`docs/adapters.md`](adapters.md) §7 for the adapter contract.

Never in:

- `specgate.config.mjs` — `wave.digger.run`, `wave.briefExtra` and
  `wave.hard[].run` are scanned on **every** phase, and a secret-shaped value
  in one of them is **WV21**, refused before anything is created;
- the map (`docs/waves/<TICKET>.wave.json`) — scanned as text, before it is
  parsed, for the same refusal;
- `wave.secretEnv`, which holds variable **names** and is validated to refuse
  anything that is not one;
- a **trail event**: a digger writing a credential into a `claim` or a `detail`
  is refused (WV21) rather than redacted, because the trail is read by the
  reducer and ends up in a committed artifact;
- the wave store, the spend trail or a tunnel: the harness writes none of them
  there, and `git clone --shared` means a tunnel can read the owner's objects.

The refusal names the shape, the file and the line, and **masks the value** —
four characters and a length. A refusal that quoted the key would copy it into
the log of every run that tripped over it, which is a worse place than the file
it was found in. Deleting the line does not undo a commit: rotate it.

### Who owns it

The framework cannot know, so the adopting repository writes it down here. One
row, filled in before the first wave:

| | |
|---|---|
| the key's owner | *a named person, not a team alias — the one who can rotate it* |
| where it is stored | *the secret store it comes from: 1Password, Vault, the CI secret* |
| what it may be used for | *this framework's waves, or also other things?* |
| how it reaches a wave | *exported by the operator's shell, or injected by the runner* |
| its own cap at the provider | *the spend limit on the key itself, which is the only ceiling this framework does not enforce* |
| rotated on | *a date* |

**In this repository**: there is no key. No wave has ever run with a model
(weak spot [W10](weak-spots.md)), the shipped `claude` digger carries
`verified: null`, and every probe runs a stub. The row above is a form, not a
record.

### What the harness does with it

It hands the whole environment to the digger's process, because that is how a
CLI reads its own credential, and it does three things of its own:

1. **Takes it out of what it writes.** Every run log and every finding about a
   run passes through a redaction with two mechanisms (a trail event is
   *refused* instead, because it gets committed): the **values** of the
   secret-named variables this machine has (`SECRET_NAMES` plus
   `wave.secretEnv`), and the **shapes** of a key regardless of name. Each
   catches what the other cannot — `env` printed by a digger has the names, a
   key pasted into a config file has none. The marker that replaces it names
   the variable or the shape, so a reader knows which credential to rotate.
2. **Keeps the store private.** `SPECGATE_WAVE_DIR` must be mode **700**, like
   `SPECGATE_SENSOR_DIR` before it: what lands there is a digger's console
   output and the spend trail.
3. **Never puts it in the brief.** The brief is the statement, the check, the
   hard checks and the trail command. A digger needs no credential from us.

### What it cannot promise

- **What the agent does with its own key.** A digger that posts it somewhere is
  outside anything here. The adapter's `cannot` list says as much.
- **The provider's own logs.** Prompts and costs live in the vendor's account,
  under the vendor's retention.
- **A digger's own files.** Redaction covers what the harness writes. A tunnel
  is a clone the digger can write to freely, and the taint test is what reads
  it afterwards.

---

## 2. The money

### Two caps, and what each one actually stops

| cap | where it is written | what enforces it |
|---|---|---|
| per digger | the map's `budget.usdPerDigger` | **the agent**, through `{usd}` in its command line. Nothing here can stop a process mid-sentence; the harness kills it at `budget.minutesPerDigger`. A digger whose command line does not name `{usd}` is never told its cap, and the harness says so on every run. |
| per wave | the map's `budget.usdTotal` | the harness, between launches: the wave's charge is summed from the trail before each digger and the loop stops when the next one could cross it (**WV16**). |
| per month | the config's `wave.usdPerMonth` | the harness, between launches, across **every ticket and wave in the store** (**WV20**). `dig` refuses with no ceiling configured. |

The per-month ceiling lives in the committed config and not in the map,
because the map is written by whoever runs the wave: twelve waves on a Friday
are twelve per-wave caps and no ceiling at all. Raising it is a diff somebody
reviews.

### Charged, not spent

A digger reports its own cost. When that report cannot be read, the row says
`usd: null` — never `0` — and the caps charge it **at the cap it was launched
under**. SG-E1 summed `Number(usd) || 0` here, and four diggers whose cost
nobody could read came to $0.00: a cap an unreadable cost walks through is a
label. A row with neither a cost nor a cap can be charged at nothing, so the
next wave **refuses** (WV20) rather than reading the month as cheap.

### The dry run

```bash
specgate wave dig <TICKET> --dry-run
```

Prices every tunnel against both caps, says which ones the caps would allow,
and **launches nothing, clones nothing and writes no row**. It asks neither for
the controls nor for the metric sheet — it is the phase that is safe while
deciding whether to run a wave at all — and it therefore proves the money and
not the login. `specgate wave plan <TICKET>` is the same arithmetic without the
command lines.

---

## 3. The trail

`$SPECGATE_WAVE_DIR/spend.jsonl`, one file for the whole store, append-only.
Every launch writes **twice**:

```json
{"t":"…","id":"TICKET-1-w0-T1-m8x1a2bc","ticket":"TICKET-1","wave":0,"tunnel":"T1","target":"S4","model":"haiku","digger":"claude","cap":10,"operator":"sam@example.invalid","usd":null,"minutes":null,"status":"launched"}
{"t":"…","id":"TICKET-1-w0-T1-m8x1a2bc","ticket":"TICKET-1","wave":0,"tunnel":"T1","target":"S4","model":"haiku","digger":"claude","cap":10,"operator":"sam@example.invalid","usd":2.24,"minutes":41,"status":"done"}
```

- The **reservation** is appended before the agent starts, so a wave killed
  mid-run costs its cap rather than nothing: the settlement never arrives, the
  row stays `launched`, and the charge is the cap.
- The **settlement** is a new row with the same `id`; nothing is ever rewritten,
  and the last row for an id wins. The `id` is unique per **launch**, not per
  tunnel — digging T1 twice must not make the first launch disappear.
- `operator` is the git identity of whoever ran it, falling back to the shell
  user, falling back to `unknown`.
- **No row, no launch**: if the trail cannot be appended to, `dig` refuses
  (**WV22**) before anything starts. An audit gap exactly where the money is.

The per-ticket `ledger.jsonl` beside it is the reducer's source for one
tunnel's cost. When the two disagree, **the money is judged by the trail**.

### Reading it

```bash
specgate wave trail spend                      # every month on record
specgate wave trail spend --month 2026-12      # one month
specgate wave trail spend --json               # the same, as data
```

Grouped by month, by operator, by ticket and by model, each row carrying the
money that was **reported**, the money **charged**, and how many runs' costs
could not be read. It needs no ticket, appends nothing, and launches nothing.

### What the trail cannot promise

- **It is a local file.** Whoever runs waves can edit it, and a wave run with a
  different `SPECGATE_WAVE_DIR` has a different month. The ceiling here is a
  ceiling on *this store*; the only ceiling nobody in the repository can raise
  is the spend limit on the key itself, at the provider. Set that too.
- **Retention is the operator's.** The harness refuses to launch without a
  writable trail and never deletes a row; keeping the file beyond the laptop it
  is on is a backup, not a feature of this framework.
- **It records launches, not prompts.** What a digger was asked is the brief in
  `runs/`, and what it did is its commits in its own inbox.
