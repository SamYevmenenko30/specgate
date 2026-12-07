/**
 * probes/board.mjs — the board gate, probed, in BOTH shapes.
 *
 * The folder shape (`board/<column>/<card>.md`) is the one that drifts and the
 * one the gate was ported from; the flat shape (status in front matter) is this
 * repository's own backlog. A gate that only understands the repository it was
 * written in is the fork this framework exists to prevent, so both are probed.
 */

import { scratch, gitScratch, runGate, runGateViaSymlink, assertStatus, assertOut, assertNotOut } from './_harness.mjs';

const OK = 0;
const FAIL = 1;
const CANNOT_RUN = 2;

const GATE = 'board';
const COLUMNS = ['0-backlog', '1-in-spec', '2-in-tests', '3-in-progress', '5-done'];

const FOLDER_BOARD = {
  dir: 'board',
  columns: COLUMNS,
  columnFrom: 'folder',
  specFromColumn: '2-in-tests',
  wipColumn: '3-in-progress',
  wipLimit: 1,
};

const card = (id, column, extra = '') =>
  `---\nid: ${id}\ntitle: a card\ncolumn: ${column}\n${extra}---\n\n# ${id}\n`;

/** The fixture every folder-shape probe starts from: two cards, no drift. */
function folderFixture(files = {}, board = {}) {
  return scratch({
    config: { board: { ...FOLDER_BOARD, ...board } },
    files: {
      'board/0-backlog/ABC-1.md': card('ABC-1', '0-backlog'),
      'board/3-in-progress/ABC-2.md': card('ABC-2', '3-in-progress', 'spec: docs/specs/ABC-2.md\n'),
      'docs/specs/ABC-2.md': '# ABC-2\n',
      ...files,
    },
  });
}

