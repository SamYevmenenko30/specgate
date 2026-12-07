#!/usr/bin/env node
/**
 * review-post — put a review on a pull request, in the shape the gate reads.
 *
 * NOT a gate. It judges nothing and refuses nothing about the code; it is the
 * writer that makes `review-present` answerable, and it lives beside that gate
 * because it shares its forge, its marker and its coverage arithmetic. A
 * package of its own, for one command, would be ceremony.
 *
 * A reviewer runs the review on their own machine (the `review` skill), then
 * posts the result here. What this adds to "paste your findings in a comment"
 * is the part a gate can check: the commit the review was read at, the
 * reviewer, and **the content hash of every file it covered**.
 *
 * ── The one place this disagrees with the source, on purpose ──────────────
 *
 * The source poster REFUSES to post when the head moved mid-review (its own
 * review's finding 3): certifying the new head would bind the artifact to code
 * the reviewer never opened, so it told them to review the delta and post
 * again. That was right, because an artifact there could only name a SHA.
 *
 * With a per-file coverage list it is no longer right, and the remedy inverts:
 * **post what you actually read.** The artifact names the commit you read, the
 * files you read, and their content — and the gate then names exactly which
 * files the later push left uncovered. A reviewer who read 40 of 41 files gets
 * credit for 40 instead of being sent back to the start. Refusing the post
 * would now throw away true information to protect against a claim the
 * artifact no longer makes.
 *
 * So: a moved head is a NOTE here, not a refusal, and the gate does the
 * arithmetic. That is the same change of answer W9's fix forces everywhere —
 * stop asking "is this review current?" and start asking "what of it still
 * holds?".
 *
 * Usage:
 *   specgate review-post <pr> [--head <sha>] [--findings FILE] [--verdict text]
 *                             [--model m] [--effort e] [--reviewer login]
 *                             [--base <ref>] [--dry-run]
 *   Findings come from --findings or stdin.
 */

import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXIT, say, loadConfig, ConfigError, parseArgv, ArgvError, VERSION, withVersion,
  fill, marker, encodeCovers, forgeNotes,
} from './_core.mjs';

const NAME = 'review-post';

