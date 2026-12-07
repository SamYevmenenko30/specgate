/**
 * test-files.mjs — the ONE classification of a path. What counts as a test,
 * what merely decides whether tests run, and what is implementation.
 *
 * Every gate downstream of this one — test-guard today, red-check and the
 * lanes later — asks the same question of a path, and a path classified twice
 * is a path that slips between two gates. The four source repositories ask it
 * four times: 23 exported helpers in one, 10 in another, 3 in a third, an
 * inline regex in the fourth, and 6 names shared between the two largest.
 *
 * Pure, synchronous, touches no filesystem: it answers about the SHAPE of a
 * path, not about a file that exists. Everything repository-specific arrives in
 * `config.testFiles` — there is no convention hard-coded here that a repository
 * cannot restate.
 *
 * ── Two tiers, and the second one is opt-in ─────────────────────────────────
 *
 * TIER 1, every JavaScript repository, zero config: a file whose name carries
 * a test suffix is a `test`. That alone is what test-guard needs to do its job,
 * and it is why this module is adoptable on day one in a repository that has
 * never heard of a spec.
 *
 * TIER 2, a declared LANE: `testFiles.lanes` names a directory whose tests
 * belong to specs. Inside a lane, a path that matches no legal form is
 * `unclassified-test` — CANNOT VERIFY, never green and never silently skipped.
 * That strictness is the point of a lane and the reason it is opt-in: a
 * repository that declared no lane gets no CANNOT VERIFY from this module, and
 * a gate that said CANNOT VERIFY about every file in a repository that never
 * opted in would be a gate people switch off in an afternoon.
 *
 * MEASURED, in the source repository that has lanes: a helper a spec test
 * imported (`packages/core/test/TSK-001/helpers.ts`), in no support directory
 * and matching no legal form, was modified over a range and the gate printed
 * "no change to an established file ✓" and exited 0. The unnameable form is
 * reported with its cure rather than skipped.
 *
 * ── What is GUARDED, and why each form is on the list ───────────────────────
 *
 *   test / spec-test   the assertions themselves
 *   skeleton           spec-less by design: never red-checked, still declared
 *   support            a helper can fabricate green without one test changing
 *   test-config        narrowing an `include` throws tests OUT of the run
 *                      without touching a single test file, and the run still
 *                      says PASS
 *   snapshot           `--update` rewrites the ASSERTION, silently and in bulk.
 *                      A `.snap` holds the expected value; this row does not
 *                      follow by analogy from the companion files other
 *                      ecosystems guard (a Unity `.meta` holds a guid and is
 *                      importer churn), and a naive port that treated them
 *                      alike would open a hole exactly the size of a rewritten
 *                      assertion.
 *
 * ── Implementation is defined deliberately, in one of two ways ──────────────
 *
 * `testFiles.impl` non-empty — POSITIVE, and that is the better one. In a
 * monorepo a negative definition (`not guarded`) counts the lockfile, the
 * specs, `.github/**` and every README as implementation, so an ordinary
 * test-phase commit that touches its own spec reads as a mixed commit. A rule
 * that cries wolf gets switched off.
 *
 * `testFiles.impl` empty — BY EXCLUSION: anything not guarded and not matching
 * `testFiles.neutral`. Adoptable with no configuration at all, and weaker.
 * Which definition was used is printed in the verdict, never assumed.
 */

import { globMatcher } from './glob.mjs';

/** Closed vocabulary of `classify().form`. Nothing outside this list is returned. */
export const FORMS = [
  'test',
  'spec-test',
  'skeleton',
  'support',
  'test-config',
  'snapshot',
  'unclassified-test',
  'not-a-test',
  'invalid',
];

/** Forms whose presence is CANNOT VERIFY for the caller: a test nobody can place. */
export const CANNOT_VERIFY_FORMS = new Set(['unclassified-test', 'invalid']);

/** Forms a change to which must be declared. */
export const GUARDED_FORMS = new Set([
  'test', 'spec-test', 'skeleton', 'support', 'test-config', 'snapshot',
]);

/** Forms that HOLD cases — the jurisdiction of a case-level gate. */
export const CASE_FORMS = new Set(['test', 'spec-test', 'skeleton']);

const SPEC_DIR_RE = /^([A-Z][A-Z0-9]{1,9})-(\d+)$/;
// `S<n>_<kebab-slug>`: no leading zero on the number, lowercase slug.
const S_CASE_RE = /^S([1-9]\d*)_([a-z0-9]+(?:-[a-z0-9]+)*)(\.[^.]+(?:\.[^.]+)*)$/;

