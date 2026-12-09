/**
 * Security hardening: argument validation, Windows lookup guard, credential
 * redaction, fetch safety and the explicit CI skip. execa is mocked — no real
 * git is run.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { execa } from 'execa';
import {
  assertValidBranchName,
  assertValidRemoteName,
  checkBranchUpToDate,
  executeGitCommand,
  fetchLatestChanges,
  redactCredentials,
  validateGitState,
} from '../index.js';

vi.mock('execa');
const mockExeca = vi.mocked(execa);

const CI_VARS = ['SYSTEM_TEAMFOUNDATIONCOLLECTIONURI', 'BUILD_BUILDID'] as const;
let savedEnv: Partial<Record<(typeof CI_VARS)[number], string>>;

beforeEach(() => {
  vi.clearAllMocks();
  savedEnv = Object.fromEntries(CI_VARS.map((k) => [k, process.env[k]]));
  for (const k of CI_VARS) delete process.env[k];
});

afterEach(() => {
  for (const k of CI_VARS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  vi.restoreAllMocks();
});

describe('remote and branch validation', () => {
  it.each(['origin', 'upstream', 'my-fork', 'team/fork', 'a.b_c'])('accepts remote %s', (r) => {
    expect(() => assertValidRemoteName(r)).not.toThrow();
  });

  it.each(['--upload-pack=whoami', '-x', '', 'a b', '../x', 'a..b', 'x\ny'])(
    'rejects remote %j',
    (r) => {
      expect(() => assertValidRemoteName(r)).toThrow(/Invalid git remote name/);
    },
  );

  it.each(['main', 'feature/x-1', 'release/1.2.3', 'HEAD'])('accepts branch %s', (b) => {
    expect(() => assertValidBranchName(b)).not.toThrow();
  });

  it.each(['-main', '', 'a..b', 'a b', 'a~1', 'a^', 'a:b', 'x.lock', 'a/', '/a', 'a@{1}', 'a\\b'])(
    'rejects branch %j',
    (b) => {
      expect(() => assertValidBranchName(b)).toThrow(/Invalid git branch name/);
    },
  );

  it('never runs git fetch with an option-like remote (git would execute --upload-pack)', async () => {
    await expect(fetchLatestChanges('--upload-pack=touch /tmp/pwned')).rejects.toThrow(
      /Invalid git remote name/,
    );
    expect(mockExeca).not.toHaveBeenCalled();
  });

  it('validates the remote in validateGitState before running any git command', async () => {
    await expect(validateGitState({ remote: '-oProxyCommand=x' })).rejects.toThrow(
      /Invalid git remote name/,
    );
    expect(mockExeca).not.toHaveBeenCalled();
  });
});

describe('Windows executable lookup', () => {
  it('passes NoDefaultCurrentDirectoryInExePath on every call without touching process.env', async () => {
    const before = process.env.NoDefaultCurrentDirectoryInExePath;
    mockExeca.mockResolvedValueOnce({ stdout: 'main' } as never);

    await executeGitCommand(['status']);

    expect(mockExeca).toHaveBeenCalledWith(
      'git',
      ['status'],
      expect.objectContaining({
        env: expect.objectContaining({ NoDefaultCurrentDirectoryInExePath: '1' }),
      }),
    );
    expect(process.env.NoDefaultCurrentDirectoryInExePath).toBe(before);
  });
});

describe('fetch safety', () => {
  it('disables credential prompts and sets a timeout', async () => {
    mockExeca.mockResolvedValueOnce({ stdout: '' } as never);

    await fetchLatestChanges('origin');

    expect(mockExeca).toHaveBeenCalledWith(
      'git',
      ['fetch', 'origin'],
      expect.objectContaining({
        env: expect.objectContaining({
          GIT_TERMINAL_PROMPT: '0',
          NoDefaultCurrentDirectoryInExePath: '1',
        }),
        timeout: 120_000,
      }),
    );
  });

  it('accepts a custom timeout', async () => {
    mockExeca.mockResolvedValueOnce({ stdout: '' } as never);
    await fetchLatestChanges('origin', { timeoutMs: 5000 });
    expect(mockExeca).toHaveBeenCalledWith(
      'git',
      ['fetch', 'origin'],
      expect.objectContaining({ timeout: 5000 }),
    );
  });
});

describe('credential redaction', () => {
  const TOKEN = 'ghp_secretsecretsecret';

  it.each([
    [`https://user:${TOKEN}@github.com/o/r.git`, 'https://***@github.com/o/r.git'],
    [`https://${TOKEN}@github.com/o/r.git`, 'https://***@github.com/o/r.git'],
    ['git@github.com:o/r.git', 'git@github.com:o/r.git'],
    ['no url here', 'no url here'],
  ])('redacts %s', (input, expected) => {
    expect(redactCredentials(input)).toBe(expected);
  });

  it('redacts credentials from verbose logs and from the rethrown error', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = Object.assign(
      new Error(`Command failed: git fetch https://x:${TOKEN}@host/r.git`),
      { exitCode: 128, stderr: `fatal: https://x:${TOKEN}@host/r.git not found` },
    );
    mockExeca.mockRejectedValueOnce(error);

    const thrown = await executeGitCommand(['fetch', `https://x:${TOKEN}@host/r.git`], {
      verbose: true,
    }).catch((e: unknown) => e as Error & { exitCode: number; stderr: string });

    expect(thrown.message).not.toContain(TOKEN);
    expect(thrown.stderr).not.toContain(TOKEN);
    expect(thrown.exitCode).toBe(128); // callers can still inspect it
    expect(JSON.stringify(log.mock.calls)).not.toContain(TOKEN);
  });
});

describe('up-to-date check in Azure DevOps pipelines', () => {
  it('skips by default and always announces it', async () => {
    process.env.BUILD_BUILDID = '42';
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    await checkBranchUpToDate('main', 'origin');

    expect(mockExeca).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.stringContaining('Skipping branch up-to-date check'));
  });

  it('enforces the check when skipUpToDateCheckInCi is false', async () => {
    process.env.BUILD_BUILDID = '42';
    mockExeca
      .mockResolvedValueOnce({ stdout: 'aaaa' } as never)
      .mockResolvedValueOnce({ stdout: 'bbbb' } as never);

    await expect(
      checkBranchUpToDate('main', 'origin', { skipUpToDateCheckInCi: false }),
    ).rejects.toThrow(/not up to date/);
  });

  it('rejects an invalid branch before running git', async () => {
    await expect(checkBranchUpToDate('--orphan', 'origin')).rejects.toThrow(
      /Invalid git branch name/,
    );
    expect(mockExeca).not.toHaveBeenCalled();
  });
});
