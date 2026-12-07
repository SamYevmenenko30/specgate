// Relative on purpose: an adopting repository's config imports this file from
// wherever the gates are installed, and there is no node_modules there.
import { DEFAULTS } from '../packages/core/index.mjs';

/**
 * The third dialect, shared by the two newest repositories (one TypeScript, one
 * Unity/C#) and the richest of the four: a spec quotes its requirement lines
 * verbatim (`## Vision (verbatim)`), checks the premise it was written against
 * (`## Premise check`), names the hard checks it must survive (`## Lights`) and
 * may carry a wave (`## Syrup`, `## Network (wave 0) — generated`).
 *
 * Those four sections are what this framework does not enforce yet — they are
 * the gap between `spec-gate` as ported and `spec-gate` as it exists in those
 * repositories (1 192 and 446 lines against 272 here). See card SG-A2.
 */
export default {
  specsDir: 'docs/specs',
  ticketPrefixes: ['TSK', 'SIM'],
  requireFrontMatter: [],
  idSource: ['h1', 'filename'],
  requireSections: ['Vision (verbatim)', 'Assertions', 'AC map', 'Open questions', 'Non-goals'],
  sectionNames: {
    statements: 'Assertions',
    acceptance: 'AC map',
    questions: 'Open questions',
  },
  idScope: 'per-spec',
  refuseGaps: false,
  // Measured 2026-11-25. Both of these repositories keep documents under
  // docs/specs that are not specs — an assignment backlog, and the
  // disagreement record a Physarum probe leaves behind — and both home a
  // criterion on the ASSEMBLY or PACKAGE that proves it rather than on a
  // statement, with the reason in the notes column.
  ignore: ['README.md', 'index.md', '_*.md', 'BACKLOG.md', '*.probe-*.md'],
  acRowHome: 'declared',
  // Unity writes 1 106 of corpus D's 1 176 markdown files into Library/ — a
  // package cache whose links are somebody else's problem.
  docsLinks: { skipDirs: [...DEFAULTS.docsLinks.skipDirs, ...['Library', 'Temp', 'Logs', 'obj', 'Bin', 'Builds']] },
};