function normalize(input) {
  if (typeof input !== 'string') return { ok: false, reason: 'path is not a string' };
  let p = input.replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  while (p.startsWith('./')) p = p.slice(2);
  if (p === '' || p === '.') return { ok: false, reason: 'empty path' };
  if (p.startsWith('/')) return { ok: false, reason: 'absolute path — classify() takes repo-relative paths' };
  if (/^[A-Za-z]:/.test(p)) return { ok: false, reason: 'drive-qualified path — classify() takes repo-relative paths' };
  if (p.split('/').includes('..')) return { ok: false, reason: '".." segment — classify() takes repo-relative paths' };
  if (p.endsWith('/')) return { ok: false, reason: 'directory path, not a file' };
  return { ok: true, path: p };
}

function blank(path, form, extra = {}) {
  return {
    path,
    form,
    lane: null,
    specId: null,
    assertionId: null,
    assertionNumber: null,
    slug: null,
    ext: null,
    guarded: GUARDED_FORMS.has(form),
    cannotVerify: CANNOT_VERIFY_FORMS.has(form),
    holdsCases: CASE_FORMS.has(form),
    reason: null,
    ...extra,
  };
}

/**
 * Compile the pattern lists once. A gate classifies every changed path and, for
 * the inert-test scan, every test file in the tree; recompiling a dozen globs
 * per path is the difference between a gate people run and one they skip.
 */
