#!/usr/bin/env node
/**
 * audit — the branch's prose against the branch's code, sampled and checked.
 *
 * NOT a gate, and the strongest statement of that in this framework: it calls
 * a model, it costs the operator money, and **it never exits 1**. Zero means it
 * ran, two means it could not; there is no third answer, because an exit status
 * is the one thing W7 proved cannot carry this verdict — the source script
 * exits 0 while printing "3 contradiction(s)", and a CI check that asserted
 * only that it ran was green on a commit with three real ones.
 *
 * What carries the verdict instead is the artifact this command writes, and the
 * `audit-present` gate that reads it. The audit is advisory; the gate's
 * question is not "did the model find anything" but **"did a person answer
 * what it found"**.
 *
 * ── The four rules, each of which is a measured failure ───────────────────
 *
 * | | |
 * |---|---|
 * | **sample it, do not trust one run** | 5 findings and 8 findings with zero overlap, on one tree. `audit.runs` samples (2 by default), unioned, and every finding carries how many runs saw it |
 * | **the quote is checked, not believed** | a correct finding was attributed to the wrong file and line. The quote is looked up in the file and the line is replaced by where it really is; a quote that is nowhere is reported unverified |
 * | **the exit status is not the signal** | 0 = ran, 2 = could not. Never 1, whatever it found |
 * | **nothing here judges a finding** | the model's findings are the model's. A person accepts or rejects each one in the artifact, and the gate checks that they did |
 *
 * ── The cost, stated before it is incurred ────────────────────────────────
 *
 * Two runs of an agent over a corpus of prose: the source measured one run at
 * "a minute or two", so the default doubles that, serially. `--runs 1` is
 * allowed and the artifact says what it cost you — a single run cannot measure
 * its own spread, and `audit-present` refuses an artifact with fewer runs than
 * the repository declared.
 *
 * `--from a.txt,b.txt` replays recorded output instead of calling the agent:
 * no model, no cost, and the same artifact every time. That is the path every
 * probe takes, and the reason the deterministic half of this command is
 * testable at all.
 *
 * Usage:
 *   specgate audit [--base <ref>] [--runs <n>] [--from <file,…>] [--out <file>]
 *                  [--post <pr>] [--body <file>] [--auditor <login>] [--json]
 */

import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXIT, say, loadConfig, ConfigError, parseArgv, ArgvError, VERSION, withVersion,
  fill, marker, encodeCovers, globMatcher,
  auditPrompt, proseCorpus, parseAudit, verifyQuote, unionRuns, renderAudit, auditDecisions,
  agentNotes, AUDIT_FIELDS, shortSha, blobReader, treePaths, blobIds,
} from './_core.mjs';

const NAME = 'audit';

