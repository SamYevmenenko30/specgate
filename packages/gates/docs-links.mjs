#!/usr/bin/env node
/**
 * docs-links — every relative markdown link must resolve.
 *
 * The second gate that needs nothing from the stack, and the cheapest one in
 * the set: it reads markdown and asks the filesystem. The repository it was
 * ported from found a broken link on its first run, in a document written
 * minutes earlier — which is the whole argument. A pipeline whose claim is
 * "anything worth writing down is worth checking" cannot leave its own
 * cross-references unchecked, and they rot exactly as fast as the prose does.
 *
 * Two refusals, not one. A link that resolves to nothing is the obvious defect;
 * a link that resolves OUTSIDE the repository (`../../other-repo/notes.md`)
 * works on the author's machine and nowhere else, which is worse, because it
 * reads as checked.
 *
 * Anchors (`…/file.md#a-heading`) are stripped and NOT checked, and the reason
 * is better than the one this comment used to give. It said the cost was "tens
 * of thousands of anchored links"; measured properly on 2026-12-01 (SG-E3,
 * which needed a candidate check and tried this one), **35 of those are anchors
 * into a markdown file** across all five repositories — the rest point at
 * source files, where `#L84` is a line anchor GitHub resolves for any file, or
 * sat inside other sessions' git worktrees. All 35 resolve. So the check is not
 * worth building because **it would find nothing**, not because it is
 * expensive.
 *
 * The attempt is still worth the record, because its first version reported
 * **24 110 broken anchors** and its third reported 0: that is the measured
 * argument for the deprecation rule in docs/releasing.md — a new check's first
 * version is usually wrong, and the note period is when you find out. Backlog
 * SG-A10, and docs/measurements/versions-2026-12-01.txt.
 *
 * Usage:
 *   specgate docs-links [--json] [--config <file>] [--root <dir>]
 */

import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXIT, say, loadConfig, ConfigError, parseArgv, ArgvError, VERSION, withVersion, matchesGlob,
  ruled, verdict, hardenFrom, markOf,
} from './_core.mjs';

const NAME = 'docs-links';

const INLINE_LINK_RE = /\[[^\]]*\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/g;
const EXTERNAL_RE = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
const FENCE_RE = /^\s*(```|~~~)/;
const INLINE_CODE_RE = /`[^`]*`/g;

export async function docsLinks({ cwd = process.cwd(), configPath = null, root = null } = {}) {
  let config;
  try {
    config = await loadConfig({ startDir: cwd, path: configPath });
  } catch (err) {
    if (err instanceof ConfigError) return cannotRun(err.message);
    throw err;
  }
  if (root !== null) config = { ...config, root: resolve(cwd, root) };
  const { skipDirs, ignore } = config.docsLinks;
  if (!existsSync(config.root)) return cannotRun(`${config.root} does not exist`);

  const files = markdownFiles(config.root, skipDirs)
    .filter((f) => !ignored(relative(config.root, f), ignore));
  if (files.length === 0) {
    return cannotRun(`no markdown files under ${config.root} — nothing to check`);
  }

  const findings = [];
  let checked = 0;
  for (const file of files) {
    const path = relative(config.root, file);
    const lines = readFileSync(file, 'utf8').split('\n');
    let fenced = false;
    lines.forEach((line, i) => {
      if (FENCE_RE.test(line)) { fenced = !fenced; return; }
      if (fenced) return;
      // Inside `code` a bracket-and-paren is not a link. The first real run of
      // this gate reported `/^["“«](.*?)["”»]\s*(.*)$/` as a broken link to
      // `.*?` — a regex in a sentence about a regex. Blanked rather than
      // removed, so the line keeps its length for anything that reports a
      // column later.
      for (const m of line.replace(INLINE_CODE_RE, (c) => ' '.repeat(c.length)).matchAll(INLINE_LINK_RE)) {
        const raw = m[1];
        if (EXTERNAL_RE.test(raw) || raw.startsWith('#')) continue;
        const target = raw.split('#')[0];
        if (target === '') continue;
        checked += 1;
        const to = resolve(dirname(file), decodeURI(target));
        if (!existsSync(to)) {
          findings.push({
            code: 'DL01', level: 'fail', path, line: i + 1,
            message: `links to \`${raw}\`, which does not exist`,
          });
        } else if (!inside(config.root, to)) {
          findings.push({
            code: 'DL02', level: 'fail', path, line: i + 1,
            message: `links to \`${raw}\`, which resolves outside the repository ` +
              '— it works on this machine and nowhere else',
          });
        }
      }
    });
  }

  const graded = ruled(findings, hardenFrom(config));
  return {
    status: verdict(graded),
    findings: graded, files: files.length, checked,
  };
}

function markdownFiles(dir, skipDirs, out = []) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (skipDirs.includes(entry.name)) continue;
      markdownFiles(join(dir, entry.name), skipDirs, out);
    } else if (entry.name.endsWith('.md')) {
      out.push(join(dir, entry.name));
    }
  }
  return out;
}

/** Inside the repository, and not merely prefixed by its name. */
function inside(root, target) {
  const rel = relative(root, target);
  return rel !== '' && !rel.startsWith('..') && !rel.startsWith(`${sep}`);
}

// The glob dialect lives in core, in one file, for every config key that holds
// a pattern — this was the second copy of it. A pattern is tried against the
// whole path and against the basename, so `README.md` ignores every README.
const ignored = (path, patterns) =>
  matchesGlob(path, patterns) || matchesGlob(basename(path), patterns);

function cannotRun(message) {
  return {
    status: EXIT.CANNOT_RUN,
    findings: [{ code: 'DL00', level: 'cannot-run', path: null, line: null, message }],
    files: 0, checked: 0,
  };
}

export function render(result, { json = false } = {}) {
  if (json) return JSON.stringify({ ...result, version: VERSION }, null, 2);
  const lines = [];
  for (const f of result.findings) {
    // A cannot-run finding IS the summary line below; printing it here as
    // well said the same sentence twice, which the five newer gates avoid.
    if (f.level === 'cannot-run') continue;
    const at = f.path ? `${f.path}${f.line ? `:${f.line}` : ''}  ` : '';
    lines.push(`[${NAME}] ✗ ${at}${f.code}  ${f.message}`);
  }
  if (result.status === EXIT.CANNOT_RUN) {
    lines.push(`[${NAME}] ✗ ${result.findings[0].code}  CANNOT RUN — ${result.findings[0].message}`);
  } else if (result.findings.length === 0) {
    lines.push(`[${NAME}] ✓ ${result.checked} relative link(s) in ${result.files} file(s)`);
  } else {
    lines.push(`[${NAME}] ✗ ${result.findings.length} broken link(s) of ${result.checked} ` +
      `in ${result.files} file(s)`);
  }
  return withVersion(lines);
}

// Real paths on both sides — see spec-gate.mjs for what the string compare did.
function isMain() {
  if (process.argv[1] === undefined) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

export const ARGV = { flags: ['json'], options: ['config', 'root'] };

export function optionsFrom(parsed) {
  return {
    configPath: parsed.options.config ?? null,
    root: parsed.options.root ?? null,
  };
}

if (isMain()) {
  let argv;
  try {
    argv = parseArgv(process.argv.slice(2), ARGV);
  } catch (err) {
    if (!(err instanceof ArgvError)) throw err;
    process.stderr.write(`[${NAME}] ✗ DL00  CANNOT RUN — ${err.message}\n`);
    process.exit(EXIT.CANNOT_RUN);
  }
  const result = await docsLinks(optionsFrom(argv));
  say(`${render(result, { json: argv.flags.json === true })}\n`, result.status);
}
