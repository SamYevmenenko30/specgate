/**
 * glob.mjs — ONE glob dialect, for every config key that holds a path pattern.
 *
 * The dialect, and it is the same one `gateChange.paths` documents:
 *
 *   `*`    matches within a path segment and STOPS AT A SLASH
 *   `**`   crosses slashes
 *   a `**` followed by a slash crosses slashes AND matches NO segment at all,
 *          so a leading double-star-slash in `.md` patterns matches
 *          `README.md` as well as `docs/a.md`
 *   everything else is literal
 *
 * The third rule is the one that was missing, and a probe caught it: compiled
 * without it, the markdown pattern in the default neutral list matched every
 * markdown file EXCEPT the ones at the repository root, so `README.md` read as
 * implementation. Git's own `:(glob)` pathspec says the same thing — a
 * double-star-slash before a name "matches file or directory foo anywhere, the
 * same as pattern foo" — and this framework has exactly one glob dialect, so it
 * agrees with the one the gates hand to git.
 *
 * Nothing else: no `?`, no character classes, no brace expansion. A config
 * reader should be able to answer "does this pattern match that path" without
 * opening a manual, and every feature here is a feature somebody has to guess
 * the semantics of later.
 *
 * Why this is a module rather than three one-liners: the same expression was
 * inline in `docs-links` and about to be inline in `test-files`, and two copies
 * of a glob compiler are two answers to "does `*` cross a slash". That question
 * has already cost one source repository a gate demanding a label for a
 * migrator's fixtures — a default git pathspec `*` DOES cross a slash, so
 * `scripts/*.ts` matched 18 files where its author meant 12.
 */

const SPECIAL = '.+?^${}()|[]\\';

/** A compiled matcher for one pattern. Anchored: it matches the whole path.
 *
 *  Written as a scan rather than a chain of `.replace()` calls: the chain is
 *  how `**` and `*` end up rewriting each other's output, and it is what hid
 *  the zero-segment rule above. */
export function globToRegExp(pattern) {
  const p = String(pattern);
  let body = '';
  for (let i = 0; i < p.length; i += 1) {
    const ch = p[i];
    if (ch === '*') {
      if (p[i + 1] === '*') {
        if (p[i + 2] === '/') { body += '(?:.*/)?'; i += 2; } else { body += '.*'; i += 1; }
      } else {
        body += '[^/]*';
      }
      continue;
    }
    body += SPECIAL.includes(ch) ? `\\${ch}` : ch;
  }
  return new RegExp(`^${body}$`);
}

/**
 * Does `path` match any of `patterns`? Compiles on every call: a gate's
 * pattern lists are a handful of entries and the walks are thousands of paths,
 * so the cache is in `globMatcher` for the callers that need it.
 */
export function matchesGlob(path, patterns) {
  return patterns.some((p) => globToRegExp(p).test(path));
}

/** The same question with the patterns compiled once, for a walk. */
export function globMatcher(patterns) {
  const res = patterns.map((p) => globToRegExp(p));
  return (path) => res.some((re) => re.test(path));
}
