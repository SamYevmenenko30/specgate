/**
 * schema.mjs — the config contract as a JSON schema, generated from DEFAULTS.
 *
 * Generated and committed, like every other artifact of that shape here: the
 * generator is the source of truth, `spec/pipeline.schema.json` is what an
 * editor reads, and a probe asserts the committed file is what the generator
 * produces. A schema written by hand beside a validator is two answers to
 * "what may this key be", and the one people edit against is the one that is
 * wrong.
 *
 * ── What it can express, and what it cannot ────────────────────────────────
 *
 * Types and nesting come from the defaults themselves; the closed sets come
 * from `ENUMS`, which the validator reads too, so those two cannot drift.
 *
 * What a schema cannot say is every rule the validator enforces, and the
 * honest thing is to list them rather than to imply completeness. Each one is
 * in the schema as a `description` and refused by `validate` — a schema is for
 * an editor's completion, not a second gate:
 *
 *   - `redCheck.run` must contain `{file}`, and `runCase` one of `{case}` /
 *     `{caseTitle}`, neither of them quoted in the template;
 *   - a `redCheck.services[]` entry must name `ports` AND `nameMatches`;
 *   - a `ready.steps[]` entry is either a `gate` or a `run`, never both;
 *   - `testGuard.changeTrailers` and `deletionTrailers` must be subsets of
 *     `trailers`;
 *   - `board.specFromColumn` and `wipColumn` must be one of `board.columns`;
 *   - `testFiles.test` entries are suffixes, not globs;
 *   - `gateChange.paths` are globs, not git pathspecs.
 *
 * So: the schema makes the file editable. `specgate doctor` is what tells you
 * whether your adoption is correct.
 */

import { DEFAULTS, ENUMS } from './config.mjs';

const ID = 'https://specgate.dev/pipeline.schema.json';

/** A description for the keys worth one. The rest are documented in
 *  `config.mjs`, which is where somebody reading the defaults already is. */
const NOTES = {
  specsDir: 'Where the specs live, relative to the repository root.',
  ticketPrefixes: 'Prefixes a spec id may use. [] means any PREFIX-<n>.',
  'board.dir': 'The board in git. null — this repository has no board, and the gate says CANNOT RUN rather than passing.',
  'gateChange.paths': 'Globs (`*` stops at a slash, `**` does not), never git pathspecs — the gate adds `:(glob)` itself. [] means CANNOT RUN: a watch list of nothing would pass every branch.',
  'testFiles.test': 'Suffixes, matched with endsWith — not globs. `.test.ts`, `Tests.cs`.',
  'testFiles.lanes': 'The spec-test jurisdictions. Only inside a lane does an unplaceable path become CANNOT VERIFY, which is why lanes are opt-in.',
  'testFiles.impl': 'Implementation, defined POSITIVELY. Empty means by exclusion — anything not guarded and not `neutral`.',
  'redCheck.run': 'The command that runs ONE test file, with `{file}` where the path goes. null — the gate cannot measure anything and says so.',
  'redCheck.runCase': 'The command that runs ONE CASE, with `{case}` or `{caseTitle}`. Both arrive regex-escaped and shell-quoted: do not quote them again.',
  'redCheck.services': 'What a run may talk to. Each entry must name `ports` AND `nameMatches`: the recorded failure is a guard that checked a test database\'s name and not its port.',
  'ready.steps': 'The lanes this repository requires. null — every ported gate. An entry is either a `gate` or a `run` command, never both.',
  'ready.ledger': 'A file that gains one JSON line per run. null — none, because a gate that writes into a repository unasked is a gate they turn off.',
  'testGuard.label': 'A blanket waiver label. null — none, which is fail-closed: one legitimate conflict otherwise disarms the gate for the branch\'s life.',
};

/** The shape of one lane, and of one service, and of one step: arrays of
 *  objects whose defaults live inside the validator rather than in DEFAULTS. */
