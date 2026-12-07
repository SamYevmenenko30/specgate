/**
 * release.mjs — which version said this, and when a rule is allowed to bite.
 *
 * Three subjects, one file, because they are one question asked three ways:
 *
 *   1. SEMVER over versions, with no dependency to parse it.
 *   2. THE CHANGELOG as data — entries, their order, and whether each one was
 *      ever actually released.
 *   3. THE RULE LEDGER: every code a gate can print, the version it arrived in,
 *      and the version at which it stops being a note and fails the build.
 *
 * The measurement this file exists for, taken on 2026-12-01 over this
 * repository's own history: the manifest said **0.2.0 for 34 of 39 commits**,
 * while the gates went from 4 to 18 and the refusal vocabulary from 39 codes to
 * 139. **100 of those 139 codes — 72% — arrived under one unchanged version
 * number.** A consumer pinning `0.2.0` could have been handed anything from
 * four gates to eighteen. The card called four copies "the no-versioning case";
 * the no-versioning case was this repository.
 *
 * THE LEVEL OF A RULE IS NOT STORED. A row carries the version it arrived in
 * and the version at which it hardens, and the level is computed from those
 * two against the running version — so a note cannot sit in the ledger saying
 * `note` a year after the release that was supposed to promote it. The
 * deprecation happens by arithmetic, on the day the version changes, with no
 * code edit to forget.
 *
 * AND IT ONLY GOES ONE WAY. A repository can harden a rule early
 * (`rules.harden`) to find out what the next minor will cost it; there is no
 * key that softens a failure into a note. That is not a check — it is the shape
 * of the config, which is the only form of a promise nobody can quietly break.
 */

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { EXIT } from './exit.mjs';
import { VERSION } from './version.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

/** The shipped ledger, beside the code it describes. */
export const LEDGER_PATH = resolve(HERE, '..', 'rules.json');

// ── semver ────────────────────────────────────────────────────────────────

const VERSION_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

/** `{major, minor, patch, pre}`, or null for anything that is not a version. */
export function parseVersion(text) {
  if (typeof text !== 'string') return null;
  const m = VERSION_RE.exec(text.trim());
  if (m === null) return null;
  return {
    major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]),
    pre: m[4] ?? null,
  };
}

/**
 * -1, 0, 1 — and a prerelease sorts BELOW its own release, which is the only
 * part of semver's ordering that surprises people.
 */
export function compareVersions(a, b) {
  const x = typeof a === 'string' ? parseVersion(a) : a;
  const y = typeof b === 'string' ? parseVersion(b) : b;
  if (x === null || y === null) throw new ReleaseError(`not a version: ${x === null ? a : b}`);
  for (const key of ['major', 'minor', 'patch']) {
    if (x[key] !== y[key]) return x[key] < y[key] ? -1 : 1;
  }
  if (x.pre === y.pre) return 0;
  if (x.pre === null) return 1;
  if (y.pre === null) return -1;
  return x.pre < y.pre ? -1 : 1;
}

/**
 * What kind of bump is `to` against `from`.
 *
 * `backwards` is a kind rather than an error: a manifest that went DOWN is a
 * real thing that happens when a branch is merged in the wrong order, and
 * calling it a bump of some sort is how it gets reported instead of thrown.
 */
export function bumpKind(from, to) {
  const a = typeof from === 'string' ? parseVersion(from) : from;
  const b = typeof to === 'string' ? parseVersion(to) : to;
  if (a === null || b === null) return null;
  const cmp = compareVersions(a, b);
  if (cmp === 0) return 'same';
  if (cmp > 0) return 'backwards';
  if (b.major !== a.major) return 'major';
  if (b.minor !== a.minor) return 'minor';
  return 'patch';
}

export class ReleaseError extends Error {}

// ── the changelog ─────────────────────────────────────────────────────────

/**
 * `released` — it has a date and a tag to go with it.
 * `unreleased` — in flight: this is the version being prepared right now, and
 *   it cannot have a tag yet, because the tag can only name a commit that
 *   already exists. That ordering is why the newest entry is exempt from the
 *   tag check rather than being a permanent loophole: EVERY OTHER entry needs
 *   one.
 * `never` — a version number that existed in the manifest and was never
 *   released: no tag, no publish, nobody could install it. This repository was
 *   in that state for eight days with two version numbers, and a changelog
 *   that quietly listed them as releases would be the kind of claim this whole
 *   framework exists to refuse.
 */
export const CHANGELOG_STATUSES = ['released', 'unreleased', 'never'];

