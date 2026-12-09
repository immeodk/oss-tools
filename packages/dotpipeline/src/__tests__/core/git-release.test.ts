/**
 * Unit tests for release validation (tag/branch strategies) with git mocked.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { executeGitCommand, getCurrentBranch, getCurrentCommit } from '@immeodk/git-utils';
import {
  getReleaseTag,
  isOnRemoteBranch,
  isTagOnRemote,
  validateGitState,
} from '../../lib/core/git-utils.js';
import { getDeploymentVersion } from '../../lib/core/release-utils.js';

vi.mock('@immeodk/git-utils', () => ({
  executeGitCommand: vi.fn(),
  getCurrentBranch: vi.fn(),
  getCurrentCommit: vi.fn(),
  validateBasicGitState: vi.fn(),
  fetchLatestChanges: vi.fn(),
  checkBranchUpToDate: vi.fn(),
}));
vi.mock('../../lib/core/logging-utils.js', () => ({ verboseLog: vi.fn() }));

const COMMIT = 'abc123def456';
const git = vi.mocked(executeGitCommand);

type GitHandler = (args: string[]) => string | Error;

/** Route mocked git calls by their arguments; unmatched calls fail the test loudly. */
const routeGit = (handler: GitHandler): void => {
  git.mockImplementation(async (args: string[]) => {
    const result = handler(args);
    if (result instanceof Error) throw result;
    return result;
  });
};

const isAncestorOf = (args: string[], ref: string): boolean =>
  args[0] === 'merge-base' && args[1] === '--is-ancestor' && args[3] === ref;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getCurrentCommit).mockResolvedValue(COMMIT);
});

describe('getReleaseTag', () => {
  it('returns the single release tag on HEAD', async () => {
    routeGit(() => 'v1.2.3');
    await expect(getReleaseTag()).resolves.toBe('v1.2.3');
    expect(git).toHaveBeenCalledWith(['tag', '--points-at', 'HEAD'], expect.anything());
  });

  it('picks the highest version when several release tags point at HEAD', async () => {
    routeGit(() => 'v1.2.3\nv1.10.0\r\nv1.9.9\n');
    await expect(getReleaseTag()).resolves.toBe('v1.10.0');
  });

  it('ignores non-release tags next to a valid one', async () => {
    routeGit(() => 'deployed-prod\nv2.0.0');
    await expect(getReleaseTag()).resolves.toBe('v2.0.0');
  });

  it.each(['1.0.0+build.5', '=1.0.0', 'v1.0', 'release-1.0.0', '1.0.0-'])(
    'rejects a tag that is not usable as a Docker tag: %s',
    async (tag) => {
      routeGit(() => tag);
      await expect(getReleaseTag()).rejects.toThrow(/No release tag on the current commit/);
    },
  );

  it('throws when HEAD has no tags', async () => {
    routeGit(() => '');
    await expect(getReleaseTag()).rejects.toThrow(/No git tag found/);
  });
});

describe('isOnRemoteBranch', () => {
  it('checks ancestry against the exact remote-tracking ref', async () => {
    routeGit(() => '');
    await expect(isOnRemoteBranch(COMMIT, 'release/1.0.0')).resolves.toBe(true);
    expect(git).toHaveBeenCalledWith(
      ['merge-base', '--is-ancestor', COMMIT, 'refs/remotes/origin/release/1.0.0'],
      expect.anything(),
    );
  });

  it('returns false when git reports the commit is not an ancestor', async () => {
    routeGit(() => new Error('exit code 1'));
    await expect(isOnRemoteBranch(COMMIT, 'main')).resolves.toBe(false);
  });
});

