/**
 * Probes for the skills.
 *
 * A skill is not documentation: it is what an agent reads INSTEAD of a gate,
 * at the moment it is deciding whether to edit a failing test. So the same
 * rule applies to it as to a gate — a claim nobody checks is a claim that
 * rots, and a skill rots silently in three particular ways:
 *
 *   it names a command that does not exist        → the agent invents one
 *   it tells the author to write a trailer no gate reads  → the declaration
 *                                                   waives nothing and the
 *                                                   author believes it did
 *   it carries a source repository's own script   → it was copied, not ported,
 *                                                   and it is wrong everywhere
 *                                                   else
 *
 * The third is the one this whole epic exists to end: four copies of
 * `implement-to-green`, 40 to 154 lines, each naming its own repository's
 * runner. These probes make the generalisation a machine fact instead of a
 * promise in a commit message.
 *
 * And there is a FOURTH way, which is the one the skills share with nothing
 * else here: a skill stops being INVOKED. No gate goes red, because no gate
 * ran — the phase simply did not happen. That decision is a model's, made from
 * the `description:` line, and no probe can reach it.
 *
 * What the last six checks do instead (SG-C5) is hold the hand-run record in
 * `docs/skill-triggers.md` to the shipped skills: a section per skill, prompts
 * of both kinds, a recorded miss as a red check, the count each section
 * restates held to the rows under it, and the `description` the check was run
 * against FINGERPRINTED, so editing the trigger outdates the record rather
 * than silently invalidating it. That is a check on the record's
 * freshness, not on dispatch, and the record says so in its own prose —
 * docs/weak-spots.md, W6 stays open for triggering.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { DEFAULTS } from '../_core.mjs';
import { ProbeFailure } from './_harness.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SKILLS = join(ROOT, 'skills');
/** The hand-run trigger check. A fixed path and not a config key, for the
 *  reason `package.mjs` reads `docs/gates.md` the same way: the probe set runs
 *  from a CHECKOUT, and this is that checkout's own record. An adopting
 *  repository copies the skills into its own setup and keeps a record of its
 *  own — these probes never read it, because the skills they are installed
 *  beside are the thing that decides whether one fires. */
const RECORD = join(ROOT, 'docs/skill-triggers.md');

function skillNames(dir) {
  const names = readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name);
  if (names.length === 0) throw new ProbeFailure('no skills — the phases have no instructions');
  return names;
}

/** Whitespace collapsed, because a claim is about content and not about where
 *  a line happened to wrap. MEASURED on the first run of these probes: the
 *  phrase "not a pass" was present and split across a line break, and the probe
 *  reported it missing — so the probe was checking the reflow. */
const flat = (text) => text.replace(/\s+/g, ' ');

/**
 * Only what the skill presents AS A COMMAND: fenced code blocks and inline
 * code spans. MEASURED on the first run: scanning the prose read "Never add
 * specgate to the project's dependencies" as an instruction to run
 * `specgate to`. A sentence that merely contains the word is not an
 * invocation, and a probe that cannot tell the difference fails on good prose
 * — which is how a probe teaches people to write worse documents.
 */
