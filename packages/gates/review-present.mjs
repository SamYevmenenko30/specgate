#!/usr/bin/env node
/**
 * review-present — did somebody who is not the author review the code that is
 * on this branch NOW?
 *
 * The adversarial review does not run in CI. It is non-deterministic, it burns
 * a shared token, and the one source that tried a shallow single pass in CI
 * measured it missing real findings. So a reviewer runs it on their own machine
 * and posts an artifact; this gate is the deterministic half, and it is
 * deliberately the least clever gate here — it certifies that a review exists,
 * never that it was any good.
 *
 * ── Where the artifact lives, and what carries the verdict ────────────────
 *
 * Decided 2026-11-26 (SG-A11), and they are two different things:
 *
 *   the store            a comment on the pull request — where people read it,
 *                        and the repository stays clean
 *   the verdict carrier  a commit status on the head SHA — what branch
 *                        protection reads
 *
 * The status matters because of what it buys: **posting the artifact flips the
 * check green without a new push.** A check run cannot do that. The cost is
 * that this gate exits 0 having written `state=failure` — it did its work — so
 * the job that runs it **must not be named the same as the status context**.
 * Required checks are matched by bare name across both namespaces, so a job by
 * that name puts an always-green twin beside the red status it is meant to
 * block on. Measured in the source repository; the config refuses the
 * same-name case it can see, and the workflow template carries the rest.
 *
 * ── W9: a push must not throw away a review that was right ───────────────
 *
 * The source copy keys the artifact to the head SHA alone, so a fresh review
 * plus one more commit equals no review. Here the artifact carries **what it
 * covered**, file by file, as each file's blob id at the reviewed commit — a
 * content hash git already computed. A push that touches one file leaves the
 * other forty reviewed, and the refusal is a list of files rather than a
 * verdict about a SHA. `coverage: 'head'` restores the old behaviour for an
 * adopter whose existing artifacts have no coverage list.
 *
 * And the coverage claim is CHECKED, not taken: the artifact names the commit
 * it was read at, and if that commit is in the repository every blob id is
 * recomputed from it. A mismatch is a forged or stale artifact, refused by
 * name. An unreachable commit is cannot-verify — never a pass.
 *
 * ── The security invariant, which is not this gate's code ─────────────────
 *
 * MEASURED in the source repository (its review #52, finding 1): the gate must
 * execute from the **base** branch, never from the pull request's head. A
 * default checkout on a `pull_request` event is the merge ref — author-
 * controlled code — and with `statuses: write` in hand, a one-line edit to this
 * file inside the branch would self-certify the author's own head. No code here
 * can enforce that; it lives in the workflow, and `templates/ci/` carries it
 * with the reason attached.
 *
 * Usage: specgate review-present <pr> [--dry-run] [--json] [--base <ref>]
 */

import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXIT, say, loadConfig, ConfigError, parseArgv, ArgvError, VERSION, withVersion,
  fill, parseNdjson, forgeNotes,
  parseMarker, decodeCovers, coverage, claimHolds, parseFindings,
  globMatcher, ruled, hardenFrom, markOf,
} from './_core.mjs';

const NAME = 'review-present';

const MARK = { success: '✓', failure: '✗', 'cannot-run': '?' };

