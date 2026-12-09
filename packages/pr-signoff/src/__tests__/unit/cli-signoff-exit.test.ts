import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { HttpError } from '../../lib/errors.js';

/**
 * Drives the real `signoff` command action in src/index.ts and checks the
 * process exit code and what is printed, without --verbose.
 */

const spinner = {
  start: vi.fn(),
  succeed: vi.fn(),
  fail: vi.fn(),
  warn: vi.fn(),
  info: vi.fn(),
  stop: vi.fn(),
};
for (const fn of Object.values(spinner)) fn.mockReturnValue(spinner);

vi.mock('ora', () => ({ default: vi.fn(() => spinner) }));
vi.mock('../../lib/core/header.js', () => ({ showHeader: vi.fn() }));
vi.mock('../../lib/config/config.js', () => ({
  loadGlobalConfig: vi.fn(() => ({
    azureDevOps: { organization: 'org', project: 'proj' },
    signoff: { commands: ['npm test'] },
  })),
}));

const execute = vi.fn();
const createSignoffOrchestrator = vi.fn((_config: unknown, _options: unknown) => ({ execute }));
vi.mock('../../signoff-orchestrator.js', () => ({
  createSignoffOrchestrator: (config: unknown, options: unknown) =>
    createSignoffOrchestrator(config, options),
}));

async function runCli(args: string[]): Promise<number | undefined> {
  const originalArgv = process.argv;
  let exitCode: number | undefined;
  const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    exitCode = code ?? 0;
    return undefined as never;
  }) as any);
  process.argv = ['node', 'pr-signoff', ...args];
  try {
    vi.resetModules();
    await import('../../index.js');
    // Let the async commander action settle.
    await vi.waitFor(() => {
      expect(execute).toHaveBeenCalled();
    });
    await new Promise((r) => setTimeout(r, 10));
  } finally {
    process.argv = originalArgv;
    exitSpy.mockRestore();
  }
  return exitCode;
}

describe('pr-signoff signoff exit code', () => {
  let logSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    for (const fn of Object.values(spinner)) fn.mockReturnValue(spinner);
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    logSpy.mockRestore();
  });

  test('exits 1 and prints status + body (no --verbose) when the PR status POST fails', async () => {
    execute.mockRejectedValue(
      new Error('Signoff commands passed, but the pull request status could not be posted.', {
        cause: new HttpError(
          'POST https://dev.azure.com/x → 403 Forbidden: {"message":"TF401027"}',
          403,
          'https://dev.azure.com/x',
          'POST',
          '{"message":"TF401027"}',
        ),
      }),
    );

    const code = await runCli(['signoff']);

    expect(code).toBe(1);
    const printed = spinner.fail.mock.calls.map((c) => String(c[0])).join('\n');
    expect(printed).toMatch(/403/);
    expect(printed).toMatch(/TF401027/);
  });

  test('exits 0 on a full signoff', async () => {
    execute.mockResolvedValue({
      organization: 'org',
      project: 'proj',
      prId: 42,
      message: 'Verified by Pipeline',
      commitHash: 'abc',
      prStatusCreated: true,
      commitStatusCreated: false,
      type: 'full-signoff',
    });

    const code = await runCli(['signoff']);

    expect(code).toBeUndefined();
  });

  test('--allow-pr-status-failure is passed to the orchestrator and a lenient result exits 0 with a warning', async () => {
    execute.mockResolvedValue({
      organization: 'org',
      project: 'proj',
      prId: 42,
      message: 'Verified by Pipeline',
      commitHash: 'abc',
      prStatusCreated: false,
      commitStatusCreated: false,
      type: 'commit-only',
    });

    const code = await runCli(['signoff', '--allow-pr-status-failure']);

    expect(code).toBeUndefined();
    expect(createSignoffOrchestrator).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ allowPrStatusFailure: true }),
    );
    const printed = logSpy.mock.calls.map((c) => String(c[0])).join('\n');
    expect(printed).toMatch(/no status was posted/i);
    expect(printed).not.toMatch(/Commit status check created/);
  });
});