describe('validateGitState — tag strategy release', () => {
  beforeEach(() => {
    vi.mocked(getCurrentBranch).mockResolvedValue('main');
  });

  it('passes when the tagged commit is on origin/main', async () => {
    routeGit((args) => {
      if (args[0] === 'tag') return 'v1.0.0';
      if (isAncestorOf(args, 'refs/remotes/origin/main')) return '';
      if (args[0] === 'ls-remote') return `${COMMIT}	refs/tags/v1.0.0`;
      return new Error(`unexpected git ${args.join(' ')}`);
    });

    await expect(
      validateGitState({ isRelease: true, requireMain: true, releaseStrategy: 'tag' }),
    ).resolves.toBeUndefined();
    expect(git).toHaveBeenCalledWith(
      ['ls-remote', '--tags', 'origin', 'refs/tags/v1.0.0'],
      expect.anything(),
    );
  });

  it('accepts a detached HEAD (tag-triggered CI checkout) when the commit is on origin/main', async () => {
    vi.mocked(getCurrentBranch).mockResolvedValue('HEAD');
    routeGit((args) => {
      if (args[0] === 'tag') return 'v1.0.0';
      if (isAncestorOf(args, 'refs/remotes/origin/main')) return '';
      if (args[0] === 'ls-remote') return `${COMMIT}	refs/tags/v1.0.0`;
      return new Error(`unexpected git ${args.join(' ')}`);
    });

    await expect(
      validateGitState({ isRelease: true, requireMain: true, releaseStrategy: 'tag' }),
    ).resolves.toBeUndefined();
  });

  it('rejects a tag that only exists locally', async () => {
    routeGit((args) => {
      if (args[0] === 'tag') return 'v1.0.0';
      if (isAncestorOf(args, 'refs/remotes/origin/main')) return '';
      if (args[0] === 'ls-remote') return '';
      return new Error(`unexpected git ${args.join(' ')}`);
    });

    await expect(
      validateGitState({ isRelease: true, requireMain: true, releaseStrategy: 'tag' }),
    ).rejects.toThrow(/does not exist on origin for the current commit/);
  });

  it('rejects when the tag on origin points at a different commit', async () => {
    routeGit((args) => {
      if (args[0] === 'tag') return 'v1.0.0';
      if (isAncestorOf(args, 'refs/remotes/origin/main')) return '';
      if (args[0] === 'ls-remote') return 'fffffff000000	refs/tags/v1.0.0';
      return new Error(`unexpected git ${args.join(' ')}`);
    });

    await expect(
      validateGitState({ isRelease: true, requireMain: true, releaseStrategy: 'tag' }),
    ).rejects.toThrow(/does not exist on origin/);
  });

  it('rejects a local branch named main whose commit is not on origin/main', async () => {
    routeGit((args) => {
      if (args[0] === 'tag') return 'v1.0.0';
      if (isAncestorOf(args, 'refs/remotes/origin/main')) return new Error('not ancestor');
      // The commit is on some other pushed branch — no longer good enough
      if (args[0] === 'branch') return '  origin/feature/sneaky';
      return new Error(`unexpected git ${args.join(' ')}`);
    });

    await expect(
      validateGitState({ isRelease: true, requireMain: true, releaseStrategy: 'tag' }),
    ).rejects.toThrow(/not on origin\/main/);
  });

  it('without requireMain, accepts a commit pushed to any remote branch', async () => {
    vi.mocked(getCurrentBranch).mockResolvedValue('hotfix/x');
    routeGit((args) => {
      if (args[0] === 'tag') return 'v1.0.1';
      if (args[0] === 'ls-remote') return `${COMMIT}	refs/tags/v1.0.1`;
      if (args[0] === 'branch') return '  origin/hotfix/x';
      return new Error(`unexpected git ${args.join(' ')}`);
    });

    await expect(
      validateGitState({ isRelease: true, requireMain: false, releaseStrategy: 'tag' }),
    ).resolves.toBeUndefined();
  });

  it('rejects a detached HEAD when no release is requested', async () => {
    vi.mocked(getCurrentBranch).mockResolvedValue('HEAD');
    routeGit(() => new Error('git should not be consulted'));

    await expect(validateGitState({ isRelease: false, requireMain: true })).rejects.toThrow(
      /Not on main branch/,
    );
  });
});

