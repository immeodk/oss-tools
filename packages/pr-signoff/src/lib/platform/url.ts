/**
 * Build REST API URLs from path segments and query parameters.
 *
 * Every path segment is `encodeURIComponent`-encoded, so a value containing
 * `/`, `?`, `#` or `%` can't change which resource is addressed. `.` and `..`
 * survive encoding unchanged and would be resolved as relative path steps by
 * the URL parser, so they are rejected outright, as are empty segments.
 */

export type QueryValue = string | number | boolean | undefined;

function encodeSegment(segment: string | number): string {
  const text = String(segment);
  if (text === '' || text === '.' || text === '..') {
    throw new Error(`Refusing to build a URL with path segment '${text}'`);
  }
  return encodeURIComponent(text);
}

/**
 * `buildApiUrl('https://dev.azure.com', ['org', 'my project', '_apis'], { 'api-version': '7.1' })`
 * → `https://dev.azure.com/org/my%20project/_apis?api-version=7.1`.
 *
 * Query parameters whose value is `undefined` are omitted.
 */
export function buildApiUrl(
  base: string,
  segments: readonly (string | number)[],
  query: Readonly<Record<string, QueryValue>> = {},
): string {
  const path = segments.map(encodeSegment).join('/');
  const queryString = Object.entries(query)
    .filter((entry): entry is [string, string | number | boolean] => entry[1] !== undefined)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join('&');
  const trimmedBase = base.replace(/\/+$/, '');
  return `${trimmedBase}/${path}${queryString ? `?${queryString}` : ''}`;
}

export const AZURE_DEVOPS_BASE = 'https://dev.azure.com';

/** `https://dev.azure.com/{organization}/{project}/...segments` */
export function azureDevOpsUrl(
  organization: string,
  project: string,
  segments: readonly (string | number)[],
  query: Readonly<Record<string, QueryValue>> = {},
): string {
  return buildApiUrl(AZURE_DEVOPS_BASE, [organization, project, ...segments], query);
}
