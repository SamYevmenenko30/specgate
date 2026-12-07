#!/usr/bin/env node
/**
 * audit-present — the prose audit was answered, not just run.
 *
 * This is the gate half of W7, and the fourth measurement is the one it exists
 * for: **on a commit with three real contradictions the CI check was green**,
 * because all it asserted was that the audit had run. An advisory nobody
 * answered is worse than no advisory, because it looks like diligence.
 *
 * So the question here is not "did the model find anything" — this gate cannot
 * judge a finding and does not try. It is:
 *
 *   1. is there an audit artifact for this branch at all                 AU01
 *   2. does it cover the prose this branch changed                       AU03
 *   3. does its coverage claim hold at the commit it names               AU04
 *   4. does every finding still standing carry a human decision          AU02
 *   5. does the count it states match the findings it lists              AU05
 *   6. was it sampled as many times as this repository requires          AU06
 *
 * ── "Still standing", which is the one rule that is not bookkeeping ──────
 *
 * Every finding quotes a sentence. The gate looks that quote up in the file **at
 * the head**, and a finding whose quoted prose is gone is **moot**: the sentence
 * it was about no longer exists, so it needs no decision. That is how an
 * artifact survives the push that fixes what it found — the author edits the
 * prose, the finding lapses, and the rest of the audit still counts. The same
 * shape as the review's per-file coverage (W9), applied to the thing a prose
 * finding is actually about.
 *
 * It also means this gate re-derives a finding's location instead of believing
 * it, which is W7's third measurement: a correct finding at the wrong file and
 * line.
 *
 * ── Where it differs from `review-present`, deliberately ─────────────────
 *
 * **The author may post it.** A review by the author is the thing that gate
 * exists to refuse; an audit by the author is the normal case, because the
 * audit is a tool the author runs on their own branch before asking anybody to
 * read it. The person who has to answer a finding is the person who wrote the
 * prose. So there is no `requireNonAuthor` here, and that is not an oversight.
 *
 * ── `--artifact FILE` is a local check, not a store ───────────────────────
 *
 * The store is a pull request comment (SG-A11's decision) and the verdict is a
 * commit status. `--artifact` reads a file instead, so an author can ask "would
 * this pass?" before posting — and with it **no status is written and the
 * output says so**, because a file in somebody's checkout is not something CI
 * can find. A repository that pointed its CI at a committed artifact file would
 * be rebuilding the store that decision rejected, and it would get a verdict
 * that branch protection never sees.
 *
 * Usage: specgate audit-present <pr> [--base <ref>] [--artifact FILE] [--dry-run]
 */

import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXIT, say, loadConfig, ConfigError, parseArgv, ArgvError, VERSION, withVersion,
  fill, parseNdjson, forgeNotes, parseMarker, decodeCovers, coverage, claimHolds,
  auditDecisions, verifyQuote, shortSha, globMatcher, blobReader, blobIds,
  ruled, hardenFrom, markOf,
} from './_core.mjs';

const NAME = 'audit-present';

const MARK = { success: '✓', failure: '✗', 'cannot-run': '?' };

