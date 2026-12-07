/**
 * Probes for the money and the key (SG-E7).
 *
 * A pack of its own rather than more rows in `wave.mjs`, for two reasons. The
 * wave pack is the slowest thing in CI by a long way — it clones a scratch
 * repository several times per probe — and these rules are the ones that have
 * to hold when NOTHING else about the wave does: a shop with no ceiling
 * configured cannot dig any map, and a trail that cannot be written records no
 * launch however good the map is. So the refusals here are asked before the
 * wave's own paperwork, and most of this pack costs milliseconds.
 *
 * What it cannot do is prove that a cap stops a real model. The stub digger
 * reports whatever `WAVE_STUB_USD` says, which is how the ledger, the caps and
 * the trail are measured without spending anything — and `verified: null` on
 * the shipped digger stays null until a wave runs with a model (W10).
 */

import {
  chmodSync, readFileSync, readdirSync, writeFileSync, existsSync, appendFileSync,
} from 'node:fs';
import { join } from 'node:path';

import { ProbeFailure, assertStatus, assertOut, assertNotOut } from './_harness.mjs';
import { waveRepo } from './wave.mjs';
import {
  monthOf, settledSpend, monthSpend, stopReason, spendReview,
  secretsIn, maskOf, redact, secretValues, operatorOf, SECRET_NAMES,
} from '../_core.mjs';

// ── the fixtures ───────────────────────────────────────────────────────────

const KEY = 'sk-ant-api03-PROBEPROBEPROBEPROBE';
const OWN = 'zzzz-a-key-whose-variable-nobody-here-has-heard-of';

/** A settled row: a launch whose cost the digger reported. */
const settled = (over) => ({
  t: '2026-12-01T10:00:00Z', id: 'r1', ticket: 'DEMO-1', wave: 0, tunnel: 'T1',
  model: 'haiku', digger: 'claude', cap: 2, operator: 'sam@example.invalid', usd: 1.25,
  minutes: 3, status: 'done', ...over,
});

/** A reservation: a launch that started and whose settlement never arrived. */
const launched = (over) => settled({
  id: 'r2', tunnel: 'T2', usd: null, minutes: null, status: 'launched', ...over,
});

