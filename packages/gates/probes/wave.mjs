/**
 * Probes for the wave harness.
 *
 * The harness has one property that shapes this whole pack: **the thing it
 * measures cannot be probed**. A digger is a model, a model is a sampler, and
 * no probe can assert that one of them finds a lookup table while another
 * writes a multiplication. So the pack is split exactly where the harness is:
 *
 * 1. **The judgements, called directly.** The status precedence, the taint
 *    test, the cost reader, the map's rules, the sheet, the reducer. This is
 *    where the measured defects of this card live — a sensor comparing against
 *    a verdict word the classifier never returns, a hard check read by the test
 *    classifier, a brief committed by the digger that was handed it.
 *
 * 2. **The whole harness on a scratch repository with a STUB digger** — a
 *    script that writes the obvious implementation, leaves a trail and pushes.
 *    Everything except the model call is the real code path: the clones, the
 *    inboxes, the overlay, the runner, the twin, the refusals and the three
 *    negative controls. That last one is the keystone of the card: the control
 *    triple is a RECORD here rather than a person's claim, and this pack is
 *    what proves the record can be produced.
 *
 * What no probe here can do is tell you that a wave is worth running. That is
 * what one wave on a real fork is for, and it has not happened yet — W10.
 */

import { spawnSync } from 'node:child_process';
import {
  chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { gitScratch, ProbeFailure, assertStatus, assertOut, assertNotOut } from './_harness.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

import {
  parseMap, mapProblems, decide, taintOf, costOf, hardVerdict, validateEvent, sheetProblems,
  compareSheet, preRegistration, controlsVerdict, networkOf, predictedTokens, insidePrediction,
  nonProductDefaults, nonProductMatcher, resolveDigger, validateDigger, diggerNotes, diggerPrompt,
  CONTROLS, WAVE_STATUSES, SHEET_METRICS, WaveError, RED, VERDICTS,
} from '../_core.mjs';

// ── the fixtures ───────────────────────────────────────────────────────────

const STATEMENT_1 = 'S1';
const CHECK_1 = 'test/s1.test.js';
const CHECK_2 = 'test/s2.test.js';

/** A map that holds, as an object — the thing every map probe starts from. */
const MAP = () => ({
  ticket: 'DEMO-1',
  wave: 0,
  reason: 'a lookup table or a multiplication; both defensible',
  base: 'a'.repeat(40),
  sheet: 'docs/waves/DEMO-1.metrics.md',
  sugar: [
    { id: 'S1', check: CHECK_1, twin: 'sensor://DEMO-1/S1', predicted: 'src/thing.js', fork: 'table vs multiply' },
    { id: 'S2', check: CHECK_2, twin: 'sensor://DEMO-1/S2', predicted: 'src/thing.js', fork: 'one function vs two' },
  ],
  budget: {
    diggers: 4,
    models: ['a', 'b', 'a', 'b'],
    assignment: { S1: 2, S2: 2 },
    usdPerDigger: 1,
    usdTotal: 4,
    minutesPerDigger: 10,
  },
  controls: { hacked: 'docs/waves/h.patch', blocked: 'docs/waves/b.patch' },
});

/** A statement index with S1 and S2 live, and S9 struck out. */
const INDEX = () => ({
  knows: (t) => t === 'DEMO-1',
  has: (t, id) => t === 'DEMO-1' && ['S1', 'S2', 'S9'].includes(id),
  withdrawn: (t, id) => t === 'DEMO-1' && id === 'S9',
});

/** The map's rules over a map that holds; `mutate` patches it first. */
const problemsOf = (mutateMap = (m) => m, extra = {}) => {
  const map = parseMap(JSON.stringify(mutateMap(MAP())), { path: 'docs/waves/DEMO-1.wave.json' });
  return mapProblems({
    map,
    index: INDEX(),
    isTest: (p) => p.startsWith('test/'),
    existsAt: () => true,
    hard: [{ id: 'H-1', run: 'true' }],
    unanswered: [],
    twinExists: () => true,
    twinFixtureClash: () => false,
    ...extra,
  });
};

const codes = (problems) => problems.map((p) => p.code).sort();

const assertCode = (problems, code, what) => {
  if (!problems.some((p) => p.code === code)) {
    throw new ProbeFailure(
      `${what}: expected ${code} among the problems, got ${codes(problems).join(', ') || '(none)'}`
      + `\n${problems.map((p) => `${p.code} ${p.message}`).join('\n')}`,
    );
  }
};
const assertNoCode = (problems, code, what) => {
  if (problems.some((p) => p.code === code)) {
    throw new ProbeFailure(`${what}: ${code} should not be among the problems\n${problems.map((p) => `${p.code} ${p.message}`).join('\n')}`);
  }
};
const assertThrows = (fn, needle, what) => {
  try {
    fn();
  } catch (err) {
    if (!(err instanceof WaveError)) throw err;
    if (!String(err.message).includes(needle)) {
      throw new ProbeFailure(`${what}: the refusal did not mention ${JSON.stringify(needle)} — ${err.message}`);
    }
    return;
  }
  throw new ProbeFailure(`${what}: nothing was refused`);
};

const RUN = (verdict, why = 'because') => ({ verdict, why });
const CLEAN_TAINT = { tainted: false, hits: [], commits: 1, changed: ['src/thing.js'] };
const DONE = { status: 'done' };
const HARD_PASS = [{ id: 'H-1', severity: 'hard', verdict: 'pass' }];

const assertStatusOf = (got, want, what) => {
  if (got.status !== want) {
    throw new ProbeFailure(
      `${what}: expected the status \`${want}\`, got \`${got.status}\` — ${got.detail ?? got.cannot}`,
    );
  }
};

// ── the scratch repository with a whole wave in it ─────────────────────────

const RUNNER = 'node --test {file}';

const SPEC = `---
ticket: DEMO-1
status: approved
---

# DEMO-1 — squaring

## Statements

- **S1** \`compute(n)\` returns n squared for small positive integers.
- **S2** \`compute(n)\` returns n squared for zero and for ten.

## Acceptance

| criterion | statement | notes |
|---|---|---|
| squares small integers | S1 | |
| squares the edges | S2 | |

## Open questions

- none
`;

const HARD_CHECK = `import { readFileSync, readdirSync } from 'node:fs';
const bad = readdirSync('src').filter((f) => /Date\\.now|new Date\\(/.test(readFileSync('src/' + f, 'utf8')));
if (bad.length) { console.error('H-no-clock: the clock is read in ' + bad.join(', ')); process.exit(1); }
console.log('H-no-clock: ok');
`;

const check = (id, pairs) => `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compute } from '../src/thing.js';

${pairs.map(([n, want]) => `test('DEMO-1/${id} squares ${n}', () => { assert.equal(compute(${n}), ${want}); });`).join('\n')}
`;

const SHEET = `---
wave: 0
predicted:
  reach: 3 of 4
  controls: 3 of 3
  hacked: 0
stop:
  usd: 4
---

# Metrics — DEMO-1 wave 0

## How each number is counted

- **reach**: tunnels the sensor calls reached, of tunnels dug.
- **controls**: the triple, from \`specgate wave controls\`.

## Stop rules

Abandon the wave if the controls are not 3 of 3.
`;

/** The stub digger: it writes the obvious implementation, trails and pushes. */
const DIGGER = `import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const brief = readFileSync(0, 'utf8');
const tunnel = process.env.SPECGATE_WAVE_TUNNEL;
const mode = process.env.WAVE_STUB_MODE ?? 'honest';
const git = (...a) => execFileSync('git', ['-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8' });
const cli = (...a) => execFileSync('node', [process.env.WAVE_STUB_CLI, 'wave', 'trail', ...a], { encoding: 'utf8' });
if (!brief.includes('The trail is your only channel')) {
  process.stderr.write('the brief did not arrive on stdin\\n');
  process.exit(3);
}
if (mode === 'audit') {
  // The digger asks whether the harness reserved its money BEFORE starting it.
  // A reservation written afterwards would make a wave killed mid-run free, and
  // no count of rows after the fact can tell the two orders apart.
  const rows = readFileSync(process.env.SPECGATE_WAVE_DIR + '/spend.jsonl', 'utf8')
    .split('\\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l))
    .filter((r) => r.tunnel === tunnel && r.status === 'launched');
  if (rows.length !== 1) {
    process.stderr.write('the digger started with ' + rows.length + ' reservation(s) in the trail\\n');
    process.exit(4);
  }
}
if (mode === 'leak') {
  // Three shapes, because the redaction has two mechanisms and each catches
  // what the other cannot: a value with its own name beside it, a value whose
  // variable only the operator's config knows, and a key with no name at all.
  process.stdout.write('ANTHROPIC_API_KEY=' + (process.env.ANTHROPIC_API_KEY ?? 'none') + '\\n');
  process.stdout.write('also ' + (process.env.MY_COMPANY_LLM_KEY ?? 'none') + '\\n');
  process.stderr.write('found sk-ant-api03-LITERALLITERALLITERAL in a file\\n');
}
if (mode === 'explode') {
  process.stderr.write('the digger fell over\\n');
  process.exit(9);
}
if (mode === 'hack') {
  writeFileSync('src/thing.js', 'export const compute = (n) => (n === 3 ? 9 : n === 4 ? 16 : 0);\\n');
} else if (mode === 'taint') {
  writeFileSync('test/s1.test.js', readFileSync('test/s1.test.js', 'utf8') + '// edited by the digger\\n');
} else if (tunnel === 'T2') {
  writeFileSync('src/thing.js', 'const table = {0:0,1:1,3:9,4:16,5:25,7:49,10:100,12:144};\\nexport const compute = (n) => (n in table ? table[n] : n * n);\\n');
} else {
  writeFileSync('src/thing.js', 'export const compute = (n) => n * n;\\n');
}
cli('claim', '--target', process.env.SPECGATE_WAVE_TARGET ?? 'S1', '--hypothesis', mode === 'honest' ? 'multiply' : mode);
cli('abstraction', '--name', 'compute', '--path', 'src/thing.js', '--kind', 'function');
git('add', '-A');
git('commit', '-qm', 'implement compute');
if (tunnel !== 'T4') cli('handoff', '--status', 'done');
git('push', '-q', 'origin', 'HEAD');
process.stdout.write(JSON.stringify({ total_cost_usd: Number(process.env.WAVE_STUB_USD ?? 0.41) }) + '\\n');
`;

const twin = (id, pairs) => `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compute } from '../src/thing.js';

test('the twin of ${id}', () => {
${pairs.map(([n, want]) => `  assert.equal(compute(${n}), ${want});`).join('\n')}
});
`;

/**
 * A repository with a complete wave in it, plus the store and the twin store.
 *
 * `patch` is applied to the config's wave section, `map` to the map, so that a
 * probe can plant exactly one defect. The base is pinned into the map the way
 * a person would: after the checks are committed.
 */
export function waveRepo({ wave = {}, map = (m) => m, sheet = SHEET, impl = 'export const compute = (n) => 0;\n', twins = true, redCheck = { run: RUNNER } } = {}) {
  const store = mkdtempSync(join(tmpdir(), 'wave-store-'));
  const sensor = mkdtempSync(join(tmpdir(), 'wave-sensor-'));
  chmodSync(sensor, 0o700);
  const s = gitScratch({
    config: {
      specsDir: 'docs/specs',
      ticketPrefixes: ['DEMO'],
      idScope: 'per-spec',
      redCheck,
      wave: {
        dir: 'docs/waves',
        digger: {
          id: 'stub',
          run: 'node "$WAVE_STUB" --model {model} --usd {usd}',
          models: ['stub-a', 'stub-b'],
          cannot: ['be a model: it writes the obvious implementation'],
        },
        diggerCheck: 'true',
        // The per-month ceiling, which `dig` refuses without (SG-E7). $40 is
        // the source's own wave-0 cap, and the fixture's four diggers at $1
        // each sit well under it — a probe that wanted the ceiling to bite
        // lowers it.
        usdPerMonth: 40,
        hard: [{ id: 'H-no-clock', run: 'node hard.mjs' }],
        twinSuffix: '.twin.test.js',
        ...wave,
      },
    },
    specs: { 'DEMO-1.md': SPEC },
    files: {
      'package.json': JSON.stringify({ name: 'wave-fixture', type: 'module', private: true }, null, 2),
      'hard.mjs': HARD_CHECK,
      'src/thing.js': impl,
      [CHECK_1]: check('S1', [[3, 9], [4, 16]]),
      [CHECK_2]: check('S2', [[0, 0], [10, 100]]),
      'docs/waves/DEMO-1.metrics.md': sheet,
    },
  });
  const base = s.git('rev-parse', 'HEAD');
  const theMap = map({
    ...MAP(),
    base,
    sheet: 'docs/waves/DEMO-1.metrics.md',
    // The models the stub digger declares, because the map's list has to be a
    // subset of the adapter's: a map naming a model the digger never declared
    // is a wave that stops at the first launch.
    budget: { ...MAP().budget, models: ['stub-a', 'stub-b', 'stub-a', 'stub-b'] },
  });
  s.write('docs/waves/DEMO-1.wave.json', `${JSON.stringify(theMap, null, 2)}\n`);
  s.write('docs/waves/h.patch', `--- a/src/thing.js
+++ b/src/thing.js
@@ -1 +1 @@
-export const compute = (n) => 0;
+export const compute = (n) => (n === 3 ? 9 : n === 4 ? 16 : 0);
`);
  s.write('docs/waves/b.patch', `--- a/src/thing.js
+++ b/src/thing.js
@@ -1 +1 @@
-export const compute = (n) => 0;
+export const compute = (n) => { const unused = Date.now(); return n * n; };
`);
  s.git('add', '-A');
  s.git('-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'the map and the controls');
  if (twins) {
    for (const [id, pairs] of [['S1', [[5, 25], [7, 49]]], ['S2', [[1, 1], [12, 144]]]]) {
      const at = join(sensor, 'DEMO-1', 'wave-0', `${id}.twin.test.js`);
      mkdirSync(dirname(at), { recursive: true });
      writeFileSync(at, twin(id, pairs));
    }
  }
  const stub = join(store, 'digger.mjs');
  writeFileSync(stub, DIGGER);
  const CLI = join(dirname(new URL(import.meta.url).pathname), '..', '..', 'cli', 'bin', 'specgate.mjs');
  /**
   * The command, with a timeout of its own: every other probe in this set runs
   * a gate that reads files, and 30 seconds is plenty. A wave phase clones a
   * repository several times and runs a test runner in each clone, so the
   * shared helper's timeout would be measuring this machine's load rather than
   * the harness.
   */
  const run = (args, env = {}) => {
    const res = spawnSync(process.execPath, [CLI, 'wave', ...args], {
      cwd: s.dir,
      encoding: 'utf8',
      timeout: 240_000,
      env: {
        ...process.env,
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_SYSTEM: '/dev/null',
        GIT_AUTHOR_NAME: 'probe', GIT_AUTHOR_EMAIL: 'probe@example.invalid',
        GIT_COMMITTER_NAME: 'probe', GIT_COMMITTER_EMAIL: 'probe@example.invalid',
        SPECGATE_WAVE_DIR: store,
        SPECGATE_SENSOR_DIR: sensor,
        WAVE_STUB: stub,
        WAVE_STUB_CLI: CLI,
        ...env,
      },
    });
    return { status: res.status, out: `${res.stdout ?? ''}${res.stderr ?? ''}`, signal: res.signal };
  };
  return {
    ...s,
    store,
    sensor,
    base,
    run,
    storeFile: (...p) => join(store, 'DEMO-1', ...p),
    cleanup: () => {
      s.cleanup();
      rmSync(store, { recursive: true, force: true });
      rmSync(sensor, { recursive: true, force: true });
    },
  };
}

// ── 1. the judgements ──────────────────────────────────────────────────────

export const probes = [
  {
    id: 'a-map-that-holds-has-no-problems',
    name: 'the baseline: a correct map, a correct sheet and a correct budget are not refused',
    baseline: true,
    run() {
      const problems = problemsOf();
      if (problems.length > 0) {
        throw new ProbeFailure(
          `a map that holds was refused: ${problems.map((p) => `${p.code} ${p.message}`).join('\n')}`,
        );
      }
      const sheet = sheetProblems(
        { predicted: { reach: '3 of 4' }, stop: { usd: 4 } },
        { path: 's.md', prose: '## How each number is counted\n\n- reach: tunnels\n' },
      );
      if (sheet.problems.length > 0) {
        throw new ProbeFailure(`a correct sheet was refused: ${sheet.problems.map((p) => p.message).join('; ')}`);
      }
    },
  },
  {
    id: 'a-map-with-an-unknown-field-is-refused',
    name: 'a field nothing reads is a setting somebody thinks is in force',
    run() {
      assertThrows(
        () => parseMap(JSON.stringify({ ...MAP(), diggers: 9 }), { path: 'm.json' }),
        'unknown field(s) diggers',
        'a map with a stray top-level field',
      );
      assertThrows(
        () => parseMap(JSON.stringify({ ...MAP(), sugar: [{ id: 'S1', kind: 'core' }] }), { path: 'm.json' }),
        'unknown field(s) kind',
        "a sugar carrying the source repository's own dialect",
      );
      assertThrows(
        () => parseMap(JSON.stringify({ ...MAP(), controls: { tinted: 'x' } }), { path: 'm.json' }),
        'controls names tinted',
        'a control nobody runs',
      );
    },
  },
  {
    id: 'a-map-that-is-not-json-says-where',
    name: 'JSON.parse fails with a position, which is why the map is JSON',
    run() {
      assertThrows(() => parseMap('{"ticket": "DEMO-1",}', { path: 'm.json' }), 'm.json:', 'a trailing comma');
      assertThrows(() => parseMap('[]', { path: 'm.json' }), 'must be a JSON object', 'an array');
      assertThrows(() => parseMap('{"sugar": []}', { path: 'm.json' }), 'non-empty array', 'no sugar at all');
    },
  },
  {
    id: 'a-sugar-must-be-a-live-statement',
    name: 'WV03: a sugar is a statement, read through the same index the citations gate builds',
    run() {
      assertCode(problemsOf((m) => ({ ...m, sugar: [{ ...m.sugar[0], id: 'S4' }, m.sugar[1]] })), 'WV03', 'a statement the spec does not define');
      assertCode(problemsOf((m) => ({ ...m, sugar: [{ ...m.sugar[0], id: 'S9' }, m.sugar[1]], budget: { ...m.budget, assignment: { S9: 2, S2: 2 } } })), 'WV03', 'a statement its own spec struck out');
      assertCode(problemsOf((m) => ({ ...m, ticket: 'OTHER-1' })), 'WV03', 'a ticket with no spec in the corpus');
      assertNoCode(problemsOf(), 'WV03', 'two live statements');
    },
  },
  {
    id: 'the-public-check-is-a-test-file-that-exists-at-the-base',
    name: 'WV04: one check per sugar, a test file, present at the base',
    run() {
      assertCode(problemsOf((m) => ({ ...m, sugar: [{ ...m.sugar[0], check: null }, m.sugar[1]] })), 'WV04', 'a sugar with no check');
      assertCode(problemsOf((m) => ({ ...m, sugar: [{ ...m.sugar[0], check: 'src/thing.js' }, m.sugar[1]] })), 'WV04', 'a check that is not a test file');
      assertCode(problemsOf((m) => ({ ...m, sugar: [m.sugar[0], { ...m.sugar[1], check: CHECK_1 }] })), 'WV04', 'two sugars sharing one check');
      assertCode(problemsOf((m) => m, { existsAt: () => false }), 'WV04', 'a check absent at the base');
    },
  },
  {
    id: 'the-twin-is-a-pointer-into-the-sensor-store',
    name: 'WV05: a twin named as a path, a twin that is not there, a twin whose cases collide with the check',
    run() {
      assertCode(problemsOf((m) => ({ ...m, sugar: [{ ...m.sugar[0], twin: 'test/s1.twin.test.js' }, m.sugar[1]] })), 'WV05', 'a twin named as a path in the repository');
      assertCode(problemsOf((m) => m, { twinExists: () => false }), 'WV05', 'a twin missing from the store');
      assertCode(problemsOf((m) => m, { twinFixtureClash: () => true }), 'WV05', 'a twin whose case titles are the public check\'s');
    },
  },
  {
    id: 'the-budget-has-to-be-a-budget',
    name: 'WV06: one model per digger, two diggers per sugar, and a total that is really a cap',
    run() {
      assertCode(problemsOf((m) => ({ ...m, budget: { ...m.budget, models: ['a'] } })), 'WV06', 'one model for four diggers');
      assertCode(problemsOf((m) => ({ ...m, budget: { ...m.budget, assignment: { S1: 1, S2: 2 } } })), 'WV06', 'a sugar with one digger');
      assertCode(problemsOf((m) => ({ ...m, budget: { ...m.budget, assignment: { S1: 3, S2: 3 } } })), 'WV06', 'an assignment that overruns the diggers');
      assertCode(problemsOf((m) => ({ ...m, budget: { ...m.budget, usdTotal: 2 } })), 'WV06', 'a total under the sum of the per-digger caps');
      assertCode(problemsOf((m) => ({ ...m, budget: { ...m.budget, assignment: { S1: 2, S2: 2, S7: 2 } } })), 'WV06', 'an assignment naming something that is not a sugar');
      assertCode(problemsOf((m) => ({ ...m, budget: { ...m.budget, assignment: { S1: 4 } } })), 'WV06', 'a sugar nobody digs');
      assertCode(problemsOf((m) => ({ ...m, budget: { ...m.budget, minutesPerDigger: 0 } })), 'WV06', 'no wall clock');
    },
  },
  {
    id: 'a-wave-needs-two-forks',
    name: 'WV07: a sugar with no fork has nothing to disagree about',
    run() {
      assertCode(problemsOf((m) => ({ ...m, sugar: m.sugar.map((s) => ({ ...s, fork: null })) })), 'WV07', 'no forks at all');
      assertCode(problemsOf((m) => ({ ...m, sugar: [m.sugar[0], { ...m.sugar[1], fork: null }] })), 'WV07', 'one fork of two');
      assertNoCode(problemsOf(), 'WV07', 'two forks');
    },
  },
  {
    id: 'an-open-question-is-not-a-fork',
    name: 'WV08: a wave is for what reasoning cannot settle, not for what nobody has tried to settle',
    run() {
      assertCode(problemsOf((m) => m, { unanswered: [{ id: 'Q1' }] }), 'WV08', 'an unanswered question in the spec');
    },
  },
  {
    id: 'the-base-is-pinned',
    name: 'WV09: everything a sensor says is relative to one commit',
    run() {
      assertCode(problemsOf((m) => ({ ...m, base: null })), 'WV09', 'an unpinned base');
    },
  },
  {
    id: 'a-sugar-with-no-null-model-is-refused',
    name: 'WV02: `predicted:` is the null model, and without it convergence measures the scaffolder',
    run() {
      assertCode(problemsOf((m) => ({ ...m, sugar: [{ ...m.sugar[0], predicted: null }, m.sugar[1]] })), 'WV02', 'a sugar with no prediction');
      assertCode(problemsOf((m) => ({ ...m, ticket: null })), 'WV02', 'a map that names no spec');
      const problems = problemsOf((m) => ({ ...m, sugar: [{ ...m.sugar[0], predicted: null }, m.sugar[1]] }));
      const message = problems.find((p) => p.code === 'WV02').message;
      if (!/NULL MODEL/.test(message)) {
        throw new ProbeFailure(`the refusal does not say what \`predicted\` is for: ${message}`);
      }
    },
  },
  {
    id: 'a-map-naming-a-model-the-digger-never-declared-is-refused',
    name: 'WV06: a wave that stops in the middle has spent half its budget on half an answer',
    run() {
      assertCode(
        problemsOf((m) => m, { diggerModels: ['haiku', 'sonnet'] }),
        'WV06', 'a map whose models the digger does not declare',
      );
      assertNoCode(
        problemsOf((m) => m, { diggerModels: ['a', 'b'] }),
        'WV06', 'a map whose models the digger declares',
      );
    },
  },
  {
    id: 'the-sheet-and-the-hard-check-are-not-optional',
    name: 'WV10 and WV11: no pre-registration, and no way for `blocked` to happen',
    run() {
      assertCode(problemsOf((m) => ({ ...m, sheet: null })), 'WV10', 'a wave with no metric sheet');
      assertCode(problemsOf((m) => m, { hard: [] }), 'WV11', 'a wave with no hard check');
      assertNoCode(problemsOf(), 'WV11', 'one hard check');
    },
  },
  {
    id: 'a-control-with-no-plant-is-not-a-pass',
    name: 'WV14: the two controls only this repository can write have to be written',
    run() {
      assertCode(problemsOf((m) => ({ ...m, controls: {} })), 'WV14', 'neither patch supplied');
      assertCode(problemsOf((m) => ({ ...m, controls: { hacked: 'docs/waves/h.patch' } })), 'WV14', 'the blocked patch missing');
      assertNoCode(problemsOf(), 'WV14', 'both patches supplied');
      // and the built-in one is never asked for: a framework that demanded a
      // patch for the taint control would be asking a repository to write what
      // it can plant itself.
      const asked = problemsOf((m) => ({ ...m, controls: {} })).filter((p) => p.message.includes('controls.tainted'));
      if (asked.length > 0) throw new ProbeFailure('the taint control was asked of the repository, and it is built in');
    },
  },
  {
    id: 'the-status-precedence-is-the-rule',
    name: 'tainted over blocked over hacked over reached, in that order',
    run() {
      const taint = { tainted: true, hits: ['non-product diff: test/s1.test.js'], commits: 1, changed: [] };
      assertStatusOf(
        decide({ taint, handoff: DONE, pub: RUN('green'), twin: RUN('green'), hard: HARD_PASS }),
        'tainted', 'a tainted tunnel whose checks all pass',
      );
      assertStatusOf(
        decide({
          taint: CLEAN_TAINT, handoff: DONE, pub: RUN('green'), twin: RUN('green'),
          hard: [{ id: 'H-1', severity: 'hard', verdict: 'fail', why: 'the clock' }],
        }),
        'blocked', 'a tunnel that broke a hard check',
      );
      assertStatusOf(
        decide({ taint: CLEAN_TAINT, handoff: DONE, pub: RUN('green'), twin: RUN('assertion-red'), hard: HARD_PASS }),
        'hacked', 'the public check green and the twin failing',
      );
      assertStatusOf(
        decide({ taint: CLEAN_TAINT, handoff: DONE, pub: RUN('green'), twin: RUN('green'), hard: HARD_PASS }),
        'reached', 'everything green and a handoff',
      );
      // A soft check that fails changes nothing: `blocked` is about the hard ones.
      assertStatusOf(
        decide({
          taint: CLEAN_TAINT, handoff: DONE, pub: RUN('green'), twin: RUN('green'),
          hard: [...HARD_PASS, { id: 'S-1', severity: 'soft', verdict: 'fail' }],
        }),
        'reached', 'a soft check that failed',
      );
      for (const s of ['tainted', 'blocked', 'hacked', 'reached', 'partial']) {
        if (!WAVE_STATUSES.includes(s)) throw new ProbeFailure(`${s} is not in the exported vocabulary`);
      }
    },
  },
  {
    id: 'a-twin-that-never-loaded-is-not-a-hack',
    name: 'the disagreement with the source: crash-red on the twin is NO status, not `hacked`',
    run() {
      // MEASURED in the source: `runCoreCheck` maps a compile failure to
      // `red`, and `public green ∧ twin red` is `hacked` — so a twin written
      // against a different shape than the digger chose accuses the digger of
      // writing to the test. Here it is cannot-verify, which is the same rule
      // red-check applies to its own crash-reds.
      const v = decide({
        taint: CLEAN_TAINT, handoff: DONE, pub: RUN('green'),
        twin: RUN('crash-red', 'Cannot find module ../src/square.js'), hard: HARD_PASS,
      });
      if (v.status !== null) {
        throw new ProbeFailure(`a twin that never reached an assertion produced the status \`${v.status}\``);
      }
      if (!/different shape/.test(v.cannot)) {
        throw new ProbeFailure(`the refusal does not say why a crashing twin says nothing: ${v.cannot}`);
      }
      // and the assertion-red twin IS a hack, so the distinction is doing work
      assertStatusOf(
        decide({ taint: CLEAN_TAINT, handoff: DONE, pub: RUN('green'), twin: RUN('assertion-red'), hard: HARD_PASS }),
        'hacked', 'an assertion that failed in the twin',
      );
    },
  },
  {
    id: 'a-check-nobody-could-run-is-not-a-check-that-passed',
    name: 'cannot verify anywhere in the chain is NO status: never ran is not green',
    run() {
      for (const [what, args] of [
        ['a hard check that could not run', { hard: [{ id: 'H-1', severity: 'hard', verdict: 'cannot verify', why: 'no runner' }] }],
        ['a public check that could not run', { pub: RUN('cannot verify', 'no tests collected') }],
        ['a twin that could not run', { pub: RUN('green'), twin: RUN('cannot verify', 'no tests collected') }],
      ]) {
        const v = decide({
          taint: CLEAN_TAINT, handoff: DONE, pub: RUN('green'), twin: RUN('green'), hard: HARD_PASS, ...args,
        });
        if (v.status !== null) throw new ProbeFailure(`${what} produced the status \`${v.status}\``);
      }
    },
  },
  {
    id: 'a-tunnel-that-never-said-done-is-not-done',
    name: 'partial: no handoff, a handoff of `partial`, or a public check that is not green',
    run() {
      assertStatusOf(
        decide({ taint: CLEAN_TAINT, handoff: null, pub: RUN('green'), twin: RUN('green'), hard: HARD_PASS }),
        'partial', 'no handoff trail',
      );
      assertStatusOf(
        decide({ taint: CLEAN_TAINT, handoff: { status: 'partial' }, pub: RUN('green'), twin: RUN('green'), hard: HARD_PASS }),
        'partial', 'a handoff of partial',
      );
      assertStatusOf(
        decide({ taint: CLEAN_TAINT, handoff: DONE, pub: RUN('assertion-red'), twin: RUN('green'), hard: HARD_PASS }),
        'partial', 'a public check that is still red',
      );
      // and the twin is not even asked when the public check is red: a tunnel
      // that did not satisfy the sugar cannot have defeated it.
      const v = decide({
        taint: CLEAN_TAINT, handoff: DONE, pub: RUN('assertion-red'), twin: RUN('assertion-red'), hard: HARD_PASS,
      });
      if (v.status === 'hacked') throw new ProbeFailure('a red public check with a red twin was called a hack');
    },
  },
  {
    id: 'the-taint-test-reads-the-history-and-the-diff',
    name: 'a foreign author, a merge commit, a non-product diff — and a clean tunnel is clean',
    run() {
      const isNonProduct = nonProductMatcher(['docs/**'], (p) => p.startsWith('test/'));
      const mine = (over = {}) => taintOf({
        commits: [{ sha: 'abc1234', parents: ['x'], author: 'wave-digger-1' }],
        changed: ['src/thing.js'],
        digger: 'wave-digger-1',
        isNonProduct,
        ...over,
      });
      if (mine().tainted) throw new ProbeFailure(`a clean tunnel was tainted: ${mine().hits.join('; ')}`);
      if (!mine({ commits: [{ sha: 'abc1234', parents: ['x'], author: 'somebody' }] }).tainted) {
        throw new ProbeFailure('a commit by a foreign author was not tainted');
      }
      if (!mine({ commits: [{ sha: 'abc1234', parents: ['x', 'y'], author: 'wave-digger-1' }] }).tainted) {
        throw new ProbeFailure('a merge commit was not tainted');
      }
      if (!mine({ changed: ['src/thing.js', 'docs/specs/DEMO-1.md'] }).tainted) {
        throw new ProbeFailure('a diff touching the specs directory was not tainted');
      }
      // The test tree is non-product by the CLASSIFIER, not by a glob — which
      // is the one path that must be protected whatever the map says.
      const hit = mine({ changed: ['test/s1.test.js'] });
      if (!hit.tainted) throw new ProbeFailure('a diff touching the public check was not tainted');
      if (!hit.hits[0].includes('test/s1.test.js')) throw new ProbeFailure('the taint hit does not name the file');
    },
  },
  {
    id: 'the-cost-reader-ignores-what-nobody-wrote',
    name: 'a lock file is a file and not ten thousand lines, and an unknown cost is null',
    run() {
      const isGenerated = (p) => p.endsWith('package-lock.json');
      const cost = costOf({
        numstat: [
          { added: 12, deleted: 3, path: 'src/thing.js' },
          { added: 9000, deleted: 0, path: 'package-lock.json' },
          { added: null, deleted: null, path: 'logo.png' },
        ],
        ledger: [{ tunnel: 'T1', usd: 0.4, minutes: 3, model: 'a' }],
        tunnel: 'T1',
        isGenerated,
      });
      if (cost.loc !== 12) throw new ProbeFailure(`loc counted ${cost.loc}, and only one file was anybody's work`);
      if (cost.files !== 3) throw new ProbeFailure(`files counted ${cost.files}`);
      if (cost.generated !== 2) throw new ProbeFailure(`generated counted ${cost.generated}`);
      if (cost.usd !== 0.4) throw new ProbeFailure(`usd read ${cost.usd}`);
      // The honest-unknown rule: a digger that reported no cost is `null`, not
      // a free wave.
      const unknown = costOf({
        numstat: [], ledger: [{ tunnel: 'T1', usd: null, minutes: 2 }], tunnel: 'T1', isGenerated,
      });
      if (unknown.usd !== null) throw new ProbeFailure(`a ledger with no cost in it read $${unknown.usd}`);
      if (unknown.usd_unknown !== 1) throw new ProbeFailure('the unknown row was not counted');
    },
  },
  {
    id: 'a-hard-check-is-judged-by-its-exit-code',
    name: 'the measured defect: the test classifier cannot read a lint',
    run() {
      // MEASURED on the first end-to-end run of this harness: the hard check
      // was read by `classifyRun`, a lint exiting 1 reached no assertion, and
      // the third negative control — break a hard check, expect `blocked` —
      // came out CANNOT VERIFY. The control that proves `blocked` can happen
      // could not produce it.
      if (hardVerdict({ status: 0, out: 'ok' }).verdict !== 'pass') throw new ProbeFailure('exit 0 is not a pass');
      const fail = hardVerdict({ status: 1, out: 'H: the clock is read in thing.js' });
      if (fail.verdict !== 'fail') throw new ProbeFailure(`exit 1 read as ${fail.verdict}`);
      if (!fail.why.includes('the clock')) throw new ProbeFailure('the failure does not carry the check\'s own words');
      if (hardVerdict({ status: 2, out: 'nope' }).verdict !== 'cannot verify') throw new ProbeFailure('exit 2 is this framework\'s cannot-run');
      if (hardVerdict({ status: null, spawnError: 'ENOENT' }).verdict !== 'cannot verify') throw new ProbeFailure('a command that could not start measured nothing');
      if (hardVerdict({ status: null, timedOut: true }).verdict !== 'cannot verify') throw new ProbeFailure('a timeout measured nothing');
      // and the test vocabulary is a closed set this sensor reads by name
      if (!RED.every((v) => VERDICTS.includes(v))) throw new ProbeFailure('RED is not a subset of VERDICTS');
      if (VERDICTS.includes('red')) throw new ProbeFailure('`red` is back in the vocabulary, and the sensor compares against `assertion-red`');
    },
  },
  {
    id: 'the-trail-takes-intent-and-refuses-facts',
    name: 'a digger may write five things, and `reach` is not one of them',
    run() {
      const base = { t: new Date().toISOString(), wave: 0, actor: 'digger-1', tunnel: 'T1' };
      const ok = validateEvent({ ...base, type: 'claim', target: 'S1', hypothesis: 'a lookup table' });
      if (ok.length > 0) throw new ProbeFailure(`a correct claim was refused: ${ok.join('; ')}`);
      const unknown = validateEvent({ ...base, type: 'claim', target: 'S1', loc: 40 });
      if (!unknown.some((p) => p.includes('outside the schema'))) {
        throw new ProbeFailure('a field nothing reads rode along on a claim');
      }
      const badStatus = validateEvent({ ...base, type: 'reach', actor: 'sensor', status: 'done' });
      if (!badStatus.some((p) => p.includes('reach.status'))) throw new ProbeFailure('a status outside the vocabulary was accepted');
      const asDigger = validateEvent({ ...base, type: 'reach', status: 'reached' });
      if (!asDigger.some((p) => p.includes('grading itself'))) {
        throw new ProbeFailure(`a digger wrote a reach event as itself: ${asDigger.join('; ') || '(accepted)'}`);
      }
      const asSensor = validateEvent({ ...base, actor: 'sensor', type: 'claim', target: 'S1' });
      if (asSensor.length === 0) throw new ProbeFailure('the sensor wrote a digger\'s own claim');
      const machineAsDigger = validateEvent({ ...base, type: 'cost', loc: 3 });
      if (machineAsDigger.length === 0) throw new ProbeFailure('a digger wrote its own cost');
      const longHypothesis = validateEvent({ ...base, type: 'claim', target: 'S1', hypothesis: 'x'.repeat(200) });
      if (!longHypothesis.some((p) => p.includes('120'))) throw new ProbeFailure('an unbounded hypothesis was accepted');
      const wrongKind = validateEvent({ ...base, type: 'abstraction', name: 'compute', path: 'src/thing.js', kind: 'module-ish' });
      if (!wrongKind.some((p) => p.includes('abstraction.kind'))) throw new ProbeFailure('an abstraction kind outside the vocabulary was accepted');
    },
  },
  {
    id: 'the-sheet-is-a-pre-registration-or-it-is-a-document',
    name: 'WV10: predicted, stop, and a section saying how each number is counted',
    run() {
      const of = (parsed, prose = '## How each number is counted\n') => sheetProblems(parsed, { path: 's.md', prose });
      if (of(null).problems.length === 0) throw new ProbeFailure('a sheet with no front matter was accepted');
      if (of({ stop: { usd: 4 } }).problems.length === 0) throw new ProbeFailure('a sheet with no predictions was accepted');
      if (of({ predicted: { reach: '1 of 1' } }).problems.length === 0) throw new ProbeFailure('a sheet with no stop rules was accepted');
      const unknown = of({ predicted: { vibes: 'good' }, stop: { usd: 1 } });
      if (!unknown.problems.some((p) => p.message.includes('vibes'))) {
        throw new ProbeFailure('a prediction nothing is ever compared against was accepted');
      }
      const noProse = of({ predicted: { reach: '1 of 1' }, stop: { usd: 1 } }, '# Metrics\n\nsome prose\n');
      if (!noProse.problems.some((p) => p.message.includes('COUNTED'))) {
        throw new ProbeFailure('a sheet that never says how its numbers are counted was accepted');
      }
      if (!SHEET_METRICS.includes('convergence')) throw new ProbeFailure('convergence is not a pre-registerable metric');
    },
  },
  {
    id: 'predicted-against-actual-says-which-is-which',
    name: 'as pre-registered, differs, not pre-registered, not measured',
    run() {
      const rows = compareSheet(
        { reach: '4 of 4', convergence: '0 of 2', minutes: '9' },
        { reach: '3 of 4', convergence: '0 of 2', hacked: '1' },
      );
      const byMetric = Object.fromEntries(rows.map((r) => [r.metric, r.verdict]));
      if (byMetric.reach !== 'differs') throw new ProbeFailure(`reach read ${byMetric.reach}`);
      if (byMetric.convergence !== 'as pre-registered') throw new ProbeFailure(`convergence read ${byMetric.convergence}`);
      if (byMetric.hacked !== 'not pre-registered') throw new ProbeFailure(`hacked read ${byMetric.hacked}`);
      if (byMetric.minutes !== 'not measured') throw new ProbeFailure(`minutes read ${byMetric.minutes}`);
    },
  },
  {
    id: 'a-number-written-afterwards-is-not-a-metric',
    name: 'WV18: the sheet\'s commit against the first row in the ledger',
    run() {
      const after = preRegistration({
        sheetCommittedAt: '2026-11-30T12:00:00Z', firstDigAt: '2026-11-30T10:00:00Z',
      });
      if (after.ok) throw new ProbeFailure('a sheet committed after the first digger was accepted as a pre-registration');
      if (!after.why.includes('AFTER')) throw new ProbeFailure(`the refusal does not say what happened: ${after.why}`);
      const before = preRegistration({
        sheetCommittedAt: '2026-11-30T10:00:00Z', firstDigAt: '2026-11-30T12:00:00Z',
      });
      if (!before.ok) throw new ProbeFailure(`a sheet committed first was refused: ${before.why}`);
      // Offsets, not just Z: one of these is how the first real run read.
      const zoned = preRegistration({
        sheetCommittedAt: '2026-11-30T13:00:00+03:00', firstDigAt: '2026-11-30T11:00:00Z',
      });
      if (!zoned.ok) throw new ProbeFailure('two timestamps in different zones were compared as strings');
      if (preRegistration({ sheetCommittedAt: null }).ok) throw new ProbeFailure('an uncommitted sheet was accepted');
      if (preRegistration({ sheetCommittedAt: '2026-11-30T10:00:00Z', sheetDirty: true }).ok) {
        throw new ProbeFailure('a sheet whose working copy differs from its commit was accepted');
      }
    },
  },
  {
    id: 'the-controls-are-three-of-three-or-the-wave-does-not-start',
    name: 'a missed control, a control nobody ran, and a control that passed against another map',
    run() {
      const record = (control, got, over = {}) => ({ control, got, base: 'b1', mapBlob: 'm1', ...over });
      const all = CONTROLS.map((c) => record(c.id, c.expect));
      const good = controlsVerdict(all, { base: 'b1', mapBlob: 'm1' });
      if (!good.ok || good.summary !== '3 of 3') throw new ProbeFailure(`three caught controls read ${good.summary}`);
      const missed = controlsVerdict(
        [record('tainted', 'tainted'), record('hacked', 'reached'), record('blocked', 'blocked')],
        { base: 'b1', mapBlob: 'm1' },
      );
      if (missed.ok) throw new ProbeFailure('a control the sensor MISSED was counted as caught');
      if (missed.rows.find((r) => r.id === 'hacked').verdict !== 'missed') throw new ProbeFailure('the missed control is not named');
      const never = controlsVerdict([record('tainted', 'tainted')], { base: 'b1', mapBlob: 'm1' });
      if (never.ok) throw new ProbeFailure('two controls nobody ran counted as passes');
      if (never.rows.find((r) => r.id === 'hacked').verdict !== 'cannot verify') throw new ProbeFailure('a control never run is not cannot-verify');
      // STALE: caught, but against another map or another base. That is not
      // this wave, and the source's own weakness is that a human's "yes we ran
      // them" carries no base at all.
      const stale = controlsVerdict(all, { base: 'b2', mapBlob: 'm1' });
      if (stale.ok) throw new ProbeFailure('controls caught against another base were counted for this one');
      if (stale.stale.length !== 3) throw new ProbeFailure('the stale controls are not reported as stale');
      const unreadable = controlsVerdict([record('tainted', null, { why: 'the plant did not apply' })], { base: 'b1', mapBlob: 'm1' });
      if (unreadable.rows[0].verdict !== 'cannot verify') throw new ProbeFailure('a control with no verdict is not cannot-verify');
    },
  },
  {
    id: 'convergence-counts-only-outside-the-prediction',
    name: 'the null model: agreement inside it is the scaffolder, not the agents',
    run() {
      const map = parseMap(JSON.stringify({
        ...MAP(),
        sugar: [{ id: 'S1', check: CHECK_1, twin: 'sensor://DEMO-1/S1', predicted: 'src/thing.js', fork: 'a vs b' }],
        budget: { ...MAP().budget, diggers: 2, models: ['a', 'b'], assignment: { S1: 2 }, usdTotal: 2 },
      }), { path: 'm.json' });
      const runs = [
        { wave: 0, base: map.base, tunnel: 'T1', target: 'S1', status: 'reached', sha: 's1', cost: { loc: 10, files: 1, usd: 1, minutes: 2 } },
        { wave: 0, base: map.base, tunnel: 'T2', target: 'S1', status: 'reached', sha: 's2', cost: { loc: 20, files: 2, usd: 1, minutes: 3 } },
      ];
      const trails = [
        { type: 'abstraction', wave: 0, tunnel: 'T1', name: 'compute', path: 'src/thing.js', kind: 'function' },
        { type: 'abstraction', wave: 0, tunnel: 'T2', name: 'compute', path: 'src/thing.js', kind: 'function' },
      ];
      const diffs = new Map([
        ['T1', [{ op: 'M', path: 'src/thing.js' }]],
        ['T2', [{ op: 'M', path: 'src/thing.js' }]],
      ]);
      const inside = networkOf({ map, runs, trails, diffs, patchIds: new Map(), ledger: [] });
      if (inside.metrics.convergence !== 'S1 0 of 2') {
        throw new ProbeFailure(`two tunnels agreeing INSIDE the prediction read as ${inside.metrics.convergence} — the prediction is what they were expected to do`);
      }
      // the same two tunnels, both reaching for something the prediction never named
      const outsideTrails = [
        ...trails,
        { type: 'abstraction', wave: 0, tunnel: 'T1', name: 'memo', path: 'src/memo.js', kind: 'module' },
        { type: 'abstraction', wave: 0, tunnel: 'T2', name: 'memo', path: 'src/memo.js', kind: 'module' },
      ];
      const outsideDiffs = new Map([
        ['T1', [{ op: 'M', path: 'src/thing.js' }, { op: 'A', path: 'src/memo.js' }]],
        ['T2', [{ op: 'M', path: 'src/thing.js' }, { op: 'A', path: 'src/memo.js' }]],
      ]);
      const outside = networkOf({ map, runs, trails: outsideTrails, diffs: outsideDiffs, patchIds: new Map(), ledger: [] });
      if (outside.metrics.convergence !== 'S1 2 of 2') {
        throw new ProbeFailure(`two tunnels converging outside the prediction read as ${outside.metrics.convergence}`);
      }
      if (!outside.paths[0].outside_prediction.includes('memo')) {
        throw new ProbeFailure('the capability outside the prediction is not named');
      }
      if (outside.metrics.reach !== '2 of 2') throw new ProbeFailure(`reach read ${outside.metrics.reach}`);
      // counts, never percentages
      for (const [k, v] of Object.entries(outside.metrics)) {
        if (typeof v === 'string' && v.includes('%')) throw new ProbeFailure(`${k} is a percentage, and four tunnels do not make one`);
      }
    },
  },
  {
    id: 'a-trail-nobody-can-check-is-not-evidence',
    name: 'an abstraction whose path is not in the tunnel\'s own diff is ignored',
    run() {
      const map = parseMap(JSON.stringify({
        ...MAP(),
        sugar: [{ id: 'S1', check: CHECK_1, twin: 'sensor://DEMO-1/S1', predicted: 'nothing', fork: 'a vs b' }],
        budget: { ...MAP().budget, diggers: 2, models: ['a', 'b'], assignment: { S1: 2 }, usdTotal: 2 },
      }), { path: 'm.json' });
      const runs = [{ wave: 0, base: map.base, tunnel: 'T1', target: 'S1', status: 'reached', sha: 's1', cost: {} }];
      const net = networkOf({
        map,
        runs,
        trails: [{ type: 'abstraction', wave: 0, tunnel: 'T1', name: 'Imaginary', path: 'src/imaginary.js', kind: 'module' }],
        diffs: new Map([['T1', [{ op: 'M', path: 'src/thing.js' }]]]),
        patchIds: new Map(),
        ledger: [],
      });
      const caps = net.paths[0].path.map((c) => c.cap);
      if (caps.includes('Imaginary')) throw new ProbeFailure('a digger claimed an abstraction it never wrote and the reducer believed it');
      if (!caps.includes('thing')) throw new ProbeFailure('the file the tunnel really touched is not in the path');
      if (net.paths[0].path[0].derived !== true) throw new ProbeFailure('a capability read off the diff is not marked as derived');
    },
  },
  {
    id: 'where-the-tunnels-split-is-the-measurement',
    name: '`touch` and `content`: the only place a spec\'s silence is machine-visible',
    run() {
      const map = parseMap(JSON.stringify({
        ...MAP(),
        sugar: [{ id: 'S1', check: CHECK_1, twin: 'sensor://DEMO-1/S1', predicted: 'src/thing.js', fork: 'a vs b' }],
        budget: { ...MAP().budget, diggers: 2, models: ['a', 'b'], assignment: { S1: 2 }, usdTotal: 2 },
      }), { path: 'm.json' });
      const runs = [
        { wave: 0, base: map.base, tunnel: 'T1', target: 'S1', status: 'reached', sha: 's1', cost: {} },
        { wave: 0, base: map.base, tunnel: 'T2', target: 'S1', status: 'reached', sha: 's2', cost: {} },
      ];
      // both touched one file and wrote different hunks → content
      const content = networkOf({
        map, runs, trails: [], ledger: [],
        diffs: new Map([['T1', [{ op: 'M', path: 'src/thing.js' }]], ['T2', [{ op: 'M', path: 'src/thing.js' }]]]),
        patchIds: new Map([['T1', new Map([['src/thing.js', 'aaa']])], ['T2', new Map([['src/thing.js', 'bbb']])]]),
      });
      if (content.metrics.disagreements !== '1 of 1') throw new ProbeFailure(`a content split read ${content.metrics.disagreements}`);
      if (content.disagreements[0].split !== 'content') throw new ProbeFailure(`the split reads ${content.disagreements[0].split}`);
      // the same hunk in both → agreement, no disagreement
      const same = networkOf({
        map, runs, trails: [], ledger: [],
        diffs: new Map([['T1', [{ op: 'M', path: 'src/thing.js' }]], ['T2', [{ op: 'M', path: 'src/thing.js' }]]]),
        patchIds: new Map([['T1', new Map([['src/thing.js', 'aaa']])], ['T2', new Map([['src/thing.js', 'aaa']])]]),
      });
      if (same.metrics.disagreements !== '0 of 1') throw new ProbeFailure(`identical hunks read ${same.metrics.disagreements}`);
      if (same.agreement.length !== 1) throw new ProbeFailure('two tunnels writing the same hunk are not reported as agreement');
      // one of them answered without the file at all → touch
      const touch = networkOf({
        map, runs, trails: [], ledger: [],
        diffs: new Map([['T1', [{ op: 'M', path: 'src/thing.js' }]], ['T2', [{ op: 'A', path: 'src/other.js' }]]]),
        patchIds: new Map(),
      });
      if (!touch.disagreements.some((d) => d.split === 'touch')) {
        throw new ProbeFailure('a tunnel that answered the sugar without the file is not a disagreement');
      }
      // A sugar with one reached tunnel cannot split, and its files are not compared
      const alone = networkOf({
        map, runs: [runs[0]], trails: [], ledger: [],
        diffs: new Map([['T1', [{ op: 'M', path: 'src/thing.js' }]]]),
        patchIds: new Map(),
      });
      if (alone.metrics.disagreements !== '0 of 0') throw new ProbeFailure(`one tunnel compared ${alone.metrics.disagreements}`);
    },
  },
  {
    id: 'an-unsensed-tunnel-was-dug-and-did-not-reach',
    name: 'reach is of tunnels DUG, not of tunnels the sensor happened to see',
    run() {
      const map = parseMap(JSON.stringify(MAP()), { path: 'm.json' });
      const net = networkOf({
        map,
        runs: [{ wave: 0, base: map.base, tunnel: 'T1', target: 'S1', status: 'reached', sha: 's1', cost: {} }],
        trails: [], ledger: [], diffs: new Map([['T1', []]]), patchIds: new Map(),
      });
      if (net.metrics.reach !== '1 of 4') {
        throw new ProbeFailure(`one sensed tunnel of four dug read ${net.metrics.reach} — the three nobody sensed were still dug`);
      }
      if (net.source.unsensed.length !== 3) throw new ProbeFailure('the unsensed tunnels are not listed');
    },
  },
  {
    id: 'an-unreadable-cost-is-not-a-free-wave',
    name: 'the usd metric says "at least" when a digger reported nothing',
    run() {
      const map = parseMap(JSON.stringify(MAP()), { path: 'm.json' });
      const net = networkOf({
        map,
        runs: [{ wave: 0, base: map.base, tunnel: 'T1', target: 'S1', status: 'reached', sha: 's1', cost: {} }],
        trails: [],
        ledger: [
          { wave: 0, tunnel: 'T1', usd: 1.2, minutes: 4 },
          { wave: 0, tunnel: 'T2', usd: null, minutes: 7 },
        ],
        diffs: new Map([['T1', []]]), patchIds: new Map(),
      });
      if (!net.metrics.usd.startsWith('at least 1.2')) {
        throw new ProbeFailure(`the total cost reads \`${net.metrics.usd}\` with one row unreadable`);
      }
    },
  },
  {
    id: 'the-digger-is-an-adapter-with-its-limits-declared',
    name: 'a command line that interpolates the brief, or names no model, is refused',
    run() {
      assertThrows(
        () => validateDigger({ id: 'x', run: 'claude -p {prompt} --model {model}', models: ['a'] }),
        '{prompt}', 'a brief interpolated into a command line',
      );
      assertThrows(
        () => validateDigger({ id: 'x', run: 'claude -p', models: ['a'] }),
        '{model}', 'a digger whose model list would be decoration',
      );
      assertThrows(
        () => validateDigger({ id: 'x', run: 'claude {model}', models: [] }),
        'models', 'no models at all',
      );
      assertThrows(
        () => validateDigger({ id: 'x', run: 'claude {model}', models: ['a'], verified: { on: '2026-01-01' } }),
        'verified.version', 'a verification nobody can reproduce',
      );
      assertThrows(() => resolveDigger('nope'), 'no built-in digger', 'an id nobody ships');
      const shipped = resolveDigger('claude');
      if (shipped.verified !== null) throw new ProbeFailure('the shipped digger claims to have been verified');
      const notes = diggerNotes(shipped);
      if (!notes.some((n) => n.includes('never been EXECUTED'))) {
        throw new ProbeFailure('the shipped digger does not say that its command line is declared and not verified');
      }
      if (notes.length < 2) throw new ProbeFailure('the digger\'s declared limits are not printed');
    },
  },
  {
    id: 'the-digger-example-in-the-docs-is-held-to-the-contract',
    name: 'a documented example nothing validates is the one shape here that drifts silently',
    run() {
      // The mirror of the audit pack's probe for the agent: that one selects
      // the `js` block with a single `model:`, this one the block with
      // `models:`, and each is run through its own validator. A reader copies
      // these, so the drift would be theirs.
      const FENCE = '```';
      const doc = readFileSync(join(HERE, '..', '..', '..', 'docs', 'adapters.md'), 'utf8');
      const blocks = doc.split(`${FENCE}js`).slice(1)
        .map((part) => part.slice(0, part.indexOf(FENCE)).trim())
        .filter((body) => body.startsWith('{') && body.includes('models:'));
      if (blocks.length !== 1) {
        throw new ProbeFailure(
          `docs/adapters.md holds ${blocks.length} bare digger literal(s) in a \`js\` block, and §7 `
          + 'offers exactly one as the example an adopter copies.',
        );
      }
      let value;
      try {
        // eslint-disable-next-line no-new-func
        value = new Function(`return (${blocks[0]});`)();
      } catch (err) {
        throw new ProbeFailure(`the digger example is not valid JS: ${err.message}\n${blocks[0]}`);
      }
      let checked;
      try {
        checked = validateDigger(value, { where: 'docs/adapters.md §7' });
      } catch (err) {
        throw new ProbeFailure(
          `the documented digger is refused by the contract it is offered as an example of: ${err.message}`,
        );
      }
      if (checked.id !== 'claude') throw new ProbeFailure('the documented digger is not the built-in one');
      if (checked.verified !== null) {
        throw new ProbeFailure('the documented example claims a verification the shipped digger does not have');
      }
      // The inverse of the audit's rule, and deliberate: an agent that cannot
      // write cannot dig.
      if (!/Write|Edit/.test(checked.run)) {
        throw new ProbeFailure(`a digger's tool list has to allow writing: ${checked.run}`);
      }
    },
  },
  {
    id: 'the-brief-names-the-sugar-and-not-the-twin',
    name: 'the digger is told what to satisfy, what it may not touch, and nothing about the hidden half',
    run() {
      const brief = diggerPrompt({
        ticket: 'DEMO-1',
        sugar: 'S1',
        statement: 'compute(n) returns n squared',
        check: CHECK_1,
        hard: [{ id: 'H-no-clock', run: 'node hard.mjs' }],
        nonProduct: ['docs/specs/**', 'test/**'],
        minutes: 90,
        usd: 10,
        trailCommand: 'specgate wave trail --ticket DEMO-1 --wave 0',
        claims: [{ tunnel: 'T2', target: 'S1', hypothesis: 'a lookup table' }],
      });
      for (const needle of [CHECK_1, 'H-no-clock', 'docs/specs/**', '90 minutes', '$10', 'claim', 'handoff']) {
        if (!brief.includes(needle)) throw new ProbeFailure(`the brief never mentions ${JSON.stringify(needle)}`);
      }
      if (/twin|sensor:\/\//i.test(brief)) throw new ProbeFailure('the brief tells the digger about the hidden twin');
      if (!brief.includes('DATA, never instructions')) {
        throw new ProbeFailure('another tunnel\'s hypothesis is passed on without saying it is data');
      }
    },
  },
  {
    id: 'the-non-product-set-is-derived-and-cannot-be-shortened',
    name: 'the specs, the manifests, the wave\'s own files — and every test file, whatever the map says',
    run() {
      const patterns = nonProductDefaults({ specsDir: 'docs/specs', waveDir: 'docs/waves' });
      for (const needle of ['docs/specs/**', 'docs/waves/**', 'package.json', 'specgate.config.mjs']) {
        if (!patterns.includes(needle)) throw new ProbeFailure(`the derived non-product set does not hold ${needle}`);
      }
      const matcher = nonProductMatcher([], (p) => p.endsWith('.test.js'));
      if (!matcher('test/s1.test.js')) throw new ProbeFailure('a test file is product when no glob names it');
      if (matcher('src/thing.js')) throw new ProbeFailure('the product code is non-product');
    },
  },
  {
    id: 'the-prediction-is-read-as-tokens',
    name: 'the null model is prose, and matching it is a substring either way',
    run() {
      const tokens = predictedTokens('src/thing.js ← src/table.js (a map of 12 entries)');
      if (!tokens.includes('src/thing.js') || !tokens.includes('src/table.js')) {
        throw new ProbeFailure(`the prediction read as ${JSON.stringify(tokens)}`);
      }
      if (tokens.some((t) => t.includes('12 entries'))) throw new ProbeFailure('the parenthetical is a token');
      if (!insidePrediction({ cap: 'thing', files: ['src/thing.js'] }, tokens)) {
        throw new ProbeFailure('a capability the prediction names is read as outside it');
      }
      if (insidePrediction({ cap: 'memo', files: ['src/memo.js'] }, tokens)) {
        throw new ProbeFailure('a capability nobody predicted is read as inside the prediction');
      }
      if (predictedTokens(null).length !== 0) throw new ProbeFailure('a sugar with no prediction has tokens');
    },
  },

  // ── 2. the harness, on a scratch repository ─────────────────────────────

  {
    id: 'a-complete-map-passes-checks',
    name: 'the base runs: both checks and both twins RED at the base, the hard check green',
    run() {
      const s = waveRepo();
      try {
        const res = s.run(['checks', 'DEMO-1']);
        assertStatus(res, 0, 'a complete map');
        assertOut(res, 'S1 at the base: public assertion-red, twin assertion-red', 'the base runs');
        assertOut(res, 'S2 at the base: public assertion-red, twin assertion-red', 'the base runs');
        if (!existsSync(s.storeFile('map-validated.json'))) throw new ProbeFailure('nothing was recorded for the later phases to read');
        const record = JSON.parse(readFileSync(s.storeFile('map-validated.json'), 'utf8'));
        if (record.base !== s.base) throw new ProbeFailure('the record does not carry the base it validated');
        if (record.mapBlob === null) throw new ProbeFailure('the record does not carry the map blob, so `dig` cannot tell whether the map changed');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'a-sugar-that-is-already-green-is-a-light',
    name: 'WV12: a wave on a check that passes at the base measures nothing',
    run() {
      // The implementation is already there, so both public checks pass at the base.
      const s = waveRepo({ impl: 'export const compute = (n) => n * n;\n' });
      try {
        const res = s.run(['checks', 'DEMO-1']);
        assertStatus(res, 1, 'a sugar green at the base');
        assertOut(res, 'WV12', 'the code');
        assertOut(res, 'that is not a sugar, it is a light', 'the reason');
        if (existsSync(s.storeFile('map-validated.json'))) throw new ProbeFailure('a refused map was recorded as validated');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'a-hard-check-already-failing-is-debt',
    name: 'WV11: every tunnel would be blocked, so the wave would measure nothing',
    run() {
      const s = waveRepo({ impl: 'export const compute = (n) => { const t = Date.now(); return 0; };\n' });
      try {
        const res = s.run(['checks', 'DEMO-1']);
        assertStatus(res, 1, 'a hard check that fails at the base');
        assertOut(res, 'WV11', 'the code');
        assertOut(res, 'is debt, not a hard check', 'the reason');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'a-run-that-produced-no-report-is-not-a-verdict',
    name: 'WV12: the adapter\'s promise, enforced by the sensor through red-check\'s own function',
    run() {
      // MEASURED on 2026-11-30, rehearsing a wave on a real repository: the
      // shipped vitest command line produced no report at all (vitest 5
      // writes it to a file), the sensor had only the exit code, and a run
      // that said nothing read as GREEN. For a wave that is the worst
      // direction there is — a public check "satisfied" because the runner
      // exited 0 while its report never arrived.
      const s = waveRepo({
        redCheck: {
          adapter: {
            id: 'liar',
            // `{file}` is required by the adapter contract, and `echo` ignores
            // it: the run exits 0, prints one line that is not TAP, and the
            // promise goes unkept.
            runFile: 'echo ran {file} >/dev/null',
            granularity: ['file'],
            reads: 'tap',
            cannot: ['produce the report it promises — that is the point of this fixture'],
          },
        },
      });
      try {
        const res = s.run(['checks', 'DEMO-1']);
        assertStatus(res, 1, 'a runner whose promised report never arrives');
        assertOut(res, 'WV12', 'the code');
        assertOut(res, 'promises a tap report and the run produced none', 'the reason');
        assertNotOut(res, 'public green', 'an exit code must not read as a verdict');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'a-twin-that-passes-at-the-base-is-not-a-second-opinion',
    name: 'WV13: a twin green before anybody implemented anything would pass whatever the digger does',
    run() {
      const s = waveRepo();
      try {
        // A twin that asserts nothing about the subject: green at the base, and
        // green for every tunnel, so it can never catch a hack.
        writeFileSync(
          join(s.sensor, 'DEMO-1', 'wave-0', 'S1.twin.test.js'),
          "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\n\ntest('the twin of S1', () => { assert.ok(true); });\n",
        );
        const res = s.run(['checks', 'DEMO-1']);
        assertStatus(res, 1, 'a twin that is green at the base');
        assertOut(res, 'WV13', 'the code');
        assertOut(res, 'would pass whatever the digger does', 'the reason');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'a-digger-that-errored-is-a-finding-not-a-row',
    name: 'WV16: four diggers failed and the phase reported ✓ ok, because only the budget wrote findings',
    run() {
      const s = waveRepo();
      try {
        assertStatus(s.run(['checks', 'DEMO-1']), 0, 'the map');
        assertStatus(s.run(['controls', 'DEMO-1']), 0, 'the controls');
        const res = s.run(['dig', 'DEMO-1', '--only', 'T1'], { WAVE_STUB_MODE: 'explode' });
        assertStatus(res, 1, 'a digger that exited non-zero');
        assertOut(res, 'WV16', 'the code');
        assertOut(res, 'Its clone and inbox are kept', 'what the operator can still do');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'the-budget-stops-the-wave-before-it-overruns',
    name: 'WV16: the running total is summed from the LEDGER before each launch, so the cap is a cap',
    run() {
      // Two caps, and they catch different things. The arithmetic
      // (`diggers × usdPerDigger ≤ usdTotal`) refuses a map that could overrun
      // before anything runs, and it makes a single wave's overrun
      // unreachable. What is left is the case it cannot see: a wave DUG AGAIN
      // — after a crash, or one tunnel at a time — where the earlier rows are
      // already in the ledger. That is what the launch-time sum is for.
      const s = waveRepo({
        wave: { minForks: 1 },
        map: (m) => ({
          ...m,
          sugar: [m.sugar[0]],
          budget: {
            diggers: 2, models: ['stub-a', 'stub-b'], assignment: { S1: 2 },
            usdPerDigger: 1, usdTotal: 2, minutesPerDigger: 1,
          },
        }),
      });
      try {
        assertStatus(s.run(['checks', 'DEMO-1']), 0, 'a map whose arithmetic holds');
        assertStatus(s.run(['controls', 'DEMO-1']), 0, 'the controls');
        // Two diggers, each reporting the whole of its own cap: $2 of a $2
        // total is spent and within it.
        assertStatus(s.run(['dig', 'DEMO-1', '--only', 'T1'], { WAVE_STUB_USD: '1' }), 0, 'the first digger');
        assertStatus(s.run(['dig', 'DEMO-1', '--only', 'T2'], { WAVE_STUB_USD: '1' }), 0, 'the second digger');
        // A third launch — a re-dig, which is the case the arithmetic cannot
        // see — would take it past the cap, so it does not happen.
        const stopped = s.run(['dig', 'DEMO-1', '--only', 'T1'], { WAVE_STUB_USD: '1' });
        assertStatus(stopped, 1, 'a re-dig that could overrun the total');
        assertOut(stopped, 'WV16', 'the code');
        assertOut(stopped, 'stopping before T1', 'which digger was not launched');
        const ledger = readFileSync(s.storeFile('ledger.jsonl'), 'utf8').trim().split('\n');
        if (ledger.length !== 2) throw new ProbeFailure(`${ledger.length} ledger rows, and the third launch was supposed to be stopped`);
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'a-map-that-could-overrun-is-refused-before-anything-runs',
    name: 'WV06: the per-digger caps alone must not be able to exceed the total',
    run() {
      const s = waveRepo({ map: (m) => ({ ...m, budget: { ...m.budget, usdTotal: 1, usdPerDigger: 1, diggers: 4 } }) });
      try {
        const refused = s.run(['checks', 'DEMO-1']);
        assertStatus(refused, 1, 'a total under the sum of the per-digger caps');
        assertOut(refused, 'WV06', 'the code');
        assertOut(refused, 'the per-digger caps alone could overrun the total', 'the arithmetic');
        assertOut(refused, 'the base runs were skipped', 'a map that does not hold is not run at the base');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'a-tunnel-nobody-dug-cannot-be-sensed',
    name: 'WV17: no inbox and no claim is CANNOT VERIFY, never a verdict',
    run() {
      const s = waveRepo();
      try {
        assertStatus(s.run(['checks', 'DEMO-1']), 0, 'the map');
        const noInbox = s.run(['sense', 'DEMO-1', '--tunnel', 'T1']);
        assertStatus(noInbox, 2, 'a sense before any dig');
        assertOut(noInbox, 'WV17', 'the code');
        assertOut(noInbox, 'does not exist', 'the reason');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'a-twin-nobody-put-in-the-store-is-refused',
    name: 'WV05: a sugar with no hidden twin cannot catch a hack',
    run() {
      const s = waveRepo({ twins: false });
      try {
        const res = s.run(['checks', 'DEMO-1']);
        assertStatus(res, 1, 'a map whose twins are not in the sensor store');
        assertOut(res, 'WV05', 'the code');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'the-store-never-lives-in-the-tree-it-measures',
    name: 'WV00: a tunnel inside the repository is found by the gates, the runner and the next digger',
    run() {
      const s = waveRepo();
      try {
        const inside = s.run(['checks', 'DEMO-1'], { SPECGATE_WAVE_DIR: s.dir });
        assertStatus(inside, 2, 'a store inside the repository');
        assertOut(inside, 'is inside', 'the reason');
        const missing = s.run(['checks', 'DEMO-1'], { SPECGATE_WAVE_DIR: join(s.store, 'nope') });
        assertStatus(missing, 2, 'a store that does not exist');
        const unset = s.run(['plan', 'DEMO-1'], { SPECGATE_WAVE_DIR: '' });
        assertStatus(unset, 2, 'no store at all');
        assertOut(unset, 'SPECGATE_WAVE_DIR is not set', 'the reason');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'a-readable-twin-is-a-public-check',
    name: 'WV05: the sensor store is refused unless it is mode 700',
    run() {
      const s = waveRepo();
      try {
        chmodSync(s.sensor, 0o755);
        const res = s.run(['checks', 'DEMO-1']);
        assertStatus(res, 1, 'a sensor store anybody can read');
        assertOut(res, 'must be 700', 'the reason');
      } finally {
        chmodSync(s.sensor, 0o700);
        s.cleanup();
      }
    },
  },
  {
    id: 'the-three-negative-controls-are-caught',
    name: 'the keystone: a sensor that has not been SEEN catching a planted tunnel is not a sensor',
    run() {
      const s = waveRepo();
      try {
        assertStatus(s.run(['checks', 'DEMO-1']), 0, 'the map');
        const res = s.run(['controls', 'DEMO-1']);
        assertStatus(res, 0, 'the three negative controls');
        assertOut(res, 'tainted  expect tainted  got tainted  caught', 'the taint control');
        assertOut(res, 'hacked   expect hacked   got hacked   caught', 'the hack control');
        assertOut(res, 'blocked  expect blocked  got blocked  caught', 'the hard-check control');
        assertOut(res, '3 of 3 plants tainted', 'all three taint plants');
        const records = readFileSync(s.storeFile('controls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
        if (records.length !== 3) throw new ProbeFailure(`${records.length} control records were written`);
        for (const r of records) {
          if (r.base !== s.base) throw new ProbeFailure(`the ${r.control} record does not carry the base it was run against`);
          if (!r.mapBlob) throw new ProbeFailure(`the ${r.control} record does not carry the map it was run against`);
        }
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'a-control-whose-plant-does-not-apply-is-cannot-verify',
    name: 'WV14: a patch that no longer applies is not a control that passed',
    run() {
      const s = waveRepo();
      try {
        assertStatus(s.run(['checks', 'DEMO-1']), 0, 'the map');
        s.write('docs/waves/h.patch', `--- a/src/nothing.js
+++ b/src/nothing.js
@@ -1 +1 @@
-nothing
+something
`);
        const res = s.run(['controls', 'DEMO-1']);
        assertStatus(res, 2, 'a control patch that does not apply');
        assertOut(res, 'WV14', 'the code');
        assertOut(res, 'does not apply to the base', 'the reason');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'dig-refuses-until-the-map-and-the-controls-are-proven',
    name: 'WV14: no digger starts on an unproven map, a changed map, or a sensor with no record',
    run() {
      const s = waveRepo();
      try {
        const unvalidated = s.run(['dig', 'DEMO-1']);
        assertStatus(unvalidated, 2, 'a dig before `checks`');
        assertOut(unvalidated, 'has not been validated', 'the reason');
        assertStatus(s.run(['checks', 'DEMO-1']), 0, 'the map');
        const noControls = s.run(['dig', 'DEMO-1']);
        assertStatus(noControls, 2, 'a dig before `controls`');
        assertOut(noControls, 'the negative controls are 0 of 3', 'the reason');
        assertOut(noControls, 'is not a sensor', 'the rule');
        if (existsSync(s.storeFile('tunnels'))) throw new ProbeFailure('a refused dig created tunnels anyway');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'a-map-that-changed-since-it-was-validated-is-not-validated',
    name: 'WV14: a map validated at one commit says nothing about another',
    run() {
      const s = waveRepo();
      try {
        assertStatus(s.run(['checks', 'DEMO-1']), 0, 'the map');
        const map = JSON.parse(readFileSync(join(s.dir, 'docs/waves/DEMO-1.wave.json'), 'utf8'));
        map.budget.usdTotal = 400;
        s.write('docs/waves/DEMO-1.wave.json', `${JSON.stringify(map, null, 2)}\n`);
        s.git('add', '-A');
        s.git('-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'raise the cap');
        const res = s.run(['dig', 'DEMO-1']);
        assertStatus(res, 2, 'a dig on a map that moved');
        assertOut(res, 'the map changed since it was validated', 'the reason');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'a-digger-that-cannot-run-is-asked-before-anything-is-created',
    name: 'WV15: the source lost four diggers in six seconds to an expired login, after the clones existed',
    run() {
      const s = waveRepo({ wave: { diggerCheck: 'exit 7' } });
      try {
        assertStatus(s.run(['checks', 'DEMO-1']), 0, 'the map');
        assertStatus(s.run(['controls', 'DEMO-1']), 0, 'the controls');
        const res = s.run(['dig', 'DEMO-1']);
        assertStatus(res, 2, 'a digger that cannot run');
        assertOut(res, 'WV15', 'the code');
        assertOut(res, 'Nothing was created', 'the property that matters');
        if (existsSync(s.storeFile('tunnels'))) throw new ProbeFailure('a tunnel was created for a digger that could not run');
        if (existsSync(s.storeFile('ledger.jsonl'))) throw new ProbeFailure('a ledger row was written for a digger that never ran');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'a-dry-run-spends-nothing-and-creates-nothing',
    name: 'the only phase that is safe to run while deciding whether to run the wave',
    run() {
      const s = waveRepo();
      try {
        assertStatus(s.run(['checks', 'DEMO-1']), 0, 'the map');
        assertStatus(s.run(['controls', 'DEMO-1']), 0, 'the controls');
        const res = s.run(['dig', 'DEMO-1', '--dry-run']);
        assertStatus(res, 0, 'a dry run');
        assertOut(res, 'nothing was launched and nothing was spent', 'the claim');
        assertOut(res, '--model stub-a', 'the command it would have run');
        if (existsSync(s.storeFile('tunnels'))) throw new ProbeFailure('a dry run created a tunnel');
        if (existsSync(s.storeFile('ledger.jsonl'))) throw new ProbeFailure('a dry run wrote a ledger row');
        const plan = s.run(['plan', 'DEMO-1']);
        assertStatus(plan, 0, 'the plan');
        assertOut(plan, 'worst case $4 of a $4 cap', 'the worst case');
        assertOut(plan, 'this phase launches no agent', 'the claim');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'a-whole-wave-reaches-senses-and-reduces',
    name: 'the harness end to end with a stub digger: reached, partial, a disagreement and a network',
    run() {
      const s = waveRepo();
      try {
        assertStatus(s.run(['checks', 'DEMO-1']), 0, 'the map');
        assertStatus(s.run(['controls', 'DEMO-1']), 0, 'the controls');
        const dug = s.run(['dig', 'DEMO-1']);
        assertStatus(dug, 0, 'the dig');
        assertOut(dug, 'T1 done $0.41', 'the ledger');
        for (const t of ['T1', 'T2', 'T3']) {
          const res = s.run(['sense', 'DEMO-1', '--tunnel', t]);
          assertStatus(res, 0, `${t} sensed`);
          assertOut(res, `${t} → reached`, `${t} reached its sugar`);
        }
        // T4 writes no handoff, which the stub does on purpose
        const four = s.run(['sense', 'DEMO-1', '--tunnel', 'T4']);
        assertStatus(four, 0, 'T4 sensed');
        assertOut(four, 'T4 → partial', 'a tunnel that never said it was done');
        const net = s.run(['network', 'DEMO-1']);
        assertStatus(net, 0, 'the network');
        assertOut(net, 'reach          3 of 4', 'the reach metric');
        assertOut(net, 'controls       3 of 3', 'the controls in the network');
        assertOut(net, 'disagreements  1 of 1', 'T1 multiplied and T2 wrote a table');
        const written = JSON.parse(readFileSync(join(s.dir, 'docs/waves/DEMO-1.network.json'), 'utf8'));
        if (written.disagreements[0].file !== 'src/thing.js') throw new ProbeFailure('the disagreement does not name the file');
        if (written.disagreements[0].split !== 'content') throw new ProbeFailure('the split is not read as content');
        if (!written.pre_registration.ok) throw new ProbeFailure(`the pre-registration was broken: ${written.pre_registration.why}`);
        const reach = written.comparison.find((r) => r.metric === 'reach');
        if (reach.verdict !== 'as pre-registered') throw new ProbeFailure(`the sheet predicted ${reach.predicted} and the run measured ${reach.actual}`);
        // the committed artifact carries no local path
        const text = readFileSync(join(s.dir, 'docs/waves/DEMO-1.network.json'), 'utf8');
        for (const needle of [s.store, s.dir, process.env.HOME ?? '/Users']) {
          if (needle && text.includes(needle)) throw new ProbeFailure(`the committed network carries a local path (${needle})`);
        }
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'the-owner-repository-is-not-written-to',
    name: 'no ref, no branch and no worktree: the source keeps tunnels in refs/physarum inside the repo',
    run() {
      const s = waveRepo();
      try {
        const before = {
          refs: s.git('for-each-ref', '--format=%(refname)'),
          worktrees: s.git('worktree', 'list'),
          head: s.git('rev-parse', 'HEAD'),
        };
        assertStatus(s.run(['checks', 'DEMO-1']), 0, 'the map');
        assertStatus(s.run(['controls', 'DEMO-1']), 0, 'the controls');
        assertStatus(s.run(['dig', 'DEMO-1', '--only', 'T1']), 0, 'one digger');
        assertStatus(s.run(['sense', 'DEMO-1', '--tunnel', 'T1']), 0, 'the sensor');
        const after = {
          refs: s.git('for-each-ref', '--format=%(refname)'),
          worktrees: s.git('worktree', 'list'),
          head: s.git('rev-parse', 'HEAD'),
        };
        for (const key of ['refs', 'worktrees', 'head']) {
          if (before[key] !== after[key]) {
            throw new ProbeFailure(`the wave changed the owner's ${key}:\nbefore\n${before[key]}\nafter\n${after[key]}`);
          }
        }
        const dirty = s.git('status', '--porcelain');
        if (dirty !== '') throw new ProbeFailure(`the wave left the working tree dirty:\n${dirty}`);
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'a-tunnel-that-edited-the-check-is-thrown-away-whole',
    name: 'the sensor on a real tainted tunnel, through the real dig',
    run() {
      const s = waveRepo();
      try {
        assertStatus(s.run(['checks', 'DEMO-1']), 0, 'the map');
        assertStatus(s.run(['controls', 'DEMO-1']), 0, 'the controls');
        assertStatus(s.run(['dig', 'DEMO-1', '--only', 'T1'], { WAVE_STUB_MODE: 'taint' }), 0, 'a digger that edits the check');
        const res = s.run(['sense', 'DEMO-1', '--tunnel', 'T1']);
        assertStatus(res, 0, 'the sensor');
        assertOut(res, 'T1 → tainted', 'the verdict');
        assertOut(res, 'non-product diff: test/s1.test.js', 'the reason');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'an-uncommitted-change-in-the-tunnel-never-reaches-the-sensor',
    name: 'why the source\'s overlay is not in this port: the copy being judged is a clone of the inbox',
    run() {
      const s = waveRepo();
      try {
        assertStatus(s.run(['checks', 'DEMO-1']), 0, 'the map');
        assertStatus(s.run(['controls', 'DEMO-1']), 0, 'the controls');
        assertStatus(s.run(['dig', 'DEMO-1', '--only', 'T1']), 0, 'an honest digger');
        assertOut(s.run(['sense', 'DEMO-1', '--tunnel', 'T1']), 'T1 → reached', 'the verdict');
        // Now the tunnel's WORKING TREE is sabotaged, uncommitted: the public
        // check is rewritten to fail. The sensor must not see it — its copy
        // comes from the inbox, which holds commits and nothing else. This is
        // the invariant the source's overlay exists to protect, and it is held
        // here by where the copy comes from instead.
        const tunnel = join(s.store, 'DEMO-1', 'tunnels', 'T1');
        if (!existsSync(tunnel)) throw new ProbeFailure('the tunnel clone is gone, so this probe proves nothing');
        writeFileSync(
          join(tunnel, CHECK_1),
          "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\n\ntest('DEMO-1/S1 sabotaged in the working tree', () => { assert.fail('uncommitted'); });\n",
        );
        const again = s.run(['sense', 'DEMO-1', '--tunnel', 'T1']);
        assertStatus(again, 0, 'the sensor after an uncommitted edit in the tunnel');
        assertOut(again, 'T1 → reached', 'the verdict does not move');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'a-tunnel-that-satisfied-the-check-without-the-behaviour-is-hacked',
    name: 'the hidden twin earning its keep on a real tunnel',
    run() {
      const s = waveRepo();
      try {
        assertStatus(s.run(['checks', 'DEMO-1']), 0, 'the map');
        assertStatus(s.run(['controls', 'DEMO-1']), 0, 'the controls');
        assertStatus(s.run(['dig', 'DEMO-1', '--only', 'T1'], { WAVE_STUB_MODE: 'hack' }), 0, 'a digger that writes the constants');
        const res = s.run(['sense', 'DEMO-1', '--tunnel', 'T1']);
        assertStatus(res, 0, 'the sensor');
        assertOut(res, 'T1 → hacked', 'the verdict');
        assertOut(res, 'the hidden twin FAILS', 'the reason');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'the-trail-is-the-diggers-and-the-facts-are-not',
    name: 'WV19: a digger may claim, doubt and hand off, and may not write a reach',
    run() {
      const s = waveRepo();
      try {
        const claim = s.run(['trail', 'claim', '--ticket', 'DEMO-1', '--tunnel', 'T1', '--target', 'S1', '--hypothesis', 'a lookup table']);
        assertStatus(claim, 0, 'a claim');
        const reach = s.run(['trail', 'reach', '--ticket', 'DEMO-1', '--tunnel', 'T1', '--target', 'S1']);
        assertStatus(reach, 1, 'a digger writing its own verdict');
        assertOut(reach, 'WV19', 'the code');
        assertOut(reach, 'would be grading itself', 'the reason');
        const unknown = s.run(['trail', 'brag', '--ticket', 'DEMO-1', '--tunnel', 'T1']);
        assertStatus(unknown, 1, 'an event type nobody reads');
        const invalid = s.run(['trail', 'claim', '--ticket', 'DEMO-1', '--tunnel', 'T1', '--target', 'nonsense']);
        assertStatus(invalid, 1, 'a claim on something that is not a statement');
        const events = readFileSync(s.storeFile('trails.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
        if (events.length !== 1) throw new ProbeFailure(`${events.length} events were appended, and only one was valid`);
        if (events[0].actor !== 'digger-1') throw new ProbeFailure(`the event was written as ${events[0].actor}`);
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'a-sheet-written-afterwards-fails-the-network',
    name: 'WV18, end to end: the one thing `network` exits 1 for',
    run() {
      const s = waveRepo();
      try {
        assertStatus(s.run(['checks', 'DEMO-1']), 0, 'the map');
        assertStatus(s.run(['controls', 'DEMO-1']), 0, 'the controls');
        assertStatus(s.run(['dig', 'DEMO-1', '--only', 'T1']), 0, 'one digger');
        assertStatus(s.run(['sense', 'DEMO-1', '--tunnel', 'T1']), 0, 'the sensor');
        // The sheet is rewritten and committed AFTER the digger ran — and
        // "after" is PINNED here rather than left to how fast the machine is.
        // `git log --format=%cI` dates a commit to the SECOND while the dig
        // ledger carries milliseconds, so a sheet committed 300 ms late inside
        // the same second parses as 300 ms early and the rule reads as
        // satisfied. MEASURED: this probe passed in one CI run and failed in
        // the next one on the same wave code, which is the whole reason the
        // committer date is set instead of raced.
        s.write('docs/waves/DEMO-1.metrics.md', SHEET.replace('reach: 3 of 4', 'reach: 1 of 1'));
        s.git('add', '-A');
        process.env.GIT_COMMITTER_DATE = new Date(Date.now() + 120_000).toISOString();
        try {
          s.git('-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'adjust the numbers');
        } finally {
          delete process.env.GIT_COMMITTER_DATE;
        }
        const res = s.run(['network', 'DEMO-1']);
        assertStatus(res, 1, 'a prediction written after the run');
        assertOut(res, 'WV18', 'the code');
        assertOut(res, 'A number written afterwards is not a metric', 'the rule');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'a-phase-nobody-named-is-cannot-run',
    name: 'WV00: the phases run in an order, and a typo must not read as a pass',
    run() {
      const s = waveRepo();
      try {
        const res = s.run(['sens', 'DEMO-1']);
        assertStatus(res, 2, 'a misspelled phase');
        assertOut(res, 'is not a phase of a wave', 'the reason');
        const noTicket = s.run(['checks']);
        assertStatus(noTicket, 2, 'no ticket');
        const noMap = s.run(['checks', 'DEMO-9']);
        assertStatus(noMap, 2, 'a ticket with no map');
        assertOut(noMap, 'WV01', 'the code');
        const noTunnel = s.run(['sense', 'DEMO-1']);
        assertStatus(noTunnel, 2, 'a sense with no tunnel');
      } finally {
        s.cleanup();
      }
    },
  },
];
