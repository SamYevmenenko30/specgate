/**
 * probes/plan.mjs — the checklist gate, probed.
 *
 * Every probe here plants one known defect in a scratch repository and asserts
 * what the gate says about it. Three of them exist because the gate's FIRST
 * version said something useless rather than something wrong, which is the
 * failure mode of a gate whose output a person has to read:
 *
 *   - a status line that is three amendments long printed whole, and the
 *     checklist became the record;
 *   - every duplicate id in the repository reported for one touched file —
 *     true about the ledger, no answer to the question asked;
 *   - one note per open ledger row, where a single module in the largest
 *     corpus owes fifty-three.
 *
 * All three were found by running the gate against a real corpus before it had
 * a probe, and each is now a case here.
 */

import { gitScratch, runGate, assertStatus, assertOut, assertNotOut } from './_harness.mjs';

const OK = 0;
const FAIL = 1;
const CANNOT_RUN = 2;

const GATE = 'plan';

const CONFIG = {
  ticketPrefixes: ['DEMO'],
  architecture: { modulesDir: 'libs', passports: 'module.yaml' },
  plan: { decisionsDir: 'docs/decisions', debtDir: 'docs/debt' },
};

/** `wallet` is depended on by `checkout`, so a path in wallet must be told. */
const PASSPORTS = {
  'libs/checkout/module.yaml': 'name: checkout\ndependsOn:\n  - wallet\n',
  'libs/wallet/module.yaml': 'name: wallet\ndependsOn: []\n',
};
const SOURCE = {
  'libs/wallet/src/ledger.ts': 'export const ledger = () => 0;\n',
  'libs/checkout/src/pay.ts': 'export const pay = () => 0;\n',
};

const record = (status, body = 'It is about the wallet module.') =>
  `# A decision\n\n**Status:** ${status}\n\n${body}\n`;

const repo = ({ config = {}, files = {} } = {}) => gitScratch({
  config: { ...CONFIG, ...config },
  files: {
    ...PASSPORTS,
    ...SOURCE,
    'docs/decisions/ADR-0001-the-wallet-is-a-ledger.md': record('Accepted'),
    'docs/debt/TD-0001-wallet-rounds-down.md': record('Open · accepted for the release'),
    ...files,
  },
});

const run = (s, args = ['libs/wallet/src/ledger.ts']) => runGate(s.dir, GATE, args);

