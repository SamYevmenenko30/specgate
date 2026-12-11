#!/usr/bin/env node
/**
 * specgate — one entry point, so that adopting the framework does not mean
 * learning where each script happens to live in this repository.
 *
 * Every command keeps the shared exit vocabulary: 0 pass, 1 fail, 2 could not
 * run. `specgate <gate>` with an unported gate exits 2 and names the task that
 * would port it, because "command not found" and "your code is fine" must not
 * look the same to CI.
 */

import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Relative, not by package name: a plugin install does not run `pnpm install`,
// and a bare specifier resolves through node_modules. See packages/gates/_core.mjs.
import { EXIT, say, CONFIG_NAMES, DEFAULTS, parseArgv, ArgvError } from '../../core/index.mjs';
import { specGate, render, ARGV, optionsFrom } from '../../gates/spec-gate.mjs';
import * as docsLinksGate from '../../gates/docs-links.mjs';
import * as boardGate from '../../gates/board.mjs';
import * as gateChangeGate from '../../gates/gate-change.mjs';
import * as testGuardGate from '../../gates/test-guard.mjs';
import * as redCheckGate from '../../gates/red-check.mjs';
import * as readyGate from '../../gates/ready.mjs';
import * as doctorGate from '../../gates/doctor.mjs';
import * as reviewPresentGate from '../../gates/review-present.mjs';
import * as reviewPostCmd from '../../gates/review-post.mjs';
import * as archCheckGate from '../../gates/arch-check.mjs';
import * as mergeCheckGate from '../../gates/merge-check.mjs';
import * as mutantsGate from '../../gates/mutants.mjs';
import * as auditPresentGate from '../../gates/audit-present.mjs';
import * as auditCmd from '../../gates/audit.mjs';
import * as citationsGate from '../../gates/citations.mjs';
import * as waveCmd from '../../gates/wave.mjs';
import * as costCmd from '../../gates/cost.mjs';
import * as releaseCheckGate from '../../gates/release-check.mjs';
import * as predictionsGate from '../../gates/predictions.mjs';
import * as planGate from '../../gates/plan.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../../..');

/** Gates the framework does not carry yet, and the backlog item that would
 *  bring each one in. Listed here so `specgate red-check` is an honest 2 and
 *  not a mystery. */
const PENDING = {
  // EMPTY, as of SG-E1, and the table stays: it is what makes
  // `specgate <something we have not built>` an honest 2 that names the card
  // instead of "unknown command". `review-present` was missing from it while
  // docs/gates.md carried its row, and `wave` was its last entry until the
  // harness was ported.
  //
  // The skills probe that asserts "a skill naming an unported gate says so"
  // does NOT read this table any more, for exactly this reason: with nothing
  // unported its fixture stopped being a defect, which had already happened
  // twice (`ready`, then `arch-check`). It injects its own pending entry.
};

/**
 * Commands that are in SIMPLE — the one place command names live — and are NOT
 * gates: they judge nothing, so they have no pack, no `ready` lane and no row
 * in the gate table.
 *
 * ONE list, exported, and that is the point. It was a literal in the `gates`
 * listing, a set in the coverage pack and a third set in the contract pack —
 * three copies of "which commands are not gates" — and adding `ready-history`
 * made two of them wrong at once. Both probes read this now. The same shape has
 * gone stale three times in this repository: `specgate gates` itself, the
 * skills pack's known-commands list, and this.
 */
export const NOT_A_GATE = ['review-post', 'ready-history', 'audit', 'wave', 'cost'];

