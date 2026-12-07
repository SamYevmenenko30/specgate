/**
 * db-guard.mjs — is the database this run will talk to provably not yours?
 *
 * The recorded failure, and it is worth quoting because the fix looks obvious
 * only afterwards: **a guard checked the test database's NAME and not its
 * PORT**, so a gate talked to the wrong database and believed the answer.
 *
 * Both halves of that are visible in the source repository today. One script
 * guards by name and says so — *"`drop` only ever touches
 * `app_test_<suffix>` names — never the shared app_test, never the
 * dev DB"* — and two lines later reads its port as
 * `process.env.POSTGRES_PORT ?? '5432'`, in a repository whose development
 * Postgres is on **5433** because 5432 is taken by a legacy server. A name
 * guard with a defaulted port is a guard that protects the name of a database
 * on the wrong machine.
 *
 * So the rule here is that all three are checked, and the absence of any of
 * them is a refusal rather than a shrug: **host, port, name.** A port that the
 * connection string does not state is not "the default", it is **unknown**, and
 * a gate that certifies against an unknown port is the failure this exists to
 * prevent.
 *
 * ── What this guard cannot see ─────────────────────────────────────────────
 *
 * A database at the right host, on the right port, with the right name can
 * still be **migrated past the merge base** — by an earlier run on HEAD, or by
 * another branch — and then every schema-level test is green at the "base" for
 * reasons that have nothing to do with the base. One source repository refuses
 * on exactly that, by comparing the applied migrations against the merge-base
 * journal. It is not here: that comparison is specific to one migration tool's
 * table and journal format, and inventing a general one would be guessing.
 * Backlog SG-D7 is where a per-run fingerprint belongs. Said plainly rather
 * than left to be discovered.
 *
 * Nothing here connects to anything. It reads the environment the run would
 * inherit and answers about the strings in it — a guard that needed a live
 * database would be unavailable exactly when the database is wrong.
 *
 * ── Secrets ────────────────────────────────────────────────────────────────
 *
 * A connection string carries a password. Nothing in this module ever returns
 * or prints one: every message names `host:port/name` and the environment
 * variable, never the value. A probe asserts that.
 */

/** `host:port/name`, with the credentials dropped. The ONLY form a message uses. */
export function describe(parsed) {
  if (parsed === null) return '(unparsable)';
  const port = parsed.port === null ? '(no port)' : parsed.port;
  return `${parsed.host || '(no host)'}:${port}/${parsed.name || '(no name)'}`;
}

/**
 * A connection string, as its parts. `null` when it is not a URL at all.
 *
 * `port: null` means the string did not state one. That is deliberately NOT
 * filled in from a default: the whole recorded failure is a defaulted port.
 */
export function parseUrl(value) {
  let url;
  try {
    url = new URL(String(value));
  } catch {
    return null;
  }
  return {
    scheme: url.protocol.replace(/:$/, ''),
    host: url.hostname,
    port: url.port === '' ? null : Number(url.port),
    name: url.pathname.replace(/^\//, ''),
    hasSecret: url.password !== '' || url.username !== '',
  };
}

/**
 * Check every declared service against the environment a run would inherit.
 *
 * @param {Array} services from `redCheck.services`
 * @param {Record<string,string|undefined>} env
 * @returns {{ refusals: Array<{service: string, message: string}>, checked: string[], notes: string[] }}
 */
export function checkServices(services, env) {
  const refusals = [];
  const checked = [];
  const notes = [];

  for (const service of services) {
    const value = env[service.env];
    if (value === undefined || value === '') {
      refusals.push({
        service: service.name,
        message:
          `${service.env} is not set, so this run would talk to whatever the tests default to. ` +
          'A default is how a gate reaches the development database: set it, or stop declaring ' +
          `the \`${service.name}\` service.`,
      });
      continue;
    }
    const parsed = parseUrl(value);
    if (parsed === null) {
      refusals.push({
        service: service.name,
        message: `${service.env} is not a connection URL this guard can read, so none of host, ` +
          'port or name can be checked. A string nobody can parse is not a safe string.',
      });
      continue;
    }
    const where = describe(parsed);
    const wrong = [];
    if (service.hosts.length > 0 && !service.hosts.includes(parsed.host)) {
      wrong.push(`host ${parsed.host || '(none)'} is not one of ${service.hosts.join(', ')}`);
    }
    if (service.ports.length > 0) {
      if (parsed.port === null) {
        // The measured failure, in its own words: an unstated port is unknown.
        wrong.push(
          `no port in ${service.env}, so the client picks its own default. That is the recorded ` +
          `failure this guard exists for — write the port (${service.ports.join(' or ')}) into the URL`,
        );
      } else if (!service.ports.includes(parsed.port)) {
        wrong.push(`port ${parsed.port} is not one of ${service.ports.join(', ')}`);
      }
    }
    if (service.nameMatches !== null) {
      let re;
      try {
        re = new RegExp(service.nameMatches);
      } catch {
        re = null;
      }
      if (re === null) {
        wrong.push(`nameMatches (${service.nameMatches}) does not compile, so the name was not checked`);
      } else if (!re.test(parsed.name)) {
        wrong.push(`name ${parsed.name || '(none)'} does not match ${service.nameMatches}`);
      }
    }
    if (service.notSameAs !== null) {
      const other = env[service.notSameAs];
      if (other !== undefined && other !== '' && other === value) {
        wrong.push(
          `${service.env} and ${service.notSameAs} are the same string — the run would use the ` +
          'development database and call the result a measurement',
        );
      }
    }

    if (wrong.length > 0) {
      refusals.push({
        service: service.name,
        message: `${service.env} → ${where}: ${wrong.join('; ')}`,
      });
    } else {
      checked.push(`${service.name} ${where}`);
    }
  }

  return { refusals, checked, notes };
}

/**
 * Environment variables that look like a connection string, for a repository
 * that declared no service at all. Not a refusal — plenty of repositories have
 * no database — but a gate about to hand a live URL to somebody's tests and say
 * nothing is a gate that looks more careful than it is.
 */
export function undeclaredServices(env) {
  const found = [];
  for (const [key, value] of Object.entries(env)) {
    if (typeof value !== 'string' || value === '') continue;
    if (!/^(postgres|postgresql|mysql|mysql2|mariadb|mongodb|mongodb\+srv|redis|rediss|amqp|clickhouse):\/\//i.test(value)) continue;
    const parsed = parseUrl(value);
    found.push({ env: key, where: describe(parsed) });
  }
  return found;
}
