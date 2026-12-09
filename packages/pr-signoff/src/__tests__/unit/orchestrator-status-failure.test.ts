import { describe, test, expect, beforeEach, vi } from 'vitest';
import { createSignoffOrchestrator } from '../../signoff-orchestrator.js';
import { formatErrorForCli } from '../../lib/core/error-message.js';
import { HttpError } from '../../lib/errors.js';
import { createMockConfig } from '../helpers/mocks.js';
import type { PlatformAdapter } from '../../lib/platform/platform-adapter.js';

/**
 * Signoff must fail (reject → CLI exit 1) when the status the branch policy
 * needs cannot be posted. Previously the PR-status error was swallowed into a
 * verbose-only log and the run exited 0 with nothing posted.
 */

vi.mock('execa');
vi.mock('@immeodk/git-utils');
vi.mock('../../lib/core/command-executor.js', () => ({
  createCommandExecutor: vi.fn(() => ({ executeCommands: vi.fn().mockResolvedValue(undefined) })),
}));
vi.mock('../../lib/core/git-operations.js', () => ({
  createGitOperations: vi.fn(() => ({
    validateGitState: vi.fn().mockResolvedValue(undefined),
    validateBranchAgainstDefault: vi.fn().mockResolvedValue(undefined),
    getGitUsername: vi.fn().mockResolvedValue('test-user'),
    getRepositoryName: vi.fn().mockResolvedValue('my-repo'),
    getCurrentCommit: vi.fn().mockResolvedValue('merge0000000000000000000000000000000000'),
  })),
}));

let adapter: PlatformAdapter & Record<string, any>;
vi.mock('../../lib/platform/create-platform-adapter.js', () => ({
  createPlatformAdapter: vi.fn(async () => adapter),
}));

const forbidden = () =>
  new HttpError(
    'POST https://dev.azure.com/org/proj/_apis/git/repositories/r/pullRequests/42/statuses → 403 Forbidden: {"message":"TF401027: You need the Git \'PullRequestContribute\' permission"}',
    403,
    'https://dev.azure.com/org/proj/_apis/git/repositories/r/pullRequests/42/statuses',
    'POST',
    '{"message":"TF401027: You need the Git \'PullRequestContribute\' permission"}',
  );

function makeAdapter(overrides: Partial<PlatformAdapter> = {}): PlatformAdapter {
  return {
    logger: { verboseLog: vi.fn(), error: vi.fn() } as any,
    hasSeparateCommitStatus: true,
    isRunningInCi: () => false,
    getCiSourceCommit: () => undefined,
    getToken: vi.fn().mockResolvedValue('tok'),
    getRepositoryInfo: vi.fn().mockResolvedValue({ id: 'r', name: 'my-repo' }),
    findPullRequestId: vi.fn().mockResolvedValue(42),
    getPrDetails: vi.fn(),
    getStatusChecks: vi.fn(),
    createCommitStatusCheck: vi.fn().mockResolvedValue({ ok: true } as Response),
    createPrStatusCheck: vi.fn().mockRejectedValue(forbidden()),
    getPrChanges: vi.fn(),
    createPullRequest: vi.fn(),
    updatePullRequestLabels: vi.fn(),
    getPullRequestLabels: vi.fn(),
    ...overrides,
  } as PlatformAdapter;
}

const spinner = () => ({
  start: vi.fn(),
  succeed: vi.fn(),
  warn: vi.fn(),
  info: vi.fn(),
  fail: vi.fn(),
  stop: vi.fn(),
});

async function captureRejection(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error('expected execute() to reject');
}