const SEPARATORS = ['—', '–', ' - '];
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Entries, in file order, plus the headings this parser could NOT read.
 *
 * `unreadable` is the point: a `##` heading that does not parse is reported,
 * never skipped. Four gates in this repository were caught dropping input
 * silently (a quoted key, a comment inside an export block, `export type`), and
 * the one thing they had in common was a parser whose failure mode was to
 * continue.
 */
export function parseChangelog(text) {
  const entries = [];
  const unreadable = [];
  const lines = String(text ?? '').split('\n');
  let fence = false;
  let current = null;
  lines.forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) { fence = !fence; return; }
    if (fence) { if (current) current.body.push(line); return; }
    const h = /^##\s+(.*?)\s*$/.exec(line);
    if (h === null) { if (current) current.body.push(line); return; }
    const heading = h[1];
    const at = i + 1;
    const sep = SEPARATORS.find((s) => heading.includes(s));
    const left = sep === undefined ? heading : heading.slice(0, heading.indexOf(sep));
    const right = sep === undefined ? '' : heading.slice(heading.indexOf(sep) + sep.length);
    const version = parseVersion(left.replace(/^\[|\]$/g, '').trim());
    const rest = right.trim().toLowerCase();
    if (version === null || sep === undefined) {
      unreadable.push({ line: at, heading });
      current = null;
      return;
    }
    let status = null;
    let date = null;
    if (DATE_RE.test(rest)) { status = 'released'; date = rest; }
    else if (rest === 'unreleased' || rest === 'in flight') status = 'unreleased';
    else if (rest === 'never released') status = 'never';
    if (status === null) {
      unreadable.push({ line: at, heading });
      current = null;
      return;
    }
    current = { version: left.replace(/^\[|\]$/g, '').trim(), parsed: version, status, date, line: at, body: [] };
    entries.push(current);
  });
  return { entries, unreadable };
}

