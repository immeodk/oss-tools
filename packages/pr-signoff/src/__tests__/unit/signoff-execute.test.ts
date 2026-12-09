import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createSignoffOrchestrator } from '../../signoff-orchestrator.js';
import { HttpError, SignoffError } from '../../lib/errors.js';

const HEAD = 'a'.repeat(40);
const PR_HEAD = 'b'.repeat(40);
const BASE = 'c'.repeat(40);
const OTHER = 'd'.repeat(40);

const mocks = vi.hoisted(() => ({
  adapter: {} as Record<string, unknown>,
  gitOps: {} as Record<string, unknown>,
  executeCommands: vi.fn(),
}));

vi.mock('execa');
vi.mock('@immeodk/git-utils');
vi.mock('../../lib/platform/create-platform-adapter.js', () => ({
  createPlatformAdapter: vi.fn(async () => mocks.adapter),
}));
vi.mock('../../lib/core/git-operations.js', () => ({
  createGitOperations: vi.fn(() => mocks.gitOps),
}));
vi.mock('../../lib/core/command-executor.js', () => ({
  createCommandExecutor: vi.fn(() => ({
    logger: { isVerbose: false, verboseLog: vi.fn(), error: vi.fn() },
    streamOutput: false,
    executeCommand: vi.fn(),
    executeCommands: mocks.executeCommands,
  })),
}));

function spinner() {
  return {
    start: vi.fn(),
    succeed: vi.fn(),
    fail: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    stop: vi.fn(),
  };
}

const githubConfig: any = {
  github: { owner: 'o', repo: 'r' },
  signoff: { commands: ['npm test'] },
};

const azureConfig: any = {
  azureDevOps: { organization: 'org', project: 'proj' },
  signoff: { commands: ['npm test'] },
};

function httpError(status: number, body: string): HttpError {
  const url = 'https://example.test/statuses';
  return new HttpError(`POST ${url} → ${status}: ${body}`, status, url, 'POST', body);
}

function setup(options: { ci?: boolean; separateCommitStatus?: boolean; heads?: string[] }) {
  const heads = options.heads ?? [HEAD, HEAD];
  const getCurrentCommit = vi.fn();
  for (const sha of heads) getCurrentCommit.mockResolvedValueOnce(sha);

  mocks.gitOps = {
    validateGitState: vi.fn().mockResolvedValue(undefined),
    validateBranchAgainstDefault: vi.fn().mockResolvedValue(undefined),
    getGitUsername: vi.fn().mockResolvedValue('dev'),
    getRepositoryName: vi.fn().mockResolvedValue('r'),
    getCurrentCommit,
    getCommitParents: vi.fn().mockResolvedValue([]),
    isTrackedTreeClean: vi.fn().mockResolvedValue(true),
  };
  mocks.adapter = {
    hasSeparateCommitStatus: options.separateCommitStatus ?? false,
    isRunningInCi: () => options.ci ?? false,
    getToken: vi.fn().mockResolvedValue('tok'),
    getRepositoryInfo: vi.fn().mockResolvedValue({ id: 'repo-id', name: 'r' }),
    findPullRequestId: vi.fn().mockResolvedValue(7),
    createCommitStatusCheck: vi.fn().mockResolvedValue({}),
    createPrStatusCheck: vi.fn().mockResolvedValue({}),
  };
  mocks.executeCommands.mockResolvedValue(undefined);
}

function postedCommit(): string | undefined {
  const call = vi.mocked(mocks.adapter.createPrStatusCheck as ReturnType<typeof vi.fn>).mock
    .calls[0];
  return call?.[4] as string | undefined;
}