export async function reviewPresent({
  cwd = process.cwd(), configPath = null, root = null, pr = null,
  base = null, dryRun = false,
} = {}) {
  const cannotRun = (message, code = 'RV00') => ({
    status: EXIT.CANNOT_RUN,
    findings: [{ code, level: 'cannot-run', path: null, line: null, message }],
    state: null, artifact: null, notes: [],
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
      'reviewPresent.forge is not set — this gate asks a pull request for its comments and writes '
      + 'a commit status, so it cannot answer from the repository alone. Name a forge '
      + '(`forge: \'github\'`, or an object of your own with prView, comments and setStatus). '
      + 'Unset is CANNOT RUN rather than a pass: this gate certifies that somebody reviewed the '
      + 'code, and nothing may certify that by default.',
    );
  }
  if (pr === null) {
    return cannotRun('no pull request given — usage: specgate review-present <pr>');
  }

  const forge = rp.forge;
  const notes = forgeNotes(forge);

  // ── The forge, three calls ───────────────────────────────────────────────
  const run = (command) => {
    const res = spawnSync(command, {
      cwd: config.root, shell: true, encoding: 'utf8', timeout: 120_000,
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, NO_COLOR: '1', SPECGATE_REVIEW_PRESENT: '1' },
    });
    return {
      status: res.status,
      out: `${res.stdout ?? ''}`,
      err: `${res.stderr ?? ''}`,
      spawnError: res.error ? String(res.error.message) : null,
    };
  };

  let repo = process.env.SPECGATE_REPO ?? null;
  if (repo === null && forge.repo !== null) {
    const r = run(forge.repo);
    if (r.status !== 0) {
      return cannotRun(
        `forge '${forge.id}' could not name this repository — \`${forge.repo}\` exited `
        + `${r.spawnError ?? r.status}: ${(r.err || r.out).trim().split('\n').slice(0, 2).join(' / ')}. `
        + 'The commonest cause is a client that is not authenticated. Set SPECGATE_REPO to skip '
        + 'the lookup.',
      );
    }
    repo = r.out.trim();
  }
  if (repo === null || repo === '') {
    return cannotRun(
      `forge '${forge.id}' declares no \`repo\` command and SPECGATE_REPO is not set, so nothing `
      + 'knows which repository this pull request belongs to.',
    );
  }

  const view = run(fill(forge.prView, { pr, repo }));
  if (view.status !== 0) {
    return cannotRun(
      `forge '${forge.id}' could not read pull request ${pr} — exited `
      + `${view.spawnError ?? view.status}: ${(view.err || view.out).trim().split('\n').slice(0, 2).join(' / ')}`,
    );
  }
  let head;
  let author;
  try {
    const parsed = JSON.parse(view.out);
    head = String(parsed.head ?? '');
    author = String(parsed.author ?? '');
  } catch (err) {
    return cannotRun(
      `forge '${forge.id}' promises one JSON object with {head, author} from its prView command `
      + `and produced something else (${err.message}). That shape IS the adapter's contract: a `
      + 'forge that is not GitHub writes a command that prints it.',
    );
  }
  if (!/^[0-9a-f]{7,40}$/.test(head)) {
    return cannotRun(`the forge reported a head of ${JSON.stringify(head)}, which is not a commit id`);
  }

  const listed = run(fill(forge.comments, { pr, repo }));
  if (listed.status !== 0) {
    return cannotRun(
      `forge '${forge.id}' could not list the comments on ${pr} — exited `
      + `${listed.spawnError ?? listed.status}: ${(listed.err || listed.out).trim().split('\n').slice(0, 2).join(' / ')}`,
    );
  }
  const { rows, unreadable } = parseNdjson(listed.out);
  if (unreadable > 0) {
    notes.push(
      `${unreadable} line(s) of the comment list were not JSON and were skipped. The comments `
      + 'command promises NDJSON — one object per line — because `--paginate` on its own '
      + 'concatenates page arrays, which breaks on page two of a long thread.',
    );
  }

  // ── The artifact ─────────────────────────────────────────────────────────
  //
  // Anchored at the start of the body, so a discussion comment QUOTING an
  // artifact is inert — measured in the source repository as its own finding.
  //
  // AND the head filter applies in `head` mode ONLY, which is the defect a
  // probe caught in the first version of this gate: keeping the SHA match while
  // ALSO carrying a coverage list means the artifact is thrown out before
  // coverage is ever computed — so W9 stays exactly as broken as before, with
  // more code. Under `files` the question is not "which commit did you name"
  // but "which of these files have you read", and an artifact from three
  // pushes ago that still covers every changed file is a review that still
  // stands. The commit it names is used to CHECK its claim, not to admit it.
  const candidates = [];
  for (const row of rows) {
    const fields = parseMarker(row.body, { name: rp.marker });
    if (fields === null) continue;
    const login = String(row.login ?? '');
    if (rp.coverage === 'head'
      && !head.startsWith(fields.head) && !fields.head.startsWith(head)) continue;
    candidates.push({ fields, login, body: String(row.body ?? '') });
  }

  const byOther = candidates.filter((c) => !rp.requireNonAuthor || c.login !== author);
  const selfOnly = candidates.length > 0 && byOther.length === 0;

  if (byOther.length === 0) {
    const why = selfOnly
      ? `the only artifact for head ${head.slice(0, 7)} was posted by @${author}, who is the `
        + 'pull request author. A self-review is the thing this gate exists to refuse.'
      : `no review artifact${rp.coverage === 'head' ? ` for head ${head.slice(0, 7)}` : ''}`
        + (candidates.length === 0 && rows.length > 0
          ? ` — ${rows.length} comment(s) on this pull request and none of them opens with a `
            + `\`${rp.marker}\` marker${rp.coverage === 'head' ? ' naming that commit' : ''}`
          : '');
    return await finish({
      state: 'failure',
      description: selfOnly
        ? `self-review only for ${head.slice(0, 7)} — a non-author must review it`
        : `no review for head ${head.slice(0, 7)}`,
      findings: [{
        code: selfOnly ? 'RV02' : 'RV01',
        level: 'fail', path: null, line: null,
        message: `${why}\n         Post one with \`specgate review-post ${pr}\` after reviewing, `
          + 'from an account that is not the author.',
      }],
      artifact: null, head, author, repo, notes, rp, forge, run, dryRun, config,
    });
  }

  // The newest one wins: a reviewer who posts twice meant the second.
  const artifact = byOther[byOther.length - 1];
  const findings = [];

  // ── Coverage, which is W9's answer ───────────────────────────────────────
  let cover = null;
  let claim = null;
  if (rp.coverage === 'files') {
    const exempt = globMatcher(rp.coverageExempt);
    const listed = changedFiles(config.root, base, head);
    const changed = listed === null ? null : listed.filter((p) => !exempt(p));
    if (changed === null) {
      findings.push({
        code: 'RV00', level: 'cannot-run', path: null, line: null,
        message: 'the files this branch changed could not be listed, so coverage could not be '
          + 'computed. A shallow clone is the usual cause: this gate needs the merge base.',
      });
    } else {
      const atHead = blobIds(config.root, head, changed);
      const covers = decodeCovers(artifact.fields.covers ?? '');
      if (covers.length === 0) {
        findings.push({
          code: 'RV04', level: 'fail', path: null, line: null,
          message: `the artifact from @${artifact.login} carries no coverage list, and `
            + "`reviewPresent.coverage` is 'files'.\n         An artifact without one cannot say "
            + 'which files it read, so a later push cannot be told from a review that never '
            + 'looked. Re-post with `specgate review-post`, or set coverage to \'head\' to accept '
            + 'the weaker check (weak spot W9).',
        });
      } else {
        cover = coverage(covers, atHead);
        claim = claimHolds(covers, blobIdsOrNull(config.root, artifact.fields.head, covers.map((c) => c.path)));
        if (claim.ok === false) {
          findings.push({
            code: 'RV05', level: 'fail', path: null, line: null,
            message: `the artifact claims content for ${claim.forged.length} file(s) that the commit `
              + `it names does not have:\n         `
              + claim.forged.slice(0, 5).map((f) => `${f.path} — claimed ${f.claimed.slice(0, 10)}, `
                + `actually ${f.actual === null ? 'absent' : f.actual.slice(0, 10)}`).join('\n         ')
              + '\n         The coverage list is written by a tool, so this is either a forged '
              + 'artifact or one edited by hand. Either way it certifies nothing.',
          });
        } else if (claim.ok === null) {
          findings.push({
            code: 'RV00', level: 'cannot-run', path: null, line: null, message: claim.why,
          });
        }
        if (!cover.complete && claim.ok !== false) {
          findings.push({
            code: 'RV03', level: 'fail', path: null, line: null,
            message: `${cover.covered.length} of ${cover.covered.length + cover.uncovered.length} `
              + `changed file(s) are covered by @${artifact.login}'s review; `
              + `${cover.uncovered.length} are not:\n         `
              + [
                ...cover.changed.map((p) => `${p} — reviewed, then changed`),
                ...cover.missing.map((p) => `${p} — never reviewed`),
              ].slice(0, 8).join('\n         ')
              + `\n         Review the delta and post again. The rest of the review still `
              + 'stands — that is the point of a per-file coverage list.',
          });
        }
      }
    }
  }

  const fnd = parseFindings(artifact.body, { severities: rp.severities });
  // Graded BEFORE `bad` is read: the state this gate writes to a commit is a
  // statement about failures, and a note is not one.
  const graded = ruled(findings, hardenFrom(config));
  const bad = graded.some((f) => f.level === 'fail');
  const cannot = findings.some((f) => f.level === 'cannot-run');

  return await finish({
    state: cannot ? null : bad ? 'failure' : 'success',
    description: bad
      ? (cover && !cover.complete
        ? `${cover.uncovered.length} file(s) not covered by the review of ${head.slice(0, 7)}`
        : `the review of ${head.slice(0, 7)} does not certify this head`)
      : `reviewed for ${head.slice(0, 7)} by @${artifact.login}`
        + (fnd === null ? '' : ` — ${fnd.total} finding(s)`),
    findings: graded, artifact, head, author, repo, notes, rp, forge, run, dryRun, config,
    cover, claim, fnd,
  });
}