const USAGE = `specgate <command> [options]

  spec-gate [<file>…]   check the specs
                        --touched [--base <ref>]  only the specs this branch changed
  plan <path>…          the constraints that already govern the area a change touches
                        --touched [--base <ref>]  read the paths from the branch
  docs-links            every relative markdown link resolves
  board                 the board in git agrees with itself
  gate-change           a branch editing the gates has declared it
  test-guard            a changed, deleted or inert test has been declared
  red-check             every added test file fails at the merge base
                        --require-tests  refuse a branch that adds none
  arch-check            the source tree agrees with the module model
  merge-check           the MERGE RESULT holds no number claimed twice, no
                        count that disagrees with the records it counts and no
                        reference by line number
                        --base <ref>  the branch this one would merge into
  mutants               does the test that cites a statement NOTICE the defect
                        --touched [--base <ref>]  the specs this branch changed
                        --spec F  --statement S4  --budget <seconds>
                        --plan  what it would cost, running nothing
  citations             every statement cited, every citation resolving, no
                        citation of a statement that was deleted
                        --touched [--base <ref>]  the branch's own files
                        --qualify [--write]  rewrite S4 as TICKET/S4 where the
                        scope is proven, and report what it cannot prove
                        --limit <n>  findings per lane before the rest is a count
  wave <phase> <T>      the wave harness for a decision reasoning cannot settle
                        checks · controls · plan · dig · sense · network · trail
                        --tunnel T2  --only T1,T2  --dry-run  --keep
                        plan and dig --dry-run spend nothing and price both caps
                        dig spends money in a loop, under wave.usdPerMonth
                        trail spend [--month YYYY-MM]  who ran what, at what cost
  audit-present <pr>    the prose audit of this branch was ANSWERED, not just run
                        --artifact FILE  rehearse it locally, writing no status
  audit                 the branch's prose against its code, sampled N times
                        --base <ref>  --runs <n>  --out FILE
                        --from a.txt,b.txt  replay recorded output, call nothing
                        --post <pr> --body FILE  put your answered artifact up
  review-present <pr>   a non-author reviewed the code on this branch
                        --dry-run  compute the verdict, write no commit status
  review-post <pr>      post a review in the shape that gate reads
                        --findings FILE (or stdin)  --head <sha you reviewed>
                        --model m --effort e --verdict text  --dry-run
  cost                  what a gate run costs, in minutes — and in money only
                        if you say what a minute costs (W12)
                        --repo owner/name  a REAL run, through the gh CLI
                        --sha  --event pull_request|push  --rate  --currency
                        --probes <gate-probes --json>  --overhead <seconds>
  predictions           did the REVIEWER predict the behaviour, and does the
                        prediction hold? Each one names a statement and a case,
                        and the case is run at the head AND at the merge base
                        --artifact FILE  the review, as a file (the store is a
                        pull request comment; fetch it into one first)
                        --base <ref>  the branch's base
  release-check         the version number is a promise: the changelog against
                        the manifest and the tags, and every code a gate can
                        print against the rule ledger
                        --write  file a row for a code nobody has, measuring
                        the version it arrived in from git
  ready                 run every declared step and print one block
                        --quick  the tree gates only — not enough for a PR
  doctor                can each gate run here, and if not what is missing
  ready-history         the recorded runs and what differs between them
                        --limit <n>  how many, newest first
  lights                the lane table: what is declared, and what probes it
  schema                write spec/pipeline.schema.json from the defaults
  gate-probes           plant known defects and assert each gate reports them
                        --gate <name>   one pack only, as CI runs them
                        --probe <id>    one probe by name, in any pack or one
  init                  write ${CONFIG_NAMES[0]} and a first spec
  gates                 list the gate set and what is ported

options
  --config <file>       use this config instead of searching upwards
  --root <dir>          judge this directory instead of the config's own
  --base <ref>          the branch's base, for the gates that read history
  --labels <a,b>        the pull request's labels (else ${'$'}SPECGATE_LABELS)
  --json                machine-readable output
`;

const argv = process.argv.slice(2);
const command = argv[0];
const flag = (name) => argv.includes(`--${name}`);
const value = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? null : argv[i + 1];
};

if (command === undefined || flag('help') || command === 'help') {
  say(USAGE, EXIT.OK);
}