/** Does this entry say anything at all? An empty entry is a release nobody described. */
export const entryIsEmpty = (entry) =>
  entry.body.every((l) => l.trim() === '' || /^#{3,6}\s/.test(l.trim()));

// ── the ledger ────────────────────────────────────────────────────────────

/**
 * A row is `{code, gate, since, hardens}` and nothing else:
 *
 *   `since`   the first version a consumer could get this code in.
 *   `hardens` the version at which the LEDGER stops exempting it. `=== since`
 *             means no version exemption at all (151 of the 154 rows here); a
 *             later version means it prints as a note until then; `null` is an
 *             advisory with no schedule.
 *
 * `hardens` is deliberately NOT "the version at which it fails your build",
 * because that is not the ledger's to promise: five config keys in three gates
 * soften a code of their own (`citations.orphans`, `citations.presence`,
 * `citations.ownership`, `architecture.declaredUnused`,
 * `mutants.failOnSurvivor`), and three of the five ship soft BY DEFAULT. A
 * repository's own committed setting beats the schedule. What the ledger
 * promises is the version-based half, which is the half an upgrade changes
 * under you.
 */
export const LEDGER_FIELDS = ['code', 'gate', 'since', 'hardens', 'why'];

/** Shape errors, not policy — policy is `ledgerProblems`, which needs the gates. */
export function parseLedger(text) {
  let raw;
  try { raw = JSON.parse(String(text)); } catch (err) { throw new ReleaseError(`the ledger is not JSON: ${err.message}`); }
  const list = raw?.rules;
  if (!Array.isArray(list)) throw new ReleaseError('the ledger has no `rules` list');
  const rules = [];
  for (const row of list) {
    if (row === null || typeof row !== 'object') throw new ReleaseError('a ledger row is not an object');
    const unknown = Object.keys(row).filter((k) => !LEDGER_FIELDS.includes(k));
    if (unknown.length > 0) throw new ReleaseError(`a ledger row has unknown field(s): ${unknown.join(', ')}`);
    for (const key of ['code', 'gate', 'since']) {
      if (typeof row[key] !== 'string' || row[key] === '') {
        throw new ReleaseError(`a ledger row is missing \`${key}\``);
      }
    }
    if (!/^[A-Z]{2}\d\d$/.test(row.code)) throw new ReleaseError(`${row.code} is not a code`);
    if (parseVersion(row.since) === null) throw new ReleaseError(`${row.code}: \`since\` is not a version (${row.since})`);
    if (row.hardens !== null && row.hardens !== undefined && parseVersion(row.hardens) === null) {
      throw new ReleaseError(`${row.code}: \`hardens\` is not a version (${row.hardens})`);
    }
    rules.push({
      code: row.code, gate: row.gate, since: row.since,
      hardens: row.hardens === undefined ? row.since : row.hardens,
      why: typeof row.why === 'string' ? row.why : null,
    });
  }
  return rules;
}

let cached = null;

/**
 * The shipped ledger, read once.
 *
 * `null` when it cannot be read, and every caller treats that as **every rule
 * fails** — the strict side. A vendored copy with a mangled ledger must not
 * become a copy where nothing bites, which is the failure mode a stored level
 * would have had.
 */
export function loadRules({ path = LEDGER_PATH, reload = false } = {}) {
  if (cached !== null && !reload) return cached;
  try {
    cached = parseLedger(readFileSync(path, 'utf8'));
  } catch {
    cached = null;
  }
  return cached;
}

/**
 * `fail` or `note`, computed — never read from a field.
 *
 * Unknown code → `fail`. A code nobody wrote down is not thereby harmless;
 * `release-check` is what turns an unknown code into a finding of its own.
 */
export function levelOf(code, { rules = loadRules(), version = VERSION, harden = [] } = {}) {
  if (harden.includes(code)) return 'fail';
  if (rules === null) return 'fail';
  const row = rules.find((r) => r.code === code);
  if (row === undefined) return 'fail';
  if (row.hardens === null) return 'note';
  if (parseVersion(version) === null) return 'fail';   // a copy that cannot name itself: strict
  return compareVersions(version, row.hardens) >= 0 ? 'fail' : 'note';
}

/** The rows that are notes at this version, newest schedule first. */
export function pendingNotes({ rules = loadRules(), version = VERSION, harden = [] } = {}) {
  if (rules === null) return [];
  return rules
    .filter((r) => levelOf(r.code, { rules, version, harden }) === 'note')
    .sort((a, b) => (a.hardens === null ? 1 : b.hardens === null ? -1 : compareVersions(a.hardens, b.hardens)));
}

/**
 * Apply the ledger to a gate's findings.
 *
 * THE LEDGER CAN ONLY SOFTEN, and only a `fail`. A finding the gate itself
 * marked soft stays soft, because the gate knows something the ledger does not:
 * a per-gate config key said so (`citations.orphans: 'report'` is the measured
 * case, and the first version of this function hardened it back into a failure
 * — which would have turned somebody's deliberate setting into a red build).
 * `rules.harden` beats both, because it is the one setting whose whole purpose
 * is to be stricter than the schedule.
 *
 * `cannot-run` and the gate-specific levels (`survivor`) are untouched: a note
 * is a statement about a RULE, and those two are statements about the run.
 * `warn` is normalised to `note` — one word for one thing.
 */
export function ruled(findings, opts = {}) {
  if (!Array.isArray(findings)) return findings;
  const harden = opts.harden ?? [];
  return findings.map((f) => {
    if (f === null || typeof f !== 'object') return f;
    if (f.level !== 'fail' && f.level !== 'note' && f.level !== 'warn') return f;
    let level;
    if (harden.includes(f.code)) level = 'fail';
    else if (f.level === 'fail') level = levelOf(f.code, opts);
    else level = 'note';
    return level === f.level ? f : { ...f, level };
  });
}

/**
 * The options every gate passes to `ruled`, from its own config.
 *
 * `?? []` on purpose: a gate handed a config object assembled by hand — which
 * is what a fixture does — must still run, and a missing `rules` block means
 * nobody hardened anything, not a crash.
 */
export function hardenFrom(config) {
  return { harden: config?.rules?.harden ?? [] };
}

/** The exit status a list of findings earns. The COUNT is never the question. */
export function verdict(findings, { cannot = false } = {}) {
  if (cannot) return EXIT.CANNOT_RUN;
  return findings.some((f) => f?.level === 'fail') ? EXIT.FAIL : EXIT.OK;
}

/**
 * The levels that print and do not fail. `warn` is the word three gates used
 * before the ledger existed; `ruled` normalises it, and this list is what any
 * renderer or counter should ask rather than comparing a word.
 */
export const NOTE_LEVELS = ['note', 'warn'];

/** How a finding's level prints. A note that prints `✗` is a lie about the exit code. */
export function markOf(level) {
  if (level === 'note') return '!';
  if (level === 'warn') return '!';
  return '✗';
}

// ── the checks ────────────────────────────────────────────────────────────

/**
 * The changelog against the manifest and against the tags.
 *
 * `tags` is `null` when they could not be read (not a checkout, no git), and
 * then the tag half is NOT CHECKED rather than passed — it comes back in
 * `caveats`, the way an unreadable CI job comes back as a floor.
 */
export function changelogProblems({ entries, unreadable = [], manifest, tags = null }) {
  const problems = [];
  const caveats = [];
  const add = (code, message, line = null) => problems.push({ code, message, line });

  for (const u of unreadable) {
    add('RL02',
      `line ${u.line}: "## ${u.heading}" is an entry heading nothing can read. A heading is `
      + '`## <version> — <YYYY-MM-DD>`, `## <version> — unreleased` or `## <version> — never '
      + 'released`. An unreadable heading is reported rather than skipped, because a changelog '
      + 'parser that skips is a changelog that can lose a release.',
      u.line);
  }

  if (entries.length === 0) {
    add('RL01', 'the changelog has no entries at all, so nothing says what this version is');
    return { problems, caveats };
  }

  const newest = entries[0];
  if (manifest !== null && manifest !== undefined && newest.version !== manifest) {
    add('RL01',
      `the manifest says ${manifest} and the newest changelog entry is ${newest.version}. `
      + 'One of them is the version this copy will tell people it is, and it is the manifest — '
      + 'so the entry is the one that is missing.',
      newest.line);
  }

  if (entryIsEmpty(newest)) {
    add('RL01',
      `the entry for ${newest.version} says nothing. A version with an empty entry is a release `
      + 'whose contents nobody can look up, which is the state every changelog decays into.',
      newest.line);
  }

  for (let i = 1; i < entries.length; i += 1) {
    const above = entries[i - 1];
    const here = entries[i];
    if (compareVersions(above.parsed, here.parsed) <= 0) {
      add('RL03',
        `${here.version} is listed below ${above.version} and is not older than it. Entries read `
        + 'newest first, and an order a machine cannot trust is an order nobody can bisect.',
        here.line);
    }
    if (above.date !== null && here.date !== null && here.date > above.date) {
      add('RL03',
        `${here.version} is dated ${here.date}, which is after ${above.version}'s ${above.date}. `
        + 'Either the dates are wrong or the releases are in the wrong order.',
        here.line);
    }
  }

  const inFlight = entries.filter((e) => e.status === 'unreleased');
  if (inFlight.length > 1) {
    add('RL05',
      `${inFlight.length} entries say "unreleased" (${inFlight.map((e) => e.version).join(', ')}). `
      + 'Exactly one version can be in flight: the one being prepared now.',
      inFlight[1].line);
  }
  for (const e of inFlight) {
    if (e !== newest) {
      add('RL05',
        `${e.version} says "unreleased" but a newer entry (${newest.version}) sits above it, so `
        + 'a release went out over the top of it. Either it shipped and needs its date, or it `'
        + 'never released`.',
        e.line);
    }
  }

  if (tags === null) {
    caveats.push('the tags could not be read, so no entry\'s tag was checked — not the same as every tag being there');
  } else {
    const tagged = new Set(tags);
    for (const e of entries) {
      const tag = `v${e.version}`;
      if (e.status === 'released' && !tagged.has(tag)) {
        add('RL04',
          `${e.version} is dated ${e.date} and there is no \`${tag}\` tag. A dated entry is a `
          + 'claim that somebody could install it; the tag is the only part of that claim a '
          + 'machine can check. An entry that was bumped and never shipped says `never released`.',
          e.line);
      }
      if (e.status === 'never' && tagged.has(tag)) {
        add('RL04',
          `${e.version} says "never released" and \`${tag}\` exists. The tag is the stronger `
          + 'evidence: give the entry its date.',
          e.line);
      }
    }
    const known = new Set(entries.map((e) => `v${e.version}`));
    for (const tag of tags) {
      if (!/^v\d+\.\d+\.\d+/.test(tag)) continue;
      if (!known.has(tag)) {
        add('RL04',
          `\`${tag}\` is tagged and no changelog entry names it — a release nobody wrote down.`);
      }
    }
  }

  return { problems, caveats };
}

/**
 * The ledger against the gates, against the changelog, and against its own
 * deprecation rule.
 *
 * `codes` is `[{code, gate}]` as the gate sources declare them: the ledger is
 * checked against the code, not against a list somebody keeps by hand.
 */
export function ledgerProblems({ rules, codes, shared = [], orphans = [], entries = [], manifest = null }) {
  const problems = [];
  const add = (code, message) => problems.push({ code, message, line: null });

  for (const o of orphans) {
    add('RL06',
      `${o.code} is printed from \`core/src/${o.from}\` and no gate claims the `
      + `\`${o.code.slice(0, 2)}\` prefix, so nothing can say which gate's promise it is — and `
      + 'neither the ledger nor `every-refusal-has-a-probe` can see it at all.');
  }
  for (const s of shared) {
    add('RL06',
      `${s.code} is printed by ${s.gates.join(' and ')}. A code is one gate's refusal: two gates `
      + 'sharing one means one schedule decides when both of them bite.');
  }

  if (rules === null) {
    add('RL06',
      'the rule ledger could not be read, so every code in this copy fails the build and no '
      + 'note is honoured. That is the safe direction and it is not a working state: '
      + `restore \`packages/core/rules.json\`.`);
    return problems;
  }

  const byCode = new Map();
  for (const row of rules) {
    if (byCode.has(row.code)) {
      add('RL06', `${row.code} appears twice in the ledger, so which schedule applies is a coin toss`);
      continue;
    }
    byCode.set(row.code, row);
  }

  const declared = new Map(codes.map((c) => [c.code, c.gate]));
  for (const { code, gate } of codes) {
    const row = byCode.get(code);
    if (row === undefined) {
      add('RL06',
        `${gate} can print ${code} and the ledger does not carry it. Every code is a promise to `
        + 'somebody\'s build, so it has a row saying which version it arrived in and when it '
        + 'bites — `specgate release-check --write` measures the version from git and adds it.');
      continue;
    }
    if (row.gate !== gate) {
      add('RL06', `the ledger files ${code} under ${row.gate} and it is declared by ${gate}`);
    }
  }
  for (const row of rules) {
    if (!declared.has(row.code)) {
      add('RL06',
        `the ledger carries ${row.code} (${row.gate}) and no gate declares it. A rule nobody can `
        + 'print is either a code that was renamed or a gate that was removed — and if it was '
        + 'removed, that is a major version.');
    }
  }

  // ── `since` must name a version somebody could actually get ─────────────
  const releasable = new Map();
  for (const e of entries) releasable.set(e.version, e.status);
  for (const row of rules) {
    if (entries.length === 0) break;              // no changelog: the other half reports that
    const status = releasable.get(row.since);
    if (status === undefined) {
      add('RL07',
        `${row.code} says it arrived in ${row.since} and no changelog entry names that version. `
        + 'A rule arrives in a release, and a release is an entry.');
    } else if (status === 'never') {
      add('RL07',
        `${row.code} says it arrived in ${row.since}, which was never released — nobody could `
        + 'install it, so no rule can have arrived in it. The version a rule arrives in is the '
        + 'first one a consumer could get it from.');
    }
  }

  // ── the deprecation rule, as arithmetic ────────────────────────────────
  for (const row of rules) {
    if (row.hardens === null) continue;
    const since = parseVersion(row.since);
    const hardens = parseVersion(row.hardens);
    const cmp = compareVersions(hardens, since);
    if (cmp === 0) continue;                      // strict from birth: nothing to schedule
    if (cmp < 0) {
      add('RL08',
        `${row.code} hardens in ${row.hardens}, which is older than the ${row.since} it arrived `
        + 'in. A rule cannot start failing before it exists.');
      continue;
    }
    if (hardens.major === since.major && hardens.minor === since.minor) {
      add('RL08',
        `${row.code} arrived in ${row.since} and hardens in ${row.hardens} — the same minor `
        + 'series. A rule that becomes a failure ships as a NOTE for one minor version first, so '
        + `the earliest it can bite is ${since.major}.${since.minor + 1}.0. Anything less and a `
        + 'patch upgrade turns somebody\'s green build red.');
      continue;
    }
    if (hardens.patch !== 0) {
      add('RL08',
        `${row.code} hardens in ${row.hardens}, which is a patch release. A patch may not change `
        + 'a verdict; hardening is a minor at least.');
    }
  }

  // ── a tightening of a gate somebody already runs ───────────────────────
  // The distinction the deprecation rule turns on, and it is readable from the
  // ledger alone: if the gate's OLDEST code arrived before this one did, the
  // gate was already in somebody's CI when this check was added to it — so the
  // check is a tightening, and a tightening ships as a note. A code in a gate
  // whose own first release is this one is not a tightening: adding the lane is
  // the adopter's decision, and they make it with the gate's current rules in
  // front of them.
  const gateBorn = new Map();
  for (const row of rules) {
    const seen = gateBorn.get(row.gate);
    if (seen === undefined || compareVersions(row.since, seen) < 0) gateBorn.set(row.gate, row.since);
  }
  for (const row of rules) {
    const born = gateBorn.get(row.gate);
    if (born === undefined || compareVersions(row.since, born) <= 0) continue;
    if (row.hardens === null) continue;
    if (compareVersions(row.hardens, row.since) > 0) continue;   // it arrived as a note: correct
    add('RL10',
      `${row.code} was added to ${row.gate} in ${row.since}, and ${row.gate} has shipped since `
      + `${born} — so this is a check being added to a gate somebody already runs, and it fails `
      + 'their build the moment they take the upgrade. A tightening ships as a note first: set '
      + `\`hardens\` to ${parseVersion(row.since).major}.${parseVersion(row.since).minor + 1}.0 or later.`);
  }

  // ── a hardening nobody could have read about ───────────────────────────
  if (manifest !== null) {
    const entry = entries.find((e) => e.version === manifest);
    for (const row of rules) {
      if (row.hardens === null || row.hardens !== manifest) continue;
      if (row.since === manifest) continue;       // born strict in this very version
      const body = entry === undefined ? '' : entry.body.join('\n');
      if (!body.includes(row.code)) {
        add('RL09',
          `${row.code} starts failing in ${manifest} and the entry for ${manifest} does not `
          + 'mention it. The note period is only a warning if the release that ends it says so '
          + 'in the one file people read before upgrading.');
      }
    }
  }

  return problems;
}

/** Every `XX00`-shaped literal in a source, in order. */
const literals = (source) => [...String(source).matchAll(/'([A-Z]{2}\d\d)'/g)].map((m) => m[1]);

/**
 * Every code this copy of the gates can print, and which gate owns it.
 *
 * MEASURED while this function was being written, and it is a W6 finding about
 * the probe that exists to catch W6: scanning the GATES directory alone — which
 * is what `probes/coverage.mjs` did — misses a code emitted from a core
 * reduction and named nowhere else. **Four of 144 were invisible** both to the
 * ledger and to the probe whose whole job is to refuse a code no probe names:
 * `WV03`, `WV04`, `WV07` and `WV08`, all from `core/src/wave.mjs`. All four
 * turn out to be probed anyway, which is luck and not a mechanism.
 *
 * THE PREFIX IS THE GATE — 18 gates, 18 distinct two-letter prefixes — and
 * this census checks that convention instead of assuming it: a core code whose
 * prefix no gate claims comes back as an orphan, and a prefix two gates claim
 * makes every core code under it one too.
 */
export function codeCensus({ gates = [], core = [] } = {}) {
  const where = new Map();
  const order = [];
  for (const { gate, source } of gates) {
    for (const code of literals(source)) {
      if (!where.has(code)) { where.set(code, new Set()); order.push(code); }
      where.get(code).add(gate);
    }
  }
  const shared = order
    .filter((code) => where.get(code).size > 1)
    .map((code) => ({ code, gates: [...where.get(code)].sort() }));

  const byPrefix = new Map();
  for (const code of order) {
    const p = code.slice(0, 2);
    if (!byPrefix.has(p)) byPrefix.set(p, new Set());
    for (const gate of where.get(code)) byPrefix.get(p).add(gate);
  }

  const codes = order.map((code) => ({ code, gate: [...where.get(code)].sort()[0], from: 'gate' }));
  const orphans = [];
  for (const { file, source } of core) {
    for (const code of literals(source)) {
      if (where.has(code)) continue;
      where.set(code, new Set());
      const owners = byPrefix.get(code.slice(0, 2));
      if (owners === undefined || owners.size !== 1) {
        orphans.push({ code, from: file });
        continue;
      }
      codes.push({ code, gate: [...owners][0], from: file });
    }
  }
  return { codes, shared, orphans };
}

/** A one-line summary for a verdict line: `139 rule(s), 2 note(s), 1 hardening in 0.4.0`. */
export function ledgerSummary({ rules, version = VERSION }) {
  if (rules === null) return 'the ledger could not be read';
  const notes = pendingNotes({ rules, version });
  const next = notes.filter((n) => n.hardens !== null).map((n) => n.hardens).sort(compareVersions)[0] ?? null;
  const parts = [`${rules.length} rule(s)`];
  if (notes.length > 0) parts.push(`${notes.length} note(s)`);
  if (next !== null) parts.push(`next hardening in ${next}`);
  return parts.join(', ');
}