export async function reviewPost({
  cwd = process.cwd(), configPath = null, root = null, pr = null, base = null,
  reviewedHead = null, reviewer = null, findings = null, verdict = null,
  model = null, effort = null, covers = null, dryRun = false,
} = {}) {
  const cannotRun = (message) => ({
    status: EXIT.CANNOT_RUN,
    findings: [{ code: 'RP00', level: 'cannot-run', path: null, line: null, message }],
    posted: false, body: null, notes: [],
  });

  let config;
  try {
    config = await loadConfig({ startDir: cwd, path: configPath });
  } catch (err) {
    if (err instanceof ConfigError) return cannotRun(err.message);
    throw err;
  }
  if (root !== null) config = { ...config, root: resolve(cwd, root) };
  const rp = config.reviewPresent;

  if (rp.forge === null) {
    return cannotRun(
      'reviewPresent.forge is not set, so there is nowhere to post. Name a forge — the same one '
      + 'the gate reads.',
    );
  }
  const forge = rp.forge;
  if (forge.postComment === null) {
    return cannotRun(
      `forge '${forge.id}' declares no \`postComment\`, so it can judge a review and not post one. `
      + 'Add the command your client uses to comment on a pull request; the body arrives on its '
      + 'stdin.',
    );
  }
  if (pr === null) return cannotRun('no pull request given — usage: specgate review-post <pr>');
  if (findings === null || findings.trim() === '') {
    return cannotRun(
      'no findings. Pass --findings FILE or pipe them in. An artifact with nothing in it certifies '
      + 'that somebody ran a command, which is not what this gate is for.',
    );
  }

  const notes = forgeNotes(forge);
  const run = (command, input = null) => {
    const res = spawnSync(command, {
      cwd: config.root, shell: true, encoding: 'utf8', timeout: 120_000,
      maxBuffer: 64 * 1024 * 1024,
      ...(input === null ? {} : { input }),
      env: { ...process.env, NO_COLOR: '1', SPECGATE_REVIEW_POST: '1' },
    });
    return {
      status: res.status, out: `${res.stdout ?? ''}`, err: `${res.stderr ?? ''}`,
      spawnError: res.error ? String(res.error.message) : null,
    };
  };

  let repo = process.env.SPECGATE_REPO ?? null;
  if (repo === null && forge.repo !== null) {
    const r = run(forge.repo);
    if (r.status !== 0) return cannotRun(`forge '${forge.id}' could not name this repository: ${(r.err || r.out).trim()}`);
    repo = r.out.trim();
  }
  if (repo === null || repo === '') return cannotRun('nothing knows which repository this is — set SPECGATE_REPO');

  const view = run(fill(forge.prView, { pr, repo }));
  if (view.status !== 0) return cannotRun(`forge '${forge.id}' could not read pull request ${pr}: ${(view.err || view.out).trim()}`);
  let currentHead;
  try {
    currentHead = String(JSON.parse(view.out).head ?? '');
  } catch (err) {
    return cannotRun(`forge '${forge.id}' promises {head, author} from prView and printed something else: ${err.message}`);
  }

  // The commit the reviewer actually read. Defaults to the head, and when it
  // differs the artifact says so rather than being refused — see the header.
  const reviewed = reviewedHead ?? currentHead;
  const git = (...args) => spawnSync('git', ['-C', config.root, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (git('cat-file', '-e', `${reviewed}^{commit}`).status !== 0) {
    return cannotRun(
      `the commit you say you reviewed (${reviewed.slice(0, 12)}) is not in this checkout, so its `
      + 'coverage cannot be computed. Fetch it first — an artifact whose hashes nobody can '
      + 'recompute is a claim rather than a record.',
    );
  }
  if (!currentHead.startsWith(reviewed) && !reviewed.startsWith(currentHead)) {
    notes.push(
      `the pull request's head is ${currentHead.slice(0, 7)} and you reviewed `
      + `${reviewed.slice(0, 7)}. The artifact names what you read, which is the honest thing to `
      + 'post — the gate will say which files the later push left uncovered, and the rest of this '
      + 'review still counts.',
    );
  }

  // What the review covered: the files the branch had changed as of the commit
  // that was read. `--covers` overrides, for a reviewer who read part of it.
  let paths = covers;
  if (paths === null) {
    const ref = base ?? 'origin/HEAD';
    let mb = git('merge-base', ref, reviewed);
    if (mb.status !== 0) mb = git('merge-base', 'main', reviewed);
    if (mb.status !== 0) {
      return cannotRun(
        'the merge base could not be found, so the files this branch changed are unknown. Pass '
        + '--base <ref>, or --covers to list what you read.',
      );
    }
    const diff = git('diff', '--name-only', '--diff-filter=d', `${mb.stdout.trim()}..${reviewed}`);
    if (diff.status !== 0) return cannotRun('the branch\'s changed files could not be listed');
    paths = diff.stdout.split('\n').map((l) => l.trim()).filter(Boolean);
  }
  if (paths.length === 0) {
    return cannotRun(
      'this branch changes no file as of the commit you reviewed, so there is nothing to certify.',
    );
  }

  const tree = git('ls-tree', '-r', reviewed, '--', ...paths);
  if (tree.status !== 0) return cannotRun(`the content hashes could not be read at ${reviewed.slice(0, 12)}`);
  const files = [];
  for (const line of tree.stdout.split('\n')) {
    const tab = line.indexOf('\t');
    if (tab < 0) continue;
    const bits = line.slice(0, tab).split(/\s+/);
    if (bits[1] === 'blob') files.push({ path: line.slice(tab + 1), blob: bits[2] });
  }
  if (files.length === 0) return cannotRun('none of those paths is a file at that commit');

  let who = reviewer;
  if (who === null && forge.whoami !== null) {
    const r = run(forge.whoami);
    if (r.status === 0) who = r.out.trim();
  }
  if (who === null || who === '') {
    return cannotRun(
      `forge '${forge.id}' could not say who you are and --reviewer was not given. The gate `
      + 'refuses an artifact by the pull request author, so it has to know whose review this is.',
    );
  }

  const body = `${marker({
    head: reviewed, reviewer: who, model: model ?? '?', effort: effort ?? '?',
    covers: encodeCovers(files),
  })}
## Review — \`${reviewed.slice(0, 7)}\`

**Reviewer:** @${who} · **Model:** ${model ?? '?'} · **Effort:** ${effort ?? '?'}
**Verdict:** ${verdict ?? 'see findings'}
**Covered:** ${files.length} file(s) at \`${reviewed.slice(0, 7)}\`

${findings.trim()}

<sub>Posted by \`specgate review-post\`. The model and effort are self-reported: this process rests
on the reviewer's accountability, not on proof. What IS checked is the coverage above — every file
is named with its content hash at \`${reviewed.slice(0, 7)}\`, and a later push invalidates only the
files it actually touched.</sub>`;

  if (dryRun) {
    return { status: EXIT.OK, findings: [], posted: false, body, files, reviewed, currentHead, who, notes };
  }
  const posted = run(fill(forge.postComment, { pr, repo }), body);
  if (posted.status !== 0) {
    return {
      status: EXIT.CANNOT_RUN,
      findings: [{
        code: 'RP01', level: 'cannot-run', path: null, line: null,
        message: `forge '${forge.id}' would not accept the comment — exited `
          + `${posted.spawnError ?? posted.status}: ${(posted.err || posted.out).trim().split('\n').slice(0, 3).join(' / ')}`,
      }],
      posted: false, body, files, reviewed, currentHead, who, notes,
    };
  }
  return { status: EXIT.OK, findings: [], posted: true, body, files, reviewed, currentHead, who, notes };
}

export function render(result, { json = false } = {}) {
  if (json) return JSON.stringify({ ...result, version: VERSION }, null, 2);
  const out = [];
  for (const f of result.findings) {
    out.push(`[${NAME}] ${f.level === 'cannot-run' ? '✗' : '✗'} ${f.code}  ${f.message}`);
  }
  for (const n of result.notes ?? []) out.push(`[${NAME}]   note: ${n}`);
  if (result.files !== undefined) {
    out.push(
      `[${NAME}] ${result.posted ? '✓' : '·'} ${result.posted ? 'posted' : 'not posted'} — `
      + `${result.files.length} file(s) covered at ${result.reviewed.slice(0, 7)} as @${result.who}`
      + (result.posted ? '. The review-present gate re-evaluates on the comment.' : ''),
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
  options: ['config', 'root', 'base', 'head', 'findings', 'verdict', 'model', 'effort', 'reviewer', 'covers'],
};

export function optionsFrom(parsed) {
  const file = parsed.options.findings ?? null;
  let findings = null;
  if (file !== null) findings = readFileSync(file, 'utf8');
  else if (!process.stdin.isTTY) {
    // Reading fd 0 from a terminal blocks for ever with no output, so the
    // command would look hung rather than misused. Only read it when something
    // is piped.
    try {
      findings = readFileSync(0, 'utf8');
    } catch {
      findings = null;
    }
  }
  return {
    configPath: parsed.options.config ?? null,
    root: parsed.options.root ?? null,
    base: parsed.options.base ?? null,
    reviewedHead: parsed.options.head ?? null,
    reviewer: parsed.options.reviewer ?? null,
    model: parsed.options.model ?? null,
    effort: parsed.options.effort ?? null,
    verdict: parsed.options.verdict ?? null,
    covers: parsed.options.covers ? parsed.options.covers.split(',').map((x) => x.trim()).filter(Boolean) : null,
    dryRun: parsed.flags['dry-run'] === true,
    findings,
    pr: (parsed.positionals ?? []).find((a) => /^\d+$/.test(a)) ?? null,
  };
}

if (isMain()) {
  let argv;
  try {
    argv = parseArgv(process.argv.slice(2), ARGV);
  } catch (err) {
    if (!(err instanceof ArgvError)) throw err;
    process.stderr.write(`[${NAME}] ✗ RP00  CANNOT RUN — ${err.message}\n`);
    process.exit(EXIT.CANNOT_RUN);
  }
  const result = await reviewPost(optionsFrom(argv));
  say(`${render(result, { json: argv.flags.json === true })}\n`, result.status);
}
