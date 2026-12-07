#!/usr/bin/env node
/**
 * tools/case-scan.mjs — run the case scanner over the real corpora and report
 * how much of each one it can enumerate, and why not the rest.
 *
 * This is the instrument that found six defects in the scanner while it was
 * being written, each of them silent: a file read as CANNOT VERIFY, or a case
 * counted that does not exist, and nothing but a number to notice it by.
 *
 *   107 files  an apostrophe in template text opened a string state
 *   662 sites  `test.describe` read as an unknown modifier, not a suite head
 *   164 sites  `test.beforeAll` / `test.use` read as unknown modifiers
 *   407 sites  `/\.ts$/.test(f)` read as a case head called `test`
 *    74 sites  `context.newPage()` read as a mocha suite head
 *     1 site   `width! / height!` read as an unterminated regex literal
 *
 * Every one of them is a probe now (packages/gates/probes/test-cases.mjs), so
 * this tool is not what holds them. What it holds is the question a probe set
 * cannot answer: how much of somebody's real repository this thing can read.
 *
 * It lives in `tools/` rather than in the probe set for the reason the other
 * measurement tools do: it reads repositories that are on one machine, so it
 * can neither run in CI nor be a gate. `pnpm`-free, no arguments needed.
 *
 * Usage: node tools/case-scan.mjs [<key>…] [--why] [--files]
 */

import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

import { listCases, DEFAULT_SUITE_HEADS, DEFAULT_TEST_HEADS } from '../packages/core/index.mjs';
import { TARGETS } from './_targets.mjs';

const argv = process.argv.slice(2);
const wantWhy = argv.includes('--why');
const wantFiles = argv.includes('--files');
const keys = argv.filter((a) => !a.startsWith('--'));

const SUFFIX = /\.(test|spec)\.[cm]?[jt]sx?$/;

function tracked(root) {
  try {
    return execFileSync('git', ['-C', root, 'ls-files'], { encoding: 'utf8', maxBuffer: 1 << 28 })
      .split('\n')
      .filter((f) => SUFFIX.test(f));
  } catch {
    return null;
  }
}

const rows = [];
for (const target of TARGETS) {
  if (keys.length > 0 && !keys.includes(target.key)) continue;
  if (!existsSync(target.root)) {
    rows.push({ name: target.name, missing: true });
    continue;
  }
  const files = tracked(target.root);
  if (files === null) {
    rows.push({ name: target.name, missing: true });
    continue;
  }
  let enumerable = 0;
  let cases = 0;
  let inert = 0;
  const reasons = new Map();
  const unreadable = [];
  for (const file of files) {
    let source;
    try {
      source = readFileSync(`${target.root}/${file}`, 'utf8');
    } catch {
      continue;
    }
    const r = listCases(source);
    inert += r.inert.length;
    if (r.enumerable) {
      enumerable += 1;
      cases += r.cases.length;
      continue;
    }
    if (wantFiles) unreadable.push(file);
    const why = [
      ...r.unresolved.map((u) => u.reason),
      ...r.foreign.map((f) => `a watched head \`${f.head}\``),
      ...r.unparsable.map((u) => u.reason),
    ];
    for (const reason of why) reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  }
  rows.push({
    name: target.name, files: files.length, enumerable, cases, inert, reasons, unreadable,
  });
}

const pct = (n, of) => (of === 0 ? '—' : `${Math.round((n / of) * 100)}%`);

process.stdout.write(
  `case-scan — heads: ${[...DEFAULT_SUITE_HEADS, ...DEFAULT_TEST_HEADS].join(', ')}\n\n` +
  `${'repository'.padEnd(26)} ${'files'.padStart(6)} ${'readable'.padStart(9)} ${'cases'.padStart(7)} ${'inert'.padStart(6)}\n`,
);
for (const row of rows) {
  if (row.missing) {
    process.stdout.write(`${row.name.padEnd(26)} ${'not on this machine'.padStart(6)}\n`);
    continue;
  }
  process.stdout.write(
    `${row.name.padEnd(26)} ${String(row.files).padStart(6)} ` +
    `${`${row.enumerable} ${pct(row.enumerable, row.files)}`.padStart(9)} ` +
    `${String(row.cases).padStart(7)} ${String(row.inert).padStart(6)}\n`,
  );
}

if (wantWhy) {
  for (const row of rows) {
    if (row.missing || row.reasons.size === 0) continue;
    process.stdout.write(`\n${row.name} — why the rest is not enumerable:\n`);
    for (const [reason, n] of [...row.reasons].sort((a, b) => b[1] - a[1])) {
      process.stdout.write(`  ${String(n).padStart(5)}  ${reason}\n`);
    }
  }
}
if (wantFiles) {
  for (const row of rows) {
    if (row.missing || row.unreadable.length === 0) continue;
    process.stdout.write(`\n${row.name} — the files:\n`);
    for (const f of row.unreadable) process.stdout.write(`  ${f}\n`);
  }
}
process.stdout.write(
  '\n"readable" is a file every case of which is named in its own text. The rest\n' +
  'are honestly unknown — `.each`, a computed name, an enclosure — and a caller\n' +
  'must read them as CANNOT VERIFY, never as "no cases". Run with --why.\n',
);
