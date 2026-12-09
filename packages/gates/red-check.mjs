#!/usr/bin/env node
/**
 * red-check — every test file this branch ADDS must fail at the merge base,
 * each one on its own, in a worktree that is not yours.
 *
 * Why this gate is the centre of the method: a test written after the code, or
 * by the same session that planned it, has a strong tendency to assert what the
 * implementation happens to do. Such a test is green before the implementation
 * exists too — it guards nothing, and it reads exactly like a real test.
 * Coverage cannot tell the difference. A reviewer usually cannot either.
 * Running the test without the code can.
 *
 * ── The method ─────────────────────────────────────────────────────────────
 *
 *  1. A detached checkout of the merge base, with `node_modules` borrowed by
 *     symlink (`packages/core/src/worktree.mjs` says why, and what it costs).
 *  2. For EACH added test file: reset that worktree, stage only that file plus
 *     the support files this branch added beside it, and run the repository's
 *     own command on it alone.
 *       - one file per run, because a shared run lets one red file hide a green
 *         sibling behind an aggregate exit code;
 *       - one reset per run, because whatever an earlier run left behind can
 *         manufacture the verdict of the next one;
 *       - **never another test file**, for the same reason: a sibling test
 *         staged into the base worktree can manufacture the verdict of the file
 *         being measured. In one source repository it did, until a run printed
 *         `staged beside it: …integration.spec.ts` and gave the game away.
 *  3. Classify, in a fixed order of precedence (see `classify`).
 *
 * ── The verdicts ───────────────────────────────────────────────────────────
 *
 *   assertion-red   the test ran and an assertion failed. The strong result.
 *   crash-red       the file could not reach an assertion. It proves the code
 *                   is absent — and a test asserting NOTHING clears that bar as
 *                   soon as it imports something the branch adds, so a
 *                   crash-red file is not proof on its own and must be declared.
 *   green           the gate FAILS: the test does not need the branch.
 *   cannot verify   the command could not execute the file, or the environment
 *                   was not there. **Fail-closed, never counted as red** — "it
 *                   was red" would be a claim about the environment.
 *
 * ── What this gate does NOT prove, in its own words ────────────────────────
 *
 * `assertion-red` proves that an assertion failed at the base. It does **not**
 * prove the assertion observed anything this branch does.
 * `expect(existsSync('src/the-new-file.ts')).toBe(true)` fails at the base,
 * passes afterwards, and earns the strongest verdict while guarding nothing —
 * measured in one source repository, beside a deliberately broken
 * implementation and two more worthless tests, all green. The verdict is about
 * the RUN. Whether the assertion is about the BEHAVIOUR is a judgement only a
 * reader makes (weak spots W1 and W4).
 *
 * And it measures the files a branch **ADDS**. A new case inside a test file
 * that already existed is never run at the base, so the strongest claim in this
 * pipeline does not cover it — roughly 4–7% of new cases arrive that way in one
 * measured history. The run NAMES those files so the gap is visible rather than
 * implied, `test-guard` demands a declaration for each, and a declaration is a
 * sentence rather than a measurement (weak spot W2, backlog SG-D1).
 *
 * Usage:
 *   specgate red-check [--base <ref>] [--require-tests] [--json]
 *                      [--config <file>] [--root <dir>]
 */

import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXIT, say, loadConfig, ConfigError, parseArgv, ArgvError, VERSION, withVersion,
  classifyRun, classifyCase, errorClasses, invocation, invocationFault,
  classifier, baseWorktree, WorktreeError, checkServices, undeclaredServices,
  listCases, caseDiff, detect, read, TEST_FORMATS,
  cannotIsolate, promiseKept, adapterNotes,
  ruled, verdict, hardenFrom, markOf, levelOf,
} from './_core.mjs';

const NAME = 'red-check';

/** The classifier moved to `core/src/run-verdict.mjs` when SG-D2's mutant
 *  runner needed the same judgement. Re-exported so every importer — and every
 *  probe that asserts it — keeps the one import path it already had. */
export { classifyRun as classify, classifyRun, classifyCase, errorClasses };
/** `invocation` and `invocationFault` moved to `core/src/adapters.mjs` for the
 *  same reason as the classifier: SG-D2's mutant runner has to spell the
 *  repository's runner the same way this gate does, and a second spelling is a
 *  second answer. Re-exported, so this gate's public surface is unchanged. */
export { invocation, invocationFault };

/** Marks, so a reader can scan the column rather than the words. */
const MARK = {
  'assertion-red': '✓',
  'crash-red': '✓',
  green: '✗',
  'cannot verify': '?',
};