export const probes = [
  {
    id: 'baseline',
    baseline: true,
    name: 'a module with a passport, a decision and a ledger row: the checklist prints all three',
    run() {
      const s = repo();
      try {
        const res = run(s);
        assertStatus(res, OK, 'baseline');
        assertOut(res, 'wallet', 'baseline — the module is not named');
        assertOut(res, 'depended on by: checkout',
          'baseline — the reverse edge is the question an author cannot see from their own module');
        assertOut(res, 'ADR-0001', 'baseline — the governing decision is not named');
        assertOut(res, 'already owed', 'baseline — what is already owed is not named');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-reverse-edge-is-computed-not-declared',
    name: 'nothing in wallet declares checkout, and the checklist still names it',
    run() {
      const s = repo();
      try {
        // The passport of `wallet` says `dependsOn: []`. The edge exists only
        // in checkout's file, which is exactly why an author in wallet cannot
        // see it, and why this is the line worth computing.
        const res = run(s);
        assertStatus(res, OK, 'the-reverse-edge');
        assertOut(res, 'depends on:     (none)', 'the-reverse-edge — wallet declares nothing');
        assertOut(res, 'depended on by: checkout', 'the-reverse-edge — and is depended on anyway');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'PL01-no-passports',
    name: 'no module model is CANNOT RUN naming the setting, not an empty checklist',
    run() {
      const s = repo({ config: { architecture: { modulesDir: 'libs', passports: null } } });
      try {
        const res = run(s);
        assertStatus(res, CANNOT_RUN, 'PL01-no-passports');
        assertOut(res, 'PL01', 'PL01-no-passports — the code');
        assertOut(res, 'architecture.passports', 'PL01-no-passports — the setting is not named');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'PL01-no-paths',
    name: 'a checklist for nothing is CANNOT RUN, not a pass over zero modules',
    run() {
      const s = repo();
      try {
        const res = runGate(s.dir, GATE, []);
        assertStatus(res, CANNOT_RUN, 'PL01-no-paths');
        assertOut(res, 'no paths given', 'PL01-no-paths — the reason');
        assertNotOut(res, '0 module(s)',
          'PL01-no-paths — a summary over nothing reads like a clean run');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'PL02-a-path-in-no-module',
    name: 'a path the model does not cover is refused, because the checklist would be silent',
    run() {
      const s = repo({ files: { 'apps/web/app.ts': 'export const x = 1;\n' } });
      try {
        const res = run(s, ['libs/wallet/src/ledger.ts', 'apps/web/app.ts']);
        assertStatus(res, FAIL, 'PL02');
        assertOut(res, 'PL02', 'PL02 — the code');
        assertOut(res, 'apps/web/app.ts', 'PL02 — the path is not named');
        assertOut(res, 'reads exactly like a clean checklist',
          'PL02 — why a silent checklist is the defect');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'PL03-superseded-and-nothing-replaces-it',
    name: 'a reversed decision with no successor leaves an author with no current one',
    run() {
      const s = repo({
        files: {
          'docs/decisions/ADR-0002-the-wallet-is-a-balance.md': record('Superseded'),
        },
      });
      try {
        const res = run(s);
        assertStatus(res, FAIL, 'PL03');
        assertOut(res, 'PL03', 'PL03 — the code');
        assertOut(res, 'names no successor', 'PL03 — the claim');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'PL03-superseded-naming-its-successor-passes',
    name: 'the control: a reversed decision that says what replaced it is printed, not refused',
    run() {
      const s = repo({
        files: {
          'docs/decisions/ADR-0002-the-wallet-is-a-balance.md':
            record('Superseded by ADR-0001 (2026-12-01)'),
        },
      });
      try {
        const res = run(s);
        assertStatus(res, OK, 'PL03-control');
        assertNotOut(res, 'PL03', 'PL03-control — a successor was named and it still refused');
        assertOut(res, 'REVERSED, do not build on',
          'PL03-control — a reversed decision must still be printed, loudly');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'PL04-two-files-claim-one-id',
    name: 'an id the checklist tells an author to read, naming two files, cannot be resolved',
    run() {
      const s = repo({
        files: {
          'docs/decisions/ADR-0001-the-wallet-is-something-else.md': record('Accepted'),
        },
      });
      try {
        const res = run(s);
        assertStatus(res, CANNOT_RUN, 'PL04');
        assertOut(res, 'PL04', 'PL04 — the code');
        assertOut(res, 'names 2 files', 'PL04 — the count');
        assertOut(res, 'the slug is the identity', 'PL04 — what to do about it');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'PL04-only-for-an-id-the-checklist-named',
    name: 'a duplicate id in records that name no touched module is somebody else\'s problem today',
    run() {
      // MEASURED, and it took three versions. Scoped to the repository, one
      // file in the largest corpus drew sixteen PL04 findings; scoped to
      // records whose text merely mentions the module, half a ledger mentions
      // `checkout`. The refusal belongs where the checklist itself cites the id.
      const s = repo({
        files: {
          'docs/decisions/ADR-0009-about-shipping.md': record('Accepted', 'Nothing to do with it.'),
          'docs/decisions/ADR-0009-about-invoices.md': record('Accepted', 'Nothing to do with it.'),
        },
      });
      try {
        const res = run(s);
        assertStatus(res, OK, 'PL04-scope');
        assertNotOut(res, 'PL04', 'PL04-scope — a duplicate the checklist never cited');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'PL05-is-a-note-and-one-per-module',
    name: 'debt is a decision somebody took: printed, counted once, never a failure',
    run() {
      const rows = {};
      for (let i = 2; i <= 9; i += 1) {
        rows[`docs/debt/TD-000${i}-wallet-thing-${i}.md`] = record('Open · deferred');
      }
      const s = repo({ files: rows });
      try {
        const res = run(s);
        assertStatus(res, OK, 'PL05');
        assertOut(res, '! PL05', 'PL05 — a note prints as a note, never as a failure');
        assertOut(res, 'already owes 9 open ledger row(s)', 'PL05 — counted, not listed');
        // One note per module. The first version wrote one per row, and a
        // single module in the largest corpus owes fifty-three.
        if ((res.out.match(/PL05/g) ?? []).length !== 1) {
          throw new Error(`PL05 appears ${(res.out.match(/PL05/g) ?? []).length} times, not once`);
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'a-status-that-is-a-paragraph-is-clipped',
    name: 'a record whose status is three amendments long must not become the checklist',
    run() {
      const long = `Accepted · ${'amended by a ticket that explains itself at length. '.repeat(6)}`;
      const s = repo({
        files: { 'docs/decisions/ADR-0003-the-wallet-rounds.md': record(long) },
      });
      try {
        const res = run(s);
        assertStatus(res, OK, 'clipped');
        assertOut(res, '…', 'clipped — a long status is not clipped at all');
        const widest = Math.max(...res.out.split('\n').map((l) => l.length));
        if (widest > 200) {
          throw new Error(`the widest line is ${widest} characters; a checklist is read or it is not`);
        }
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'the-map-adoption-runs-where-there-are-no-passports',
    name: 'a repository that declares its modules in the coarse map gets a checklist, not CANNOT RUN',
    run() {
      // MEASURED by pointing the gate at its OWN repository, which declares
      // three packages in `spec/architecture.yaml` and no passport per package
      // — deliberately, since a passport would restate what each `index.mjs`
      // says. The passports-only first version answered CANNOT RUN there, and
      // this repository's own config says why that is the worst outcome: "a
      // gate that has never run on its own repository is the weakest kind."
      const s = gitScratch({
        config: {
          ticketPrefixes: ['DEMO'],
          architecture: { modulesDir: 'libs', passports: null, map: 'model.yaml' },
          plan: { decisionsDir: 'docs/decisions', debtDir: 'docs/debt' },
        },
        files: {
          'model.yaml': 'version: 1\nmodules:\n  - name: wallet\n    dependsOn: []\n'
            + '  - name: checkout\n    dependsOn: [wallet]\n',
          ...SOURCE,
          'docs/decisions/ADR-0001-the-wallet-is-a-ledger.md': record('Accepted'),
          'docs/debt/TD-0001-wallet-rounds-down.md': record('Open'),
        },
      });
      try {
        const res = run(s);
        assertStatus(res, OK, 'the-map-adoption');
        assertOut(res, 'declared by the map',
          'the-map-adoption — the checklist does not say which half of the model it read');
        assertOut(res, 'depended on by: checkout',
          'the-map-adoption — the reverse edge is in the map and was not read');
        assertOut(res, 'ADR-0001', 'the-map-adoption — the governing decision');
      } finally { s.cleanup(); }
    },
  },
];
