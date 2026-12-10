/**
 * Validators for values that reach REST URLs, git/az argv, or generated
 * pipeline YAML. Each throws an `Error` naming the field; callers that need a
 * domain error type wrap it with `{ cause }`.
 *
 * These apply to config values AND to values derived at runtime (the origin
 * remote, CLI flags, CI environment variables), since both end up in the same
 * places.
 */

/**
 * A plain identifier slug: letters, digits, `.`, `_`, `-`, not starting with
 * a dot (so never `.` or `..`). Used for Azure DevOps organization and GitHub
 * owner/repo, which become REST URL path segments.
 */
export function assertSafeSlug(value: string, field: string): void {
  if (!/^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(value)) {
    throw new Error(
      `${field} may only contain letters, numbers, '.', '_', or '-', and must not start with '.' (got '${value}')`,
    );
  }
}

/**
 * Characters Azure DevOps forbids in project names, plus `%` (which would be
 * read as a percent-encoding in a URL). Control characters are rejected
 * separately.
 */
const PROJECT_FORBIDDEN_CHARS = /[\\/:*?"'<>;#$%{},+=[\]|]/;

/**
 * Azure DevOps project name: spaces allowed, but none of the characters
 * Azure DevOps itself forbids, no control characters, must not start with
 * `_`, `-` (it is passed to `az` as an argument) or `.`, must not end
 * with `.`, at most 64 characters.
 */
export function assertSafeProjectName(value: string, field: string): void {
  if (
    value.length === 0 ||
    value.length > 64 ||
    hasControlChars(value) ||
    PROJECT_FORBIDDEN_CHARS.test(value) ||
    value.startsWith('_') ||
    value.startsWith('-') ||
    value.startsWith('.') ||
    value.endsWith('.') ||
    value.trim() !== value
  ) {
    throw new Error(
      `${field} must be a valid Azure DevOps project name (1-64 characters; no \\ / : * ? " ' < > ; # $ % { } , + = [ ] | or control characters; must not start with '_', '-' or '.', end with '.', or have leading/trailing spaces)`,
    );
  }
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

export function isGuid(value: string): boolean {
  return GUID.test(value);
}

/** Azure AD tenant: a GUID or a domain name such as `contoso.onmicrosoft.com`. */
export function assertValidTenantId(value: string, field: string): void {
  if (!GUID.test(value) && !DOMAIN.test(value)) {
    throw new Error(
      `${field} must be a tenant GUID or a domain name (e.g. contoso.onmicrosoft.com)`,
    );
  }
}

export function hasControlChars(value: string): boolean {
  // eslint-disable-next-line no-control-regex
  return /[\u0000-\u001f\u007f]/.test(value);
}

/**
 * True when `name` is a usable branch name, following the rules of
 * `git check-ref-format --branch` closely enough for our use: it reaches git
 * argv, REST query strings and PR bodies. Rejecting a leading `-` also keeps
 * it from being read as a git option.
 */
export function isValidBranchName(name: string): boolean {
  if (name.length === 0 || name.length > 255) return false;
  if (name === '@' || name.includes('@{')) return false;
  if (hasControlChars(name) || /[ ~^:?*[\\]/.test(name)) return false;
  if (name.includes('..') || name.includes('//')) return false;
  if (name.startsWith('-') || name.startsWith('/') || name.endsWith('/')) return false;
  if (name.endsWith('.') || name.endsWith('.lock')) return false;
  return name
    .split('/')
    .every((component) => !component.startsWith('.') && !component.endsWith('.lock'));
}

export function assertValidBranchName(name: string, field: string): void {
  if (!isValidBranchName(name)) {
    throw new Error(`${field} '${name}' is not a valid git branch name`);
  }
}

/**
 * Parse a pull request ID from a CLI flag or environment variable. Returns
 * `undefined` when absent; throws unless the value is a positive safe
 * integer written in decimal digits only.
 */
export function parsePullRequestId(raw: unknown, field = '--id'): number | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (typeof raw === 'number') {
    if (Number.isSafeInteger(raw) && raw > 0) return raw;
    throw new Error(`${field} must be a positive integer pull request ID`);
  }
  if (typeof raw !== 'string' || !/^\d+$/.test(raw.trim())) {
    throw new Error(`${field} must be a positive integer pull request ID (got '${String(raw)}')`);
  }
  const id = Number.parseInt(raw.trim(), 10);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error(`${field} must be a positive integer pull request ID (got '${raw}')`);
  }
  return id;
}

/** A full SHA-1 or SHA-256 git object ID. */
export function isFullCommitSha(value: string): boolean {
  return /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(value);
}
