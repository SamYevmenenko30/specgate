#!/usr/bin/env node
/**
 * triage.mjs — the findings behind the adoption numbers, grouped by code, each
 * printed with the line that produced it.
 *
 * `adoption-report.mjs` says a corpus has 621 findings. That number is not a
 * verdict: every finding is either a real defect in the corpus, a rule this
 * port gets wrong, or a preset that is mistuned. Telling them apart means
 * READING them, and reading a finding means seeing the source line — which is
 * why this tool exists and why it prints the line rather than the count.
 *
 * It is also the first thing a new repository runs after `specgate init`: the
 * honest adoption path is "look at what it says about your corpus", not "turn
 * it on in CI and see".
 *
 * Usage:
 *   node tools/triage.mjs <repo> [--code SG16] [--limit 8] [--files]
 *   node tools/triage.mjs --root <path> --config <path> [--code …]
 *
 *   <repo>     a key from tools/_targets.mjs (corpus-a, corpus B, corpus C, reso, demo)
 *   --code     only this finding code
 *   --limit    samples printed per code (default 8, `all` for every one)
 *   --files    print the per-file tally instead of the samples
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { parseArgv } from '../packages/core/index.mjs';
import { specGate } from '../packages/gates/spec-gate.mjs';

import { ROOT, configFor, targetByKey } from './_targets.mjs';

process.stdout.on('error', (err) => { if (err.code !== 'EPIPE') throw err; });

const { flags, options, positionals } = parseArgv(process.argv.slice(2), {
  flags: ['files'],
  options: ['code', 'limit', 'root', 'config'],
});

let root;
let configPath;
let label;
if (options.root) {
  if (!options.config) throw new Error('--root needs --config');
  root = resolve(options.root);
  configPath = resolve(options.config);
  label = root;
} else {
  const target = targetByKey(positionals[0] ?? 'corpus-a');
  root = target.root;
  configPath = configFor(target);
  label = `${target.name} (${target.preset ?? 'own config'})`;
}

const limit = options.limit === 'all' ? Infinity : Number(options.limit ?? 8);
if (!Number.isFinite(limit) && options.limit !== 'all') throw new Error(`--limit must be a number or "all"`);

const result = await specGate({ cwd: ROOT, configPath, root });

const lines = new Map();
const sourceLine = (path, n) => {
  if (!path || !n) return '';
  if (!lines.has(path)) {
    try { lines.set(path, readFileSync(resolve(root, path), 'utf8').split('\n')); } catch { lines.set(path, []); }
  }
  return (lines.get(path)[n - 1] ?? '').trim();
};

const byCode = new Map();
for (const f of result.findings) {
  if (!byCode.has(f.code)) byCode.set(f.code, []);
  byCode.get(f.code).push(f);
}

process.stdout.write(`${label}\n${result.specs} spec(s), ${result.statements} statement(s), ${result.findings.length} finding(s)\n\n`);

for (const [code, list] of [...byCode].sort((a, b) => b[1].length - a[1].length)) {
  if (options.code && code !== options.code.toUpperCase()) continue;
  const files = new Set(list.map((f) => f.path));
  process.stdout.write(`──── ${code} ×${list.length}  in ${files.size} file(s)  [${list[0].level}]\n`);
  if (flags.files) {
    const tally = new Map();
    for (const f of list) tally.set(f.path, (tally.get(f.path) ?? 0) + 1);
    for (const [path, n] of [...tally].sort((a, b) => b[1] - a[1])) {
      process.stdout.write(`  ${String(n).padStart(4)}  ${path}\n`);
    }
  } else {
    for (const f of list.slice(0, limit)) {
      process.stdout.write(`  ${f.path}:${f.line}  ${f.message}\n`);
      const src = sourceLine(f.path, f.line);
      if (src) process.stdout.write(`        | ${src.slice(0, 160)}\n`);
    }
    if (list.length > limit) process.stdout.write(`  … ${list.length - limit} more\n`);
  }
  process.stdout.write('\n');
}
