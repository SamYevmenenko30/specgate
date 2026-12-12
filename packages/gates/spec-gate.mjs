#!/usr/bin/env node
/**
 * spec-gate — "is there a spec, and does it say anything a test could fail?"
 *
 * The one gate in the set that needs nothing from the stack: it reads markdown.
 * That is why it is the gate a new repository adopts first, and why it is the
 * gate this framework ported first.
 *
 * Exit codes are the shared vocabulary (@specgate/core EXIT): 0 pass, 1 fail,
 * 2 could not run. Two is never silently folded into one: a gate that could not
 * run must not read as a gate that passed.
 *
 * Usage:
 *   specgate spec-gate [<spec path> …] [--json] [--config <file>]
 */

import { spawnSync } from 'node:child_process';
import { readFile, readdir, stat } from 'node:fs/promises';
import { existsSync, realpathSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXIT, say, loadConfig, ConfigError, parseSpec, section, slug,
  duplicateStatementIds, statementGaps, SPEC_ID_RE, parseArgv, ArgvError, sectionSlugs,
  VERSION, withVersion,
  touchedPaths, ticketOf, dottedStatements,
  mergeBaseOf, fileAtRev, pathsAtRev,
  ruled, verdict, hardenFrom, markOf, NOTE_LEVELS, levelOf,
} from './_core.mjs';

const NAME = 'spec-gate';

/**
 * @param {{ cwd?: string, paths?: string[], configPath?: string|null,
 *           root?: string|null }} opts
 *   `root` overrides the directory the config is resolved against — needed when
 *   the config is a shared preset that does not sit at the repository root
 *   (a monorepo, or this framework measuring another checkout).
 */
