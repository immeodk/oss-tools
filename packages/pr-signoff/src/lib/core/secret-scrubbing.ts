/**
 * Redact likely credentials from text before it's embedded in an error
 * message or printed.
 *
 * SECURITY.md promises: "Don't print raw upstream error bodies that might
 * contain a token; scrub before printing, even in verbose/debug mode." This
 * is applied to `HttpError` bodies (see `lib/platform/http.ts`), to every
 * verbose log line (see `lib/core/logger.ts`), to the output of failed
 * `signoff.commands`, and to errors printed at the CLI boundary.
 *
 * This is defense-in-depth, not a guarantee — pattern matching can't catch
 * every possible secret shape. It targets the concrete, known formats most
 * likely to appear: GitHub's documented token prefixes, JWTs (Azure AD access
 * tokens, which is what `az account get-access-token` returns), Azure DevOps
 * personal access tokens, a JSON `accessToken` field, and a
 * `Bearer`/`Authorization` header echoed back verbatim.
 */

const REDACTED = '[REDACTED]';

/** Caps how much of a response body reaches an error message/log line. */
const MAX_LENGTH = 2000;

const SECRET_PATTERNS: readonly RegExp[] = [
  // GitHub fine-grained/classic token prefixes: ghp_, gho_, ghu_, ghs_, ghr_
  /\bgh[oprsu]_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  // JWT (header.payload.signature, base64url). Azure AD / Azure DevOps
  // access tokens have this shape; the header always starts `eyJ` (`{"`).
  /\beyJ[\w-]+\.[\w-]+\.[\w-]+/g,
  // Azure DevOps PATs: legacy 52-char lowercase base32, and the current
  // 84-char format that carries the fixed `AZDO` signature at offset 76.
  /\b[a-z2-7]{52}\b/g,
  /\b[A-Za-z0-9]{76}AZDO[A-Za-z0-9]{4}\b/g,
  // `"accessToken": "..."` as printed by `az account get-access-token`
  /("accessToken"\s*:\s*")[^"]*(")/g,
  // `Bearer <token>` — case-insensitive per the HTTP spec's scheme token
  /\bBearer\s+\S{10,}/gi,
  // An `Authorization: ...` header echoed back verbatim by an upstream API
  /\bAuthorization\s*:\s*\S+/gi,
];

/**
 * Redact known credential shapes without truncating. Use for log output
 * where the full (non-secret) text is still wanted.
 */
export function redactSecrets(text: string): string {
  let redacted = text;
  for (const pattern of SECRET_PATTERNS) {
    redacted = redacted.replace(pattern, (_match: string, prefix?: unknown, suffix?: unknown) =>
      typeof prefix === 'string' && typeof suffix === 'string'
        ? `${prefix}${REDACTED}${suffix}`
        : REDACTED,
    );
  }
  return redacted;
}

/**
 * Redact known credential shapes, then cap the overall length. Safe to call
 * on any string, including ones with no secrets — those pass through
 * unchanged (aside from truncation, if very long).
 */
export function scrubSecrets(text: string): string {
  const scrubbed = redactSecrets(text);
  if (scrubbed.length > MAX_LENGTH) {
    return `${scrubbed.slice(0, MAX_LENGTH)}… [truncated]`;
  }
  return scrubbed;
}