export async function redCheck({
  cwd = process.cwd(), configPath = null, root = null, base = null, requireTests = false,
} = {}) {
  let config;
  try {
    config = await loadConfig({ startDir: cwd, path: configPath });
  } catch (err) {
    if (err instanceof ConfigError) return cannotRun(err.message);
    throw err;
  }
  if (root !== null) config = { ...config, root: resolve(cwd, root) };
  const rc = config.redCheck;
  const cls = classifier(config.testFiles);

  if (rc.run === null && rc.adapter === null) {
    return cannotRun(
      'neither redCheck.adapter nor redCheck.run is set — this gate has no way to run one test ' +
      'file, so it cannot measure anything. Name an adapter (`adapter: \'vitest\'`, ' +
      '`\'node-test\'`, `\'jest\'`, or an object of your own) or give a command line with ' +
      '`{file}` in it. Leaving both unset is CANNOT RUN rather than a pass: a gate that certifies ' +
      'nothing must not look green.',
    );
  }
  const inv = invocation(rc);

  // RULE 1 (SG-B3). A runner that cannot isolate one file is refused with the
  // word it DOES have. This repository is the case: its tests are probe groups
  // run in one process, so `granularity: ['group']` and this gate says so
  // instead of being configured around.
  const tooCoarse = cannotIsolate(inv, 'file');
  if (tooCoarse !== null) return cannotRun(tooCoarse);

  const git = (...args) => spawnSync('git', ['-C', config.root, ...args], {
    encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  });
  if (git('rev-parse', '--git-dir').status !== 0) {
    return cannotRun(`${config.root} is not a git repository — this gate needs a merge base`);
  }
  const resolved = mergeBase(git, base);
  if (resolved.error) return cannotRun(resolved.error);

  // Before anything is run: is the database this run would talk to provably
  // not the development one? Host, port AND name, because the recorded failure
  // is a guard that checked the name and not the port.
  const guard = checkServices(rc.services, process.env);
  if (guard.refusals.length > 0) {
    return cannotRun(
      `${guard.refusals.length} service(s) this run would talk to are not provably yours to ` +
      'ruin:\n' +
      guard.refusals.map((r) => `         ${r.service}: ${r.message}`).join('\n') +
      '\n         Nothing was run. A gate that measured against the wrong database would ' +
      'certify the answer.',
    );
  }
  const undeclared = rc.services.length === 0 ? undeclaredServices(process.env) : [];

  // HEAD is read once and checked again at the end. The recorded failure is
  // another session switching branches in the shared tree mid-run; this gate
  // uses a worktree of its own, so what is left is HEAD moving under it while
  // it stages file after file from HEAD.
  const headAtStart = git('rev-parse', 'HEAD').stdout?.trim() ?? null;
  const dirty = names(git('status', '--porcelain'));

  const addedAll = names(git('diff', '--name-only', '--diff-filter=A', `${resolved.base}..HEAD`));
  const added = addedAll.filter((p) => cls.isTestFile(p));
  const modified = names(git('diff', '--name-only', '--diff-filter=M', `${resolved.base}..HEAD`))
    .filter((p) => cls.isTestFile(p));

  const declarations = readDeclarations(git, resolved.base, rc);

  if (added.length === 0 && (inv.runCase === null || modified.length === 0)) {
    const findings = [];
    if (requireTests || rc.requireTests) {
      findings.push({
        code: 'RC06', level: 'fail', path: null, line: null,
        message: 'this branch adds no test file, and a test was required. The test phase has to ' +
          'add at least one failing test, or there is nothing for this gate to measure.',
      });
    }
    const gradedEarly = ruled(findings, hardenFrom(config));
    return {
      status: verdict(gradedEarly),
      findings: gradedEarly, results: [], modified, base: resolved.base, baseRef: resolved.ref,
      command: inv.runFile, adapter: inv, adapterNotes: adapterNotes(inv),
      declarations, counts: {},
      guarded: guard.checked, undeclared, dirty,
    };
  }

  let tree;
  try {
    tree = baseWorktree({ root: config.root, base: resolved.base, borrow: rc.borrow });
  } catch (err) {
    if (err instanceof WorktreeError) return cannotRun(err.message);
    throw err;
  }

  const results = [];
  const caseResults = [];
  const caseNotes = [];
  // RULE 4: once per worktree, before any file. A failure here is not a verdict
  // about any of them.
  const prepareFailed = runPrepare(tree.dir, inv, rc);
  try {
    for (const file of added) {
      const support = supportFor(file, addedAll, cls, rc);
      if (prepareFailed !== null) {
        results.push({
          file, support, verdict: 'cannot verify', cause: 'prepare', why: prepareFailed,
          form: cls.classify(file).form,
        });
        continue;
      }
      tree.reset();
      tree.stage(file);
      for (const s of support) tree.stage(s);
      const run = runOne(tree.dir, file, rc, inv);
      const fault = invocationFault(run, inv);
      results.push({
        file, support, ...(fault ?? classifyRun(run, rc)), form: cls.classify(file).form,
      });
    }
  } catch (err) {
    if (err instanceof WorktreeError) return cannotRun(err.message);
    throw err;
  }

  // ── The cases a branch added to a file that already existed ──────────────
  //
  // This is the hole the gate had: `git diff --diff-filter=A` calls such a file
  // merely "modified", so a new case inside it was never run at the base and
  // all that remained was a trailer in a commit message. Roughly 4–7% of new
  // cases arrive that way in one measured history (weak spot W2).
  //
  // The case list comes from the TEXT of both revisions (SG-A4), because
  // collection at the base is an import and the implementation is not there.
  try {
    if (inv.runCase !== null && prepareFailed !== null) {
      // MEASURED, and it was a hole in rule 4 as first written: skipping this
      // lane silently made a branch that only ADDED CASES to existing files
      // exit 0 — printing "no test file added on this branch — nothing to
      // measure" while a case had been added and the worktree could not be
      // prepared. A lane that cannot run says so, per file.
      for (const file of modified) {
        caseResults.push({
          file, case: null, verdict: 'cannot verify', cause: 'prepare', why: prepareFailed,
        });
      }
    }
    if (inv.runCase !== null && prepareFailed === null) {
      for (const file of modified) {
        const before = revisionCases(git, resolved.base, file, config);
        const after = revisionCases(git, 'HEAD', file, config);
        if (before === null || after === null || !caseDiff(before, after).comparable) {
          caseResults.push({
            file, case: null, verdict: 'cannot verify',
            why: 'the cases in this file cannot be enumerated from its text — ' +
              whyNotEnumerable(before, after),
          });
          continue;
        }
        const gained = caseDiff(before, after).added;
        if (gained.length === 0) {
          caseNotes.push(`${file}: modified, and it gained no case the text can name`);
          continue;
        }
        for (const c of gained) {
          tree.reset();
          tree.stage(file);
          for (const sup of supportFor(file, addedAll, cls, rc)) tree.stage(sup);
          const run = runCase(tree.dir, file, c, rc, inv);
          const fault = invocationFault(run, inv);
          const verdict = fault ?? classifyCase(run, c, rc);
          caseResults.push({ file, case: c.name, title: c.title, ...verdict });
        }
      }
    }
  } catch (err) {
    if (err instanceof WorktreeError) return cannotRun(err.message);
    throw err;
  } finally {
    if (inv.cleanup !== null) {
      spawnSync(inv.cleanup, {
        cwd: tree.dir, shell: true, encoding: 'utf8', timeout: rc.timeoutMs,
        env: { ...process.env, CI: '1', SPECGATE_RED_CHECK: '1' },
      });
    }
    tree.remove();
  }

  const findings = [];
  for (const r of results) {
    if (r.verdict === 'green') {
      const declared = declarations.exempt.find((d) => d.path === r.file);
      if (!declared) {
        findings.push({
          code: 'RC01', level: 'fail', path: r.file, line: null,
          message:
            `${r.file} PASSES at the merge base. It does not need the implementation, so it ` +
            'guards nothing.\n         Make it assert the new behaviour, or delete it. If the base ' +
            `genuinely cannot see the change, declare it:\n         ${rc.exemptTrailer}: ${r.file} — <why>`,
        });
      } else if (declared.reason.length < rc.minReason) {
        findings.push({
          code: 'RC05', level: 'fail', path: r.file, line: null,
          message: `${r.file}: the \`${rc.exemptTrailer}\` declaration says nothing about why ` +
            `("${declared.reason}") — at least a sentence`,
        });
      } else {
        r.declaredBy = declared;
      }
    }
    if (r.verdict === 'cannot verify') {
      findings.push({
        code: 'RC03', level: 'cannot-run', path: r.file, line: null,
        message: `${r.file} could not be executed at the merge base — ${sentence(r.why)}. Failing closed: a ` +
          'file this gate cannot run is broken, not undecidable.',
      });
    }
  }

  // Per FILE, not in aggregate. This rule was once an aggregate — it fired only
  // when NO file was assertion-red — so one assertion-red file switched it off
  // for every crash-red sibling, undeclared. A review drove exactly that
  // through, with a deliberately broken implementation, a file-existence
  // assertion as the licence, and two worthless tests beside it. The question
  // "was this file's redness worth anything?" is about that file alone.
  const crashRed = results.filter((r) => r.verdict === 'crash-red');
  // The same verdict one lane over, needed by three rules below: the
  // declaration route (`RC05`, `RC04`) has to recognise a file whose CASES
  // were measured, or `RC10`'s way out is refused by another rule in the same
  // run — a remedy the gate names and then rejects.
  const crashRedCases = caseResults.filter((r) => r.case !== null && r.verdict === 'crash-red');
  const undeclaredCrash = crashRed.filter(
    (r) => r.cause !== 'symbol' && !declarations.crashAccepted.some((d) => d.path === r.file),
  );
  // W4's second half: when the module RESOLVED, the subject's home exists at
  // the base, so this case could have been built to fail on an assertion. It is
  // the one crash an author could usually have avoided, so it says so by name
  // rather than arriving as a generic crash-red.
  for (const r of crashRed.filter((x) => x.cause === 'symbol')) {
    if (declarations.crashAccepted.some((d) => d.path === r.file)) continue;
    findings.push({
      code: 'RC09', level: 'fail', path: r.file, line: null,
      message:
        `${r.file} is crash-red because a SYMBOL is missing from a module that already exists at ` +
        'the merge base.\n         The subject\'s home is there, so the Given could have been ' +
        'built and this file could have failed on an assertion — which is the verdict that proves ' +
        'something. Build it through what exists, or declare why no assertion is reachable:\n' +
        `           ${rc.crashAcceptedTrailer}: ${r.file} — <why>`,
    });
  }
  if (undeclaredCrash.length > 0) {
    findings.push({
      code: 'RC02', level: 'fail', path: null, line: null,
      message:
        `${undeclaredCrash.length} added test file(s) are crash-red and undeclared. crash-red ` +
        'proves only that a file cannot import this branch — a test asserting nothing clears that ' +
        'bar.\n         Make each one fail on an assertion, or declare it:\n' +
        undeclaredCrash.map((r) => `           ${rc.crashAcceptedTrailer}: ${r.file} — <why no assertion is reachable at the base>`).join('\n') +
        (results.some((r) => r.verdict === 'assertion-red')
          ? '\n         An assertion-red sibling does not cover these. It used to, which is the defect being fixed.'
          : ''),
    });
  }
  for (const d of declarations.crashAccepted) {
    const hit = crashRed.find((r) => r.path === d.path || r.file === d.path)
      ?? crashRedCases.find((r) => r.file === d.path);
    if (hit && d.reason.length < rc.minReason) {
      findings.push({
        code: 'RC05', level: 'fail', path: d.path, line: null,
        message: `${d.path}: the \`${rc.crashAcceptedTrailer}\` declaration says nothing about why ` +
          `("${d.reason}") — at least a sentence`,
      });
    }
  }
  for (const d of declarations.exempt) {
    if (!results.some((r) => r.file === d.path)) {
      findings.push({
        code: 'RC04', level: 'fail', path: d.path, line: null,
        message: `\`${d.kind}: ${d.path}\` names a file this branch did not add, so it excuses ` +
          'nothing. A declaration that quietly matches nothing is worse than none.',
      });
    }
  }
  // `crash-red-accepted` ALSO MATCHES A FILE WHOSE CASES WERE MEASURED, which
  // is the half that makes `RC10` usable: a case added to a file that already
  // existed leaves that file MODIFIED, so the only declaration the gate offers
  // named a path this rule called "a file this branch did not add". The way out
  // of one rule was a finding from another, and nothing noticed because the
  // route had never been needed.
  for (const d of declarations.crashAccepted) {
    if (!results.some((r) => r.file === d.path)
      && !caseResults.some((r) => r.case !== null && r.file === d.path)) {
      findings.push({
        code: 'RC04', level: 'fail', path: d.path, line: null,
        message: `\`${d.kind}: ${d.path}\` names a file this branch neither added nor added a case ` +
          'to, so it excuses nothing. A declaration that quietly matches nothing is worse than none.',
      });
    }
  }

  // The files were staged one at a time from HEAD. If HEAD moved while that was
  // happening, they did not all come from the same revision, and nothing about
  // the run can be salvaged by reading it more carefully.
  const headAtEnd = git('rev-parse', 'HEAD').stdout?.trim() ?? null;
  if (headAtStart !== null && headAtEnd !== null && headAtStart !== headAtEnd) {
    return cannotRun(
      `HEAD moved while this gate was running — ${headAtStart.slice(0, 8)} when it started, ` +
      `${headAtEnd.slice(0, 8)} now. Each file is staged from HEAD, so they did not all come from ` +
      'the same revision and the verdicts above are about a tree that no longer exists. Re-run on ' +
      'a settled branch.',
    );
  }

  for (const r of caseResults) {
    if (r.verdict === 'green') {
      findings.push({
        code: 'RC07', level: 'fail', path: r.file, line: null,
        message:
          `${r.file} :: ${r.case} — this case was ADDED by the branch and PASSES at the merge ` +
          'base, so it does not need the implementation.\n         A case inside a file that ' +
          'already existed used to be invisible to this gate; it is not any more. Make it assert ' +
          'the new behaviour, or delete it.',
      });
    }
    if (r.verdict === 'cannot verify' && r.case === null) {
      findings.push({
        code: 'RC08', level: 'cannot-run', path: r.file, line: null,
        message: `${r.file}: ${sentence(r.why)}. The cases it gained were not measured.`,
      });
    }
  }

  // ── A CRASH-RED CASE IS WORTH WHAT A CRASH-RED FILE IS WORTH (RC10) ──────
  //
  // MEASURED on 2026-12-09, the two doors side by side. A test that imports a
  // symbol the base module does not export:
  //
  //   in a file the branch ADDED     ✗ RC09, exit 1
  //   as a case in an existing file  ✓ crash-red, exit 0 — and the summary
  //                                  line read "1 case(s) added to an existing
  //                                  file FAIL WITHOUT THIS BRANCH"
  //
  // Same evidence, opposite verdicts, and the pass states the conclusion in
  // words. Everything W4 and W5 built for the file lane — crash-red is not
  // proof, a missing symbol is the crash an author could have avoided, a
  // declaration is the way out — was simply absent one lane over, so moving a
  // test into a file that already exists was a way around all of it.
  //
  // ONE CODE for both causes, where the file lane has two (`RC09` for the
  // symbol, `RC02` for the rest): those are hardened since 0.3.0 and this is a
  // note until 0.5.0, so it cannot be the same row in the ledger. The cause is
  // in the message, where a reader needs it.
  //
  // GROUPED BY FILE AND CAUSE, because the render already learned this: a file
  // that does not load at the base makes every case in it crash-red with one
  // reason, and reporting that once per case suggests each was measured.
  const undeclaredCases = crashRedCases.filter(
    (r) => !declarations.crashAccepted.some((d) => d.path === r.file),
  );
  const rc10 = levelOf('RC10', hardenFrom(config));
  const byFileAndCause = new Map();
  for (const r of undeclaredCases) {
    const key = `${r.file}\u0000${r.cause ?? ''}`;
    const list = byFileAndCause.get(key) ?? [];
    list.push(r);
    byFileAndCause.set(key, list);
  }
  for (const list of byFileAndCause.values()) {
    const first = list[0];
    const names = list.map((r) => r.case).join(', ');
    findings.push({
      code: 'RC10', level: rc10 === 'fail' ? 'fail' : 'note', path: first.file, line: null,
      message:
        `${first.file} :: ${names} — ${list.length === 1 ? 'this case was' : `these ${list.length} cases were`} ` +
        'ADDED by the branch and crash-red, which proves only that the file cannot be imported at ' +
        'the merge base.\n         ' +
        (first.cause === 'symbol'
          ? 'The module RESOLVED and the thing inside it did not, so the subject\'s home is there: ' +
            'the Given could have been built and the case could have failed on an assertion, which ' +
            'is the verdict that proves something.'
          : 'A case asserting nothing clears that bar, and a file that does not load at the base ' +
            'makes every new case in it read the same.') +
        '\n         Build it through what exists, or declare it — the declaration is per FILE and ' +
        `covers every case in it:\n           ${rc.crashAcceptedTrailer}: ${first.file} — <why no assertion is reachable at the base>` +
        (rc10 === 'fail' ? '' : '\n         A NOTE until 0.5.0, when it fails. ' +
          '`rules: { harden: [\'RC10\'] }` refuses it today.'),
    });
  }

  const counts = results.reduce((a, r) => ({ ...a, [r.verdict]: (a[r.verdict] ?? 0) + 1 }), {});
  // A failed `prepare` reaches `cannot` through the ROWS, and there is always at
  // least one: the worktree is only built when this branch added a test file or
  // added a case to one, so each shape has a row that says cannot-verify — a
  // result per added file, a case row per modified file. A third shape would
  // have exited at the early return above, before any of this.
  //
  // A belt-and-braces `findings.push` stood here for ten minutes and was
  // removed when a mutation proved nothing could observe it fail: it is
  // unreachable given that early return, and code no probe can reach is W6 with
  // extra steps. Both reachable shapes have a probe
  // (`a-failed-prepare-is-cannot-verify-for-every-file`,
  // `a-failed-prepare-on-a-case-only-branch-is-not-a-pass`); if the early
  // return ever widens, they are what will go red.
  const cannot = findings.some((f) => f.level === 'cannot-run')
    || caseResults.some((r) => r.verdict === 'cannot verify');
  const graded = ruled(findings, hardenFrom(config));
  return {
    status: verdict(graded, { cannot }),
    findings: graded, results, modified, counts,
    base: resolved.base, baseRef: resolved.ref, command: inv.runFile, declarations,
    adapter: inv, adapterNotes: adapterNotes(inv), prepareFailed,
    guarded: guard.checked, undeclared, dirty,
    caseResults, caseNotes, perCase: inv.runCase !== null,
  };
}

