#!/usr/bin/env node
/**
 * citations — does every statement have a test, does every citation resolve,
 * and is anything citing a statement that was deleted?
 *
 * Three questions, one index, and none of them can be asked until a citation
 * names its ticket. [W3](../../docs/weak-spots.md), measured on the largest
 * corpus (2026-11-30):
 *
 *   220 distinct statement ids, 140 defined by MORE THAN ONE spec
 *   S1 defined by 148 of 161 specs
 *   3 447 of 3 527 statements (98%) carry an id another spec also uses
 *
 * So `S4` in a test title cites 143 statements at once, and "every statement is
 * cited" is a sentence with no meaning behind it.
 *
 * ── The scope tiers, and why the strict one is not the default ────────────
 *
 * The honest target is `ACME-123/S4` everywhere; the honest starting point is a
 * corpus with three of those in 10 983 citations. So a citation's scope is read
 * in tiers — qualified, then the `describe` chain, then the file's own single
 * ticket — and **every verdict says which tier answered**. `citations.scope:
 * 'qualified'` turns the lower tiers off, which is the tier a repository
 * migrates into once `--qualify` has rewritten what it can prove.
 *
 * ── What each lane does with what it cannot know ──────────────────────────
 *
 * | | |
 * |---|---|
 * | **ownership** | a citation whose ticket is known and whose id is not: a defect, and it fails. A citation scoped to a ticket with NO spec is a different finding with its own code, because the fix is different |
 * | **orphans** | of those, the ones whose id existed at the merge base — somebody deleted the statement and left its test. Without a readable base nothing is an orphan, rather than everything |
 * | **presence** | a statement no resolving citation names. It REPORTS by default, and the reason is in its own output: a test can exercise a statement perfectly without naming it, so this lane measures citation and says so |
 * | **unscoped** | counted and named, never resolved and never a pass. Under `scope: 'qualified'` it is a failure with the fix in the message |
 *
 * The index is ALWAYS the whole corpus, even under `--touched`. A citation of
 * another spec's statement is the normal case — eleven tickets in the largest
 * corpus split across files and cite each other — and an index built from the
 * branch's specs alone would report every one of them as unresolved.
 *
 * Usage:
 *   specgate citations [--base <ref>] [--touched] [--limit <n>]
 *                      [--qualify [--write]] [--json]
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, readdirSync, realpathSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXIT, say, loadConfig, ConfigError, parseArgv, ArgvError, VERSION, withVersion,
  parseSpec, ticketOf, globMatcher, listCases, testTree, touchedPaths,
  statementIndex, caseCitations, resolveCitations, presence, orphans, qualifications,
  qualifyTitle, qualifiedId, blobReader, treePaths, ticketRe, CitationError, idHint,
  ruled, verdict, hardenFrom, markOf,
} from './_core.mjs';

const NAME = 'citations';

export async function citations({
  cwd = process.cwd(), configPath = null, root = null, base = null, touched = false,
  limit = null, qualify = false, write = false,
} = {}) {
  const cannotRun = (message, code = 'CT00') => ({
    status: EXIT.CANNOT_RUN,
    findings: [{ code, level: 'cannot-run', path: null, line: null, message }],
    notes: [], lanes: null, index: null, qualify: null,
  });

  let config;
  try {
    config = await loadConfig({ startDir: cwd, path: configPath });
  } catch (err) {
    if (err instanceof ConfigError) return cannotRun(err.message);
    throw err;
  }
  if (root !== null) config = { ...config, root: resolve(cwd, root) };
  const cfg = config.citations;
  const cap = limit ?? cfg.limit;
  const notes = [];
  const prefixes = config.ticketPrefixes;
  try {
    ticketRe(prefixes);
  } catch (err) {
    if (err instanceof CitationError) return cannotRun(err.message);
    throw err;
  }

  // ── the index: every statement in the corpus, by ticket ──────────────────
  const specsDir = resolve(config.root, config.specsDir);
  if (!existsSync(specsDir)) {
    return cannotRun(
      `specsDir ${config.specsDir} does not exist (resolved to ${specsDir}), so there are no `
      + 'statements for anything to cite.',
    );
  }
  const ignored = globMatcher(config.ignore);
  const specPaths = readdirSync(specsDir)
    .filter((f) => f.endsWith('.md') && !ignored(f))
    .sort()
    .map((f) => relative(config.root, join(specsDir, f)));
  const specs = [];
  const unticketed = [];
  for (const path of specPaths) {
    const raw = readFileSync(resolve(config.root, path), 'utf8');
    const parsed = parseSpec(raw, { path });
    const ticket = ticketOf(parsed, { fallback: null });
    if (ticket === null) { unticketed.push(path); continue; }
    specs.push({ path, ticket, statements: parsed.statements, text: raw });
  }
  if (specs.length === 0) {
    return cannotRun(
      `no spec under ${config.specsDir} carries a ticket id, so no citation could ever name one. `
      + 'A spec declares its id in front matter, in its `# SPEC:` heading, or in its file name.',
    );
  }
  const index = statementIndex(specs);
  if (unticketed.length > 0) {
    notes.push(
      `${unticketed.length} spec(s) carry no ticket id and are not in the index `
      + `(${unticketed.slice(0, 4).join(', ')}${unticketed.length > 4 ? ', …' : ''}). Nothing can `
      + 'cite their statements, because a citation names a ticket.',
    );
  }
  if (index.ambiguous.size > 0) {
    const worst = [...index.ambiguous.entries()].sort((a, b) => b[1].length - a[1].length)[0];
    notes.push(
      `${index.ambiguous.size} of ${index.byTicket.size > 0 ? totalIds(index) : 0} distinct id(s) `
      + `are defined by more than one ticket — ${worst[0]} by ${worst[1].length}. That is W3: a `
      + 'bare id names one statement per spec and nothing globally, which is why a citation is '
      + 'scoped before it is resolved.',
    );
  }

  // ── the citations: every test case's title chain ─────────────────────────
  const { files } = testTree(config);
  if (files.length === 0) {
    notes.push(
      'no file in this tree is a test by `testFiles`, so NO citation was found. The ownership and '
      + 'orphan lanes had nothing to check — that is not a pass of them — and every statement is '
      + 'uncited below for the same reason.',
    );
  }
  let wanted = null;
  if (touched) {
    try {
      const changed = touchedPaths(config.root, '.', base);
      wanted = new Set(changed);
    } catch (err) {
      return cannotRun(err.message);
    }
  }
  const all = [];
  let caseless = 0;
  let scanned = 0;
  for (const file of files) {
    if (wanted !== null && !wanted.has(file.path)) continue;
    let text;
    try { text = readFileSync(file.abs, 'utf8'); } catch { continue; }
    scanned += 1;
    let cases = [];
    try { cases = listCases(text, config.testCases).cases; } catch { cases = []; }
    if (cases.length === 0) { caseless += 1; continue; }
    const fileTickets = [...new Set(
      [...`${file.path}\n${text}`.matchAll(ticketRe(prefixes, { flags: 'g' }))].map((m) => m[1]),
    )];
    for (const c of cases) {
      all.push(...caseCitations({
        chain: [...c.suites, c.title],
        path: file.path,
        line: c.line,
        caseTitle: c.title,
        fileTickets,
        prefixes,
        scope: cfg.scope,
      }));
    }
  }
  if (caseless > 0) {
    notes.push(
      `${caseless} of ${scanned} test file(s) hold no case a parser can see, so their citations `
      + 'were not read. A citation lives in a test\'s own title chain — the first version of this '
      + 'gate read every line and 4 266 of its findings came from COMMENTS that mention another '
      + 'ticket.',
    );
  }

  const resolvedSet = resolveCitations(all, index);
  const findings = [];

  // ── ownership ───────────────────────────────────────────────────────────
  // 'off' is OFF — not "skip the base read". A probe caught the difference:
  // with the base skipped, a withdrawal is still written into the spec, so the
  // lane went on finding orphans under a setting that says it does not run.
  const off = cfg.orphans === 'off';
  const baseIndex = off ? null : indexAtBase(config, specPaths, base, notes);
  const split = off
    ? { orphans: [], unknown: resolvedSet.unknownId, why: null }
    : orphans(resolvedSet.unknownId, baseIndex, index);
  // THE DEFAULT SPLITS BY EVIDENCE, and the measurement is why.
  //
  // A QUALIFIED citation that does not resolve is a defect with no other
  // reading: the author named the ticket and the id, and the id is not there.
  // A citation this gate scoped itself — from a describe chain or a file — is a
  // derived guess, and a corpus where 35% of citations cannot be scoped at all
  // will have guesses that are wrong. On the largest corpus the split is 18
  // against 77: eighteen failures somebody can fix this afternoon, instead of
  // ninety-five that get the gate turned off.
  const levelFor = (c) => {
    if (cfg.ownership === 'report') return 'warn';
    if (cfg.ownership === 'fail') return 'fail';
    return c.scope === 'qualified' ? 'fail' : 'warn';
  };
  for (const c of split.unknown.slice(0, cap)) {
    const hint = idHint(index, c.ticket, c.id);
    findings.push({
      code: 'CT01', level: levelFor(c), path: c.path, line: c.line,
      message: `cites ${qualifiedId(c.ticket, c.id)}, which that ticket's spec does not define`
        + ` — ${reason(hint, c)}\n         ${trunc(c.case)}`,
    });
  }
  if (split.unknown.length > cap) {
    findings.push({
      code: 'CT01', level: split.unknown.slice(cap).some((c) => levelFor(c) === 'fail') ? 'fail' : 'warn',
      path: null, line: null,
      message: `and ${split.unknown.length - cap} more citation(s) that do not resolve — `
        + '`--limit` raises the cap, `--json` has them all',
    });
  }
  const orphLevel = cfg.orphans === 'fail' ? 'fail' : 'warn';
  for (const c of split.orphans.slice(0, cap)) {
    findings.push({
      code: 'CT02', level: orphLevel, path: c.path, line: c.line,
      message: c.because === 'withdrawn'
        ? `cites ${qualifiedId(c.ticket, c.id)}, which that ticket's spec has WITHDRAWN `
          + `(\`~~${c.id}~~\`) — a retired statement with a live test\n         ${trunc(c.case)}`
        : `cites ${qualifiedId(c.ticket, c.id)}, which EXISTED at the base and does not now`
          + ` — the statement was deleted and this test was left behind\n         ${trunc(c.case)}`,
    });
  }
  if (split.orphans.length > cap) {
    findings.push({
      code: 'CT02', level: orphLevel, path: null, line: null,
      message: `and ${split.orphans.length - cap} more orphaned citation(s)`,
    });
  }
  const byTicketUnknown = new Map();
  for (const c of resolvedSet.unknownTicket) {
    if (!byTicketUnknown.has(c.ticket)) byTicketUnknown.set(c.ticket, []);
    byTicketUnknown.get(c.ticket).push(c);
  }
  for (const [ticket, cs] of [...byTicketUnknown].slice(0, cap)) {
    findings.push({
      code: 'CT03', level: 'fail', path: cs[0].path, line: cs[0].line,
      message: `${cs.length} citation(s) are scoped to ${ticket}, and there is no spec for it. `
        + 'A spec that was never written, or one outside `specsDir` — either way nothing can say '
        + 'whether the ids are right.',
    });
  }

  // ── unscoped ────────────────────────────────────────────────────────────
  if (resolvedSet.unscoped.length > 0) {
    const strict = cfg.scope === 'qualified';
    findings.push({
      code: 'CT04', level: 'fail', path: null, line: null,
      message: `${resolvedSet.unscoped.length} of ${all.length} citation(s) name no ticket and `
        + 'resolve to nothing'
        + (strict
          ? `.\n         \`citations.scope\` is 'qualified', so a bare id is not a citation here: `
            + 'write it as `TICKET/S4`, or let `specgate citations --qualify --write` do the ones '
            + 'it can prove.'
          : ` — neither their describe chain nor their file names exactly one ticket.\n`
            + '         They are counted, not resolved: nothing here says their ids are right or '
            + 'wrong.'),
    });
  }

  // ── presence ────────────────────────────────────────────────────────────
  const seen = presence(index, resolvedSet.resolved);
  const presLevel = cfg.presence === 'fail' ? 'fail' : 'warn';
  if (seen.uncited.length > 0) {
    for (const s of seen.uncited.slice(0, cap)) {
      findings.push({
        code: 'CT05', level: presLevel, path: s.path, line: s.line,
        message: `${qualifiedId(s.ticket, s.id)} is cited by no test`,
      });
    }
    if (seen.uncited.length > cap) {
      findings.push({
        code: 'CT05', level: presLevel, path: null, line: null,
        message: `and ${seen.uncited.length - cap} more statement(s) that no test cites`
          + (cfg.presence === 'fail' ? '' : '. This lane REPORTS: a test can exercise a statement '
            + 'without naming it, so an uncited statement is a gap in the RECORD, not proof that '
            + 'nothing tests it. `citations.presence: \'fail\'` when your corpus is qualified.'),
      });
    }
  }

  // ── the migration ───────────────────────────────────────────────────────
  let qual = null;
  if (qualify) {
    qual = runQualify(config, all, index, write, notes);
  }

  // `citations.scope: 'qualified'` hardens CT04, which is the config form of
  // `rules.harden: ['CT04']` — it ships as a note until 0.4.0, and a repository
  // that has finished its migration says so here.
  const graded = ruled(findings, {
    harden: [...hardenFrom(config).harden, ...(cfg.scope === 'qualified' ? ['CT04'] : [])],
  });
  const failed = graded.filter((f) => f.level === 'fail');
  return {
    status: verdict(graded),
    findings: graded,
    notes,
    scope: touched ? 'touched' : 'corpus',
    lanes: {
      citations: all.length,
      byScope: {
        qualified: all.filter((c) => c.scope === 'qualified').length,
        chain: all.filter((c) => c.scope === 'chain').length,
        file: all.filter((c) => c.scope === 'file').length,
        unscoped: resolvedSet.unscoped.length,
      },
      resolved: resolvedSet.resolved.length,
      unknownId: split.unknown.length,
      orphans: split.orphans.length,
      unknownTicket: resolvedSet.unknownTicket.length,
      cited: seen.cited.length,
      uncited: seen.uncited.length,
      statements: seen.total,
      tests: scanned,
      specs: specs.length,
      tickets: index.byTicket.size,
      ambiguousIds: index.ambiguous.size,
      baseRead: baseIndex !== null,
      orphansOff: off,
    },
    qualify: qual,
    unresolvedAll: split.unknown.map(brief),
    orphansAll: split.orphans.map(brief),
    uncitedAll: seen.uncited.map((s) => `${s.ticket}/${s.id} ${s.path}:${s.line}`),
  };
}

const brief = (c) => `${c.path}:${c.line} ${c.ticket}/${c.id} (${c.scope}`
  + `${c.because ? `, ${c.because}` : ''})`;

/** What the ticket's own numbering says about a missing id, and the fix. */
function reason(hint, c) {
  const qualify = c.scope === 'qualified'
    ? ''
    : ` This gate scoped it by its ${c.scope === 'chain' ? 'describe chain' : 'file'}; if the id `
      + 'belongs to another ticket, write it as `OTHER-123/S4`.';
  if (hint.kind === 'above') {
    return `that ticket's highest statement is S${hint.max}, so this is probably another ticket's`
      + ` statement or a typo.${qualify}`;
  }
  if (hint.kind === 'gap') {
    return `the ticket's numbering has a hole there (it goes up to S${hint.max}), so the statement`
      + ` looks like one that was removed.${qualify}`;
  }
  if (hint.kind === 'none') return `that ticket's spec defines no statements at all.${qualify}`;
  if (hint.kind === 'withdrawn') {
    // Reachable only with the orphan lane off, which is where this diagnosis
    // still earns its keep: the finding is weaker, the reason is not.
    return `that ticket's spec struck it out (\`~~${c.id}~~\`).${qualify}`;
  }
  return `and the ticket's own numbering says nothing useful about why.${qualify}`;
}
const trunc = (s) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > 90 ? `${t.slice(0, 87)}…` : t;
};

