import chalk from 'chalk';
import { describeError } from '../../core/error-message.js';
import { AZURE_DEVOPS_RESOURCE_ID } from '../../core/configuration-manager.js';
import { readEnv, isAzureDevOpsPipeline } from '../../config/env.js';
import { AuthError } from '../../errors.js';
import { assertValidTenantId, isGuid } from '../../config/validation.js';
import { parseAzAccountShow, parseAzAccessToken } from '../schemas.js';
import type { AzureContext } from './context.js';
import type { CommandExecutor } from '../../core/command-executor.js';
import type { Logger } from '../../core/logger.js';

/**
 * Acquire an Azure DevOps access token.
 *
 * In a pipeline, uses `$AZURE_DEVOPS_TOKEN`. Otherwise asks the Azure CLI for
 * a token for the configured tenant. The active account and subscription are
 * left alone: `--tenant` is enough when the user is signed in to that tenant
 * at all. Only when they aren't does it run `az login --tenant`, and then it
 * switches back to the subscription that was active before.
 */
export async function getAzureDevOpsToken(ctx: AzureContext): Promise<string> {
  const { logger, commandExecutor, config } = ctx;
  try {
    const pipelineToken = readEnv().AZURE_DEVOPS_TOKEN;
    if (pipelineToken && isAzureDevOpsPipeline()) {
      logger.verboseLog('Using Azure DevOps pipeline token for authentication');
      return pipelineToken;
    }

    const { tenantId } = config.azureDevOps || {};

    if (!tenantId) {
      throw new Error(
        'Azure AD tenant ID is required in pr-signoff.json configuration (azureDevOps.tenantId).',
      );
    }
    // Config validation already checks this; repeat it because the value is
    // passed to `az` as an argument.
    assertValidTenantId(tenantId, 'azureDevOps.tenantId');

    let tokenResult: string;
    try {
      tokenResult = await requestAccessToken(commandExecutor, tenantId);
    } catch (error: unknown) {
      if (!needsAzLogin(error)) {
        throw new AuthError(`Failed to get Azure DevOps token: ${describeError(error)}`, {
          cause: error,
        });
      }
      logger.verboseLog('Not signed in to the configured tenant; logging in');
      await loginKeepingActiveSubscription(commandExecutor, logger, tenantId);
      try {
        tokenResult = await requestAccessToken(commandExecutor, tenantId);
      } catch (retryError: unknown) {
        throw new AuthError(`Failed to get Azure DevOps token: ${describeError(retryError)}`, {
          cause: retryError,
        });
      }
    }
    // The output holds the token. A JSON/schema error message can quote part
    // of its input, so don't let one become the error text or its cause.
    try {
      return parseAzAccessToken(JSON.parse(tokenResult)).accessToken;
    } catch {
      throw new AuthError(
        'Failed to get Azure DevOps token: `az account get-access-token` returned unexpected output',
      );
    }
  } catch (error: unknown) {
    // Re-throw AuthError as-is; wrap anything else (e.g. missing tenantId).
    if (error instanceof AuthError) throw error;
    throw new AuthError(`Failed to get Azure DevOps token: ${describeError(error)}`, {
      cause: error,
    });
  }
}

function requestAccessToken(commandExecutor: CommandExecutor, tenantId: string): Promise<string> {
  return commandExecutor.executeCommand(
    'az',
    ['account', 'get-access-token', '--resource', AZURE_DEVOPS_RESOURCE_ID, '--tenant', tenantId],
    { sensitive: true },
  );
}

/**
 * Whether a failed `az account get-access-token` means the user has to sign
 * in: not logged in at all ("Please run 'az login'"), not signed in to the
 * tenant, or the tenant requires interaction such as MFA (an `AADSTS` error,
 * which `az` reports together with an `az login` hint). Anything else, such as
 * `az` not being installed, is not fixed by logging in.
 */
function needsAzLogin(error: unknown): boolean {
  const stderr = (error as { stderr?: unknown } | null)?.stderr;
  const text = `${describeError(error)}\n${typeof stderr === 'string' ? stderr : ''}`;
  return /az login|AADSTS\d+|interaction[_ ]required|invalid_grant/i.test(text);
}

/**
 * Run `az login --tenant`, which also changes the Azure CLI's active
 * subscription for every later `az` command, then switch back to the
 * subscription that was active before. Restoring is best effort.
 */
async function loginKeepingActiveSubscription(
  commandExecutor: CommandExecutor,
  logger: Logger,
  tenantId: string,
): Promise<void> {
  const previousSubscriptionId = await getActiveSubscriptionId(commandExecutor);

  console.log(chalk.yellow('\nNot signed in to the configured Azure tenant.'));
  console.log(chalk.cyan('Starting interactive login. Please follow the browser prompts...\n'));
  try {
    await commandExecutor.executeCommand(
      'az',
      ['login', '--tenant', tenantId, '--allow-no-subscriptions'],
      { sensitive: true },
    );
    console.log(chalk.green('\n✓ Successfully logged in to Azure\n'));
  } catch (error: unknown) {
    console.log(chalk.red('\n✗ Failed to log in to Azure\n'));
    throw new AuthError(`Azure login failed: ${describeError(error)}`, { cause: error });
  } finally {
    if (previousSubscriptionId) {
      await restoreSubscription(commandExecutor, logger, previousSubscriptionId);
    }
  }
}

/** The active subscription id, or null when `az` isn't logged in. */
async function getActiveSubscriptionId(commandExecutor: CommandExecutor): Promise<string | null> {
  try {
    const accountInfo = await commandExecutor.executeCommand('az', ['account', 'show'], {
      sensitive: true,
    });
    const { subscriptionId } = parseAzAccountShow(JSON.parse(accountInfo));
    // Passed back to `az` as an argument, so only accept a GUID.
    return isGuid(subscriptionId) ? subscriptionId : null;
  } catch {
    return null;
  }
}

async function restoreSubscription(
  commandExecutor: CommandExecutor,
  logger: Logger,
  subscriptionId: string,
): Promise<void> {
  try {
    await commandExecutor.executeCommand(
      'az',
      ['account', 'set', '--subscription', subscriptionId],
      { sensitive: true },
    );
  } catch {
    logger.warning(
      `Could not switch the Azure CLI back to the subscription that was active before login. Run \`az account set --subscription ${subscriptionId}\` to restore it.`,
    );
  }
}
