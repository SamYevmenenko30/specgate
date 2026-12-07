/**
 * probes/gate-change.mjs — the gate that watches the gates, watched.
 *
 * This one is circular by nature: it is a gate whose subject is edits to
 * gates, so it is also a gate a branch can edit. The probes cannot break that
 * circle either — they run from the branch too. What they can do is make the
 * three ways it goes wrong impossible to introduce silently: a glob that
 * catches too much, a base that was quietly swapped, and an empty watch list
 * that passes everything.
 *
 * Every probe here needs real history — the gate reads commits, not the
 * working tree — so they all use `gitScratch`.
 */

import {
  gitScratch, scratch, runGate, runGateViaSymlink,
  assertStatus, assertOut, assertNotOut,
} from './_harness.mjs';

const OK = 0;
const FAIL = 1;
const CANNOT_RUN = 2;

const GATE = 'gate-change';

/** Nothing inherited from the machine: a probe that reads the developer's own
 *  SPECGATE_LABELS is a probe that passes on one laptop. */
const CLEAN_ENV = { SPECGATE_LABELS: '', SPECGATE_BASE_REF: '' };
const run = (dir, args = [], env = {}) => runGate(dir, GATE, args, { ...CLEAN_ENV, ...env });

const WATCHED = ['packages/gates/**', '.github/workflows/*.yml'];

const GATE_FILE = '// a gate\nexport const check = () => 0;\n';

/** The committed state every probe starts from: a gate, a fixture beside it, a
 *  workflow, and a document that is none of those. */
const BASE_FILES = {
  'packages/gates/thing.mjs': GATE_FILE,
  'packages/gates/fixtures/sample.ts': 'export const sample = 1;\n',
  '.github/workflows/ci.yml': 'name: ci\n',
  'docs/notes.md': 'notes\n',
};

function repo({ paths = WATCHED, except = [], branchFiles, message = 'work', realpath = true } = {}) {
  return gitScratch({
    config: { gateChange: { paths, except } },
    files: BASE_FILES,
    branchFiles,
    message,
    realpath,
  });
}

