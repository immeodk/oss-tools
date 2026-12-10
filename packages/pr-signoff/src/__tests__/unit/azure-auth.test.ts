import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { getAzureDevOpsToken } from '../../lib/azure/operations/auth.js';
import { AuthError } from '../../lib/errors.js';
import { AZURE_DEVOPS_RESOURCE_ID } from '../../lib/core/configuration-manager.js';
import type { AzureContext } from '../../lib/azure/operations/context.js';
import type { CommandExecutor } from '../../lib/core/command-executor.js';
import type { Logger } from '../../lib/core/logger.js';

const TENANT = '11111111-2222-3333-4444-555555555555';
const OTHER_TENANT = '99999999-8888-7777-6666-555555555555';
const PREVIOUS_SUBSCRIPTION = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

const TOKEN_ARGS = [
  'account',
  'get-access-token',
  '--resource',
  AZURE_DEVOPS_RESOURCE_ID,
  '--tenant',
  TENANT,
];

/** An execa-style failure: the message and stderr carry az's error text. */
function azError(stderr: string): Error {
  return Object.assign(new Error(`Command failed with exit code 1: az\n\n${stderr}`), {
    exitCode: 1,
    stderr,
  });
}

const NOT_SIGNED_IN_TO_TENANT = azError(
  `ERROR: AADSTS50076: Due to a configuration change made by your administrator, you must use multi-factor authentication. Run the command below to authenticate interactively; additionally refresh your token: az login --tenant "${TENANT}"`,
);
const NOT_LOGGED_IN = azError("ERROR: Please run 'az login' to setup account.");

type AzHandler = (args: string[]) => Promise<string>;

function makeContext(handler: AzHandler) {
  const executeCommand = vi.fn((_command: string, args: string[]) => handler(args));
  const logger: Logger = {
    isVerbose: false,
    streamOutput: false,
    verboseLog: vi.fn(),
    info: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
  };
  const commandExecutor = {
    logger,
    streamOutput: false,
    executeCommand,
    executeCommands: vi.fn(),
  } as unknown as CommandExecutor;
  const ctx: AzureContext = {
    organization: 'org',
    project: 'proj',
    config: {
      azureDevOps: { organization: 'org', project: 'proj', tenantId: TENANT },
      signoff: { commands: ['npm test'] },
    } as AzureContext['config'],
    logger,
    commandExecutor,
    verbose: false,
  };
  return { ctx, executeCommand, logger };
}

const isTokenRequest = (args: string[]) => args.includes('get-access-token');
const isLogin = (args: string[]) => args[0] === 'login';
const isShow = (args: string[]) => args[0] === 'account' && args[1] === 'show';
const isSet = (args: string[]) => args[0] === 'account' && args[1] === 'set';

function calls(executeCommand: ReturnType<typeof vi.fn>): string[][] {
  return executeCommand.mock.calls.map((call) => call[1] as string[]);
}

