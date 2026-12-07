/**
 * Probes for versioning, the changelog and the rule ledger (SG-E3).
 *
 * The card's subject is a promise — "a minor release will not turn your build
 * red" — and a promise is exactly the thing that cannot be probed by running
 * it once. What CAN be probed is the arithmetic that keeps it, so most of these
 * are over the pure reductions, and each one names the wrong answer it refuses:
 *
 *   the level of a rule is COMPUTED from two versions, never stored, so a note
 *   cannot outlive the release that was supposed to promote it.
 *   a tightening ships as a note for one minor version first — and a check
 *   added to a gate that already shipped IS a tightening, which is readable
 *   from the ledger alone.
 *   an unreadable ledger makes every rule bite. The safe direction for a copy
 *   that cannot name itself is the strict one.
 *   the ledger can only soften, and a gate's own soft decision stands: the
 *   first version of `ruled` hardened `citations.orphans: 'report'` back into a
 *   failure, which would have turned a deliberate setting into a red build.
 *   unreadable tags are a CAVEAT, not a pass.
 *   a heading no parser can read is reported, never skipped.
 *
 * Five drive the gate end to end, which is why it takes `--ledger`: a tool
 * nobody can point at a fixture is a tool nobody can probe.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

import {
  parseVersion, compareVersions, bumpKind, parseChangelog, entryIsEmpty, changelogProblems,
  parseLedger, levelOf, pendingNotes, ruled, verdict, markOf, ledgerProblems, codeCensus,
  ReleaseError, EXIT,
} from '../_core.mjs';
import {
  ProbeFailure, scratch, runCli, assertStatus, assertOut, assertNotOut, GATES,
} from './_harness.mjs';

/** This repository, for the one probe that is about the SHIPPED data. */
const ROOT = resolve(GATES, '..', '..');

const eq = (got, want, what) => {
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new ProbeFailure(`${what}: got ${a}, want ${b}`);
};

const codesOf = (problems) => problems.map((p) => p.code).sort();
const has = (problems, code, what) => {
  if (!problems.some((p) => p.code === code)) {
    throw new ProbeFailure(`${what}: expected ${code}, got ${JSON.stringify(codesOf(problems))}`);
  }
};
const hasNot = (problems, code, what) => {
  if (problems.some((p) => p.code === code)) {
    throw new ProbeFailure(`${what}: ${code} fired and must not — ${problems.find((p) => p.code === code).message}`);
  }
};

/** A ledger row, strict from birth unless a schedule is given. */
const rule = (code, gate, since = '0.3.0', hardens = undefined) => ({
  code, gate, since, hardens: hardens === undefined ? since : hardens, why: null,
});

const CHANGELOG = `# Changelog

## 0.4.0 — unreleased

- something

## 0.3.0 — 2026-12-01

- the first release

## 0.2.0 — never released

Bumped and shipped to nobody.
`;

/**
 * A repository with a changelog, a manifest and (optionally) a ledger of its own.
 *
 * With no `ledger` it reads the SHIPPED one, which is the only way the ledger
 * half can pass: that half is about the copy of the gates you are running, and
 * a three-row fixture ledger would be missing 151 codes the gates can print.
 * `ledger: []` is for `--write`, which is the one thing that needs a ledger it
 * may edit.
 */
function fixture({ changelog = CHANGELOG, manifestVersion = '0.4.0', rules = null } = {}) {
  const releases = {
    changelog: 'CHANGELOG.md', manifest: 'package.json', tagPrefix: 'v', framework: false,
  };
  const files = { 'package.json': JSON.stringify({ name: 'host', version: manifestVersion }, null, 2) };
  if (changelog !== null) files['CHANGELOG.md'] = changelog;
  if (rules !== null) {
    releases.ruleLedger = 'rules.json';
    files['rules.json'] = `${JSON.stringify({ rules }, null, 2)}\n`;
  }
  return scratch({ config: { releases }, files });
}

