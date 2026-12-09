import { describe, test, expect } from 'vitest';
import {
  assertSafeSlug,
  assertValidTenantId,
  isValidBranchName,
  parsePullRequestId,
  isFullCommitSha,
} from '../../lib/config/validation.js';
import { sanitizeForDisplay } from '../../lib/core/terminal.js';

describe('assertSafeSlug', () => {
  test.each(['my-org', 'repo.v2', 'a_b', 'x..y'])('accepts %j', (value) => {
    expect(() => assertSafeSlug(value, 'f')).not.toThrow();
  });

  test.each(['', '.', '..', '.hidden', 'a/b', 'a b', 'a%2e', 'a?b'])('rejects %j', (value) => {
    expect(() => assertSafeSlug(value, 'f')).toThrow(/f may only contain/);
  });
});

describe('assertValidTenantId', () => {
  test.each(['12345678-1234-1234-1234-123456789ABC', 'contoso.onmicrosoft.com'])(
    'accepts %j',
    (value) => {
      expect(() => assertValidTenantId(value, 't')).not.toThrow();
    },
  );

  test.each(['', '-t', 'contoso', '12345678-1234-1234-1234', 'a b.com', 'x.com/evil'])(
    'rejects %j',
    (value) => {
      expect(() => assertValidTenantId(value, 't')).toThrow(/t must be/);
    },
  );
});

describe('isValidBranchName', () => {
  test.each(['main', 'feature/x', 'release-1.2', 'user/a_b', 'HEAD', 'a+b'])(
    'accepts %j',
    (name) => {
      expect(isValidBranchName(name)).toBe(true);
    },
  );

  test.each([
    '',
    '-delete',
    '/main',
    'main/',
    'a..b',
    'a//b',
    'a b',
    'a~1',
    'a^',
    'a:b',
    'a?b',
    'a*b',
    'a[b',
    'a\\b',
    'a@{1}',
    '@',
    'x.lock',
    'a/.hidden',
    'end.',
    'a\u0000b',
    'a\nb',
  ])('rejects %j', (name) => {
    expect(isValidBranchName(name)).toBe(false);
  });
});

describe('parsePullRequestId', () => {
  test.each([
    [undefined, undefined],
    [null, undefined],
    ['', undefined],
    ['42', 42],
    [' 7 ', 7],
    [42, 42],
  ])('parses %j as %j', (raw, expected) => {
    expect(parsePullRequestId(raw)).toBe(expected);
  });

  test.each(['0', '-1', '1.5', '1e3', '12abc', '../1', '9007199254740993', 0, -3, 1.5, NaN])(
    'rejects %j',
    (raw) => {
      expect(() => parsePullRequestId(raw)).toThrow(/positive integer/);
    },
  );
});

describe('isFullCommitSha', () => {
  test('accepts 40 and 64 hex chars only', () => {
    expect(isFullCommitSha('a'.repeat(40))).toBe(true);
    expect(isFullCommitSha('A'.repeat(64))).toBe(true);
    expect(isFullCommitSha('a'.repeat(39))).toBe(false);
    expect(isFullCommitSha('abc123')).toBe(false);
    expect(isFullCommitSha('unknown')).toBe(false);
  });
});

describe('sanitizeForDisplay', () => {
  test('strips ANSI escapes and other control characters but keeps tabs and newlines', () => {
    expect(sanitizeForDisplay('Fix\u001b[2J\u001b[31m bug\u0007\u009b\tok\nnext')).toBe(
      'Fix[2J[31m bug\tok\nnext',
    );
  });

  test('passes undefined and plain text through', () => {
    expect(sanitizeForDisplay(undefined)).toBeUndefined();
    expect(sanitizeForDisplay('Plain title – ünïcode')).toBe('Plain title – ünïcode');
  });
});