/** The cases in one revision of one file, or `null` when the file is not there. */
function revisionCases(git, rev, path, config) {
  const shown = git('show', `${rev}:${path}`);
  if (shown.status !== 0) return null;
  return listCases(shown.stdout, config.testCases);
}

function whyNotEnumerable(before, after) {
  for (const side of [after, before]) {
    if (side === null) return 'one revision of it could not be read';
    const first = [...side.unresolved, ...side.foreign, ...side.unparsable][0];
    if (first) return `${first.head ?? 'line ' + first.line}: ${first.reason}`;
  }
  return 'no reason was recorded, which is itself a defect in this gate';
}

/**
 * RULE 4 (SG-B3): `prepare`, once per base worktree.
 *
 * A repository whose tests need something built, generated or started before
 * any file can be collected has nowhere to say so today — the worktree borrows
 * `node_modules` and nothing else happens. When this fails, **every** verdict
 * is cannot-verify and none is red: it is the worktree-level form of W5's
 * third class, a setup that cannot run saying nothing about whether a test
 * would have failed.
 */
export function runPrepare(cwd, inv, rc) {
  if (inv.prepare === null) return null;
  const res = spawnSync(inv.prepare, {
    cwd, shell: true, encoding: 'utf8', timeout: rc.timeoutMs,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, CI: '1', FORCE_COLOR: '0', NO_COLOR: '1', SPECGATE_RED_CHECK: '1' },
  });
  if (res.status === 0) return null;
  const out = `${res.stdout ?? ''}${res.stderr ?? ''}`.trim().split('\n').slice(-4).join(' / ');
  return `adapter '${inv.id}' could not prepare the base worktree — \`${inv.prepare}\` exited `
    + `${res.error ? res.error.code : res.status}${out === '' ? '' : `: ${out}`}. Nothing was `
    + 'measured, so nothing here is red: a setup that cannot run says nothing about whether a '
    + 'test would have failed.';
}

