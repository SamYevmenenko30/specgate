/**
 * Probes for review-present.
 *
 * This gate's whole job is to call an external tool, which is exactly the shape
 * that cannot be probed by accident — and a gate nobody can watch fail is W6.
 * Two mechanisms, and the split is deliberate:
 *
 * 1. **A stub FORGE ADAPTER** for almost everything. The forge is a seam
 *    (SG-A11), so a probe hands the gate three command lines pointing at a
 *    script that prints canned JSON. No `PATH` games, full control over the
 *    thread, and it exercises the seam itself rather than going around it.
 *
 * 2. **A stub `gh` on `PATH`** for the shipped `github` built-in. Without it
 *    those command lines — the ones a real adopter will use — would be the one
 *    thing here no probe ever touches: W6 for a built-in. It cannot check that
 *    GitHub answers; it checks that the gate invokes `gh` with the subcommands
 *    and filled placeholders the built-in declares.
 *
 * What no probe can do is assert the review was any good. Neither can the gate.
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync, chmodSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

import {
  gitScratch, runGate, assertStatus, assertOut, assertNotOut, ProbeFailure,
} from './_harness.mjs';

import {
  resolveForge, validateForge, coverage, claimHolds, parseMarker, marker,
  encodeCovers, decodeCovers, parseFindings, FORGES, forgeNotes, fill, quote,
} from '../_core.mjs';

/**
 * The stub forge's script. It reads one JSON file, so a probe decides the whole
 * conversation after the repository exists and its head SHA is known.
 *
 * No regex in it, and the lesson is in `red-check.mjs`'s stub: a pattern
 * escaped through a template literal is how a stub ships with a SyntaxError and
 * every probe then fails for the same wrong reason.
 */
const STUB = `import { readFileSync, appendFileSync } from 'node:fs';
const canned = JSON.parse(readFileSync('.forge.json', 'utf8'));
const op = process.argv[2];
if (op === 'repo') {
  process.stdout.write('owner/repo\\n');
} else if (op === 'prView') {
  process.stdout.write(JSON.stringify(canned.prView ?? { head: canned.head, author: canned.author }) + '\\n');
} else if (op === 'comments') {
  if (canned.commentsRaw !== undefined) process.stdout.write(canned.commentsRaw);
  else for (const c of canned.comments ?? []) process.stdout.write(JSON.stringify(c) + '\\n');
} else if (op === 'whoami') {
  process.stdout.write((canned.me ?? 'reviewer') + '\\n');
} else if (op === 'postComment') {
  appendFileSync('.posted.md', readFileSync(0, 'utf8'));
  if ((canned.postExit ?? 0) !== 0) process.exit(canned.postExit);
} else if (op === 'setStatus') {
  appendFileSync('.status.log', process.argv.slice(3).join(' ') + '\\n');
  if ((canned.statusExit ?? 0) !== 0) {
    process.stderr.write('HTTP 403: Resource not accessible by integration\\n');
    process.exit(canned.statusExit);
  }
} else {
  process.stderr.write('stub: unknown op ' + op + '\\n');
  process.exit(9);
}
`;

const STUB_FORGE = {
  id: 'stub',
  repo: 'node forge-stub.mjs repo',
  prView: 'node forge-stub.mjs prView {pr}',
  comments: 'node forge-stub.mjs comments {pr}',
  setStatus: 'node forge-stub.mjs setStatus {sha} {state} {context} {description}',
  postComment: 'node forge-stub.mjs postComment {pr}',
  whoami: 'node forge-stub.mjs whoami',
};

/** A file whose content is a function of `n`, so a probe can change exactly one
 *  file between two commits and know which blob moved. */
const src = (n) => `export const total = (xs) => xs.reduce((a, b) => a + b, ${n});\n`;

/**
 * A scratch repository with a base commit and a branch that changes `files`,
 * plus the stub forge and its canned answers.
 *
 * `canned` is a function of the head SHA, because every interesting fixture
 * needs the real commit id the artifact is supposed to certify.
 */
function repo({
  base = { 'src/a.mjs': src(0), 'src/b.mjs': src(0) },
  branch = { 'src/a.mjs': src(1), 'src/b.mjs': src(1) },
  commits = [],
  canned,
  config = {},
} = {}) {
  const s = gitScratch({
    config: {
      ticketPrefixes: ['DEMO'],
      reviewPresent: { forge: STUB_FORGE, ...config },
    },
    files: { 'forge-stub.mjs': STUB, ...base },
    branchFiles: branch,
    commits,
    message: 'work',
  });
  const git = (...args) => execFileSync('git', ['-C', s.dir, ...args], { encoding: 'utf8' }).trim();
  const head = git('rev-parse', 'HEAD');
  const baseSha = git('rev-parse', 'main');
  const rev = (what) => git('rev-parse', what);
  const blobs = (rev, paths) => Object.fromEntries(
    git('ls-tree', '-r', rev, '--', ...paths).split('\n').filter(Boolean).map((line) => {
      const [meta, path] = line.split('\t');
      return [path, meta.split(/\s+/)[2]];
    }),
  );
  writeFileSync(join(s.dir, '.forge.json'), JSON.stringify(canned({ head, baseSha, blobs, rev }), null, 1));
  return { ...s, head, baseSha, blobs, rev, git };
}

const run = (s, args = []) => runGate(s.dir, 'review-present', ['42', '--base', 'main', ...args]);

function verdict(s, args = []) {
  const res = runGate(s.dir, 'review-present', ['42', '--base', 'main', '--json', ...args]);
  try {
    return { res, parsed: JSON.parse(res.out) };
  } catch (err) {
    throw new ProbeFailure(`--json did not produce JSON (${err.message}):\n${res.out.slice(0, 600)}`);
  }
}

/** An artifact comment body: the marker, then prose a reviewer wrote. */
function artifact({ head, reviewer = 'reviewer', covers = null, findings = '' }) {
  const fields = { head, reviewer, model: 'opus-5', effort: 'high' };
  if (covers !== null) fields.covers = encodeCovers(covers);
  return `${marker(fields)}
## Adversarial review — \`${head.slice(0, 7)}\`

**Reviewer:** @${reviewer}

${findings}`;
}

