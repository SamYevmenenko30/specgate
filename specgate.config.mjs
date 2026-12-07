/**
 * This framework's own config, so that `pnpm verify` runs its gates against
 * this repository rather than only against a fixture.
 *
 * One ported gate has something real to check here: every relative link in
 * 2 500 lines of prose. The board lane went with the cards: the 36 of them are
 * a flat board — the `columnFrom: 'front-matter'` shape, and running the gate
 * on it is how that shape got supported — and they stay in the private
 * repository this one is exported from. So there is no board here to read, and
 * the lane is declared nowhere rather than declared and permanently red.
 *
 * `specsDir` pointed at the demo until SG-E2, which is the card that noticed
 * what that meant: `verify` was reading a FIXTURE and saying nothing about this
 * repository. It is this repository's own `docs/specs` now, and the demo keeps
 * a lane of its own below. `spec/*.md` is the format's contract in prose, not a
 * corpus of specs, and pointing a spec gate at it would be a category error.
 */
export default {
  specsDir: 'docs/specs',
  ticketPrefixes: ['SG'],

  docsLinks: {
    // the private backlog and `docs/` cross-reference heavily; nothing here is generated.
    ignore: [],
  },

  // In an adopting repository this list is three lines and fires rarely: the
  // gate code is not theirs to edit, so what is left is the workflow that calls
  // it and the config that can turn a check off.
  //
  // HERE IT FIRES ON ALMOST EVERY COMMIT, and that is the honest reading rather
  // than a misconfiguration: in this repository the gates ARE the product, so
  // every branch can edit its own judge. The gate cannot close that hole — it
  // runs from the branch too. What it does is force the reason into the commit
  // message, where it survives the merge; the label on a pull request can be
  // peeled off afterwards and leave no trace that anyone decided anything.
  gateChange: {
    paths: [
      'packages/**',
      '.github/workflows/*.yml',
      'specgate.config.mjs',
      // The skills are part of the surface, not documentation about it. A
      // branch that edits `skills/specgate/SKILL.md` to drop "never edit a gate
      // to make it pass" has weakened the pipeline in a way no gate can catch,
      // because the thing it weakened is what an agent reads instead of a gate.
      'skills/**',
      // And the hand-run trigger record with them (SG-C5), for the same reason
      // one step further out: the six probes over it refuse a recorded MISS,
      // so the cheapest way to make a skill that fires on the wrong prompt
      // green is to edit the expectation. That is a decision, and a decision
      // belongs in the commit message where it survives the merge — a label on
      // a pull request can be peeled off afterwards.
      'docs/skill-triggers.md',
      // The manifest is where the version on every verdict line comes from, and
      // where the `bin` that makes `npx specgate` work is declared.
      'package.json',
      // `spec/` is the shared vocabulary — exit codes, finding levels,
      // red-check's verdicts, the spec grammar, the module model and the
      // generated JSON schema. `spec/verdicts.md` opens by saying "changing any
      // of it is a gate change" and nothing enforced that, which is the shape
      // of promise this repository refuses to leave as prose.
      'spec/**',
      // The rule ledger is the one file that decides whether a gate's refusal
      // bites or only prints, so moving a `hardens` date is a gate change by
      // definition — and the cheapest way to make a failing build green is to
      // push the date out by one minor. The commit message has to say why.
      'packages/core/rules.json',
    ],
    except: [],
  },

  // What this repository REQUIRES, which is the declaration `ready` reads.
  // `red-check` is absent for the reason in the next comment, and `board` for
  // the reason in the header: a lane left in this list that cannot run would
  // make `ready`
  // NOT READY for ever — which is the right behaviour for a lane a repository
  // says it needs, and the wrong one for a lane it does not have.
  ready: {
    // RD03 is a note until 0.5.0 for everybody else (RL10 refused it at 0.4.0
    // and the refusal was obeyed). This repository takes the hardened
    // behaviour today, because a mechanism whose own author ships it as a note
    // to himself has not been run: here, a lane whose failure does not survive
    // isolation WITHHOLDS the verdict.
    steps: [
      // Not quick: 216 s of a 217 s `--quick` on this machine, measured. The
      // probes run in the full `ready` and in CI, not in the inner loop.
      //
      // `rerun: true` is SG-E9 on the one lane here that has units to isolate:
      // a failing probe is re-run alone (`gate-probes --probe <id>`, about a
      // second), and a lane whose every failing probe passes by itself has an
      // unreadable verdict rather than a red one. Two of this set's failures
      // on record were SIGTERMs on a loaded machine, which is exactly the
      // shape — and the budget below keeps the cost at three units.
      { gate: 'gate-probes', rerun: true },
      { gate: 'spec-gate', quick: true },
      { gate: 'docs-links', quick: true },
      // Quick: it reads 62 files and one model, and it is the lane that would
      // catch a package reaching somewhere it may not — which is the mistake
      // an inner loop should hear about before a commit, not after.
      { gate: 'arch-check', quick: true },
      // SG-1 S2: the demo corpus is still checked on every run, by a lane that
      // NAMES it rather than by being the corpus. It is a `run` step and not a
      // `gate` one, so the block says so — a command has only an exit status,
      // and nobody should read its zero as a gate's verdict.
      {
        name: 'spec-gate (the demo corpus)',
        run: 'node packages/cli/bin/specgate.mjs spec-gate'
          + ' --config examples/demo/specgate.config.mjs --root examples/demo',
        quick: true,
      },
      { gate: 'gate-change' },
      { gate: 'test-guard' },
      // Not quick, and the reason is the lane itself: it reads the tree that
      // would exist after merging, which is a question about the branch and not
      // about the file being edited. In this repository `main` IS the commit, so
      // it says so and checks that tree — the honest answer rather than a
      // CANNOT RUN, since with one side the merge result and the side coincide.
      { gate: 'merge-check' },
      // Quick: it reads three files and the gate sources, and it is the lane
      // that catches a code shipped without a row in the ledger — which is a
      // thing to hear about while writing the gate, not after.
      { gate: 'release-check', quick: true },
    ],
    ledger: '.specgate/ready.jsonl',
  },

  // What `merge-check` has to check here, and what it does not.
  //
  // The NUMBERS lane found nothing on its own: this repository has no directory
  // of numbered files — the cards are `SG-D6`, an epic letter and a number,
  // which the board gate already refuses duplicates of. What it does have is a
  // number space inside ONE document: the weak spots, which every card
  // references by `weak-spot: W8` and which are allocated by a heading. That is
  // the declared tier, and it is why a declared claim collides within a file
  // and not only across two — measured here, where keying on the path made this
  // space uncheckable.
  //
  // The INDEX lane has nothing to read here, and the defect the card was
  // written for was measured on the board that is not in this repository:
  // "Fourteen are done … SG-A1, …" beside nineteen cards saying
  // `status: done`.
  //
  // The CITATIONS lane finds **nothing in 63 markdown files**, and that is
  // worth stating rather than hiding: the convention this gate enforces —
  // name the step, not the line — already holds here, and was never written
  // down anywhere. The gate is what keeps it true.
  mergeCheck: {
    registries: [
      { id: 'weak-spot', files: 'docs/weak-spots.md', claim: '^##\\s+(W\\d+)\\b' },
    ],
  },

  // `red-check` cannot measure anything here, and since SG-B3 that is a
  // DECLARATION rather than a paragraph: this repository's tests are probe
  // modules run by `probes/run.mjs` in one process, addressable as a group
  // (`--gate <name>`) and never as a file. So the adapter says `granularity:
  // ['group']`, the gate reads that and says CANNOT RUN naming the grain it
  // does have, and `runFile` is null because there is no command that runs one
  // file — the contract refuses a `runFile` from a runner that cannot isolate
  // one, which is a rule this very config taught it.
  //
  // Setting `run` to something that happens to exit 0 would be the exact
  // failure this framework was built to end. What checks the probes here is the
  // probe set itself — every probe planting a defect and asserting the gate
  // reports it. The count is not written down here: `specgate gate-probes`
  // prints it, and a number restated in prose goes stale in silence (W7, and
  // this very line was found stale by the audit SG-D5 shipped).
  redCheck: {
    adapter: {
      id: 'specgate-probes',
      granularity: ['group'],
      cannot: [
        'isolate one test file, because there are none — the tests here are probe modules named '
        + 'for the gate they probe, run in one process by `probes/run.mjs`',
        'isolate one case: a probe group is a module, and its probes are entries in an exported '
        + 'array rather than cases a filter can name',
      ],
      verified: {
        on: '2026-11-26',
        version: 'specgate 0.2.0, node 22.19.0',
        how: '`npm test` runs every pack in one process; `specgate gate-probes --gate <name>` '
          + 'runs one pack, which is the finest grain that exists here',
      },
    },
  },
  //
  // `arch-check` DOES run here, and that matters more than it looks: a gate
  // that has never run on its own repository is the weakest kind. Three
  // packages, and the edges between them are the architecture — core depends on
  // nothing, gates reach core, cli knows both.
  //
  // The map alone, no passports: three packages do not need one each, and a
  // passport per package would restate what its `index.mjs` says. That is one
  // of the two adoptions this gate ships, and it is the one being exercised.
  //
  // What this gate does NOT check here is the single-hop rule — that `gates`
  // reaches core through `_core.mjs` and nothing else. That is about WHICH
  // file, not which package, so `gateChange.paths` and a probe hold it instead.
  architecture: {
    map: 'spec/architecture.yaml',
    passports: null,
    modulesDir: 'packages',
    sourceExtensions: ['.mjs'],
    ignore: ['**/node_modules/**', '**/probes/fixtures/**'],
  },

  // This repository SHIPS the gates, which is what `framework: true` says: the
  // rule ledger's `since` values are checked against the changelog entries
  // where there is a changelog to check, and a rule that starts failing in a
  // version has to be named in its entry. In an adopting repository the
  // changelog is their own and says nothing about the gates, so that flag
  // stays false and only the entries, their order and their tags are checked.
  //
  // `changelog: null` HERE, and the gate prints on every run that the half is
  // off. The reason is what this repository is: an export, with no release
  // history and no tags, and `private: true` in the manifest means nothing was
  // ever published from it. CHANGELOG.md is still here and still read by
  // people — it is the record of the repository this one came from — but the
  // question that half asks, "could somebody install the version this entry
  // dates?", has no true answer here: every dated entry would report a missing
  // tag, for ever. Marking those entries `never released` instead is the wrong
  // repair and the gate says why — 154 rules in the ledger name 0.3.0 as the
  // version they arrived in, and RL07 refuses a rule that arrived in a version
  // nobody could install. A checkout that carries the tags points this key
  // back at CHANGELOG.md in one line.
  releases: {
    changelog: null,
    manifest: 'package.json',
    tagPrefix: 'v',
    framework: true,
  },

  // `mutants` is NOT configured here, and it CANNOT run here, for exactly the
  // reason red-check cannot: there is no command that runs one test. The
  // adapter above says `granularity: ['group']`, so a mutant could be planted
  // and nothing could be asked about it — the gate says MU01 and names what is
  // missing, which is the honest answer rather than a lane that always passes.
  //
  // What proves it works is its pack: 27 probes, each a real `node --test`
  // against a real git repository. A stub runner would prove only that the
  // stub agrees with itself, and this is the one gate whose whole claim is
  // about what a test run does.

  // The PROSE AUDIT (SG-D5), and this repository is the awkward case on purpose.
  //
  // The agent is NAMED, because `claude` is the client this repository would
  // use and a config that leaves it null would say there is no such client. It
  // has still never answered here: on 2026-11-30 it exited with `Failed to
  // authenticate: OAuth session expired`, which is why the built-in's
  // `verified` stays null and why the agent half of this card is proved by a
  // stub on the command line rather than by a run.
  //
  // `audit-present` CANNOT RUN for the same reason `review-present` cannot: the
  // artifact is a pull request comment, and there are no pull requests here
  // and no token to read them with. `--artifact
  // FILE` rehearses the whole arithmetic locally and writes no status, and that
  // is the path this card was built against — including on its own HEAD~1,
  // where it found two stale counts in this repository's prose.
  //
  // `areaFrom` names this repository's layout, which is the half of the corpus
  // that earns the audit its keep: a record nobody touched that mentions what
  // the branch changed.
  //
  // The PACKAGE name was the first thing tried here and measured worse than the
  // zero-config default: `core`, `gates` and `cli` are words in nearly all of
  // this repository's prose, so 41 of 47 records "mentioned an area" and the
  // corpus cap decided the audit. The gate's own FILE name is the distinctive
  // one — `merge-check`, `mutants`, `restated` — which is the general lesson
  // for this key: an area name that is not rare is not an area.
  audit: {
    agent: 'claude',
    areaFrom: [
      '^packages/gates/([^/.]+)\\.mjs$',
      '^packages/gates/probes/([^/.]+)\\.mjs$',
      '^packages/core/src/([^/.]+)\\.mjs$',
    ],
    // Generated, vendored, or somebody else's claim rather than this
    // repository's: the demo corpus is a FIXTURE, and its specs make claims
    // about a fictional repository on purpose.
    proseIgnore: [
      '**/node_modules/**', 'examples/**', 'templates/**', 'docs/specs/**',
    ],
  },

  // `review-present` is NOT configured here, and that is the honest state
  // rather than a gap: it reads a pull request's comments and writes a commit
  // status, and nothing here declares a forge or holds a token to write one.
  // `reviewPresent.forge` stays null and the gate says CANNOT RUN — which is
  // also why it is not in `ready.steps` above: a lane that can never answer
  // would make `ready` permanently red for a reason that is about this
  // repository's setup, not about the commit.
  //
  // What proves the gate works meanwhile is its pack: 43 probes, a stub forge
  // adapter for the logic and a stub `gh` on PATH for the shipped command
  // lines. Nothing here has ever called GitHub.

  // `citations` (SG-D3) is NOT in `ready.steps`, and the reason is this
  // repository's shape rather than the gate's.
  //
  // Its three lanes are about TESTS, and **this repository has no test files by
  // the default suffix list** — its tests are the probe modules under
  // `packages/gates/probes/`, named for the gate they probe because
  // `probes/run.mjs` runs them and no runner collects them (see the `test-guard`
  // note at the bottom of this file for why the suffix list cannot express
  // them). So the ownership and orphan lanes have nothing to read, and the
  // presence lane would report this repository's own six statements as uncited
  // on every single run — six permanent warnings in the inner loop, which is
  // how people learn to ignore warnings.
  //
  // `specgate citations` still RUNS here, and says exactly that. What the gate
  // is worth is measured where it has a corpus: 12 233 citations in the largest
  // one, 51 that do not resolve and 44 that cite a statement their own spec
  // withdrew. Dogfooding this lane properly is SG-E2's business, not a setting.

  // ── the one rule this repository is stricter about than the schedule ────
  //
  // `harden` is the setting every adopter is pointed at for pricing an upgrade
  // before taking it, and it should be exercised by the repository that ships
  // it. RD03 (SG-E9) is the entry: a lane whose every failing unit passes when
  // run alone has an unreadable verdict, which is `cannot run` here today and
  // becomes `cannot run` for everybody in 0.5.0.
  rules: { harden: ['RD03'] },

  // `test-guard` runs here and finds nothing, for a reason worth stating rather
  // than configuring around: **this repository has no test files by the
  // default suffix list.** Its tests are the probe modules under
  // `packages/gates/probes/`, which are named for the gate they probe
  // (`board.mjs`, not `board.test.mjs`) because they are run by
  // `probes/run.mjs` and not collected by any runner.
  //
  // Adding `probes/*.mjs` to `testFiles.test` was considered and rejected: the
  // suffix list is matched with `endsWith`, so it cannot express "a module in
  // this directory", and widening it to `.mjs` would guard every file in the
  // package. The probes are already guarded as gate code — `packages/**` is the
  // first `gateChange.paths` entry — so a branch that guts a probe has to
  // declare it in the commit message either way. `test-guard`'s own verdict
  // here says `0 test file(s) scanned`, which is the truth and not a pass
  // disguised as one.
};