/**
 * Write the status, and report. Split out because every exit from the gate
 * goes through it: the one thing worse than a wrong verdict here is a verdict
 * the forge never heard about.
 */
async function finish(ctx) {
  const {
    state, description, findings, artifact, head, author, repo, notes, rp, forge, run, dryRun,
    cover = null, claim = null, fnd = null,
  } = ctx;
  const cut = description.length > rp.descriptionLimit
    ? `${description.slice(0, rp.descriptionLimit - 1)}…`
    : description;

  let wrote = null;
  if (state !== null && !dryRun) {
    const res = run(fill(forge.setStatus, {
      sha: head, state, context: rp.context, description: cut,
    }));
    wrote = res.status === 0;
    if (!wrote) {
      // The commonest cause, and it is not a defect in the gate: a
      // `pull_request` run opened by a bot or from a fork gets a read-only
      // token whatever the workflow's `permissions:` block says. The gate still
      // holds — no status written means the required check stays pending, and
      // the reviewer's artifact re-runs this through the comment event, which
      // does have a writable token.
      findings.push({
        code: 'RV06', level: 'cannot-run', path: null, line: null,
        message: `the verdict was computed and the commit status could not be written on `
          + `${head.slice(0, 7)} — \`${forge.id}\` exited ${res.spawnError ?? res.status}: `
          + `${(res.err || res.out).trim().split('\n').slice(0, 2).join(' / ')}\n         `
          + 'If this run was opened by a bot or from a fork, its token is read-only whatever the '
          + 'workflow grants, and the status has to come from the comment-event run. The gate '
          + 'still holds: no status means the required check stays pending, which is not a pass.',
      });
    }
  }

  const cannot = findings.some((f) => f.level === 'cannot-run');
  return {
    status: cannot ? EXIT.CANNOT_RUN : state === 'success' ? EXIT.OK : EXIT.FAIL,
    findings, state, description: cut, wrote, dryRun,
    artifact: artifact === null ? null : {
      reviewer: artifact.login,
      head: artifact.fields.head,
      model: artifact.fields.model ?? null,
      effort: artifact.fields.effort ?? null,
    },
    head, author, repo, context: rp.context, coverage: cover, claim, findingsTable: fnd,
    notes,
  };
}

