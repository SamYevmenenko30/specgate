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

import { parseLedger } from '../_core.mjs';
import {
  BASE_SPEC, GATES, scratch, gitScratch, runGate, runGateViaSymlink, mutate, assertStatus, assertOut, assertNotOut,
  ProbeFailure,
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
  // ── W14: the four ways through the refusal that does the grooming ───────
  // Each of these was first REPRODUCED against the shipped 0.4.0 and then
  // closed; the fixtures are the reproductions. Every one of the four arrives
  // as a note (RL10), so the probe asserts the MARK and the COUNT and not only
  // the code — a note printed as `✗`, or dropped from the tally, is the shape
  // SG-E3 found in this very renderer.
  {
    id: 'SG21',
    name: 'a question "answered" by a bare arrow is a note, not a tick',
    run() {
      const bare = mutate(
        BASE_SPEC,
        '- **Q1 — is one answered question enough?**\n  - **Answer:** yes, and this line is what makes it answered.',
        '- **Q1 — is one answered question enough?** →',
      );
      const s = scratch({ specs: { 'DEMO-1.md': bare } });
      try {
        const res = runGate(s.dir);
        assertStatus(res, OK, 'SG21 arrives as a note');
        assertOut(res, 'SG21', 'SG21');
        assertOut(res, '! ', 'SG21 is marked as a note');
        assertOut(res, '1 note(s)', 'SG21 is counted in the summary');
      } finally { s.cleanup(); }
      // And the control that makes the whole thing a measurement: the SAME
      // question with no arrow at all is already a failure, and has been since
      // 0.3.0. The fake costs one character against that.
      const open = scratch({
        specs: { 'DEMO-1.md': bare.replace('question enough?** →', 'question enough?**') },
      });
      try {
        const res = runGate(open.dir);
        assertStatus(res, FAIL, 'SG21 control: no arrow is SG13');
        assertOut(res, 'SG13', 'SG21 control');
      } finally { open.cleanup(); }
      // `rules.harden` is the escape hatch the release policy promises. If it
      // does nothing, the note is a note forever and the promise is prose.
      const hard = scratch({ config: { rules: { harden: ['SG21'] } }, specs: { 'DEMO-1.md': bare } });
      try {
        const res = runGate(hard.dir);
        assertStatus(res, FAIL, 'SG21 hardened');
        assertOut(res, 'SG21', 'SG21 hardened');
      } finally { hard.cleanup(); }
    },
  },
  {
    id: 'SG21-content-below-the-marker',
    name: 'a bare `Decision:` with the answer indented under it is an answer',
    run() {
      // THE MEASURED FALSE POSITIVE. The first version of this check read the
      // marker's line alone, and every one of the ten hits it produced over the
      // largest corpus's history was this shape:
      //
      //   - **Q2 — how much of the design is in scope?** …
      //     - **Decision:**
      //       - Author and Description become required.
      //
      // A check that reports it is worse than no check: it teaches people that
      // the gate does not understand markdown.
      const nested = mutate(
        BASE_SPEC,
        '  - **Answer:** yes, and this line is what makes it answered.',
        '  - **Decision:**\n    - yes, one is enough.\n    - and the list under the marker is the answer.',
      );
      const s = scratch({ config: { rules: { harden: ['SG21'] } }, specs: { 'DEMO-1.md': nested } });
      try {
        const res = runGate(s.dir);
        assertStatus(res, OK, 'SG21 false positive: content below the marker');
        assertNotOut(res, 'SG21', 'SG21 reported an answer that is written under the marker');
        assertNotOut(res, 'SG13', 'the nested answer stopped counting as an answer at all');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'SG22',
    name: 'a criterion blocked by a question the spec does not define',
    run() {
      const spec = mutate(BASE_SPEC, '| AC2 | S2 |', '| AC2 | blocked: Q9 |');
      const s = scratch({ specs: { 'DEMO-1.md': spec } });
      try {
        const res = runGate(s.dir);
        assertStatus(res, OK, 'SG22 arrives as a note');
        assertOut(res, 'SG22', 'SG22');
        assertOut(res, 'Q9', 'SG22 names the question nobody can answer');
        assertOut(res, '! ', 'SG22 is marked as a note');
      } finally { s.cleanup(); }
      const hard = scratch({ config: { rules: { harden: ['SG22'] } }, specs: { 'DEMO-1.md': spec } });
      try {
        assertStatus(runGate(hard.dir), FAIL, 'SG22 hardened');
      } finally { hard.cleanup(); }
    },
  },
  {
    id: 'SG22-defers-to-SG14',
    name: 'a question asked in a bullet that does not parse is SG14 only',
    run() {
      // ONE DEFECT, ONE FINDING. The largest corpus writes 349 of its question
      // bullets as `- Q1: text` rather than `- **Q1 — text**`, and the single
      // hit SG22 produced over 685 of its spec blobs was a criterion blocked by
      // a question asked in exactly that form: true of the parse, false of the
      // document. SG14 already refuses the bullet.
      const s = scratch({
        specs: {
          'DEMO-1.md': `${mutate(BASE_SPEC, '| AC2 | S2 |', '| AC2 | blocked: Q9 |')}\n- Q9: asked, and not in the bold form\n`,
        },
      });
      try {
        const res = runGate(s.dir);
        assertStatus(res, FAIL, 'SG22 deferral');
        assertOut(res, 'SG14', 'SG22 deferral — the unparsed bullet was not reported');
        assertNotOut(res, 'SG22', 'SG22 reported a question the spec does ask');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'SG23',
    name: 'a criterion still blocked by an answered question is a note with no schedule',
    run() {
      const spec = mutate(BASE_SPEC, '| AC2 | S2 |', '| AC2 | blocked: Q1 |');
      const s = scratch({ specs: { 'DEMO-1.md': spec } });
      try {
        const res = runGate(s.dir);
        assertStatus(res, OK, 'SG23');
        assertOut(res, 'SG23', 'SG23');
        assertOut(res, '! ', 'SG23 is marked as a note');
      } finally { s.cleanup(); }
      // PERMANENT, and that is a claim about the ledger rather than about this
      // version: "not in this ticket" is a legitimate answer which leaves a
      // criterion correctly blocked, and no gate can read which kind of answer
      // it was. A `hardens` date here would promise a refusal nobody can honour.
      const rules = parseLedger(readFileSync(join(GATES, '..', 'core', 'rules.json'), 'utf8'));
      const row = rules.find((r) => r.code === 'SG23');
      if (row === undefined || row.hardens !== null) {
        throw new ProbeFailure(
          `SG23 is scheduled to harden in ${row?.hardens ?? '(no row)'}. It cannot: the gate `
          + 'cannot tell a settled question from an answer that parked the criterion on purpose.',
        );
      }
    },
  },
  {
    id: 'SG24',
    name: 'a question open at the base and deleted at the head',
    run() {
      const openAtBase = `${mutate(BASE_SPEC, '| AC2 | S2 |', '| AC2 | blocked: Q2 |')}\n- **Q2 — who owns this decision?**\n`;
      const fixture = { specs: { 'DEMO-1.md': openAtBase }, branch: { 'DEMO-1.md': BASE_SPEC } };
      const s = gitScratch(fixture);
      try {
        const res = runGate(s.dir, 'spec-gate', ['--touched']);
        assertStatus(res, OK, 'SG24 arrives as a note');
        assertOut(res, 'SG24', 'SG24');
        assertOut(res, 'Q2', 'SG24 names the question that went');
        assertOut(res, '! ', 'SG24 is marked as a note');
        // The SCOPE of the pass, printed. A gate that silently did not read the
        // base is indistinguishable from one that read it and found nothing.
        assertOut(res, 'base ', 'SG24 did not say it read a base');
      } finally { s.cleanup(); }
      const hard = gitScratch({ ...fixture, config: { rules: { harden: ['SG24'] } } });
      try {
        assertStatus(runGate(hard.dir, 'spec-gate', ['--touched']), FAIL, 'SG24 hardened');
      } finally { hard.cleanup(); }
      // And the control: the question ANSWERED at the head is not "gone".
      const answered = gitScratch({
        config: { rules: { harden: ['SG24'] } },
        specs: { 'DEMO-1.md': openAtBase },
        branch: {
          'DEMO-1.md': openAtBase.replace(
            '- **Q2 — who owns this decision?**',
            '- **Q2 — who owns this decision?** → the owner, on 2026-12-12',
          ),
        },
      });
      try {
        const res = runGate(answered.dir, 'spec-gate', ['--touched']);
        assertNotOut(res, 'SG24', 'SG24 reported a question that was answered, not deleted');
      } finally { answered.cleanup(); }
    },
  },
  {
    id: 'SG24-whole-file',
    name: 'deleting the spec file is not a way out of deleting the question',
    run() {
      // The cheapest fake, and the one that decides whether this is a check at
      // all: `touchedPaths` asks git with `--diff-filter=d`, so a branch that
      // deletes a spec file touches no spec by this gate's reckoning and
      // reaches "nothing to gate" with a tick.
      const s = gitScratch({
        config: { rules: { harden: ['SG24'] } },
        specs: { 'DEMO-1.md': `${mutate(BASE_SPEC, '| AC2 | S2 |', '| AC2 | blocked: Q2 |')}\n- **Q2 — who owns this decision?**\n` },
        branch: { 'DEMO-1.md': null },
      });
      try {
        const res = runGate(s.dir, 'spec-gate', ['--touched']);
        assertStatus(res, FAIL, 'SG24 whole file deleted');
        assertOut(res, 'SG24', 'SG24 whole file deleted');
        assertNotOut(res, 'no spec touched on this branch', 'deleting the spec read as touching nothing');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'SG24-moved-to-a-sibling',
    name: 'a question moved to the ticket\'s other spec has moved, not vanished',
    run() {
      // Eleven tickets in the largest corpus carry more than one spec file and
      // cite across them, which is why the pass reads the TICKET. Without this
      // the check would refuse a rename and a split, which are both ordinary.
      const openAtBase = `${mutate(BASE_SPEC, '| AC2 | S2 |', '| AC2 | blocked: Q2 |')}\n- **Q2 — who owns this decision?**\n`;
      const s = gitScratch({
        config: { fileNameRule: 'id-prefix', rules: { harden: ['SG24'] } },
        specs: { 'DEMO-1.md': openAtBase },
        branch: { 'DEMO-1.md': BASE_SPEC, 'DEMO-1-fe.md': openAtBase },
      });
      try {
        const res = runGate(s.dir, 'spec-gate', ['--touched']);
        assertNotOut(res, 'SG24', 'SG24 refused a question that moved to the ticket\'s other spec');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'SG24-no-base',
    name: 'no base to read: a note now, cannot-run once it hardens — never a pass',
    run() {
      const s = scratch();
      try {
        const res = runGate(s.dir, 'spec-gate', ['--base', 'origin/main']);
        assertStatus(res, OK, 'SG24 with no base, as a note');
        assertOut(res, 'SG24', 'SG24 with no base said nothing at all');
        assertOut(res, '! ', 'SG24 with no base was not marked as a note');
      } finally { s.cleanup(); }
      const hard = scratch({ config: { rules: { harden: ['SG24'] } } });
      try {
        const res = runGate(hard.dir, 'spec-gate', ['--base', 'origin/main']);
        assertStatus(res, CANNOT_RUN, 'SG24 with no base, hardened');
        assertOut(res, 'CANNOT RUN', 'SG24 with no base, hardened');
        assertNotOut(res, '✓', 'SG24 with no base read as a pass');
      } finally { hard.cleanup(); }
    },
  },
  {
    id: 'SG24-under-root',
    name: 'the base pass works where the specs are not at the repository root',
    run() {
      // GIT HAS TWO PATH VOCABULARIES and they disagree exactly here:
      // `ls-tree --name-only` prints cwd-relative paths, `rev:path` resolves
      // from the top of the tree. With `--root` pointing at a subdirectory the
      // first fed the second a path it could not find, `git show` failed, and
      // the pass read it as "the base does not carry this spec" — a silent
      // pass, which is the worst of the outcomes available. The fixture is two
      // levels deep for that reason, and nothing shallower reproduces it.
      const openAtBase = `${mutate(BASE_SPEC, '| AC2 | S2 |', '| AC2 | blocked: Q2 |')}\n- **Q2 — who owns this decision?**\n`;
      const s = gitScratch({
        config: null,
        specs: {},
        files: {
          'sub/specgate.config.mjs':
            'export default {\n'
            + "  specsDir: 'docs/specs',\n"
            + "  ticketPrefixes: ['DEMO'],\n"
            + '  requireFrontMatter: [],\n'
            + "  rules: { harden: ['SG24'] },\n"
            + '};\n',
          'sub/docs/specs/DEMO-1.md': openAtBase,
        },
        branchFiles: { 'sub/docs/specs/DEMO-1.md': BASE_SPEC },
      });
      try {
        const res = runGate(s.dir, 'spec-gate', ['--config', 'sub/specgate.config.mjs', '--root', 'sub', '--touched']);
        assertStatus(res, FAIL, 'SG24 under --root');
        assertOut(res, 'SG24', 'SG24 under --root — the base tree was read as empty');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'SG24-not-asked-for',
    name: 'a corpus run makes no claim about a branch, and does not need git',
    run() {
      // spec-gate is the gate a repository adopts first and the only one in the
      // set that needs nothing but markdown. The base pass does not change that:
      // it runs when the caller asked about a branch, and a plain run of the
      // gate outside git is still a verdict about the corpus.
      const s = scratch();
      try {
        const res = runGate(s.dir);
        assertStatus(res, OK, 'corpus run without git');
        assertNotOut(res, 'SG24', 'a corpus run claimed something about a base');
        assertNotOut(res, 'base ', 'a corpus run printed a base it never read');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'SG25',
    name: 'an arrow inside the question itself is not an answer to it',
    run() {
      // THE FIFTH WAY THROUGH SG13, and the cheapest of the five: it costs ZERO
      // characters, where the bare arrow of SG21 costs one. `does A → B hold?`
      // is a question with an arrow in it, and `INLINE_ANSWER_RE` reads the
      // arrow as the marker that introduces an answer.
      const inText = mutate(
        BASE_SPEC,
        '- **Q1 — is one answered question enough?**\n  - **Answer:** yes, and this line is what makes it answered.',
        '- **Q1 — does `metadata.country` → `order.country` hold?**',
      );
      const s = scratch({ specs: { 'DEMO-1.md': inText } });
      try {
        const res = runGate(s.dir);
        assertStatus(res, OK, 'SG25 arrives as a note');
        assertOut(res, 'SG25', 'SG25');
        assertOut(res, 'Q1', 'SG25 names the question');
        assertOut(res, '! ', 'SG25 is marked as a note');
        assertOut(res, '1 note(s)', 'SG25 is counted in the summary');
        // `answered` stays TRUE on purpose: SG13 has been a failure since
        // 0.3.0, and routing a new shape into it would redden a green build on
        // the upgrade, which RL10 forbids. One defect, one code.
        assertNotOut(res, 'SG13', 'SG25 widened SG13 instead of standing beside it');
        assertNotOut(res, 'SG21', 'SG25 and SG21 reported the same bullet twice');
      } finally { s.cleanup(); }
      const hard = scratch({ config: { rules: { harden: ['SG25'] } }, specs: { 'DEMO-1.md': inText } });
      try {
        const res = runGate(hard.dir);
        assertStatus(res, FAIL, 'SG25 hardened');
        assertOut(res, 'SG25', 'SG25 hardened');
      } finally { hard.cleanup(); }
      // The control that makes it a measurement: the same question with the
      // answer written after the arrow passes, hardened and all.
      const answered = scratch({
        config: { rules: { harden: ['SG25'] } },
        specs: {
          'DEMO-1.md': inText.replace(
            'hold?**',
            'hold?** → **yes**, the shipment copies the order (Igor, 2026-12-12)',
          ),
        },
      });
      try {
        const res = runGate(answered.dir);
        assertStatus(res, OK, 'SG25 control: an answer after the arrow');
        assertNotOut(res, 'SG25', 'SG25 reported a question that is answered');
      } finally { answered.cleanup(); }
    },
  },
  {
    id: 'SG25-prose-after-the-question',
    name: 'an answer written after the bold close, with no arrow, is an answer',
    run() {
      // THE MEASURED SHAPE, and the reason this check demands that NOTHING
      // follow the question. Over the largest corpus's history the arrow sits
      // inside the question sixteen times, in two documents and two forms:
      //
      //   - **Q60 — The Favourites → Authors tab?** Out of scope (→ Non-goals).
      //   - **Q1: A→B and B→A, or one direction?** → **buyer → seller only**
      //
      // The first has no arrow after the question at all, and a reader calls
      // the tail its answer. Reporting "no answer" about it would be false —
      // even though the parser, lacking the arrow, would not call the tail an
      // answer either.
      const prose = mutate(
        BASE_SPEC,
        '- **Q1 — is one answered question enough?**\n  - **Answer:** yes, and this line is what makes it answered.',
        '- **Q1 — is the Favourites → Authors tab in scope?** Out of scope (→ Non-goals).',
      );
      const s = scratch({ config: { rules: { harden: ['SG25'] } }, specs: { 'DEMO-1.md': prose } });
      try {
        const res = runGate(s.dir);
        assertStatus(res, OK, 'SG25 false positive: prose after the question');
        assertNotOut(res, 'SG25', 'SG25 reported a question whose answer follows it as prose');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'SG25-answer-in-a-nested-bullet',
    name: 'an answer written as a bullet under the question is an answer',
    run() {
      // The shape corpus A uses most: the question on one line, the decision
      // indented under it. It is the same guard SG21 needed — markdown puts
      // content under a line by indenting it — and without it this check would
      // report every question answered that way.
      const nested = mutate(
        BASE_SPEC,
        '- **Q1 — is one answered question enough?**\n  - **Answer:** yes, and this line is what makes it answered.',
        '- **Q1 — does `metadata.country` → `order.country` hold?**\n  - yes, the shipment copies the order.',
      );
      const s = scratch({ config: { rules: { harden: ['SG25'] } }, specs: { 'DEMO-1.md': nested } });
      try {
        const res = runGate(s.dir);
        assertStatus(res, OK, 'SG25 false positive: an answer in a nested bullet');
        assertNotOut(res, 'SG25', 'SG25 reported a question answered by the bullet under it');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'SG25-answer-on-a-later-line',
    name: 'an `Answer:` further down settles the arrow in the question too',
    run() {
      // Not nested, not on the asking line: a blank line and then the answer,
      // which the parser's answer scan reads. The arrow inside the question is
      // then an arrow inside a question that HAS an answer — nothing to report.
      const below = mutate(
        BASE_SPEC,
        '- **Q1 — is one answered question enough?**\n  - **Answer:** yes, and this line is what makes it answered.',
        '- **Q1 — does `metadata.country` → `order.country` hold?**\n\n  Answer: yes, the shipment copies the order.',
      );
      const s = scratch({ config: { rules: { harden: ['SG25'] } }, specs: { 'DEMO-1.md': below } });
      try {
        const res = runGate(s.dir);
        assertStatus(res, OK, 'SG25 false positive: an answer further down');
        assertNotOut(res, 'SG25', 'SG25 reported a question answered below it');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'SG25-the-other-dialect',
    name: 'the dialect that bolds the id alone is left alone, on purpose',
    run() {
      // `- **Q1** does A → B hold?` carries the same hole and NOTHING marks
      // where the question ends, so the parser cannot tell the arrow in the
      // question from the arrow before an answer. 468 of the 2 715 questions
      // measured are written this way. Guessing — "the text after the last
      // arrow still ends in a question mark" — is the kind of heuristic that
      // produced this change's two false positives; the gap is recorded in
      // docs/weak-spots.md instead of closed with a guess.
      const alt = mutate(BASE_SPEC, '- **Q1 — is one answered question enough?**\n  - **Answer:** yes, and this line is what makes it answered.', '- **Q1** does `a` → `b` hold?');
      const s = scratch({ config: { rules: { harden: ['SG25'] } }, specs: { 'DEMO-1.md': alt } });
      try {
        const res = runGate(s.dir);
        assertStatus(res, OK, 'SG25 does not read the other dialect');
        assertNotOut(res, 'SG25', 'SG25 started guessing where a question ends');
      } finally { s.cleanup(); }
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
