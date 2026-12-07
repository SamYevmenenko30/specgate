#!/usr/bin/env node
/**
 * probes/run.mjs — the ninth gate: it checks the other eight.
 *
 * A gate that has never been observed to fail is indistinguishable from a gate
 * that silently passes everything. Three gates in one source repository were
 * dead for weeks before a probe set existed; see docs/weak-spots.md, W6.
 */

import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// `selectProbes` and `probeTotal` live in `groups.mjs`, NOT here, and that is
// MEASURED rather than tidiness. A probe that asserts what a filter selects
// has to import the module they live in — and when this file is the ENTRY
// POINT, its top-level `await runProbes(...)` is still pending while the
// probes run, so importing it from a probe waits for the module that is
// waiting for the probe: **exit 13, `Detected unsettled top-level await`**, on
// every Node version. Green through the CLI, which imports this file rather
// than being it, and dead when run directly — which only the version matrix
// saw. The same cycle shape cost SG-A7 an afternoon, and the rule both times
// is that a cycle is safe exactly when nothing reads across it during
// evaluation.
import { allGroups, probePacks, probeCounts, selectProbes, probeTotal } from './groups.mjs';

export { probePacks, probeCounts };

export async function runProbes({ gate = null, probe = null } = {}) {
  const results = [];
  for (const { group, probe: one } of selectProbes({ gate, probe })) {
    const started = Date.now();
    try {
      await one.run();
      results.push({ ...ref(group, one), ok: true, ms: Date.now() - started });
    } catch (err) {
      results.push({ ...ref(group, one), ok: false, ms: Date.now() - started, error: err.message });
    }
  }
  return {
    results,
    failed: results.filter((r) => !r.ok).length,
    total: results.length,
    of: probeTotal(),
  };
}

/**
 * `gate` is the GROUP, `pack` is the job CI runs it in — and they differ for
 * four groups: `guards`, `per-case` and `causes` are red-check's, `contract`
 * is doctor's. Pricing the matrix by group billed 28 jobs where it has 25
 * (SG-E5), so the distinction travels with the result rather than being
 * re-derived by whoever reads it.
 */
const ref = (group, probe) => ({
  gate: group.gate, pack: group.for ?? group.gate, id: probe.id, name: probe.name,
});

export function renderProbes({ results, failed, total, of = total }) {
  const lines = [];
  for (const r of results) {
    lines.push(`[gate-probes] ${r.ok ? '✓' : '✗'} ${r.gate.padEnd(11)} ${r.id.padEnd(26)} ${r.name}`);
    if (!r.ok) lines.push(indent(r.error));
  }
  // `N of M` whenever a filter narrowed the run (SG-1 S6). "1 probe(s), every
  // planted defect reported" is true and reads exactly like the set passing,
  // which is the one thing a probe summary must never do.
  const scope = total === of ? `${total} probe(s)` : `${total} of ${of} probe(s)`;
  lines.push(
    failed === 0
      ? `[gate-probes] ✓ ${scope}, every planted defect reported`
        + (total === of ? '' : ' — a NARROWED run; the rest were not tried')
      : `[gate-probes] ✗ ${failed} of ${total} probe(s) failed`
        + `${total === of ? '' : ` (a NARROWED run of ${of})`}`
        + ' — a gate is not doing what its row claims',
  );
  return lines.join('\n');
}

const indent = (s) => String(s).split('\n').map((l) => `              ${l}`).join('\n');

function isMain() {
  if (process.argv[1] === undefined) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch { return false; }
}

if (isMain()) {
  const arg = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);
  const probe = arg('--probe');
  const gate = arg('--gate');
  if (gate !== null && !probePacks().includes(gate)) {
    process.stderr.write(
      `[gate-probes] ✗ CANNOT RUN — no pack probes '${gate}'. One of: ${probePacks().join(', ')}. ` +
      'A pack name nobody matches would run zero probes and exit 0, which is the shape this whole ' +
      'set exists to refuse.\n',
    );
    process.exit(2);
  }
  // `--probe` replaced `--only`, which was a SUBSTRING filter, was never
  // exposed through the CLI, and did the very thing the check above refuses:
  // MEASURED on 2026-11-29, `--only zzz` printed
  // `✓ 0 probe(s), every planted defect reported` and exited 0 — a green
  // verdict over nothing, four lines below the comment saying the runner
  // refuses exactly that. SG-1 S5.
  if (probe !== null && selectProbes({ gate, probe }).length === 0) {
    process.stderr.write(
      `[gate-probes] ✗ CANNOT RUN — no probe has the id '${probe}'`
      + `${gate === null ? '' : ` in the '${gate}' pack`}. There are ${probeTotal()} probes; `
      + `\`specgate gate-probes --gate <pack>\` lists a pack's. An id nobody matches would run `
      + 'zero probes and exit 0, which is the shape this whole set exists to refuse.\n',
    );
    process.exit(2);
  }
  const result = await runProbes({ probe, gate });
  process.stdout.write(`${renderProbes(result)}\n`);
  process.exit(result.failed === 0 ? 0 : 1);
}
