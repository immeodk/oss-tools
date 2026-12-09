import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { selectStatusCommit, readCiPullRequestHeadSha } from '../../lib/core/status-commit.js';
import { SignoffError } from '../../lib/errors.js';

const HEAD = 'a'.repeat(40);
const PR_HEAD = 'b'.repeat(40);
const BASE = 'c'.repeat(40);

describe('selectStatusCommit', () => {
  test('uses HEAD when no PR head is known', () => {
    expect(selectStatusCommit({ headSha: HEAD, headParents: [], prHeadSha: undefined })).toBe(HEAD);
  });

  test('uses HEAD when it is the PR head (case-insensitive)', () => {
    expect(
      selectStatusCommit({ headSha: HEAD, headParents: [], prHeadSha: HEAD.toUpperCase() }),
    ).toBe(HEAD);
  });

  test('uses the PR head when HEAD is a merge commit with it as a parent', () => {
    expect(
      selectStatusCommit({ headSha: HEAD, headParents: [BASE, PR_HEAD], prHeadSha: PR_HEAD }),
    ).toBe(PR_HEAD);
  });

  test('refuses when HEAD is a plain (non-merge) child of the PR head', () => {
    expect(() =>
      selectStatusCommit({ headSha: HEAD, headParents: [PR_HEAD], prHeadSha: PR_HEAD }),
    ).toThrow(SignoffError);
  });

  test('refuses when HEAD is unrelated to the PR head', () => {
    expect(() =>
      selectStatusCommit({ headSha: HEAD, headParents: [BASE, BASE], prHeadSha: PR_HEAD }),
    ).toThrow(/neither the pull request head/);
  });
});

describe('readCiPullRequestHeadSha', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-signoff-event-'));
    vi.stubEnv('GITHUB_ACTIONS', undefined);
    vi.stubEnv('GITHUB_EVENT_PATH', undefined);
    vi.stubEnv('TF_BUILD', undefined);
    vi.stubEnv('BUILD_REASON', undefined);
    vi.stubEnv('SYSTEM_PULLREQUEST_SOURCECOMMITID', undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function event(payload: string): void {
    const file = path.join(dir, 'event.json');
    fs.writeFileSync(file, payload);
    vi.stubEnv('GITHUB_ACTIONS', 'true');
    vi.stubEnv('GITHUB_EVENT_PATH', file);
  }

  test('is undefined outside CI', () => {
    expect(readCiPullRequestHeadSha()).toBeUndefined();
  });

  test('reads pull_request.head.sha in GitHub Actions', () => {
    event(JSON.stringify({ pull_request: { head: { sha: PR_HEAD } } }));
    expect(readCiPullRequestHeadSha()).toBe(PR_HEAD);
  });

  test('is undefined for a non-PR event', () => {
    event(JSON.stringify({ ref: 'refs/heads/main' }));
    expect(readCiPullRequestHeadSha()).toBeUndefined();
  });

  test('ignores GITHUB_EVENT_PATH when not in GitHub Actions', () => {
    event(JSON.stringify({ pull_request: { head: { sha: PR_HEAD } } }));
    vi.stubEnv('GITHUB_ACTIONS', undefined);
    expect(readCiPullRequestHeadSha()).toBeUndefined();
  });

  test('throws on a malformed payload or a non-SHA head', () => {
    event('{not json');
    expect(() => readCiPullRequestHeadSha()).toThrow(SignoffError);
    event(JSON.stringify({ pull_request: { head: { sha: 'main' } } }));
    expect(() => readCiPullRequestHeadSha()).toThrow(/not a commit SHA/);
  });

  test('reads SYSTEM_PULLREQUEST_SOURCECOMMITID in an Azure DevOps pipeline', () => {
    vi.stubEnv('TF_BUILD', 'True');
    vi.stubEnv('SYSTEM_PULLREQUEST_SOURCECOMMITID', PR_HEAD);
    expect(readCiPullRequestHeadSha()).toBe(PR_HEAD);
  });
});