export async function audit({
  cwd = process.cwd(), configPath = null, root = null, base = null, runs = null,
  from = null, out = null, post = null, bodyFile = null, auditor = null, dryRun = false,
} = {}) {
  // Declared BEFORE `cannotRun`, which closes over it: a refusal has to carry
  // the notes that explain it.
  //
  // MEASURED by a probe: with every agent run failing, the verdict said "the
  // notes above say what each one said" and printed none of them — the reason
  // (an unauthenticated client, in the recorded case) was accumulated and then
  // thrown away by the refusal. A message pointing at something it dropped is
  // worse than no message.
  const notes = [];
  const cannotRun = (message, code = 'AD00') => ({
    status: EXIT.CANNOT_RUN,
    findings: [{ code, level: 'cannot-run', path: null, line: null, message }],
    body: null, notes: [...notes], audited: null, posted: false,
  });

  let config;
  try {
    config = await loadConfig({ startDir: cwd, path: configPath });
  } catch (err) {
    if (err instanceof ConfigError) return cannotRun(err.message);
    throw err;
  }
  if (root !== null) config = { ...config, root: resolve(cwd, root) };
  const cfg = config.audit;

  const git = (...args) => spawnSync('git', ['-C', config.root, ...args], {
    encoding: 'utf8', maxBuffer: 256 * 1024 * 1024,
  });

  // ── Posting somebody's edited artifact, which is a job of its own ────────
  //
  // The author decides each finding by editing the body, so the file that gets
  // posted is NOT the one this command printed. `--body` is that edited file,
  // and this path calls no model.
  if (post !== null && bodyFile !== null) {
    let body;
    try {
      body = readFileSync(resolve(config.root, bodyFile), 'utf8');
    } catch (err) {
      return cannotRun(`--body ${bodyFile} could not be read: ${err.message}`);
    }
    if (!body.startsWith(`<!-- ${cfg.marker} `)) {
      return cannotRun(
        `${bodyFile} does not open with a \`${cfg.marker}\` marker, so the gate would never find `
        + 'it. Post the file this command wrote, with your decisions filled in — not a copy with '
        + 'the first line removed.',
      );
    }
    const decided = auditDecisions(body);
    const undecided = decided.filter((d) => d.disposition === null);
    if (undecided.length > 0) {
      // A NOTE and not a refusal, for the reason `review-post` gives for a
      // moved head: refusing here would stop an author sharing the audit with
      // somebody before deciding, and it would throw away nothing. The gate is
      // the judge, and it will say exactly this.
      notes.push(
        `${undecided.length} of ${decided.length} finding(s) in this artifact are still `
        + `undecided (${undecided.map((d) => d.ref).join(', ')}). Posting is allowed — the gate `
        + 'is what refuses it, so that the refusal is visible on the pull request rather than '
        + 'only in your terminal.',
      );
    }
    return await postBody({ config, cfg, pr: post, body, notes, dryRun, auditor });
  }

  // ── What this branch is ─────────────────────────────────────────────────
  const headRes = git('rev-parse', 'HEAD');
  if (headRes.status !== 0) return cannotRun('this is not a git repository, so there is no branch to audit');
  const head = headRes.stdout.trim();
  const ref = base ?? cfg.base;
  let mb = git('merge-base', ref, 'HEAD');
  if (mb.status !== 0) {
    for (const fallback of ['origin/main', 'main', 'master']) {
      mb = git('merge-base', fallback, 'HEAD');
      if (mb.status === 0) {
        notes.push(`\`${ref}\` is not in this checkout; the base used was \`${fallback}\``);
        break;
      }
    }
  }
  if (mb.status !== 0) {
    return cannotRun(
      `no merge base between \`${ref}\` and HEAD, so the branch's own changes cannot be told from `
      + 'its history. Pass --base <ref>.',
    );
  }
  const mergeBase = mb.stdout.trim();
  const changedRes = git('diff', '--name-only', `${mergeBase}..HEAD`);
  if (changedRes.status !== 0) return cannotRun('the branch\'s changed files could not be listed');
  const changed = changedRes.stdout.split('\n').map((l) => l.trim()).filter(Boolean);
  if (changed.length === 0) {
    return {
      status: EXIT.OK, findings: [], body: null, posted: false,
      notes: [`this branch changes nothing against ${shortSha(mergeBase)} — there is no prose to audit`],
      audited: { head, mergeBase, corpus: [], runs: 0, union: null },
    };
  }

  // ── The corpus ──────────────────────────────────────────────────────────
  const isProse = globMatcher(cfg.prose);
  const ignored = globMatcher(cfg.proseIgnore);
  const proseAt = (treePaths(config.root, head) ?? []).filter((p) => isProse(p) && !ignored(p));
  // One spawn for the whole corpus, and the byte-offset trap this reader
  // carries its own note about lived here first.
  const at = blobReader(config.root, head);
  at.prime(proseAt);
  const contents = at.all();
  let corpus;
  try {
    corpus = proseCorpus({
      changed: changed.filter((p) => !ignored(p)),
      prose: proseAt,
      isProse: (p) => isProse(p) && !ignored(p),
      read: (p) => contents.get(p) ?? null,
      areaFrom: cfg.areaFrom,
      maxCorpus: cfg.maxCorpus,
      stopWords: cfg.stopWords,
    });
  } catch (err) {
    return cannotRun(err.message);
  }
  if (corpus.corpus.length === 0) {
    return {
      status: EXIT.OK, findings: [], body: null, posted: false,
      notes: [
        'this branch touches no prose, and no prose in the repository mentions '
        + `${corpus.areas.length === 0 ? 'anything it changed' : corpus.areas.map((a) => a.name).join(', ')}`
        + '. There is nothing for an audit to contradict.',
      ],
      audited: { head, mergeBase, corpus: [], runs: 0, union: null, areas: corpus.areas },
    };
  }
  if (corpus.dropped.length > 0) {
    notes.push(
      `${corpus.dropped.length} prose file(s) were over the corpus cap of ${cfg.maxCorpus} and `
      + `were NOT read: ${corpus.dropped.slice(0, 6).join(', ')}${corpus.dropped.length > 6 ? ', …' : ''}. `
      + 'Raise audit.maxCorpus, or narrow the branch.',
    );
  }
  if (corpus.areas.length > 0) {
    notes.push(
      `areas: ${corpus.areas.map((a) => `${a.name} (${a.how})`).join(', ')} — `
      + `${corpus.mentioning.length} untouched prose file(s) mention one of them and were read too`,
    );
  }

  const stat = git('diff', '--stat', `${mergeBase}..HEAD`).stdout.split('\n').slice(-40).join('\n');
  const prompt = auditPrompt({
    head: shortSha(head), base: ref, mergeBase: shortSha(mergeBase), stat, corpus: corpus.corpus,
    extra: cfg.promptExtra,
  });

  // ── The runs ────────────────────────────────────────────────────────────
  const want = runs ?? cfg.runs;
  const outputs = [];
  let agentId = 'recorded';
  if (from !== null) {
    for (const file of from) {
      try {
        outputs.push({ text: readFileSync(resolve(config.root, file), 'utf8'), source: file });
      } catch (err) {
        return cannotRun(`--from ${file} could not be read: ${err.message}`);
      }
    }
    notes.push(
      `replayed ${outputs.length} recorded run(s) — no agent was called, so this artifact is `
      + 'reproducible from those files alone.',
    );
  } else {
    if (cfg.agent === null) {
      return cannotRun(
        'audit.agent is not set, so there is nothing to run the audit WITH. Name an agent '
        + "(`agent: 'claude'`, or an object of your own with a `run` command line that reads a "
        + 'prompt on stdin), or replay recorded output with --from. Unset is CANNOT RUN rather '
        + 'than a pass: an audit nobody ran must not look like an audit that found nothing.',
      );
    }
    const agent = cfg.agent;
    agentId = agent.id;
    notes.push(...agentNotes(agent));
    const command = fill(agent.run, { model: agent.model ?? '' });
    for (let i = 1; i <= want; i += 1) {
      const res = spawnSync(command, {
        cwd: config.root, shell: true, encoding: 'utf8', input: prompt,
        timeout: cfg.timeoutSeconds * 1000, maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, NO_COLOR: '1', SPECGATE_AUDIT: '1' },
      });
      const text = `${res.stdout ?? ''}`;
      if (res.status !== 0 || res.error) {
        const all = `${text}${res.stderr ?? ''}`;
        // Carried from the source, with its reason: an auth pattern is only
        // meaningful on a FAILED run, because a successful audit may quote
        // "must be logged in" out of the prose it was reading.
        const auth = /OAuth session expired|must be logged in|Please use `?\/login/i.test(all);
        notes.push(
          `run ${i} of ${want} failed — \`${agent.id}\` exited `
          + `${res.error ? String(res.error.message) : res.status}`
          + (auth
            ? '. That looks like an unauthenticated client: sign it in, or export its token, and '
              + 'retry.'
            : `: ${all.trim().split('\n').slice(0, 2).join(' / ')}`),
        );
        continue;
      }
      outputs.push({ text, source: `${agent.id} run ${i}` });
    }
    if (outputs.length === 0) {
      return cannotRun(
        `every one of the ${want} agent run(s) failed, so nothing was audited. The notes above `
        + 'say what each one said. An audit that could not run is a 2, never a clean 0.',
      );
    }
  }

  // ── Reading, checking, unioning ─────────────────────────────────────────
  const parsed = [];
  for (const o of outputs) {
    const p = parseAudit(o.text);
    if (p.why !== null) {
      notes.push(`${o.source}: ${p.why}`);
      continue;
    }
    if (p.unreadable > 0) {
      notes.push(
        `${o.source}: ${p.unreadable} bullet(s) carried neither a file reference nor a quote and `
        + 'were not counted as findings.',
      );
    }
    if (p.after.length > 0) {
      notes.push(`${o.source}: ${p.after.length} line(s) came after the audit block and were ignored.`);
    }
    // Every finding's citation is CHECKED here, before anything is unioned:
    // the line a finding ends up carrying is the line its quote is really on.
    const verified = p.findings.map((f) => {
      const text = contents.get(f.prose) ?? at.read(f.prose);
      const q = verifyQuote(f, text);
      return { ...f, where: q.where, line: q.line, block: q.block };
    });
    const bad = verified.filter((f) => f.where === 'absent' || f.where === 'gone');
    if (bad.length > 0) {
      notes.push(
        `${o.source}: ${bad.length} of ${verified.length} finding(s) quote something that is not `
        + `in the file they name (${bad.map((f) => f.prose).slice(0, 4).join(', ')}). They are `
        + 'reported as unverified, not dropped — a paraphrased citation can still be a real '
        + 'contradiction.',
      );
    }
    const moved = verified.filter((f) => f.where === 'moved' && f.statedLine !== null);
    if (moved.length > 0) {
      notes.push(
        `${o.source}: ${moved.length} finding(s) named a line the quote is not on; the artifact `
        + 'carries the real one. This is W7\'s third measurement, caught rather than printed.',
      );
    }
    if (p.stated !== null && p.stated !== p.findings.length) {
      notes.push(
        `${o.source}: its verdict line says ${p.stated} and it listed ${p.findings.length}. The `
        + 'artifact counts what was listed.',
      );
    }
    parsed.push({ findings: verified, stated: p.stated, verdict: p.verdict, source: o.source });
  }
  if (parsed.length === 0) {
    return cannotRun(
      `none of the ${outputs.length} run(s) produced an audit block that could be read, so there `
      + 'is nothing to report. The notes say what each one printed instead.',
    );
  }

  const union = unionRuns(parsed);
  const covers = Object.entries(blobIds(config.root, head, corpus.corpus))
    .map(([path, blob]) => ({ path, blob }));
  const who = auditor ?? whoami(config, cfg) ?? null;
  if (who === null) {
    return cannotRun(
      'nothing could say who is running this audit, and an artifact has to name somebody: it is '
      + 'the record of a person having looked. Pass --auditor <login>, or give the forge a '
      + '`whoami` command.',
    );
  }

  const markerLine = marker({
    head, auditor: who, runs: parsed.length, agent: agentId,
    findings: union.findings.length, covers: encodeCovers(covers),
  }, { name: cfg.marker, order: AUDIT_FIELDS });

  const body = renderAudit({
    head, base: ref, auditor: who, agent: agentId, runs: parsed.length,
    agreement: union.agreement, findings: union.findings, corpus: corpus.corpus,
    dropped: corpus.dropped, markerLine,
    notes: parsed.length < want
      ? [`${want - parsed.length} of ${want} run(s) did not answer; this artifact is the rest.`]
      : [],
  });

  if (out !== null) {
    try {
      writeFileSync(resolve(config.root, out), `${body}\n`);
      notes.push(`written to ${out} — fill in each **Decision:** line, then post it with `
        + `\`specgate audit --post <pr> --body ${out}\``);
    } catch (err) {
      return cannotRun(`--out ${out} could not be written: ${err.message}`);
    }
  }

  const result = {
    status: EXIT.OK, findings: [], body, posted: false, notes,
    audited: {
      head, mergeBase, corpus: corpus.corpus, runs: parsed.length, requested: want,
      agent: agentId, auditor: who, union: union.agreement,
      reported: union.findings.map((f) => ({
        ref: f.ref, prose: f.prose, line: f.line, where: f.where, runs: f.runs.length,
      })),
    },
  };
  if (post === null) return result;
  const posted = await postBody({ config, cfg, pr: post, body, notes, dryRun, auditor: who });
  return { ...posted, audited: result.audited };
}