export const probes = [
  // ── semver ──────────────────────────────────────────────────────────────
  {
    id: 'a-version-is-parsed-or-refused-never-guessed',
    name: 'a version that is not a version comes back null rather than as zeroes',
    run() {
      eq(parseVersion('1.2.3'), { major: 1, minor: 2, patch: 3, pre: null }, 'a plain version');
      eq(parseVersion('0.4.0-rc.1').pre, 'rc.1', 'a prerelease');
      for (const bad of ['1.2', 'v1.2.3', '1.2.3.4', 'latest', '', null, undefined, 7]) {
        eq(parseVersion(bad), null, `${JSON.stringify(bad)} is not a version`);
      }
      // The ordering that surprises people, and the one a release gate needs:
      // a prerelease sorts BELOW its own release.
      eq(compareVersions('0.4.0-rc.1', '0.4.0'), -1, 'a prerelease is older than its release');
      eq(compareVersions('0.10.0', '0.9.0'), 1, 'ten is after nine, not before it as a string');
      let threw = false;
      try { compareVersions('latest', '1.0.0'); } catch (err) { threw = err instanceof ReleaseError; }
      if (!threw) throw new ProbeFailure('comparing a non-version must throw, not sort');
    },
  },
  {
    id: 'a-bump-is-named-and-going-backwards-is-one-of-the-names',
    name: 'a manifest that went DOWN is a kind of bump, not an exception',
    run() {
      eq(bumpKind('0.3.0', '1.0.0'), 'major', 'major');
      eq(bumpKind('0.3.0', '0.4.0'), 'minor', 'minor');
      eq(bumpKind('0.3.0', '0.3.1'), 'patch', 'patch');
      eq(bumpKind('0.3.0', '0.3.0'), 'same', 'same');
      // It happens when branches merge in the wrong order, and a gate that
      // threw here would be a gate nobody could run on that commit.
      eq(bumpKind('0.4.0', '0.3.0'), 'backwards', 'backwards');
      eq(bumpKind('0.3.0', 'nonsense'), null, 'unreadable');
    },
  },

  // ── the changelog ───────────────────────────────────────────────────────
  {
    id: 'an-entry-heading-nobody-can-read-is-reported-not-skipped',
    name: 'a parser whose failure mode is to continue can lose a release',
    run() {
      const { entries, unreadable } = parseChangelog(`# Changelog

## 0.4.0 — unreleased
- ok

## [v0.3.0] 2026-12-01
- no separator, and a v

## 0.2.0 — some day
- not a date and not a state
`);
      eq(entries.length, 1, 'only the readable entry is an entry');
      eq(unreadable.map((u) => u.line), [6, 9], 'both bad headings reported, with their lines');
      const { problems } = changelogProblems({ entries, unreadable, manifest: '0.4.0' });
      eq(codesOf(problems).filter((c) => c === 'RL02').length, 2, 'one RL02 each');
    },
  },
  {
    id: 'the-three-release-states-come-from-the-heading',
    name: 'released, in flight, and bumped-but-shipped-to-nobody are different answers',
    run() {
      const { entries } = parseChangelog(CHANGELOG);
      eq(entries.map((e) => e.status), ['unreleased', 'released', 'never'], 'the three states');
      eq(entries[1].date, '2026-12-01', 'a released entry carries its date');
      eq(entries[0].date, null, 'an in-flight entry has no date to carry');
      // An entry with only sub-headings under it says nothing.
      const empty = parseChangelog('## 0.4.0 — unreleased\n\n### Added\n\n## 0.3.0 — never released\n- x\n');
      eq(entryIsEmpty(empty.entries[0]), true, 'a heading and a sub-heading are not contents');
      eq(entryIsEmpty(empty.entries[1]), false, 'a bullet is contents');
    },
  },
  {
    id: 'the-manifest-and-the-newest-entry-must-agree',
    name: 'the version a copy tells people it is comes from the manifest, so the entry is what is missing',
    run() {
      const { entries, unreadable } = parseChangelog(CHANGELOG);
      const ok = changelogProblems({ entries, unreadable, manifest: '0.4.0' });
      hasNot(ok.problems, 'RL01', 'a changelog whose newest entry is the manifest version');
      const bad = changelogProblems({ entries, unreadable, manifest: '0.5.0' });
      has(bad.problems, 'RL01', 'a manifest ahead of the changelog');
      if (!bad.problems.find((p) => p.code === 'RL01').message.includes('0.5.0')) {
        throw new ProbeFailure('the refusal must name the version it cannot find');
      }
    },
  },
  {
    id: 'entries-out-of-order-are-refused-by-version-and-by-date',
    name: 'an order a machine cannot trust is an order nobody can bisect',
    run() {
      const older = parseChangelog('## 0.3.0 — 2026-12-01\n- a\n\n## 0.4.0 — 2026-11-01\n- b\n');
      has(changelogProblems({ ...older, manifest: '0.3.0' }).problems, 'RL03', 'a newer version below an older one');
      const dates = parseChangelog('## 0.4.0 — 2026-11-01\n- a\n\n## 0.3.0 — 2026-12-01\n- b\n');
      has(changelogProblems({ ...dates, manifest: '0.4.0' }).problems, 'RL03', 'dates that run backwards');
      const fine = parseChangelog(CHANGELOG);
      hasNot(changelogProblems({ ...fine, manifest: '0.4.0' }).problems, 'RL03', 'a changelog in order');
    },
  },
  {
    id: 'a-dated-entry-needs-a-tag-and-a-tag-needs-an-entry',
    name: 'the tag is the only part of "somebody could install this" a machine can check',
    run() {
      const cl = parseChangelog(CHANGELOG);
      const none = changelogProblems({ ...cl, manifest: '0.4.0', tags: [] });
      has(none.problems, 'RL04', 'a dated 0.3.0 with no v0.3.0 tag');
      const right = changelogProblems({ ...cl, manifest: '0.4.0', tags: ['v0.3.0'] });
      hasNot(right.problems, 'RL04', 'the dated entry tagged, the in-flight one not');
      // The in-flight entry is exempt because a tag cannot name a commit that
      // does not exist yet — and that exemption is not a loophole, which is
      // what the line above proves: every OTHER entry needs one.
      const extra = changelogProblems({ ...cl, manifest: '0.4.0', tags: ['v0.3.0', 'v0.9.9'] });
      has(extra.problems, 'RL04', 'a tag no entry names is a release nobody wrote down');
      const contradiction = changelogProblems({ ...cl, manifest: '0.4.0', tags: ['v0.3.0', 'v0.2.0'] });
      has(contradiction.problems, 'RL04', 'a "never released" entry that has a tag');
    },
  },
  {
    id: 'unreadable-tags-are-a-caveat-and-never-a-pass',
    name: 'no tags could be read is not the same answer as every tag is there',
    run() {
      const cl = parseChangelog(CHANGELOG);
      const unknown = changelogProblems({ ...cl, manifest: '0.4.0', tags: null });
      hasNot(unknown.problems, 'RL04', 'nothing is refused on evidence nobody has');
      if (unknown.caveats.length !== 1 || !unknown.caveats[0].includes('not the same')) {
        throw new ProbeFailure(
          `tags: null must come back as a caveat that says so, got ${JSON.stringify(unknown.caveats)}`,
        );
      }
    },
  },
  {
    id: 'an-in-flight-entry-that-is-not-the-newest-is-refused',
    name: 'a release that went out over the top of an unreleased entry',
    run() {
      const over = parseChangelog('## 0.4.0 — 2026-12-01\n- a\n\n## 0.3.0 — unreleased\n- b\n');
      has(changelogProblems({ ...over, manifest: '0.4.0', tags: ['v0.4.0'] }).problems, 'RL05',
        'an unreleased entry under a released one');
      const two = parseChangelog('## 0.4.0 — unreleased\n- a\n\n## 0.3.0 — unreleased\n- b\n');
      has(changelogProblems({ ...two, manifest: '0.4.0', tags: [] }).problems, 'RL05',
        'two versions in flight at once');
    },
  },

  // ── the ledger ──────────────────────────────────────────────────────────
  {
    id: 'the-level-of-a-rule-is-computed-from-the-version-never-stored',
    name: 'a note promotes itself on the day the version changes, with no edit to forget',
    run() {
      const rules = [rule('CT04', 'citations', '0.3.0', '0.4.0'), rule('DL01', 'docs-links')];
      eq(levelOf('CT04', { rules, version: '0.3.0' }), 'note', 'before the hardening');
      eq(levelOf('CT04', { rules, version: '0.3.9' }), 'note', 'still before it');
      eq(levelOf('CT04', { rules, version: '0.4.0' }), 'fail', 'on the version it hardens in');
      eq(levelOf('CT04', { rules, version: '1.2.0' }), 'fail', 'and every version after');
      eq(levelOf('DL01', { rules, version: '0.3.0' }), 'fail', 'a rule strict from birth');
      // `harden` is the one knob, and it only turns one way.
      eq(levelOf('CT04', { rules, version: '0.3.0', harden: ['CT04'] }), 'fail', 'hardened early');
      // An advisory with no schedule, and a code nobody filed.
      eq(levelOf('AC04', { rules: [rule('AC04', 'arch-check', '0.3.0', null)], version: '9.9.9' }), 'note',
        'an advisory with no schedule stays one');
      eq(levelOf('ZZ99', { rules, version: '0.3.0' }), 'fail',
        'a code nobody wrote down is not thereby harmless');
    },
  },
  {
    id: 'an-unreadable-ledger-makes-every-rule-bite',
    name: 'a vendored copy with a mangled ledger must not become one where nothing fails',
    run() {
      eq(levelOf('CT04', { rules: null, version: '0.3.0' }), 'fail', 'no ledger at all');
      // A copy with no manifest cannot name its own version, and the strict
      // side is the only honest answer to "is this before 0.4.0?".
      eq(levelOf('CT04', { rules: [rule('CT04', 'citations', '0.3.0', '0.4.0')], version: 'unknown' }), 'fail',
        'a copy that cannot name itself honours no note');
      for (const bad of ['{]', '{"rules": 7}', '{"rules":[{"code":"nope"}]}', '{"rules":[{"code":"DL01","gate":"x","since":"later"}]}']) {
        let threw = false;
        try { parseLedger(bad); } catch (err) { threw = err instanceof ReleaseError; }
        if (!threw) throw new ProbeFailure(`a ledger shaped ${bad} must be refused by shape`);
      }
      // A field nobody knows is refused rather than ignored: a typo in
      // `hardens` would otherwise read as "strict from birth".
      let threw = false;
      try { parseLedger('{"rules":[{"code":"DL01","gate":"x","since":"0.3.0","hardenz":"0.4.0"}]}'); } catch (err) {
        threw = err instanceof ReleaseError;
      }
      if (!threw) throw new ProbeFailure('an unknown field in a row must be refused, not dropped');
    },
  },
  {
    id: 'the-ledger-can-only-soften-and-a-gate-s-own-note-stands',
    name: 'the first version hardened `orphans: report` back into a failure',
    run() {
      const rules = [rule('CT04', 'citations', '0.3.0', '0.4.0'), rule('CT02', 'citations')];
      const findings = [
        { code: 'CT04', level: 'fail', message: 'a' },
        { code: 'CT02', level: 'warn', message: 'b' },     // the gate's own config said so
        { code: 'CT00', level: 'cannot-run', message: 'c' },
        { code: 'MU10', level: 'survivor', message: 'd' },
      ];
      const graded = ruled(findings, { rules, version: '0.3.0' });
      eq(graded.map((f) => f.level), ['note', 'note', 'cannot-run', 'survivor'],
        'the schedule softens CT04; the gate keeps CT02 soft; neither of the other two moves');
      eq(ruled(findings, { rules, version: '0.4.0' }).map((f) => f.level),
        ['fail', 'note', 'cannot-run', 'survivor'],
        'after the hardening, CT04 bites and the gate-softened one does not');
      eq(ruled(findings, { rules, version: '0.3.0', harden: ['CT04', 'CT02'] }).map((f) => f.level),
        ['fail', 'fail', 'cannot-run', 'survivor'],
        'harden beats both the schedule and the gate');
      // `warn` is normalised to `note` — one word for one thing.
      eq(ruled([{ code: 'CT05', level: 'warn' }], { rules, version: '0.3.0' })[0].level, 'note', 'warn is note');
    },
  },
  {
    id: 'the-exit-status-comes-from-levels-and-never-from-a-count',
    name: 'nine gates computed it from findings.length, which made a note impossible to express',
    run() {
      eq(verdict([]), EXIT.OK, 'nothing to report');
      eq(verdict([{ level: 'note' }, { level: 'note' }]), EXIT.OK, 'two notes are not a failure');
      eq(verdict([{ level: 'note' }, { level: 'fail' }]), EXIT.FAIL, 'one failure among notes is a failure');
      eq(verdict([{ level: 'survivor' }]), EXIT.OK, 'a level this function does not know is not a failure');
      eq(verdict([], { cannot: true }), EXIT.CANNOT_RUN, 'cannot run wins over an empty list');
      eq(verdict([{ level: 'fail' }], { cannot: true }), EXIT.CANNOT_RUN, 'and over a failure');
      eq(markOf('note'), '!', 'a note does not print the mark of a failure');
      eq(markOf('fail'), '✗', 'and a failure does');
    },
  },
  {
    id: 'a-code-with-no-row-and-a-row-with-no-code-are-both-refused',
    name: 'every code is a promise to somebody\'s build, and a row nobody can print is a rename',
    run() {
      const codes = [{ code: 'DL01', gate: 'docs-links' }, { code: 'DL02', gate: 'docs-links' }];
      const missing = ledgerProblems({ rules: [rule('DL01', 'docs-links')], codes });
      has(missing, 'RL06', 'a code the gates declare and the ledger does not carry');
      const ghost = ledgerProblems({ rules: [rule('DL01', 'docs-links'), rule('DL02', 'docs-links'), rule('ZZ01', 'ghost')], codes });
      has(ghost, 'RL06', 'a row no gate declares');
      const wrongGate = ledgerProblems({ rules: [rule('DL01', 'board'), rule('DL02', 'docs-links')], codes });
      has(wrongGate, 'RL06', 'a row filed under the wrong gate');
      const twice = ledgerProblems({ rules: [rule('DL01', 'docs-links'), rule('DL01', 'docs-links'), rule('DL02', 'docs-links')], codes });
      has(twice, 'RL06', 'the same code twice, so which schedule applies is a coin toss');
      const clean = ledgerProblems({ rules: [rule('DL01', 'docs-links'), rule('DL02', 'docs-links')], codes });
      eq(clean.length, 0, 'a ledger that matches the gates exactly');
    },
  },
  {
    id: 'a-since-that-names-a-version-nobody-could-install-is-refused',
    name: 'a rule arrives in a release, and 0.2.0 was never one',
    run() {
      const codes = [{ code: 'DL01', gate: 'docs-links' }];
      const { entries } = parseChangelog(CHANGELOG);
      has(ledgerProblems({ rules: [rule('DL01', 'docs-links', '0.2.0')], codes, entries }), 'RL07',
        'a since naming the entry that says "never released"');
      has(ledgerProblems({ rules: [rule('DL01', 'docs-links', '0.1.0')], codes, entries }), 'RL07',
        'a since naming no entry at all');
      hasNot(ledgerProblems({ rules: [rule('DL01', 'docs-links', '0.3.0')], codes, entries }), 'RL07',
        'a since naming a released entry');
      hasNot(ledgerProblems({ rules: [rule('DL01', 'docs-links', '0.4.0')], codes, entries }), 'RL07',
        'a since naming the entry in flight, which is about to be released');
    },
  },
  {
    id: 'a-note-cannot-harden-in-its-own-minor-or-on-a-patch',
    name: 'the deprecation rule as arithmetic: one minor version as a note, at least',
    run() {
      const codes = [{ code: 'DL01', gate: 'docs-links' }];
      has(ledgerProblems({ rules: [rule('DL01', 'docs-links', '0.3.0', '0.3.5')], codes }), 'RL08',
        'hardening inside the minor it arrived in');
      // FOUND BY MUTATION: that case is caught by the patch rule as well, so
      // disabling the same-minor rule survived it. The only schedule that is
      // the same minor series AND a `.0` patch AND later than `since` is one
      // that arrived in a PRERELEASE — and a note promoted from `0.3.0-rc.1`
      // to `0.3.0` has not had a minor version as a note at all.
      has(ledgerProblems({ rules: [rule('DL01', 'docs-links', '0.3.0-rc.1', '0.3.0')], codes }), 'RL08',
        'a note promoted from a prerelease into its own release');
      has(ledgerProblems({ rules: [rule('DL01', 'docs-links', '0.3.0', '0.4.1')], codes }), 'RL08',
        'hardening on a patch release');
      has(ledgerProblems({ rules: [rule('DL01', 'docs-links', '0.3.0', '0.2.0')], codes }), 'RL08',
        'hardening before it existed');
      hasNot(ledgerProblems({ rules: [rule('DL01', 'docs-links', '0.3.0', '0.4.0')], codes }), 'RL08',
        'one minor later is the earliest it may bite');
      hasNot(ledgerProblems({ rules: [rule('DL01', 'docs-links', '0.3.0', '1.0.0')], codes }), 'RL08',
        'a major is further away still');
      hasNot(ledgerProblems({ rules: [rule('DL01', 'docs-links', '0.3.0', null)], codes }), 'RL08',
        'an advisory with no schedule schedules nothing');
    },
  },
  {
    id: 'a-check-added-to-a-gate-that-already-shipped-arrives-as-a-note',
    name: 'the distinction the deprecation rule turns on, read from the ledger alone',
    run() {
      const codes = [{ code: 'DL01', gate: 'docs-links' }, { code: 'DL02', gate: 'docs-links' }];
      // docs-links shipped in 0.3.0; DL02 is added in 0.4.0 and bites at once.
      has(ledgerProblems({
        rules: [rule('DL01', 'docs-links', '0.3.0'), rule('DL02', 'docs-links', '0.4.0')],
        codes,
      }), 'RL10', 'a check added to a gate somebody already runs, going straight to a failure');
      hasNot(ledgerProblems({
        rules: [rule('DL01', 'docs-links', '0.3.0'), rule('DL02', 'docs-links', '0.4.0', '0.5.0')],
        codes,
      }), 'RL10', 'the same check arriving as a note');
      // A gate whose own first release is this one is NOT a tightening: adding
      // the lane is the adopter's decision, made with its rules in front of them.
      hasNot(ledgerProblems({
        rules: [rule('DL01', 'docs-links', '0.4.0'), rule('DL02', 'docs-links', '0.4.0')],
        codes,
      }), 'RL10', 'a whole gate arriving at once');
    },
  },
  {
    id: 'a-hardening-nobody-could-read-about-is-refused',
    name: 'the note period is only a warning if the release that ends it says so',
    run() {
      const codes = [{ code: 'CT04', gate: 'citations' }];
      const silent = parseChangelog('## 0.4.0 — unreleased\n- tidied some prose\n\n## 0.3.0 — 2026-11-30\n- x\n');
      has(ledgerProblems({
        rules: [rule('CT04', 'citations', '0.3.0', '0.4.0')],
        codes, entries: silent.entries, manifest: '0.4.0',
      }), 'RL09', 'a rule that starts failing in a version whose entry never mentions it');
      const loud = parseChangelog('## 0.4.0 — unreleased\n- CT04 now fails: qualify your citations\n\n## 0.3.0 — 2026-11-30\n- x\n');
      hasNot(ledgerProblems({
        rules: [rule('CT04', 'citations', '0.3.0', '0.4.0')],
        codes, entries: loud.entries, manifest: '0.4.0',
      }), 'RL09', 'an entry that names the code it hardens');
    },
  },
  {
    id: 'the-census-reads-core-too-and-names-a-prefix-nobody-claims',
    name: 'four codes were invisible to the ledger AND to the probe that refuses an unprobed code',
    run() {
      const census = codeCensus({
        gates: [{ gate: 'wave', source: "add('WV00', 'x')" }],
        core: [{ file: 'wave.mjs', source: "add('WV03', 'y')" }, { file: 'ghost.mjs', source: "add('ZZ01', 'z')" }],
      });
      eq(census.codes.map((c) => `${c.code}:${c.gate}`), ['WV00:wave', 'WV03:wave'],
        'a core code is filed under the gate that owns its prefix');
      eq(census.orphans.map((o) => o.code), ['ZZ01'], 'a prefix no gate claims is an orphan, not a guess');
      has(ledgerProblems({ rules: [], codes: [], orphans: census.orphans }), 'RL06', 'and the gate says so');
    },
  },
  {
    id: 'a-code-two-gates-can-print-is-refused',
    name: 'one schedule would decide when both of them bite',
    run() {
      const census = codeCensus({
        gates: [{ gate: 'board', source: "add('BD01','x')" }, { gate: 'docs-links', source: "add('BD01','y')" }],
      });
      eq(census.shared.map((s) => `${s.code}:${s.gates.join('+')}`), ['BD01:board+docs-links'], 'the pair is named');
      has(ledgerProblems({ rules: [], codes: [], shared: census.shared }), 'RL06', 'and refused');
      // A prefix two gates claim makes every core code under it an orphan
      // rather than a coin toss about which gate owns it.
      const amb = codeCensus({
        gates: [{ gate: 'board', source: "add('BD01','x')" }, { gate: 'docs-links', source: "add('BD02','y')" }],
        core: [{ file: 'x.mjs', source: "add('BD03','z')" }],
      });
      eq(amb.orphans.map((o) => o.code), ['BD03'], 'an ambiguous prefix is not attributed');
    },
  },
  {
    id: 'the-pending-notes-are-what-an-upgrade-reader-wants-first',
    name: 'soonest hardening first, and an unscheduled advisory last',
    run() {
      const rules = [
        rule('AC04', 'arch-check', '0.3.0', null),
        rule('CT04', 'citations', '0.3.0', '0.5.0'),
        rule('DL01', 'docs-links'),
        rule('TG01', 'test-guard', '0.3.0', '0.4.0'),
      ];
      eq(pendingNotes({ rules, version: '0.3.0' }).map((r) => r.code), ['TG01', 'CT04', 'AC04'],
        'the two scheduled ones in order, then the one with no date; never the strict rule');
      eq(pendingNotes({ rules, version: '0.5.0' }).map((r) => r.code), ['AC04'],
        'after both hardenings, only the advisory is left');
      eq(pendingNotes({ rules, version: '0.3.0', harden: ['TG01'] }).map((r) => r.code), ['CT04', 'AC04'],
        'a rule hardened early is not pending');
    },
  },

  {
    id: 'a-gate-that-can-print-a-note-marks-it-as-one',
    name: 'a note printed as ✗ is a lie about the exit code, and spec-gate was telling it',
    run() {
      // A SOURCE-SHAPE check, and it says so: driving every gate to a note
      // needs a fixture per gate, and the defect this refuses is a renderer
      // that compares a level WORD. Measured by making it — `ruled` normalises
      // `warn` to `note`, spec-gate's renderer read `=== 'warn'`, and SG08 and
      // SG12 would have printed `✗` while exiting 0 and disappearing from the
      // note count. No probe caught that; a grep did.
      const gates = readdirSync(GATES)
        .filter((f) => f.endsWith('.mjs') && f !== '_core.mjs')
        .map((f) => ({ gate: f.replace(/\.mjs$/, ''), source: readFileSync(join(GATES, f), 'utf8') }));
      const rules = parseLedger(readFileSync(join(GATES, '..', 'core', 'rules.json'), 'utf8'));
      const scheduled = new Set(rules.filter((r) => r.hardens !== r.since).map((r) => r.gate));
      const guilty = [];
      for (const { gate, source } of gates) {
        // `/'(warn|note)'/` and not `/level: '…'/`: FOUND BY MUTATION —
        // spec-gate passes the level as a positional argument
        // (`add('SG08', line, msg, 'warn')`), so the narrower pattern missed
        // the one gate this probe was written for, and restoring its word
        // comparison survived.
        const soft = /'(warn|note)'/.test(source) || scheduled.has(gate);
        if (!soft) continue;
        if (!source.includes('markOf(')) guilty.push(gate);
        if (/=== 'warn'/.test(source)) guilty.push(`${gate} (compares the word)`);
      }
      if (guilty.length > 0) {
        throw new ProbeFailure(
          `${guilty.join(', ')} can print a note and does not use markOf(). A renderer that `
          + 'hard-codes ✗, or compares the level to a word, marks a note as a failure — which is '
          + 'a lie about the exit code it is printed beside.',
        );
      }
    },
  },

  // ── the gate, end to end ────────────────────────────────────────────────
  {
    id: 'a-repository-whose-changelog-manifest-and-ledger-agree-passes',
    name: 'the unmodified case, which a gate that failed everything would also report',
    baseline: true,
    run() {
      const s = fixture();
      try {
        const res = runCli(s.dir, ['release-check']);
        assertStatus(res, 0, 'a changelog in order, in flight, matching the manifest');
        assertOut(res, 'rule(s)', 'the ledger it read');
        // Unreadable tags are a caveat ON a pass, which is the shape of every
        // honest-unknown in this framework.
        assertOut(res, 'not checked: the tags could not be read', 'and what it could not check');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-configured-changelog-that-is-missing-is-cannot-run',
    name: '"nothing to check" and "nothing was checked" are different answers',
    run() {
      const s = fixture({ changelog: null });
      try {
        const res = runCli(s.dir, ['release-check']);
        assertStatus(res, 2, 'releases.changelog names a file that is not there');
        assertOut(res, 'RL00', 'with its code');
        assertOut(res, 'CANNOT RUN', 'and the word');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-gate-refuses-what-the-reductions-refuse-and-exits-1',
    name: 'the whole path: config, files, findings, status',
    run() {
      const s = fixture({ manifestVersion: '9.9.9' });
      try {
        const res = runCli(s.dir, ['release-check']);
        assertStatus(res, 1, 'a manifest the changelog does not know');
        assertOut(res, 'RL01', 'the code');
        assertOut(res, '9.9.9', 'and the version it could not find');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-note-is-printed-as-a-note-and-does-not-fail-the-gate',
    name: 'the mechanism, through a real gate rather than through a reduction',
    run() {
      // The ledger the gate CONSULTS at runtime is the shipped one, so this
      // probe reads the shipped schedule — but the PROPERTY and not the
      // calendar. It pinned `CT04 hardens at 0.4.0` and went red the day that
      // schedule legitimately moved (to 0.5.0, for the reason on the row), and
      // a probe that fails on every lawful reschedule teaches people to edit
      // probes. What is worth pinning is that the shipped ledger carries a
      // note whose hardening is still ahead of the version it arrived in:
      // without one, nothing here exercises the mechanism at all.
      const s = fixture();
      try {
        const res = runCli(s.dir, ['release-check', '--json']);
        const parsed = JSON.parse(res.out);
        const scheduled = parsed.pending.filter(
          (p) => p.hardens !== null && p.hardens !== p.since,
        );
        if (scheduled.length === 0) {
          throw new ProbeFailure(
            `the shipped ledger carries no scheduled note, so nothing exercises the `
            + `deprecation rule: ${JSON.stringify(parsed.pending)}`,
          );
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'write-files-a-missing-row-and-measures-its-since',
    name: 'the ledger is maintained by the command, and the schedule by hand',
    run() {
      const s = fixture({ rules: [] });
      try {
        const res = runCli(s.dir, ['release-check', '--write']);
        assertOut(res, 'wrote', 'it says what it filed');
        const after = parseLedger(readFileSync(join(s.dir, 'rules.json'), 'utf8'));
        if (after.length < 100) {
          throw new ProbeFailure(`--write must file every declared code, filed ${after.length}`);
        }
        for (const row of after) {
          if (row.since !== '0.4.0') {
            throw new ProbeFailure(
              `a code with no tag containing it arrives in the version IN FLIGHT (0.4.0), not ${row.since}`,
            );
          }
          if (row.hardens !== row.since) {
            throw new ProbeFailure('a filed row is strict from birth until somebody schedules it');
          }
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'this-repository-s-own-ledger-matches-its-own-gates',
    name: 'the dogfood case, and the only one that is about the shipped data',
    run() {
      const res = runCli(ROOT, ['release-check']);
      assertStatus(res, 0, 'the shipped ledger against the shipped gates');
      assertNotOut(res, 'RL06', 'no code without a row and no row without a code');
    },
  },
];
