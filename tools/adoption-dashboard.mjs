#!/usr/bin/env node
/**
 * adoption-dashboard.mjs — is the rollout working? (SG-E4)
 *
 * One command, one row per repository, and every number from a file somebody
 * else wrote: the specs and statements from the tree, the usable gates from
 * the config, and the verdicts from that repository's own `ready` ledger.
 * Nothing here is a field anybody fills in, which is the whole point of the
 * card — four weeks into a rollout somebody asks whether it is working, and
 * the answer should not be a slide.
 *
 * THREE COLUMNS, THREE DIFFERENT CLAIMS, and the table keeps them apart:
 *
 *   tree    what adopting would cost: the corpus against the gate today.
 *   config  what the gates COULD do here, having run none of them (`doctor`).
 *   ledger  what actually happened. The only one that is evidence, and the
 *           only one a repository can be missing — in which case it says so
 *           rather than reading as clean.
 *
 * Usage:
 *   node tools/adoption-dashboard.mjs [--json] [--write] [--limit <runs>]
 *                                     [--repo <dir> …] [--ledger <f>] [--out <f>]
 *
 * `--repo` replaces the measured list with the checkouts you name, which is
 * what makes this command probeable at all — and what lets an operator point
 * it at a repository the list has never heard of. `--ledger` and `--out` move
 * the two files it keeps, so a probe never writes into `docs/`.
 *
 * `--write` APPENDS what this host measured to docs/measurements/adoption.jsonl
 * and renders docs/adoption-dashboard.md from the newest line per repository.
 * Both are committed, and the jsonl is the trend.
 *
 * Append-and-render rather than rewrite, and the reason only appeared when the
 * schedule was written: a GitHub runner cannot see the repositories on
 * somebody's laptop, so a weekly job that rewrote the table would delete four
 * rows every week. This way each host updates its own rows and a row nobody
 * has refreshed goes STALE, with its date, rather than vanishing.
 */

import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { specGate } from '../packages/gates/spec-gate.mjs';
import { doctor } from '../packages/gates/doctor.mjs';
import {
  readLedger, adoptionRow, caveats, newestPer, staleness, NOTE_LEVELS,
  carryLedger, loadConfig,
} from '../packages/core/index.mjs';
import { ROOT, TARGETS, configFor } from './_targets.mjs';

// `node tools/adoption-dashboard.mjs | head` closes stdout early; a
// measurement tool that dies of it reads like a measurement that failed.
process.stdout.on('error', (err) => { if (err.code !== 'EPIPE') throw err; });

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const option = (name, fallback) => {
  const at = argv.indexOf(`--${name}`);
  return at === -1 ? fallback : argv[at + 1];
};
const LIMIT = Number(option('limit', 100));

/** Every `--repo <dir>`, in order. A named repository is read through its OWN
 *  config: a preset is how this repository judges somebody else's corpus, and
 *  a path somebody passed on the command line has no preset to guess. */
const NAMED = argv.reduce((out, arg, i) => (
  arg === '--repo' && argv[i + 1] !== undefined
    ? [...out, { key: argv[i + 1].replace(/\/+$/, '').split('/').pop(), name: argv[i + 1].replace(/\/+$/, '').split('/').pop(), root: resolve(argv[i + 1]), preset: null }]
    : out
), []);

/**
 * THIS repository first, because it is the one with a ledger and the card is
 * about whether a rollout is working — a dashboard that omits its own author's
 * repository is reporting on other people.
 */
const SELF = {
  key: 'specgate', name: 'specgate (this repository)', root: ROOT, preset: null,
};