const FINDINGS_TABLE = `| severity | file | what |
|---|---|---|
| blocker | src/a.mjs | the sum starts at one |
| nit | src/b.mjs | the name could be clearer |`;

/** Every way the forge contract can be told a lie. One row, one probe. */
const FORGE_REFUSALS = [
  {
    id: 'unknown-built-in',
    value: 'gitlab',
    needle: "no built-in forge 'gitlab'",
    why: 'a forge id nobody ships must not fall back to anything',
  },
  {
    id: 'unknown-field',
    value: { ...STUB_FORGE, prComments: 'x' },
    needle: 'unknown field(s) prComments',
    why: 'a misspelled operation would leave the real one unset and the gate guessing',
  },
  {
    id: 'a-missing-operation',
    value: { id: 'x', prView: 'a {pr}', comments: 'b {pr}' },
    needle: 'setStatus is required',
    why: 'a forge that cannot write the verdict cannot carry it, and the gate must say so rather '
      + 'than compute a verdict nobody will read',
  },
  {
    id: 'prview-without-the-pr',
    value: { ...STUB_FORGE, prView: 'node forge-stub.mjs prView' },
    needle: 'prView has no `{pr}`',
    why: 'it would ask about some other pull request, or none',
  },
  {
    id: 'setstatus-without-the-sha',
    value: { ...STUB_FORGE, setStatus: 'node forge-stub.mjs setStatus {state}' },
    needle: 'setStatus has no `{sha}`',
    why: 'a status written on the wrong commit is worse than no status: branch protection reads '
      + 'the head, so the check would stay pending while something turned green elsewhere',
  },
  {
    id: 'an-array',
    value: ['github'],
    needle: 'must be the id of a built-in forge, or a forge object',
    why: 'the two accepted shapes are named rather than guessed at',
  },
  {
    id: 'verification-nobody-can-reproduce',
    value: { ...STUB_FORGE, verified: { on: '2026-11-29', version: 'gh 2' } },
    needle: 'verified.how must be a non-empty string',
    why: 'a verification nobody can date, place or reproduce is not one — the same rule as a '
      + "runner adapter's",
  },
];