/** The paths this branch changed, or `null` when the merge base is out of
 *  reach. `--diff-filter=d` drops deletions: a file the branch removed is not
 *  something a review can cover. */
function changedFiles(root, base, head) {
  const git = (...args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const ref = base ?? 'origin/HEAD';
  const mb = git('merge-base', ref, head);
  if (mb.status !== 0) {
    const fallback = git('merge-base', 'HEAD', head);
    if (fallback.status !== 0) return null;
    mb.stdout = fallback.stdout;
  }
  const res = git('diff', '--name-only', '--diff-filter=d', `${mb.stdout.trim()}..${head}`);
  if (res.status !== 0) return null;
  return res.stdout.split('\n').map((l) => l.trim()).filter(Boolean);
}

/** `{path: blobId}` at one revision, in one git call. The blob id IS the
 *  content hash, and git has already computed it — this invents no hashing and
 *  reads no file. */
function blobIds(root, rev, paths) {
  const out = {};
  if (paths.length === 0) return out;
  const res = spawnSync('git', ['-C', root, 'ls-tree', '-r', rev, '--', ...paths], {
    encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  });
  if (res.status !== 0) return out;
  for (const line of res.stdout.split('\n')) {
    const tab = line.indexOf('\t');
    if (tab < 0) continue;
    const bits = line.slice(0, tab).split(/\s+/);
    if (bits[1] !== 'blob') continue;
    out[line.slice(tab + 1)] = bits[2];
  }
  return out;
}

/** The same, or `null` when the revision is not in this repository — which is
 *  the difference between "the claim is false" and "nothing checked it". */
function blobIdsOrNull(root, rev, paths) {
  const known = spawnSync('git', ['-C', root, 'cat-file', '-e', `${rev}^{commit}`], { encoding: 'utf8' });
  if (known.status !== 0) return null;
  return blobIds(root, rev, paths);
}

export function render(result, { json = false } = {}) {
  if (json) return JSON.stringify({ ...result, version: VERSION }, null, 2);
  const out = [];
  if (result.findings[0]?.code === 'RV00' && result.state === null && result.head === undefined) {
    out.push(`[${NAME}] ✗ RV00  CANNOT RUN — ${result.findings[0].message}`);
    return withVersion(out);
  }
  if (result.state !== null) {
    out.push(
      `[${NAME}] ${MARK[result.state]} ${result.state}: ${result.description}`
      + (result.dryRun ? '  (--dry-run, no status written)' : ''),
    );
  }
  if (result.artifact !== null) {
    out.push(
      `[${NAME}]   artifact by @${result.artifact.reviewer} for ${result.artifact.head.slice(0, 7)}`
      + (result.artifact.model ? `, model ${result.artifact.model}` : '')
      + (result.findingsTable ? ` — ${Object.entries(result.findingsTable.counts)
        .filter(([, n]) => n > 0).map(([s, n]) => `${n} ${s}`).join(', ') || 'no findings'}` : ''),
    );
  }
  if (result.coverage !== null && result.coverage !== undefined) {
    out.push(
      `[${NAME}]   coverage: ${result.coverage.covered.length} covered, `
      + `${result.coverage.changed.length} changed since the review, `
      + `${result.coverage.missing.length} never reviewed`,
    );
  }
  for (const f of result.findings) {
    out.push(`[${NAME}] ${f.level === 'cannot-run' ? '?' : '✗'} ${f.code}  ${f.message}`);
  }
  for (const n of result.notes ?? []) out.push(`[${NAME}]   note: ${n}`);
  if (result.wrote === false) {
    out.push(`[${NAME}]   the status was NOT written, so the required check stays pending — not a pass`);
  }
  out.push(
    `[${NAME}] ${result.status === EXIT.OK ? '✓' : result.status === EXIT.FAIL ? '✗' : '?'} `
    + `${result.context} on ${String(result.head ?? '').slice(0, 7)}`
    + (result.status === EXIT.OK
      ? ' — a non-author reviewed the code on this branch. This gate does not judge the review.'
      : ''),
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

export const ARGV = { flags: ['json', 'dry-run'], options: ['config', 'root', 'base'] };

export function optionsFrom(parsed) {
  return {
    configPath: parsed.options.config ?? null,
    root: parsed.options.root ?? null,
    base: parsed.options.base ?? null,
    dryRun: parsed.flags['dry-run'] === true,
    pr: (parsed.positionals ?? []).find((a) => /^\d+$/.test(a)) ?? null,
  };
}

if (isMain()) {
  let argv;
  try {
    argv = parseArgv(process.argv.slice(2), ARGV);
  } catch (err) {
    if (!(err instanceof ArgvError)) throw err;
    process.stderr.write(`[${NAME}] ✗ RV00  CANNOT RUN — ${err.message}\n`);
    process.exit(EXIT.CANNOT_RUN);
  }
  const result = await reviewPresent(optionsFrom(argv));
  say(`${render(result, { json: argv.flags.json === true })}\n`, result.status);
}
