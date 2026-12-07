import { writeSync } from 'node:fs';

/**
 * The exit vocabulary, in a module of its own so that any part of core can
 * import it without pulling in the index — which is what made the umbrella's
 * rules a cycle the first time.
 */
export const EXIT = { OK: 0, FAIL: 1, CANNOT_RUN: 2 };

/**
 * Print every byte of an answer, then leave with a status.
 *
 * MEASURED on 2026-12-01, and it had been latent in every gate here since the
 * first one: `process.stdout.write` to a PIPE is asynchronous above the pipe
 * buffer, and `process.exit()` does not flush what is still queued. A gate
 * whose `--json` crossed 64 KB therefore printed exactly one pipe buffer and
 * exited 0 — and the umbrella, reading it through a pipe, said "exited 0 and
 * printed no verdict a machine can read". It was right, and the bug was in
 * the printing. A redirect to a FILE hid it completely, because that write IS
 * synchronous, so no amount of running gates by hand could have found it.
 *
 * `writeSync` on fd 1 rather than dropping the exit: in the CLI those exits
 * are control flow — a script of sequential `if` blocks — and the first
 * attempt at this fix set `process.exitCode`, let execution fall through, and
 * made `specgate board` print the usage. Measured immediately. So the write
 * becomes synchronous and the exit stays where it was.
 *
 * EAGAIN is retried rather than thrown: a non-blocking pipe whose reader is
 * slow refuses the write, and giving up there is the same truncation with a
 * different cause.
 */
export function say(text, code) {
  const buf = Buffer.from(text, 'utf8');
  let at = 0;
  while (at < buf.length) {
    try {
      at += writeSync(1, buf, at);
    } catch (err) {
      if (err.code !== 'EAGAIN') throw err;
    }
  }
  process.exit(code);
}