function totalIds(index) {
  const ids = new Set();
  for (const m of index.byTicket.values()) for (const id of m.keys()) ids.add(id);
  return ids.size;
}

/**
 * The corpus as it was at the merge base, for the orphan lane only.
 *
 * Read from git objects and not from a checkout: the question is what the base
 * DEFINED, and a dirty tree is not the base. A base that cannot be read makes
 * the lane say so — nothing becomes an orphan, which is the safe direction: a
 * false orphan tells somebody to delete a test that is fine.
 */
function indexAtBase(config, specPaths, base, notes) {
  const git = (...args) => spawnSync('git', ['-C', config.root, ...args], { encoding: 'utf8' });
  const refs = [base, 'origin/main', 'main', 'master'].filter(Boolean);
  let sha = null;
  for (const ref of refs) {
    const mb = git('merge-base', ref, 'HEAD');
    if (mb.status === 0) { sha = mb.stdout.trim(); break; }
  }
  if (sha === null) {
    notes.push(
      'no merge base could be found, so the orphan lane is off: a citation that does not resolve '
      + 'is reported as an unknown id, and nothing claims a statement was deleted.',
    );
    return null;
  }
  const atBase = (treePaths(config.root, sha) ?? []).filter((p) => specPaths.includes(p)
    || p.startsWith(`${config.specsDir}/`));
  if (atBase.length === 0) return null;
  const reader = blobReader(config.root, sha);
  reader.prime(atBase);
  const specs = [];
  for (const path of atBase) {
    const text = reader.read(path);
    if (text === null) continue;
    const parsed = parseSpec(text, { path });
    const ticket = ticketOf(parsed, { fallback: null });
    if (ticket === null) continue;
    specs.push({ path, ticket, statements: parsed.statements });
  }
  return specs.length === 0 ? null : statementIndex(specs);
}