/** Put a body on the pull request, through the same forge the review uses. */
async function postBody({ config, cfg, pr, body, notes, dryRun, auditor }) {
  const forge = cfg.forge;
  const fail = (message, code = 'AD00') => ({
    status: EXIT.CANNOT_RUN,
    findings: [{ code, level: 'cannot-run', path: null, line: null, message }],
    body, notes, posted: false, audited: null,
  });
  if (forge === null) {
    return fail(
      'there is nowhere to post: audit.forge is unset and so is reviewPresent.forge. One pull '
      + 'request has one forge — name it once.',
    );
  }
  if (forge.postComment === null) {
    return fail(
      `forge '${forge.id}' declares no \`postComment\`, so it can read an artifact and not write `
      + 'one. Add the command your client uses to comment on a pull request; the body arrives on '
      + 'its stdin.',
    );
  }
  const run = (command, input = null) => spawnSync(command, {
    cwd: config.root, shell: true, encoding: 'utf8', timeout: 120_000,
    maxBuffer: 64 * 1024 * 1024, ...(input === null ? {} : { input }),
    env: { ...process.env, NO_COLOR: '1', SPECGATE_AUDIT: '1' },
  });
  let repo = process.env.SPECGATE_REPO ?? null;
  if (repo === null && forge.repo !== null) {
    const r = run(forge.repo);
    if (r.status !== 0) return fail(`forge '${forge.id}' could not name this repository`);
    repo = `${r.stdout ?? ''}`.trim();
  }
  if (repo === null || repo === '') return fail('nothing knows which repository this is — set SPECGATE_REPO');
  if (dryRun) {
    return {
      status: EXIT.OK, findings: [], body, posted: false, audited: null,
      notes: [...notes, `--dry-run: this body would have been posted on ${repo}#${pr} as @${auditor ?? '?'}`],
    };
  }
  const res = run(fill(forge.postComment, { pr, repo }), body);
  if (res.status !== 0) {
    return {
      status: EXIT.CANNOT_RUN,
      findings: [{
        code: 'AD01', level: 'cannot-run', path: null, line: null,
        message: `forge '${forge.id}' would not accept the comment — exited `
          + `${res.error ? String(res.error.message) : res.status}: `
          + `${`${res.stderr ?? ''}${res.stdout ?? ''}`.trim().split('\n').slice(0, 3).join(' / ')}`,
      }],
      body, notes, posted: false, audited: null,
    };
  }
  return {
    status: EXIT.OK, findings: [], body, posted: true, audited: null,
    notes: [...notes, `posted on ${repo}#${pr} — \`specgate audit-present ${pr}\` now has an artifact to read`],
  };
}