export async function specGate({
  cwd = process.cwd(), paths = [], configPath = null, root = null,
  touched = false, base = null,
} = {}) {
  let config;
  try {
    config = await loadConfig({ startDir: cwd, path: configPath });
  } catch (err) {
    if (err instanceof ConfigError) return cannotRun(err.message);
    throw err;
  }

  if (root !== null) config = { ...config, root: resolve(cwd, root) };
  const specsDir = resolve(config.root, config.specsDir);
  // The listing is read BEFORE the scope branch because the base pass needs it
  // whatever the scope is: the head side of "is this question still here" is
  // the ticket's specs, and under `--touched` the ticket's other spec file is
  // not in scope. Guarded on the directory, which the explicit-paths branch
  // does not require to exist.
  const all = existsSync(specsDir)
    ? (await readdir(specsDir))
      .filter((f) => f.endsWith('.md'))
      .filter((f) => !ignored(f, config.ignore))
      .sort()
      .map((f) => join(specsDir, f))
    : [];
  let files;
  if (paths.length > 0) {
    files = paths.map((p) => resolve(cwd, p));
    const missing = files.filter((f) => !existsSync(f));
    if (missing.length > 0) {
      return cannotRun(`spec file not found: ${missing.map((f) => rel(config.root, f)).join(', ')}`);
    }
  } else {
    if (!existsSync(specsDir)) {
      return cannotRun(
        `specsDir ${config.specsDir} does not exist (resolved to ${specsDir}) — ` +
        'fix specgate.config.mjs or create the directory',
      );
    }
    if (touched) {
      let changed;
      try {
        changed = touchedPaths(config.root, `${config.specsDir}/*.md`, base);
      } catch (err) {
        return cannotRun(err.message);
      }
      const wanted = new Set(changed.map((f) => resolve(config.root, f)));
      files = all.filter((f) => wanted.has(resolve(f)));
      if (files.length === 0) {
        // NOT cannot-run. "This branch touched no spec" is a state with a
        // verdict; "the specs directory is empty" is a misconfiguration. The
        // two read the same if they share an exit code, and all four source
        // gates answer the first one.
        //
        // THE BASE PASS STILL RUNS. `touchedPaths` asks git with
        // `--diff-filter=d`, so a branch that DELETED a spec file touched no
        // spec by this gate's reckoning and reached this line with a tick —
        // which is the cheapest form of the hole SG24 exists to close. Measured
        // by running 0.4.0; see docs/weak-spots.md, W14.
        const bare = await withBase({ config, specs: [], allHead: all, base, scopePaths: new Set() });
        const bareGraded = ruled(bare.findings, hardenFrom(config));
        return {
          status: bare.cannotRun !== null ? EXIT.CANNOT_RUN : verdict(bareGraded),
          findings: bare.cannotRun !== null ? [bare.cannotRun, ...bareGraded] : bareGraded,
          specs: 0, statements: 0,
          scope: 'touched', tally: emptyTally(), base: bare.info,
        };
      }
    } else {
      files = all;
    }
  }

  const findings = [];
  const specs = [];
  const tally = emptyTally();

  for (const file of files) {
    const path = rel(config.root, file);
    if ((await stat(file)).isDirectory()) continue;
    specs.push(parseSpec(await readFile(file, 'utf8'), { path }));
  }

  // `citationScope: 'ticket'`: one ticket's specs are one namespace. Eleven
  // tickets in the largest corpus carry more than one spec file (`ACME-430.md`
  // and `ACME-430-fe.md`), and they cite each other's statements — 27 of its 75
  // "cites what this spec does not define" findings are exactly that.
  const siblings = new Map();
  if (config.citationScope === 'ticket') {
    for (const spec of specs) {
      const ticket = ticketOf(spec, { fallback: 'path' });
      if (!siblings.has(ticket)) siblings.set(ticket, { statements: [], questions: [], malformed: [] });
      siblings.get(ticket).statements.push(...spec.statements.map((s) => s.id));
      // The questions too, and for the same measured reason: a criterion in
      // `ACME-430-fe.md` declares itself `blocked: Q3` where `Q3` is asked in
      // `ACME-430.md`. One ticket's specs are one namespace or they are not;
      // they cannot be one for statements and two for questions.
      siblings.get(ticket).questions.push(...spec.questions.map((q) => ({ id: q.id, answered: q.answered })));
      siblings.get(ticket).malformed.push(...spec.malformedQuestions);
    }
  }

  for (const spec of specs) {
    findings.push(...checkSpec(spec, config, tally, siblings.get(ticketOf(spec, { fallback: 'path' }))));
  }

  if (specs.length === 0) {
    return cannotRun(`no spec files under ${config.specsDir} — nothing to check`);
  }

  if (config.idScope === 'global-unique') findings.push(...checkGlobalIds(specs));

  // The base pass runs when the caller asked a question ABOUT A BRANCH: either
  // `--touched`, which already resolves a merge base, or an explicit `--base`.
  // It is not default-on, and that is a decision rather than an oversight:
  // spec-gate is the one gate in this set that needs nothing but markdown, it is
  // the gate a repository adopts first, and making every run of it require git
  // would break that for the sake of a check only a branch can fail.
  const scopePaths = (paths.length > 0 || touched)
    ? new Set(files.map((f) => rel(config.root, f)))
    : null;
  const withBaseResult = (touched || base !== null)
    ? await withBase({ config, specs, allHead: all, base, scopePaths })
    : { findings: [], info: null, cannotRun: null };

  const graded = ruled([...findings, ...withBaseResult.findings], hardenFrom(config));
  return {
    status: withBaseResult.cannotRun !== null ? EXIT.CANNOT_RUN : verdict(graded),
    findings: withBaseResult.cannotRun !== null ? [withBaseResult.cannotRun, ...graded] : graded,
    specs: specs.length,
    statements: specs.reduce((n, s) => n + s.statements.length, 0),
    scope: touched ? 'touched' : 'corpus',
    tally,
    base: withBaseResult.info,
  };
}

/**
 * The base pass, and what happens when there is no base to read.
 *
 * A NOTE while `SG24` is a note, CANNOT RUN once it hardens — never a pass.
 * The asymmetry is `RL10`: the rule is new on a gate that has shipped since
 * 0.3.0, so at 0.4.0 it may change what the output SAYS and not what the build
 * does. `rules: { harden: ['SG24'] }` withholds the verdict today. The same
 * trade MU05 and RD03 made, decided the same way.
 */
