/**
 * forge.mjs — where a pull request lives, as an adapter.
 *
 * `review-present` is the one gate that cannot answer from the repository
 * alone: the artifact it looks for is a comment on a pull request, and the
 * verdict it writes is a commit status. Both live in a forge.
 *
 * So the forge is a seam, for the same two reasons the runner is one (SG-B3):
 *
 * 1. **Otherwise the gate is GitHub.** The source copy shells out to `gh`
 *    directly, and a repository on GitLab or Forgejo would have to fork the
 *    gate to adopt it — the exact mistake this framework exists to undo.
 * 2. **Otherwise the gate cannot be probed.** A gate whose job is to call an
 *    external tool is probed by putting a **stub** of that tool on `PATH` and
 *    asserting what the gate does with its output. That is already this
 *    framework's recorded trick (inventory §8, corpus D's lesson), and without
 *    it this gate would be W6 by construction: nobody could ever watch it fail.
 *
 * ── Three operations and the shape each one promises ──────────────────────
 *
 * Every operation is a command line, because a command line is what a
 * repository already knows how to write, and each **promises a shape** — the
 * same idea as a runner adapter's `reads`, and for the same reason: a command
 * that produced something else failed before it answered, and that is not a
 * verdict.
 *
 *   prView    {pr}                      → one JSON object: {head, author}
 *   comments  {pr}                      → NDJSON, one {body, login} per line
 *   setStatus {sha} {state} {context}
 *             {description}             → exit status only
 *
 * A forge that is not GitHub writes three command lines that produce those
 * shapes. Nothing here knows what `gh` is.
 *
 * ── Two measured defects carried over from the source ─────────────────────
 *
 * Both are in the `comments` command and both come from that gate's own review
 * (#52, findings 4 and 5 — the fifth is in `review.mjs`, where the marker is
 * anchored):
 *
 * - **the full history, not the first page.** `gh pr view --json comments`
 *   returns a bounded page, so a long thread pushes the artifact off the end
 *   and fails a review that exists. The command pages.
 * - **NDJSON, not `--paginate` alone.** `--paginate` CONCATENATES page arrays
 *   (`[…][…]`), which one `JSON.parse` chokes on — on page two, which is
 *   exactly the long-thread case the paging was added for. So each comment is
 *   its own line.
 *
 * Neither is this framework's discovery. Both would have been rediscovered by
 * anybody porting the gate from its first principles, which is the argument for
 * copying decisions rather than code.
 */

/** Every field a forge adapter may carry. Unknown ones are refused, for the
 *  reason an unknown config key is: a misspelling turns a check off. */
const FIELDS = [
  'id', 'repo', 'prView', 'comments', 'setStatus',
  // Needed by `review-post`, not by the gate — so OPTIONAL, which is the same
  // two-tier shape as everywhere else here. A forge without them can still
  // judge a review; it just cannot post one, and the command says so by name
  // instead of failing obscurely.
  'postComment', 'whoami',
  'cannot', 'verified',
];

const OPERATIONS = ['prView', 'comments', 'setStatus'];

/** What each operation's template must name, or it is asking the wrong
 *  question. */
const PLACEHOLDERS = {
  prView: ['{pr}'],
  comments: ['{pr}'],
  setStatus: ['{sha}', '{state}'],
};

export class ForgeError extends Error {}

/**
 * The one built-in. `gh` is the only forge client any of the four measured
 * repositories uses, and the command lines are the source gate's own — the two
 * paging lessons above included.
 *
 * `verified: null`, and that is not an oversight: SG-B3's contract says
 * `verified` means **this framework executed it**, and it has not. These
 * commands act on somebody's real pull request under their own token, so they
 * are not run from a probe and will not be run to clear a flag. The gate prints
 * the flag; the provenance is in this file's header.
 */
export const BUILT_IN = {
  github: {
    id: 'github',
    repo: 'gh repo view --json nameWithOwner -q .nameWithOwner',
    prView: 'gh pr view {pr} --repo {repo} --json headRefOid,author '
      + '-q \'{head: .headRefOid, author: .author.login}\'',
    // Paged, and one comment per line. See the header for what each half fixes.
    comments: 'gh api --paginate repos/{repo}/issues/{pr}/comments '
      + '--jq \'.[] | {body: .body, login: .user.login}\'',
    setStatus: 'gh api -X POST /repos/{repo}/statuses/{sha} '
      + '-f state={state} -f context={context} -f description={description}',
    // `--body-file -` rather than `--body {body}`: an artifact is thousands of
    // characters of markdown and a command line has a length limit. The body
    // arrives on stdin.
    postComment: 'gh pr comment {pr} --repo {repo} --body-file -',
    whoami: 'gh api user -q .login',
    cannot: [
      'write a commit status with a read-only token — a `pull_request` run opened by a bot or '
      + 'from a fork gets one whatever the workflow\'s `permissions:` block says, so the status '
      + 'has to come from the comment-event run instead',
      'tell a comment from a review THREAD comment: `issues/{pr}/comments` is the discussion, '
      + 'which is where the artifact is posted, and inline review comments are a different '
      + 'endpoint this adapter does not read',
    ],
    verified: null,
  },
};

/** Resolve what the config said into a forge, or throw. A string is a
 *  built-in's id; an object is the repository's own, held to the same
 *  contract. */
