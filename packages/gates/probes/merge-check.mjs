/**
 * probes/merge-check.mjs — the gate that reads the merge result, probed.
 *
 * This pack carries one probe the rest of the set does not have an equivalent
 * of, and it is the point of the whole card: **`merge-only` plants the defect
 * and then asserts that each side ALONE is clean.** A gate that reported the
 * collision while reading only this branch would pass every other probe here
 * and would not be this gate at all — the nine recorded cases of W8 are
 * precisely the ones where both sides are right.
 *
 * The negative half is bigger than usual, and deliberately: two of the three
 * lanes read PROSE, where a rule that fires once too often gets the gate turned
 * off. Each negative control below is a shape that the first version of the
 * rule reported and should not have, measured on this repository's own
 * documents or on the largest corpus.
 */

import {
  scratch, gitScratch, runGate, runGateViaSymlink, assertStatus, assertOut, assertNotOut,
} from './_harness.mjs';

const OK = 0;
const FAIL = 1;
const CANNOT_RUN = 2;

const GATE = 'merge-check';

/** Three migrations, which is what makes the directory a number space. */
const MIGRATIONS = {
  'migrations/0001_identity.sql': 'create table a();\n',
  'migrations/0002_catalog.sql': 'create table b();\n',
  'migrations/0003_orders.sql': 'create table c();\n',
};

const BOARD = {
  board: {
    dir: 'backlog',
    columnFrom: 'front-matter',
    columnKey: 'status',
    columns: ['backlog', 'in progress', 'done'],
  },
};

const card = (id, status) => `---\nid: ${id}\nstatus: ${status}\n---\n\n# ${id}\n\nbody\n`;

const cards = (spec) => Object.fromEntries(
  Object.entries(spec).map(([id, status]) => [`backlog/${id}.md`, card(id, status)]),
);