async function withBase({ config, specs, allHead, base, scopePaths }) {
  if (!config.blockOnUnansweredQuestions) return { findings: [], info: null, cannotRun: null };
  try {
    const r = await basePass({ config, specs, allHead, base, scopePaths });
    return { findings: r.findings, info: r.info, cannotRun: null };
  } catch (err) {
    const why = `the base could not be read (${err.message}), so a question open at the base and `
      + 'deleted at the head was not checked';
    if (levelOf('SG24', hardenFrom(config)) === 'fail') {
      return {
        findings: [], info: null,
        cannotRun: { code: 'SG24', level: 'cannot-run', path: null, line: null, message: why },
      };
    }
    return {
      findings: [{
        code: 'SG24', level: 'note', path: null, line: null,
        message: `${why}. A NOTE until 0.5.0, when it becomes CANNOT RUN. `
          + '`rules: { harden: [\'SG24\'] }` withholds the verdict today.',
      }],
      info: null, cannotRun: null,
    };
  }
}

/**
 * SG24 — a question that was open at the base and is GONE at the head.
 *
 * `SG13` is the refusal that does the grooming: 38 of the 63 refuted claims in
 * the planning back-test were refuted on the ground that the pass had already
 * raised the thing at ticket-open, and this is the mechanism that raises it.
 * A refusal has a SUBJECT, and a branch can delete the subject — one line, and
 * this gate never read the base, so it printed a tick (docs/grooming.md, and
 * W14 in docs/weak-spots.md).
 *
 * BY TICKET AND NOT BY FILE. A question still defined in another spec of the
 * same ticket has MOVED, not vanished — 11 tickets in the largest corpus carry
 * more than one spec file — and reading the ticket rather than the file also
 * makes a renamed spec a non-event, with no similarity index to ask git for.
 */
async function basePass({ config, specs, allHead, base, scopePaths }) {
  const root = config.root;
  const rev = mergeBaseOf(root, base, 'the base pass');
  const basePaths = pathsAtRev(root, rev, config.specsDir, 'the base pass')
    .filter((p) => p.endsWith('.md'))
    .filter((p) => !ignored(basename(p), config.ignore));

  // In scope: a spec this run is already reading, or one that is GONE from the
  // working tree — which is the case the whole pass exists for, and the one a
  // scope built from `git diff --diff-filter=d` cannot contain.
  const inScope = (p) => scopePaths === null
    || scopePaths.has(p)
    || !existsSync(resolve(root, p));

  const parsed = new Map(specs.map((s) => [s.path, s]));
  const headQuestions = new Map();
  for (const abs of allHead) {
    const path = rel(root, abs);
    let spec = parsed.get(path);
    if (spec === undefined) {
      spec = parseSpec(await readFile(abs, 'utf8'), { path });
      parsed.set(path, spec);
    }
    const ticket = ticketOf(spec, { fallback: 'path' });
    if (!headQuestions.has(ticket)) headQuestions.set(ticket, new Set());
    for (const q of spec.questions) headQuestions.get(ticket).add(q.id);
  }

  const questionSections = sectionSlugs(config.sectionNames.questions);
  const findings = [];
  let openAtBase = 0;
  let read = 0;
  for (const path of basePaths) {
    if (!inScope(path)) continue;
    const text = fileAtRev(root, rev, path, 'the base pass');
    if (text === null) continue;
    read += 1;
    const before = parseSpec(text, { path });
    const ticket = ticketOf(before, { fallback: 'path' });
    const present = headQuestions.get(ticket) ?? new Set();
    for (const q of before.questions) {
      if (!questionSections.includes(q.section)) continue;
      if (q.answered) continue;
      openAtBase += 1;
      if (present.has(q.id)) continue;
      findings.push({
        code: 'SG24', level: 'fail', path, line: q.line,
        message: `${q.id} was open at the base (${rev.slice(0, 7)}:${path}:${q.line}) and no spec of `
          + `${ticket} defines it at the head — \`${trunc(q.text)}\`. An unanswered question is `
          + 'answered, or declared as blocking a criterion; deleting the bullet is neither',
      });
    }
  }
  return {
    findings,
    info: { rev, specs: read, openAtBase, gone: findings.length },
  };
}

export function emptyTally() {
  return { homedByDeclaration: 0, homedByProse: 0, withdrawn: 0, byPosition: 0, references: 0 };
}