/**
 * One case of one file. The filter value is regex-escaped AND shell-quoted
 * here, not in the template: a case name comes out of somebody's source file.
 */
function runCase(cwd, file, c, rc, inv) {
  const full = [...c.suites, c.title].join(rc.caseSeparator);
  const command = inv.runCase
    .replaceAll('{file}', file)
    .replaceAll('{caseTitle}', quote(escapeRe(c.title)))
    .replaceAll('{case}', quote(escapeRe(full)));
  const res = spawnSync(command, {
    cwd, shell: true, encoding: 'utf8', timeout: rc.timeoutMs,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, CI: '1', FORCE_COLOR: '0', NO_COLOR: '1', SPECGATE_RED_CHECK: '1' },
  });
  return {
    status: res.status,
    out: `${res.stdout ?? ''}${res.stderr ?? ''}`,
    timedOut: res.error?.code === 'ETIMEDOUT' || res.signal === 'SIGTERM',
    spawnError: res.error && res.error.code !== 'ETIMEDOUT' ? String(res.error.message) : null,
  };
}

/** A `why` composed into a longer sentence. Some causes end in a full stop and
 *  some do not — `invocation` and `prepare` are whole paragraphs — and
 *  appending to either produced `exited 3.. The cases…` in the output. */
const sentence = (why) => String(why ?? '').replace(/\.\s*$/, '');