if (command === 'spec-gate') {
  let parsed;
  try {
    parsed = parseArgv(argv.slice(1), ARGV);
  } catch (err) {
    if (!(err instanceof ArgvError)) throw err;
    process.stderr.write(`[specgate] \u2717 CANNOT RUN \u2014 ${err.message}\n`);
    process.exit(EXIT.CANNOT_RUN);
  }
  const result = await specGate(optionsFrom(parsed));
  say(`${render(result, { json: parsed.flags.json === true })}\n`, result.status);
}

// Every gate with the same shape as spec-gate: parse, run, render, exit with
// the gate's own status. One loop rather than one copy per gate — the CLI
// already grew a second argv mapping once and dropped a flag on the floor. The
// entry function is in the table too: picking it by name
// (`command === 'board' ? … : …`) was a third place that had to learn every new
// gate, and it would have been wrong for this one.
const SIMPLE = {
  'docs-links': { mod: docsLinksGate, run: docsLinksGate.docsLinks },
  board: { mod: boardGate, run: boardGate.board },
  'gate-change': { mod: gateChangeGate, run: gateChangeGate.gateChange },
  'test-guard': { mod: testGuardGate, run: testGuardGate.testGuard },
  'red-check': { mod: redCheckGate, run: redCheckGate.redCheck },
  'arch-check': { mod: archCheckGate, run: archCheckGate.archCheck },
  'merge-check': { mod: mergeCheckGate, run: mergeCheckGate.mergeCheck },
  mutants: { mod: mutantsGate, run: mutantsGate.mutants },
  'review-present': { mod: reviewPresentGate, run: reviewPresentGate.reviewPresent },
  'audit-present': { mod: auditPresentGate, run: auditPresentGate.auditPresent },
  citations: { mod: citationsGate, run: citationsGate.citations },
  'release-check': { mod: releaseCheckGate, run: releaseCheckGate.releaseCheck },
  predictions: { mod: predictionsGate, run: predictionsGate.predictions },
  plan: { mod: planGate, run: planGate.plan },
  // Not a gate, and the one that costs the most to run by accident: three of
  // its phases spend money, one of them unattended in a loop. It is in
  // NOT_A_GATE and `ready` refuses it as a lane for that reason.
  wave: { mod: waveCmd, run: waveCmd.wave },
  // Not a gate, and the loudest case of it here: it calls a model, it costs the
  // operator money, and it never exits 1. The verdict is the artifact it writes
  // and the gate above.
  audit: { mod: auditCmd, run: auditCmd.audit },
  // Not a gate — the writer that makes the gate above answerable. Same table
  // because a second place that knows command names is a second place to
  // forget one; `specgate gates` reads SIMPLE and would list it, so it is
  // excluded there by name.
  'review-post': { mod: reviewPostCmd, run: reviewPostCmd.reviewPost },
  // The umbrella runs the others as child processes, so it is in the same table
  // and not a special case: a third place that knows gate names is a third
  // place to forget one.
  ready: { mod: readyGate, run: readyGate.ready, before: readyGate.loadProbeCounts },
  doctor: { mod: doctorGate, run: doctorGate.doctor },
  'ready-history': {
    mod: { ...readyGate, render: readyGate.renderHistory, ARGV: { flags: ['json'], options: ['config', 'root', 'limit'] },
      optionsFrom: (p2) => ({
        configPath: p2.options.config ?? null,
        root: p2.options.root ?? null,
        limit: p2.options.limit ? Number(p2.options.limit) : 10,
      }) },
    run: readyGate.history,
  },
  // Not a gate: there is no cost that is a failure, and a threshold would be
  // somebody else's budget. It exits 0 with a report or 2 when it cannot
  // measure, and never 1.
  cost: { mod: costCmd, run: costCmd.cost },
  lights: {
    mod: { ...readyGate, render: readyGate.renderLights },
    run: readyGate.lights,
    before: readyGate.loadProbeCounts,
  },
};
if (Object.prototype.hasOwnProperty.call(SIMPLE, command)) {
  const { mod, run, before } = SIMPLE[command];
  if (before) await before();
  let parsed;
  try {
    parsed = parseArgv(argv.slice(1), mod.ARGV);
  } catch (err) {
    if (!(err instanceof ArgvError)) throw err;
    process.stderr.write(`[specgate] \u2717 CANNOT RUN \u2014 ${err.message}\n`);
    process.exit(EXIT.CANNOT_RUN);
  }
  const result = await run(mod.optionsFrom(parsed));
  say(`${mod.render(result, { json: parsed.flags.json === true })}\n`, result.status);
}