const ITEM_SHAPES = {
  'testFiles.lanes': {
    type: 'object',
    required: ['name', 'dir', 'ext', 'ports'].filter((k) => k !== 'ports'),
    properties: {
      name: { type: 'string' },
      dir: { type: 'string', description: 'A path PREFIX, not a glob: one lane, one directory.' },
      ext: { type: 'array', items: { type: 'string' }, description: "The suffixes THIS lane's runner collects — the collector, not a preference." },
      specDir: { enum: ENUMS['testFiles.lanes[].specDir'] },
      caseFile: { enum: ENUMS['testFiles.lanes[].caseFile'] },
      caseFilePattern: { type: ['string', 'null'], description: 'A regex, when neither caseFile form fits. Named groups `assertion` and `slug` are read.' },
      skeletonDir: { type: ['string', 'null'] },
      supportDirs: { type: 'array', items: { type: 'string' } },
    },
    additionalProperties: false,
  },
  'redCheck.services': {
    type: 'object',
    required: ['name', 'env', 'ports', 'nameMatches'],
    properties: {
      name: { type: 'string' },
      env: { type: 'string', description: 'The variable carrying the connection URL.' },
      hosts: { type: 'array', items: { type: 'string' } },
      ports: { type: 'array', items: { type: 'integer' }, minItems: 1, description: 'Required. A port the URL does not state is UNKNOWN, not a default.' },
      nameMatches: { type: 'string', description: 'Required. A regex the database name must match.' },
      notSameAs: { type: ['string', 'null'], description: 'A variable this one must not equal — two names for one URL is the development database wearing a test name.' },
    },
    additionalProperties: false,
  },
  'ready.steps': {
    type: 'object',
    properties: {
      gate: { type: 'string', description: 'A gate: the verdict is its exit status AND its own --json.' },
      name: { type: 'string', description: 'What the block calls this step.' },
      run: { type: 'string', description: 'A command: an exit status is all there is, and the block says so.' },
      args: { type: 'array', items: { type: 'string' } },
      quick: { type: 'boolean', description: 'In the inner loop. The probe set is deliberately not.' },
    },
    additionalProperties: false,
  },
};

function typeOf(value) {
  if (value === null) return ['string', 'null'];
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return 'integer';
  return typeof value;
}

function propertyFor(path, value) {
  const node = {};
  const enumerated = ENUMS[path];
  if (enumerated !== undefined && Array.isArray(value)) {
    // A closed set on a LIST constrains its items, not the list. `idSource` is
    // an ordered list of three allowed sources, and reading the enum onto the
    // key itself said the value must BE one of those strings.
    node.type = 'array';
    node.items = { enum: [...enumerated] };
    node.default = [...value];
  } else if (enumerated !== undefined) {
    node.enum = [...enumerated];
  } else if (Array.isArray(value)) {
    node.type = 'array';
    const shape = ITEM_SHAPES[path];
    if (shape) node.items = shape;
    else if (value.length > 0) node.items = { type: typeOf(value[0]) };
    else node.items = { type: 'string' };
  } else if (value !== null && typeof value === 'object') {
    node.type = 'object';
    node.additionalProperties = false;
    node.properties = {};
    for (const [key, inner] of Object.entries(value)) {
      node.properties[key] = propertyFor(`${path}.${key}`, inner);
    }
  } else {
    node.type = typeOf(value);
  }
  if (value !== undefined && !Array.isArray(value) && (value === null || typeof value !== 'object')) {
    node.default = value;
  } else if (Array.isArray(value) && value.length === 0) {
    node.default = [];
  }
  if (NOTES[path]) node.description = NOTES[path];
  return node;
}

/** The schema, as an object. `specgate schema` writes it; a probe compares. */
export function jsonSchema() {
  const properties = {};
  for (const [key, value] of Object.entries(DEFAULTS)) {
    properties[key] = propertyFor(key, value);
  }
  // `gates` is accepted by the validator and is not in DEFAULTS: a repository
  // may name which gates it wants before `ready.steps` existed. Declared here
  // rather than silently allowed, because `additionalProperties: false` would
  // otherwise make a valid config fail an editor's check.
  properties.gates = {
    type: 'array',
    items: { type: 'string' },
    description: 'Accepted and unused by the gates themselves; `ready.steps` is what declares the lanes.',
  };
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: ID,
    title: 'specgate.config',
    description:
      'Generated from DEFAULTS by packages/core/src/schema.mjs — do not edit. ' +
      'It makes the file editable; `specgate doctor` is what says whether an adoption is correct. ' +
      'Rules a schema cannot express (a {file} in redCheck.run, a step being a gate XOR a command, ' +
      'the trailer subsets) are refused by validate() and described on their keys.',
    type: 'object',
    additionalProperties: false,
    properties,
  };
}

export function schemaText() {
  return `${JSON.stringify(jsonSchema(), null, 2)}\n`;
}
