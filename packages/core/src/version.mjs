/**
 * version.mjs — which copy of the gates said this.
 *
 * Once one gate set judges several repositories, the first question on any
 * disagreement is *which version decided that*, and the answer has to be in the
 * output somebody pastes into a pull request rather than in a file they have to
 * go and look up. So every gate's verdict line carries it.
 *
 * ONE source: this package's own `package.json`. Nothing else carries a version
 * number, so there is nothing to keep in step.
 *
 * Found by walking up from this file and taking the first manifest that names
 * THIS package — not the working directory's (a gate runs inside somebody
 * else's tree) and not merely the nearest one (installed under
 * `node_modules/specgate/`, the nearest manifest going up is eventually the
 * consumer's own).
 */

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PACKAGE_NAME = 'specgate';

function readVersion() {
  let dir = resolve(dirname(fileURLToPath(import.meta.url)));
  for (;;) {
    try {
      const raw = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
      if (raw.name === PACKAGE_NAME && typeof raw.version === 'string' && raw.version !== '') {
        return raw.version;
      }
    } catch {
      // not here, or not readable — keep walking
    }
    const up = dirname(dir);
    if (up === dir) return 'unknown';
    dir = up;
  }
}

/** `unknown` when the gates were vendored without the manifest — honest: the
 *  copy cannot name itself, which is different from being version 0.0.0. */
export const VERSION = readVersion();

const STAMP = ` · specgate ${VERSION}`;

/**
 * Append the stamp to a render's LAST line and join it.
 *
 * Deliberately not "append a line": every gate has three terminal lines (pass,
 * fail, cannot-run) and stamping each of them is three places per gate to
 * forget one. Stamping whatever ended up last is one call per gate, and a probe
 * asserts each gate's output carries it.
 */
export function withVersion(lines) {
  if (lines.length === 0) return STAMP.trimStart();
  return [...lines.slice(0, -1), `${lines[lines.length - 1]}${STAMP}`].join('\n');
}