/** The case lane's verdict tally, in the shape the file lane's `counts`
 *  already prints. The pass line counted cases and never said what they were,
 *  so an assertion-red case and a crash-red one read identically. */
function caseVerdicts(cases) {
  const by = new Map();
  for (const c of cases) by.set(c.verdict, (by.get(c.verdict) ?? 0) + 1);
  return [...by.entries()].map(([v, n]) => `${n} ${v}`).join(', ');
}

const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** POSIX single quoting: everything inside is literal, and a quote closes,
 *  escapes and reopens. */
const quote = (s) => `'${String(s).replaceAll("'", `'\\''`)}'`;

/** The command, with `{file}` replaced. Run through the shell is deliberate:
 *  the value is a command line the repository wrote, not an argv this gate
 *  assembles, and every repository spells its own differently. */
function runOne(cwd, file, rc, inv) {
  const command = inv.runFile.replaceAll('{file}', file);
  const res = spawnSync(command, {
    cwd, shell: true, encoding: 'utf8', timeout: rc.timeoutMs,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, CI: '1', FORCE_COLOR: '0', NO_COLOR: '1', SPECGATE_RED_CHECK: '1' },
  });
  return {
    status: res.status,
    out: `${res.stdout ?? ''}${res.stderr ?? ''}`,
    timedOut: res.error?.code === 'ETIMEDOUT' || res.signal === 'SIGTERM',
    spawnError: res.error && res.error.code !== 'ETIMEDOUT' ? String(res.error.message) : null,
  };
}

/**
 * The support files one test file may legitimately need: what this branch
 * ADDED, under that file's own directory, that the classifier calls support or
 * a snapshot.
 *
 * Reusing the classifier rather than a second pattern list is what makes the
 * one rule that matters free: a file that HOLDS CASES is never support, so a
 * sibling test cannot be staged beside the file being measured.
 */
export function supportFor(file, addedAll, cls, rc) {
  if (rc.supportFrom === 'none') return [];
  const dir = dirname(file);
  return addedAll.filter((p) => {
    if (p === file) return false;
    if (!p.startsWith(`${dir}/`)) return false;
    const form = cls.classify(p).form;
    return form === 'support' || form === 'snapshot';
  });
}

function readDeclarations(git, base, rc) {
  const exempt = [];
  const crashAccepted = [];
  const log = git('log', `${base}..HEAD`, '--pretty=%B%x01');
  if (log.status !== 0) return { exempt, crashAccepted };
  const kinds = [[rc.exemptTrailer, exempt], [rc.crashAcceptedTrailer, crashAccepted]];
  for (const message of String(log.stdout).split('\u0001')) {
    for (const line of message.split('\n')) {
      for (const [kind, into] of kinds) {
        // Column zero, like every other declaration in this framework: prose
        // about a mechanism must not use it.
        const m = new RegExp(`^${kind}:[ \\t]*(.+)$`, 'i').exec(line.replace(/\r$/, ''));
        if (!m) continue;
        const parts = m[1].split(/\s+[—–-]{1,2}\s+/);
        const path = parts[0].trim().replace(/^[`'"]+|[`'"]+$/g, '').replace(/^\.\//, '');
        if (path) into.push({ kind, path, reason: parts.slice(1).join(' — ').trim() });
      }
    }
  }
  return { exempt, crashAccepted };
}