function checkSpec(spec, config, tally = emptyTally(), siblings = null) {
  const out = [];
  const add = (code, line, message, level = 'fail') =>
    out.push({ code, level, path: spec.path, line, message });

  if (spec.frontMatterUnterminated) {
    add('SG01', 1, 'front matter opens with --- and never closes');
  }
  if (config.requireFrontMatter.length > 0) {
    if (!spec.frontMatterPresent) {
      add('SG02', 1, 'no front matter');
    }
    for (const key of config.requireFrontMatter) {
      if (!(key in spec.frontMatter) || String(spec.frontMatter[key]).trim() === '') {
        add('SG03', 1, `front matter is missing \`${key}\``);
      }
    }
  }

  const fileBase = basename(spec.path).replace(/\.md$/, '');
  const named = /^([A-Z][A-Z0-9]{1,9}-\d+)(?:[-_.](.+))?$/.exec(fileBase);
  const expectedId = named ? named[1] : fileBase;
  if (named === null) {
    add('SG04', 1, `the file name \`${fileBase}\` does not start with a spec id`);
  } else if (named[2] !== undefined && config.fileNameRule === 'exact') {
    add('SG04', 1,
      `the file is named \`${fileBase}\` and fileNameRule is 'exact' — ` +
      `rename it \`${expectedId}.md\`, or set fileNameRule: 'id-prefix'`);
  }
  const sources = {
    'front-matter': String(spec.frontMatter.id ?? '').trim(),
    h1: spec.h1Id ?? '',
    filename: expectedId,
  };
  for (const src of config.idSource) {
    const declared = sources[src];
    if (declared === '' || src === 'filename') continue;
    if (declared !== expectedId) {
      add('SG04', 1,
        `the id in the ${src === 'h1' ? 'heading' : 'front matter'} is \`${declared}\`, ` +
        `and the file is named \`${expectedId}\``);
    }
  }
  const idToCheck = config.idSource.map((s) => sources[s]).find((v) => v !== '') ?? expectedId;
  const m = SPEC_ID_RE.exec(idToCheck);
  if (!m) {
    add('SG05', 1, `\`${idToCheck}\` is not a spec id of the form PREFIX-123`);
  } else if (config.ticketPrefixes.length > 0 && !config.ticketPrefixes.includes(m[1])) {
    add('SG05', 1,
      `prefix \`${m[1]}\` is not one of ${config.ticketPrefixes.join(', ')}`);
  }

  for (const entry of config.requireSections) {
    if (section(spec, entry) === null) {
      const titles = Array.isArray(entry) ? entry : [entry];
      add('SG06', 1, titles.length === 1
        ? `missing section \`## ${titles[0]}\``
        : `missing section: none of ${titles.map((x) => `\`## ${x}\``).join(' / ')}`);
    }
  }

  tally.references += spec.referenceBullets.length;
  const statementSections = sectionSlugs(config.sectionNames.statements);
  const statements = spec.statements.filter((s) => statementSections.includes(s.section));
  const strays = spec.statements.filter((s) => !statementSections.includes(s.section));
  if (statements.length < config.minStatements) {
    add('SG07', section(spec, config.sectionNames.statements)?.line ?? 1,
      `${statements.length} numbered statement(s) under \`## ${titleOf(config.sectionNames.statements)}\`, ` +
      `at least ${config.minStatements} required`);
  }
  for (const stray of strays) {
    add('SG08', stray.line,
      `${stray.id} is outside \`## ${titleOf(config.sectionNames.statements)}\` — a statement a gate ` +
      'does not count is a statement no test has to cover', 'warn');
  }
  // The DOTTED form, before SG09, because `**S42.1**` is already a malformed
  // statement to the parser (its bold span closes after the id) and SG09 would
  // tell the author about formatting. This names the rule and the two fixes.
  //
  // Decided by the owner on 2026-11-26: `S42.1` is a PART of `S42`, so the
  // citation is `S42` and qualified ids stay two levels — a ticket and a
  // statement. The letter suffix (`S24b`) is NOT refused with it: a sibling id
  // adds no level, and the largest corpus has eight of those against one dotted
  // bullet. See `core/src/citations.mjs`.
  const dotted = dottedStatements(spec, { sections: statementSections });
  for (const d of dotted) {
    add('SG20', d.line,
      `${d.id} is a PART of ${d.parent}, not a statement of its own — a citation of it reads as ` +
      `\`${d.parent}\`, so nothing can ever cite ${d.id}. Renumber it as its own statement, or ` +
      'move it into the prose of ' + `${d.parent}.`);
  }
  const dottedLines = new Set(dotted.map((d) => d.line));
  for (const bad of spec.malformedStatements
    .filter((b) => statementSections.includes(b.section) && !dottedLines.has(b.line))) {
    add('SG09', bad.line,
      `a bullet mentions an S-id but does not parse as a statement: \`${trunc(bad.text)}\` ` +
      '— the canonical form is `- **S4 — text**`');
  }
  // Scoped to the statements section on purpose. A spec's later sections
  // RE-STATE ids while discussing them (`## Revision 4`, `## Contradictions
  // with the code as it stands`), and counting those as second definitions
  // reported 35 duplicates in one corpus of which almost none were duplicates.
  // A statement outside the section is SG08's business, once.
  for (const dupe of duplicateStatementIds({ ...spec, statements })) {
    add('SG10', dupe.line, `duplicate statement id ${dupe.id} (first at line ${dupe.first})`);
  }
  if (config.refuseGaps) {
    const gaps = statementGaps(spec);
    if (gaps.length > 0) {
      add('SG11', section(spec, config.sectionNames.statements)?.line ?? 1,
        `statement numbering has holes: ${gaps.map((n) => `S${n}`).join(', ')} missing — ` +
        'a deleted statement leaves tests citing nothing');
    }
  }

  const ids = new Set([...spec.statements.map((s) => s.id), ...(siblings?.statements ?? [])]);
  const isNone = (sec) => sec !== null && sec.lines
    .filter((l) => l.text.trim() !== '')
    .every((l) => config.noneMarkers.includes(
      l.text.trim().replace(/^[-*]\s*/, '').replace(/[.*_`]/g, '').toLowerCase(),
    ));
  const claimedBlocks = new Set(spec.acMap.map((a) => a.blocked).filter(Boolean));
  // Only the questions section, for the same reason duplicates are scoped to
  // the statements section. A corpus numbers items `Q5` inside `## Assertions`
  // and keeps a `## Answered questions` section whose items are answered BY
  // BEING THERE; reading every `Qn` bullet in the file reported 57 unanswered
  // questions in one corpus, not one of which was in `## Open questions`.
  const questionSections = sectionSlugs(config.sectionNames.questions);
  const openQuestions = spec.questions.filter((q) => questionSections.includes(q.section));
  for (const q of openQuestions) {
    if (!config.blockOnUnansweredQuestions) continue;
    // AN ANSWER WITH NOTHING IN IT. The arrow form that answers 291 questions
    // in the largest corpus has a branch accepting an arrow followed by
    // nothing, and `Answer:` has the same hole — both read as answered, and
    // neither records a decision. Measured against 0.4.0: a bare `→` exits 0
    // with a tick where the same question without it exits 1. One character.
    //
    // A SEPARATE CODE, not a parser change routing these into SG13: SG13 has
    // been a failure since 0.3.0, so widening it would redden somebody's green
    // build on the upgrade (RL10). This is a note until 0.5.0.
    if (q.answered) {
      if (q.answerEmpty === true) {
        add('SG21', q.answerLine ?? q.line,
          `${q.id} is "answered" by a marker with nothing after it — an arrow or an \`Answer:\` `
          + 'and then end of line. Write the decision, or leave the question open and declare '
          + `what it blocks (\`blocked: ${q.id}\`)`);
      } else if (q.answerInQuestionText === true) {
        // AND THE SAME HOLE FOR FREE. An arrow inside the question's own text
        // — `does A → B hold?` — reads as an answer and costs zero
        // characters. Reported only where the dialect closes its bold span, so
        // the parser can see that nothing follows the question; the comment on
        // `arrowIsTheQuestion` says why the other dialect is left alone.
        add('SG25', q.line,
          `${q.id} reads as answered only because an arrow appears inside the question itself `
          + '— nothing follows the question\'s own text. Write the answer after the arrow, or '
          + `leave the question open and declare what it blocks (\`blocked: ${q.id}\`)`);
      }
      continue;
    }
    if (claimedBlocks.has(q.id)) {
      add('SG12', q.line,
        `${q.id} is open and blocks ` +
        `${spec.acMap.filter((a) => a.blocked === q.id).map((a) => a.id).join(', ')} ` +
        '— the spec is approvable, those criteria are not', 'warn');
    } else {
      add('SG13', q.line,
        `${q.id} has no answer and no acceptance criterion declares \`blocked: ${q.id}\` — ` +
        'answer it, or say what it blocks');
    }
  }
  for (const bad of spec.malformedQuestions.filter((b) => questionSections.includes(b.section))) {
    add('SG14', bad.line,
      `a bullet mentions a Q-id but does not parse as a question: \`${trunc(bad.text)}\``);
  }

  if (config.placeholderMarkers.length > 0) {
    const marker = new RegExp(`\\b(${config.placeholderMarkers.join('|')})\\b`);
    // Inside `code` the marker is what the statement is ABOUT, not a hole in
    // it: "there is no `'MVP TBD'` stub" is a statement, and the one false
    // positive this rule had in 3 527 was exactly that.
    const prose = (text) => text.replace(/`[^`]*`/g, ' ');
    for (const s of statements) {
      const hit = marker.exec(prose(s.text));
      if (hit) {
        add('SG19', s.line,
          `${s.id} still carries \`${hit[1]}\` — a template nobody filled in is not a statement`);
      }
    }
    for (const q of openQuestions) {
      const hit = marker.exec(prose(q.text));
      if (hit) add('SG19', q.line, `${q.id} still carries \`${hit[1]}\``);
    }
  }

  if (config.requireAcMap) {
    // Every question the ticket defines, answered or not, and the ticket's
    // siblings with it for the same reason `ids` carries theirs.
    const questions = new Map();
    // A bullet the parser could NOT read still DEFINES its question as far as
    // a `blocked:` pointer is concerned: the defect is the bullet, SG14 says
    // so, and SG22 saying it again is one defect reported twice. `answered` is
    // false for these, so SG23 does not speak about them either — nothing can
    // read an answer out of a bullet nothing can read.
    for (const bad of [...spec.malformedQuestions, ...(siblings?.malformed ?? [])]) {
      if (bad.id !== null && bad.id !== undefined && !questions.has(bad.id)) {
        questions.set(bad.id, { answered: false });
      }
    }
    for (const q of [...spec.questions, ...(siblings?.questions ?? [])]) {
      const seen = questions.get(q.id);
      // An ANSWERED definition wins: two spec files of one ticket may both
      // carry `Q3`, and the one that records the answer is the one that
      // settled it.
      if (seen === undefined || (!seen.answered && q.answered)) questions.set(q.id, { answered: q.answered === true });
    }
    const acSection = section(spec, config.sectionNames.acceptance);
    const acSlugs = sectionSlugs(config.sectionNames.acceptance);
    const entries = spec.acMap.filter((a) => acSlugs.includes(a.section));
    if (acSection !== null && entries.length === 0 && !isNone(acSection)) {
      add('SG15', acSection.line,
        `\`## ${acSection.title}\` maps no criterion to a statement`);
    }
    const markers = config.acRowHomeMarkers;
    const markerRe = markers.length === 0 ? null
      : new RegExp(`^(${markers.map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`, 'i');
    for (const entry of entries) {
      const name = `${entry.id}${entry.id.startsWith('row') ? ` (${trunc(entry.label)})` : ''}`;
      if (entry.blocked === null && entry.statements.length === 0) {
        const home = (entry.home ?? '').replace(/\*+/g, '').trim();
        const empty = home === '' || /^[-–—]$/.test(home);
        // A marker in the statements column is still a declaration: two rows
        // in the largest corpus write `out of scope: …` where a statement id
        // would go. Column discipline is a weaker claim than being homed, and
        // this gate makes the stronger one.
        const declaredIn = (cell) => markerRe !== null && markerRe.test(cell.replace(/\*+/g, '').trim());
        const declared = (!empty && declaredIn(home)) || declaredIn(entry.declaration ?? '');
        if (declared) {
          tally.homedByDeclaration += 1;
        } else if (empty) {
          add('SG16', entry.line,
            `${name} names no statement and its home says nothing — cite a statement, or declare ` +
            `${markers.map((m) => `\`${m}: …\``).join(' / ')}`);
        } else if (config.acRowHome === 'declared') {
          tally.homedByProse += 1;
        } else {
          add('SG16', entry.line,
            `${name} names no statement and its home \`${trunc(home)}\` is neither — ` +
            `declare ${markers.map((m) => `\`${m}: …\``).join(' / ')}, or set acRowHome: 'declared'`);
        }
      }
      tally.withdrawn += entry.withdrawn.length;
      if (entry.columns === 'position') tally.byPosition += 1;
      for (const id of entry.statements) {
        if (!ids.has(id)) {
          add('SG17', entry.line, `${entry.id} cites ${id}, which this spec does not define`);
        }
      }
      // `blocked: Q9` IS A CITATION, and until now the only one nothing
      // checked. SG17 refuses a criterion citing a statement the spec does not
      // define; a criterion parked behind a question the spec does not define
      // parses as blocked, passes, and is parked behind a question nobody can
      // ever answer. Measured against 0.4.0: exit 0.
      if (entry.blocked !== null) {
        const question = questions.get(entry.blocked);
        if (question === undefined) {
          add('SG22', entry.line,
            `${name} declares \`blocked: ${entry.blocked}\` and ${entry.blocked} is not a question `
            + 'this spec defines — so the criterion is parked behind a question nobody can answer. '
            + 'Ask it, or cite a statement');
        } else if (question.answered) {
          // A PERMANENT NOTE, and the reason it cannot be more is that "not in
          // this ticket" is a legitimate answer which leaves a criterion
          // correctly blocked. No gate can read which kind of answer it was,
          // so this one asks rather than refuses — `hardens: null` in the
          // ledger, and it stays that way.
          add('SG23', entry.line,
            `${name} is still blocked by ${entry.blocked}, which is answered — if the answer `
            + 'settled it, cite the statement it produced; if it parked the criterion, say so in '
            + 'the home column', 'note');
        }
      }
    }
  }

  return out;
}

