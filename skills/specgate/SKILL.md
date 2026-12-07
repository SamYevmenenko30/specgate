---
name: specgate
description: Run the spec-first gates against this repository and report the three-way verdict. Use for "run the gates", "check the specs", "is this branch clean", or before opening a pull request.
argument-hint: "[gate…] [--touched] [--base <ref>] [--json]"
allowed-tools: Bash(npx specgate *), Bash(npm run spec-gate *), Bash(node *specgate*), Read, Glob, Grep
---

# Run the gates

Arguments the user gave: `$ARGUMENTS`

## Finding the command

The gates are one zero-dependency Node package, so there are three shapes and
no install step in any of them. Take the first that applies:

1. **`npx specgate <gate>`** — the repository has `specgate` as a
   devDependency (check `package.json`). This is the ordinary case and it works
   with npm, pnpm, yarn and bun alike.
2. **`npm run <gate>`** — the repository wraps the gates in its own scripts.
   Prefer its script over calling the CLI directly: the script may carry flags
   the repository decided on.
3. **`node <path-to-specgate>/packages/cli/bin/specgate.mjs <gate>`** — a
   checkout or a vendored copy. Look for it before guessing a path, and if you
   cannot find one, say so rather than inventing one.

Never add specgate to the project's dependencies to make this work, and never
run an install. If none of the three applies, that is what to report.

## What to run

With no arguments, the tree gates, in this order — cheapest and most
fundamental first, because a dead gate set makes every verdict below it
meaningless:

```
specgate gate-probes
specgate spec-gate
specgate docs-links
specgate board
```

With gate names as arguments, run those. `specgate gates` lists what is ported
and what is not.

On a branch, add `--touched --base origin/main` to `spec-gate`: that is the
question CI asks — *did THIS branch leave a spec unclean* — measured from the
merge base. Without it the gate reads the whole corpus, which is the right
question for building a backlog and the wrong one for judging a branch.

`gate-change` reads the branch's commits rather than the tree, so it needs a
base and it has nothing to say on a clean default branch.

## How to read what comes back

| exit | means | what to do |
|---|---|---|
| 0 | pass | nothing |
| 1 | fail | fix what it named, in the repository — never in the gate |
| 2 | **could not run** | a missing config, an unknown flag, a shallow checkout, an unported gate. **This is not a pass.** Fix the cause or say plainly that the gate did not run |

Report each gate's verdict by name and keep 1 and 2 apart. A gate that could
not run is the failure mode this whole pipeline exists to end: three gates in
one repository were dead for weeks because "could not run" and "fine" looked
the same.

A line marked **`!` is a note**: it printed and it did not fail. Some notes are
advisory for ever; others are a check that **becomes a failure in a named
version**, and `specgate doctor` says which one and when. A note is not noise
and it is not a pass to tidy away — it is the one warning anybody gets before
an upgrade turns that line into an exit 1. Report notes separately from
failures, with the version they harden in where there is one.

An unported gate exits 2 and names the backlog item that would bring it in.
That is the honest answer, not an error to work around.

## What not to do

- **Never edit a gate, a probe or the config to make a gate pass.** If a gate is
  wrong about this repository, the fix is a config key — and if no key fits, say
  so and stop; that is a finding about the framework, not about the branch.
- **Never edit a spec test because it is failing.** In the spec-first flow a
  disagreement with a spec test is a `spec-conflict:` commit, not a test edit.
- **Never summarise 1 and 2 as "some gates failed".** The two have different
  causes and different fixes.
- **Do not invent a config.** With no `specgate.config.mjs` (or `.js`, `.cjs`,
  `.json`) the gates exit 2 and say so. Tell the user, and offer
  `specgate init --prefix <TICKET>`; do not write one from a guess about their
  conventions.
- **Never run `specgate wave dig`.** A wave is not a gate: it launches several
  agents in isolated clones, unattended, and spends the operator's own money in
  a loop. A person starts one. `specgate wave plan <TICKET>` prices one and
  launches nothing, which is the only part of it to offer unasked.

## If the user wants the whole picture

`specgate gates` for what is ported. The package's own version is on every
gate's verdict line (` · specgate <version>`), which is the first thing to quote
when two repositories disagree about what a gate said.