export function classifier(tf) {
  const ignore = globMatcher(tf.ignore);
  const config = globMatcher(tf.configFiles);
  const snapshot = globMatcher(tf.snapshots);
  const impl = tf.impl.length > 0 ? globMatcher(tf.impl) : null;
  const neutral = globMatcher(tf.neutral);
  const lanes = tf.lanes.map((lane) => ({
    ...lane,
    // The lane's own names first: they are what its failure messages offer as
    // the cure, and a message that named the global `__`-fenced directories
    // would be telling the author to create a directory this tree does not use.
    supportSet: new Set([...(lane.supportDirs ?? []), ...tf.supportDirs]),
    caseRe: lane.caseFilePattern ? new RegExp(lane.caseFilePattern) : null,
  }));
  const supportSet = new Set(tf.supportDirs);
  const testSuffix = (file) => tf.test.find((s) => file.endsWith(s)) ?? null;

  function classify(input) {
    const n = normalize(input);
    if (!n.ok) {
      return blank(typeof input === 'string' ? input : String(input), 'invalid', { reason: n.reason });
    }
    const path = n.path;
    if (ignore(path)) return blank(path, 'not-a-test', { reason: 'matches testFiles.ignore' });

    // A dot-prefixed segment is invisible to every gate walk, so classifying
    // one as a TEST would raise a verdict over a file no runner collects. The
    // skip rule and the classification say the same thing in one place.
    const parts = path.split('/');
    if (parts.some((seg) => seg.startsWith('.'))) {
      return blank(path, 'not-a-test', {
        reason: 'a dot-prefixed path segment is invisible to every gate walk',
      });
    }
    const file = parts[parts.length - 1];

    if (snapshot(path)) return blank(path, 'snapshot', { ext: '.snap' });
    if (config(path) || config(file)) return blank(path, 'test-config');

    // Which lane's jurisdiction, if any. Longest directory first, so a lane
    // nested inside another lane's tree wins over its parent.
    const lane = lanes
      .filter((l) => path.startsWith(`${l.dir}/`))
      .sort((a, b) => b.dir.length - a.dir.length)[0] ?? null;

    if (lane === null) {
      // The NAME decides first: a file called `*.test.ts` inside `__tests__/`
      // is a test, not a helper — the runner collects it either way, and one
      // measured repository's classifier says exactly that (`isTestSupport`
      // there is explicitly `!isTestFile(f) && …`). A file in such a directory
      // whose name does NOT say test is the helper.
      const suffix = testSuffix(file);
      if (suffix !== null) return blank(path, 'test', { ext: suffix });
      if (parts.length >= 2 && parts.slice(0, -1).some((seg) => supportSet.has(seg))) {
        return blank(path, 'support');
      }
      return blank(path, 'not-a-test');
    }

    const rel = path.slice(lane.dir.length + 1);
    const relParts = rel.split('/');
    const laneExt = lane.ext.find((e) => file.endsWith(e)) ?? null;

    // Support and fixtures at any depth under the lane.
    if (relParts.length >= 2 && relParts.slice(0, -1).some((seg) => lane.supportSet.has(seg))) {
      const spec = relParts.find((seg) => SPEC_DIR_RE.test(seg)) ?? null;
      return blank(path, 'support', { lane: lane.name, specId: spec });
    }

    // Skeleton fixtures: exactly one level deep, so `skeleton/` cannot grow a
    // tree of spec-less tests nobody red-checks.
    if (lane.skeletonDir !== null && relParts[0] === lane.skeletonDir) {
      if (relParts.length !== 2) {
        return unclassified(path, lane,
          `skeleton fixtures live one level deep: ${lane.dir}/${lane.skeletonDir}/<name>${lane.ext[0]}`);
      }
      if (laneExt === null) return unclassified(path, lane, extReason(lane, file));
      return blank(path, 'skeleton', { lane: lane.name, ext: laneExt });
    }

    const depth = lane.specDir === 'ticket' ? 2 : 1;
    if (relParts.length !== depth) {
      return unclassified(path, lane, lane.specDir === 'ticket'
        ? `the only shapes in this lane are ${lane.dir}/<TICKET-n>/<case file>` +
          (lane.skeletonDir ? `, ${lane.dir}/${lane.skeletonDir}/<name>` : '') +
          ` and a ${[...lane.supportSet].slice(0, 3).join('/')} directory`
        : `a test in this lane sits directly in ${lane.dir}/ (got ${relParts.length} levels)`);
    }

    let specId = null;
    if (lane.specDir === 'ticket') {
      if (!SPEC_DIR_RE.test(relParts[0])) {
        return unclassified(path, lane, `a spec directory must be <TICKET>-<n> (got "${relParts[0]}")`);
      }
      specId = relParts[0];
    }
    if (laneExt === null) return unclassified(path, lane, extReason(lane, file), specId);

    if (lane.caseRe !== null) {
      const m = lane.caseRe.exec(file);
      if (m === null) {
        return unclassified(path, lane,
          `a case file in this lane must match ${lane.caseFilePattern} (got "${file}")`, specId);
      }
      const groups = m.groups ?? {};
      return blank(path, 'spec-test', {
        lane: lane.name, specId, ext: laneExt,
        // A pattern may capture the bare number (`S(?<assertion>\d+)_`) or the
        // whole id. Both arrive as the same `S<n>`.
        assertionId: groups.assertion ? (/^S/i.test(groups.assertion) ? groups.assertion : `S${groups.assertion}`) : null,
        assertionNumber: groups.assertion ? Number(String(groups.assertion).replace(/^S/i, '')) : null,
        slug: groups.slug ?? null,
      });
    }
    if (lane.caseFile === 'S<n>_<slug>') {
      const m = S_CASE_RE.exec(file);
      if (m === null) {
        return unclassified(path, lane,
          `a case file must be S<n>_<kebab-slug>${lane.ext[0]} (got "${file}"; S<n> carries no ` +
          'leading zero, the slug is lowercase a-z0-9 and hyphens)', specId);
      }
      return blank(path, 'spec-test', {
        lane: lane.name, specId, ext: laneExt,
        assertionId: `S${m[1]}`, assertionNumber: Number(m[1]), slug: m[2],
      });
    }
    return blank(path, 'spec-test', { lane: lane.name, specId, ext: laneExt });
  }

  function extReason(lane, file) {
    const dirs = [...lane.supportSet].slice(0, 3).join(', ');
    return `lane '${lane.name}' collects ${lane.ext.join(', ')} — "${file}" is not collected, ` +
      'so no runner would ever see it. If it holds cases, name it so the lane collects it; if it ' +
      `is a helper, move it into a ${dirs} directory, where it is guarded as support instead.`;
  }

  function unclassified(path, lane, reason, specId = null) {
    return blank(path, 'unclassified-test', { lane: lane.name, specId, reason });
  }

  return {
    classify,
    form: (p) => classify(p).form,
    isGuarded: (p) => classify(p).guarded,
    isTestFile: (p) => classify(p).holdsCases,
    isSpecTest: (p) => classify(p).form === 'spec-test',
    cannotVerify: (p) => classify(p).cannotVerify,
    /**
     * Is this path implementation — the thing a mixed commit mixes tests with?
     * `true`/`false` from `testFiles.impl` when it is declared; otherwise by
     * exclusion. Never derived from "not a test" alone: see the header.
     */
    isImpl: (p) => {
      const n = normalize(p);
      if (!n.ok) return false;
      if (impl !== null) return impl(n.path);
      if (classify(n.path).guarded) return false;
      return !neutral(n.path) && !neutral(n.path.split('/').pop());
    },
    implDefinition: impl === null ? 'exclusion' : 'declared',
  };
}

/** One path, one answer, for a caller with no walk to amortise over. */
export function classify(path, tf) {
  return classifier(tf).classify(path);
}