async function rowFor(target) {
  if (!existsSync(target.root)) {
    return adoptionRow({ name: target.name, key: target.key, visible: false, why: 'not on this machine' });
  }
  const configPath = configFor(target);
  const spec = await specGate({ cwd: ROOT, configPath, root: target.root });
  const health = await doctor({ cwd: ROOT, configPath, root: target.root });
  // CANNOT RUN is not a clean corpus. Measured on a directory with no config:
  // both of these answered exit 2, and reading their fields anyway printed
  // `0 specs, 0 statements, 0 fail, 0/0 gates` — which reads as a repository
  // in perfect shape. A row nobody could read is `null` with the reason, the
  // same rule the rest of this file is built on.
  const unreadable = spec.status === 2 || health.status === 2;
  if (unreadable) {
    const why = (spec.findings?.[0]?.message ?? health.findings?.[0]?.message ?? 'the config could not be read')
      .split('—')[0].trim();
    return {
      ...adoptionRow({ name: target.name, key: target.key, tree: null, gates: null, ledger: null }),
      note: `nothing could be read — ${why}`,
    };
  }

  // The ledger comes from the repository's OWN config, never from the preset
  // this tool reads it through: a preset is how THIS repository judges somebody
  // else's corpus, and it says nothing about what they run.
  const own = join(target.root, 'specgate.config.mjs');
  let ledger = null;
  let why = null;
  let seen = 'absent';
  if (!existsSync(own)) {
    why = 'no ledger: no specgate.config.mjs — nothing here has been adopted yet';
  } else {
    // THEIR config, for the path — `.specgate/ready.jsonl` was a guess, and a
    // guess cannot tell "declares no ledger" from "declares one somewhere
    // else". Loading it executes their file, which this tool already does for
    // `doctor`; a config that will not load is reported rather than guessed at.
    let declared = null;
    try {
      declared = (await loadConfig({ path: own, root: target.root })).ready.ledger;
    } catch (err) {
      why = `no ledger: its config would not load — ${String(err.message).split('\n')[0]}`;
    }
    if (why === null && declared === null) {
      why = 'no ledger: the config declares none, so no run has ever been recorded here';
    } else if (why === null) {
      const at = join(target.root, declared);
      if (existsSync(at)) {
        ledger = readLedger(readFileSync(at, 'utf8'), { limit: LIMIT }).lines;
        seen = 'read';
      } else {
        // NOT "the umbrella has never run here", which is what this said and
        // could not know: `.specgate/` is gitignored by default, so a runner
        // and a fresh clone both land here (SG-E8).
        seen = 'invisible';
        why = `the config declares a ledger at ${declared} and it is not in this checkout — `
          + 'gitignored, a fresh clone or a CI runner. Whether the umbrella has run here is '
          + 'unknown from this host';
      }
    }
  }

  const row = adoptionRow({
    name: target.name,
    key: target.key,
    tree: {
      specs: spec.specs,
      statements: spec.statements,
      fail: spec.findings.filter((f) => f.level === 'fail').length,
      // By the level SET and not the word `warn` — see adoption-report.mjs.
      warn: spec.findings.filter((f) => NOTE_LEVELS.includes(f.level)).length,
    },
    gates: health.gates,
    ledger,
    limit: LIMIT,
  });
  return { ...row, note: why, ledgerSeen: seen };
}

const LEDGER = resolve(option('ledger', resolve(ROOT, 'docs/measurements/adoption.jsonl')));
const DASHBOARD = resolve(option('out', resolve(ROOT, 'docs/adoption-dashboard.md')));
const rel = (at) => at.replace(`${ROOT}/`, '');

const rows = [];
for (const target of NAMED.length > 0 ? NAMED : [SELF, ...TARGETS]) {
  rows.push(await rowFor(target));
}

const WHEN = new Date().toISOString();
const HOST = process.env.CI === 'true' ? 'a CI runner' : 'a developer checkout';

// The `measured` column is UTC, because `when` is an ISO instant and the table
// prints its date half. Worth saying out loud: this machine runs at +03, so
// between midnight and 03:00 local the column is a day behind the commit that
// carries it — git dates by local time. Three hours a night where a reader
// comparing the two would report drift that is not there.
/** What this host measured, in the shape the file keeps. */
const measured = rows.filter((r) => r.visible).map((r) => ({
  when: WHEN, host: HOST, key: r.key, name: r.name, tree: r.tree, gates: r.gates,
  window: r.window, verdicts: r.verdicts, lanes: r.lanes, adopted: r.adopted,
  // WHY there is no ledger half, in one word a later run can act on (SG-E8).
  ledgerSeen: r.ledgerSeen ?? 'absent',
  note: r.note ?? null,
}));

/** Everything already on record, from whatever host wrote it. */
const stored = existsSync(LEDGER)
  ? readFileSync(LEDGER, 'utf8').split('\n').filter((l) => l.trim() !== '')
    .map((l) => { try { return JSON.parse(l); } catch { return null; } })
    .filter((l) => l !== null)
  : [];

// The merged view: the newest measurement per repository, whoever took it.
// This is what makes a scheduled run safe — see newestPer's own note.
// `newestPer` picks the newest line WHOLE, and `carryLedger` is the one field
// that is not allowed to go backwards: a host that could not see a ledger must
// not replace the numbers of one that read it (SG-E8). The runner is that host
// — `.specgate/` is gitignored — and without this line the only row with
// evidence in it would go to `— no ledger` on the first scheduled run.
const entries = carryLedger(newestPer([...stored, ...measured]), [...stored, ...measured])
  .sort((a, b) => Number(b.adopted) - Number(a.adopted) || a.name.localeCompare(b.name));

const notes = caveats(entries.map((e) => ({ ...e, visible: true })));

const n = (value, width = 5) => String(value ?? '—').padStart(width);