function whoami(config, cfg) {
  if (cfg.forge === null || cfg.forge.whoami === null) return null;
  const res = spawnSync(cfg.forge.whoami, {
    cwd: config.root, shell: true, encoding: 'utf8', timeout: 60_000,
  });
  if (res.status !== 0) return null;
  const who = `${res.stdout ?? ''}`.trim();
  return who === '' ? null : who;
}

export function render(result, { json = false } = {}) {
  if (json) return JSON.stringify({ ...result, version: VERSION }, null, 2);
  const out = [];
  for (const f of result.findings) {
    out.push(`[${NAME}] ? ${f.code}  CANNOT RUN — ${f.message}`);
  }
  const a = result.audited;
  if (a !== null && a !== undefined && a.union !== null) {
    out.push(
      `[${NAME}] · ${a.runs} run(s) of ${a.agent} over ${a.corpus.length} prose file(s) at `
      + `${shortSha(a.head)}: ${a.union.runs.join(' + ')} finding(s) → ${a.union.union} after the `
      + `union, ${a.union.inAll} in every run`,
    );
    for (const f of a.reported ?? []) {
      out.push(
        `[${NAME}]   ${f.ref} ${f.prose}${f.line === null ? '' : `:${f.line}`} — `
        + `${f.runs} of ${a.runs} run(s), ${f.where === 'absent' ? 'QUOTE UNVERIFIED' : `quote ${f.where}`}`,
      );
    }
  }
  for (const n of result.notes ?? []) out.push(`[${NAME}]   note: ${n}`);
  if (result.body !== null && result.body !== undefined && (result.audited?.union ?? null) !== null) {
    out.push(
      `[${NAME}] ${result.posted ? '✓ posted' : '·'} the artifact is ${result.posted ? 'on the pull request' : 'above'}`
      + ' — every finding needs a decision before `audit-present` passes. This command never'
      + ' exits 1: it ran (0) or it could not (2), and the verdict is the gate\'s.',
    );
  }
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
  flags: ['json', 'dry-run'],
  options: ['config', 'root', 'base', 'runs', 'from', 'out', 'post', 'body', 'auditor'],
};