function codeOf(text) {
  const parts = [];
  for (const m of text.matchAll(/```[^\n]*\n([\s\S]*?)```/g)) parts.push(m[1]);
  const withoutFences = text.replace(/```[\s\S]*?```/g, ' ');
  for (const m of withoutFences.matchAll(/`([^`\n]+)`/g)) parts.push(m[1]);
  return parts.join('\n');
}

function skill(dir, name) {
  const file = join(dir, name, 'SKILL.md');
  if (!existsSync(file)) {
    throw new ProbeFailure(`skills/${name} has no SKILL.md — that file name is how a skill is found`);
  }
  const text = readFileSync(file, 'utf8');
  const fm = /^---\n([\s\S]*?)\n---/.exec(text);
  if (!fm) throw new ProbeFailure(`skills/${name}/SKILL.md has no front matter`);
  const field = (key) => (new RegExp(`^${key}:\\s*(.+)$`, 'm').exec(fm[1]) ?? [])[1]?.trim();
  return { name, file, text, body: text.slice(fm[0].length), field };
}

/**
 * The hand-run trigger record, parsed (SG-C5).
 *
 * Keyed on a section whose heading is a BACKTICKED NAME and nothing else, so
 * the file can carry as much prose as it needs — the protocol, the two
 * instruments, what the run is worth — without a paragraph heading reading as
 * a skill nobody can find. The alternative was a separate machine file beside
 * the prose one, and then the thing a person reads and the thing the probe
 * reads are two documents that drift.
 *
 * A row is `| prompt | fire — or quiet → owner | what happened |`. The `must`
 * cell decides whether the row is read at all, which is what skips the table's
 * own header without a line count.
 */
function parseRecord(text) {
  const sections = [];
  for (const chunk of text.split(/\n## /).slice(1)) {
    const cut = chunk.indexOf('\n');
    const head = chunk.slice(0, cut === -1 ? undefined : cut).trim();
    const named = /^`([a-z][a-z-]*)`$/.exec(head);
    if (named === null) continue;                    // a prose section, not a skill's
    const body = cut === -1 ? '' : chunk.slice(cut);
    const fingerprint = /^description `sha256:([0-9a-f]+)` · (\d+) characters$/m.exec(body);
    const checked = /^(\d{4}-\d{2}-\d{2}) · (self|session) · (\d+) rows?, (\d+) as expected(?:, (\d+) unrun)?$/m.exec(body);
    const rows = [];
    for (const r of body.matchAll(/^\| ([^|]+?) \| ([^|]+?) \| ([^|]+?) \|\s*$/gm)) {
      const must = r[2].trim();
      const kind = must.startsWith('fire') ? 'fire' : must.startsWith('quiet') ? 'quiet' : null;
      if (kind === null) continue;
      let owner = null;
      if (kind === 'quiet') {
        // `null` when the cell names nobody, which is a defect the check
        // reports — a `?? 'none'` fallback here would turn a half-written row
        // into a valid negative control.
        const o = /→\s*(?:`([a-z-]+)`|(none))\s*$/.exec(must);
        owner = o === null ? null : (o[1] ?? 'none');
      }
      rows.push({ prompt: r[1].trim(), kind, owner, must, result: r[3].trim() });
    }
    sections.push({
      name: named[1],
      sha: fingerprint?.[1] ?? null,
      length: fingerprint === null ? null : Number(fingerprint[2]),
      date: checked?.[1] ?? null,
      instrument: checked?.[2] ?? null,
      // The counts the line RESTATES, kept so a check can disagree with them.
      claimed: checked === null ? null : {
        rows: Number(checked[3]),
        expected: Number(checked[4]),
        unrun: Number(checked[5] ?? 0),
      },
      rows,
    });
  }
  return sections;
}

/** The record as the probes read it: the real file unless a fixture replaces it. */
const recordText = (inject) => inject?.record ?? readFileSync(RECORD, 'utf8');

/** What a description is fingerprinted by. The exact string the model reads —
 *  not the file, whose body may change freely and is held by the ten checks
 *  above. */
const shaOf = (description) => createHash('sha256').update(description).digest('hex').slice(0, 12);

/** What a result may say, besides a `wrong:` miss. Prose in that column is a
 *  result nobody can count. `unrun` is in the list because a record written
 *  before the run is the honest state of a repository that has just copied the
 *  skills: it is not a defect in the skill, so nothing refuses it — but the
 *  section's own line has to count it, and a check below holds that line to
 *  the rows. */
const RESULTS = ['fired', 'stayed quiet', 'unrun'];
/** The two results that mean somebody tried the prompt and it behaved. */
const AS_EXPECTED = ['fired', 'stayed quiet'];

/** What the CLI will actually answer to, read from the CLI rather than listed
 *  here: a second list of command names is a second thing to forget. */
function commands() {
  const res = spawnSync(process.execPath, [join(ROOT, 'packages/cli/bin/specgate.mjs'), 'gates'], {
    encoding: 'utf8', timeout: 30_000,
  });
  if (res.status !== 0) throw new ProbeFailure(`\`specgate gates\` failed: ${res.stdout}${res.stderr}`);
  const ported = new Set();
  const pending = new Map();
  for (const line of String(res.stdout).split('\n')) {
    const m = /^(\S+)\s+(ported|not ported)\s+(\S+)/.exec(line.trim());
    if (!m) continue;
    if (m[2] === 'ported') ported.add(m[1]);
    else pending.set(m[1], m[3]);
  }
  if (ported.size === 0) throw new ProbeFailure(`\`specgate gates\` listed no ported gate:\n${res.stdout}`);

  // The commands that are not gates, DERIVED from the CLI's own usage block
  // rather than listed here. `specgate gates` lists gates, and a skill may name
  // anything the CLI answers to — `init`, `schema`, and since SG-A11
  // `review-post`, which is a command and not a gate because it judges
  // nothing. This was a hardcoded `['init', 'gates']` until `review-post`
  // existed, and then the probe reported a real command as unknown: a third
  // typed list of command names, which is the thing `specgate gates` was made
  // derived to avoid.
  const cli = readFileSync(join(ROOT, 'packages/cli/bin/specgate.mjs'), 'utf8');
  const usage = cli.slice(cli.indexOf('const USAGE = `'), cli.indexOf('options\n'));
  const other = new Set([...usage.matchAll(/^ {2}([a-z][a-z-]+)/gm)].map((m) => m[1]));
  if (!other.has('init')) {
    throw new ProbeFailure(
      'the usage block could not be read, so every command would look unknown. It is the CLI\'s '
      + 'own public surface and the right source for "may a skill name this"; if its shape '
      + 'changed, change this with it rather than hardcoding names back.',
    );
  }
  return { ported, pending, other };
}

/**
 * A source repository's own machinery. Any of these in a skill means the file
 * was copied out of that repository rather than generalised, and it is wrong
 * in every other repository — silently, because it still reads like an
 * instruction.
 */
const NOT_PORTABLE = [
  ['tools/gates/', 'one repository\'s gate directory'],
  ['tools/unity/', 'one repository\'s runner wrapper'],
  ['.unity-ci', 'one repository\'s artifact directory'],
  ['.ci/runs', 'one repository\'s artifact directory'],
  ['selectProjects', 'one runner\'s flag'],
  ['--experimental-vm-modules', 'one runner\'s invocation'],
  ['pnpm exec', 'one package manager'],
  ['ready.mjs', 'one repository\'s umbrella script'],
  ['status.mjs', 'one repository\'s machine-state script'],
  ['review-request.mjs', 'one repository\'s pre-review script'],
  ['review:request', 'one repository\'s script name'],
  ['board:check', 'one repository\'s script name'],
  ['TSK-', 'one repository\'s ticket prefix'],
  ['SIM-', 'one repository\'s ticket prefix'],
  ['OPS-', 'one repository\'s ticket prefix'],
  ['ACME-', 'one repository\'s ticket prefix'],
];