const eq = (got, want, what) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    throw new ProbeFailure(`${what}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
  }
};

const has = (text, needle, what) => {
  if (!String(text).includes(needle)) {
    throw new ProbeFailure(`${what}: expected the text to contain "${needle}"\n${String(text).slice(0, 800)}`);
  }
};

const hasNot = (text, needle, what) => {
  if (String(text).includes(needle)) {
    throw new ProbeFailure(`${what}: the text must NOT contain "${needle}"\n${String(text).slice(0, 800)}`);
  }
};

/** The month the fixtures are dated in, and the one a live run writes into. */
const NOW = () => monthOf(new Date().toISOString());

export const probes = [
  // ── the caps, as arithmetic ──────────────────────────────────────────────
  {
    id: 'an-unreadable-cost-is-charged-at-its-cap',
    name: 'the defect SG-E1 shipped: a cap an unknown cost walks through is a label',
    run() {
      const rows = [settled({ usd: 1.25 }), launched({})];
      const sum = monthSpend(rows, { month: '2026-12', ceiling: 10 });
      // What can be PROVED, and what the cap is measured against: $1.25 was
      // reported, and the run whose cost nobody could read counts at the $2 it
      // was launched under. `Number(r.usd) || 0` — the first version of this —
      // made the second row free and the cap unreachable.
      eq(sum.usd, 1.25, 'the money that was reported');
      eq(sum.charged, 3.25, 'the money the caps are measured against');
      eq(sum.unknown, 1, 'the runs with no readable cost');
      eq(sum.headroom, 6.75, 'what is left of the ceiling');
      // And a month of nothing but unknowns is not a free month.
      const blind = monthSpend([launched({}), launched({ id: 'r3' })], { month: '2026-12', ceiling: 10 });
      eq(blind.usd, null, 'every row unknown');
      eq(blind.charged, 4, 'two runs at their caps');
    },
  },
  {
    id: 'a-row-that-can-be-neither-costed-nor-charged-is-uncountable',
    name: 'a ceiling that cannot be computed is not a ceiling',
    run() {
      const sum = monthSpend([settled({}), launched({ cap: undefined })], { month: '2026-12', ceiling: 10 });
      eq(sum.uncountable, ['r2'], 'the row with neither a cost nor a cap');
      // It is NOT folded into the total as a zero: the charge stops at what can
      // be charged, and the caller refuses rather than reading 1.25 as the
      // month's spend.
      eq(sum.charged, 1.25, 'what is still chargeable');
      const unreadable = monthSpend([settled({ t: 'the fourth of July', usd: null, cap: null })], {});
      eq(unreadable.uncountable.length, 1, 'a row whose timestamp is not a date');
    },
  },
  {
    id: 'the-settlement-supersedes-the-reservation-and-a-re-dig-does-not',
    name: 'two rows for one launch are one launch; two launches of one tunnel are two',
    run() {
      const one = settledSpend([launched({ id: 'x' }), settled({ id: 'x', usd: 0.9 })]);
      eq(one.length, 1, 'a reservation and its settlement');
      eq(one[0].usd, 0.9, 'the last row for an id wins');
      // The measured reason the id carries a timestamp: with
      // `ticket-wave-tunnel` as the id, digging T1 a second time superseded the
      // first launch and its money left the month.
      const twice = settledSpend([
        settled({ id: 'DEMO-1-w0-T1-aaa', usd: 1 }),
        settled({ id: 'DEMO-1-w0-T1-bbb', usd: 1 }),
      ]);
      eq(twice.length, 2, 'two launches of the same tunnel');
      eq(monthSpend(twice, { month: '2026-12' }).charged, 2, 'both are charged');
      // A hand-written row with no id is not silently merged with another.
      eq(settledSpend([settled({ id: undefined }), settled({ id: undefined })]).length, 2, 'two rows with no id');
    },
  },
  {
    id: 'a-killed-wave-costs-its-cap',
    name: 'the reservation is why a process killed mid-run is not free',
    run() {
      // The reservation alone, which is exactly what the trail holds when the
      // operator presses ctrl-C: charged at the cap, and visible as unknown.
      const sum = monthSpend([launched({})], { month: '2026-12', ceiling: 5 });
      eq({ usd: sum.usd, charged: sum.charged, unknown: sum.unknown, runs: sum.runs },
        { usd: null, charged: 2, unknown: 1, runs: 1 }, 'a launch with no settlement');
    },
  },
  {
    id: 'the-month-is-utc-and-comes-from-the-timestamp',
    name: 'a stored month is a field that can disagree with the timestamp beside it',
    run() {
      eq(monthOf('2026-12-01T10:00:00Z'), '2026-12', 'a plain UTC timestamp');
      eq(monthOf('2026-12-31T23:30:00-05:00'), '2027-01', 'an offset that is next month in UTC');
      // The boundary, and the ONLY way to observe the rule: on a machine whose
      // own clock is UTC — which is every CI runner — `getMonth` and
      // `getUTCMonth` answer the same thing for every input, so planting the
      // local-time defect changes nothing. MEASURED: the mutation survived
      // this probe until it moved the machine instead of the timestamp.
      const tz = process.env.TZ;
      try {
        process.env.TZ = 'Pacific/Kiritimati';     // UTC+14, where it is already January
        eq(monthOf('2026-12-31T23:30:00Z'), '2026-12', 'December, read on a machine where it is January');
      } finally {
        if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz;
      }
      eq(monthOf('the fourth of July'), null, 'a timestamp that is not a date');
      eq(monthOf(undefined), null, 'no timestamp at all');
      // The row's own `month` field, if somebody writes one, is not read.
      eq(monthSpend([settled({ month: '1999-01' })], { month: '2026-12' }).runs, 1, 'a row that claims another month');
    },
  },
  {
    id: 'both-caps-stop-the-loop-and-the-one-that-stopped-it-says-so',
    name: 'WV16 and WV20: a cap that does not name itself leaves the operator guessing',
    run() {
      const under = stopReason({
        waveCharged: 1, waveCap: 8, monthCharged: 1, ceiling: 40, perDigger: 2, month: '2026-12',
      });
      eq(under, null, 'a launch with room under both');
      const wave = stopReason({
        waveCharged: 7, waveCap: 8, monthCharged: 7, ceiling: 40, perDigger: 2,
        month: '2026-12', tunnel: 'T4',
      });
      eq(wave.code, 'WV16', "the wave's own cap");
      has(wave.why, 'stopping before T4', 'which tunnel did not launch');
      const month = stopReason({
        waveCharged: 0, waveCap: 8, monthCharged: 39, ceiling: 40, perDigger: 2,
        month: '2026-12', tunnel: 'T1',
      });
      eq(month.code, 'WV20', 'the ceiling across every wave');
      has(month.why, 'wave.usdPerMonth', 'where the ceiling is raised');
      has(month.why, '2026-12', 'which month is spent');
      // A wave that would cross BOTH is reported as the wave's own cap, because
      // that is the one its operator can act on without asking anybody.
      eq(stopReason({
        waveCharged: 7, waveCap: 8, monthCharged: 39, ceiling: 40, perDigger: 2, month: '2026-12',
      }).code, 'WV16', 'both caps at once');
      // No ceiling configured is not "no limit" here: the caller refuses before
      // this is asked, and this function does not invent one.
      eq(stopReason({ waveCharged: 0, waveCap: 8, monthCharged: 99, ceiling: null, perDigger: 2 }), null, 'no ceiling passed');
    },
  },
  {
    id: 'the-review-answers-who-ran-what-at-what-cost',
    name: 'the card asks for three groupings, and a hidden unknown is a footnote nobody prints',
    run() {
      const rows = [
        settled({ id: 'a', operator: 'sam@example.invalid', ticket: 'DEMO-1', model: 'haiku', usd: 1 }),
        settled({ id: 'b', operator: 'lee@example.invalid', ticket: 'DEMO-2', model: 'opus', usd: 3 }),
        launched({ id: 'c', operator: 'lee@example.invalid', ticket: 'DEMO-2', model: 'opus' }),
      ];
      const review = spendReview(rows, { month: '2026-12', ceiling: 10 });
      eq(review.total.charged, 6, 'the month, charged');
      eq(review.total.unknown, 1, 'the unknown kept in sight');
      eq(review.byOperator.map((r) => [r.key, r.charged]),
        [['lee@example.invalid', 5], ['sam@example.invalid', 1]], 'who spent it');
      eq(review.byTicket.map((r) => [r.key, r.runs]), [['DEMO-1', 1], ['DEMO-2', 2]], 'which ticket');
      // In the GROUPS too, and not only in the total: a row reading "$5 over 2
      // runs" with the unknown dropped is the table whose footnote is missing.
      // MEASURED: a mutation that zeroed the groups' unknowns survived this
      // probe while the total's assertion above passed.
      eq(review.byOperator.map((r) => [r.key, r.unknown]),
        [['lee@example.invalid', 1], ['sam@example.invalid', 0]], 'whose cost could not be read');
      eq(review.byModel.map((r) => r.unknown), [0, 1], 'and on which model');
      eq(review.byModel.map((r) => [r.key, r.charged]), [['haiku', 1], ['opus', 5]], 'which model');
      eq(review.byMonth.map((r) => r.key), ['2026-12'], 'which month');
      // A row from another month is not in a month's review at all.
      eq(spendReview([...rows, settled({ id: 'd', t: '2026-11-02T00:00:00Z', usd: 9 })],
        { month: '2026-12' }).total.charged, 6, 'last month stays in last month');
    },
  },

  // ── the key ──────────────────────────────────────────────────────────────
  {
    id: 'a-secret-in-a-committed-file-is-named-by-shape-and-never-quoted',
    name: 'WV21: a refusal that quoted the key would copy it into every log that tripped over it',
    run() {
      const found = secretsIn(`{\n  "note": "${KEY}"\n}`, { where: 'docs/waves/X.wave.json' });
      eq(found.length, 1, 'one key in the file');
      eq({ shape: found[0].shape, line: found[0].line, where: found[0].where },
        { shape: 'an Anthropic API key', line: 2, where: 'docs/waves/X.wave.json' },
        'what it is and where');
      hasNot(JSON.stringify(found), KEY, 'the finding');
      has(found[0].mask, 'sk-a', 'enough of it to recognise');
      has(maskOf(KEY), `(${KEY.length} chars)`, 'and how long it is');
      // The shapes this repository claims to know, each on its own line so a
      // regression names the one that stopped matching.
      for (const [what, text] of [
        ['a GitHub token', 'ghp_0123456789012345678901234567890123'],
        ['an AWS access key id', 'AKIAIOSFODNN7EXAMPLE'],
        ['a Slack token', 'xoxb-0123456789-0123456789-abcdefghij'],
        ['a private key', '-----BEGIN RSA PRIVATE KEY-----'],
        ['an OpenAI-style API key', 'sk-abcdefghij0123456789abcdefghij0123'],
        ['a secret-shaped name', 'MY_COMPANY_LLM_TOKEN=abcdefghij0123456789abcd'],
      ]) {
        if (secretsIn(text, { where: 'f' }).length === 0) {
          throw new ProbeFailure(`${what} was not recognised: ${text.slice(0, 8)}…`);
        }
      }
    },
  },
  {
    id: 'a-short-value-under-a-secret-shaped-name-is-not-a-secret',
    name: 'a scanner that flags TOKEN=1 teaches people to turn it off',
    run() {
      eq(secretsIn('API_TOKEN=abc', { where: 'f' }), [], 'a three-character value');
      eq(secretsIn('run: npm test -- --token=1', { where: 'f' }), [], 'a flag that happens to be called token');
      eq(secretsIn('wave.hard.H-1.run: npm run lint', { where: 'f' }), [], 'an ordinary command');
      // And a 60 MB log is not destroyed by replacing every short value in it.
      eq(redact('USER=sam HOME=/x', { values: [{ name: 'USER', value: 'sam' }] }), 'USER=sam HOME=/x', 'a short value');
    },
  },
  {
    id: 'redaction-takes-the-value-out-by-name-and-by-shape',
    name: 'each mechanism catches what the other cannot',
    run() {
      const values = secretValues(
        { ANTHROPIC_API_KEY: KEY, MY_COMPANY_LLM_KEY: OWN, USER: 'sam' },
        ['MY_COMPANY_LLM_KEY'],
      );
      eq(values.map((v) => v.name).sort(), ['ANTHROPIC_API_KEY', 'MY_COMPANY_LLM_KEY'], 'the values this machine has');
      const log = `ANTHROPIC_API_KEY=${KEY}\nalso ${OWN}\n`
        + 'found sk-ant-api03-LITERALLITERALLITERAL in a file\n'
        // A fourth case, and the only one that exercises the assignment shape:
        // a name this machine does not have in its environment, so the by-name
        // pass leaves it and the shape has to read the value out of the middle
        // of the line. MEASURED: without it, a mutation that replaced the whole
        // match — name and all — survived this probe.
        + 'OTHER_SERVICE_TOKEN=abcdefghij0123456789abcdef\n';
      const clean = redact(log, { values });
      hasNot(clean, KEY, 'the key with its name beside it');
      hasNot(clean, OWN, "the key whose variable only the operator's config knows");
      hasNot(clean, 'sk-ant-api03-LITERALLITERALLITERAL', 'the key with no name at all');
      has(clean, '«redacted: $ANTHROPIC_API_KEY»', 'the name stays, so a reader knows what happened');
      has(clean, '«redacted: an Anthropic API key»', 'and the shape, where there was no name');
      // The surrounding log survives: a redaction that eats the line it was in
      // is as useless as no log.
      has(clean, 'found ', 'the words around it');
      has(clean, ' in a file', 'on both sides');
      hasNot(clean, 'abcdefghij0123456789abcdef', 'a value whose name this machine does not have');
      has(clean, 'OTHER_SERVICE_TOKEN=«redacted: a value assigned to a secret-shaped name»',
        'the name, which is what tells a reader which credential to rotate');
      // A value the machine does not have redacts nothing by name — the honest
      // half of this is that `secretValues` reads the environment it was given.
      eq(secretValues({}, []).length, 0, 'a machine with none of them set');
      if (!SECRET_NAMES.includes('ANTHROPIC_API_KEY')) throw new ProbeFailure('the built-in list lost the one name that matters here');
    },
  },
  {
    id: 'the-operator-is-the-git-identity-then-the-shell-then-unknown',
    name: 'a trail with no operator column cannot answer the question the card asks',
    run() {
      eq(operatorOf({ gitEmail: 'sam@example.invalid\n', env: { USER: 'sam' } }), 'sam@example.invalid', 'the git identity');
      eq(operatorOf({ gitEmail: '   ', env: { USER: 'sam' } }), 'sam', 'no git identity');
      eq(operatorOf({ gitEmail: null, env: { LOGNAME: 'ci' } }), 'ci', 'a shell with no USER');
      eq(operatorOf({ env: {} }), 'unknown', 'neither');
    },
  },

  // ── the harness, on a scratch repository ─────────────────────────────────
  {
    id: 'every-launch-is-in-the-trail-with-who-ran-it-and-what-it-cost',
    name: 'the card: the trail retained and reviewable — a real dig, then the review',
    baseline: true,
    run() {
      const s = waveRepo();
      try {
        s.git('config', 'user.email', 'sam@example.invalid');
        assertStatus(s.run(['checks', 'DEMO-1']), 0, 'the checks');
        assertStatus(s.run(['controls', 'DEMO-1']), 0, 'the controls');
        const dug = s.run(['dig', 'DEMO-1', '--only', 'T1,T2'], { WAVE_STUB_USD: '0.5' });
        assertStatus(dug, 0, 'two tunnels');
        const trailAt = join(s.store, 'spend.jsonl');
        const rows = readFileSync(trailAt, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
        eq(rows.length, 4, 'a reservation and a settlement per launch');
        eq(rows.filter((r) => r.status === 'launched').length, 2, 'the reservations');
        eq([...new Set(rows.map((r) => r.operator))], ['sam@example.invalid'], 'who ran it');
        eq([...new Set(rows.map((r) => r.ticket))], ['DEMO-1'], 'which ticket');
        eq(rows.filter((r) => r.status === 'done').map((r) => r.usd), [0.5, 0.5], 'what it cost');
        if (rows.some((r) => typeof r.cap !== 'number')) {
          throw new ProbeFailure('a row with no cap cannot be charged when its cost is unreadable');
        }
        // Append-only, asserted as bytes: the settlement is a NEW row and the
        // reservation it supersedes is still there to be read.
        const before = readFileSync(trailAt, 'utf8');
        const third = s.run(['dig', 'DEMO-1', '--only', 'T3'], { WAVE_STUB_USD: '0.25' });
        assertStatus(third, 0, 'a third tunnel');
        // The wave's own running total is read from the TRAIL and not from
        // zero: a later dig of the same wave knows what the earlier ones cost.
        assertOut(third, 'this wave: $1.25 charged of $4 (it stood at $1)', 'the wave so far');
        assertOut(third, `${NOW()}: $1.25 charged of a $40 ceiling`, 'and the month so far');
        const after = readFileSync(trailAt, 'utf8');
        if (!after.startsWith(before)) {
          throw new ProbeFailure('the trail was rewritten: the earlier rows are not a prefix of the file');
        }
        // And the review, which is the half a person reads.
        const review = s.run(['trail', 'spend']);
        assertStatus(review, 0, 'the review');
        assertOut(review, '$1.25 charged', 'three launches at 0.5, 0.5 and 0.25');
        assertOut(review, 'sam@example.invalid', 'who');
        assertOut(review, 'DEMO-1', 'which ticket');
        assertOut(review, 'of a $40 ceiling', 'where the month stands');
        assertOut(review, NOW(), 'which month');
        // Read-only: a review that appended to what it reviews would be a
        // trail that grows when somebody looks at it.
        eq(readFileSync(trailAt, 'utf8'), after, 'the trail after a review');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'the-reservation-is-written-before-the-agent-starts',
    name: 'a row written afterwards makes a wave killed mid-run free, and no later count can tell',
    run() {
      const s = waveRepo();
      try {
        assertStatus(s.run(['checks', 'DEMO-1']), 0, 'the checks');
        assertStatus(s.run(['controls', 'DEMO-1']), 0, 'the controls');
        // The stub reads the trail and refuses to work unless its own
        // reservation is already in it, which is the only way to tell the two
        // orders apart from outside.
        const dug = s.run(['dig', 'DEMO-1', '--only', 'T1'], { WAVE_STUB_MODE: 'audit' });
        assertStatus(dug, 0, 'a digger that audited the trail before working');
        assertNotOut(dug, 'reservation(s) in the trail', 'the stub did not complain');
        assertOut(dug, 'T1 done', 'and it did its work');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'a-wave-with-no-monthly-ceiling-does-not-dig',
    name: 'WV20: the per-wave cap is written by whoever runs the wave',
    run() {
      const s = waveRepo({ wave: { usdPerMonth: null } });
      try {
        const res = s.run(['dig', 'DEMO-1']);
        assertStatus(res, 2, 'no ceiling configured');
        assertOut(res, 'WV20', 'the code');
        assertOut(res, 'twelve waves on a Friday', 'the reason');
        // Asked BEFORE the wave's own paperwork, and nothing was created: the
        // tunnels directory does not exist, because the refusal came first.
        if (existsSync(s.storeFile('tunnels', 'T1'))) throw new ProbeFailure('a tunnel was cloned for a wave that may not spend');
        if (existsSync(s.storeFile('map-validated.json'))) throw new ProbeFailure('the map was validated by a phase that refused');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'the-ceiling-counts-every-wave-in-the-store',
    name: 'WV20 against a month another ticket already spent — the whole point of the card',
    run() {
      const s = waveRepo({ wave: { usdPerMonth: 2 } });
      try {
        // Another ticket, this month, $1.50 of a $2 ceiling. Nothing about this
        // wave's own map or cap says anything about it.
        writeFileSync(join(s.store, 'spend.jsonl'), `${JSON.stringify({
          t: new Date().toISOString(), id: 'OTHER-9-w0-T1-aaa', ticket: 'OTHER-9', wave: 0,
          tunnel: 'T1', model: 'opus', cap: 2, operator: 'lee@example.invalid', usd: 1.5,
          minutes: 9, status: 'done',
        })}\n`);
        assertStatus(s.run(['checks', 'DEMO-1']), 0, 'the checks');
        assertStatus(s.run(['controls', 'DEMO-1']), 0, 'the controls');
        const res = s.run(['dig', 'DEMO-1']);
        assertStatus(res, 1, 'a month already spent');
        assertOut(res, 'WV20', 'the code');
        assertOut(res, 'stopping before T1', 'not one digger launched');
        assertOut(res, '$1.50 of', 'what the month already stood at');
        if (existsSync(s.storeFile('tunnels', 'T1'))) throw new ProbeFailure('a tunnel was cloned after the ceiling stopped the wave');
        const rows = readFileSync(join(s.store, 'spend.jsonl'), 'utf8').trim().split('\n');
        eq(rows.length, 1, 'no launch was reserved');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'a-dry-run-prices-the-wave-and-writes-nothing',
    name: 'the card: a dry-run mode that reports the predicted cost and spends nothing',
    run() {
      const s = waveRepo({ wave: { usdPerMonth: 2 } });
      try {
        assertStatus(s.run(['checks', 'DEMO-1']), 0, 'the checks');
        const res = s.run(['dig', 'DEMO-1', '--dry-run']);
        assertStatus(res, 0, 'a dry run');
        assertOut(res, 'up to $1', 'what each tunnel could cost');
        assertOut(res, 'predicted: 2 tunnel(s), up to $2', 'the two the ceiling has room for');
        assertOut(res, 'nothing was launched and nothing was spent', 'the claim');
        // The rows the caps would NOT allow are reported rather than dropped:
        // the question a dry run answers is where it would stop.
        assertOut(res, 'T3 would not launch', 'the third tunnel');
        assertOut(res, 'T4 would not launch', 'the fourth');
        assertOut(res, 'a dry run proves the money, not the login', 'what it did not prove');
        // Nothing created, nothing appended, nothing run. The trail file may
        // exist (the writability check makes it) and must hold no row.
        const trailAt = join(s.store, 'spend.jsonl');
        eq(existsSync(trailAt) ? readFileSync(trailAt, 'utf8') : '', '', 'the trail after a dry run');
        if (existsSync(s.storeFile('tunnels', 'T1'))) throw new ProbeFailure('a dry run cloned a tunnel');
        if (existsSync(s.storeFile('inbox', 'T1.git'))) throw new ProbeFailure('a dry run made an inbox');
        if (existsSync(s.storeFile('ledger.jsonl'))) throw new ProbeFailure('a dry run wrote to the ledger');
        if (existsSync(join(s.dir, 'src', 'thing.js'))
          && readFileSync(join(s.dir, 'src', 'thing.js'), 'utf8').includes('n * n')) {
          throw new ProbeFailure('a dry run let a digger write the implementation');
        }
        // And it runs without the controls, which is the point: it is the phase
        // that is safe while deciding whether to run the wave at all.
        if (existsSync(s.storeFile('controls.jsonl'))) throw new ProbeFailure('the fixture planted controls this probe did not ask for');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'a-trail-that-cannot-be-written-launches-nothing',
    name: 'WV22: retention with teeth — the audit gap would be exactly where the money is',
    run() {
      const s = waveRepo();
      try {
        const trailAt = join(s.store, 'spend.jsonl');
        writeFileSync(trailAt, '');
        chmodSync(trailAt, 0o444);
        const res = s.run(['dig', 'DEMO-1']);
        assertStatus(res, 2, 'a trail that cannot be appended to');
        assertOut(res, 'WV22', 'the code');
        assertOut(res, 'who spent what', 'the reason');
        if (existsSync(s.storeFile('tunnels', 'T1'))) throw new ProbeFailure('a tunnel was cloned with no trail to record it');
        chmodSync(trailAt, 0o644);
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'a-hand-edited-trail-stops-the-next-wave-rather-than-reading-as-cheap',
    name: 'WV20: a row with neither a cost nor a cap makes the month uncomputable',
    run() {
      const s = waveRepo();
      try {
        appendFileSync(join(s.store, 'spend.jsonl'), `${JSON.stringify({
          t: new Date().toISOString(), id: 'DEMO-1-w0-T1-xxx', ticket: 'DEMO-1', wave: 0,
          tunnel: 'T1', status: 'launched', usd: null, operator: 'lee@example.invalid',
        })}\n`);
        const res = s.run(['dig', 'DEMO-1']);
        assertStatus(res, 2, 'a row that can be neither costed nor charged');
        assertOut(res, 'WV20', 'the code');
        assertOut(res, 'DEMO-1-w0-T1-xxx', 'which row');
        assertOut(res, 'A ceiling that cannot be computed is not a ceiling', 'the rule');
        assertOut(res, 'append-only', 'how to fix it without rewriting the trail');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'a-key-in-a-committed-file-refuses-every-phase',
    name: 'WV21 end to end, and the value is in no message the gate prints',
    run() {
      const s = waveRepo();
      try {
        // In the map, which is a file under version control and is read on
        // every phase. The scan reads it as TEXT and before it is parsed.
        const at = join(s.dir, 'docs', 'waves', 'DEMO-1.wave.json');
        writeFileSync(at, readFileSync(at, 'utf8').replace('"wave": 0', `"wave": 0, "x": "${KEY}"`));
        for (const phase of ['checks', 'plan', 'dig']) {
          const res = s.run([phase, 'DEMO-1']);
          assertStatus(res, 2, `${phase} with a key in the map`);
          assertOut(res, 'WV21', 'the code');
          assertOut(res, 'an Anthropic API key', 'the shape');
          assertOut(res, 'Rotate what was committed', 'what deleting the line does not do');
          assertNotOut(res, KEY, 'the value itself');
        }
        // And in the config, where the digger's own command line lives.
        const clean = waveRepo({ wave: { briefExtra: `our key is ${KEY}` } });
        try {
          const res = clean.run(['plan', 'DEMO-1']);
          assertStatus(res, 2, 'a key in wave.briefExtra');
          assertOut(res, 'wave.briefExtra:1', 'which field and line');
          assertNotOut(res, KEY, 'the value itself');
        } finally {
          clean.cleanup();
        }
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'what-the-digger-printed-is-redacted-before-it-is-written-down',
    name: 'a log an operator pastes into a chat is the other half of the key question',
    run() {
      const s = waveRepo({ wave: { secretEnv: ['MY_COMPANY_LLM_KEY'] } });
      try {
        assertStatus(s.run(['checks', 'DEMO-1']), 0, 'the checks');
        assertStatus(s.run(['controls', 'DEMO-1']), 0, 'the controls');
        const dug = s.run(['dig', 'DEMO-1', '--only', 'T1'], {
          WAVE_STUB_MODE: 'leak',
          ANTHROPIC_API_KEY: KEY,
          MY_COMPANY_LLM_KEY: OWN,
        });
        assertStatus(dug, 0, 'a digger that printed its own credentials');
        assertNotOut(dug, KEY, "the gate's own output");
        const runs = s.storeFile('runs');
        const log = readdirSync(runs).filter((f) => f.endsWith('-T1.log'));
        eq(log.length, 1, "the digger's console, written down");
        const logs = readFileSync(join(runs, log[0]), 'utf8');
        hasNot(logs, KEY, 'the log file');
        hasNot(logs, OWN, 'the log file, for a name only the config knows');
        hasNot(logs, 'sk-ant-api03-LITERALLITERALLITERAL', 'the log file, for a key with no name beside it');
        has(logs, '«redacted: $ANTHROPIC_API_KEY»', 'the marker that says what happened');
        has(logs, '«redacted: an Anthropic API key»', 'and the one for the key with no name');
        has(logs, 'found ', 'the rest of the line');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'a-digger-may-not-write-a-credential-into-the-trail',
    name: 'WV21: the trail is the one thing the harness writes that gets committed',
    run() {
      const s = waveRepo();
      try {
        const res = s.run(['trail', 'claim', '--ticket', 'DEMO-1', '--tunnel', 'T1',
          '--target', 'S1', '--hypothesis', `use the key ${KEY}`]);
        assertStatus(res, 1, 'a claim with a credential in it');
        assertOut(res, 'WV21', 'the code');
        assertOut(res, "the claim event's hypothesis", 'which field');
        assertOut(res, 'committed artifact', 'why it is refused rather than redacted');
        assertNotOut(res, KEY, 'the value itself');
        // And nothing was appended: a refused event is not half-written.
        const at = s.storeFile('trails.jsonl');
        if (existsSync(at) && readFileSync(at, 'utf8').includes('sk-ant')) {
          throw new ProbeFailure('the refused event reached the trail anyway');
        }
        // The same claim without it is accepted, so the rule is about the
        // credential and not about the field.
        const ok = s.run(['trail', 'claim', '--ticket', 'DEMO-1', '--tunnel', 'T1',
          '--target', 'S1', '--hypothesis', 'use a lookup table']);
        assertStatus(ok, 0, 'the same claim with no credential in it');
        assertOut(ok, 'appended: claim by digger-1', 'what was written');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'a-store-anybody-can-read-is-not-a-store',
    name: 'the run logs hold whatever the digger printed, and the trail says who spent what',
    run() {
      const s = waveRepo();
      try {
        chmodSync(s.store, 0o755);
        const res = s.run(['plan', 'DEMO-1']);
        assertStatus(res, 2, 'a world-readable store');
        assertOut(res, 'must be 700', 'the requirement');
        assertOut(res, 'whatever the digger printed', 'the reason');
        chmodSync(s.store, 0o700);
        assertStatus(s.run(['plan', 'DEMO-1']), 0, 'the same store at 700');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'the-plan-says-where-the-month-stands',
    name: 'the phase a reader uses to decide whether to run it at all',
    run() {
      const s = waveRepo({ wave: { usdPerMonth: 10 } });
      try {
        writeFileSync(join(s.store, 'spend.jsonl'), `${JSON.stringify({
          t: new Date().toISOString(), id: 'OTHER-9-w0-T1-aaa', ticket: 'OTHER-9', wave: 0,
          tunnel: 'T1', model: 'opus', cap: 2, operator: 'lee@example.invalid', usd: null,
          minutes: null, status: 'launched',
        })}\n`);
        const res = s.run(['plan', 'DEMO-1']);
        assertStatus(res, 0, 'the plan');
        assertOut(res, 'worst case $4 of a $4 cap', "this wave's own cap");
        assertOut(res, '$2 charged of a $10 ceiling, $8 left', 'and the month it would run in');
        assertOut(res, 'charged at their cap', 'the unknown row, and what it counts as');
        assertOut(res, 'launches no agent', 'what this phase spends');
      } finally {
        s.cleanup();
      }
    },
  },
  {
    id: 'the-review-needs-no-ticket-and-says-so-when-there-is-nothing',
    name: 'a ceiling is a question about the store, not about one wave',
    run() {
      const s = waveRepo();
      try {
        const empty = s.run(['trail', 'spend']);
        assertStatus(empty, 0, 'a store nothing has run in');
        assertOut(empty, 'no digger has run', 'the honest empty answer');
        assertOut(empty, 'every month on record', 'the scope of the review');
        const bad = s.run(['trail', 'spend', '--month', 'December']);
        assertStatus(bad, 1, 'a month that is not a month');
        assertOut(bad, 'YYYY-MM', 'the shape it wants');
        const typo = s.run(['trail', 'spent', '--ticket', 'DEMO-1']);
        assertStatus(typo, 1, 'a trail type nobody has');
        assertOut(typo, 'is not a trail type', 'the reason');
        assertOut(typo, '`spend` prints the money', 'the one that was meant');
      } finally {
        s.cleanup();
      }
    },
  },
];