/**
 * Rewrite the bare citations whose scope is PROVEN, and leave everything else
 * exactly as written.
 *
 * It edits a case's title and nothing else — not a comment, not an assertion,
 * not the body of a test. A migration that guessed would carve a wrong answer
 * into the corpus, which is worse than the ambiguity it set out to remove: the
 * measured truth is that 38% of citations in the largest corpus cannot be
 * scoped at all, and those stay for a person.
 */
function runQualify(config, citations, index, write, notes) {
  const { edits, skipped } = qualifications(citations, index);
  const byFile = new Map();
  for (const e of edits) {
    if (!byFile.has(e.path)) byFile.set(e.path, []);
    byFile.get(e.path).push(e);
  }
  const changed = [];
  const failedFiles = [];
  let unlocated = 0;
  for (const [path, list] of byFile) {
    const abs = resolve(config.root, path);
    let text;
    try { text = readFileSync(abs, 'utf8'); } catch { failedFiles.push(path); continue; }
    const lines = text.split('\n');
    let touchedLines = 0;
    for (const e of list) {
      const at = (e.line ?? 0) - 1;
      if (at < 0 || at >= lines.length) continue;
      // INSIDE THE TITLE, and nothing else on the line.
      //
      // A probe caught the first version rewriting a test BODY: a one-line
      // `it('S1: …', () => { expect('S1').toBe('S1'); })` has its title and its
      // assertions on one line, and a line-wide replacement qualified the
      // string literals too. The title is located on the line and the edit is
      // applied to that slice; a title this cannot find is LEFT ALONE and
      // counted, because a migration that guesses is worse than the ambiguity
      // it set out to remove.
      const title = e.case ?? null;
      const col = title === null ? -1 : lines[at].indexOf(title);
      if (col < 0) { unlocated += 1; continue; }
      const rewritten = qualifyTitle(title, [e]);
      if (rewritten === null) continue;
      lines[at] = lines[at].slice(0, col) + rewritten + lines[at].slice(col + title.length);
      touchedLines += 1;
    }
    if (touchedLines === 0) continue;
    changed.push({ path, lines: touchedLines });
    if (write) writeFileSync(abs, lines.join('\n'));
  }
  if (failedFiles.length > 0) {
    notes.push(`${failedFiles.length} file(s) could not be read for rewriting`);
  }
  if (unlocated > 0) {
    notes.push(
      `${unlocated} citation(s) could be qualified and their test's title could not be located on `
      + 'its own line — a title built from a variable, or one that spans lines. They were left '
      + 'exactly as written.',
    );
  }
  return {
    edits: edits.length,
    files: changed.length,
    lines: changed.reduce((n, c) => n + c.lines, 0),
    skipped: { ...skipped, unlocated },
    written: write,
    sample: changed.slice(0, 8),
  };
}

