# Versioning, releasing, and what an upgrade costs you

A gate framework's version number is an unusual promise. Nothing here exports an
API anybody calls — what it exports is **verdicts**, so the question an adopter
actually has is not "did the signature change" but **"will this release turn my
green build red?"** That is what the numbers below mean, and
[`specgate release-check`](../packages/gates/release-check.mjs) is what reads
them back.

## The one rule

> **A minor or patch release may not turn a passing repository red.**

Everything else in this file is machinery for keeping that true.

| bump | may | may not |
|---|---|---|
| **patch** `0.3.0 → 0.3.1` | fix a crash, fix a message, turn a `CANNOT RUN` into a real answer, make a gate faster | change any verdict from pass to fail — including by fixing a check that was silently broken |
| **minor** `0.3.0 → 0.4.0` | add a gate, add a check, add a config key, add a flag, **harden a rule that has been a note since at least the previous minor** | fail a check that was not already printing as a note |
| **major** `0.3.0 → 1.0.0` | remove or rename a command, a config key or a code; change what an exit code means; harden anything | — |

Two consequences that catch people out, and both have bitten here:

- **A bug fix in a check is usually a minor, not a patch.** A check that was
  quietly matching nothing and starts matching is a tightening from the
  adopter's side, however much it looks like a fix from ours.
  SG-A8 is the recorded case: three of this framework's
  own probe-set checks were too weak, and the sharpened version immediately
  found a real offender the weak one had been passing.
- **Removing a config key is a major**, even a key that is obsolete. Measured on
  this very card: `architecture.declaredUnused` became redundant the day the
  rule ledger existed, and it is still there, aliased to
  `rules: { harden: ['AC04'] }`, because it shipped.

## The deprecation rule

> **A check that becomes a failure ships as a note for one minor version first.**

Not out of politeness — because **a new check's first version is usually
wrong**, and the note period is when you find that out. Measured on 2026-12-01,
writing one candidate check (markdown links to a heading that does not exist)
against five repositories:

| round | what it reported | what was actually wrong |
|---|---|---|
| 1 | **24 110 broken anchors** | it followed links into other sessions' worktrees, read `#L84` line anchors as headings, and scanned non-markdown targets |
| 2 | 40 | `#L136` is a line anchor GitHub resolves for any file, markdown included |
| 3 | **0** | nothing. 35 anchors into markdown in five repositories, every one of them correct |

A check shipped from round 1 would have failed one repository 24 110 times. The
honest conclusion was not to ship it at all (`docs-links` says so, with these
numbers), and the general lesson is the rule above: **the first release of a
check is a measurement, not a verdict.**

## The ledger

[`packages/core/rules.json`](../packages/core/rules.json) carries one row per
code every gate here can print:

```json
{ "code": "CT04", "gate": "citations", "since": "0.3.0", "hardens": "0.4.0", "why": "…" }
```

- **`since`** — the first version a consumer could *get* this code in. Not the
  version in the manifest when it was written: a commit written the day after
  0.3.0 ships reaches people in 0.4.0. `release-check --write` measures it from
  the first tag containing the introducing commit, and `RL07` refuses a `since`
  that names a version nobody could install.
- **`hardens`** — the version at which the ledger stops exempting it.
  `=== since` means no exemption; a later version means it prints as a **note**
  until then; `null` is an advisory with no schedule.
- **The level is never stored.** It is computed from those two against the
  running version, so a note cannot sit in the ledger a year after the release
  that was supposed to promote it. The deprecation happens by arithmetic, on
  the day the version changes, with no code edit to forget.

`hardens` is deliberately not "the version at which it fails your build",
because a gate's own config can still soften a code of its own, and a
repository's committed setting beats the schedule. Five keys in three gates do
that today — `citations.orphans`, `citations.presence`, `citations.ownership`,
`architecture.declaredUnused` and `mutants.failOnSurvivor` — and for three of
the five the soft form is the **shipped default**, which is the adoptable tier
rather than a concession. What the ledger promises is the **version-based**
half: the half an upgrade changes under you.

What `release-check` refuses, as arithmetic rather than as a review habit:

| | |
|---|---|
| `RL08` | a note that hardens in the same minor series it arrived in, or on a patch |
| `RL10` | a check added to a gate that had already shipped, going straight to a failure |
| `RL06` | a code a gate can print with no row — or a row no gate can print |
| `RL09` | a rule that starts failing in this version and is not named in its changelog entry |

## Taking an upgrade

1. **Read the entry** in [CHANGELOG.md](../CHANGELOG.md). Every rule that starts
   failing in that version is named there; `RL09` is what makes that true rather
   than customary.
2. **Price it before you take it.** A note is a note *because* you are supposed
   to find out what it costs while it is still only printing:

   ```js
   // specgate.config.mjs
   rules: { harden: ['CT04'] },
   ```

   That makes the rule fail **today**, on your repository, at the version you
   are already running. If it is quiet, the upgrade is free. If it is not, you
   have until the version in `hardens`.
3. **Measure the whole thing** if you are adopting rather than upgrading:
   `node tools/adoption-dashboard.mjs --repo <dir>` reports what a repository
   would cost — specs, statements, findings, gates usable — without running a
   single gate in its CI. See [adoption.md](adoption.md).
4. There is deliberately **no key that softens a rule into a note.**
   `rules.harden` goes one way. The five per-gate knobs above are a different
   thing: each belongs to one gate, each is documented by that gate, and each is
   in your committed config where a reviewer can see it. One switch that could
   silence any code in any gate is not, and does not exist.

## Cutting a release

The ordering is forced by the one thing a tag cannot do, which is name a commit
that does not exist yet:

1. Write the entry as `## <version> — unreleased` and bump the manifest.
   `release-check` exempts **only the newest** entry from needing a tag, which
   is why that exemption is not a loophole: every other entry needs one.
2. `specgate release-check --write` if any code was added — it files the new
   rows and measures their `since`.
3. `specgate ready`, then commit.
4. `git tag -a v<version>` on that commit, then give the entry its date. The
   gate goes from *in flight* to *released* on its own.

A version that was bumped and never shipped says `## <version> — never
released`, and that is a real state rather than a hypothetical: **0.1.0 and
0.2.0 were never released here**, and the changelog says so instead of listing
them as releases nobody could install.

## What is not true here yet

- **Nothing has ever been published and no tag has ever been pushed here**, so
  no version in the changelog is a version anybody can install from this
  repository — which is why `releases.changelog` is off in its config, and the
  gate says so on every run. `npm publish` refuses on its own: the manifest is
  `private` and the licence is proprietary. Who publishes, and where, is still
  an open action rather than a decision.
- **The release job in [ci.md](ci.md) has never executed.** The workflows that
  run on every push have, since 2026-12-07; that one waits for a tag.
- The version on a verdict line comes from the manifest and says `unknown` when
  a copy was vendored without one. That is honest and it is also the one case
  where the ledger is read strictly: **a copy that cannot name itself honours no
  note**, because the safe direction for an unknown version is the strict one.