const CHECKS = [
  {
    id: 'every-skill-loads',
    name: 'a SKILL.md whose front matter names it, matching its directory, with a real description',
    check(dir) {
      for (const name of skillNames(dir)) {
        const s = skill(dir, name);
        const declared = s.field('name');
        if (!declared) throw new ProbeFailure(`skills/${name}/SKILL.md declares no name`);
        if (declared !== name) {
          throw new ProbeFailure(`skills/${name}/SKILL.md declares name: ${declared} — it must match its directory`);
        }
        const description = s.field('description');
        if (!description) {
          throw new ProbeFailure(
            `skills/${name}/SKILL.md has no description — that is the only thing that decides whether ` +
            'it is ever invoked, so a skill without one is installed and dead',
          );
        }
        // A description is a trigger, not a label. The shortest one in the four
        // source repositories that actually fires is 96 characters; a
        // three-word one is a skill that sits there.
        if (description.length < 60) {
          throw new ProbeFailure(
            `skills/${name}: the description is ${description.length} characters — too vague to trigger on. ` +
            'Say when to use it, in the words somebody would type.',
          );
        }
      }
    },
  },
  {
    id: 'names-only-commands-that-exist',
    name: 'every `specgate <command>` a skill tells an agent to run is one the CLI answers to',
    check(dir) {
      const { ported, pending, other } = commands();
      const known = new Set([...ported, ...pending.keys(), ...other]);
      for (const name of skillNames(dir)) {
        const s = skill(dir, name);
        // `[ \t]` and not `\s`: with `\s` the front matter's `name: specgate`
        // ran into the next line's `description:` and read as a command called
        // `description`. A probe that matches across a line break is checking
        // the line wrapping.
        for (const m of codeOf(s.body).matchAll(/\bspecgate[ \t]+([a-z][a-z-]*)/g)) {
          const command = m[1];
          if (!known.has(command)) {
            throw new ProbeFailure(
              `skills/${name} tells an agent to run \`specgate ${command}\`, which the CLI does not ` +
              `know. An agent handed a command that does not exist invents a substitute.\n` +
              `Known: ${[...known].sort().join(', ')}`,
            );
          }
        }
      }
    },
  },
  {
    id: 'an-unported-gate-is-named-as-unported',
    name: 'a skill naming a gate that does not exist yet must say so, with its backlog item',
    /**
     * `inject` is how this check keeps an instance when the framework has
     * nothing unported left — which is the state since SG-E1 ported the wave
     * harness, and the CLI's `PENDING` table is now empty.
     *
     * Its fixture named `ready`, then `arch-check`, then `wave`, and each time
     * the gate landed the planted defect stopped being one. Both earlier times
     * `each-check-refuses-its-own-defect` caught it and somebody edited the
     * fixture. The third time the answer is to stop keying the fixture to
     * whichever gate happens to be missing: the probe injects a pending entry
     * of its own, so the check is exercised for ever and the real table can be
     * empty without this becoming dead code.
     */
    check(dir, inject = null) {
      const { pending } = inject ?? commands();
      for (const name of skillNames(dir)) {
        const s = skill(dir, name);
        for (const [gate, card] of pending) {
          if (!new RegExp(`specgate[ \\t]+${gate}\\b`).test(codeOf(s.body))) continue;
          if (!s.text.includes(card)) {
            throw new ProbeFailure(
              `skills/${name} names \`specgate ${gate}\`, which is not ported, without naming ${card}. ` +
              'A gate that exits 2 reads like a broken tool unless the skill says it is not built yet.',
            );
          }
        }
      }
    },
  },
  {
    id: 'no-skill-apologises-for-a-gate-that-exists',
    name: 'a skill does not tell an agent that a PORTED gate is not built yet',
    check(dir) {
      // The inverse of the check above, and it exists because porting a gate
      // invalidates whatever the skills said while it was missing. MEASURED:
      // `tests-from-spec` was written an hour before red-check landed and said
      // "the gate that proves this automatically is not built yet" — true when
      // written, prose contradicting the code by the next commit.
      //
      // Paragraph-scoped, because a skill may legitimately say elsewhere that
      // something else is missing.
      const STALE = ['not ported', 'is not built', 'does not exist yet', 'not built yet', 'exits 2 and names'];
      const { ported } = commands();
      for (const name of skillNames(dir)) {
        const s = skill(dir, name);
        for (const paragraph of s.body.split(/\n\s*\n/)) {
          const flattened = flat(paragraph);
          for (const gate of ported) {
            if (!new RegExp(`specgate[ \\t]+${gate}\\b`).test(flattened)) continue;
            const stale = STALE.find((phrase) => flattened.toLowerCase().includes(phrase));
            if (stale !== undefined) {
              throw new ProbeFailure(
                `skills/${name} says ${JSON.stringify(stale)} in a paragraph about \`specgate ` +
                `${gate}\`, which IS ported. Porting a gate invalidates whatever the skills said ` +
                `while it was missing, and an agent told a working gate does not exist works around it.` +
                `\n--- the paragraph ---\n${paragraph.trim()}`,
              );
            }
          }
        }
      }
    },
  },
  {
    id: 'trailers-a-gate-actually-reads',
    name: 'every declaration a skill tells the author to write is one test-guard parses',
    check(dir) {
      // Every declaration ANY gate in the framework reads, not just
      // test-guard's: `red-check-exempt` and `crash-red-accepted` are
      // red-check's, and the claim here is that a declaration a skill asks for
      // is one SOME gate parses. The probe knew one gate's list and reported a
      // correct instruction as a defect.
      const known = new Set([
        ...DEFAULTS.testGuard.trailers,
        DEFAULTS.redCheck.exemptTrailer,
        DEFAULTS.redCheck.crashAcceptedTrailer,
        DEFAULTS.gateChange.trailer,
      ].filter(Boolean));
      for (const name of skillNames(dir)) {
        const s = skill(dir, name);
        // The shape a skill writes a declaration in: `<name>: <file> — …` or
        // `<name>: <S-id> — …`, with the placeholder in angle brackets.
        for (const m of flat(s.text).matchAll(/([a-z][a-z-]{3,}):\s*<(?:file|test file|S-id|path)>/g)) {
          if (!known.has(m[1])) {
            throw new ProbeFailure(
              `skills/${name} tells the author to write \`${m[1]}: <file> — …\`, which is not in ` +
              `testGuard.trailers (${[...known].join(', ')}). The gate would not read it, the ` +
              'declaration would waive nothing, and the author would believe it had.',
            );
          }
        }
      }
    },
  },
  {
    id: 'the-exit-vocabulary-survives',
    name: 'a skill that mentions exit 2 says, in words, that it is not a pass',
    check(dir) {
      for (const name of skillNames(dir)) {
        const s = skill(dir, name);
        // `exits 2` as well as `exit 2`: the second skill written against this
        // check said "`specgate red-check` exits 2" throughout and the check
        // never fired. A trigger narrower than the thing it triggers on is a
        // check that passes the document it was written for.
        if (!/\bexits? (?:code )?2\b|\| 2 \|/i.test(flat(s.text))) continue;
        if (!/not a pass|never a pass|not green/i.test(flat(s.text))) {
          throw new ProbeFailure(
            `skills/${name} mentions exit 2 without saying it is not a pass. That sentence is the ` +
            'whole reason the third code exists: three gates in one repository were dead for weeks ' +
            'because "could not run" and "fine" looked the same.',
          );
        }
      }
    },
  },
  {
    id: 'nothing-copied-from-one-repository',
    name: 'no skill carries a source repository\'s own script, flag, prefix or artifact path',
    check(dir) {
      for (const name of skillNames(dir)) {
        const s = skill(dir, name);
        for (const [needle, what] of NOT_PORTABLE) {
          if (flat(s.text).includes(needle)) {
            throw new ProbeFailure(
              `skills/${name} contains ${JSON.stringify(needle)} — ${what}. A skill naming one ` +
              'repository\'s machinery is wrong in every other repository, and it still reads like ' +
              'an instruction, so nothing says so at the moment it is followed.',
            );
          }
        }
      }
    },
  },
  {
    id: 'the-read-only-rule-is-in-the-phase-that-needs-it',
    name: 'implement-to-green carries the rule and the declaration, not a reference to them',
    check(dir) {
      const s = requireSentences(dir, 'implement-to-green');
      // And the disguises, which are the half no single source copy had in full.
      for (const disguise of ['as any', 'objectContaining', 'waitFor', '--update', '.only']) {
        if (!flat(s.text).includes(disguise)) {
          throw new ProbeFailure(
            `skills/implement-to-green does not name ${JSON.stringify(disguise)} as a way of bending ` +
            'a test. An agent that would not edit an assertion will reach for one of these instead.',
          );
        }
      }
    },
  },
  {
    id: 'the-test-phase-carries-its-own-verdict-words',
    name: 'tests-from-spec carries the verdict vocabulary and the vacuous-test self-check',
    check(dir) {
      requireSentences(dir, 'tests-from-spec');
    },
  },
  {
    id: 'the-review-phase-reports-defects-not-fixes',
    name: 'review carries the non-author rule, the finding shape and the remedy measurement',
    check(dir) {
      requireSentences(dir, 'review');
    },
  },

  // ── SG-C5: the hand-run trigger record ──────────────────────────────────
  //
  // None of these five checks measures whether a skill fires. They measure
  // whether the RECORD of somebody checking it is complete, consistent and
  // current — which is the most a machine can do about a decision a model
  // makes from a sentence.
  {
    id: 'every-skill-has-a-dated-trigger-record',
    name: 'every skill has a section in the trigger record, fingerprinted and dated, and no section is orphaned',
    check(dir, inject = null) {
      const installed = skillNames(dir);
      const sections = parseRecord(recordText(inject));
      const byName = new Map(sections.map((s) => [s.name, s]));
      for (const name of installed) {
        const s = byName.get(name);
        if (s === undefined) {
          throw new ProbeFailure(
            `skills/${name} has no section in docs/skill-triggers.md. A skill nobody has tried to ` +
            'trigger is the one failure mode here that leaves no trace at all: it is installed, it ' +
            'is never invoked, and the phase it holds silently stops happening.',
          );
        }
        if (s.sha === null) {
          throw new ProbeFailure(
            `the trigger record's \`${name}\` section carries no description fingerprint. Without ` +
            'it the record cannot go stale, which means it cannot be trusted either — the next ' +
            "edit to the description would leave a check that was run against something else.",
          );
        }
        if (s.date === null) {
          throw new ProbeFailure(
            `the trigger record's \`${name}\` section has no \`YYYY-MM-DD · <self|session> · …\` ` +
            'line. An undated check is a claim with no measurement behind it, and an instrument ' +
            'nobody named is a result nobody can weigh.',
          );
        }
      }
      for (const s of sections) {
        if (!installed.includes(s.name)) {
          throw new ProbeFailure(
            `the trigger record has a \`${s.name}\` section and there is no skills/${s.name}. ` +
            'A record of checking something that is not installed reads as coverage and is not.',
          );
        }
      }
    },
  },
  {
    id: 'every-prompt-in-the-record-has-exactly-one-owner',
    name: 'each section has prompts of both kinds, and every quiet prompt fires exactly one other skill or none',
    check(dir, inject = null) {
      const sections = parseRecord(recordText(inject));
      // Which skill each prompt is claimed BY, built first: the negative
      // controls are checked against it, so a prompt nobody owns and a prompt
      // two skills own are the same defect read from two directions.
      const owners = new Map();
      for (const s of sections) {
        for (const row of s.rows.filter((r) => r.kind === 'fire')) {
          const already = owners.get(row.prompt);
          if (already !== undefined) {
            throw new ProbeFailure(
              `"${row.prompt}" must fire BOTH \`${already}\` and \`${s.name}\`. One prompt, two ` +
              'skills, and the record contradicts itself: whichever fires, a row says it was wrong.',
            );
          }
          owners.set(row.prompt, s.name);
        }
      }
      for (const s of sections) {
        const fire = s.rows.filter((r) => r.kind === 'fire');
        const quiet = s.rows.filter((r) => r.kind === 'quiet');
        // Two, because one prompt is the one its author had in mind while
        // writing the description, and a description tuned to a single sentence
        // is the thing that fires for that sentence and nothing else.
        if (fire.length < 2) {
          throw new ProbeFailure(
            `the trigger record's \`${s.name}\` section has ${fire.length} prompt(s) that must ` +
            'fire. Two is the floor: one is the sentence the description was written against.',
          );
        }
        if (quiet.length === 0) {
          throw new ProbeFailure(
            `the trigger record's \`${s.name}\` section has no prompt that must NOT fire. Half the ` +
            'failure is over-triggering — a skill that fires on everything adjacent — and a record ' +
            'of only the happy prompts cannot see it.',
          );
        }
        for (const row of quiet) {
          if (row.owner === null) {
            throw new ProbeFailure(
              `the trigger record's \`${s.name}\` section says "${row.prompt}" must stay quiet and ` +
              'does not say what it fires instead. Write `quiet → `other-skill`` or `quiet → none`: ' +
              'a negative control whose positive case nobody states is a prompt somebody made up.',
            );
          }
          if (row.owner === 'none') continue;
          if (owners.get(row.prompt) !== row.owner) {
            throw new ProbeFailure(
              `the trigger record's \`${s.name}\` section says "${row.prompt}" fires ` +
              `\`${row.owner}\`, and that section does not list it as a prompt that must fire ` +
              `(it is ${owners.has(row.prompt) ? `claimed by \`${owners.get(row.prompt)}\`` : 'claimed by nobody'}). ` +
              'The two halves are one measurement — this prompt goes HERE and not THERE — so a ' +
              'pair that does not line up tests nothing.',
            );
          }
        }
      }
    },
  },
  {
    id: 'a-description-that-changed-outdates-its-trigger-record',
    name: 'the description a trigger check was run against is the one that is installed',
    check(dir, inject = null) {
      const byName = new Map(parseRecord(recordText(inject)).map((s) => [s.name, s]));
      for (const name of skillNames(dir)) {
        const s = byName.get(name);
        if (s === undefined || s.sha === null) continue;    // the check above owns that
        const description = skill(dir, name).field('description');
        const sha = shaOf(description);
        if (sha !== s.sha) {
          throw new ProbeFailure(
            `skills/${name}: the description is \`sha256:${sha}\` (${description.length} characters) ` +
            `and the trigger record was run against \`sha256:${s.sha}\` (${s.length}). The ` +
            'description IS the trigger — it is the whole of what a model reads when it decides — ' +
            `so the ${s.date} check is about a skill that is no longer installed. Re-run the ` +
            'prompts, re-date the section and put the new fingerprint in.',
          );
        }
      }
    },
  },
  {
    id: 'a-recorded-miss-is-a-red-check',
    name: 'a row whose expectation was not met fails the pack, and a result is one of the words that can be counted',
    check(dir, inject = null) {
      for (const s of parseRecord(recordText(inject))) {
        for (const row of s.rows) {
          if (row.result.startsWith('wrong:')) {
            throw new ProbeFailure(
              `the trigger record reports a MISS: \`${s.name}\`, "${row.prompt}" (${row.must}) — ` +
              `${row.result}. A recorded miss is a red check, exactly as a probe's is. Fix the ` +
              'description, or change the expectation and say so in the commit message — the ' +
              'record is in gateChange.paths for that second case.',
            );
          }
          if (!RESULTS.includes(row.result)) {
            throw new ProbeFailure(
              `the trigger record's \`${s.name}\` section records "${row.result}" for ` +
              `"${row.prompt}". A result is ${RESULTS.map((r) => `\`${r}\``).join(', ')} or ` +
              '`wrong: <what happened>`. Prose in that column is an outcome nobody can count and ' +
              'nothing can refuse.',
            );
          }
        }
      }
    },
  },
  {
    id: 'the-count-in-a-section-agrees-with-its-rows',
    name: 'the numbers a check line restates are the rows under it, including the ones nobody has tried',
    check(dir, inject = null) {
      // A restated count, which is W7 and the thing `merge-check` refuses one
      // layer out: the line says "22 rows, 20 as expected, 2 unrun" and the
      // rows are right underneath it. Leaving that unchecked would put the
      // defect this framework exists to catch inside the file that was added
      // to catch another one — and it is what makes `unrun` a counted result
      // rather than an accepted one.
      for (const s of parseRecord(recordText(inject))) {
        if (s.claimed === null) continue;                 // the dated-section check owns that
        const counted = {
          rows: s.rows.length,
          expected: s.rows.filter((r) => AS_EXPECTED.includes(r.result)).length,
          unrun: s.rows.filter((r) => r.result === 'unrun').length,
        };
        for (const [key, label] of [['rows', 'rows'], ['expected', 'as expected'], ['unrun', 'unrun']]) {
          if (s.claimed[key] !== counted[key]) {
            throw new ProbeFailure(
              `the trigger record's \`${s.name}\` section says ${s.claimed[key]} ${label} and `
              + `${counted[key]} of its rows are. A count restated beside the records it counts `
              + 'goes stale in silence — the rows are the measurement, the line is a summary of '
              + `them, and this one now reads as ${s.claimed.rows} rows, ${s.claimed.expected} as `
              + `expected, ${s.claimed.unrun} unrun where the table holds ${counted.rows}, `
              + `${counted.expected} and ${counted.unrun}.`,
            );
          }
        }
      }
    },
  },
  {
    id: 'the-trigger-record-says-what-it-does-not-prove',
    name: 'the record states that a self run is not a pass and that triggering is still W6',
    check(dir, inject = null) {
      // The same shape as `the-exit-vocabulary-survives`, one level out: a
      // document whose green can be read as "triggering is verified" is worse
      // than no document, because it closes a weak spot by renaming it. The
      // phrases are the load-bearing sentences, not a style rule.
      const text = flat(recordText(inject)).toLowerCase();
      for (const [needle, what] of [
        ['not a pass', 'a `self` run — the agent reading its own descriptions — is not evidence of dispatch'],
        ['w6', 'the weak spot this record does NOT close'],
        ['weak-spots.md', 'where that weak spot is tracked, so a reader can see it is still open'],
      ]) {
        if (!text.includes(needle)) {
          throw new ProbeFailure(
            `docs/skill-triggers.md does not say ${JSON.stringify(needle)} — ${what}. A record of ` +
            'a check that cannot say what it failed to measure is read as the measurement.',
          );
        }
      }
    },
  },
];

