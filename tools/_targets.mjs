/**
 * The one list of repositories the measurement tools read.
 *
 * Two tools ask about the same corpora — `adoption-report.mjs` for the counts
 * and `triage.mjs` for the findings behind them — and a second copy of this
 * list is a second answer waiting to drift. Local paths live here and nowhere
 * else, which is what made them easy to strip when this repository went
 * public (SG-E6): the four corpora it was extracted from are private, so the
 * list that named them and their local checkouts stays in the private
 * repository. What is left is the demo corpus, which ships.
 *
 * Add your own rows to measure your own repositories; every tool here also
 * takes a directory on the command line.
 */
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const TARGETS = [
  { key: 'demo', name: 'specgate (this repo, demo)', root: `${ROOT}/examples/demo`, preset: null },
];

/** The config a target is read through: its preset, or its own file. */
export function configFor(target) {
  return target.preset ? resolve(ROOT, 'presets', target.preset) : resolve(target.root, 'specgate.config.mjs');
}

export function targetByKey(key) {
  const found = TARGETS.find((t) => t.key === key);
  if (!found) throw new Error(`unknown repository "${key}" — one of: ${TARGETS.map((t) => t.key).join(', ')}`);
  if (!existsSync(found.root)) throw new Error(`${found.name} is not on this machine (${found.root})`);
  return found;
}