function table() {
  const w = Math.max(...entries.map((e) => e.name.length), 'repository'.length);
  const lines = [
    `${'repository'.padEnd(w)}  specs  stmts  fail  gates   runs  full          quick  measured (UTC)`,
    '-'.repeat(w + 62),
  ];
  for (const e of entries) {
    const v = e.verdicts ?? { ledger: false };
    const full = v.ledger
      ? `${v.full.byVerdict.READY ?? 0}✓ ${v.full.byVerdict['NOT READY'] ?? 0}✗`
        + `${(v.full.byVerdict['CANNOT VERIFY'] ?? 0) > 0 ? ` ${v.full.byVerdict['CANNOT VERIFY']}?` : ''}`
      : '—';
    const age = staleness(e, WHEN);
    lines.push(
      `${e.name.padEnd(w)}  ${n(e.tree?.specs)}  ${n(e.tree?.statements, 5)}  ${n(e.tree?.fail, 4)}  `
      + `${`${e.gates?.usable ?? '?'}/${e.gates?.of ?? '?'}`.padStart(5)}  `
      + `${n(v.ledger ? v.runs : null, 5)}  ${full.padEnd(12)}  `
      + `${n(v.ledger ? v.quick.runs : null, 5)}  ${e.when.slice(0, 10)}`
      + (age !== null && age >= 7 ? ` (${age} days old)` : ''),
    );
    if (e.carried) {
      lines.push(
        // `e.host` and not HOST: the host that could not see it is the one
        // whose line is newest, which on a scheduled run is the runner and not
        // whoever happens to be rendering.
        `${' '.repeat(w)}  └─ not visible to ${e.host ?? 'the newest host'} on `
        + `${e.when.slice(0, 10)}; these runs are ${e.carried.host ?? 'an earlier host'}'s, `
        + `measured ${e.carried.when.slice(0, 10)}`,
      );
    } else if (e.note) {
      lines.push(`${' '.repeat(w)}  └─ ${e.note}`);
    }
  }
  return lines.join('\n');
}

function lanesOf(entry) {
  return (entry?.lanes ?? []).map((lane) => (
    `  ${lane.lane.padEnd(26)} ${String(lane.runs).padStart(4)} run(s)  `
    + `${lane.pass}✓ ${lane.fail}✗${lane.cannotVerify > 0 ? ` ${lane.cannotVerify}?` : ''}  `
    + `median ${lane.medianMs} ms  last ${lane.lastVerdict}`
  )).join('\n');
}

const adopted = entries.filter((e) => e.adopted);
const body = [
  table(),
  '',
  `the window is the last ${LIMIT} runs per repository`
  + (adopted.length > 0 && adopted[0].window?.short
    ? `; ${adopted[0].name} has ${adopted[0].window.runs}, over ${adopted[0].window.days} day(s)` : ''),
  '',
  ...(adopted.length === 0 ? ['no repository has a ledger yet, so no lane has been observed to run'] : [
    `lanes that have actually run, in ${adopted.length === 1 ? 'the one repository that has a ledger' : `${adopted.length} repositories`}:`,
    ...adopted.map((e) => (adopted.length === 1 ? lanesOf(e) : `${e.name}\n${lanesOf(e)}`)),
  ]),
  '',
  'what this table cannot tell you:',
  ...notes.map((c) => `  · ${c}`),
].join('\n');

if (flag('json')) {
  process.stdout.write(`${JSON.stringify({ entries, measured, caveats: notes, limit: LIMIT }, null, 2)}\n`);
} else {
  if (flag('write')) {
    // One line per repository THIS host could read. A row it could not see is
    // not written, which is what lets the file hold rows from several hosts
    // without any of them clearing the others.
    appendFileSync(LEDGER, `${measured.map((m) => JSON.stringify(m)).join('\n')}\n`);
    writeFileSync(DASHBOARD, [
      '# Adoption — measured, not asserted',
      '',
      '`node tools/adoption-dashboard.mjs --write` appends what the host it ran on could read to',
      '`docs/measurements/adoption.jsonl` and renders this file from the',
      '**newest line per repository**. That file is the trend — its git history is every',
      'measurement anybody ever took — and this one is a view of its newest lines.',
      '',
      'Appending rather than rewriting is not tidiness. A GitHub runner cannot see the repositories',
      "on somebody's laptop, so a scheduled job that rewrote the whole table would delete four rows",
      'every week. Each host updates its own rows instead, and a row nobody has refreshed goes',
      'STALE with its date rather than vanishing.',
      '',
      'Every number comes from a file somebody else wrote, and the three groups are three different',
      'claims: `specs`/`stmts`/`fail` are the corpus against the gate today (the tree), `gates` is how',
      'many of the fourteen could run against that config having run none of them (`doctor`), and',
      "`runs`/`full`/`quick` are that repository's own `ready` ledger — the only column that is",
      'evidence of anything having happened.',
      '',
      '```',
      body,
      '```',
      '',
      `Last written ${WHEN.slice(0, 10)} from ${HOST}.`,
      '',
    ].join('\n'));
    process.stdout.write(
      `[adoption] appended ${measured.length} row(s) to ${rel(LEDGER)}, wrote ${rel(DASHBOARD)}\n`,
    );
  }
  process.stdout.write(`${body}\n`);
}