export const probes = [
  {
    id: 'baseline',
    baseline: true,
    name: 'a clean merge result passes, and the tail says what it read',
    run() {
      const s = gitScratch({
        config: BOARD,
        files: {
          ...MIGRATIONS,
          ...cards({ 'SG-1': 'done', 'SG-2': 'done', 'SG-3': 'backlog' }),
          'backlog/README.md': 'Two are done: SG-1, SG-2. One is in the backlog.\n',
          'docs/note.md': 'see [the plan](../README.md) and `migrations/0001_identity.sql`\n',
          'README.md': 'root\n',
        },
        branchFiles: { 'migrations/0004_covers.sql': 'create table d();\n' },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'baseline');
        assertOut(res, '1 number space(s)', 'baseline — the migrations directory was not read as a space');
        assertOut(res, '1 stated count(s)', 'baseline — the index claim was not read');
        assertNotOut(res, '✗', 'baseline');
      } finally { s.cleanup(); }
    },
  },

  // ── the class this gate exists for ───────────────────────────────────────
  {
    id: 'MC01',
    name: 'a number both sides allocate is reported, naming both files and both sides',
    run() {
      const s = gitScratch({
        files: MIGRATIONS,
        branchFiles: { 'migrations/0004_covers.sql': 'create table d();\n' },
        baseCommits: [{ files: { 'migrations/0004_chats.sql': 'create table e();\n' } }],
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, FAIL, 'MC01');
        assertOut(res, 'MC01', 'MC01');
        assertOut(res, 'BOTH SIDES', 'MC01 — the finding did not say the merge creates it');
        assertOut(res, '0004_covers.sql', 'MC01 — this branch\'s file was not named');
        assertOut(res, '0004_chats.sql', 'MC01 — the base\'s file was not named');
        assertOut(res, 'this branch', 'MC01 — the sides were not named');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'merge-only',
    name: 'THE control: the same defect read from one side alone is clean',
    run() {
      const s = gitScratch({
        files: MIGRATIONS,
        branchFiles: { 'migrations/0004_covers.sql': 'create table d();\n' },
        baseCommits: [{ files: { 'migrations/0004_chats.sql': 'create table e();\n' } }],
      });
      try {
        // `--base HEAD` is this branch merged with itself: the tree is exactly
        // what a gate running on the branch would see, and it holds one 0004.
        const branch = runGate(s.dir, GATE, ['--base', 'HEAD']);
        assertStatus(branch, OK, 'merge-only — this branch alone must be clean');
        assertNotOut(branch, 'MC01', 'merge-only — this branch alone must be clean');
        // And the base alone, for the same reason.
        const base = runGate(s.dir, GATE, ['--base', 'main']);
        assertStatus(base, FAIL, 'merge-only — the MERGE must still be reported');
        assertOut(base, 'MC01', 'merge-only — the merge must still be reported');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'MC02',
    name: 'a duplicate this branch added is reported, and says the branch added it',
    run() {
      const s = gitScratch({
        files: MIGRATIONS,
        branchFiles: { 'migrations/0003_covers.sql': 'create table d();\n' },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, FAIL, 'MC02');
        assertOut(res, 'MC02', 'MC02');
        assertOut(res, 'number `0003`', 'MC02 — the number was not named');
        assertOut(res, 'this branch added one of them', 'MC02 — the message did not place the blame');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'pre-existing',
    name: 'a duplicate that was already on both sides is a note, not a failure',
    run() {
      const s = gitScratch({
        files: { ...MIGRATIONS, 'migrations/0003_extra.sql': 'create table d();\n' },
        branchFiles: { 'docs/note.md': 'unrelated\n' },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'pre-existing — a branch is not refused for what the base already had');
        assertOut(res, 'already claimed twice', 'pre-existing — the note is missing');
        assertOut(res, '0003', 'pre-existing — the note did not name the number');
        assertNotOut(res, 'MC02', 'pre-existing — it must not be a finding');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'MC03',
    name: 'a declared content space reports one id claimed in two files',
    run() {
      const s = gitScratch({
        config: {
          mergeCheck: {
            registries: [{ id: 'finding', files: 'docs/reviews/**', claim: '^#{2,4}\\s+(I-\\d+)\\b' }],
          },
        },
        files: { 'docs/reviews/round-1.md': '## I-33\n\nthe first one\n' },
        branchFiles: { 'docs/reviews/round-2.md': '## I-33\n\na different one\n' },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, FAIL, 'MC03');
        assertOut(res, 'MC03', 'MC03');
        assertOut(res, 'I-33', 'MC03 — the id was not named');
        assertOut(res, 'round-2.md', 'MC03 — the claiming file was not named');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'MC03-one-file',
    name: 'a declared number claimed twice in ONE document is still claimed twice',
    run() {
      const config = {
        mergeCheck: {
          registries: [{ id: 'weak-spot', files: 'docs/weak-spots.md', claim: '^##\\s+(W\\d+)\\b' }],
        },
      };
      const s = gitScratch({
        config,
        files: { 'docs/weak-spots.md': '## W1\n\nfirst\n\n## W2\n\nsecond\n' },
        // The branch adds no FILE: it renumbers a section, which is how this
        // shape actually happens, and what the path-keyed version of the rule
        // called pre-existing.
        branchFiles: { 'docs/weak-spots.md': '## W1\n\nfirst\n\n## W1\n\nsecond\n' },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, FAIL, 'MC03-one-file');
        assertOut(res, 'MC03', 'MC03-one-file');
        assertOut(res, 'docs/weak-spots.md:1', 'MC03-one-file — the first claim\'s line was not named');
        assertOut(res, 'docs/weak-spots.md:5', 'MC03-one-file — the second claim\'s line was not named');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'mention',
    name: 'a MENTION of a claimed id is not a second claim',
    run() {
      const s = gitScratch({
        config: {
          mergeCheck: {
            registries: [{ id: 'finding', files: 'docs/reviews/**', claim: '^#{2,4}\\s+(I-\\d+)\\b' }],
          },
        },
        files: { 'docs/reviews/round-1.md': '## I-33\n\nthe first one\n' },
        branchFiles: {
          'docs/reviews/round-2.md': '## I-40\n\nthis repeats what I-33 said, see I-33 above\n',
        },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'mention — a reference is not an allocation');
        assertNotOut(res, 'I-33', 'mention — a reference was reported as a claim');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'dated',
    name: 'a directory of dated file names is not a number space',
    run() {
      const s = gitScratch({
        files: {
          'notes/2026-11-26-standup.md': 'a\n',
          'notes/2026-11-26-review.md': 'b\n',
          'notes/2026-11-27-standup.md': 'c\n',
        },
        branchFiles: { 'notes/2026-11-27-retro.md': 'd\n' },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'dated — two notes written on one day are not a collision');
        assertOut(res, '0 number space(s)', 'dated — a date was read as an allocated number');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'two-files',
    name: 'two numbered files are not a sequence anybody allocates from',
    run() {
      const s = gitScratch({
        files: { 'odds/0007_one.sql': 'a\n' },
        branchFiles: { 'odds/0007_two.sql': 'b\n' },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'two-files — the threshold must hold');
        assertOut(res, '0 number space(s)', 'two-files — a pair was read as a space');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'notSpaces',
    name: 'a directory where one id legitimately carries several files is excluded by config',
    run() {
      const files = {
        'tickets/ACME-430-fe.md': 'front end\n',
        'tickets/ACME-430-be.md': 'back end\n',
        'tickets/ACME-431-all.md': 'both\n',
      };
      const defaults = gitScratch({ files, branchFiles: { 'tickets/ACME-431-more.md': 'x\n' } });
      try {
        const res = runGate(defaults.dir, GATE);
        assertStatus(res, FAIL, 'notSpaces — without the exclusion this IS a collision');
        assertOut(res, 'ACME-431', 'notSpaces — the default behaviour changed');
      } finally { defaults.cleanup(); }
      const excluded = gitScratch({
        config: { mergeCheck: { notSpaces: ['tickets/**'] } },
        files,
        branchFiles: { 'tickets/ACME-431-more.md': 'x\n' },
      });
      try {
        const res = runGate(excluded.dir, GATE);
        assertStatus(res, OK, 'notSpaces — the exclusion did not take');
        assertOut(res, '0 number space(s)', 'notSpaces — the space was still discovered');
      } finally { excluded.cleanup(); }
    },
  },

  // ── the index lane ───────────────────────────────────────────────────────
  {
    id: 'MC06',
    name: 'THE measured defect: a counted list that leaves records out',
    run() {
      const s = gitScratch({
        config: BOARD,
        files: {
          ...cards({
            'SG-1': 'done', 'SG-2': 'done', 'SG-3': 'done', 'SG-4': 'done', 'SG-5': 'done',
          }),
          'backlog/README.md': '# Board\n\n**Three are done: SG-1, SG-2, SG-3**, and the rest are '
            + 'in flight.\n',
        },
        branchFiles: { 'docs/note.md': 'x\n' },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, FAIL, 'MC06');
        assertOut(res, 'MC06', 'MC06');
        assertOut(res, 'leaves out 2', 'MC06 — the number left out was not stated');
        assertOut(res, 'SG-4, SG-5', 'MC06 — the records left out were not named');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'MC04',
    name: 'a count that disagrees with its own list is reported, and nothing else is',
    run() {
      const s = gitScratch({
        config: BOARD,
        files: {
          // THREE done cards and a list of two: without the suppression this
          // line also earns an MC06, which is what makes the assertion below
          // mean something. A mutation caught the first version, where the
          // list was short and there was nothing left out to report.
          ...cards({ 'SG-1': 'done', 'SG-2': 'done', 'SG-3': 'done' }),
          'backlog/README.md': 'Three are done: SG-1, SG-2.\n',
        },
        branchFiles: { 'docs/note.md': 'x\n' },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, FAIL, 'MC04');
        assertOut(res, 'MC04', 'MC04');
        assertOut(res, 'says 3 done and then lists 2', 'MC04 — the disagreement was not stated');
        assertNotOut(res, 'MC06', 'MC04 — an incoherent claim must not also produce MC06');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'MC05',
    name: 'an id listed under a status its own record does not carry',
    run() {
      const s = gitScratch({
        config: BOARD,
        files: {
          ...cards({ 'SG-1': 'done', 'SG-2': 'backlog' }),
          'backlog/README.md': 'Two are done: SG-1, SG-2.\n',
        },
        branchFiles: { 'docs/note.md': 'x\n' },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, FAIL, 'MC05');
        assertOut(res, 'MC05', 'MC05');
        assertOut(res, 'lists SG-2 as done', 'MC05 — the id was not named');
        assertOut(res, 'backlog/SG-2.md', 'MC05 — the record was not named');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'MC07',
    name: 'an id listed in the index that is no record at all',
    run() {
      const s = gitScratch({
        config: BOARD,
        files: {
          ...cards({ 'SG-1': 'done', 'SG-2': 'backlog' }),
          'backlog/README.md': 'Two are done: SG-1, SG-9.\n',
        },
        branchFiles: { 'docs/note.md': 'x\n' },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, FAIL, 'MC07');
        assertOut(res, 'MC07', 'MC07');
        assertOut(res, 'SG-9', 'MC07 — the missing record was not named');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'pointer',
    name: 'a POINTER to records is not a claim about their status',
    run() {
      const s = gitScratch({
        config: BOARD,
        files: {
          ...cards({ 'SG-1': 'done', 'SG-2': 'done' }),
          // The shape measured twenty times in this repository's own prose:
          // "see those backlog items", with both of them long since done.
          'backlog/README.md': '# Board\n\n**Fix.** Probes, and two rules the probe set must '
            + 'keep. Three days. Backlog SG-1, SG-2.\n',
        },
        branchFiles: { 'docs/note.md': 'x\n' },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'pointer — a pointer was read as a claim');
        assertOut(res, '0 stated count(s)', 'pointer — a pointer was counted as a claim');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'quotation',
    name: 'a count inside quotation marks is somebody else\'s sentence',
    run() {
      const s = gitScratch({
        config: BOARD,
        files: {
          ...cards({ 'SG-1': 'done', 'SG-2': 'done', 'SG-3': 'done' }),
          'backlog/README.md': 'Three are done: SG-1, SG-2, SG-3.\n\nThe defect this records: '
            + 'the file once said "One is done: SG-1" while three cards said otherwise.\n',
        },
        branchFiles: { 'docs/note.md': 'x\n' },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'quotation — a recorded defect was reported as a live one');
        assertOut(res, '1 stated count(s)', 'quotation — the quoted count was counted');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'table-row',
    name: 'a finding in a table names the ROW, not the table',
    run() {
      const s = gitScratch({
        config: BOARD,
        files: {
          ...cards({ 'SG-1': 'done', 'SG-2': 'done', 'SG-3': 'backlog' }),
          // The claim is in the FOURTH line of the file. Read as one block the
          // table would carry its header's line number, and a reader sent to
          // the wrong line of a forty-row table is a reader who stops reading
          // the gate's output.
          'backlog/README.md': '| state | items |\n|---|---|\n| nothing | — |\n'
            + '| three are done | SG-1, SG-2, SG-3 |\n',
        },
        branchFiles: { 'docs/note.md': 'x\n' },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, FAIL, 'table-row');
        assertOut(res, 'MC05', 'table-row');
        assertOut(res, 'README.md:4', 'table-row — the finding named the wrong line');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'declared-index',
    name: 'a declared record set and its index, with no board in sight',
    run() {
      const s = gitScratch({
        config: {
          mergeCheck: {
            indexes: [{
              index: 'docs/debt/README.md',
              records: 'docs/debt/TD-*.md',
              idFrom: 'name',
              idPattern: 'TD-\\d+',
              statuses: ['open', 'closed'],
            }],
          },
        },
        files: {
          'docs/debt/TD-0001-one.md': '---\nstatus: open\n---\n\nbody\n',
          'docs/debt/TD-0002-two.md': '---\nstatus: open\n---\n\nbody\n',
          'docs/debt/TD-0003-three.md': '---\nstatus: closed\n---\n\nbody\n',
          'docs/debt/README.md': 'Two are open: TD-0001, TD-0003.\n',
        },
        branchFiles: { 'docs/note.md': 'x\n' },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, FAIL, 'declared-index');
        assertOut(res, 'TD-0003', 'declared-index — the wrongly listed record was not named');
        assertOut(res, 'closed', 'declared-index — the record\'s real status was not quoted');
      } finally { s.cleanup(); }
    },
  },

  // ── the citation lane ────────────────────────────────────────────────────
  {
    id: 'MC08',
    name: 'a citation whose file is not in the merge result',
    run() {
      const s = gitScratch({
        files: {
          'docs/note.md': 'the rule lives in `src/rules/limits.mjs:12`\n',
          'src/rules/other.mjs': 'export const a = 1;\n',
        },
        branchFiles: { 'docs/second.md': 'x\n' },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, FAIL, 'MC08');
        assertOut(res, 'MC08', 'MC08');
        assertOut(res, 'src/rules/limits.mjs', 'MC08 — the missing file was not named');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'MC09',
    name: 'a citation past the end of the file it names, with the real count',
    run() {
      const s = gitScratch({
        files: {
          'docs/note.md': 'see `src/rules/limits.mjs:40`\n',
          'src/rules/limits.mjs': 'a\nb\nc\n',
        },
        branchFiles: { 'docs/second.md': 'x\n' },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, FAIL, 'MC09');
        assertOut(res, 'MC09', 'MC09');
        assertOut(res, 'has 3 line(s)', 'MC09 — the file\'s real length was wrong or missing');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'MC09-range',
    name: 'a RANGE whose end is past the end of the file is as broken as its start',
    run() {
      const s = gitScratch({
        files: {
          'docs/note.md': 'see `src/rules/limits.mjs:2-9`\n',
          'src/rules/limits.mjs': 'a\nb\nc\n',
        },
        branchFiles: { 'docs/second.md': 'x\n' },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, FAIL, 'MC09-range — only the first line of the range was checked');
        assertOut(res, 'MC09', 'MC09-range');
        assertOut(res, 'has 3 line(s)', 'MC09-range — the real length was wrong or missing');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'MC10',
    name: 'a file:line reference THIS BRANCH adds is refused, and the remedy is named',
    run() {
      const s = gitScratch({
        files: {
          'docs/note.md': 'the limits live in `src/rules/limits.mjs`\n',
          'src/rules/limits.mjs': 'a\nb\nc\nd\ne\n',
        },
        branchFiles: { 'docs/note.md': 'the limit is at `src/rules/limits.mjs:3`\n' },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, FAIL, 'MC10');
        assertOut(res, 'MC10', 'MC10');
        assertOut(res, 'Name what is there', 'MC10 — the remedy was not named');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'MC10-existing',
    name: 'a file:line reference the base already carried is left alone',
    run() {
      const s = gitScratch({
        files: {
          'docs/note.md': 'the limit is at `src/rules/limits.mjs:3`\n',
          'src/rules/limits.mjs': 'a\nb\nc\nd\ne\n',
        },
        branchFiles: { 'docs/second.md': 'unrelated\n' },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'MC10-existing — prose nobody touched was refused');
        assertOut(res, '1 citation(s)', 'MC10-existing — the citation was not read at all');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'elided',
    name: 'an elided path is prose, not a citation',
    run() {
      const s = gitScratch({
        files: {
          'docs/note.md': 'see `docs/decisions/ADR-0006-...md:132`\n',
          'docs/decisions/ADR-0006-a-long-name.md': 'a\nb\n',
        },
        branchFiles: { 'docs/second.md': 'x\n' },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'elided — an abbreviated name was read as a broken reference');
        assertOut(res, 'not judged', 'elided — it should be counted as unjudged');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'not-citations',
    name: 'a URL, a link target and a fenced example are not citations',
    run() {
      const s = gitScratch({
        files: {
          'docs/note.md': 'the host is https://example.com:8080/x and the file is '
            + '[the rules](../src/rules/limits.mjs)\n\n```\nsrc/rules/limits.mjs:9999\n```\n',
          'src/rules/limits.mjs': 'a\nb\n',
        },
        branchFiles: { 'docs/second.md': 'x\n' },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'not-citations');
        assertOut(res, '0 citation(s)', 'not-citations — one of the three was read as a citation');
      } finally { s.cleanup(); }
    },
  },

  // ── what it refuses to answer ────────────────────────────────────────────
  {
    id: 'MC00-base',
    name: 'a base that is not a commit is CANNOT RUN, not a pass',
    run() {
      const s = gitScratch({ files: MIGRATIONS, branchFiles: { 'docs/note.md': 'x\n' } });
      try {
        const res = runGate(s.dir, GATE, ['--base', 'origin/nope']);
        assertStatus(res, CANNOT_RUN, 'MC00-base');
        assertOut(res, 'MC00', 'MC00-base');
        assertOut(res, 'not a commit', 'MC00-base — the reason was not named');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'MC00-no-base',
    name: 'no base branch at all is CANNOT RUN, and will not compare a branch with itself',
    run() {
      const s = gitScratch({ files: MIGRATIONS, branchFiles: { 'docs/note.md': 'x\n' } });
      try {
        s.git('branch', '-D', 'main');
        const res = runGate(s.dir, GATE);
        assertStatus(res, CANNOT_RUN, 'MC00-no-base');
        assertOut(res, 'no base branch found', 'MC00-no-base — the reason was not named');
        assertOut(res, 'compare a branch with itself', 'MC00-no-base — the refusal was not explained');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'MC00-empty-base-env',
    name: 'an empty SPECGATE_BASE_REF is a variable nobody set, not a ref named ""',
    run() {
      // Both directions, because the defect had two faces: with a base branch
      // to find, an empty variable must not stop the gate from reading the
      // merge; with none, the reason must be the missing BRANCH and not a ref
      // whose name is empty. Locally this probe passed before the fix as well
      // — the variable is simply unset on a laptop — so it is set HERE rather
      // than left to the environment, which is what made the defect invisible
      // until this repository's first CI run.
      const env = { SPECGATE_BASE_REF: '' };
      const s = gitScratch({ files: MIGRATIONS, branchFiles: { 'docs/note.md': 'x\n' } });
      try {
        const res = runGate(s.dir, GATE, [], env);
        assertNotOut(res, 'is not a commit', 'MC00-empty-base-env — the empty variable was read as a ref');
        assertStatus(res, OK, 'MC00-empty-base-env — the merge was not read');
      } finally { s.cleanup(); }
      const t = gitScratch({ files: MIGRATIONS, branchFiles: { 'docs/note.md': 'x\n' } });
      try {
        t.git('branch', '-D', 'main');
        const res = runGate(t.dir, GATE, [], env);
        assertStatus(res, CANNOT_RUN, 'MC00-empty-base-env — no base');
        assertOut(res, 'no base branch found', 'MC00-empty-base-env — the reason was not named');
      } finally { t.cleanup(); }
    },
  },
  {
    id: 'MC00-not-git',
    name: 'no git is CANNOT RUN — there is no merge to read',
    run() {
      const s = scratch({ files: { 'README.md': 'x\n' } });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, CANNOT_RUN, 'MC00-not-git');
        assertOut(res, 'not a git repository', 'MC00-not-git');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'MC00-registry',
    name: 'a declared claim with no capture group is refused by name',
    run() {
      const s = gitScratch({
        config: { mergeCheck: { registries: [{ id: 'finding', files: 'docs/**', claim: '^## I-\\d+' }] } },
        files: { 'docs/a.md': '## I-1\n' },
        branchFiles: { 'docs/note.md': 'x\n' },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, CANNOT_RUN, 'MC00-registry');
        assertOut(res, 'one capture group', 'MC00-registry — the reason was not named');
        assertOut(res, 'finding', 'MC00-registry — the offending registry was not named');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'MC11',
    name: 'a conflicted merge is CANNOT RUN, naming the paths',
    run() {
      const s = gitScratch({
        files: { 'docs/note.md': 'the original line\n' },
        branchFiles: { 'docs/note.md': 'what this branch says\n' },
        baseCommits: [{ files: { 'docs/note.md': 'what the base says\n' } }],
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, CANNOT_RUN, 'MC11');
        assertOut(res, 'MC11', 'MC11');
        assertOut(res, 'conflicts', 'MC11 — the reason was not named');
        assertOut(res, 'docs/note.md', 'MC11 — the conflicted path was not named');
      } finally { s.cleanup(); }
    },
  },

  // ── properties ───────────────────────────────────────────────────────────
  {
    id: 'dirty',
    name: 'an uncommitted change is not part of what was checked, and the note says so',
    run() {
      const s = gitScratch({
        files: MIGRATIONS,
        branchFiles: { 'docs/note.md': 'x\n' },
      });
      try {
        s.write('migrations/0003_second.sql', 'create table d();\n');
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'dirty — an uncommitted file must not produce a finding');
        assertOut(res, 'uncommitted change(s) are NOT in what was checked', 'dirty — the note is missing');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'json',
    name: '--json carries the findings, the tree it read and which kind of merge it was',
    run() {
      const s = gitScratch({
        files: MIGRATIONS,
        branchFiles: { 'migrations/0003_covers.sql': 'create table d();\n' },
      });
      try {
        const res = runGate(s.dir, GATE, ['--json']);
        assertStatus(res, FAIL, 'json');
        const parsed = JSON.parse(res.out);
        if (parsed.findings[0]?.code !== 'MC02') {
          throw new Error(`json — expected an MC02 finding, got ${JSON.stringify(parsed.findings)}`);
        }
        if (parsed.mergeKind !== 'ff') throw new Error(`json — mergeKind was ${parsed.mergeKind}`);
        if (!/^[0-9a-f]{40,64}$/.test(parsed.tree ?? '')) {
          throw new Error(`json — the tree it read was not reported: ${parsed.tree}`);
        }
        if (parsed.counts.spaces !== 1) throw new Error(`json — counts.spaces was ${parsed.counts.spaces}`);
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'symlink',
    name: 'reached through a symlink it still runs and still reports',
    run() {
      const s = gitScratch({
        files: MIGRATIONS,
        branchFiles: { 'migrations/0003_covers.sql': 'create table d();\n' },
      });
      try {
        const res = runGateViaSymlink(s.dir, GATE);
        assertStatus(res, FAIL, 'symlink');
        assertOut(res, 'MC02', 'symlink — the gate exited without running');
      } finally { s.cleanup(); }
    },
  },
];
