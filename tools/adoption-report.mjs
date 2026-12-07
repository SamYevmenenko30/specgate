#!/usr/bin/env node
/**
 * adoption-report.mjs — what it would cost each source repository to adopt the
 * framework as it stands today, in findings per code.
 *
 * This is a MEASUREMENT, not a test: a repository with findings is a repository
 * whose corpus and whose gate disagree, and every number here is either a real
 * defect in that corpus or a rule this port gets wrong. Reading them apart is
 * backlog SG-A2.
 *
 * Usage: node tools/adoption-report.mjs [--json]
 */

import { existsSync } from 'node:fs';

import { specGate } from '../packages/gates/spec-gate.mjs';
// `NOTE_LEVELS` и не слово: SG-E3 нормализовал `warn` в `note`, и эти две
// строки остались читать старое слово — колонка `note` печатала 0 над 69
// нотами corpus A, а `byCode` клал их в `fail`. Найдено ручной проверкой
// 2026-12-02; проба на это есть только у гейтов, не у tools/.
import { NOTE_LEVELS } from '../packages/core/index.mjs';

// The list of measured repositories lives in ONE file. It was extracted for
// exactly this reason and then left with a second copy sitting here, which is
// the drift this whole repository is about, at a smaller scale.
import { ROOT, TARGETS, configFor } from './_targets.mjs';

// `node tools/adoption-report.mjs | head` closes stdout early; a measurement
// tool that dies of it reads like a measurement that failed.
process.stdout.on('error', (err) => { if (err.code !== 'EPIPE') throw err; });

const rows = [];
for (const target of TARGETS) {
  if (!existsSync(target.root)) {
    rows.push({ ...target, skipped: 'not on this machine' });
    continue;
  }
  const result = await specGate({ cwd: ROOT, configPath: configFor(target), root: target.root });
  const byCode = {};
  for (const f of result.findings) {
    byCode[f.code] ??= { fail: 0, warn: 0 };
    byCode[f.code][NOTE_LEVELS.includes(f.level) ? 'warn' : 'fail'] += 1;
  }
  rows.push({
    name: target.name,
    preset: target.preset ?? 'own config',
    specs: result.specs,
    statements: result.statements,
    fails: result.findings.filter((f) => f.level === 'fail').length,
    warns: result.findings.filter((f) => NOTE_LEVELS.includes(f.level)).length,
    byCode,
  });
}

if (process.argv.includes('--json')) {
  process.stdout.write(`${JSON.stringify(rows, null, 2)}\n`);
} else {
  const w = Math.max(...rows.map((r) => r.name.length));
  process.stdout.write(`${'repository'.padEnd(w)}  ${'preset'.padEnd(14)} specs  statements  fail  note\n`);
  for (const r of rows) {
    if (r.skipped) { process.stdout.write(`${r.name.padEnd(w)}  — ${r.skipped}\n`); continue; }
    process.stdout.write(
      `${r.name.padEnd(w)}  ${r.preset.padEnd(14)} ${String(r.specs).padStart(5)}  ${String(r.statements).padStart(10)}  ` +
      `${String(r.fails).padStart(4)}  ${String(r.warns).padStart(4)}\n`,
    );
  }
  process.stdout.write('\nfindings by code\n');
  for (const r of rows.filter((x) => !x.skipped)) {
    const codes = Object.entries(r.byCode).sort((a, b) => (b[1].fail + b[1].warn) - (a[1].fail + a[1].warn));
    process.stdout.write(`  ${r.name}: ${codes.length === 0 ? 'none' : codes.map(([c, n]) => `${c}×${n.fail + n.warn}`).join('  ')}\n`);
  }
}
