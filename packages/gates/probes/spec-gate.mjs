/**
 * probes/spec-gate.mjs — one probe per rule spec-gate enforces, plus the three
 * that matter more than any of them: the baseline, the cannot-run cases, and
 * the symlink trap.
 *
 * Read `_harness.mjs` first. Nothing here re-implements a fixture or an
 * assertion.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  BASE_SPEC, GATES, scratch, gitScratch, runGate, runGateViaSymlink, mutate, assertStatus, assertOut, assertNotOut,
} from './_harness.mjs';

const OK = 0;
const FAIL = 1;
const CANNOT_RUN = 2;

/** Each probe: { id, name, run() } — run() throws ProbeFailure or returns. */
export const probes = [
  {
    id: 'baseline',
    baseline: true,
    name: 'an untouched fixture passes, and says how much it read',
    run() {
      const s = scratch();
      try {
        const res = runGate(s.dir);
        assertStatus(res, OK, 'baseline');
        assertOut(res, '✓', 'baseline');
        assertOut(res, '2 statement(s)', 'baseline');
        assertNotOut(res, '✗', 'baseline');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'symlink-trap',
    name: 'the gate runs, and still reports, when reached through a symlink',
    run() {
      // The shape that made six gates in one source repository exit 0 having
      // run nothing: a main guard comparing `process.argv[1]` with
      // `fileURLToPath(import.meta.url)` as strings, and a path that is not
      // canonical. MEASURED: a /var working directory alone does NOT reproduce
      // it — the gate's own path is what has to differ — and the earlier
      // version of this probe therefore passed with the bug in place. So: both
      // non-canonical, and a planted defect, so a guard that refuses to run
      // reads as exit 0 with no output instead of as a pass.
      const s = scratch({ realpath: false, specs: { 'DEMO-1.md': BASE_SPEC.slice(BASE_SPEC.indexOf('\n## Statements')) } });
      try {
        const res = runGateViaSymlink(s.dir, 'spec-gate');
        assertStatus(res, FAIL, 'symlink trap');
        assertOut(res, 'SG02', 'symlink trap — the gate produced no verdict at all');
      } finally { s.cleanup(); }
    },
  },
  planted('SG01', 'front matter that never closes', (t) => t.replace(/^---\nid/, '---\nid').replace('kind: feature\n---\n', 'kind: feature\n')),
  planted('SG02', 'no front matter at all', (t) => t.slice(t.indexOf('\n## Statements'))),
  planted('SG03', 'front matter without an id', (t) => mutate(t, 'id: DEMO-1\n', '')),
  planted('SG04', 'an id that disagrees with the file name', (t) => mutate(t, 'id: DEMO-1', 'id: DEMO-9')),
  {
    id: 'SG05',
    name: 'a ticket prefix the config does not allow',
    run() {
      const s = scratch({ specs: { 'XX-1.md': BASE_SPEC.replace('id: DEMO-1', 'id: XX-1') } });
      try {
        const res = runGate(s.dir);
        assertStatus(res, FAIL, 'SG05');
        assertOut(res, 'SG05', 'SG05');
      } finally { s.cleanup(); }
    },
  },
  planted('SG06', 'a required section missing', (t) => t.slice(0, t.indexOf('## Open questions'))),
  planted('SG07', 'a spec with no statements', (t) =>
    mutate(t, '- **S1 — the gate reads a statement**\n- **S2 — the gate reads a second one**\n', '')),
  planted('SG09', 'a statement bullet that does not parse', (t) =>
    mutate(t, '- **S2 — the gate reads a second one**', '- S2 — not bold, so invisible')),
  planted('SG10', 'a duplicate statement id', (t) =>
    mutate(t, '- **S2 — the gate reads a second one**', '- **S1 — the gate reads a second one**')),
  planted('SG11', 'a hole in the numbering', (t) =>
    mutate(t, '- **S2 — the gate reads a second one**', '- **S4 — the gate reads a second one**')),
  planted('SG13', 'a question with no answer and no declared block', (t) =>
    `${t}\n- **Q2 — who owns this decision?**\n`),
  planted('SG14', 'a question bullet that does not parse', (t) => `${t}\n- Q2: who owns this?\n`),
  planted('SG15', 'an acceptance section that maps nothing', (t) =>
    mutate(t, '| criterion | statements |\n|---|---|\n| AC1 | S1 |\n| AC2 | S2 |\n', 'Everything above, obviously.\n')),
  planted('SG16', 'a criterion that names neither a statement nor a block', (t) =>
    mutate(t, '| AC2 | S2 |', '| AC2 |  |')),
  planted('SG17', 'a criterion citing a statement that does not exist', (t) =>
    mutate(t, '| AC2 | S2 |', '| AC2 | S9 |')),
  planted('SG19', 'a statement still carrying a template placeholder', (x) =>
    mutate(x, '- **S2 — the gate reads a second one**', '- **S2 — <TODO: say what the gate does>**')),
  {
    id: 'template-is-refused',
    name: 'the shipped spec template does not pass the gate it ships with',
    run() {
      // `specgate init` tells the author the template will fail until it is
      // filled in. That sentence has to be true.
      const template = readFileSync(join(GATES, '../../templates/spec.md'), 'utf8');
      const s = scratch({ specs: { 'DEMO-1.md': template.replaceAll('TICKET-1', 'DEMO-1') } });
      try {
        const res = runGate(s.dir);
        assertStatus(res, FAIL, 'template');
        assertOut(res, 'SG19', 'template');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'SG12',
    name: 'an open question that declares what it blocks is a note, not a failure',
    run() {
      const s = scratch({
        specs: { 'DEMO-1.md': `${mutate(BASE_SPEC, '| AC2 | S2 |', '| AC2 | blocked: Q2 |')}\n- **Q2 — still open, and it blocks AC2**\n` },
      });
      try {
        const res = runGate(s.dir);
        assertStatus(res, OK, 'SG12');
        assertOut(res, 'SG12', 'SG12');
        assertOut(res, '✓', 'SG12');
        // The MARK and the COUNT, not just the code and the exit status: this
        // probe passed while the renderer printed `✗` on the note's own line
        // and dropped it from the tally, because `ruled` normalised `warn` to
        // `note` and the renderer still compared the old word (SG-E3). A note
        // printed as a failure is a lie about the exit code beside it.
        assertOut(res, '! ', 'a note is marked as one');
        assertOut(res, '1 note(s)', 'and counted in the summary');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'SG18',
    name: 'two specs defining the same id under idScope global-unique',
    run() {
      const specs = { 'DEMO-1.md': BASE_SPEC, 'DEMO-2.md': BASE_SPEC.replace('id: DEMO-1', 'id: DEMO-2') };
      const strict = scratch({ config: { idScope: 'global-unique' }, specs });
      try {
        const res = runGate(strict.dir);
        assertStatus(res, FAIL, 'SG18');
        assertOut(res, 'SG18', 'SG18');
      } finally { strict.cleanup(); }
      // And the same two specs pass under the default, or the setting is a lie.
      const loose = scratch({ specs });
      try {
        const res = runGate(loose.dir);
        assertStatus(res, OK, 'SG18 (per-spec must allow it)');
      } finally { loose.cleanup(); }
    },
  },
  {
    id: 'SG00-no-config',
    name: 'no config: cannot run, exit 2, and it says which file is missing',
    run() {
      const s = scratch({ config: null });
      try {
        const res = runGate(s.dir);
        assertStatus(res, CANNOT_RUN, 'SG00 no config');
        assertOut(res, 'CANNOT RUN', 'SG00 no config');
        assertOut(res, 'specgate.config.mjs', 'SG00 no config');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'SG00-bad-specs-dir',
    name: 'a specsDir that does not exist: cannot run, not pass',
    run() {
      const s = scratch({ config: { specsDir: 'docs/nope' } });
      try {
        const res = runGate(s.dir);
        assertStatus(res, CANNOT_RUN, 'SG00 bad specsDir');
        assertOut(res, 'docs/nope', 'SG00 bad specsDir');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'SG00-missing-file',
    name: 'a named spec that is not there: cannot run, not pass',
    run() {
      const s = scratch();
      try {
        const res = runGate(s.dir, 'spec-gate', ['docs/specs/NOPE.md']);
        assertStatus(res, CANNOT_RUN, 'SG00 missing file');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'argv-named-file',
    name: 'a named spec is the only one read, and a bad one is not scanned past',
    run() {
      const s = scratch({
        specs: {
          'DEMO-1.md': BASE_SPEC,
          'DEMO-2.md': mutate(BASE_SPEC.replace('id: DEMO-1', 'id: DEMO-2'), '| AC2 | S2 |', '| AC2 | S9 |'),
        },
      });
      try {
        const good = runGate(s.dir, 'spec-gate', ['docs/specs/DEMO-1.md']);
        assertStatus(good, OK, 'argv: the named good spec');
        assertOut(good, '1 spec(s)', 'argv: only one spec read');
        const bad = runGate(s.dir, 'spec-gate', ['docs/specs/DEMO-2.md']);
        assertStatus(bad, FAIL, 'argv: the named bad spec');
        assertOut(bad, 'SG17', 'argv: the named bad spec');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'argv-unknown-flag',
    name: 'a mistyped flag is refused, not ignored',
    run() {
      const s = scratch();
      try {
        const res = runGate(s.dir, 'spec-gate', ['--jsn']);
        assertStatus(res, CANNOT_RUN, 'argv: unknown flag');
        assertOut(res, 'CANNOT RUN', 'argv: unknown flag');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'SG00-unknown-config-key',
    name: 'a misspelled config key is refused instead of ignored',
    run() {
      const s = scratch({ config: { specDir: 'docs/specs' } });
      try {
        const res = runGate(s.dir);
        assertStatus(res, CANNOT_RUN, 'unknown config key');
        assertOut(res, 'specDir', 'unknown config key');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'empty-specs-dir',
    name: 'an empty specs directory is cannot-run, never a silent pass',
    run() {
      const s = scratch({ specs: {} });
      try {
        const res = runGate(s.dir);
        assertStatus(res, CANNOT_RUN, 'empty specs dir');
        assertNotOut(res, '✓', 'empty specs dir');
      } finally { s.cleanup(); }
    },
  },
  // ── the rules SG-A2 added or corrected, each measured against the four real
  // corpora before it was written. A probe here is the only thing standing
  // between "the gate accepts this" and "the gate forgot to look".

  {
    id: 'reference-bullet',
    name: 'a bullet whose bold span carries two S-ids is a reference, not a statement',
    run() {
      const s = scratch({ specs: { 'DEMO-1.md': `${BASE_SPEC}
## Contradictions

- **S1–S9** contradict the route as it stands
- **S1 and S2** are browser journeys
` } });
      try {
        const res = runGate(s.dir);
        assertStatus(res, OK, 'reference bullet');
        assertOut(res, '2 reference bullet(s) not read as statements', 'reference bullet');
        assertNotOut(res, 'SG09', 'reference bullet read as a malformed statement');
        assertNotOut(res, 'SG10', 'reference bullet read as a duplicate definition');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'ac-notes-column',
    name: 'an S-id in the Notes column is not a citation',
    run() {
      const s = scratch({ specs: { 'DEMO-1.md': acSpec('| AC1 | S1 | libs/x | existing S99 tests are the net |') } });
      try {
        const res = runGate(s.dir);
        assertStatus(res, OK, 'notes column');
        assertNotOut(res, 'SG17', 'an S-id mentioned in Notes was read as a citation');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'ac-columns-by-position',
    name: 'a table with no header naming its columns is read by position, and says so',
    run() {
      const s = scratch({ specs: { 'DEMO-1.md': BASE_SPEC.replace('| criterion | statements |', '| a | b |') } });
      try {
        const res = runGate(s.dir);
        assertStatus(res, OK, 'by position');
        assertOut(res, 'read by position', 'by position — the gate did not say how it read the table');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'ac-withdrawn-citation',
    name: 'a struck-through citation is withdrawn, counted, and not demanded',
    run() {
      const s = scratch({ specs: { 'DEMO-1.md': acSpec('| AC1 | ~~S9~~, S1 | libs/x | |') } });
      try {
        const res = runGate(s.dir);
        assertStatus(res, OK, 'withdrawn citation');
        assertOut(res, '1 withdrawn citation(s) ignored', 'withdrawn citation');
        assertNotOut(res, 'SG17', 'a withdrawn citation was demanded');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'ac-range-citation',
    name: 'a cited range means every id in it — including the one that is missing',
    run() {
      const ok = scratch({ specs: { 'DEMO-1.md': acSpec('| AC1 | S1–S2 | libs/x | |') } });
      try {
        assertStatus(runGate(ok.dir), OK, 'range citation (both defined)');
      } finally { ok.cleanup(); }
      const bad = scratch({ specs: { 'DEMO-1.md': acSpec('| AC1 | S1–S3 | libs/x | |') } });
      try {
        const res = runGate(bad.dir);
        assertStatus(res, FAIL, 'range citation (one missing)');
        assertOut(res, 'cites S3', 'range citation — the missing id in the range was not named');
      } finally { bad.cleanup(); }
    },
  },
  {
    id: 'ac-home-empty',
    name: 'a criterion with no statement and an empty home is refused',
    run() {
      const s = scratch({ specs: { 'DEMO-1.md': acSpec('| AC1 | S1 | libs/x | |\n| AC3 | — | — | a note |') } });
      try {
        const res = runGate(s.dir);
        assertStatus(res, FAIL, 'empty home');
        assertOut(res, 'SG16', 'empty home');
        assertOut(res, 'its home says nothing', 'empty home');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'ac-home-declared',
    name: 'a declared home (`out of scope:`) homes a criterion, and is counted',
    run() {
      const s = scratch({ specs: { 'DEMO-1.md': acSpec('| AC1 | S1 | libs/x | |\n| AC3 | — | out of scope: the ticket rules it out | |') } });
      try {
        const res = runGate(s.dir);
        assertStatus(res, OK, 'declared home');
        assertOut(res, '1 criterion(a) homed by declaration', 'declared home');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'ac-home-prose',
    name: 'a prose home is refused by default and accepted under acRowHome: declared',
    run() {
      const row = '| AC1 | S1 | libs/x | |\n| AC3 | — | libs/modules/identity | |';
      const strict = scratch({ specs: { 'DEMO-1.md': acSpec(row) } });
      try {
        const res = runGate(strict.dir);
        assertStatus(res, FAIL, 'prose home, strict');
        assertOut(res, "set acRowHome: 'declared'", 'prose home, strict — the gate did not name the way out');
      } finally { strict.cleanup(); }
      const loose = scratch({ config: { acRowHome: 'declared' }, specs: { 'DEMO-1.md': acSpec(row) } });
      try {
        const res = runGate(loose.dir);
        assertStatus(res, OK, 'prose home, declared');
        assertOut(res, 'homed by prose', 'prose home, declared — the count was swallowed');
      } finally { loose.cleanup(); }
    },
  },
  {
    id: 'ac-declaration-in-the-wrong-column',
    name: 'a declaration written where a statement goes still homes the criterion',
    run() {
      const s = scratch({ specs: { 'DEMO-1.md': acSpec('| AC1 | S1 | libs/x | |\n| AC3 | out of scope: another repository | — | |') } });
      try {
        assertStatus(runGate(s.dir), OK, 'declaration in the statements column');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'duplicate-outside-the-section',
    name: 'a statement re-stated in a later section is a note, not a duplicate',
    run() {
      const s = scratch({ specs: { 'DEMO-1.md': `${BASE_SPEC}
## Revision 2

- **S1 — restated while discussing it**
` } });
      try {
        const res = runGate(s.dir);
        assertStatus(res, OK, 'restated statement');
        assertOut(res, 'SG08', 'restated statement — the stray was not reported at all');
        assertNotOut(res, 'SG10', 'a statement outside the section was counted as a duplicate');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'question-outside-the-section',
    name: 'a Q-item outside `## Open questions` does not block the spec',
    run() {
      const s = scratch({ specs: { 'DEMO-1.md': `${BASE_SPEC}
## Answered questions

- **Q9 — what about the thing nobody answered inline?**
` } });
      try {
        const res = runGate(s.dir);
        assertStatus(res, OK, 'question outside the section');
        assertNotOut(res, 'SG13', 'a Q-item outside the questions section was demanded');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'citation-scope-ticket',
    name: "a sibling spec's statement resolves only under citationScope: ticket",
    run() {
      const specs = {
        'DEMO-1.md': BASE_SPEC,
        // the sibling defines S1 only: the S2 it cites lives in DEMO-1.md
        'DEMO-1-web.md': acSpec('| AC1 | S2 | libs/x | |', 'DEMO-1', '- **S1 — the sibling has one of its own**'),
      };
      const own = scratch({ specs });
      try {
        const res = runGate(own.dir);
        assertStatus(res, FAIL, 'citation scope spec');
        assertOut(res, 'cites S2', 'citation scope spec');
      } finally { own.cleanup(); }
      const ticket = scratch({ config: { citationScope: 'ticket' }, specs });
      try {
        assertStatus(runGate(ticket.dir), OK, 'citation scope ticket');
      } finally { ticket.cleanup(); }
    },
  },
  {
    id: 'filename-slug',
    name: 'a file named `<id>-slug.md` is allowed, and refused under fileNameRule: exact',
    run() {
      const specs = { 'DEMO-1-web.md': BASE_SPEC.replace('id: DEMO-1', 'id: DEMO-1') };
      const loose = scratch({ specs });
      try {
        assertStatus(runGate(loose.dir), OK, 'slug file name');
      } finally { loose.cleanup(); }
      const strict = scratch({ config: { fileNameRule: 'exact' }, specs });
      try {
        const res = runGate(strict.dir);
        assertStatus(res, FAIL, 'slug file name, exact');
        assertOut(res, 'SG04', 'slug file name, exact');
      } finally { strict.cleanup(); }
    },
  },
  {
    id: 'filename-without-an-id',
    name: 'a spec file whose name carries no id is refused',
    run() {
      const s = scratch({ specs: { 'notes-about-things.md': BASE_SPEC } });
      try {
        const res = runGate(s.dir);
        assertStatus(res, FAIL, 'file name with no id');
        assertOut(res, 'does not start with a spec id', 'file name with no id');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'wrapped-bullet',
    name: 'a statement whose bold span closes on the next line is still a statement',
    run() {
      const s = scratch({ specs: { 'DEMO-1.md': BASE_SPEC.replace(
        '- **S2 — the gate reads a second one**',
        '- **S2 — the gate reads one that wraps across\n  two lines before it closes**  and then some tail',
      ) } });
      try {
        const res = runGate(s.dir);
        assertStatus(res, OK, 'wrapped bullet');
        assertOut(res, '2 statement(s)', 'wrapped bullet — the wrapped statement was not counted');
        assertNotOut(res, 'SG09', 'wrapped bullet read as malformed');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'trailing-arrow-answer',
    name: 'an answer that starts on the line after the arrow still answers',
    run() {
      const s = scratch({ specs: { 'DEMO-1.md': BASE_SPEC.replace(
        '- **Q1 — is one answered question enough?**\n  - **Answer:** yes, and this line is what makes it answered.',
        '- **Q1 — is one answered question enough?** →\n  yes, and the arrow ended the line above.',
      ) } });
      try {
        const res = runGate(s.dir);
        assertStatus(res, OK, 'trailing arrow');
        assertNotOut(res, 'SG13', 'an answer written below a trailing arrow was not seen');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'emphasis-inside-a-statement',
    name: 'italics inside a statement do not end its bold span',
    run() {
      const s = scratch({ specs: { 'DEMO-1.md': BASE_SPEC.replace(
        '- **S2 — the gate reads a second one**',
        '- **S2 — a worker that died *after* the grant records two.** It ends there.',
      ) } });
      try {
        const res = runGate(s.dir);
        assertStatus(res, OK, 'emphasis in a statement');
        assertOut(res, '2 statement(s)', 'emphasis in a statement — it was not counted');
        assertNotOut(res, 'SG09', 'emphasis in a statement read as malformed');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'placeholder-inside-code',
    name: 'a marker inside `code` is the subject of a statement, not a hole in it',
    run() {
      const inCode = scratch({ specs: { 'DEMO-1.md': BASE_SPEC.replace(
        '- **S2 — the gate reads a second one**',
        "- **S2 — no `'MVP TBD'` stub is rendered**",
      ) } });
      try {
        const res = runGate(inCode.dir);
        assertStatus(res, OK, 'marker inside code');
        assertNotOut(res, 'SG19', 'a marker inside code was read as a placeholder');
      } finally { inCode.cleanup(); }
      const inProse = scratch({ specs: { 'DEMO-1.md': BASE_SPEC.replace(
        '- **S2 — the gate reads a second one**',
        '- **S2 — the amount is TBD**',
      ) } });
      try {
        const res = runGate(inProse.dir);
        assertStatus(res, FAIL, 'marker in prose');
        assertOut(res, 'SG19', 'marker in prose');
      } finally { inProse.cleanup(); }
    },
  },
  // ── the scope. `--touched` is what all four source gates do and what makes
  // the gate adoptable on a corpus with history; these four probes are the
  // difference between that and "the gate quietly read fewer files".

  {
    id: 'touched-nothing',
    name: 'a branch that touched no spec passes, and says that is why',
    run() {
      const s = gitScratch();
      try {
        const res = runGate(s.dir, 'spec-gate', ['--touched']);
        assertStatus(res, OK, 'touched nothing');
        assertOut(res, 'no spec touched on this branch', 'touched nothing');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'touched-only-what-changed',
    name: 'the branch scope reads the changed spec and names it',
    run() {
      const s = gitScratch({
        specs: { 'DEMO-1.md': BADSPEC, 'DEMO-2.md': BASE_SPEC.replace('id: DEMO-1', 'id: DEMO-2') },
        branch: { 'DEMO-2.md': BADSPEC.replace('id: DEMO-1', 'id: DEMO-2') },
      });
      try {
        const res = runGate(s.dir, 'spec-gate', ['--touched']);
        assertStatus(res, FAIL, 'touched one spec');
        assertOut(res, 'DEMO-2.md', 'touched one spec — the changed spec was not named');
        assertOut(res, 'touched spec(s)', 'touched one spec — the summary did not say the scope');
        assertNotOut(res, 'DEMO-1.md', 'the branch scope reported a spec the branch never touched');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'touched-ignores-an-untouched-defect',
    name: 'a defect in a spec this branch did not touch: corpus fails, branch passes',
    run() {
      const fixture = {
        specs: { 'DEMO-1.md': BADSPEC },
        branch: { 'DEMO-2.md': BASE_SPEC.replace('id: DEMO-1', 'id: DEMO-2') },
      };
      const branch = gitScratch(fixture);
      try {
        const res = runGate(branch.dir, 'spec-gate', ['--touched']);
        assertStatus(res, OK, 'untouched defect, branch scope');
        assertNotOut(res, 'SG13', 'the branch scope read a spec outside the branch');
      } finally { branch.cleanup(); }
      const corpus = gitScratch(fixture);
      try {
        const res = runGate(corpus.dir);
        assertStatus(res, FAIL, 'untouched defect, corpus scope');
        assertOut(res, 'SG13', 'untouched defect, corpus scope — the corpus scope stopped seeing it');
      } finally { corpus.cleanup(); }
    },
  },
  {
    id: 'touched-without-git',
    name: '--touched outside a git repository is cannot-run, never a pass',
    run() {
      const s = scratch();
      try {
        const res = runGate(s.dir, 'spec-gate', ['--touched']);
        assertStatus(res, CANNOT_RUN, 'touched without git');
        assertOut(res, 'not a git repository', 'touched without git');
        assertNotOut(res, '✓', 'touched without git — it read as a pass');
      } finally { s.cleanup(); }
    },
  },
];

/** The base fixture with ONE planted defect: a question nobody answered. */
const BADSPEC = BASE_SPEC.replace(
  '- **Q1 — is one answered question enough?**\n  - **Answer:** yes, and this line is what makes it answered.',
  '- **Q1 — is one answered question enough?**\n  - **Answer:** yes.\n- **Q2 — and this one nobody answered?**',
);

/**
 * A spec whose AC map is a FOUR-column table — criterion, statements, home,
 * notes — which is the shape the largest corpus uses and the shape the column
 * roles are read from.
 */
function acSpec(rows, id = 'DEMO-1', statements = '- **S1 — the gate reads a statement**\n- **S2 — the gate reads a second one**') {
  return `---
id: ${id}
---

## Statements

${statements}

## Acceptance criteria

| Ticket AC | Assertions | Planned home | Notes |
|---|---|---|---|
${rows}

## Open questions

- none
`;
}

function planted(code, name, mutateFn) {
  return {
    id: code,
    name,
    run() {
      const s = scratch({ specs: { 'DEMO-1.md': mutateFn(BASE_SPEC) } });
      try {
        const res = runGate(s.dir);
        assertStatus(res, FAIL, code);
        assertOut(res, code, code);
      } finally { s.cleanup(); }
    },
  };
}