/**
 * The mutation harness, kept in the probe set rather than run once by hand.
 *
 * Every check above asserts something about the real `skills/` directory. On
 * their own that makes them seven assertions, not seven probes: a check whose
 * condition can never be false passes forever and says nothing. So each one is
 * also aimed at a scratch directory carrying exactly the defect it claims to
 * find, and must refuse it.
 *
 * MEASURED while writing this: `the-exit-vocabulary-survives` could not be made
 * to fail by hand, because the skill said the same thing in a second phrasing
 * the check accepts. That is a check doing its job and a hand-mutation proving
 * nothing — which is the whole argument for this table.
 */
const GOOD_DESCRIPTION =
  'Write code until the spec tests pass, without touching them. Step 3 of the spec-first flow, ' +
  'in a fresh session, after the red tests are committed.';

function fixtureSkill({ name = 'implement-to-green', description = GOOD_DESCRIPTION, body }) {
  return `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n\n${body}\n`;
}

/** A body that passes every check, so a defect planted in it is the only one. */
const CLEAN_BODY = `**You do not edit the spec test files. Ever. Silently.**

The agent whose code a test blocks is the least neutral party there is. Commit
\`spec-conflict: <file> — <why>\` and stop, or when the spec sanctioned it,
\`spec-change: <file> — <what changed>\`.

Disguises: an \`as any\`, an \`expect.objectContaining\` where an exact assertion
was written, a \`waitFor\` around a synchronous one, a suite run with
\`--update\`, a \`.only\` on the case that will not pass.

\`\`\`bash
specgate gate-probes
specgate test-guard --base origin/main
\`\`\`

Exit 2 means the gate did not run, which is not a pass. Do not push, and do not
open a pull request: the last word on a phase is a person's.
`;

