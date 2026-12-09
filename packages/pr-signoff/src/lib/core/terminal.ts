/**
 * Strip C0/C1 control characters (except tab and newline) from text that
 * came from an API — PR titles, author names, labels, status descriptions —
 * before printing it. Without this, a PR title containing an ANSI escape
 * sequence could rewrite or hide terminal output.
 */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;

export function sanitizeForDisplay(value: string): string;
export function sanitizeForDisplay(value: string | undefined): string | undefined;
export function sanitizeForDisplay(value: string | undefined): string | undefined {
  return value === undefined ? undefined : value.replace(CONTROL_CHARS, '');
}