export function render(result, { json = false } = {}) {
  if (json) return JSON.stringify({ ...result, version: VERSION }, null, 2);
  const out = [];
  if (result.lanes === null) {
    out.push(`[${NAME}] ? ${result.findings[0]?.code ?? 'CT00'}  CANNOT RUN — ${result.findings[0]?.message ?? ''}`);
    return withVersion(out);
  }
  const l = result.lanes;
  for (const f of result.findings) {
    const mark = f.level === 'cannot-run' ? '?' : markOf(f.level);
    const where = f.path === null ? '' : ` ${f.path}${f.line === null ? '' : `:${f.line}`}`;
    out.push(`[${NAME}] ${mark}${where}  ${f.code}  ${f.message}`);
  }
  for (const n of result.notes ?? []) out.push(`[${NAME}]   note: ${n}`);
  out.push(
    `[${NAME}]   scope: ${l.byScope.qualified} qualified · ${l.byScope.chain} by its describe `
    + `chain · ${l.byScope.file} by its file · ${l.byScope.unscoped} unscoped`,
  );
  out.push(
    `[${NAME}]   lanes: ownership ${l.resolved} resolved / ${l.unknownId} unknown id`
    + ` · orphans ${l.orphansOff ? 'off' : (l.baseRead ? l.orphans : 'not checked (no base)')}`
    + ` · presence ${l.cited} of ${l.statements} statements cited`,
  );
  if (result.qualify !== null) {
    const q = result.qualify;
    out.push(
      `[${NAME}]   qualify: ${q.edits} citation(s) can be written as TICKET/Sn in ${q.files} file(s)`
      + ` — ${q.written ? 'WRITTEN' : 'not written, pass --write'}`
      + `; left alone: ${q.skipped.unscoped} unscoped, ${q.skipped.unresolved} unresolved, `
      + `${q.skipped.already} already qualified`,
    );
  }
  out.push(
    `[${NAME}] ${result.status === EXIT.OK ? '✓' : '✗'} ${l.citations} citation(s) in ${l.tests} `
    + `test file(s) against ${l.statements} statement(s) in ${l.specs} spec(s) `
    + `(${result.scope})`,
  );
  return withVersion(out);
}

function isMain() {
  if (process.argv[1] === undefined) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

export const ARGV = {
  flags: ['json', 'touched', 'qualify', 'write'],
  options: ['config', 'root', 'base', 'limit'],
};

export function optionsFrom(parsed) {
  return {
    configPath: parsed.options.config ?? null,
    root: parsed.options.root ?? null,
    base: parsed.options.base ?? null,
    touched: parsed.flags.touched === true,
    limit: parsed.options.limit ? Number(parsed.options.limit) : null,
    qualify: parsed.flags.qualify === true,
    write: parsed.flags.write === true,
  };
}

if (isMain()) {
  let argv;
  try {
    argv = parseArgv(process.argv.slice(2), ARGV);
  } catch (err) {
    if (!(err instanceof ArgvError)) throw err;
    process.stderr.write(`[${NAME}] ? CT00  CANNOT RUN — ${err.message}\n`);
    process.exit(EXIT.CANNOT_RUN);
  }
  const result = await citations(optionsFrom(argv));
  say(`${render(result, { json: argv.flags.json === true })}\n`, result.status);
}