describe('getAzureDevOpsToken', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    for (const k of ['TF_BUILD', 'BUILD_REASON', 'AZURE_DEVOPS_TOKEN']) delete process.env[k];
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  test('gets the token for the configured tenant without checking or changing the active account', async () => {
    // The active account is in another tenant, but the user is also signed in
    // to the configured one, so `--tenant` is enough.
    const { ctx, executeCommand } = makeContext(async (args) => {
      if (isShow(args))
        return JSON.stringify({ id: PREVIOUS_SUBSCRIPTION, tenantId: OTHER_TENANT });
      if (isTokenRequest(args)) return '{"accessToken":"az-token"}';
      throw new Error(`unexpected az ${args.join(' ')}`);
    });

    await expect(getAzureDevOpsToken(ctx)).resolves.toBe('az-token');

    expect(calls(executeCommand)).toEqual([TOKEN_ARGS]);
    expect(executeCommand).toHaveBeenCalledWith('az', TOKEN_ARGS, { sensitive: true });
  });

  test('logs in to the tenant, restores the previous subscription and retries when not signed in to the tenant', async () => {
    let loggedIn = false;
    const { ctx, executeCommand, logger } = makeContext(async (args) => {
      if (isTokenRequest(args)) {
        if (!loggedIn) throw NOT_SIGNED_IN_TO_TENANT;
        return '{"accessToken":"second-token"}';
      }
      if (isShow(args))
        return JSON.stringify({ id: PREVIOUS_SUBSCRIPTION, tenantId: OTHER_TENANT });
      if (isLogin(args)) {
        loggedIn = true;
        return '[]';
      }
      if (isSet(args)) return '';
      throw new Error(`unexpected az ${args.join(' ')}`);
    });

    await expect(getAzureDevOpsToken(ctx)).resolves.toBe('second-token');

    expect(calls(executeCommand)).toEqual([
      TOKEN_ARGS,
      ['account', 'show'],
      ['login', '--tenant', TENANT, '--allow-no-subscriptions'],
      ['account', 'set', '--subscription', PREVIOUS_SUBSCRIPTION],
      TOKEN_ARGS,
    ]);
    for (const call of executeCommand.mock.calls) {
      expect(call[0]).toBe('az');
      expect(call[2]).toEqual({ sensitive: true });
    }
    expect(logger.warning).not.toHaveBeenCalled();
  });

  test('logs in without restoring anything when az is not logged in at all', async () => {
    let loggedIn = false;
    const { ctx, executeCommand } = makeContext(async (args) => {
      if (isTokenRequest(args)) {
        if (!loggedIn) throw NOT_LOGGED_IN;
        return '{"accessToken":"fresh-token"}';
      }
      if (isShow(args)) throw NOT_LOGGED_IN;
      if (isLogin(args)) {
        loggedIn = true;
        return '[]';
      }
      throw new Error(`unexpected az ${args.join(' ')}`);
    });

    await expect(getAzureDevOpsToken(ctx)).resolves.toBe('fresh-token');

    const made = calls(executeCommand);
    expect(made.some(isLogin)).toBe(true);
    expect(made.some(isSet)).toBe(false);
  });

  test('only warns when the previous subscription cannot be restored', async () => {
    let loggedIn = false;
    const { ctx, executeCommand, logger } = makeContext(async (args) => {
      if (isTokenRequest(args)) {
        if (!loggedIn) throw NOT_SIGNED_IN_TO_TENANT;
        return '{"accessToken":"second-token"}';
      }
      if (isShow(args))
        return JSON.stringify({ id: PREVIOUS_SUBSCRIPTION, tenantId: OTHER_TENANT });
      if (isLogin(args)) {
        loggedIn = true;
        return '[]';
      }
      if (isSet(args)) throw azError('ERROR: The subscription could not be found.');
      throw new Error(`unexpected az ${args.join(' ')}`);
    });

    await expect(getAzureDevOpsToken(ctx)).resolves.toBe('second-token');

    expect(calls(executeCommand).some(isSet)).toBe(true);
    expect(logger.warning).toHaveBeenCalledTimes(1);
    expect(vi.mocked(logger.warning).mock.calls[0][0]).toContain(
      `az account set --subscription ${PREVIOUS_SUBSCRIPTION}`,
    );
  });

  test('restores the previous subscription even when az login fails', async () => {
    const { ctx, executeCommand } = makeContext(async (args) => {
      if (isTokenRequest(args)) throw NOT_SIGNED_IN_TO_TENANT;
      if (isShow(args))
        return JSON.stringify({ id: PREVIOUS_SUBSCRIPTION, tenantId: OTHER_TENANT });
      if (isLogin(args)) throw azError('ERROR: login cancelled');
      if (isSet(args)) return '';
      throw new Error(`unexpected az ${args.join(' ')}`);
    });

    await expect(getAzureDevOpsToken(ctx)).rejects.toThrow(/Azure login failed/);
    expect(calls(executeCommand)).toContainEqual([
      'account',
      'set',
      '--subscription',
      PREVIOUS_SUBSCRIPTION,
    ]);
    expect(calls(executeCommand).filter(isTokenRequest)).toHaveLength(1);
  });

  test('throws AuthError without token text when the second token request fails', async () => {
    let loggedIn = false;
    const { ctx } = makeContext(async (args) => {
      if (isTokenRequest(args)) {
        if (!loggedIn) throw NOT_SIGNED_IN_TO_TENANT;
        // Unparseable output that contains a token-like value.
        return '{"accessToken": "leaky-secret-token"';
      }
      if (isShow(args))
        return JSON.stringify({ id: PREVIOUS_SUBSCRIPTION, tenantId: OTHER_TENANT });
      if (isLogin(args)) {
        loggedIn = true;
        return '[]';
      }
      if (isSet(args)) return '';
      throw new Error(`unexpected az ${args.join(' ')}`);
    });

    const error = await getAzureDevOpsToken(ctx).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AuthError);
    expect((error as AuthError).message).not.toContain('leaky-secret-token');
    expect(String((error as AuthError).cause ?? '')).not.toContain('leaky-secret-token');
  });

  test('throws AuthError when the token request still fails after logging in', async () => {
    const { ctx, executeCommand } = makeContext(async (args) => {
      if (isTokenRequest(args)) throw NOT_SIGNED_IN_TO_TENANT;
      if (isShow(args))
        return JSON.stringify({ id: PREVIOUS_SUBSCRIPTION, tenantId: OTHER_TENANT });
      if (isLogin(args)) return '[]';
      if (isSet(args)) return '';
      throw new Error(`unexpected az ${args.join(' ')}`);
    });

    await expect(getAzureDevOpsToken(ctx)).rejects.toBeInstanceOf(AuthError);
    expect(calls(executeCommand).filter(isTokenRequest)).toHaveLength(2);
    expect(calls(executeCommand).filter(isLogin)).toHaveLength(1);
  });

  test('does not log in when the token request fails for another reason', async () => {
    const { ctx, executeCommand } = makeContext(async (args) => {
      if (isTokenRequest(args)) throw new Error('spawn az ENOENT');
      throw new Error(`unexpected az ${args.join(' ')}`);
    });

    await expect(getAzureDevOpsToken(ctx)).rejects.toBeInstanceOf(AuthError);
    expect(calls(executeCommand)).toEqual([TOKEN_ARGS]);
  });

  test('uses AZURE_DEVOPS_TOKEN in an Azure DevOps pipeline without calling az', async () => {
    process.env.TF_BUILD = 'True';
    process.env.AZURE_DEVOPS_TOKEN = 'pipeline-token';
    const { ctx, executeCommand } = makeContext(async () => {
      throw new Error('az should not run');
    });

    await expect(getAzureDevOpsToken(ctx)).resolves.toBe('pipeline-token');
    expect(executeCommand).not.toHaveBeenCalled();
  });

  test('ignores AZURE_DEVOPS_TOKEN outside a pipeline', async () => {
    process.env.AZURE_DEVOPS_TOKEN = 'pipeline-token';
    const { ctx } = makeContext(async (args) => {
      if (isTokenRequest(args)) return '{"accessToken":"az-token"}';
      throw new Error(`unexpected az ${args.join(' ')}`);
    });

    await expect(getAzureDevOpsToken(ctx)).resolves.toBe('az-token');
  });
});