/** A tests-from-spec body that passes its own check, so a defect planted in it
 *  is the only one. */
const CLEAN_TEST_PHASE_BODY = `You do not read or write an implementation plan in this session.

A value the spec does not give is a spec question, not a fixture you invent.

A case title is a string literal: the enumerator reads the file without running
it. Verdicts: assertion-red counts as proof, crash-red proves absence only, and
anything else is cannot verify.

Delete the mechanism your test names and ask whether the test would still fail.
The three recorded defect classes are in docs/weak-spots.md, W5.

Exit 2 is not a pass. Do not push; hand the result to the human.
`;

/** A review body that passes its own check. */
const CLEAN_REVIEW_BODY = `A self-review is not a review: the reviewer is not the author.

A finding carries \`file:line\`, a severity (blocker, should-fix, nit), a concrete
failure scenario, and a verdict of CONFIRMED or PLAUSIBLE. A finding you cannot
make concrete is a question, not a finding, and a recommendation is not a
finding at all.

Measure a vacuous test rather than reading it: mutate the implementation by hand
and confirm a test fails. Re-run the gates yourself — do not trust a pasted
block.

A remedy you suggest is checked like a defect: three times on one project a
reviewer's fix was applied verbatim and was itself wrong.

Exit 2 is not a pass. Do not push; hand the artifact over.
`;