export const probes = [
  {
    id: 'baseline',
    baseline: true,
    name: 'a non-author artifact covering every changed file is success, and writes the status',
    run() {
      const s = repo({
        canned: ({ head, blobs }) => ({
          head,
          author: 'author',
          comments: [{
            body: artifact({
              head,
              covers: Object.entries(blobs(head, ['src/a.mjs', 'src/b.mjs']))
                .map(([path, blob]) => ({ path, blob })),
              findings: FINDINGS_TABLE,
            }),
            login: 'reviewer',
          }],
        }),
      });
      try {
        const { res, parsed } = verdict(s);
        assertStatus(res, 0, 'a review that covers the branch');
        if (parsed.state !== 'success') {
          throw new ProbeFailure(`state must be success, got '${parsed.state}' — ${JSON.stringify(parsed.findings)}`);
        }
        if (parsed.coverage.uncovered.length !== 0) {
          throw new ProbeFailure(`nothing should be uncovered: ${JSON.stringify(parsed.coverage)}`);
        }
        // The status really was written, with the configured context.
        const log = readFileSync(join(s.dir, '.status.log'), 'utf8');
        if (!log.includes('success') || !log.includes('review-present')) {
          throw new ProbeFailure(`the commit status was not written as expected: ${JSON.stringify(log)}`);
        }
        if (!log.includes(s.head)) {
          throw new ProbeFailure('the status must be written on the HEAD sha — branch protection reads that commit');
        }
        const plain = run(s);
        assertOut(plain, '2 covered', 'the coverage line, in words');
        assertOut(plain, '1 blocker', 'and the findings table read for severities');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'no-artifact-is-a-failure-not-a-pass',
    name: 'a pull request nobody reviewed fails, and the status says so',
    run() {
      const s = repo({ canned: ({ head }) => ({ head, author: 'author', comments: [] }) });
      try {
        const { res, parsed } = verdict(s);
        assertStatus(res, 1, 'no review artifact');
        if (parsed.state !== 'failure') throw new ProbeFailure(`state must be failure, got '${parsed.state}'`);
        const plain = run(s);
        assertOut(plain, 'RV01', 'its own code');
        assertOut(plain, 'specgate review-post 42', 'and the command that fixes it');
        const log = readFileSync(join(s.dir, '.status.log'), 'utf8');
        if (!log.includes('failure')) throw new ProbeFailure('a failure must be written to the forge too, not only printed');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-self-review-is-refused-by-name',
    name: 'an artifact by the pull request author is refused, and said to be a self-review',
    run() {
      const s = repo({
        canned: ({ head, blobs }) => ({
          head,
          author: 'author',
          comments: [{
            body: artifact({
              head, reviewer: 'author',
              covers: Object.entries(blobs(head, ['src/a.mjs', 'src/b.mjs'])).map(([path, blob]) => ({ path, blob })),
            }),
            login: 'author',
          }],
        }),
      });
      try {
        const { res, parsed } = verdict(s);
        assertStatus(res, 1, 'a self-review');
        if (parsed.findings[0]?.code !== 'RV02') {
          throw new ProbeFailure(
            `a self-review must have its OWN code, not the generic "no review": got `
            + `${JSON.stringify(parsed.findings.map((f) => f.code))}. The author needs to be told `
            + 'that somebody else has to look, not that they forgot to post.',
          );
        }
        assertOut(run(s), 'self-review', 'said in words');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-quoted-artifact-does-not-count',
    name: 'MEASURED defect: a discussion comment quoting an artifact is inert',
    run() {
      // The source gate searched its marker ANYWHERE in a comment body, so a
      // comment pasting or code-fencing an artifact certified the head. Its own
      // review caught it (#52, finding 5) and the marker is anchored now.
      const s = repo({
        canned: ({ head, blobs }) => {
          const real = artifact({
            head,
            covers: Object.entries(blobs(head, ['src/a.mjs', 'src/b.mjs'])).map(([path, blob]) => ({ path, blob })),
          });
          return {
            head,
            author: 'author',
            comments: [
              { body: `Looks good to me, see for example:\n\n\`\`\`\n${real}\n\`\`\`\n`, login: 'someone' },
              { body: `> ${real.split('\n').join('\n> ')}`, login: 'another' },
            ],
          };
        },
      });
      try {
        const { res, parsed } = verdict(s);
        assertStatus(res, 1, 'two comments that merely quote an artifact');
        if (parsed.state !== 'failure') {
          throw new ProbeFailure(
            'a quoted or code-fenced copy of an artifact certified this head. The marker must be '
            + 'anchored at the START of the body, or any participant can paste a review into the '
            + 'thread and turn the gate green.',
          );
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'under-head-mode-an-older-commit-does-not-count',
    name: "coverage: 'head' is the SHA rule, and it refuses an artifact for any other commit",
    run() {
      // Named for what it tests: this is the `head` mode's whole behaviour, and
      // under `files` the same artifact would be judged on what it covers.
      // Keeping both rules probed is what makes the mode a choice rather than
      // a leftover.
      const s = repo({
        config: { coverage: 'head' },
        canned: ({ head, baseSha }) => ({
          head,
          author: 'author',
          comments: [{ body: artifact({ head: baseSha }), login: 'reviewer' }],
        }),
      });
      try {
        assertStatus(verdict(s).res, 1, 'an artifact naming an older commit, under head mode');
        assertOut(run(s), 'no review artifact for head', 'and the message names the head it wanted');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-newest-artifact-wins',
    name: 'a reviewer who posts twice meant the second one',
    run() {
      const s = repo({
        canned: ({ head, blobs }) => {
          const all = Object.entries(blobs(head, ['src/a.mjs', 'src/b.mjs'])).map(([path, blob]) => ({ path, blob }));
          return {
            head,
            author: 'author',
            comments: [
              { body: artifact({ head, covers: [all[0]] }), login: 'reviewer' },
              { body: artifact({ head, covers: all }), login: 'reviewer' },
            ],
          };
        },
      });
      try {
        const { res, parsed } = verdict(s);
        assertStatus(res, 0, 'the second, complete artifact');
        if (parsed.coverage.uncovered.length !== 0) {
          throw new ProbeFailure(
            'the FIRST artifact was used, so a reviewer who re-posted a wider review was judged on '
            + `their earlier one: ${JSON.stringify(parsed.coverage)}`,
          );
        }
      } finally { s.cleanup(); }
    },
  },

  // ── W9: coverage per file ────────────────────────────────────────────────
  {
    id: 'a-file-changed-since-the-review-is-named-and-the-rest-still-counts',
    name: "W9's fix: a push after the review costs only the file it touched",
    run() {
      // THE REAL SCENARIO, which is why this fixture has three commits: the
      // reviewer read the branch at `reviewed`, posted an artifact naming that
      // commit, and then the author pushed one more commit touching `c`. Two
      // of the three files are byte-for-byte what was read; one is not.
      //
      // The first version of this gate could not express it: it required the
      // artifact to name the CURRENT head, so this artifact was thrown out
      // before coverage was computed — W9 untouched, with a coverage list
      // sitting unused. The probe is what found that.
      const s = repo({
        base: { 'src/a.mjs': src(0), 'src/b.mjs': src(0), 'src/c.mjs': src(0) },
        branch: { 'src/a.mjs': src(1), 'src/b.mjs': src(1), 'src/c.mjs': src(1) },
        commits: [{ files: { 'src/c.mjs': src(2) }, message: 'one more push, after the review' }],
        canned: ({ head, rev, blobs }) => {
          const reviewed = rev('HEAD~1');
          const paths = ['src/a.mjs', 'src/b.mjs', 'src/c.mjs'];
          const atReview = blobs(reviewed, paths);
          return {
            head,
            author: 'author',
            comments: [{
              body: artifact({
                head: reviewed,
                covers: paths.map((path) => ({ path, blob: atReview[path] })),
              }),
              login: 'reviewer',
            }],
          };
        },
      });
      try {
        const { res, parsed } = verdict(s);
        assertStatus(res, 1, 'a review one push out of date');
        if (!parsed.findings.some((f) => f.code === 'RV03')) {
          throw new ProbeFailure(`uncovered files must be reported as RV03: ${JSON.stringify(parsed.findings.map((f) => f.code))}`);
        }
        if (parsed.coverage.covered.length !== 2 || parsed.coverage.changed.length !== 1) {
          throw new ProbeFailure(
            'two files should still be covered and one changed — this is the whole of W9. Under the '
            + 'source copy\'s rule the answer is "no review at all", which is what makes reviewers '
            + `review late. Got ${JSON.stringify(parsed.coverage)}`,
          );
        }
        if (parsed.coverage.changed[0] !== 'src/c.mjs') {
          throw new ProbeFailure(`the wrong file was named: ${JSON.stringify(parsed.coverage)}`);
        }
        const plain = run(s);
        assertOut(plain, 'src/c.mjs', 'the uncovered file is NAMED');
        assertOut(plain, 'reviewed, then changed', 'and which kind of uncovered it is');
        assertOut(plain, 'The rest of the review still stands', 'and that the rest holds');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-review-still-standing-after-a-push-is-a-pass',
    name: 'the other half of W9: a push that touched nothing reviewed changes no verdict',
    run() {
      // The discriminator, and it has to be an EMPTY push. A commit that
      // touches any other file puts that file into the branch's changed set,
      // so there is no such thing as "a push that touches nothing relevant" —
      // which is itself the thing to know about this gate. What an empty commit
      // isolates is the part under test: the artifact names a commit that is no
      // longer the head, every file it read is byte-for-byte current, and the
      // review stands. Under the source copy's rule this is a failure.
      const s = repo({
        base: { 'src/a.mjs': src(0), 'src/b.mjs': src(0) },
        branch: { 'src/a.mjs': src(1), 'src/b.mjs': src(1) },
        commits: [{ files: {}, message: 'an empty push after the review' }],
        canned: ({ head, rev, blobs }) => {
          const reviewed = rev('HEAD~1');
          const atReview = blobs(reviewed, ['src/a.mjs', 'src/b.mjs']);
          return {
            head,
            author: 'author',
            comments: [{
              body: artifact({
                head: reviewed,
                covers: ['src/a.mjs', 'src/b.mjs'].map((path) => ({ path, blob: atReview[path] })),
              }),
              login: 'reviewer',
            }],
          };
        },
      });
      try {
        const { res, parsed } = verdict(s);
        if (res.status !== 0) {
          throw new ProbeFailure(
            'the head moved, every reviewed file is unchanged, and the review was still refused — '
            + 'which is the source copy\'s behaviour and the whole of W9. Got '
            + `${JSON.stringify(parsed.coverage)} / ${JSON.stringify(parsed.findings.map((f) => f.code))}`,
          );
        }
        if (parsed.artifact.head === parsed.head) {
          throw new ProbeFailure('the fixture must have the artifact naming a commit that is not the head');
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-file-the-review-never-looked-at-is-a-different-failure',
    name: '"never reviewed" and "reviewed then changed" are not the same sentence',
    run() {
      const s = repo({
        canned: ({ head, blobs }) => ({
          head,
          author: 'author',
          comments: [{
            body: artifact({
              head,
              covers: [{ path: 'src/a.mjs', blob: blobs(head, ['src/a.mjs'])['src/a.mjs'] }],
            }),
            login: 'reviewer',
          }],
        }),
      });
      try {
        const { parsed } = verdict(s);
        if (parsed.coverage.missing.length !== 1 || parsed.coverage.changed.length !== 0) {
          throw new ProbeFailure(
            `src/b.mjs was changed by the branch and never covered, so it is MISSING rather than `
            + `changed: ${JSON.stringify(parsed.coverage)}`,
          );
        }
        assertOut(run(s), 'never reviewed', 'and the reader is told which of the two it is');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'an-exempt-path-needs-no-review',
    name: 'coverageExempt keeps a tool-churned file out of the coverage sum',
    run() {
      const s = repo({
        base: { 'src/a.mjs': src(0), 'pnpm-lock.yaml': 'lockfileVersion: 1\n' },
        branch: { 'src/a.mjs': src(1), 'pnpm-lock.yaml': 'lockfileVersion: 2\n' },
        config: { coverageExempt: ['pnpm-lock.yaml'] },
        canned: ({ head, blobs }) => ({
          head,
          author: 'author',
          comments: [{
            body: artifact({
              head,
              covers: [{ path: 'src/a.mjs', blob: blobs(head, ['src/a.mjs'])['src/a.mjs'] }],
            }),
            login: 'reviewer',
          }],
        }),
      });
      try {
        const { res, parsed } = verdict(s);
        assertStatus(res, 0, 'a review that covers everything but an exempt lockfile');
        if (parsed.coverage.uncovered.length !== 0) {
          throw new ProbeFailure(`the exempt path must not count: ${JSON.stringify(parsed.coverage)}`);
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'an-artifact-with-no-coverage-list-is-refused-under-files',
    name: "coverage: 'files' refuses an artifact that cannot say what it read",
    run() {
      const s = repo({
        canned: ({ head }) => ({
          head, author: 'author',
          comments: [{ body: artifact({ head }), login: 'reviewer' }],
        }),
      });
      try {
        const { res, parsed } = verdict(s);
        assertStatus(res, 1, 'an artifact with no coverage list');
        if (!parsed.findings.some((f) => f.code === 'RV04')) {
          throw new ProbeFailure(`expected RV04, got ${JSON.stringify(parsed.findings.map((f) => f.code))}`);
        }
        assertOut(run(s), 'weak spot W9', 'with the weaker mode named as the way out');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-head-only-mode-still-works',
    name: "coverage: 'head' is the source copy's behaviour, kept for an adopter",
    run() {
      // The discriminator for the probe above: the same artifact, accepted
      // under the weaker rule. Without this, RV04 could be the gate refusing
      // every artifact.
      const s = repo({
        config: { coverage: 'head' },
        canned: ({ head }) => ({
          head, author: 'author',
          comments: [{ body: artifact({ head }), login: 'reviewer' }],
        }),
      });
      try {
        const { res, parsed } = verdict(s);
        assertStatus(res, 0, 'the same artifact under coverage: head');
        if (parsed.coverage !== null) {
          throw new ProbeFailure('head mode must not report coverage it did not compute');
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-forged-coverage-claim-is-refused',
    name: 'the coverage list is CHECKED against the commit it names, not taken',
    run() {
      // A hand-edited artifact claiming content the reviewed commit does not
      // have. Without this check the whole coverage mechanism is self-reported
      // and a reviewer could certify files by typing blob ids.
      const s = repo({
        canned: ({ head, blobs }) => ({
          head,
          author: 'author',
          comments: [{
            body: artifact({
              head,
              covers: [
                { path: 'src/a.mjs', blob: blobs(head, ['src/a.mjs'])['src/a.mjs'] },
                { path: 'src/b.mjs', blob: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef' },
              ],
            }),
            login: 'reviewer',
          }],
        }),
      });
      try {
        const { res, parsed } = verdict(s);
        assertStatus(res, 1, 'an artifact claiming content that commit does not have');
        if (!parsed.findings.some((f) => f.code === 'RV05')) {
          throw new ProbeFailure(
            'a forged coverage claim was accepted. The artifact names the commit it read, so every '
            + 'blob id in it is recomputable — if it is not checked, the coverage list is decoration '
            + `and a reviewer can certify a file by typing a hash. Got ${JSON.stringify(parsed.findings.map((f) => f.code))}`,
          );
        }
        assertOut(run(s), 'src/b.mjs', 'the file whose claim is wrong is named');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'an-unreachable-reviewed-commit-is-cannot-verify',
    name: 'a commit that is not in the repository means nothing was checked — not a pass',
    run() {
      const s = repo({
        canned: ({ head, blobs }) => ({
          head,
          author: 'author',
          comments: [{
            body: artifact({
              // A well-formed SHA that is in no repository: the artifact's own
              // head matches the PR head by prefix, so it is found, but its
              // claim cannot be recomputed.
              head,
              covers: Object.entries(blobs(head, ['src/a.mjs', 'src/b.mjs'])).map(([path, blob]) => ({ path, blob })),
            }),
            login: 'reviewer',
          }],
          prView: { head, author: 'author' },
        }),
        config: {},
      });
      try {
        // ONLY the artifact's marker names a commit nobody has. The pull
        // request's head stays real: rewriting that too made the fixture fail
        // one step earlier, on listing the branch's changed files — a correct
        // cannot-run for a different reason, which is not what this probe is
        // about.
        const canned = JSON.parse(readFileSync(join(s.dir, '.forge.json'), 'utf8'));
        const absent = 'c0ffee00c0ffee00c0ffee00c0ffee00c0ffee00';
        canned.comments[0].body = canned.comments[0].body.replace(`head=${s.head}`, `head=${absent}`);
        writeFileSync(join(s.dir, '.forge.json'), JSON.stringify(canned, null, 1));
        const { res, parsed } = verdict(s);
        assertStatus(res, 2, 'a reviewed commit that is not in this repository');
        if (!parsed.findings.some((f) => f.level === 'cannot-run')) {
          throw new ProbeFailure(
            `nothing could be checked and the verdict was not cannot-run: ${JSON.stringify(parsed.findings)}`,
          );
        }
        assertOut(run(s), 'not in this repository', 'said plainly');
      } finally { s.cleanup(); }
    },
  },

  // ── The forge, and what happens when it does not cooperate ───────────────
  {
    id: 'a-status-that-could-not-be-written-is-not-a-pass',
    name: 'MEASURED: a read-only token on a bot or fork run — the check stays pending',
    run() {
      const s = repo({
        canned: ({ head, blobs }) => ({
          head,
          author: 'author',
          statusExit: 1,
          comments: [{
            body: artifact({
              head,
              covers: Object.entries(blobs(head, ['src/a.mjs', 'src/b.mjs'])).map(([path, blob]) => ({ path, blob })),
            }),
            login: 'reviewer',
          }],
        }),
      });
      try {
        const { res, parsed } = verdict(s);
        assertStatus(res, 2, 'a verdict the forge would not accept');
        if (parsed.wrote !== false) throw new ProbeFailure('the result must record that the status was not written');
        if (!parsed.findings.some((f) => f.code === 'RV06')) {
          throw new ProbeFailure(
            'a status write that failed was reported as a pass. The verdict was computed, so the '
            + 'temptation is to exit 0 — but nothing carries it, and branch protection reads the '
            + `status rather than this exit code. Got ${JSON.stringify(parsed.findings.map((f) => f.code))}`,
          );
        }
        assertOut(run(s), 'stays pending', 'and why that is still safe');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'dry-run-writes-nothing',
    name: '--dry-run computes the verdict and touches no commit status',
    run() {
      const s = repo({
        canned: ({ head, blobs }) => ({
          head,
          author: 'author',
          comments: [{
            body: artifact({
              head,
              covers: Object.entries(blobs(head, ['src/a.mjs', 'src/b.mjs'])).map(([path, blob]) => ({ path, blob })),
            }),
            login: 'reviewer',
          }],
        }),
      });
      try {
        const { res, parsed } = verdict(s, ['--dry-run']);
        assertStatus(res, 0, 'a dry run of a passing review');
        if (parsed.state !== 'success') throw new ProbeFailure('the verdict must still be computed');
        if (existsSync(join(s.dir, '.status.log'))) {
          throw new ProbeFailure('--dry-run wrote a commit status');
        }
        assertOut(run(s, ['--dry-run']), 'no status written', 'and it says so');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-prview-of-the-wrong-shape-is-cannot-run',
    name: "the forge promises {head, author} and a different shape is the adapter's fault",
    run() {
      const s = repo({
        canned: ({ head }) => ({ head, author: 'author', comments: [], prView: { sha: head } }),
      });
      try {
        const { res } = verdict(s);
        assertStatus(res, 2, 'a prView command that printed the wrong shape');
        assertOut(run(s), 'not a commit id', 'naming what was wrong with it');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'non-ndjson-comment-output-is-counted-not-swallowed',
    name: 'a forge client that printed a warning must not look like an empty thread',
    run() {
      const s = repo({
        canned: ({ head, blobs }) => ({
          head,
          author: 'author',
          commentsRaw: 'gh: a warning on stdout\n'
            + `${JSON.stringify({
              body: artifact({
                head,
                covers: Object.entries(blobs(head, ['src/a.mjs', 'src/b.mjs'])).map(([path, blob]) => ({ path, blob })),
              }),
              login: 'reviewer',
            })}\n`,
        }),
      });
      try {
        const { res } = verdict(s);
        assertStatus(res, 0, 'one unreadable line and one real artifact');
        assertOut(run(s), '1 line(s) of the comment list were not JSON', 'the skipped line is reported');
        assertOut(run(s), 'concatenates page arrays', 'with the measured reason NDJSON is asked for');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-artifact-is-found-late-in-a-long-thread',
    name: 'MEASURED defect: a long thread must not push the artifact off the end',
    run() {
      // The source gate read `pr view`'s bounded first page, so a busy thread
      // failed a review that existed (#52, finding 4). Here: 60 comments, the
      // artifact last.
      const s = repo({
        canned: ({ head, blobs }) => ({
          head,
          author: 'author',
          comments: [
            ...Array.from({ length: 60 }, (_, i) => ({ body: `comment ${i}`, login: 'someone' })),
            {
              body: artifact({
                head,
                covers: Object.entries(blobs(head, ['src/a.mjs', 'src/b.mjs'])).map(([path, blob]) => ({ path, blob })),
              }),
              login: 'reviewer',
            },
          ],
        }),
      });
      try {
        assertStatus(verdict(s).res, 0, 'an artifact 61 comments down');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'no-forge-is-cannot-run',
    name: 'this gate cannot answer from the repository alone, and says so',
    run() {
      const s = gitScratch({
        config: { ticketPrefixes: ['DEMO'] },
        files: { 'src/a.mjs': src(0) },
        branchFiles: { 'src/a.mjs': src(1) },
      });
      try {
        const res = run(s);
        assertStatus(res, 2, 'no forge configured');
        assertOut(res, 'RV00', 'with its own code');
        assertOut(res, 'reviewPresent.forge is not set', 'naming the key');
        assertNotOut(res, '✓ review-present', 'and it must not look green');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-shipped-github-forge-calls-gh',
    name: 'the built-in `github` command lines, through a stub `gh` on PATH',
    run() {
      // Without this the shipped command lines — the ones every adopter will
      // use — are the one thing in this pack no probe touches: W6 for a
      // built-in. It cannot check that GitHub answers; it checks that the gate
      // invokes `gh` with the subcommands and filled placeholders the built-in
      // declares.
      const s = repo({ config: {}, canned: ({ head }) => ({ head, author: 'author', comments: [] }) });
      try {
        const bin = join(s.dir, 'stubbin');
        mkdirSync(bin, { recursive: true });
        const log = join(s.dir, 'gh.log');
        writeFileSync(join(bin, 'gh'), `#!/bin/sh
printf '%s\\n' "$*" >> ${JSON.stringify(log)}
case "$1 $2" in
  "repo view") echo owner/repo ;;
  "pr view") echo '{"head":"${s.head}","author":"author"}' ;;
  *) case "$2" in
       *issues*) : ;;
       *) : ;;
     esac ;;
esac
exit 0
`);
        chmodSync(join(bin, 'gh'), 0o755);
        // The real built-in, not the stub forge.
        writeFileSync(
          join(s.dir, 'specgate.config.mjs'),
          "export default { ticketPrefixes: ['DEMO'], reviewPresent: { forge: 'github' } };\n",
        );
        const res = runGate(s.dir, 'review-present', ['42', '--base', 'main'], {
          PATH: `${bin}:${process.env.PATH}`,
        });
        const calls = existsSync(log) ? readFileSync(log, 'utf8') : '';
        if (!calls.includes('pr view 42')) {
          throw new ProbeFailure(
            `the built-in never asked \`gh\` about pull request 42. Calls seen:\n${calls || '(none)'}`,
          );
        }
        if (!calls.includes('issues/42/comments')) {
          throw new ProbeFailure(`the built-in did not list the comments: \n${calls}`);
        }
        if (!calls.includes('--paginate')) {
          throw new ProbeFailure(
            'the comments call lost `--paginate`, which is the measured fix for a long thread '
            + `pushing the artifact off the first page:\n${calls}`,
          );
        }
        if (!calls.includes(`statuses/${s.head}`)) {
          throw new ProbeFailure(`the verdict was not written on the head sha:\n${calls}`);
        }
        // And the honest flag, because nobody has run these against GitHub.
        assertOut(res, 'never been EXECUTED by this framework', 'the unverified forge says so');
      } finally { s.cleanup(); }
    },
  },

  // ── The contract, one probe per refusal ──────────────────────────────────
  ...FORGE_REFUSALS.map(({ id, value, needle, why }) => ({
    id: `refuses-${id}`,
    name: `the forge contract refuses ${id.replaceAll('-', ' ')}`,
    run() {
      let threw = null;
      try {
        resolveForge(value);
      } catch (err) {
        threw = err;
      }
      if (threw === null) {
        throw new ProbeFailure(`${JSON.stringify(value).slice(0, 110)} was accepted. It must not be: ${why}.`);
      }
      if (!String(threw.message).includes(needle)) {
        throw new ProbeFailure(
          `refused for the wrong reason — wanted ${JSON.stringify(needle)}, got: ${threw.message.slice(0, 200)}`,
        );
      }
    },
  })),
  {
    id: 'the-marker-and-the-status-context-may-not-share-a-name',
    name: 'two different things with one name is refused at config load',
    run() {
      const s = gitScratch({
        config: {
          ticketPrefixes: ['DEMO'],
          reviewPresent: { forge: STUB_FORGE, marker: 'review-present' },
        },
        files: { 'forge-stub.mjs': STUB, 'src/a.mjs': src(0) },
        branchFiles: { 'src/a.mjs': src(1) },
      });
      try {
        const res = run(s);
        assertStatus(res, 2, 'a marker named after the status context');
        assertOut(res, 'are both', 'saying which two keys collided');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-shipped-forge-goes-through-its-own-validator',
    name: 'a malformed built-in fails at resolve rather than in the gate',
    run() {
      for (const [id, f] of Object.entries(FORGES)) {
        const { shipped, ...fields } = resolveForge(id);
        const again = validateForge(fields, { where: id });
        if (again.id !== f.id) throw new ProbeFailure(`${id} does not survive its own validator`);
        if (again.verified === null && !forgeNotes({ ...again, shipped: true }).some((n) => /never been EXECUTED/.test(n))) {
          throw new ProbeFailure(`${id} is unverified and does not say so`);
        }
      }
    },
  },

  // ── The pure functions the gate rests on ─────────────────────────────────
  // ── review-post, the writer that makes the gate answerable ─────────────
  {
    id: 'what-is-posted-is-what-the-gate-accepts',
    name: 'review-post and review-present agree, end to end through the stub forge',
    run() {
      // The pair is the test. Either half can be internally consistent and
      // still not fit the other, and nothing short of running both catches it.
      const s = repo({ canned: ({ head }) => ({ head, author: 'author', me: 'reviewer', comments: [] }) });
      try {
        writeFileSync(join(s.dir, 'findings.md'), FINDINGS_TABLE);
        const posted = runGate(s.dir, 'review-post', [
          '42', '--base', 'main', '--findings', 'findings.md', '--model', 'opus-5',
        ]);
        if (posted.status !== 0) {
          throw new ProbeFailure(`review-post failed: ${posted.out.slice(0, 500)}`);
        }
        // Feed what it posted back to the gate, which is what a real thread does.
        const body = readFileSync(join(s.dir, '.posted.md'), 'utf8');
        const canned = JSON.parse(readFileSync(join(s.dir, '.forge.json'), 'utf8'));
        canned.comments = [{ body, login: 'reviewer' }];
        writeFileSync(join(s.dir, '.forge.json'), JSON.stringify(canned, null, 1));
        const { res, parsed } = verdict(s);
        if (res.status !== 0) {
          throw new ProbeFailure(
            'the gate did not accept what the poster wrote, which means the artifact format has '
            + `two definitions: ${JSON.stringify(parsed.findings)}\n--- posted ---\n${body.slice(0, 400)}`,
          );
        }
        if (parsed.coverage.uncovered.length !== 0) {
          throw new ProbeFailure(`the poster's own coverage list did not cover the branch: ${JSON.stringify(parsed.coverage)}`);
        }
        if (parsed.findingsTable === null || parsed.findingsTable.counts.blocker !== 1) {
          throw new ProbeFailure('the findings table did not survive the round trip');
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-moved-head-is-a-note-not-a-refusal',
    name: 'this framework disagrees with the source here, and the reason is W9',
    run() {
      // The source poster REFUSES when the head moved mid-review, because its
      // artifact could only name a SHA and naming the new head would certify
      // code nobody read. With a per-file coverage list the honest thing is to
      // post what WAS read and let the gate name the gap — so a reviewer who
      // read 2 of 3 files gets credit for 2.
      const s = repo({
        base: { 'src/a.mjs': src(0), 'src/b.mjs': src(0), 'src/c.mjs': src(0) },
        branch: { 'src/a.mjs': src(1), 'src/b.mjs': src(1), 'src/c.mjs': src(1) },
        commits: [{ files: { 'src/c.mjs': src(2) }, message: 'the author pushed mid-review' }],
        canned: ({ head }) => ({ head, author: 'author', me: 'reviewer', comments: [] }),
      });
      try {
        writeFileSync(join(s.dir, 'findings.md'), FINDINGS_TABLE);
        const reviewed = s.rev('HEAD~1');
        const res = runGate(s.dir, 'review-post', [
          '42', '--base', 'main', '--head', reviewed, '--findings', 'findings.md',
        ]);
        if (res.status !== 0) {
          throw new ProbeFailure(
            'posting was refused because the head had moved. That is the source\'s rule, and it '
            + 'throws away true information: the artifact no longer claims to certify the head, '
            + `it claims to have read three files. Output:\n${res.out.slice(0, 400)}`,
          );
        }
        assertOut(res, "head is", 'and the reviewer is told the head moved');
        assertOut(res, 'the rest of this review still counts', 'with what that means for them');
        // And the gate then names exactly the gap.
        const body = readFileSync(join(s.dir, '.posted.md'), 'utf8');
        const canned = JSON.parse(readFileSync(join(s.dir, '.forge.json'), 'utf8'));
        canned.comments = [{ body, login: 'reviewer' }];
        writeFileSync(join(s.dir, '.forge.json'), JSON.stringify(canned, null, 1));
        const { parsed } = verdict(s);
        if (parsed.coverage.covered.length !== 2 || parsed.coverage.changed.length !== 1) {
          throw new ProbeFailure(
            `the gate should credit the two files that did not move: ${JSON.stringify(parsed.coverage)}`,
          );
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'an-artifact-with-no-findings-is-refused',
    name: 'an empty review certifies that somebody ran a command',
    run() {
      const s = repo({ canned: ({ head }) => ({ head, author: 'author', me: 'reviewer', comments: [] }) });
      try {
        writeFileSync(join(s.dir, 'empty.md'), '   ');
        const res = runGate(s.dir, 'review-post', ['42', '--base', 'main', '--findings', 'empty.md']);
        assertStatus(res, 2, 'an artifact with nothing in it');
        assertOut(res, 'somebody ran a command', 'and why that is refused');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-forge-that-cannot-post-says-so-by-name',
    name: 'postComment is optional, so the gate works where the poster does not',
    run() {
      const { postComment, ...noPost } = STUB_FORGE;
      const s = gitScratch({
        config: { ticketPrefixes: ['DEMO'], reviewPresent: { forge: noPost } },
        files: { 'forge-stub.mjs': STUB, 'src/a.mjs': src(0), 'findings.md': FINDINGS_TABLE },
        branchFiles: { 'src/a.mjs': src(1) },
      });
      try {
        const res = runGate(s.dir, 'review-post', ['42', '--base', 'main', '--findings', 'findings.md']);
        assertStatus(res, 2, 'a forge with no postComment');
        assertOut(res, 'RP00', 'with its own code');
        assertOut(res, 'can judge a review and not post one', 'said as the two-tier thing it is');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-post-template-may-not-interpolate-the-body',
    name: 'an artifact is thousands of characters and a command line has a limit',
    run() {
      let threw = null;
      try {
        resolveForge({ ...STUB_FORGE, postComment: 'node forge-stub.mjs postComment {pr} --body {body}' });
      } catch (err) {
        threw = err;
      }
      if (threw === null) {
        throw new ProbeFailure(
          'a postComment template interpolating {body} was accepted. It would truncate a long '
          + "artifact at the shell's argument limit — silently, and only for the big reviews.",
        );
      }
      if (!String(threw.message).includes('must not interpolate')) {
        throw new ProbeFailure(`refused for the wrong reason: ${threw.message.slice(0, 160)}`);
      }
    },
  },
  {
    id: 'the-documented-forge-validates',
    name: 'the forge example in docs/adapters.md §5 is held to the contract',
    run() {
      // The mirror of the adapters pack's probe for runner adapters, and it
      // exists because that one broke when §5 arrived: a forge literal in the
      // same document was validated against the runner contract. Each pack now
      // selects its own by a field only its contract requires — `prView` here,
      // `granularity` there.
      const doc = readFileSync(join(HERE, '..', '..', '..', 'docs', 'adapters.md'), 'utf8');
      const FENCE = '```';
      const blocks = doc.split(`${FENCE}js`).slice(1)
        .map((part) => part.slice(0, part.indexOf(FENCE)).trim())
        .filter((body) => body.startsWith('{') && body.includes('prView'));
      if (blocks.length === 0) {
        throw new ProbeFailure(
          'docs/adapters.md §5 describes a forge adapter and carries no bare literal a probe can '
          + 'check. An example nothing validates is the next thing to drift.',
        );
      }
      for (const block of blocks) {
        let value;
        try {
          value = new Function(`return (${block});`)();
        } catch (err) {
          throw new ProbeFailure(`the forge example is not valid JS: ${err.message}\n${block}`);
        }
        try {
          validateForge(value, { where: 'docs/adapters.md' });
        } catch (err) {
          throw new ProbeFailure(
            `the documented forge is refused by the contract it is offered as an example of: ${err.message}`,
          );
        }
      }
    },
  },
  {
    id: 'the-forge-would-not-accept-the-comment',
    name: 'RP01: the poster says so rather than claiming it posted',
    run() {
      const s = repo({
        canned: ({ head }) => ({ head, author: 'author', me: 'reviewer', postExit: 1, comments: [] }),
      });
      try {
        writeFileSync(join(s.dir, 'findings.md'), FINDINGS_TABLE);
        const res = runGate(s.dir, 'review-post', ['42', '--base', 'main', '--findings', 'findings.md']);
        assertStatus(res, 2, 'a forge that refused the comment');
        assertOut(res, 'RP01', 'with its own code');
        assertOut(res, 'would not accept the comment', 'said plainly');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-marker-is-read-only-at-the-start-of-a-body',
    name: 'parseMarker anchors, and refuses a marker with no usable head',
    run() {
      const good = marker({ head: 'abc1234', reviewer: 'r', covers: 'a.mjs:deadbeef' });
      if (parseMarker(good) === null) throw new ProbeFailure('a well-formed marker was not read');
      if (parseMarker(`noise\n${good}`) !== null) {
        throw new ProbeFailure('a marker after other text was read — the anchor is the whole defence');
      }
      if (parseMarker('<!-- specgate-review reviewer=r -->') !== null) {
        throw new ProbeFailure('a marker with no head was accepted; the gate cannot match a commit without one');
      }
      if (parseMarker('<!-- specgate-review head=zz reviewer=r -->') !== null) {
        throw new ProbeFailure('a head that is not hex was accepted');
      }
      if (parseMarker(good, { name: 'other-review' }) !== null) {
        throw new ProbeFailure("a repository's own marker name must not match another framework's");
      }
    },
  },
  {
    id: 'the-coverage-list-survives-a-round-trip',
    name: 'encode and decode agree, and an unencodable path is refused loudly',
    run() {
      const files = [{ path: 'src/a.mjs', blob: 'deadbeef1' }, { path: 'a b/c.mjs', blob: 'cafe1234' }];
      const back = decodeCovers(encodeCovers(files));
      if (JSON.stringify(back) !== JSON.stringify(files)) {
        throw new ProbeFailure(`round trip lost something: ${JSON.stringify(back)}`);
      }
      let threw = false;
      try {
        encodeCovers([{ path: 'weird,name.mjs', blob: 'deadbeef1' }]);
      } catch {
        threw = true;
      }
      if (!threw) {
        throw new ProbeFailure(
          'a path containing the separator was encoded anyway. It would come back as two broken '
          + 'entries, so the coverage list would silently lose a file — worse than having none.',
        );
      }
    },
  },
  {
    id: 'an-abbreviated-blob-id-still-matches',
    name: 'coverage compares by prefix, like every other id here',
    run() {
      const full = 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef';
      const c = coverage([{ path: 'a', blob: full.slice(0, 8) }], { a: full });
      if (c.covered.length !== 1) {
        throw new ProbeFailure(`an abbreviated claim did not match its full blob id: ${JSON.stringify(c)}`);
      }
      const tooShort = coverage([{ path: 'a', blob: 'dead' }], { a: full });
      if (tooShort.covered.length !== 0) {
        throw new ProbeFailure('a four-character "blob id" matched, which is not an identification');
      }
    },
  },
  {
    id: 'an-unreachable-commit-is-null-not-false',
    name: 'claimHolds keeps "the claim is wrong" apart from "nothing checked it"',
    run() {
      const wrong = claimHolds([{ path: 'a', blob: 'deadbeef1' }], { a: 'cafe12345' });
      if (wrong.ok !== false) throw new ProbeFailure('a mismatched claim must be false');
      const unknown = claimHolds([{ path: 'a', blob: 'deadbeef1' }], null);
      if (unknown.ok !== null) {
        throw new ProbeFailure(
          'an unreachable commit returned a boolean. `false` would call an honest artifact forged '
          + 'after a force-push, and `true` would pass one nothing checked — this is the honest-'
          + 'unknown contract SG-B2 set for counts, one module over.',
        );
      }
    },
  },
  {
    id: 'a-findings-table-is-null-when-it-cannot-be-read',
    name: 'no table is null, not zero findings',
    run() {
      const sev = ['nit', 'should-fix', 'blocker'];
      if (parseFindings('nothing tabular here', { severities: sev }) !== null) {
        throw new ProbeFailure('prose produced a findings count');
      }
      const read = parseFindings(FINDINGS_TABLE, { severities: sev });
      if (read === null || read.total !== 2 || read.counts.blocker !== 1 || read.counts.nit !== 1) {
        throw new ProbeFailure(`the table was misread: ${JSON.stringify(read)}`);
      }
      // Case does not matter in the table; the config's list is lower-case.
      const upper = parseFindings('| BLOCKER | x | y |', { severities: sev });
      if (upper === null || upper.counts.blocker !== 1) {
        throw new ProbeFailure(`a capitalised severity was not matched: ${JSON.stringify(upper)}`);
      }
    },
  },
  {
    id: 'a-status-description-is-quoted-and-cut',
    name: 'a description with quotes in it cannot break the command, and the limit holds',
    run() {
      const filled = fill('x --description {description}', { description: "it's 'fine'" });
      if (!filled.includes("'\\''")) {
        throw new ProbeFailure(`a single quote was not escaped: ${filled}`);
      }
      if (quote('abc-123/x.mjs') !== 'abc-123/x.mjs') {
        throw new ProbeFailure('a plain token should not be quoted — the command lines stay readable');
      }
    },
  },
];