describe('validateGitState — requireMain without a release', () => {
  it('rejects a local main with commits that are not on origin/main', async () => {
    vi.mocked(getCurrentBranch).mockResolvedValue('main');
    routeGit((args) => {
      if (isAncestorOf(args, 'refs/remotes/origin/main')) return new Error('not ancestor');
      return new Error(`unexpected git ${args.join(' ')}`);
    });

    await expect(
      validateGitState({ isRelease: false, requireMain: true, allowOutdated: true }),
    ).rejects.toThrow('not on origin/main');
  });
});

describe('isTagOnRemote', () => {
  it('uses the peeled commit for annotated tags', async () => {
    routeGit(
      () => `1111111111	refs/tags/v2.0.0
${COMMIT}	refs/tags/v2.0.0^{}`,
    );
    await expect(isTagOnRemote('v2.0.0', COMMIT)).resolves.toBe(true);
  });

  it('does not match a different tag that shares a prefix', async () => {
    routeGit(() => `${COMMIT}	refs/tags/v2.0.0-rc.1`);
    await expect(isTagOnRemote('v2.0.0', COMMIT)).resolves.toBe(false);
  });
});

describe('validateGitState — branch strategy release', () => {
  beforeEach(() => {
    vi.mocked(getCurrentBranch).mockResolvedValue('release/1.0.0');
  });

  it('passes when origin has exactly refs/heads/release/1.0.0 containing the commit', async () => {
    routeGit((args) => {
      if (args[0] === 'ls-remote') return `${COMMIT}\trefs/heads/release/1.0.0`;
      if (isAncestorOf(args, 'refs/remotes/origin/release/1.0.0')) return '';
      return new Error(`unexpected git ${args.join(' ')}`);
    });

    await expect(
      validateGitState({ isRelease: true, requireMain: false, releaseStrategy: 'branch' }),
    ).resolves.toBeUndefined();
    expect(git).toHaveBeenCalledWith(
      ['ls-remote', '--heads', 'origin', 'refs/heads/release/1.0.0'],
      expect.anything(),
    );
  });

  it('does not accept a suffix match such as x/release/1.0.0', async () => {
    routeGit((args) => {
      if (args[0] === 'ls-remote') return `${COMMIT}\trefs/heads/x/release/1.0.0`;
      return new Error(`unexpected git ${args.join(' ')}`);
    });

    await expect(
      validateGitState({ isRelease: true, requireMain: false, releaseStrategy: 'branch' }),
    ).rejects.toThrow(/Remote branch 'origin\/release\/1.0.0' not found/);
  });

  it('rejects when the commit is not on the remote release branch', async () => {
    routeGit((args) => {
      if (args[0] === 'ls-remote') return `${COMMIT}\trefs/heads/release/1.0.0`;
      if (args[0] === 'merge-base') return new Error('not ancestor');
      return new Error(`unexpected git ${args.join(' ')}`);
    });

    await expect(
      validateGitState({ isRelease: true, requireMain: false, releaseStrategy: 'branch' }),
    ).rejects.toThrow(/does not exist on remote branch 'origin\/release\/1.0.0'/);
  });

  it('rejects a branch that does not match the release pattern', async () => {
    vi.mocked(getCurrentBranch).mockResolvedValue('feature/release-ish');
    routeGit(() => new Error('git should not be consulted'));

    await expect(
      validateGitState({ isRelease: true, requireMain: false, releaseStrategy: 'branch' }),
    ).rejects.toThrow(/does not match release pattern/);
  });
});

describe('getDeploymentVersion — tag strategy', () => {
  it('uses the release tag as the version', async () => {
    routeGit(() => 'v3.1.0');
    await expect(getDeploymentVersion({ isRelease: true, releaseStrategy: 'tag' })).resolves.toBe(
      'v3.1.0',
    );
  });

  it('marks a dirty release instead of shipping it under the clean version', async () => {
    routeGit(() => 'v3.1.0');
    const version = await getDeploymentVersion({
      isRelease: true,
      isDirty: true,
      releaseStrategy: 'tag',
    });
    expect(version).toMatch(/^v3\.1\.0-dirty-[0-9a-z]+$/);
  });
});