export async function auditPresent({
  cwd = process.cwd(), configPath = null, root = null, pr = null,
  base = null, artifactFile = null, dryRun = false,
} = {}) {
  const cannotRun = (message, code = 'AU00') => ({
    status: EXIT.CANNOT_RUN,
    findings: [{ code, level: 'cannot-run', path: null, line: null, message }],
    state: null, artifact: null, notes: [], local: artifactFile !== null,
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
  const notes = [];
  const git = (...args) => spawnSync('git', ['-C', config.root, ...args], {
    encoding: 'utf8', maxBuffer: 256 * 1024 * 1024,
  });

  // ── The artifact, from a file or from the pull request ───────────────────
  let body = null;
  let posted = null;
  let head = null;
  let author = null;
  let repo = null;
  let forge = null;

  // Defined once, for both paths. It used to live in the `else` branch, which
  // made the `!local` guard on writing the status DEAD CODE — the status was
  // unwritable only because `forge` and `run` happened to be null in the local
  // path. A mutation deleting `!local` changed nothing, which is how the
  // redundancy was found. Now the guard is the mechanism, and the mutation
  // writes a status a probe sees.
  const run = (command) => {
    const res = spawnSync(command, {
      cwd: config.root, shell: true, encoding: 'utf8', timeout: 120_000,
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, NO_COLOR: '1', SPECGATE_AUDIT_PRESENT: '1' },
    });
    return {
      status: res.status, out: `${res.stdout ?? ''}`, err: `${res.stderr ?? ''}`,
      spawnError: res.error ? String(res.error.message) : null,
    };
  };

  if (artifactFile !== null) {
    try {
      body = readFileSync(resolve(config.root, artifactFile), 'utf8');
    } catch (err) {
      return cannotRun(`--artifact ${artifactFile} could not be read: ${err.message}`);
    }
    const headRes = git('rev-parse', 'HEAD');
    if (headRes.status !== 0) return cannotRun('this is not a git repository');
    head = headRes.stdout.trim();
    forge = cfg.forge;
    notes.push(
      'read from a FILE, so no commit status is written and this verdict is not the one branch '
      + 'protection reads. The store is a pull request comment; this is the local rehearsal of '
      + 'the same arithmetic.',
    );
  } else {
    forge = cfg.forge;
    if (forge === null) {
      return cannotRun(
        'audit.forge is not set and neither is reviewPresent.forge, so there is no pull request to '
        + 'read the artifact from. Name a forge, or pass --artifact FILE to rehearse the check '
        + 'locally. Unset is CANNOT RUN rather than a pass: this gate certifies that somebody '
        + 'answered the audit, and nothing may certify that by default.',
      );
    }
    if (pr === null) return cannotRun('no pull request given — usage: specgate audit-present <pr>');
    notes.push(...forgeNotes(forge));
    repo = process.env.SPECGATE_REPO ?? null;
    if (repo === null && forge.repo !== null) {
      const r = run(forge.repo);
      if (r.status !== 0) {
        return cannotRun(
          `forge '${forge.id}' could not name this repository — \`${forge.repo}\` exited `
          + `${r.spawnError ?? r.status}. The commonest cause is a client that is not `
          + 'authenticated. Set SPECGATE_REPO to skip the lookup.',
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
        + `${view.spawnError ?? view.status}: ${(view.err || view.out).trim().split('\n')[0]}`,
      );
    }
    try {
      const parsed = JSON.parse(view.out);
      head = String(parsed.head ?? '');
      author = String(parsed.author ?? '');
    } catch (err) {
      return cannotRun(
        `forge '${forge.id}' promises one JSON object with {head, author} from its prView command `
        + `and produced something else (${err.message}). That shape IS the adapter's contract.`,
      );
    }
    if (!/^[0-9a-f]{7,40}$/.test(head)) {
      return cannotRun(`the forge reported a head of ${JSON.stringify(head)}, which is not a commit id`);
    }
    const listed = run(fill(forge.comments, { pr, repo }));
    if (listed.status !== 0) {
      return cannotRun(
        `forge '${forge.id}' could not list the comments on ${pr} — exited `
        + `${listed.spawnError ?? listed.status}: ${(listed.err || listed.out).trim().split('\n')[0]}`,
      );
    }
    const { rows, unreadable } = parseNdjson(listed.out);
    if (unreadable > 0) {
      notes.push(
        `${unreadable} line(s) of the comment list were not JSON and were skipped — the comments `
        + 'command promises NDJSON, one object per line.',
      );
    }
    const candidates = rows
      .map((row) => ({
        fields: parseMarker(row.body, { name: cfg.marker, require: ['head', 'auditor'] }),
        login: String(row.login ?? ''),
        body: String(row.body ?? ''),
      }))
      .filter((c) => c.fields !== null);
    if (candidates.length === 0) {
      return await finish({
        state: 'failure',
        description: `no prose audit for ${shortSha(head)}`,
        findings: [{
          code: 'AU01', level: 'fail', path: null, line: null,
          message: `no audit artifact on this pull request`
            + (rows.length > 0
              ? ` — ${rows.length} comment(s), none of them opening with a \`${cfg.marker}\` marker`
              : '')
            + `.\n         Run \`specgate audit --base <ref> --out audit.md\`, answer each finding, `
            + `then \`specgate audit --post ${pr} --body audit.md\`. The audit is advisory; THIS `
            + 'gate is about whether anybody answered it.',
        }],
        artifact: null, head, author, repo, notes, cfg, forge, run, dryRun, config, local: false,
      });
    }
    // The newest wins: an author who posts twice meant the second.
    posted = candidates[candidates.length - 1];
    body = posted.body;
  }

  const fields = parseMarker(body, { name: cfg.marker, require: ['head', 'auditor'] });
  if (fields === null) {
    return cannotRun(
      `that artifact does not open with a \`${cfg.marker}\` marker naming a head and an auditor, `
      + 'so there is nothing to check it against. The marker is the first line of what '
      + '`specgate audit` writes; a copy with the first line removed certifies nothing.',
      'AU01',
    );
  }
  const auditor = fields.auditor;
  const findings = [];

  // ── Was it sampled at all ───────────────────────────────────────────────
  const ran = Number(fields.runs ?? '0');
  if (!Number.isFinite(ran) || ran < cfg.runs) {
    findings.push({
      code: 'AU06', level: 'fail', path: null, line: null,
      message: `the artifact was produced by ${Number.isFinite(ran) ? ran : 'an unknown number of'} `
        + `run(s) and this repository requires ${cfg.runs}.\n         One sample of a sampler is `
        + 'not a measurement: the recorded case is 5 findings and 8 findings with zero overlap on '
        + 'one tree. Re-run the audit, or set `audit.runs` to what you actually want.',
    });
  }

  // ── Coverage: the prose this branch changed ─────────────────────────────
  const changed = changedProse(git, base ?? cfg.base, head, cfg);
  let cover = null;
  let claim = null;
  const covers = decodeCovers(fields.covers ?? '');
  if (changed === null) {
    findings.push({
      code: 'AU00', level: 'cannot-run', path: null, line: null,
      message: 'the prose files this branch changed could not be listed, so coverage could not be '
        + 'computed. A shallow clone is the usual cause: this gate needs the merge base.',
    });
  } else if (covers.length === 0) {
    findings.push({
      code: 'AU03', level: 'fail', path: null, line: null,
      message: 'the artifact carries no coverage list, so it cannot say which prose it read. '
        + 'Re-post one written by `specgate audit`.',
    });
  } else {
    cover = coverage(covers, blobIds(config.root, head, changed));
    const reachable = git('cat-file', '-e', `${fields.head}^{commit}`).status === 0;
    claim = claimHolds(
      covers,
      // `null` and not an empty set: "the commit is not here" is cannot-verify,
      // and an empty set would make every claim false instead.
      reachable ? blobIds(config.root, fields.head, covers.map((c) => c.path)) : null,
    );
    if (claim.ok === false) {
      findings.push({
        code: 'AU04', level: 'fail', path: null, line: null,
        message: `the artifact claims content for ${claim.forged.length} file(s) that the commit it `
          + `names does not have:\n         `
          + claim.forged.slice(0, 5).map((f) => `${f.path} — claimed ${f.claimed.slice(0, 10)}, `
            + `actually ${f.actual === null ? 'absent' : f.actual.slice(0, 10)}`).join('\n         ')
          + '\n         That list is written by a tool, so this artifact was forged or edited by '
          + 'hand. Either way it records nothing.',
      });
    } else if (claim.ok === null) {
      findings.push({ code: 'AU00', level: 'cannot-run', path: null, line: null, message: claim.why });
    }
    if (!cover.complete && claim.ok !== false) {
      findings.push({
        code: 'AU03', level: 'fail', path: null, line: null,
        message: `${cover.uncovered.length} prose file(s) this branch changed are not covered by `
          + `the audit:\n         `
          + [
            ...cover.changed.map((p) => `${p} — audited, then changed`),
            ...cover.missing.map((p) => `${p} — never audited`),
          ].slice(0, 8).join('\n         ')
          + '\n         Re-run the audit. What it already covered still counts — that is what the '
          + 'per-file list is for.',
      });
    }
  }

  // ── The findings, and whether a person answered them ────────────────────
  const decisions = auditDecisions(body);
  const stated = Number(fields.findings ?? 'NaN');
  if (Number.isFinite(stated) && stated !== decisions.length) {
    findings.push({
      code: 'AU05', level: 'fail', path: null, line: null,
      message: `the artifact's marker says ${stated} finding(s) and its body lists `
        + `${decisions.length}.\n         A finding deleted from the body is a finding nobody `
        + 'answered. Post the artifact as the command wrote it, with your decisions filled in.',
    });
  }

  // A finding whose quoted prose is GONE at the head is moot — the sentence it
  // was about does not exist any more, so there is nothing left to answer.
  const quotes = quotedBy(body);
  // One spawn for every file a finding quotes, at the head.
  const heads = blobReader(config.root, head);
  heads.prime([...new Set([...quotes.values()].map((q) => q.prose).filter(Boolean))]);
  const judged = decisions.map((d) => {
    const q = quotes.get(d.ref) ?? null;
    if (q === null || q.prose === null || q.quote === null) {
      return { ...d, standing: true, where: 'unquoted' };
    }
    const text = heads.read(q.prose);
    const v = verifyQuote({ quote: q.quote }, text);
    const gone = v.where === 'absent' || v.where === 'gone';
    // MOOT ONLY IF IT ONCE VERIFIED.
    //
    // "The prose this finding quoted has been edited away" and "nobody could
    // ever find this quote" both look like `absent` at the head, and only the
    // first is an answer. Reading the artifact's own word for it was the fix: a
    // gate that excused every unverifiable citation would hand a free pass to
    // exactly the findings whose evidence is weakest.
    return {
      ...d, standing: !(gone && q.verifiedThen), where: v.where, prose: q.prose,
      verifiedThen: q.verifiedThen,
    };
  });
  const moot = judged.filter((j) => !j.standing);
  const undecided = judged.filter((j) => j.standing && j.disposition === null);
  const unverifiable = judged.filter((j) => j.standing && j.verifiedThen === false
    && j.where !== 'unquoted');
  if (unverifiable.length > 0) {
    notes.push(
      `${unverifiable.length} finding(s) quote something no run could find in the file they name `
      + `(${unverifiable.map((u) => u.ref).join(', ')}). They still need a decision — an `
      + 'unverifiable citation is the weakest evidence here, not an exemption.',
    );
  }
  if (moot.length > 0) {
    notes.push(
      `${moot.length} finding(s) are moot: the prose they quoted is not in ${shortSha(head)} any `
      + `more (${moot.map((m) => m.ref).join(', ')}). They need no decision — a finding answered `
      + 'by editing the sentence it was about is answered.',
    );
  }
  if (undecided.length > 0) {
    findings.push({
      code: 'AU02', level: 'fail', path: null, line: null,
      message: `${undecided.length} of ${judged.length} finding(s) carry no decision: `
        + `${undecided.map((u) => `${u.ref}${u.word === null ? '' : ` ("${u.word}")`}`).join(', ')}.`
        + `\n         Each one needs \`accepted\` or \`rejected: <reason>\` on its **Decision:** `
        + 'line. This is the whole gate: the audit is advisory, and an advisory nobody answered is '
        + 'what made a green check sit on three real contradictions.',
    });
  }

  // Graded before `bad` is read, for the reason in review-present.
  const graded = ruled(findings, hardenFrom(config));
  const bad = graded.some((f) => f.level === 'fail');
  const cannot = findings.some((f) => f.level === 'cannot-run');
  const decided = judged.filter((j) => j.standing && j.disposition !== null);
  return await finish({
    state: cannot ? null : bad ? 'failure' : 'success',
    description: bad
      ? (undecided.length > 0
        ? `${undecided.length} audit finding(s) unanswered on ${shortSha(head)}`
        : `the prose audit of ${shortSha(head)} does not hold`)
      : `prose audit answered by @${auditor} — ${decided.length} decided`
        + (moot.length > 0 ? `, ${moot.length} moot` : ''),
    findings: graded, artifact: { auditor, fields, judged, login: posted?.login ?? null },
    head, author, repo, notes, cfg, forge, run, dryRun, config, cover, claim,
    local: artifactFile !== null,
  });
}

/**
 * Write the status, and report. Every exit goes through here for the reason
 * `review-present` gives: the one thing worse than a wrong verdict is a verdict
 * the forge never heard about.
 *
 * With `--artifact` no status is written at all — see the header.
 */
async function finish(ctx) {
  const {
    state, description, findings, artifact, head, author, repo, notes, cfg, forge, run, dryRun,
    cover = null, claim = null, local = false,
  } = ctx;
  const cut = description.length > 140 ? `${description.slice(0, 139)}…` : description;
  let wrote = null;
  if (state !== null && !dryRun && !local && forge !== null) {
    const res = run(fill(forge.setStatus, {
      sha: head, state, context: cfg.context, description: cut,
    }));
    wrote = res.status === 0;
    if (!wrote) {
      findings.push({
        code: 'AU07', level: 'cannot-run', path: null, line: null,
        message: `the verdict was computed and the commit status could not be written on `
          + `${shortSha(head)} — \`${forge.id}\` exited ${res.spawnError ?? res.status}: `
          + `${(res.err || res.out).trim().split('\n')[0]}\n         A run opened by a bot or from `
          + 'a fork gets a read-only token whatever the workflow grants. The gate still holds: no '
          + 'status means the required check stays pending, which is not a pass.',
      });
    }
  }
  const cannot = findings.some((f) => f.level === 'cannot-run');
  return {
    status: cannot ? EXIT.CANNOT_RUN : state === 'success' ? EXIT.OK : EXIT.FAIL,
    findings, state, description: cut, wrote, dryRun, local,
    artifact: artifact === null ? null : {
      auditor: artifact.auditor,
      postedBy: artifact.login,
      head: artifact.fields.head,
      runs: Number(artifact.fields.runs ?? '0'),
      agent: artifact.fields.agent ?? null,
      findings: artifact.judged.map((j) => ({
        ref: j.ref, disposition: j.disposition, standing: j.standing, where: j.where,
      })),
    },
    head, author, repo, context: cfg.context, coverage: cover, claim, notes,
  };
}

/** The quote each finding carries, by its ref: the `#### F1 — …` heading and
 *  the `>` line under it, which is what `renderAudit` writes. */
function quotedBy(body) {
  const out = new Map();
  let ref = null;
  for (const raw of String(body ?? '').split('\n')) {
    const h = /^#{1,6}\s*(F\d+)\s*—\s*`([^`:]+)(?::(\d+))?`/.exec(raw.trim());
    if (h !== null) {
      ref = h[1];
      out.set(ref, {
        prose: h[2], line: h[3] ? Number(h[3]) : null, quote: null,
        // The artifact's own word, written by `renderAudit`'s `quoteNote`.
        verifiedThen: /·\s*quote verified/.test(raw),
      });
      continue;
    }
    const plain = /^#{1,6}\s*(F\d+)\b/.exec(raw.trim());
    if (plain !== null) {
      ref = plain[1];
      out.set(ref, { prose: null, line: null, quote: null, verifiedThen: false });
      continue;
    }
    if (ref === null) continue;
    const q = /^>\s*(.+)$/.exec(raw.trim());
    const at = out.get(ref);
    if (q !== null && at !== undefined && at.quote === null) at.quote = q[1].trim();
  }
  return out;
}

/** The prose files this branch changed, or `null` when the merge base is out of
 *  reach. Deletions are dropped: a record the branch removed makes no claim. */
function changedProse(git, ref, head, cfg) {
  let mb = git('merge-base', ref, head);
  if (mb.status !== 0) {
    for (const fallback of ['origin/main', 'main', 'master']) {
      mb = git('merge-base', fallback, head);
      if (mb.status === 0) break;
    }
  }
  if (mb.status !== 0) return null;
  const res = git('diff', '--name-only', '--diff-filter=d', `${mb.stdout.trim()}..${head}`);
  if (res.status !== 0) return null;
  const isProse = globMatcher(cfg.prose);
  const ignored = globMatcher(cfg.proseIgnore);
  return res.stdout.split('\n').map((l) => l.trim()).filter(Boolean)
    .filter((p) => isProse(p) && !ignored(p));
}

export function render(result, { json = false } = {}) {
  if (json) return JSON.stringify({ ...result, version: VERSION }, null, 2);
  const out = [];
  if (result.state === null && result.artifact === null && result.head === undefined) {
    out.push(`[${NAME}] ? ${result.findings[0]?.code ?? 'AU00'}  CANNOT RUN — ${result.findings[0]?.message ?? ''}`);
    return withVersion(out);
  }
  if (result.state !== null) {
    out.push(
      `[${NAME}] ${MARK[result.state]} ${result.state}: ${result.description}`
      + (result.dryRun ? '  (--dry-run, no status written)' : '')
      + (result.local ? '  (--artifact, a local rehearsal)' : ''),
    );
  }
  if (result.artifact !== null) {
    const a = result.artifact;
    out.push(
      `[${NAME}]   artifact by @${a.auditor} for ${shortSha(a.head)}, ${a.runs} run(s) of `
      + `${a.agent ?? '?'} — ${a.findings.filter((f) => f.disposition === 'accepted').length} accepted, `
      + `${a.findings.filter((f) => f.disposition === 'rejected').length} rejected, `
      + `${a.findings.filter((f) => f.standing && f.disposition === null).length} undecided, `
      + `${a.findings.filter((f) => !f.standing).length} moot`,
    );
  }
  if (result.coverage !== null && result.coverage !== undefined) {
    out.push(
      `[${NAME}]   prose coverage: ${result.coverage.covered.length} covered, `
      + `${result.coverage.changed.length} changed since the audit, `
      + `${result.coverage.missing.length} never audited`,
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
    + `${result.context} on ${shortSha(result.head ?? '')}`
    + (result.status === EXIT.OK
      ? ' — every finding the audit reported has been answered by a person. This gate does not '
        + 'judge the findings, and never could.'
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

export const ARGV = {
  flags: ['json', 'dry-run'],
  options: ['config', 'root', 'base', 'artifact'],
};

export function optionsFrom(parsed) {
  return {
    configPath: parsed.options.config ?? null,
    root: parsed.options.root ?? null,
    base: parsed.options.base ?? null,
    artifactFile: parsed.options.artifact ?? null,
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
    process.stderr.write(`[${NAME}] ? AU00  CANNOT RUN — ${err.message}\n`);
    process.exit(EXIT.CANNOT_RUN);
  }
  const result = await auditPresent(optionsFrom(argv));
  say(`${render(result, { json: argv.flags.json === true })}\n`, result.status);
}
