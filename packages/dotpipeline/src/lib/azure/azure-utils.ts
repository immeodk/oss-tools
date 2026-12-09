import { verboseLog } from '../core/logging-utils.js';
import { executeCommand } from '../core/command-utils.js';
import type { Spinner } from '../../types/index.js';

/**
 * Azure account information
 */
interface AzureAccount {
  tenantId: string;
  id: string;
  name: string;
}

/**
 * Validate Azure login and ensure correct tenant
 */
export const validateAzureLogin = async (
  tenantId: string,
  spinner?: Spinner,
  isVerbose = false,
): Promise<void> => {
  verboseLog({ message: `Validating Azure login for tenant: ${tenantId}`, isVerbose });

  if (!tenantId) {
    throw new Error(
      'Azure AD tenant ID is required in the environment configuration file (tenantId).',
    );
  }

  let currentTenant: string | null;
  try {
    verboseLog({ message: 'Checking current Azure account', isVerbose });
    const accountInfo = await executeCommand({
      command: 'az',
      args: ['account', 'show'],
      isVerbose,
    });
    const account = JSON.parse(accountInfo) as AzureAccount;
    currentTenant = account.tenantId;
    verboseLog({
      message: 'Current Azure account info',
      isVerbose,
      data: {
        tenantId: account.tenantId,
        subscriptionId: account.id,
        subscriptionName: account.name,
      },
    });
  } catch {
    verboseLog({
      message: 'Not currently logged in to Azure or error getting account info',
      isVerbose,
    });
    currentTenant = null;
  }

  if (!currentTenant || currentTenant.toLowerCase() !== tenantId.toLowerCase()) {
    verboseLog({
      message: `Need to login - current tenant: ${currentTenant}, required: ${tenantId}`,
      isVerbose,
    });
    spinner?.warn?.('Not logged in to the correct Azure tenant');
    spinner?.info?.('Starting Azure login. Will fall back to device code if needed...');

    try {
      // Disable Azure CLI's login UX v2 just for this invocation to avoid subscription prompts as we usually would set the subscription just afterwards anyway from config
      const loginArgs = [
        'login',
        '--tenant',
        tenantId,
        '--allow-no-subscriptions',
        '--only-show-errors',
        '--output',
        'none',
      ];
      try {
        await executeCommand({
          command: 'az',
          args: loginArgs,
          isVerbose,
          stdio: 'inherit',
          env: { AZURE_CORE_LOGIN_EXPERIENCE_V2: 'off' },
          timeoutMs: 30000,
        });
        spinner?.succeed?.('Successfully logged in to Azure');
        verboseLog({ message: 'Azure login completed successfully', isVerbose });
      } catch {
        // Retry with device code if the initial login fails or times out or hangs
        spinner?.warn?.('Interactive login failed or timed out. Falling back to device code...');
        const deviceCodeArgs = [
          'login',
          '--tenant',
          tenantId,
          '--allow-no-subscriptions',
          '--only-show-errors',
          '--use-device-code',
          '--output',
          'none',
        ];
        await executeCommand({
          command: 'az',
          args: deviceCodeArgs,
          isVerbose,
          stdio: 'inherit',
          env: { AZURE_CORE_LOGIN_EXPERIENCE_V2: 'off' },
          timeoutMs: 300000,
        });
        spinner?.succeed?.('Successfully logged in to Azure using device code');
        verboseLog({ message: 'Azure login completed successfully using device code', isVerbose });
      }
    } catch (error) {
      spinner?.fail?.('Failed to log in to Azure');
      throw new Error(
        `Azure login failed: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
  } else {
    verboseLog({ message: 'Already logged in to correct tenant', isVerbose });
  }
};

/**
 * Resolve the subscription every `az` call in this command should target.
 *
 * Callers pass the result as `--subscription` on each `az` call instead of
 * running `az account set`, so dotpipeline never changes the user's default
 * subscription and a concurrent `az account set` elsewhere can't redirect a
 * deployment mid-run.
 *
 * - Configured: verified to be accessible with the current login.
 * - Not configured: the Azure CLI's current default is used, with a visible
 *   warning naming it, since deploying to whatever happens to be selected is
 *   an easy mistake.
 */
export const resolveAzureSubscription = async (
  subscriptionId: string | undefined,
  spinner?: Spinner,
  isVerbose = false,
): Promise<string> => {
  const showArgs = ['account', 'show', '--output', 'json'];
  if (subscriptionId) showArgs.push('--subscription', subscriptionId);

  let account: AzureAccount;
  try {
    const accountInfo = await executeCommand({ command: 'az', args: showArgs, isVerbose });
    account = JSON.parse(accountInfo) as AzureAccount;
  } catch (error) {
    const target = subscriptionId ? `subscription ${subscriptionId}` : 'the current subscription';
    spinner?.fail?.(`Cannot access ${target}`);
    throw new Error(
      `Cannot access Azure ${target}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }

  if (!subscriptionId) {
    spinner?.warn?.(
      `No providers.azure.subscriptionId configured — using the Azure CLI's current subscription: ${account.name ?? ''} (${account.id})`,
    );
  } else if (isVerbose) {
    spinner?.succeed?.(`Using subscription: ${account.id}`);
  }
  return account.id;
};
