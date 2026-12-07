/**
 * probes/docs-links.mjs — the link gate, probed.
 *
 * It is the cheapest gate in the set, which is exactly why it needs these: a
 * gate nobody watches and everybody trusts is the one that can quietly stop
 * looking. Three of these plant a link that must be caught; three plant a link
 * that must NOT be, which is the half a probe set usually forgets.
 */

import { scratch, runGate, runGateViaSymlink, assertStatus, assertOut, assertNotOut } from './_harness.mjs';

const OK = 0;
const FAIL = 1;
const CANNOT_RUN = 2;

const GATE = 'docs-links';

export const probes = [
  {
    id: 'baseline',
    baseline: true,
    name: 'a tree whose links all resolve passes, and says how many it read',
    run() {
      const s = scratch({ files: {
        'README.md': 'see [the note](docs/note.md) and [the other](./docs/deep/other.md)\n',
        'docs/note.md': 'back to [the readme](../README.md)\n',
        'docs/deep/other.md': 'up to [the note](../note.md)\n',
      } });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'baseline');
        assertOut(res, '4 relative link(s)', 'baseline — the count is wrong or missing');
        assertNotOut(res, '✗', 'baseline');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'DL01',
    name: 'a link to a file that does not exist fails, naming the file and the line',
    run() {
      const s = scratch({ files: {
        'README.md': 'intro\n\nsee [the note](docs/moved.md)\n',
        'docs/note.md': 'here\n',
      } });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, FAIL, 'DL01');
        assertOut(res, 'DL01', 'DL01');
        assertOut(res, 'docs/moved.md', 'DL01 — the broken target was not named');
        assertOut(res, 'README.md:3', 'DL01 — the line was not named');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'DL02',
    name: 'a link that resolves outside the repository fails even though it exists',
    run() {
      // `../` out of the scratch root lands in the system temp directory, which
      // certainly exists — that is the point: it exists HERE and nowhere else.
      const s = scratch({ files: { 'README.md': 'see [elsewhere](../)\n' } });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, FAIL, 'DL02');
        assertOut(res, 'DL02', 'DL02');
        assertOut(res, 'outside the repository', 'DL02');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'external-links-are-not-checked',
    name: 'http, mailto and bare anchors are left alone',
    run() {
      const s = scratch({ files: { 'README.md':
        '[a](https://example.invalid/nope) [b](mailto:x@example.invalid) [c](#a-heading) ' +
        '[d](HTTPS://EXAMPLE.INVALID) [e](//example.invalid/x)\n' } });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'external links');
        assertOut(res, '0 relative link(s)', 'external links — one of them was counted');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'anchor-is-stripped',
    name: 'a link to a real file with an anchor resolves on the file alone',
    run() {
      const s = scratch({ files: {
        'README.md': 'see [the note](docs/note.md#a-heading-that-is-not-checked)\n',
        'docs/note.md': '## A heading\n',
      } });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'anchor stripped');
        assertOut(res, '1 relative link(s)', 'anchor stripped');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'fenced-code-is-not-prose',
    name: 'a link inside a fenced block is a code sample, not a link',
    run() {
      const s = scratch({ files: { 'README.md':
        'real: [note](docs/note.md)\n\n```markdown\n[broken](docs/nope.md)\n```\n',
        'docs/note.md': 'here\n' } });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'fenced code');
        assertOut(res, '1 relative link(s)', 'fenced code — the sample was counted');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'inline-code-is-not-prose',
    name: 'a bracket-and-paren inside `code` is not a link',
    run() {
      // Measured: the first real run of this gate reported a regex in a
      // sentence about a regex as a broken link.
      const s = scratch({ files: { 'README.md':
        'the quote is matched with `/^["“«](.*?)["”»]\\s*(.*)$/`, whose `\\s*` is greedy\n' } });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'inline code');
        assertOut(res, '0 relative link(s)', 'inline code — a regex was read as a link');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'skipDirs-and-ignore',
    name: 'a skipped directory and an ignored document are not read',
    run() {
      const s = scratch({
        config: { docsLinks: { skipDirs: ['vendor'], ignore: ['CHANGELOG.md', 'docs/generated/**'] } },
        files: {
          'README.md': 'ok\n',
          'vendor/thing/README.md': '[broken](nope.md)\n',
          'CHANGELOG.md': '[broken](nope.md)\n',
          'docs/generated/api.md': '[broken](nope.md)\n',
        },
      });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, OK, 'skipDirs and ignore');
        assertNotOut(res, 'nope.md', 'skipDirs and ignore — a skipped file was read');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'DL00-no-markdown',
    name: 'a tree with no markdown at all is cannot-run, never a silent pass',
    run() {
      const s = scratch({ specs: {}, files: { 'src/index.js': '// nothing to link\n' } });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, CANNOT_RUN, 'no markdown');
        assertOut(res, 'DL00', 'no markdown');
        assertNotOut(res, '✓', 'no markdown — it read as a pass');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'DL00-unknown-config-key',
    name: 'a misspelled docsLinks key is refused instead of ignored',
    run() {
      const s = scratch({ config: { docsLinks: { skipDir: ['vendor'] } }, files: { 'README.md': 'ok\n' } });
      try {
        const res = runGate(s.dir, GATE);
        assertStatus(res, CANNOT_RUN, 'unknown docsLinks key');
        assertOut(res, 'skipDir', 'unknown docsLinks key — the gate did not name it');
      } finally { s.cleanup(); }
    },
  },
  {
    id: 'symlink-trap',
    name: 'the gate runs, and still reports, when reached through a symlink',
    run() {
      // Both the working directory and the gate's own path non-canonical, and a
      // real broken link planted: a main guard that compares argv[1] with
      // import.meta.url as strings exits 0 here having checked nothing, and a
      // probe that only asserted a pass would not notice. See _harness.mjs.
      const s = scratch({ realpath: false, files: { 'README.md': '[gone](docs/nope.md)\n' } });
      try {
        const res = runGateViaSymlink(s.dir, GATE);
        assertStatus(res, FAIL, 'symlink trap');
        assertOut(res, 'DL01', 'symlink trap — the gate produced no verdict at all');
      } finally { s.cleanup(); }
    },
  },
];