if (command === 'gate-probes') {
  const { runProbes, renderProbes } = await import(join(ROOT, 'packages/gates/probes/run.mjs'));
  const { probePacks, selectProbes, probeTotal } = await import(join(ROOT, 'packages/gates/probes/groups.mjs'));
  const at = argv.indexOf('--gate');
  const gate = at === -1 ? null : argv[at + 1] ?? null;
  // `--probe <id>`, which the runner had as an unexposed `--only` and the CLI
  // silently dropped: MEASURED on 2026-11-29, `specgate gate-probes --only
  // baseline` ran all 358 and reported a green that looked like an answer to
  // the question asked. A flag a command accepts and ignores is worse than one
  // it refuses. SG-1 S3–S5.
  const pAt = argv.indexOf('--probe');
  const probe = pAt === -1 ? null : argv[pAt + 1] ?? null;
  if (probe !== null && selectProbes({ gate, probe }).length === 0) {
    process.stderr.write(
      `[gate-probes] \u2717 CANNOT RUN \u2014 no probe has the id '${probe}'` +
      `${gate === null ? '' : ` in the '${gate}' pack`}. There are ${probeTotal()} probes; ` +
      '`specgate gate-probes --gate <pack>` lists a pack\'s. An id nobody matches would run zero ' +
      'probes and exit 0, which is the shape this whole set exists to refuse.\n',
    );
    process.exit(EXIT.CANNOT_RUN);
  }
  if (gate !== null && !probePacks().includes(gate)) {
    process.stderr.write(
      `[gate-probes] \u2717 CANNOT RUN \u2014 no pack probes '${gate}'. One of: ` +
      `${probePacks().join(', ')}. A pack name nobody matches would run zero probes and exit 0.\n`,
    );
    process.exit(EXIT.CANNOT_RUN);
  }
  const result = await runProbes({ gate, probe });
  // `--json` is what the umbrella reads: its verdict comes from a machine
  // status, never from counting markers in this text.
  if (argv.includes('--json')) {
    const status = result.failed === 0 ? EXIT.OK : EXIT.FAIL;
    const findings = result.results.filter((r) => !r.ok).map((r) => ({
      code: 'GP01', level: 'fail', path: null, line: null,
      message: `${r.gate} ${r.id}: ${String(r.error).split('\n')[0]}`,
    }));
    // `sumMs` is the sum of what the PROBES themselves measured, and it is
    // there for the run fingerprint (SG-D7): the umbrella's own stopwatch
    // around this lane, against this number, is the only thing in the record
    // that catches time the run spent not working. One recorded case was 8h10m
    // of wall clock against 4h20m of reported work; one lived on 2026-11-29 was
    // a 2h33m lane whose probes reported 150 s.
    const sumMs = result.results.reduce((n, r) => n + (Number.isFinite(r.ms) ? r.ms : 0), 0);
    // PER PROBE, because CI runs one job per pack and `specgate cost` prices
    // those jobs (SG-E5). Without it the only machine-readable cost of this
    // set was one total, and the per-pack table in docs/ci.md was retyped by
    // hand — three rows of it had the wrong probe count, which is how that
    // table became an argument for printing what you measured.
    //
    // The whole list and not a per-pack sum: `cost` groups it, and a probe
    // whose own ms is 68 times its usual is the only thing that distinguishes
    // a slow machine from a host that slept inside a probe (both make `sumMs`
    // and the wall clock agree, measured 2026-12-01).
    const probes = result.results.map((r) => ({
      gate: r.gate, pack: r.pack ?? r.gate, id: r.id, ms: r.ms, ok: r.ok,
    }));
    say(`${JSON.stringify({
      status, findings, total: result.total, failed: result.failed, sumMs, probes,
    }, null, 2)}\n`, status);
  }
  say(`${renderProbes(result)}\n`, result.failed === 0 ? EXIT.OK : EXIT.FAIL);
}