export function optionsFrom(parsed) {
  const n = parsed.options.runs ?? null;
  return {
    configPath: parsed.options.config ?? null,
    root: parsed.options.root ?? null,
    base: parsed.options.base ?? null,
    runs: n === null ? null : Number(n),
    from: parsed.options.from ? parsed.options.from.split(',').map((f) => f.trim()).filter(Boolean) : null,
    out: parsed.options.out ?? null,
    post: parsed.options.post ?? (parsed.positionals ?? []).find((a) => /^\d+$/.test(a)) ?? null,
    bodyFile: parsed.options.body ?? null,
    auditor: parsed.options.auditor ?? null,
    dryRun: parsed.flags['dry-run'] === true,
  };
}

if (isMain()) {
  let argv;
  try {
    argv = parseArgv(process.argv.slice(2), ARGV);
  } catch (err) {
    if (!(err instanceof ArgvError)) throw err;
    process.stderr.write(`[${NAME}] ? AD00  CANNOT RUN — ${err.message}\n`);
    process.exit(EXIT.CANNOT_RUN);
  }
  const result = await audit(optionsFrom(argv));
  // THE RULE: 0 or 2, never 1. The body goes to stdout only when it is not
  // already there — `--json` carries it in the object. ONE write for both,
  // because `say` ends the process: an audit body is the largest thing this
  // repository prints, and a second write after it would never happen.
  const body = result.body !== null && result.body !== undefined && argv.flags.json !== true
    && !result.posted && (result.audited?.union ?? null) !== null
    ? `\n${result.body}\n`
    : '';
  say(
    `${render(result, { json: argv.flags.json === true })}\n${body}`,
    result.status === EXIT.CANNOT_RUN ? EXIT.CANNOT_RUN : EXIT.OK,
  );
}
