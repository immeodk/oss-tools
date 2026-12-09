import { describe, test, expect } from 'vitest';
import { buildApiUrl, azureDevOpsUrl } from '../../lib/platform/url.js';

describe('buildApiUrl', () => {
  test('encodes every path segment', () => {
    expect(buildApiUrl('https://api.github.com', ['repos', 'o', 'a/b?c#d%e', 'pulls', 7])).toBe(
      'https://api.github.com/repos/o/a%2Fb%3Fc%23d%25e/pulls/7',
    );
  });

  test.each(['.', '..', ''])('rejects the path segment %j', (segment) => {
    expect(() => buildApiUrl('https://x', ['repos', segment])).toThrow(/path segment/);
  });

  test('encodes query values and drops undefined ones', () => {
    expect(
      buildApiUrl('https://x/', ['a'], { head: 'o:feature/a&b', state: 'open', skip: undefined }),
    ).toBe('https://x/a?head=o%3Afeature%2Fa%26b&state=open');
  });

  test('a value with "/" cannot escape into another path segment', () => {
    const url = new URL(buildApiUrl('https://api.github.com', ['repos', 'o', '../../user']));
    expect(url.pathname).toBe('/repos/o/..%2F..%2Fuser');
  });
});

describe('azureDevOpsUrl', () => {
  test('prefixes organization and project', () => {
    expect(azureDevOpsUrl('org', 'My Project', ['_apis', 'x'], { 'api-version': '7.1' })).toBe(
      'https://dev.azure.com/org/My%20Project/_apis/x?api-version=7.1',
    );
  });
});
