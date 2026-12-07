/**
 * argv.mjs — one argument parser for every gate.
 *
 * Written because the first gate ported into this framework shipped with an
 * off-by-one that made `spec-gate docs/specs/NOPE.md` scan the whole directory
 * and exit 0 instead of refusing. A probe caught it the same hour; the fix
 * belongs here rather than in each gate, which is the whole argument for this
 * package.
 *
 * `strict` is on by default: an unknown `--flag` is an error, for the same
 * reason an unknown config key is. A mistyped `--jsn` that silently turns into
 * nothing is how a check gets quietly disabled.
 */

export class ArgvError extends Error {}

export function parseArgv(argv, { flags = [], options = [], strict = true } = {}) {
  const out = { positionals: [], flags: {}, options: {} };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') { out.positionals.push(...argv.slice(i + 1)); break; }
    if (arg.startsWith('--')) {
      const [name, inline] = splitOnce(arg.slice(2));
      if (options.includes(name)) {
        const value = inline ?? argv[i + 1];
        if (value === undefined || (inline === null && value.startsWith('--'))) {
          throw new ArgvError(`--${name} needs a value`);
        }
        out.options[name] = value;
        if (inline === null) i += 1;
        continue;
      }
      if (flags.includes(name)) { out.flags[name] = true; continue; }
      if (strict) {
        throw new ArgvError(
          `unknown option --${name}` +
          `${flags.length + options.length > 0 ? ` (known: ${[...flags.map((f) => `--${f}`), ...options.map((o) => `--${o} <value>`)].join(', ')})` : ''}`,
        );
      }
      out.flags[name] = true;
      continue;
    }
    out.positionals.push(arg);
  }
  return out;
}

function splitOnce(s) {
  const i = s.indexOf('=');
  return i === -1 ? [s, null] : [s.slice(0, i), s.slice(i + 1)];
}