function checkGlobalIds(specs) {
  const where = new Map();
  const out = [];
  for (const spec of specs) {
    for (const s of spec.statements) {
      const seen = where.get(s.id);
      if (seen) {
        out.push({
          code: 'SG18', level: 'fail', path: spec.path, line: s.line,
          message: `${s.id} is also defined in ${seen.path}:${seen.line} and idScope is ` +
            'global-unique — a bare S-id in a test must name exactly one statement',
        });
      } else where.set(s.id, { path: spec.path, line: s.line });
    }
  }
  return out;
}


function cannotRun(message) {
  return {
    status: EXIT.CANNOT_RUN,
    findings: [{ code: 'SG00', level: 'cannot-run', path: null, line: null, message }],
    specs: 0, statements: 0, tally: emptyTally(),
  };
}

const titleOf = (t) => (Array.isArray(t) ? t[0] : t);
const ignored = (file, patterns) => patterns.some((p) => {
  if (p.includes('*')) return new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(file);
  return p === file;
});
const rel = (root, file) => relative(root, file) || basename(file);
const trunc = (s) => (s.length > 60 ? `${s.slice(0, 57)}…` : s);

export function render(result, { json = false } = {}) {
  if (json) return JSON.stringify({ ...result, version: VERSION }, null, 2);
  const lines = [];
  for (const f of result.findings) {
    // A cannot-run finding IS the summary line below; printing it here as
    // well said the same sentence twice, which the five newer gates avoid.
    if (f.level === 'cannot-run') continue;
    const at = f.path ? `${f.path}${f.line ? `:${f.line}` : ''}  ` : '';
    const mark = markOf(f.level);
    lines.push(`[${NAME}] ${mark} ${at}${f.code}  ${f.message}`);
  }
  // What a gate ACCEPTED is part of its verdict. Each of these is a rule the
  // gate decided not to apply, and printing the count is the difference between
  // a judgement and a silence.
  const t = result.tally ?? {};
  const accepted = [
    t.homedByDeclaration ? `${t.homedByDeclaration} criterion(a) homed by declaration` : null,
    t.homedByProse ? `${t.homedByProse} homed by prose (acRowHome: 'declared')` : null,
    t.withdrawn ? `${t.withdrawn} withdrawn citation(s) ignored` : null,
    t.references ? `${t.references} reference bullet(s) not read as statements` : null,
    t.byPosition ? `${t.byPosition} AC row(s) read by position — no header named the columns` : null,
  ].filter(Boolean);
  if (accepted.length > 0) lines.push(`[${NAME}]   accepted: ${accepted.join(' · ')}`);
  // WHAT THE RUN READ, when it read a base. A gate that silently did not run
  // half of itself is the failure mode this whole file is careful about, so the
  // scope of the base pass is printed rather than inferred from the absence of
  // findings.
  if (result.base) {
    lines.push(`[${NAME}]   base ${result.base.rev.slice(0, 7)}: ${result.base.specs} spec(s), `
      + `${result.base.openAtBase} open question(s), ${result.base.gone} gone at the head`);
  }
  // By the SET of soft levels and not by the word `warn`: `ruled` normalises
  // `warn` to `note`, and this line read the old word — so SG08 and SG12 would
  // have printed `✗`, exited 0, and vanished from the "N note(s)" count. Found
  // by grepping for what still read the word, not by a probe.
  const warns = result.findings.filter((f) => NOTE_LEVELS.includes(f.level)).length;
  const fails = result.findings.filter((f) => f.level === 'fail').length;
  if (result.status === EXIT.CANNOT_RUN) {
    lines.push(`[${NAME}] ✗ ${result.findings[0].code}  CANNOT RUN — ${result.findings[0].message}`);
  } else if (fails === 0 && result.scope === 'touched' && result.specs === 0) {
    // `fails === 0` and not just `specs === 0`: a branch that DELETED a spec
    // touches no spec at the head and can still earn a finding against the
    // base, and this line printed `✓ nothing to gate` under it — a tick and a
    // non-zero exit in the same output. Caught by the probe for exactly that
    // (`SG24-whole-file`), which is what the probe is for.
    lines.push(`[${NAME}] ✓ no spec touched on this branch — nothing to gate`
      + `${warns > 0 ? `, ${warns} note(s)` : ''}`);
  } else if (fails === 0) {
    lines.push(`[${NAME}] ✓ ${result.specs} ${result.scope === 'touched' ? 'touched ' : ''}spec(s), ` +
      `${result.statements} statement(s)${warns > 0 ? `, ${warns} note(s)` : ''}`);
  } else if (result.specs === 0) {
    lines.push(`[${NAME}] ✗ ${fails} finding(s) against the base — this branch touched no spec `
      + `at the head${warns > 0 ? `, ${warns} note(s)` : ''}`);
  } else {
    lines.push(`[${NAME}] ✗ ${fails} finding(s) in ${result.specs} ` +
      `${result.scope === 'touched' ? 'touched ' : ''}spec(s)` +
      `${warns > 0 ? `, ${warns} note(s)` : ''}`);
  }
  return withVersion(lines);
}