describe('signoff when posting the PR status fails', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('in CI: rejects, and the CLI-formatted error carries HTTP status, body and a permission hint', async () => {
    adapter = makeAdapter({ isRunningInCi: () => true });
    const s = spinner();

    const error = await captureRejection(
      createSignoffOrchestrator(createMockConfig() as any).execute(s as any),
    );
    const printed = formatErrorForCli(error);

    expect(printed).toMatch(/403/);
    expect(printed).toMatch(/PullRequestContribute/);
    expect(printed).toMatch(/Contribute to pull requests/);
    expect(printed).toMatch(/Build Service/);
    // Nothing was posted in CI, so the message must not claim a commit status exists.
    expect(printed).not.toMatch(/commit status (was )?created/i);
    expect(adapter.createCommitStatusCheck).not.toHaveBeenCalled();
    expect(s.succeed).not.toHaveBeenCalledWith('Status checks created successfully');
  });

  test('locally on Azure DevOps: rejects with a message that the commit status exists but the PR status policy is not satisfied', async () => {
    adapter = makeAdapter({ isRunningInCi: () => false });

    const error = await captureRejection(
      createSignoffOrchestrator(createMockConfig() as any).execute(spinner() as any),
    );
    const printed = formatErrorForCli(error);

    expect(adapter.createCommitStatusCheck).toHaveBeenCalledTimes(1);
    expect(printed).toMatch(/commit status .*was created/i);
    expect(printed).toMatch(/status policy .*not satisfied/i);
    expect(printed).toMatch(/403/);
  });

  test('on GitHub (no separate commit status): rejects with a hint about statuses: write', async () => {
    adapter = makeAdapter({
      isRunningInCi: () => true,
      hasSeparateCommitStatus: false,
      createPrStatusCheck: vi
        .fn()
        .mockRejectedValue(
          new HttpError(
            'POST https://api.github.com/repos/o/r/statuses/sha → 403 Forbidden: {"message":"Resource not accessible by integration"}',
            403,
            'https://api.github.com/repos/o/r/statuses/sha',
            'POST',
            '{"message":"Resource not accessible by integration"}',
          ),
        ),
    });
    const config: any = { github: { owner: 'o', repo: 'r' }, signoff: { commands: [] } };

    const error = await captureRejection(
      createSignoffOrchestrator(config).execute(spinner() as any),
    );
    const printed = formatErrorForCli(error);

    expect(printed).toMatch(/Resource not accessible by integration/);
    expect(printed).toMatch(/statuses: write/);
  });

  test('allowPrStatusFailure opts back into the lenient behaviour, and the result is truthful', async () => {
    adapter = makeAdapter({ isRunningInCi: () => true });
    const s = spinner();

    const result = await createSignoffOrchestrator(createMockConfig() as any, {
      allowPrStatusFailure: true,
    }).execute(s as any);

    expect(result.prStatusCreated).toBe(false);
    // In CI no commit status is created, so the result must not claim one.
    expect(result.commitStatusCreated).toBe(false);
    expect(result.type).toBe('commit-only');
    expect(s.warn).toHaveBeenCalled();
  });

  test('allowPrStatusFailure locally on Azure DevOps reports the commit status that was created', async () => {
    adapter = makeAdapter({ isRunningInCi: () => false });

    const result = await createSignoffOrchestrator(createMockConfig() as any, {
      allowPrStatusFailure: true,
    }).execute(spinner() as any);

    expect(result.prStatusCreated).toBe(false);
    expect(result.commitStatusCreated).toBe(true);
  });

  test('success: commitStatusCreated reflects whether a commit status was actually posted', async () => {
    adapter = makeAdapter({
      isRunningInCi: () => true,
      createPrStatusCheck: vi.fn().mockResolvedValue({ ok: true } as Response),
    });

    const result = await createSignoffOrchestrator(createMockConfig() as any).execute(
      spinner() as any,
    );

    expect(result.type).toBe('full-signoff');
    expect(result.prStatusCreated).toBe(true);
    expect(result.commitStatusCreated).toBe(false);
  });
});

describe('which commit the status is attached to', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('in CI, uses the PR source commit from the platform instead of HEAD (the merge commit)', async () => {
    const createPrStatusCheck = vi.fn().mockResolvedValue({ ok: true } as Response);
    adapter = makeAdapter({
      isRunningInCi: () => true,
      getCiSourceCommit: () => 'source1111111111111111111111111111111111',
      createPrStatusCheck,
    });

    const result = await createSignoffOrchestrator(createMockConfig() as any).execute(
      spinner() as any,
    );

    expect(createPrStatusCheck).toHaveBeenCalledWith(
      'tok',
      expect.anything(),
      42,
      expect.any(String),
      'source1111111111111111111111111111111111',
      expect.any(String),
    );
    expect(result.commitHash).toBe('source1111111111111111111111111111111111');
  });

  test('locally, uses HEAD even if CI variables happen to be set', async () => {
    const createPrStatusCheck = vi.fn().mockResolvedValue({ ok: true } as Response);
    adapter = makeAdapter({
      isRunningInCi: () => false,
      getCiSourceCommit: () => 'source1111111111111111111111111111111111',
      createPrStatusCheck,
    });

    await createSignoffOrchestrator(createMockConfig() as any).execute(spinner() as any);

    expect(createPrStatusCheck.mock.calls[0]![4]).toBe('merge0000000000000000000000000000000000');
  });
});
