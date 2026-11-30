/**
 * Tests for the `tag` command: version normalization and the git calls it makes
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const gitMocks = vi.hoisted(() => ({
  executeGitCommand: vi.fn<(args: string[]) => Promise<string>>(),
  getCurrentCommit: vi.fn<() => Promise<string>>(),
  validateGitState: vi.fn<() => Promise<void>>(),
  isOnRemoteBranch: vi.fn<(commit: string, branch: string) => Promise<boolean>>(),
}));

vi.mock('@immeodk/git-utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@immeodk/git-utils')>()),
  executeGitCommand: gitMocks.executeGitCommand,
  getCurrentCommit: gitMocks.getCurrentCommit,
}));

vi.mock('../lib/core/git-utils.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/core/git-utils.js')>()),
  validateGitState: gitMocks.validateGitState,
  isOnRemoteBranch: gitMocks.isOnRemoteBranch,
}));

const { normalizeReleaseVersion, run } = await import('../index.js');

describe('normalizeReleaseVersion', () => {
  it.each([
    ['1.0.0', '1.0.0'],
    ['v1.0.0', '1.0.0'],
    ['=1.0.0', '1.0.0'],
    ['1.2.3-rc.1', '1.2.3-rc.1'],
    ['v10.20.30-beta-2', '10.20.30-beta-2'],
  ])('normalizes %s to version %s with a single v prefix', (input, version) => {
    expect(normalizeReleaseVersion(input)).toEqual({ version, tag: `v${version}` });
  });

  it.each(['1.0.0+build', 'v1.0.0+build.5', '1.0.0-rc.1+sha.abc'])(
    'rejects build metadata in %s',
    (input) => {
      expect(() => normalizeReleaseVersion(input)).toThrow(/build metadata/);
    },
  );

  it.each([
    'vv1.0.0',
    'v=1.0.0',
    '=v1.0.0',
    ' 1.0.0',
    '1.0.0 ',
    '1.0',
    '01.0.0',
    '1.0.0-01',
    'latest',
    '',
    'refs/heads/1.0.0',
  ])('rejects invalid version %j', (input) => {
    expect(() => normalizeReleaseVersion(input)).toThrow(/Expected format: X\.Y\.Z\[-prerelease\]/);
  });

  it('does not advertise build metadata in the error message', () => {
    expect(() => normalizeReleaseVersion('nope')).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining('buildmetadata') }),
    );
  });
});

describe('tag command', () => {
  let exitSpy: ReturnType<typeof vi.spyOn>;

  const gitCallsFor = (subcommand: string): string[][] =>
    gitMocks.executeGitCommand.mock.calls
      .map(([args]) => args)
      .filter((args) => args[0] === subcommand);

  beforeEach(() => {
    vi.clearAllMocks();
    gitMocks.validateGitState.mockResolvedValue(undefined);
    gitMocks.getCurrentCommit.mockResolvedValue('abc123');
    gitMocks.isOnRemoteBranch.mockResolvedValue(true);
    gitMocks.executeGitCommand.mockResolvedValue('');
    exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
  });

  afterEach(() => {
    exitSpy.mockRestore();
  });

  it('creates v1.0.0 (not vv1.0.0) and pushes it by explicit tag ref', async () => {
    await run(['node', 'dotpipeline', 'tag', 'v1.0.0']);

    expect(exitSpy).not.toHaveBeenCalled();
    expect(gitCallsFor('tag')).toEqual([
      ['tag', '-l', 'v1.0.0', '1.0.0'],
      ['tag', '-a', 'v1.0.0', '-m', 'Release version 1.0.0'],
    ]);
    expect(gitCallsFor('push')).toEqual([['push', 'origin', 'refs/tags/v1.0.0']]);
  });

  it('requires HEAD to be on origin/main', async () => {
    gitMocks.isOnRemoteBranch.mockResolvedValue(false);

    await run(['node', 'dotpipeline', 'tag', '1.0.0']);

    expect(gitMocks.validateGitState).toHaveBeenCalledWith(
      expect.objectContaining({ requireMain: true }),
    );
    expect(gitMocks.isOnRemoteBranch).toHaveBeenCalledWith('abc123', 'main', false);
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(gitCallsFor('push')).toEqual([]);
  });

  it('refuses when the bare version tag already exists', async () => {
    gitMocks.executeGitCommand.mockImplementation(async (args) =>
      args[0] === 'tag' && args[1] === '-l' ? '1.0.0\n' : '',
    );

    await run(['node', 'dotpipeline', 'tag', '1.0.0']);

    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(gitCallsFor('tag')).toEqual([['tag', '-l', 'v1.0.0', '1.0.0']]);
    expect(gitCallsFor('push')).toEqual([]);
  });

  it('rejects build metadata before touching git', async () => {
    await run(['node', 'dotpipeline', 'tag', '1.0.0+build']);

    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(gitMocks.validateGitState).not.toHaveBeenCalled();
    expect(gitMocks.executeGitCommand).not.toHaveBeenCalled();
  });
});