/**
 * A trigger record for the fixture, rendered rather than written out: four of
 * the five record checks have their defect in the RECORD and not in the skill,
 * so each needs two of these — the one with the defect, and a clean one for
 * the control. A fixture file with the sections hand-written twice would drift
 * from the parser the first time the format moved.
 */
const RECORD_PROSE = `A skill is a gate made of prose, and it fails by not being invoked.

A \`self\` run — the agent reading its own descriptions — is not a pass.
Triggering stays W6 in docs/weak-spots.md, open.
`;

const CLEAN_RECORD_ROWS = [
  { prompt: 'the spec tests are committed and red, write the code', must: 'fire', result: 'fired' },
  { prompt: 'make the red spec tests pass without touching them', must: 'fire', result: 'fired' },
  { prompt: 'what does this repository do?', must: 'quiet → none', result: 'stayed quiet' },
];

function recordSection(over = {}) {
  return {
    name: 'implement-to-green',
    sha: shaOf(GOOD_DESCRIPTION),
    length: GOOD_DESCRIPTION.length,
    date: '2026-12-01',
    instrument: 'self',
    rows: CLEAN_RECORD_ROWS,
    ...over,
  };
}

function fixtureRecord({ prose = RECORD_PROSE, sections = [recordSection()] } = {}) {
  const body = sections.map((s) => [
    `## \`${s.name}\``,
    '',
    `description \`sha256:${s.sha}\` · ${s.length} characters`,
    `${s.date} · ${s.instrument} · ${s.rows.length} rows, `
      + `${s.rows.filter((r) => AS_EXPECTED.includes(r.result)).length} as expected`,
    '',
    '| prompt | must | what happened |',
    '|---|---|---|',
    ...s.rows.map((r) => `| ${r.prompt} | ${r.must} | ${r.result} |`),
  ].join('\n')).join('\n\n');
  return `# the trigger record\n\n${prose}\n${body}\n`;
}