if (command === 'schema') {
  // Generated and committed, and a probe compares the two: a schema written by
  // hand beside a validator is two answers to "what may this key be".
  const { schemaText } = await import(join(ROOT, 'packages/core/src/schema.mjs'));
  const at = join(ROOT, 'spec/pipeline.schema.json');
  const text = schemaText();
  if (argv.includes('--check')) {
    const current = existsSync(at) ? await readFile(at, 'utf8') : null;
    if (current === text) {
      process.stdout.write('[schema] ✓ spec/pipeline.schema.json is what the defaults generate\n');
      process.exit(EXIT.OK);
    }
    process.stderr.write(
      '[schema] ✗ spec/pipeline.schema.json is not what the defaults generate — run `specgate schema`' +
      ' and commit it with the change that moved the defaults\n',
    );
    process.exit(EXIT.FAIL);
  }
  await writeFile(at, text);
  process.stdout.write(`[schema] ✓ wrote spec/pipeline.schema.json (${Object.keys(JSON.parse(text).properties).length} keys)\n`);
  process.exit(EXIT.OK);
}

if (command === 'gates') {
  // Derived, not typed: this list said only spec-gate was ported for as long as
  // it was a literal, while two more gates were running in `verify`.
  //
  const ported = ['spec-gate', ...Object.keys(SIMPLE), 'gate-probes']
    .filter((g) => !NOT_A_GATE.includes(g));
  const rows = [
    ...ported.map((g) => [g, 'ported', '—']),
    ...Object.entries(PENDING).map(([g, t]) => [g, 'not ported', t]),
  ];
  // The width comes from the rows, not from a number somebody picked: the
  // moment `review-present` joined the table, a hardcoded 12 ran its two
  // columns together.
  const width = Math.max(...rows.map(([g]) => g.length));
  for (const [gate, state, task] of rows) {
    process.stdout.write(`${gate.padEnd(width)}  ${state.padEnd(11)} ${task}\n`);
  }
  process.exit(EXIT.OK);
}

if (command === 'init') {
  const cwd = process.cwd();
  const configPath = join(cwd, CONFIG_NAMES[0]);
  if (existsSync(configPath)) {
    process.stderr.write(`[specgate] ✗ ${CONFIG_NAMES[0]} already exists — refusing to overwrite it\n`);
    process.exit(EXIT.FAIL);
  }
  const prefix = value('prefix') ?? 'TICKET';
  await writeFile(configPath, `export default {
  specsDir: '${DEFAULTS.specsDir}',
  ticketPrefixes: ['${prefix}'],
  idScope: 'per-spec',
};
`);
  const specsDir = join(cwd, DEFAULTS.specsDir);
  await mkdir(specsDir, { recursive: true });
  const first = join(specsDir, `${prefix}-1.md`);
  if (!existsSync(first)) {
    const template = await readFile(join(ROOT, 'templates/spec.md'), 'utf8');
    await writeFile(first, template.replaceAll('TICKET-1', `${prefix}-1`));
  }
  process.stdout.write(
    `[specgate] ✓ wrote ${CONFIG_NAMES[0]} and ${DEFAULTS.specsDir}/${prefix}-1.md\n` +
    '           next: `specgate spec-gate` — it will fail until the template is filled in\n',
  );
  process.exit(EXIT.OK);
}

if (Object.prototype.hasOwnProperty.call(PENDING, command)) {
  process.stderr.write(
    `[specgate] ✗ CANNOT RUN — \`${command}\` is not ported into this framework yet ` +
    `(backlog ${PENDING[command]}). It exists in the source repositories.\n`,
  );
  process.exit(EXIT.CANNOT_RUN);
}

process.stderr.write(`[specgate] ✗ CANNOT RUN — unknown command \`${command}\`\n\n${USAGE}`);
process.exit(EXIT.CANNOT_RUN);