export const probes = [
  {
    id: 'baseline',
    baseline: true,
    name: 'a branch that touches no gate passes, and says how many globs it checked',
    run() {
      const s = repo({ branchFiles: { 'docs/notes.md': 'notes, edited\n' } });
      try {
        const res = run(s.dir);
        assertStatus(res, OK, 'baseline');
        assertOut(res, 'no gate file touched', 'baseline');
        assertOut(res, '2 glob(s) checked', 'baseline — the glob count is missing');
        assertNotOut(res, '✗', 'baseline');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'GC01',
    name: 'a branch editing a gate with nothing declared fails, naming the file and both ways out',
    run() {
      const s = repo({ branchFiles: { 'packages/gates/thing.mjs': `${GATE_FILE}// weakened\n` } });
      try {
        const res = run(s.dir);
        assertStatus(res, FAIL, 'GC01');
        assertOut(res, 'GC01', 'GC01');
        assertOut(res, 'packages/gates/thing.mjs', 'GC01 — the changed gate was not named');
        assertOut(res, 'gate-change', 'GC01 — the label was not named');
        assertOut(res, 'Gate-change:', 'GC01 — the trailer was not named');
        // The per-glob tally is the defence against an over-matching glob, so it
        // is part of the contract, not decoration.
        assertOut(res, 'packages/gates/**', 'GC01 — the tally does not name the glob');
        assertOut(res, '1 file(s)', 'GC01 — the tally does not count');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'declared-by-label',
    name: 'the same branch passes with the label',
    run() {
      const s = repo({ branchFiles: { 'packages/gates/thing.mjs': `${GATE_FILE}// weakened\n` } });
      try {
        const res = run(s.dir, ['--labels', 'needs-review,gate-change']);
        assertStatus(res, OK, 'declared by label');
        assertOut(res, 'declared by the label', 'declared by label');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'label-from-the-environment',
    name: 'the label is read from the configured environment variable, which is how CI passes it',
    run() {
      // The workflow sets SPECGATE_LABELS; if this path breaks, every PR in
      // every adopting repository fails the gate and the label stops working.
      const s = repo({ branchFiles: { 'packages/gates/thing.mjs': `${GATE_FILE}// weakened\n` } });
      try {
        const res = run(s.dir, [], { SPECGATE_LABELS: 'other,gate-change,more' });
        assertStatus(res, OK, 'label from env');
        assertOut(res, 'declared by the label', 'label from env');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'declared-by-trailer',
    name: 'a Gate-change trailer with a reason declares it, and the reason is printed',
    run() {
      const s = repo({
        branchFiles: { 'packages/gates/thing.mjs': `${GATE_FILE}// weakened\n` },
        message: 'weaken the gate\n\nGate-change: the glob list gains the workflows directory',
      });
      try {
        const res = run(s.dir);
        assertStatus(res, OK, 'declared by trailer');
        assertOut(res, 'the glob list gains the workflows directory', 'declared by trailer');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'GC03',
    name: 'a trailer whose reason is not a reason fails',
    run() {
      const s = repo({
        branchFiles: { 'packages/gates/thing.mjs': `${GATE_FILE}// weakened\n` },
        message: 'weaken the gate\n\nGate-change: because',
      });
      try {
        const res = run(s.dir);
        assertStatus(res, FAIL, 'GC03');
        assertOut(res, 'GC03', 'GC03');
        assertOut(res, 'at least a sentence', 'GC03');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'GC02-stray-declaration',
    name: 'a declaration with no gate change is itself a failure, label or trailer',
    run() {
      const label = repo({ branchFiles: { 'docs/notes.md': 'edited\n' } });
      try {
        const res = run(label.dir, ['--labels', 'gate-change']);
        assertStatus(res, FAIL, 'GC02 label');
        assertOut(res, 'GC02', 'GC02 label');
        assertOut(res, 'Remove it', 'GC02 label — it does not say what to do');
      } finally { label.cleanup(); }
      const trailer = repo({
        branchFiles: { 'docs/notes.md': 'edited\n' },
        message: 'notes\n\nGate-change: this branch does not actually touch a gate',
      });
      try {
        const res = run(trailer.dir);
        assertStatus(res, FAIL, 'GC02 trailer');
        assertOut(res, 'GC02', 'GC02 trailer');
      } finally { trailer.cleanup(); }
    },
  },
  {
    id: 'a-glob-stops-at-a-slash',
    name: 'the measured over-match: scripts/*.ts must not reach a fixture two directories down',
    run() {
      // Measured in the source repository: as a bare git pathspec
      // `scripts/*.ts` matches 18 tracked files, `:(glob)scripts/*.ts` matches
      // 12. The six extra are a migrator's sources and fixtures, so the label
      // was demanded for editing test data — and a label demanded for nothing
      // is a label people learn to apply without reading.
      const deep = repo({
        paths: ['scripts/*.ts'],
        branchFiles: { 'scripts/legacy-migrate/fixture/seed.ts': 'export const seed = 1;\n' },
      });
      try {
        const res = run(deep.dir);
        assertStatus(res, OK, 'glob stops at a slash');
        assertNotOut(res, 'GC01', 'glob stops at a slash — a nested fixture was read as a gate');
      } finally { deep.cleanup(); }
      const shallow = repo({
        paths: ['scripts/*.ts'],
        branchFiles: { 'scripts/gate.ts': 'export const gate = 1;\n' },
      });
      try {
        const res = run(shallow.dir);
        assertStatus(res, FAIL, 'glob at its own level');
        assertOut(res, 'scripts/gate.ts', 'glob at its own level');
      } finally { shallow.cleanup(); }
    },
  },
  {
    id: 'except-carves-fixtures-out',
    name: 'except removes a path a broad glob would otherwise claim',
    run() {
      const s = repo({
        except: ['packages/gates/fixtures/**'],
        branchFiles: { 'packages/gates/fixtures/sample.ts': 'export const sample = 2;\n' },
      });
      try {
        const res = run(s.dir);
        assertStatus(res, OK, 'except');
        assertNotOut(res, 'GC01', 'except — the excluded fixture still counted');
      } finally { s.cleanup(); }
      // And the exception must not swallow the gate beside it.
      const still = repo({
        except: ['packages/gates/fixtures/**'],
        branchFiles: { 'packages/gates/thing.mjs': `${GATE_FILE}// weakened\n` },
      });
      try {
        assertStatus(run(still.dir), FAIL, 'except — the gate itself stopped counting');
      } finally { still.cleanup(); }
    },
  },
  {
    id: 'moving-a-gate-out-still-counts',
    name: 'a gate moved out of the watched directory is a gate change',
    run() {
      // Renames are NOT detected on purpose: with rename detection a gate moved
      // to tools/ shows up only at its new path, which nothing watches, and the
      // branch has quietly taken a file out of the gate set.
      const s = repo({
        branchFiles: { 'packages/gates/thing.mjs': null, 'tools/thing.mjs': GATE_FILE },
      });
      try {
        const res = run(s.dir);
        assertStatus(res, FAIL, 'moved out');
        assertOut(res, 'packages/gates/thing.mjs', 'moved out — the departure was not noticed');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'GC00-no-paths',
    name: 'an empty watch list is cannot-run, never a pass',
    run() {
      const s = repo({ paths: [], branchFiles: { 'packages/gates/thing.mjs': `${GATE_FILE}// x\n` } });
      try {
        const res = run(s.dir);
        assertStatus(res, CANNOT_RUN, 'no paths');
        assertOut(res, 'would pass every branch', 'no paths');
        assertNotOut(res, '✓', 'no paths — it read as a pass');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'GC00-not-a-git-repository',
    name: 'without git there is no branch to judge, and that is cannot-run',
    run() {
      const s = scratch({ config: { gateChange: { paths: WATCHED } }, files: BASE_FILES });
      try {
        const res = run(s.dir);
        assertStatus(res, CANNOT_RUN, 'no git');
        assertOut(res, 'not a git repository', 'no git');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'GC00-named-base-does-not-resolve',
    name: 'a base named and unresolvable is cannot-run, with no silent fallback to main',
    run() {
      // The dangerous version of this bug is not the error — it is the fallback.
      // CI passes `--base origin/<base_ref>`; a gate that answers about local
      // `main` when that ref is missing has answered a different question in
      // the one place nobody reads the log.
      const s = repo({ branchFiles: { 'packages/gates/thing.mjs': `${GATE_FILE}// weakened\n` } });
      try {
        const res = run(s.dir, ['--base', 'origin/does-not-exist']);
        assertStatus(res, CANNOT_RUN, 'bad base');
        assertOut(res, 'no fallback', 'bad base');
        assertNotOut(res, 'GC01', 'bad base — it fell back to another base and answered anyway');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'GC00-pathspec-magic-in-the-config',
    name: 'a path carrying git pathspec magic is refused, not silently given two meanings',
    run() {
      const s = repo({ paths: [':(glob)packages/gates/**'], branchFiles: { 'docs/notes.md': 'x\n' } });
      try {
        const res = run(s.dir);
        assertStatus(res, CANNOT_RUN, 'pathspec magic');
        assertOut(res, ':(glob)packages/gates/**', 'pathspec magic — the entry was not quoted');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'GC00-unknown-key',
    name: 'a misspelled gateChange key is refused instead of ignored',
    run() {
      const s = gitScratch({
        config: { gateChange: { path: WATCHED } },
        files: BASE_FILES,
        branchFiles: { 'docs/notes.md': 'x\n' },
      });
      try {
        const res = run(s.dir);
        assertStatus(res, CANNOT_RUN, 'unknown key');
        assertOut(res, 'path', 'unknown key — the gate did not name it');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'working-tree-is-a-note-not-a-verdict',
    name: 'an uncommitted gate edit is reported and does not decide the verdict',
    run() {
      const s = repo({ branchFiles: { 'docs/notes.md': 'x\n' } });
      try {
        s.git('rm', '-q', '--cached', 'packages/gates/thing.mjs');
        const res = run(s.dir);
        assertStatus(res, OK, 'dirty tree');
        assertOut(res, 'working tree', 'dirty tree — the note is missing');
        assertNotOut(res, 'GC01', 'dirty tree — an uncommitted edit decided the verdict');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'symlink-trap',
    name: 'the gate runs, and still reports, when reached through a symlink',
    run() {
      // Both non-canonical at once: the working directory at its /var spelling
      // and the gate reached through a link. A main guard comparing argv[1]
      // with import.meta.url as strings exits 0 here having run nothing — which
      // is why this fixture plants a real defect: the broken guard then shows
      // up as a pass with no output, not as a pass with the right output.
      const s = repo({
        branchFiles: { 'packages/gates/thing.mjs': `${GATE_FILE}// weakened\n` },
        realpath: false,
      });
      try {
        const res = runGateViaSymlink(s.dir, GATE, [], CLEAN_ENV);
        assertStatus(res, FAIL, 'symlink trap');
        assertOut(res, 'GC01', 'symlink trap — the gate produced no verdict at all');
      } finally { s.cleanup(); }
    },
  },
];