export function resolveForge(value, { where = 'reviewPresent.forge' } = {}) {
  if (typeof value === 'string') {
    const found = BUILT_IN[value];
    if (found === undefined) {
      throw new ForgeError(
        `${where}: no built-in forge '${value}'. One of: ${Object.keys(BUILT_IN).join(', ')} — `
        + 'or an object of your own, which is held to the same contract.',
      );
    }
    return { ...validateForge(found, { where: `built-in forge '${value}'` }), shipped: true };
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ForgeError(
      `${where}: must be the id of a built-in forge, or a forge object. `
      + `Got ${Array.isArray(value) ? 'an array' : typeof value}.`,
    );
  }
  return validateForge(value, { where });
}

export function validateForge(raw, { where = 'forge' } = {}) {
  const unknown = Object.keys(raw).filter((k) => !FIELDS.includes(k));
  if (unknown.length > 0) {
    throw new ForgeError(
      `${where}: unknown field(s) ${unknown.join(', ')}. Known: ${FIELDS.join(', ')}.`,
    );
  }
  if (typeof raw.id !== 'string' || raw.id.trim() === '') {
    throw new ForgeError(`${where}: id must be a non-empty string — it is what a verdict names`);
  }

  for (const op of OPERATIONS) {
    const cmd = raw[op] ?? null;
    if (cmd === null) {
      throw new ForgeError(
        `${where}: ${op} is required. All three operations are: ${OPERATIONS.join(', ')} — a `
        + 'forge missing one cannot answer, and a gate that cannot answer must say so rather '
        + 'than guess.',
      );
    }
    if (typeof cmd !== 'string' || cmd.trim() === '') {
      throw new ForgeError(`${where}: ${op} must be a command line`);
    }
    for (const ph of PLACEHOLDERS[op]) {
      if (!cmd.includes(ph)) {
        throw new ForgeError(
          `${where}: ${op} has no \`${ph}\` in it, so it would ask about something other than `
          + 'what it was asked about.',
        );
      }
    }
  }

  for (const key of ['repo', 'postComment', 'whoami']) {
    const v = raw[key] ?? null;
    if (v !== null && (typeof v !== 'string' || v.trim() === '')) {
      throw new ForgeError(`${where}: ${key} must be a command line, or null`);
    }
  }
  // The body goes in on stdin, so a template interpolating it would silently
  // truncate a long artifact at the shell's argument limit — which is the
  // commonest shape an artifact has.
  if ((raw.postComment ?? null) !== null && raw.postComment.includes('{body}')) {
    throw new ForgeError(
      `${where}: postComment must not interpolate \`{body}\` — an artifact is thousands of `
      + 'characters and a command line has a length limit. The body is written to the command\'s '
      + 'stdin; name the file as `-` or whatever your client reads stdin from.',
    );
  }
  if ((raw.postComment ?? null) !== null && !raw.postComment.includes('{pr}')) {
    throw new ForgeError(`${where}: postComment has no \`{pr}\` in it, so it would post somewhere else`);
  }

  const cannot = raw.cannot ?? [];
  if (!Array.isArray(cannot) || cannot.some((c) => typeof c !== 'string' || c.trim() === '')) {
    throw new ForgeError(`${where}: cannot must be an array of non-empty strings`);
  }

  const verified = raw.verified ?? null;
  if (verified !== null) {
    if (typeof verified !== 'object' || Array.isArray(verified)) {
      throw new ForgeError(`${where}: verified must be {on, version, how}, or null`);
    }
    for (const key of ['on', 'version', 'how']) {
      if (typeof verified[key] !== 'string' || verified[key].trim() === '') {
        throw new ForgeError(
          `${where}: verified.${key} must be a non-empty string — a verification nobody can date, `
          + 'place or reproduce is not one.',
        );
      }
    }
  }

  return {
    id: raw.id,
    repo: raw.repo ?? null,
    prView: raw.prView,
    comments: raw.comments,
    setStatus: raw.setStatus,
    postComment: raw.postComment ?? null,
    whoami: raw.whoami ?? null,
    cannot: [...cannot],
    verified,
    shipped: false,
  };
}

/** A command with its placeholders filled. Values are shell-quoted here and not
 *  in the template: a PR description comes out of somebody's typing. */
export function fill(template, values) {
  let out = template;
  for (const [key, value] of Object.entries(values)) {
    out = out.replaceAll(`{${key}}`, value === null ? '' : quote(String(value)));
  }
  return out;
}

/** POSIX single quoting: everything inside is literal, and a quote closes,
 *  escapes and reopens. A repo name and a SHA would survive without it; a
 *  status description would not. */
export function quote(s) {
  return /^[A-Za-z0-9_./:@-]+$/.test(s) ? s : `'${String(s).replaceAll("'", `'\\''`)}'`;
}

/** NDJSON, which is what `comments` promises. A line that is not JSON is
 *  skipped and counted, because a forge client that printed a warning into
 *  stdout should not look like a thread with no comments in it. */
export function parseNdjson(text) {
  const rows = [];
  let unreadable = 0;
  for (const line of String(text ?? '').split('\n')) {
    if (line.trim() === '') continue;
    try {
      rows.push(JSON.parse(line));
    } catch {
      unreadable += 1;
    }
  }
  return { rows, unreadable };
}

/** The lines a result prints about the forge it used. Same two as a runner
 *  adapter's: what it admits it cannot do, and whether anybody has run it. */
export function forgeNotes(forge) {
  const notes = forge.cannot.map((c) => `forge '${forge.id}' cannot ${c}`);
  if (forge.verified === null && forge.shipped === true) {
    notes.push(
      `forge '${forge.id}' has never been EXECUTED by this framework — its command lines are `
      + 'declared, not verified. They are the source gate\'s own and run in that repository\'s '
      + 'CI, but these commands act on a real pull request under a real token, so no probe runs '
      + 'them and this flag will not be cleared by running them.',
    );
  }
  return notes;
}