// The main guard compares REAL paths on both sides. On macOS a scratch repo
// under `mkdtemp` lives at /var/… while `import.meta.url` resolves to
// /private/var/…; comparing the two strings directly makes the guard false and
// the gate runs NOTHING, exiting 0 — a gate that reads as "passed". Measured in
// one of the source repositories on 2026-11-01; six of its seven gates had the
// broken form. See docs/weak-spots.md, W6.
function isMain() {
  if (process.argv[1] === undefined) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

export const ARGV = { flags: ['json', 'touched'], options: ['config', 'root', 'base'] };

/**
 * ONE mapping from parsed argv to the gate's options, used by this file's own
 * entry point and by the CLI. The CLI had its own copy, so `--touched` reached
 * the gate when it was run directly and was silently dropped when it was run
 * through `specgate spec-gate` — a flag that does nothing while its name is in
 * the help is this framework's own first rule, broken inside an hour.
 */
export function optionsFrom(parsed) {
  return {
    paths: parsed.positionals,
    configPath: parsed.options.config ?? null,
    root: parsed.options.root ?? null,
    touched: parsed.flags.touched === true,
    base: parsed.options.base ?? null,
  };
}

if (isMain()) {
  let argv;
  try {
    argv = parseArgv(process.argv.slice(2), ARGV);
  } catch (err) {
    if (!(err instanceof ArgvError)) throw err;
    process.stderr.write(`[${NAME}] \u2717 SG00  CANNOT RUN \u2014 ${err.message}\n`);
    process.exit(EXIT.CANNOT_RUN);
  }
  const result = await specGate(optionsFrom(argv));
  say(`${render(result, { json: argv.flags.json === true })}\n`, result.status);
}
