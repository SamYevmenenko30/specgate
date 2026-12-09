/**
 * Probes for the config contract: the presets, the generated schema, and
 * `doctor`.
 *
 * The presets are the evidence that the adapter seam is in the right place —
 * four repositories' conventions expressed as data, with no code forked. They
 * are also the thing most likely to break quietly: the config grew five
 * sections in one day, and nothing was checking that the four files which
 * exist to prove the seam works still load.
 *
 * They did, as it happens. That is what a probe is for: the run after the one
 * where it would have mattered.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadConfig, validate, DEFAULTS, ENUMS, schemaText, jsonSchema } from '../_core.mjs';
import { doctor } from '../doctor.mjs';
import { scratch, runCli, runGate, assertStatus, assertOut, ProbeFailure } from './_harness.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export const probes = [
  {
    id: 'every-block-of-defaults-is-actually-merged',
    name: 'a config block with no merge line silently throws away every key the repository did not set',
    run() {
      // MEASURED on 2026-12-01, by making the defect: the merge is one explicit
      // line per block, and two new blocks (`releases`, `rules`) were added to
      // DEFAULTS without theirs. `releases` broke loudly — its validator reads
      // a key the merge had dropped — and `rules` would have been silent,
      // because its one consumer defaults `?? []`. A repository's committed
      // setting disappearing without a word is the worst shape a config can
      // have, so this asks the question of every block at once.
      const blocks = Object.entries(DEFAULTS)
        .filter(([, v]) => v !== null && typeof v === 'object' && !Array.isArray(v))
        .map(([k]) => k);
      if (blocks.length < 15) {
        throw new ProbeFailure(`only ${blocks.length} object blocks found — this probe is reading the wrong thing`);
      }
      // Every block present and EMPTY: a block with no merge line comes back
      // as `{}` instead of as the defaults.
      let merged;
      try {
        merged = validate(Object.fromEntries(blocks.map((k) => [k, {}])), 'probe.mjs');
      } catch (err) {
        // The loud half of the same defect, and the shape a mutation produces:
        // a validator reading a key the merge dropped. Reported as what it is
        // rather than as an exception nobody can place.
        throw new ProbeFailure(
          `a config block set to {} was refused by the validator — "${err.message}". That is a `
          + 'block with no `merged.<block> = { ...DEFAULTS.<block>, … }` line in config.mjs: the '
          + 'validator is reading a key the merge threw away.',
        );
      }
      const dropped = blocks.filter((k) => JSON.stringify(merged[k]) !== JSON.stringify(DEFAULTS[k]));
      if (dropped.length > 0) {
        throw new ProbeFailure(
          `${dropped.length} config block(s) are not merged with their defaults: ${dropped.join(', ')}. `
          + 'Add `merged.<block> = { ...DEFAULTS.<block>, ...(raw.<block> ?? {}) };` in config.mjs — '
          + 'without it, a repository that sets one key of the block loses every other key.',
        );
      }
      // And one real half-set block, which is the shape people actually write.
      const half = validate({ releases: { changelog: 'CHANGELOG.md' } }, 'probe.mjs');
      if (half.releases.manifest !== DEFAULTS.releases.manifest || half.releases.ruleLedger !== null) {
        throw new ProbeFailure(`a half-set block must keep its other defaults: ${JSON.stringify(half.releases)}`);
      }
    },
  },
  {
    id: 'baseline',
    baseline: true,
    name: 'every preset and the demo config load and validate as they stand',
    async run() {
      const files = [
        ...readdirSync(join(ROOT, 'presets')).filter((f) => f.endsWith('.mjs')).map((f) => join('presets', f)),
        join('examples', 'demo', 'specgate.config.mjs'),
      ];
      // A FLOOR, not a count, so that an empty `presets/` is a failure and not
      // a quiet pass. It is 2 here and was 4 in the repository this one was
      // exported from: three of the four dialect presets name a private corpus
      // and stayed with it (SG-E6), leaving `physarum.mjs` and the demo config.
      if (files.length < 2) {
        throw new ProbeFailure(`expected at least two config files to check, found ${files.join(', ')}`);
      }
      for (const file of files) {
        try {
          const config = await loadConfig({ path: join(ROOT, file) });
          if (typeof config.specsDir !== 'string') {
            throw new Error(`loaded but specsDir is ${typeof config.specsDir}`);
          }
        } catch (err) {
          throw new ProbeFailure(
            `${file} no longer satisfies the config contract: ${err.message}\n` +
            'The presets are the evidence that the seam is in the right place. One that stops ' +
            'loading means a key moved and the four measured dialects were not re-checked.',
          );
        }
      }
    },
  },
  {
    id: 'the-committed-schema-is-generated',
    name: 'spec/pipeline.schema.json is what the defaults produce, or it is a second answer',
    run() {
      const at = join(ROOT, 'spec/pipeline.schema.json');
      if (!existsSync(at)) {
        throw new ProbeFailure('spec/pipeline.schema.json is missing — run `specgate schema`');
      }
      if (readFileSync(at, 'utf8') !== schemaText()) {
        throw new ProbeFailure(
          'the committed schema is not what the generator produces. Run `specgate schema` and ' +
          'commit it with the change that moved the defaults — a schema written beside a ' +
          'validator is two answers to "what may this key be", and the one people edit against ' +
          'is the one that is wrong.',
        );
      }
      // And the CLI's own check agrees, since that is what CI would run.
      const res = runCli(ROOT, ['schema', '--check']);
      assertStatus(res, 0, '`specgate schema --check` on a current schema');
      assertOut(res, 'is what the defaults generate', 'and it says so');
    },
  },
  {
    id: 'the-schema-covers-every-key',
    name: 'a key in DEFAULTS and not in the schema is a key an editor will flag as unknown',
    run() {
      const schema = jsonSchema();
      const missing = Object.keys(DEFAULTS).filter((k) => schema.properties[k] === undefined);
      if (missing.length > 0) {
        throw new ProbeFailure(`${missing.join(', ')} are in DEFAULTS and not in the schema`);
      }
      const invented = Object.keys(schema.properties)
        .filter((k) => DEFAULTS[k] === undefined && k !== 'gates');
      if (invented.length > 0) {
        throw new ProbeFailure(
          `${invented.join(', ')} are in the schema and not in DEFAULTS, so an editor would offer ` +
          'a key `validate()` refuses as unknown',
        );
      }
      // Each section's own keys too, one level down, which is where the five
      // sections added in a day actually live.
      for (const [key, value] of Object.entries(DEFAULTS)) {
        if (value === null || typeof value !== 'object' || Array.isArray(value)) continue;
        const node = schema.properties[key];
        for (const inner of Object.keys(value)) {
          if (node.properties?.[inner] === undefined) {
            throw new ProbeFailure(`${key}.${inner} is in DEFAULTS and not in the schema`);
          }
        }
      }
    },
  },
  {
    id: 'every-closed-set-is-in-one-place',
    name: 'the validator and the schema read the same ENUMS, so they cannot disagree',
    run() {
      const schema = jsonSchema();
      for (const [path, values] of Object.entries(ENUMS)) {
        if (path.includes('[]')) continue;              // item shapes carry theirs
        const node = path.split('.').reduce(
          (at, key) => (at === undefined ? undefined : (at.properties?.[key] ?? undefined)),
          { properties: schema.properties },
        );
        if (node === undefined) throw new ProbeFailure(`${path} has an ENUM and no schema node`);
        const inSchema = node.enum ?? node.items?.enum;
        if (inSchema === undefined) {
          throw new ProbeFailure(`${path} has an ENUM and the schema does not constrain it`);
        }
        if (JSON.stringify(inSchema) !== JSON.stringify(values)) {
          throw new ProbeFailure(
            `${path}: the schema says ${JSON.stringify(inSchema)} and ENUMS says ` +
            `${JSON.stringify(values)}`,
          );
        }
        // And the validator still refuses a value outside the set, or the
        // declaration is decoration.
        const [section, key] = path.includes('.') ? path.split('.') : [null, path];
        const raw = section
          ? { [section]: { [key]: '__not_in_the_set__' } }
          : { [path]: Array.isArray(DEFAULTS[path]) ? ['__not_in_the_set__'] : '__not_in_the_set__' };
        let refused = false;
        try { validate(raw); } catch { refused = true; }
        if (!refused) throw new ProbeFailure(`${path} is declared as a closed set and validate() accepts anything`);
      }
    },
  },
  {
    id: 'doctor-says-what-is-missing-per-gate',
    name: 'a repository with nothing configured gets a reason per gate, not a wall of CANNOT RUN',
    async run() {
      const s = scratch({ config: { ticketPrefixes: ['DEMO'] } });
      try {
        const result = await doctor({ cwd: s.dir });
        const by = new Map(result.gates.map((g) => [g.gate, g]));
        for (const [gate, needles] of [
          ['board', ['board.dir is null']],
          ['gate-change', ['gateChange.paths is empty']],
          // BOTH keys, since SG-B3: there are two ways to tell this gate how to
          // run one file, and a reason that named only one would leave an
          // adopter who chose the other with nothing to go on. The needle was
          // the single phrase `redCheck.run is not set` until the second key
          // existed, and this probe is what noticed.
          ['red-check', ['redCheck.adapter', 'redCheck.run']],
        ]) {
          const row = by.get(gate);
          if (row.usable) throw new ProbeFailure(`${gate} cannot run with nothing configured, and doctor says it can`);
          for (const needle of needles) {
            if (!String(row.why).includes(needle)) {
              throw new ProbeFailure(`${gate}: the reason must name ${needle}, got "${row.why}"`);
            }
          }
        }
        // The two that need nothing must say so rather than being silent.
        for (const gate of ['docs-links', 'test-guard']) {
          const row = by.get(gate);
          if (!row.usable) throw new ProbeFailure(`${gate} needs no configuration and doctor says otherwise`);
          if (!row.note) throw new ProbeFailure(`${gate} should say that it needs nothing`);
        }
        if (result.status !== 0) {
          throw new ProbeFailure(
            'doctor must exit 0 with gates unusable: an adoption in progress is information, not ' +
            'a failure. Only a missing or invalid config is cannot-run.',
          );
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'doctor-checks-that-a-path-is-there',
    name: 'a specsDir that does not exist is the commonest adoption defect',
    run() {
      const s = scratch({ config: { ticketPrefixes: ['DEMO'], specsDir: 'docs/not-here' } });
      try {
        const res = runGate(s.dir, 'doctor');
        assertStatus(res, 0, 'doctor reports rather than failing');
        assertOut(res, 'does not exist', 'and it names the path');
        assertOut(res, 'specsDir', 'with the key that holds it');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'doctor-cannot-run-without-a-config',
    name: 'the one thing that stops it: no config, or an invalid one',
    run() {
      const s = scratch({ config: null });
      try {
        const res = runGate(s.dir, 'doctor');
        assertStatus(res, 2, 'no config at all');
        assertOut(res, 'DR00', 'the code names itself');
        assertOut(res, 'specgate.config.mjs', 'and it says what it looked for');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-ready-lane-may-name-every-ported-gate',
    name: "core's typed gate list and the CLI's dispatch table have to agree",
    run() {
      // `READY_GATES` lives in core, which may not import the CLI — that edge
      // IS the architecture and arch-check refuses it — so the list cannot be
      // derived and this probe is what keeps it honest.
      //
      // It earned its place immediately: `review-present` was absent from that
      // set for the whole of SG-A11 and nothing noticed, because this
      // repository does not run that gate as a lane. A repository that tried
      // would have been told its own gate does not exist.
      const core = readFileSync(join(ROOT, 'packages/core/src/config.mjs'), 'utf8');
      const block = core.slice(core.indexOf('const READY_GATES = new Set(['));
      const listed = new Set(
        [...block.slice(0, block.indexOf(']')).matchAll(/'([a-z][a-z-]+)'/g)].map((m) => m[1]),
      );
      if (listed.size === 0) throw new ProbeFailure('READY_GATES could not be read; this probe is checking nothing');

      const cli = readFileSync(join(ROOT, 'packages/cli/bin/specgate.mjs'), 'utf8');
      const simple = cli.slice(
        cli.indexOf('const SIMPLE = {'),
        cli.indexOf('if (Object.prototype.hasOwnProperty.call(SIMPLE'),
      );
      // `spec-gate` is dispatched before the table rather than inside it, which
      // is why the coverage pack spells it the same way. A probe that read only
      // the table called it a gate the CLI does not run.
      const commands = ['spec-gate',
        ...[...simple.matchAll(/^\s{2}'?([a-z][a-z-]*)'?:\s*\{/gm)].map((m) => m[1])];
      // The umbrella itself cannot be its own lane, and neither can the
      // commands the CLI declares are not gates — read from its `NOT_A_GATE`
      // rather than copied, because this set was one of three copies and
      // adding a command made two of them wrong at once.
      const notAGate = [...cli.slice(cli.indexOf('export const NOT_A_GATE = ['))
        .slice(0, 200).matchAll(/'([a-z][a-z-]+)'/g)].map((m) => m[1]);
      if (notAGate.length === 0) {
        throw new ProbeFailure("the CLI's NOT_A_GATE could not be read; this check would refuse every command");
      }
      const notALane = new Set(['ready', 'lights', 'doctor', 'schema', ...notAGate]);
      const missing = commands.filter((c) => !notALane.has(c) && !listed.has(c));
      if (missing.length > 0) {
        throw new ProbeFailure(
          `${missing.join(', ')} ${missing.length > 1 ? 'are gates' : 'is a gate'} the CLI runs `
          + 'and `ready` would refuse as a lane, so a repository could not put it in `verify`. '
          + 'Add it to READY_GATES in core/src/config.mjs.',
        );
      }
      const stale = [...listed].filter((g) => g !== 'gate-probes' && !commands.includes(g));
      if (stale.length > 0) {
        throw new ProbeFailure(
          `READY_GATES names ${stale.join(', ')}, which the CLI does not run. A lane naming a gate `
          + 'that does not exist is a lane nobody notices is missing.',
        );
      }
    },
  },
  {
    id: 'doctor-has-a-row-for-every-gate-ready-runs',
    name: 'a gate added without a doctor row is a gate nobody can be told how to configure',
    async run() {
      const { ORDER } = await import('../_core.mjs');
      const result = await doctor({ cwd: ROOT });
      const rows = new Set(result.gates.map((g) => g.gate));
      // `gate-probes` needs no configuration at all and has no row by design.
      const missing = ORDER.filter((g) => g !== 'gate-probes' && !rows.has(g));
      if (missing.length > 0) {
        throw new ProbeFailure(
          `${missing.join(', ')} can be a lane in \`ready\` and has no row in doctor. A reader whose ` +
          'gate says CANNOT RUN then has nowhere to find out which key it wanted.',
        );
      }
    },
  },
  {
    id: 'every-gate-is-in-the-default-set-or-says-why-not',
    name: 'a gate absent from the default with no reason written down is a gate nobody is told they have',
    async run() {
      // The forward direction is one column over: READY_GATES against the
      // commands the CLI runs. This is the OTHER direction, and nothing checked
      // it — `ORDER` is what a repository gets when it declares no steps, so a
      // gate in READY_GATES and not in ORDER is carried, documented, probed and
      // run nowhere by default. Measured when this probe was written: eight of
      // fifteen, with no reason recorded anywhere in the tree.
      const { ORDER, DEFAULT_ABSENT, UNDECIDED_PINNED } = await import('../_core.mjs');
      // READY_GATES is module-private, and read by text here for the reason the
      // CLI gives its own NOT_A_GATE: a second copy of the list goes stale and
      // the probe is then checking its own copy.
      const cfg = readFileSync(join(ROOT, 'packages/core/src/config.mjs'), 'utf8');
      const at = cfg.indexOf('const READY_GATES = new Set([');
      const listed = at < 0 ? []
        : [...cfg.slice(at, cfg.indexOf(']', at)).matchAll(/'([a-z][a-z-]+)'/g)].map((m) => m[1]);
      if (listed.length === 0) {
        throw new ProbeFailure(
          'READY_GATES could not be read from core/src/config.mjs, so this probe is checking '
          + 'nothing. Either it was re-worded, in which case fix this probe, or it is gone.',
        );
      }

      const unexplained = listed.filter((g) => !ORDER.includes(g) && !(g in DEFAULT_ABSENT));
      if (unexplained.length > 0) {
        throw new ProbeFailure(
          `${unexplained.join(', ')} can be a lane and is not in the default set, with no reason `
          + 'in DEFAULT_ABSENT (core/src/umbrella.mjs). A repository that declares no steps gets '
          + 'neither the gate nor a sentence saying why, and reads the default as the whole '
          + 'framework.',
        );
      }

      const stale = Object.keys(DEFAULT_ABSENT)
        .filter((g) => ORDER.includes(g) || !listed.includes(g));
      if (stale.length > 0) {
        throw new ProbeFailure(
          `DEFAULT_ABSENT explains ${stale.join(', ')}, which the default set runs or this `
          + 'framework does not carry. A reason for an absence that is not there is read as a '
          + 'limit that is not there.',
        );
      }

      // A row whose reason is a shrug is worse than no row: it reads as decided.
      const KINDS = ['cannot', 'undecided'];
      const shrug = Object.entries(DEFAULT_ABSENT).filter(([, r]) => !KINDS.includes(r?.kind)
        || typeof r?.why !== 'string' || r.why.trim().length < 40);
      if (shrug.length > 0) {
        throw new ProbeFailure(
          `${shrug.map(([g]) => g).join(', ')} in DEFAULT_ABSENT has no \`kind\` of `
          + `${KINDS.join(' or ')}, or a \`why\` short enough to be a placeholder. The map exists `
          + 'so that an absence costs somebody a sentence; a row that costs nothing is the '
          + 'silent absence again, with a key in front of it.',
        );
      }

      const undecided = Object.entries(DEFAULT_ABSENT)
        .filter(([, r]) => r.kind === 'undecided').map(([g]) => g);
      if (undecided.length !== UNDECIDED_PINNED) {
        throw new ProbeFailure(
          `${undecided.length} row(s) of DEFAULT_ABSENT say \`undecided\` (${undecided.join(', ')}) `
          + `and UNDECIDED_PINNED is ${UNDECIDED_PINNED}. It is a pin and not a maximum: decide one `
          + 'and lower it, park a ninth gate and raise it. Either way the number is in a diff.',
        );
      }
    },
  },
];