describe('orchestrator.execute — binding the status to the validated commit', () => {
  let tempDir: string;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.stubEnv('GITHUB_ACTIONS', undefined);
    vi.stubEnv('GITHUB_EVENT_PATH', undefined);
    vi.stubEnv('TF_BUILD', undefined);
    vi.stubEnv('BUILD_REASON', undefined);
    vi.stubEnv('SYSTEM_PULLREQUEST_SOURCECOMMITID', undefined);
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-signoff-test-'));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  function githubActionsEvent(payload: unknown): void {
    const eventPath = path.join(tempDir, 'event.json');
    fs.writeFileSync(eventPath, JSON.stringify(payload));
    vi.stubEnv('GITHUB_ACTIONS', 'true');
    vi.stubEnv('GITHUB_EVENT_PATH', eventPath);
  }

  test('reads HEAD before the commands run and posts to it', async () => {
    setup({});
    const result = await createSignoffOrchestrator(githubConfig).execute(spinner());

    expect(postedCommit()).toBe(HEAD);
    expect(result.commitHash).toBe(HEAD);
    const getCurrentCommit = mocks.gitOps.getCurrentCommit as ReturnType<typeof vi.fn>;
    expect(getCurrentCommit.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.executeCommands.mock.invocationCallOrder[0]!,
    );
  });

  test('fails without posting when HEAD moved while the commands ran', async () => {
    setup({ heads: [HEAD, OTHER] });
    await expect(createSignoffOrchestrator(githubConfig).execute(spinner())).rejects.toThrow(
      /HEAD moved/,
    );
    expect(mocks.adapter.createPrStatusCheck).not.toHaveBeenCalled();
  });

  test('fails without posting when the commands modified tracked files', async () => {
    setup({});
    mocks.gitOps.isTrackedTreeClean = vi.fn().mockResolvedValue(false);
    await expect(createSignoffOrchestrator(githubConfig).execute(spinner())).rejects.toBeInstanceOf(
      SignoffError,
    );
    expect(mocks.adapter.createPrStatusCheck).not.toHaveBeenCalled();
  });

  test('GitHub Actions: posts to pull_request.head.sha when HEAD is its merge commit', async () => {
    setup({ ci: true });
    mocks.gitOps.getCommitParents = vi.fn().mockResolvedValue([BASE, PR_HEAD]);
    githubActionsEvent({ pull_request: { head: { sha: PR_HEAD } } });

    await createSignoffOrchestrator(githubConfig).execute(spinner());

    expect(mocks.gitOps.getCommitParents).toHaveBeenCalledWith(HEAD);
    expect(postedCommit()).toBe(PR_HEAD);
  });

  test('GitHub Actions: posts to HEAD when HEAD is pull_request.head.sha', async () => {
    setup({ ci: true, heads: [PR_HEAD, PR_HEAD] });
    githubActionsEvent({ pull_request: { head: { sha: PR_HEAD } } });

    await createSignoffOrchestrator(githubConfig).execute(spinner());

    expect(postedCommit()).toBe(PR_HEAD);
  });

  test('GitHub Actions: refuses before running commands when HEAD is unrelated to the PR head', async () => {
    setup({ ci: true });
    mocks.gitOps.getCommitParents = vi.fn().mockResolvedValue([BASE]);
    githubActionsEvent({ pull_request: { head: { sha: PR_HEAD } } });

    await expect(createSignoffOrchestrator(githubConfig).execute(spinner())).rejects.toThrow(
      /neither the pull request head/,
    );
    expect(mocks.executeCommands).not.toHaveBeenCalled();
    expect(mocks.adapter.createPrStatusCheck).not.toHaveBeenCalled();
  });

  test('GitHub Actions: a non-PR event payload falls back to HEAD', async () => {
    setup({ ci: true });
    githubActionsEvent({ ref: 'refs/heads/main' });

    await createSignoffOrchestrator(githubConfig).execute(spinner());

    expect(postedCommit()).toBe(HEAD);
  });

  test('Azure DevOps PR build: posts to SYSTEM_PULLREQUEST_SOURCECOMMITID for a merge commit', async () => {
    setup({ ci: true });
    mocks.gitOps.getCommitParents = vi.fn().mockResolvedValue([BASE, PR_HEAD]);
    vi.stubEnv('TF_BUILD', 'True');
    vi.stubEnv('SYSTEM_PULLREQUEST_SOURCECOMMITID', PR_HEAD);

    await createSignoffOrchestrator(githubConfig).execute(spinner());

    expect(postedCommit()).toBe(PR_HEAD);
  });
});