/** The record the CONTROL of every record check sees: no defect in it. */
const CLEAN_RECORD = { record: fixtureRecord() };

const PLANTED = {
  'no-skill-apologises-for-a-gate-that-exists': {
    name: 'tests-from-spec',
    body: `${CLEAN_TEST_PHASE_BODY}\nThe gate \`specgate test-guard\` is not built yet, so prove it by hand.\n`,
  },
  'every-skill-loads': { description: 'Implement.' },
  'names-only-commands-that-exist': { body: CLEAN_BODY.replace('specgate test-guard', 'specgate test-gaurd') },
  // The fixture used to name whichever gate was unported — `ready`, then
  // `arch-check`, then `wave` — and every time that gate landed, the planted
  // defect stopped being one. Since SG-E1 there is no unported gate at all, so
  // the fixture names a command that will never exist and injects the pending
  // entry to go with it. The check is exercised whatever the real table says.
  'an-unported-gate-is-named-as-unported': {
    body: `${CLEAN_BODY}\nRun \`specgate pending-example\` at the end.\n`,
    inject: { pending: new Map([['pending-example', 'SG-X9']]) },
  },
  'trailers-a-gate-actually-reads': { body: CLEAN_BODY.replace('spec-change: <file>', 'test-skipped: <file>') },
  'the-exit-vocabulary-survives': { body: CLEAN_BODY.replace('which is not a pass', 'so fix it') },
  'nothing-copied-from-one-repository': { body: `${CLEAN_BODY}\nThen \`pnpm exec jest --selectProjects core\`.\n` },
  'the-read-only-rule-is-in-the-phase-that-needs-it': {
    body: CLEAN_BODY.replace('**You do not edit the spec test files. Ever. Silently.**', 'Treat the tests as settled.'),
  },
  'the-review-phase-reports-defects-not-fixes': {
    name: 'review',
    body: CLEAN_REVIEW_BODY.replace(
      "A remedy you suggest is checked like a defect: three times on one project a\nreviewer's fix was applied verbatim and was itself wrong.",
      'Suggest a fix where you can.',
    ),
  },
  'the-test-phase-carries-its-own-verdict-words': {
    name: 'tests-from-spec',
    body: CLEAN_TEST_PHASE_BODY.replace(
      'Delete the mechanism your test names and ask whether the test would still fail.',
      'Read the failure before claiming it.',
    ),
  },

  // The record checks. `cleanInject` is what makes these measurable at all:
  // the defect is in a file BESIDE the skill, so the skill fixture is identical
  // on both runs and the control has to see that file without the defect.
  'every-skill-has-a-dated-trigger-record': {
    inject: { record: fixtureRecord({ sections: [recordSection({ name: 'review' })] }) },
    cleanInject: CLEAN_RECORD,
  },
  'every-prompt-in-the-record-has-exactly-one-owner': {
    inject: {
      record: fixtureRecord({
        sections: [recordSection({
          rows: [
            ...CLEAN_RECORD_ROWS.slice(0, 2),
            // Points at a skill whose section does not list it — the half of
            // the pair that makes the control a control.
            { prompt: 'write the tests first and prove each one red', must: 'quiet → `tests-from-spec`', result: 'stayed quiet' },
          ],
        })],
      }),
    },
    cleanInject: CLEAN_RECORD,
  },
  // The one record check whose defect IS in the skill: a description nobody
  // re-ran the prompts against. Both runs see the same record, which is the
  // point — the record did not move, the trigger did.
  'a-description-that-changed-outdates-its-trigger-record': {
    description:
      'Write code until the tests pass, in a fresh session, after the red tests have been '
      + 'committed and the spec has been approved by somebody else.',
    inject: CLEAN_RECORD,
  },
  'a-recorded-miss-is-a-red-check': {
    inject: {
      record: fixtureRecord({
        sections: [recordSection({
          rows: [
            CLEAN_RECORD_ROWS[0],
            CLEAN_RECORD_ROWS[1],
            { ...CLEAN_RECORD_ROWS[2], result: 'wrong: fired, and the prompt is nobody\'s phase' },
          ],
        })],
      }),
    },
    cleanInject: CLEAN_RECORD,
  },
  'the-count-in-a-section-agrees-with-its-rows': {
    inject: {
      record: fixtureRecord({ sections: [recordSection({ rows: CLEAN_RECORD_ROWS.slice(0, 2) })] })
        // The renderer writes the honest count, so the defect has to be put in
        // afterwards: the line claims a row the table does not have.
        .replace('2026-12-01 · self · 2 rows', '2026-12-01 · self · 3 rows'),
    },
    cleanInject: CLEAN_RECORD,
  },
  'the-trigger-record-says-what-it-does-not-prove': {
    inject: {
      record: fixtureRecord({
        prose: 'The trigger check, run on 2026-12-01. Every prompt behaved as the table says.\n',
      }),
    },
    cleanInject: CLEAN_RECORD,
  },
};

