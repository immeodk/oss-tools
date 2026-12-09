/**
 * Validation for values from dotpipeline.yaml and the CLI that end up as
 * arguments to docker/az. Commands never go through a shell, but a value that
 * starts with `-` would still be parsed as a flag by the receiving CLI
 * (argument injection), and malformed names otherwise fail late and
 * confusingly inside docker. Each check throws with the config field named.
 */

/**
 * Make a config-derived value safe to print: JSON-quoted, so newlines and
 * escape sequences can't start a new log line (e.g. an Azure Pipelines
 * `##vso[...]` or GitHub `::` command) or drive the terminal.
 */
export function quoteForLog(value: unknown): string {
  const text = JSON.stringify(typeof value === 'string' ? value : String(value)) ?? '""';
  return text.length > 200 ? `${text.slice(0, 197)}...` : text;
}

const fail = (label: string, value: unknown, rule: string): never => {
  throw new Error(`Invalid ${label} ${quoteForLog(value)}: ${rule}`);
};

/** Azure Container Registry name: 5-50 alphanumeric characters. */
export function assertAcrName(value: string, label = 'acrName'): void {
  if (!/^[A-Za-z0-9]{5,50}$/.test(value)) {
    fail(label, value, 'must be 5-50 letters or digits');
  }
}

/**
 * Docker repository path (`imageNamespace`), e.g. `capabilities/app-api`:
 * lowercase path components separated by `/`, each made of letters/digits
 * joined by `.`, `_`, `__` or dashes.
 */
export function assertImageRepository(value: string, label = 'imageNamespace'): void {
  const component = '[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*';
  if (!new RegExp(`^${component}(?:/${component})*$`).test(value)) {
    fail(
      label,
      value,
      'must be a lowercase Docker repository path (letters, digits, ".", "_", "-" and "/" between components)',
    );
  }
}

/** Docker image tag (also used for deployment versions). */
export function assertImageTag(value: string, label = 'deployment version'): void {
  if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/.test(value)) {
    fail(
      label,
      value,
      'must be a valid Docker tag (start with a letter, digit or "_"; then letters, digits, ".", "_" or "-"; max 128 characters)',
    );
  }
}

/** Docker container name. */
export function assertContainerName(value: string, label = 'containerName'): void {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(value)) {
    fail(
      label,
      value,
      'must start with a letter or digit and contain only letters, digits, ".", "_" or "-"',
    );
  }
}

/**
 * Docker `--platform`, e.g. `linux/amd64`, `linux/arm64/v8`, a comma-separated
 * list, or the literal `local` (the builder's own platform).
 */
export function assertPlatform(value: string, label = '--platform'): void {
  if (value === 'local') return;
  const one = '[a-z0-9_]+/[a-z0-9_]+(?:/[a-z0-9_]+)?';
  if (!new RegExp(`^${one}(?:,${one})*$`).test(value)) {
    fail(
      label,
      value,
      'must be "local" or look like "linux/amd64" (os/arch[/variant], comma-separated for several)',
    );
  }
}

/**
 * Generic guard for any other value passed as a standalone argument (file
 * paths, build contexts, full image references): must be non-empty, must not
 * start with `-`, and must not contain control characters.
 */
export function assertNotOption(value: string, label: string): void {
  // eslint-disable-next-line no-control-regex -- rejecting control characters is the point
  if (value.length === 0 || value.startsWith('-') || /[\u0000-\u001f\u007f]/.test(value)) {
    fail(label, value, 'must not be empty, start with "-", or contain control characters');
  }
}

/**
 * TCP port for a published container port: an integer 1-65535, given either
 * as a number or as a plain decimal string. `Number()` is deliberately not
 * used: it accepts `'0x50'`, `'1e2'`, `' 80 '` and `true`.
 */
export function assertPort(value: unknown, label = 'port'): void {
  let n = Number.NaN;
  if (typeof value === 'number') {
    n = value;
  } else if (typeof value === 'string' && /^\d{1,5}$/.test(value)) {
    n = Number.parseInt(value, 10);
  }
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    fail(label, String(value), 'must be an integer between 1 and 65535');
  }
}

/**
 * Docker image name for LOCAL builds and runs: an optional registry host with
 * optional port (`localhost:5000/`, `ghcr.io/`), followed by a repository
 * path as accepted by {@link assertImageRepository}. As in Docker's reference
 * grammar, the first path component only counts as a registry host when it
 * contains `.` or `:` or is `localhost`.
 */
export function assertImageName(value: string, label = 'imageNamespace'): void {
  const slash = value.indexOf('/');
  const first = slash === -1 ? '' : value.slice(0, slash);
  const hasDomain =
    slash !== -1 && (first.includes('.') || first.includes(':') || first === 'localhost');
  if (hasDomain) {
    const hostPart = '[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?';
    if (!new RegExp(`^${hostPart}(?:\\.${hostPart})*(?::\\d{1,5})?$`).test(first)) {
      fail(label, value, 'has an invalid registry host (expected host[.host...][:port]/)');
    }
  }
  assertImageRepository(hasDomain ? value.slice(slash + 1) : value, label);
}

/**
 * Azure DevOps organization or project name, used as a URL path segment.
 * `.` and `..` are rejected explicitly: `encodeURIComponent` leaves them
 * unchanged and the URL parser treats them as dot-segments, which would move
 * the authenticated request to another path on dev.azure.com. Spaces are
 * allowed because project names may contain them; callers must still encode.
 */
export function assertAzureDevOpsName(value: string, label: string): void {
  if (value === '.' || value === '..' || !/^[A-Za-z0-9][A-Za-z0-9._ -]*$/.test(value)) {
    fail(
      label,
      value,
      'must start with a letter or digit and contain only letters, digits, ".", "_", "-" or spaces',
    );
  }
}

/** Comma-separated list of environment names, e.g. `dev,test`. */
export function assertEnvironmentList(value: string, label = '--deployed-environments'): void {
  if (!/^[A-Za-z0-9_-]+(?:,[A-Za-z0-9_-]+)*$/.test(value)) {
    fail(
      label,
      value,
      'must be a comma-separated list of environment names (letters, digits, "_" or "-")',
    );
  }
}

/** Who triggered a pipeline run (`local`, `workflow`, a user name or e-mail), or `none`. */
export function assertTriggeredBy(value: string, label = '--triggered-by'): void {
  if (!/^[A-Za-z0-9._@ -]{1,100}$/.test(value)) {
    fail(label, value, 'must be 1-100 letters, digits, spaces, ".", "_", "@" or "-" (or "none")');
  }
}

/** ISO-8601 date or date-time (e.g. `2026-01-31T12:00:00.000Z`), or `none`. */
export function assertIsoTimestamp(value: string, label = '--deployment-timestamp'): void {
  if (value === 'none') return;
  const iso =
    /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
  if (!iso.test(value) || Number.isNaN(Date.parse(value))) {
    fail(label, value, 'must be an ISO-8601 timestamp such as 2026-01-31T12:00:00Z (or "none")');
  }
}

/**
 * Subcommand and environment names used by workflow steps. They become
 * arguments of a re-invoked dotpipeline (`build <name>`, `deploy -e <env>`),
 * so they must not look like flags, and they are printed, so they must not
 * contain control characters.
 */
export function assertStepName(value: unknown, label: string): asserts value is string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/.test(value)) {
    fail(
      label,
      value,
      'must start with a letter or digit and contain only letters, digits, ".", "_" or "-"',
    );
  }
}