describe('orchestrator.execute — failing to post the PR status', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.stubEnv('GITHUB_ACTIONS', undefined);
    vi.stubEnv('TF_BUILD', undefined);
    vi.stubEnv('BUILD_REASON', undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  test('rejects with "No status was posted" when the only status POST fails (e.g. fork 403)', async () => {
    setup({});
    mocks.adapter.createPrStatusCheck = vi.fn().mockRejectedValue(new Error('403 Forbidden'));

    const error = await createSignoffOrchestrator(githubConfig)
      .execute(spinner())
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(SignoffError);
    expect((error as Error).message).toMatch(/No status was posted for PR #7/);
    expect((error as Error).message).toMatch(/403 Forbidden/);
  });

  test('says the commit status was posted when only the PR status failed (Azure DevOps local)', async () => {
    setup({ separateCommitStatus: true });
    mocks.adapter.createPrStatusCheck = vi.fn().mockRejectedValue(new Error('boom'));

    const error = await createSignoffOrchestrator(githubConfig)
      .execute(spinner())
      .catch((e: unknown) => e);

    expect(mocks.adapter.createCommitStatusCheck).toHaveBeenCalled();
    expect(error).toBeInstanceOf(SignoffError);
    expect((error as Error).message).toMatch(/commit status was posted/);
    expect((error as Error).message).toMatch(/pull request status for PR #7 was not/);
  });

  test.each([401, 403])(
    'Azure DevOps %i: adds a hint about "Contribute to pull requests" for the Build Service',
    async (status) => {
      setup({ ci: true });
      // Shaped like the Azure adapter's error: the HttpError is wrapped, with its message inlined.
      const cause = httpError(status, '{"message":"TF401027"}');
      mocks.adapter.createPrStatusCheck = vi
        .fn()
        .mockRejectedValue(
          new Error(`Failed to create pull request status check: ${cause.message}`, { cause }),
        );

      const error = await createSignoffOrchestrator(azureConfig)
        .execute(spinner())
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(SignoffError);
      const message = (error as Error).message;
      expect(message).toMatch(/TF401027/);
      expect(message).toMatch(/Contribute to pull requests/);
      expect(message).toMatch(/Build Service/);
      expect(message).toMatch(/System\.AccessToken/);
    },
  );

  test('GitHub 403: adds a hint about statuses: write', async () => {
    setup({ ci: true });
    mocks.adapter.createPrStatusCheck = vi
      .fn()
      .mockRejectedValue(httpError(403, '{"message":"Resource not accessible by integration"}'));

    const error = await createSignoffOrchestrator(githubConfig)
      .execute(spinner())
      .catch((e: unknown) => e);

    const message = (error as Error).message;
    expect(message).toMatch(/Resource not accessible by integration/);
    expect(message).toMatch(/statuses: write/);
    // Fork PRs get a read-only GITHUB_TOKEN whatever the workflow asks for.
    expect(message).toMatch(/fork/i);
  });

  test('no permission hint for other failures', async () => {
    setup({ ci: true });
    mocks.adapter.createPrStatusCheck = vi.fn().mockRejectedValue(httpError(500, 'oops'));

    const error = await createSignoffOrchestrator(azureConfig)
      .execute(spinner())
      .catch((e: unknown) => e);

    expect((error as Error).message).toMatch(/500/);
    expect((error as Error).message).not.toMatch(/Hint:/);
  });

  test('reports commitStatusCreated accurately on success', async () => {
    setup({});
    const result = await createSignoffOrchestrator(githubConfig).execute(spinner());
    expect(result.prStatusCreated).toBe(true);
    expect(result.commitStatusCreated).toBe(false);
    expect(result.type).toBe('full-signoff');
  });
});