/** The clean body each check's control uses: the one its own skill would carry. */
const CONTROL_BODY = {
  'tests-from-spec': CLEAN_TEST_PHASE_BODY,
  review: CLEAN_REVIEW_BODY,
};

/**
 * What each phase skill has to carry IN ITSELF rather than by reference. These
 * are the sentences an agent needs at the moment it is deciding something, and
 * a document it may not open is not where they belong.
 */
const REQUIRED_BY_SKILL = {
  'implement-to-green': [
    ['do not edit the spec test files', 'the rule itself'],
    ['spec-conflict', 'the trailer that declares a disagreement'],
    ['spec-change', 'the trailer that declares a sanctioned change'],
    ['least neutral party', 'why the agent does not get to resolve it'],
    ['specgate test-guard', 'the gate that refuses an undeclared edit'],
    ['not a pass', 'the exit-code vocabulary'],
    ['Do not push', 'the phase ends with a person, not with a push'],
  ],
  review: [
    ['self-review is not a review', 'the non-author rule'],
    ['failure scenario', 'what a finding carries instead of a fix'],
    ['blocker', 'the severity vocabulary'],
    ['PLAUSIBLE', 'the label for a finding that was neither confirmed nor refuted'],
    ['mutate the implementation', 'how a vacuous test is measured rather than read'],
    ['three times', 'the measurement behind the remedy rule'],
    ['question, not a finding', 'what an unconcrete finding is'],
    ['pasted block', 'the gates are re-run, not taken on a claim'],
  ],
  'tests-from-spec': [
    ['implementation plan', 'the input whose absence defines this phase'],
    ['spec question', 'a value the spec does not give is not a fixture to invent'],
    ['string literal', 'the naming contract the case enumerator depends on'],
    ['assertion-red', 'the verdict that counts as proof'],
    ['crash-red', 'the verdict that proves absence only'],
    ['cannot verify', 'the verdict that is neither'],
    ['delete the mechanism', 'the self-check against a vacuous test'],
    ['weak-spots', 'where the three recorded defect classes are recorded'],
    ['Do not push', 'the phase ends with a person, not with a push'],
  ],
};

function requireSentences(dir, name) {
  const s = skill(dir, name);
  const text = flat(s.text).toLowerCase();
  for (const [needle, what] of REQUIRED_BY_SKILL[name]) {
    if (!text.includes(flat(needle).toLowerCase())) {
      throw new ProbeFailure(
        `skills/${name} is missing ${JSON.stringify(needle)} — ${what}. An agent reads this file ` +
        'at the moment it is deciding, not the document it refers to.',
      );
    }
  }
  return s;
}

export const probes = [
  ...CHECKS.map((c) => ({
    id: c.id,
    name: c.name,
    run: () => c.check(SKILLS),
  })),
  {
    id: 'each-check-refuses-its-own-defect',
    name: 'every check above, aimed at a skill carrying exactly the defect it claims to find',
    run() {
      for (const c of CHECKS) {
        const planted = PLANTED[c.id];
        if (planted === undefined) {
          throw new ProbeFailure(
            `check '${c.id}' has no planted defect in PLANTED — a check that has never been ` +
            'observed to refuse anything is an assertion, not a probe',
          );
        }
        const dir = mkdtempSync(join(tmpdir(), 'specgate-skills-'));
        try {
          const name = planted.name ?? 'implement-to-green';
          mkdirSync(join(dir, name), { recursive: true });
          writeFileSync(
            join(dir, name, 'SKILL.md'),
            fixtureSkill({
              name,
              description: planted.description,
              body: planted.body ?? CONTROL_BODY[name] ?? CLEAN_BODY,
            }),
          );
          // The clean body must pass the check, or the "defect" below is not
          // the thing being measured.
          const control = mkdtempSync(join(tmpdir(), 'specgate-skills-ok-'));
          try {
            mkdirSync(join(control, name), { recursive: true });
            writeFileSync(
              join(control, name, 'SKILL.md'),
              fixtureSkill({ name, body: CONTROL_BODY[name] ?? CLEAN_BODY }),
            );
            // `cleanInject` where the defect is NOT in the skill file. The
            // trigger-record checks plant it in `docs/skill-triggers.md`, which
            // the check reads through `inject`; giving the control the same
            // inject would hand it the defect as well, and it would report
            // "refuses the CLEAN fixture" for every one of them. Where a
            // planted entry has no `cleanInject`, both runs see one inject and
            // the skill fixture is the only thing that differs — which is the
            // older and simpler case.
            c.check(control, planted.cleanInject ?? planted.inject);
          } catch (err) {
            throw new ProbeFailure(
              `check '${c.id}' refuses the CLEAN fixture: ${err.message}\nA negative control that ` +
              'fails means the next assertion proves nothing.',
            );
          } finally {
            rmSync(control, { recursive: true, force: true });
          }

          let threw = null;
          try { c.check(dir, planted.inject); } catch (err) { threw = err; }
          if (threw === null) {
            throw new ProbeFailure(
              `check '${c.id}' passed a skill carrying its own defect. Either the defect is not one, ` +
              'or the check cannot see it — and a check nobody has seen refuse anything is the ' +
              'failure mode this whole probe set exists to end (docs/weak-spots.md, W6).',
            );
          }
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      }
    },
  },
];