export const probes = [
  {
    id: 'baseline',
    baseline: true,
    name: 'a board that agrees with itself passes, and prints its spread',
    run() {
      const s = folderFixture();
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'baseline');
        assertOut(res, '2 card(s)', 'baseline');
        assertOut(res, '3-in-progress 1', 'baseline — the spread is missing');
        assertNotOut(res, '✗', 'baseline');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'BD05',
    name: 'a card moved with mv and not edited is caught',
    run() {
      // The commonest drift there is: the folder says in-progress, the front
      // matter still says backlog, and the printed board lies.
      const s = folderFixture({ 'board/3-in-progress/ABC-1.md': card('ABC-1', '0-backlog') });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, FAIL, 'BD05');
        assertOut(res, 'BD05', 'BD05');
        assertOut(res, 'git mv', 'BD05 — the gate did not say what to do');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'BD09',
    name: 'two cards in progress break a WIP limit of one',
    run() {
      const s = folderFixture({ 'board/3-in-progress/ABC-3.md': card('ABC-3', '3-in-progress', 'spec: docs/specs/ABC-2.md\n') });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, FAIL, 'BD09');
        assertOut(res, 'BD09', 'BD09');
        assertOut(res, 'ABC-2, ABC-3', 'BD09 — the offending cards were not named');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'BD03-BD04',
    name: 'a duplicate id, and a file name that does not start with its id',
    run() {
      const s = folderFixture({ 'board/0-backlog/other.md': card('ABC-1', '0-backlog') });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, FAIL, 'BD03/BD04');
        assertOut(res, 'BD03', 'BD03');
        assertOut(res, 'BD04', 'BD04');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'BD07',
    name: 'a dependency on a card that does not exist is caught',
    run() {
      const s = folderFixture({
        'board/0-backlog/ABC-1.md': card('ABC-1', '0-backlog', 'depends_on: [ABC-99]\n'),
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, FAIL, 'BD07');
        assertOut(res, 'ABC-99, which is not a card', 'BD07');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'BD08',
    name: 'work in progress may not depend on something still in the backlog',
    run() {
      const s = folderFixture({
        'board/3-in-progress/ABC-2.md': card('ABC-2', '3-in-progress', 'spec: docs/specs/ABC-2.md\ndepends_on: [ABC-1]\n'),
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, FAIL, 'BD08');
        assertOut(res, 'BD08', 'BD08');
        assertOut(res, 'still in 0-backlog', 'BD08');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'BD10-missing-spec',
    name: 'a card past the spec column with no spec is caught, and a waived one passes with a reason',
    run() {
      const bare = folderFixture({ 'board/3-in-progress/ABC-2.md': card('ABC-2', '3-in-progress') });
      try {
        const res = runGate(bare.dir, GATE);
        assertStatus(res, FAIL, 'BD10');
        assertOut(res, 'BD10', 'BD10');
      } finally { bare.cleanup(); }
      const waived = folderFixture({
        'board/3-in-progress/ABC-2.md': card('ABC-2', '3-in-progress',
          'spec: none\nspec_waiver: this card builds the gates themselves and has nothing to spec\n'),
      });
      try {
        assertStatus(runGate(waived.dir, GATE), OK, 'BD10 waived');
      } finally { waived.cleanup(); }
      const empty = folderFixture({
        'board/3-in-progress/ABC-2.md': card('ABC-2', '3-in-progress', 'spec: none\nspec_waiver: because\n'),
      });
      try {
        const res = runGate(empty.dir, GATE);
        assertStatus(res, FAIL, 'BD10 waiver too short');
        assertOut(res, 'at least a sentence', 'BD10 waiver too short');
      } finally { empty.cleanup(); }
    },
  },
  {
    id: 'BD10-spec-that-does-not-exist',
    name: 'a card naming a spec file that is not there is caught',
    run() {
      const s = folderFixture({
        'board/3-in-progress/ABC-2.md': card('ABC-2', '3-in-progress', 'spec: docs/specs/gone.md\n'),
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, FAIL, 'BD10 missing file');
        assertOut(res, 'does not exist', 'BD10 missing file');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'flat-board',
    name: 'a flat board keeps every check except the folder one',
    run() {
      const flat = {
        config: { board: {
          dir: 'backlog', columns: ['backlog', 'in progress', 'done'],
          columnFrom: 'front-matter', columnKey: 'status', dependsKey: 'depends',
          wipColumn: 'in progress', wipLimit: 1,
        } },
        files: {
          'backlog/X-1.md': '---\nid: X-1\nstatus: backlog\n---\n\n# X-1\n',
          'backlog/X-2.md': '---\nid: X-2\nstatus: in progress\n---\n\n# X-2\n',
        },
      };
      const ok = scratch(flat);
      try {
        const res = runGate(ok.dir, GATE);
        assertStatus(res, OK, 'flat board');
        assertNotOut(res, 'BD05', 'flat board — the folder check fired on a board with no folders');
      } finally { ok.cleanup(); }
      const two = scratch({ ...flat, files: {
        ...flat.files,
        'backlog/X-3.md': '---\nid: X-3\nstatus: in progress\n---\n\n# X-3\n',
      } });
      try {
        const res = runGate(two.dir, GATE);
        assertStatus(res, FAIL, 'flat board WIP');
        assertOut(res, 'BD09', 'flat board WIP');
      } finally { two.cleanup(); }
    },
  },
  {
    id: 'BD06',
    name: 'a column nobody configured is refused, not quietly counted',
    run() {
      const s = scratch({
        config: { board: { dir: 'backlog', columns: ['backlog', 'done'], columnFrom: 'front-matter', columnKey: 'status' } },
        files: { 'backlog/X-1.md': '---\nid: X-1\nstatus: done — 2026-11-25\n---\n' },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, FAIL, 'BD06');
        assertOut(res, 'BD06', 'BD06');
        assertOut(res, 'is not one of backlog, done', 'BD06');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'BD11-ticket-trailer',
    name: 'a Ticket: trailer naming no card is caught, and a real one passes',
    run() {
      const cfg = { board: {
        dir: 'backlog', columns: ['backlog', 'done'], columnFrom: 'front-matter',
        columnKey: 'status', ticketTrailer: 'X-\\d+',
      } };
      const files = { 'backlog/X-1.md': '---\nid: X-1\nstatus: backlog\n---\n' };
      const bad = gitScratch({ config: cfg, specs: {}, files, branch: { 'note.md': 'x' } });
      try {
        bad.git('-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'work\n\nTicket: X-9');
        const res = runGate(bad.dir, GATE);
        assertStatus(res, FAIL, 'BD11');
        assertOut(res, 'Ticket: X-9', 'BD11 — the trailer was not quoted');
      } finally { bad.cleanup(); }
      const good = gitScratch({ config: cfg, specs: {}, files, branch: { 'note.md': 'x' } });
      try {
        good.git('-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'work\n\nTicket: X-1');
        assertStatus(runGate(good.dir, GATE), OK, 'BD11 real trailer');
      } finally { good.cleanup(); }
    },
  },
  {
    id: 'BD00-no-board',
    name: 'a repository with no board is cannot-run, never a pass',
    run() {
      const s = scratch({ files: { 'README.md': 'no board here\n' } });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, CANNOT_RUN, 'no board');
        // The reason, not the code: a cannot-run has to tell a human why, and
        // every gate here renders it the same way.
        assertOut(res, 'keeps its board somewhere else', 'no board');
        assertNotOut(res, '✓', 'no board — it read as a pass');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'BD00-columns-not-named',
    name: 'a board.dir with no columns is a config error, caught before any card is read',
    run() {
      const s = scratch({ config: { board: { dir: 'backlog' } }, files: { 'backlog/X-1.md': '---\nid: X-1\n---\n' } });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, CANNOT_RUN, 'columns not named');
        assertOut(res, 'board.columns', 'columns not named');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'BD01-BD02',
    name: 'a card with no front matter, and one with no id',
    run() {
      const s = folderFixture({
        'board/0-backlog/ABC-4.md': '# ABC-4 — no front matter at all\n',
        'board/0-backlog/ABC-5.md': '---\ntitle: no id\ncolumn: 0-backlog\n---\n',
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, FAIL, 'BD01/BD02');
        assertOut(res, 'BD01', 'BD01');
        assertOut(res, 'BD02', 'BD02');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'symlink-trap',
    name: 'the gate runs, and still reports, when reached through a symlink',
    run() {
      // Both the working directory and the gate's own path non-canonical, and a
      // card with no id planted: a naive main guard exits 0 here having read no
      // board at all. See _harness.mjs for the measurement.
      const s = scratch({
        realpath: false,
        config: { board: { dir: 'backlog', columns: ['backlog'], columnFrom: 'front-matter', columnKey: 'status' } },
        files: { 'backlog/X-1.md': '---\ntitle: no id\nstatus: backlog\n---\n' },
      });
      try {
        const res = runGateViaSymlink(s.dir, GATE);
        assertStatus(res, FAIL, 'symlink trap');
        assertOut(res, 'BD02', 'symlink trap — the gate produced no verdict at all');
      } finally { s.cleanup(); }
    },
  },
];