function mergeBase(git, explicit) {
  const named = explicit ?? process.env.SPECGATE_BASE_REF ?? null;
  const refs = named ? [named] : ['origin/main', 'origin/master', 'main', 'master'];
  for (const ref of refs) {
    const r = git('merge-base', ref, 'HEAD');
    if (r.status === 0 && r.stdout.trim()) return { base: r.stdout.trim(), ref };
  }
  return {
    error: named
      ? `'${named}' does not resolve to a commit this branch shares history with. It was named ` +
        'explicitly, so there is no fallback.'
      : `no base to compare against (tried ${refs.join(', ')}) — pass --base <ref>, or set ` +
        'SPECGATE_BASE_REF.',
  };
}

const names = (res) => String(res.stdout ?? '').split('\n').map((l) => l.trim()).filter(Boolean);

function cannotRun(message) {
  return {
    status: EXIT.CANNOT_RUN,
    findings: [{ code: 'RC00', level: 'cannot-run', path: null, line: null, message }],
    results: [], modified: [], counts: {}, base: null, baseRef: null, command: null,
    declarations: { exempt: [], crashAccepted: [] }, guarded: [], undeclared: [], dirty: [],
  };
}

export function render(result, { json = false } = {}) {
  if (json) return JSON.stringify({ ...result, version: VERSION }, null, 2);
  const out = [];
  if (result.findings[0]?.code === 'RC00') {
    out.push(`[${NAME}] ✗ ${result.findings[0].code}  CANNOT RUN — ${result.findings[0].message}`);
    return withVersion(out);
  }
  for (const r of result.results) {
    out.push(
      `[${NAME}] ${MARK[r.verdict]} ${r.verdict.padEnd(14)} ${(r.cause ?? '').padEnd(12)} ${r.file}` +
      (r.why ? `\n[${NAME}]       ${r.why}` : '') +
      (r.support.length > 0 ? `\n[${NAME}]       staged beside it: ${r.support.join(', ')}` : '') +
      (r.declaredBy ? `\n[${NAME}]       exempt: "${r.declaredBy.reason}" — the declaration excuses the verdict, not the reasoning` : ''),
    );
  }
  for (const checked of result.guarded ?? []) {
    out.push(`[${NAME}]   guarded: ${checked}`);
  }
  // What the runner admits it cannot do, and whether anybody has ever run it
  // (SG-B3). Both belong next to a GREEN verdict as much as next to a red one:
  // they are the things a reader of this output would otherwise assume.
  for (const n of result.adapterNotes ?? []) out.push(`[${NAME}]   note: ${n}`);
  if ((result.undeclared ?? []).length > 0) {
    out.push(
      `[${NAME}]   note: ${result.undeclared.length} connection string(s) are in this run's ` +
      'environment and redCheck.services declares none, so none of host, port or name was checked:',
    );
    for (const u of result.undeclared) out.push(`[${NAME}]         ${u.env} → ${u.where}`);
  }
  if ((result.dirty ?? []).length > 0) {
    out.push(
      `[${NAME}]   note: ${result.dirty.length} file(s) are modified in the working tree. This ` +
      'gate stages from HEAD, so what it measured is the commit, not what you have.',
    );
  }
  // A file that does not LINK at the base makes every one of its new cases
  // crash-red with the same reason, and printing that reason once per case
  // suggests it was measured per case. It was not: what was measured is the
  // file, and the cases inherited its verdict.
  const perFile = new Map();
  for (const r of result.caseResults ?? []) {
    if (r.case === null) continue;   // printed as its file's RC08 finding
    const list = perFile.get(r.file) ?? [];
    list.push(r);
    perFile.set(r.file, list);
  }
  for (const [file, list] of perFile) {
    const reasons = new Set(list.map((r) => `${r.verdict}\u0000${r.why ?? ''}`));
    if (list.length > 1 && reasons.size === 1 && list[0].verdict === 'crash-red') {
      out.push(
        `[${NAME}] ${MARK['crash-red']} crash-red      ${(list[0].cause ?? '').padEnd(12)} ${file} :: all ${list.length} added case(s)` +
        `\n[${NAME}]       ${list[0].why}` +
        `\n[${NAME}]       One reason for every case means the FILE was measured, not the cases: it ` +
        'does not load at the base, so a case of its own that needed nothing new would read the ' +
        'same. Add such a case to a file that loads, or expect this.',
      );
      continue;
    }
    for (const r of list) {
      out.push(
        `[${NAME}] ${MARK[r.verdict]} ${r.verdict.padEnd(14)} ${(r.cause ?? '').padEnd(12)} ${r.file} :: ${r.case}` +
        (r.why ? `\n[${NAME}]       ${r.why}` : ''),
      );
    }
  }
  for (const n of result.caseNotes ?? []) out.push(`[${NAME}]   note: ${n}`);
  // The limit, in the run's own output rather than only in the documents — and
  // it says a different thing depending on whether the per-case lane is on.
  if (result.modified.length > 0 && result.perCase !== true) {
    out.push(
      `[${NAME}]   note: ${result.modified.length} test file(s) were MODIFIED, not added. This gate ` +
      'measures added files, so any case added inside them was never run at the base (W2, SG-D1). ' +
      'Set redCheck.runCase and it measures them case by case:',
    );
    for (const p of result.modified) out.push(`[${NAME}]         ${p}`);
  }
  for (const f of result.findings) {
    if (f.code === 'RC03') continue;   // already printed as its file's verdict
    // `markOf` and not a word comparison: a note printed as `✗` is a lie about
    // the exit code, and this gate gained its first note with `RC10`.
    out.push(`[${NAME}] ${f.level === 'cannot-run' ? '?' : markOf(f.level)} ${f.code}  ${f.message}`);
  }
  const tally = Object.entries(result.counts).map(([k, v]) => `${v} ${k}`).join(', ');
  const cases = (result.caseResults ?? []).filter((r) => r.case !== null);
  const caseTally = cases.length > 0
    ? `, and ${cases.length} case(s) added to ${new Set(cases.map((r) => r.file)).size} existing file(s)`
    : '';
  if (result.status === EXIT.CANNOT_RUN) {
    // `tally` counts ADDED FILES, and a cannot-run can arrive with none of
    // them — a failed `prepare` on a branch that only added cases to existing
    // files printed `CANNOT RUN — .` until this said so. The code comes from
    // the first cannot-run finding rather than from findings[0], which may be
    // an ordinary failure that happens to be first.
    const why = result.findings.find((f) => f.level === 'cannot-run') ?? result.findings[0];
    const what = [tally, caseTally.replace(/^, and /, '')].filter((x) => x !== '').join(', ');
    out.push(
      `[${NAME}] ✗ ${why.code}  CANNOT RUN — ${what === '' ? 'nothing could be measured' : what}` +
      '. A file this gate could not run is not red; not a pass.',
    );
  } else if (result.findings.length > 0) {
    const what = result.results.length > 0
      ? `${result.results.length} added test file(s): ${tally}${caseTally}`
      : `no added test file${caseTally.replace(/^, and /, ', ')}`;
    // NOTES ARE NOT FAILURES, and this line carries the run's mark: while
    // `RC10` is a note, a run whose only finding is one exits 0 and must not
    // print `✗ 1 finding(s)` over it.
    const fails = result.findings.filter((f) => f.level === 'fail').length;
    out.push(fails > 0
      ? `[${NAME}] ✗ ${fails} finding(s) — ${what}`
      : `[${NAME}] ! ${result.findings.length} note(s), no finding — ${what}`);
  } else if (result.results.length === 0 && cases.length === 0) {
    out.push(`[${NAME}] ✓ no test file added on this branch — nothing to measure`);
  } else if (result.results.length === 0) {
    // THE VERDICTS, not just the count. This line used to say that N cases
    // "fail without this branch" whatever their verdicts were, so a crash-red
    // case — which proves only that the file cannot be imported at the base —
    // was reported in the words of the strongest result the gate has.
    out.push(
      `[${NAME}] ✓ no test file added, and ${cases.length} case(s) added to an existing file are ` +
      `red without this branch (${caseVerdicts(cases)}), against ${result.baseRef} ` +
      `(${result.base.slice(0, 8)})`,
    );
  } else {
    out.push(
      `[${NAME}] ✓ ${result.results.length} added test file(s) fail without this branch (${tally})` +
      `${caseTally}${cases.length > 0 ? ` (${caseVerdicts(cases)})` : ''} against ${result.baseRef} ` +
      `(${result.base.slice(0, 8)})`,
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

export const ARGV = { flags: ['json', 'require-tests'], options: ['config', 'root', 'base'] };

export function optionsFrom(parsed) {
  return {
    configPath: parsed.options.config ?? null,
    root: parsed.options.root ?? null,
    base: parsed.options.base ?? null,
    requireTests: parsed.flags['require-tests'] === true,
  };
}

if (isMain()) {
  let argv;
  try {
    argv = parseArgv(process.argv.slice(2), ARGV);
  } catch (err) {
    if (!(err instanceof ArgvError)) throw err;
    process.stderr.write(`[${NAME}] ✗ RC00  CANNOT RUN — ${err.message}\n`);
    process.exit(EXIT.CANNOT_RUN);
  }
  const result = await redCheck(optionsFrom(argv));
  say(`${render(result, { json: argv.flags.json === true })}\n`, result.status);
}
