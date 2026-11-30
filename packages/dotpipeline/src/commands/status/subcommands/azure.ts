import chalk from 'chalk';
import { createSpinner } from '../../../lib/core/logging-utils.js';
// config is passed down from parent as _resolvedConfig; no need to load here
import { validateAzureLogin, resolveAzureSubscription } from '../../../lib/azure/azure-utils.js';
import { executeCommand } from '../../../lib/core/command-utils.js';
import type { Command } from 'commander';
import type { ResolvedConfig } from '../../../types/index.js';

// No specific options for azure status currently
type AzureStatusOptions = object;

interface ParentOptions {
  _resolvedConfig?: ResolvedConfig;
}

interface AllOptions extends AzureStatusOptions, ParentOptions {
  verbose?: boolean;
}

interface AzureDeployment {
  name: string;
  id: string;
  correlationId: string;
  timestamp: string;
  provisioningState: string;
}

/**
 * Status subcommand: azure
 * - Fetches latest resource group deployments from Azure
 * - Displays latest successful dotpipeline deployment details and recent history
 * - Uses merged config (providers + commands) and validates Azure context
 *
 * Usage:
 *   dotpipeline status -e ./profile.dev.json azure
 */
export function addSubCommand(statusCommand: Command): void {
  statusCommand
    .command('azure')
    .description('Show latest Azure deployment status for the environment')
    .action(async (options: AzureStatusOptions, command: Command) => {
      const parentOpts = command.parent?.opts() as ParentOptions | undefined;
      const grandParentOpts = command.parent?.parent?.opts() as { verbose?: boolean } | undefined;
      const allOptions: AllOptions = {
        ...grandParentOpts,
        ...parentOpts,
        ...options,
      };
      const isVerbose = allOptions.verbose || false;
      const spinner = createSpinner({ message: null, isVerbose });
      try {
        const config = parentOpts?._resolvedConfig;
        if (!config) {
          throw new Error('Configuration not loaded by parent command');
        }

        // Azure provider configuration (named providers.azure)
        const azureProvider = config.providers?.azure;
        if (!azureProvider) {
          throw new Error(
            'Azure provider configuration not found in configuration (providers.azure)',
          );
        }

        // Validate Azure login and subscription (align with deploy/build structure)
        spinner.start('Validating Azure login');
        await validateAzureLogin(azureProvider.tenantId, spinner, isVerbose);
        const subscriptionId = await resolveAzureSubscription(
          azureProvider.subscriptionId,
          spinner,
          isVerbose,
        );

        // Get deployments from Azure
        spinner.start('Fetching deployments from Azure');
        const result = await executeCommand({
          command: 'az',
          args: [
            'deployment',
            'group',
            'list',
            '-g',
            azureProvider.resourceGroup || '',
            '--subscription',
            subscriptionId,
            '--query',
            'sort_by([], &properties.timestamp) | reverse(@) | [].{name: name, id: id, correlationId: properties.correlationId, timestamp: properties.timestamp, provisioningState: properties.provisioningState}',
            '--output',
            'json',
          ],
          isVerbose,
        });

        const deploymentsJson = result || '[]';
        const allDeployments: AzureDeployment[] = JSON.parse(deploymentsJson);
        spinner.succeed(`Found ${allDeployments.length} total deployments`);

        if (allDeployments.length === 0) {
          console.log(chalk.yellow('\nNo deployments found in resource group.'));
          return;
        }

        const uniqueDeployments: AzureDeployment[] = [];
        const seenCorrelationIds = new Set<string>();
        for (const deployment of allDeployments) {
          if (!seenCorrelationIds.has(deployment.correlationId)) {
            seenCorrelationIds.add(deployment.correlationId);
            uniqueDeployments.push(deployment);
          }
        }

        const top10Deployments = uniqueDeployments.slice(0, 10);
        spinner.info(`Found ${uniqueDeployments.length} deployments with unique correlation IDs`);

        // Find the latest dotpipeline deployment
        const dotpipelineDeployments = top10Deployments.filter(
          (d) =>
            (d.name.startsWith('dotpipeline-') || d.name.startsWith('dp-')) &&
            d.provisioningState === 'Succeeded',
        );

        if (dotpipelineDeployments.length === 0) {
          console.log(chalk.yellow('\nNo successful dotpipeline deployments found.'));
          console.log(chalk.dim('\nAll deployments:'));
          top10Deployments.forEach((deployment, index) => {
            const status =
              deployment.provisioningState === 'Succeeded'
                ? chalk.green('✓')
                : deployment.provisioningState === 'Failed'
                  ? chalk.red('✗')
                  : chalk.yellow('⏳');
            console.log(
              chalk.dim(
                `${index + 1}. ${status} ${deployment.name} (${new Date(deployment.timestamp).toLocaleString()})`,
              ),
            );
          });
          return;
        }

        const latestDeployment = dotpipelineDeployments[0];
        if (!latestDeployment) {
          throw new Error('No latest deployment found');
        }

        // Extract version from deployment name
        const nameMatch = latestDeployment.name.match(
          /^(?:dotpipeline-|dp-)([^-]+(?:-[^-]+)*?)(?:-(?:DIRTY|OUTDATED))*?-\d{4}-\d{2}-\d{2}T/,
        );
        const deploymentVersion: string = nameMatch?.[1] ?? 'Unknown';

        // Flags
        const hasFlags =
          latestDeployment.name.includes('-DIRTY') || latestDeployment.name.includes('-OUTDATED');
        const flags: string[] = [];
        if (latestDeployment.name.includes('-DIRTY')) flags.push('DIRTY');
        if (latestDeployment.name.includes('-OUTDATED')) flags.push('OUTDATED');

        // Feature branch detection
        const isFeatureBranch =
          deploymentVersion !== 'Unknown' &&
          !deploymentVersion.includes('-beta.') &&
          deploymentVersion.includes('.');
        let branchInfo = 'main';
        if (isFeatureBranch && deploymentVersion !== 'Unknown') {
          const newFormatMatch = deploymentVersion.match(/^[^-]+-([^.]+)\./);
          if (newFormatMatch && newFormatMatch[1]) {
            branchInfo = newFormatMatch[1].replace(/-/g, '/');
          } else {
            const oldFormatMatch = deploymentVersion.match(/-feature-([^.]+)/);
            branchInfo =
              oldFormatMatch && oldFormatMatch[1]
                ? oldFormatMatch[1].replace(/-/g, '/')
                : 'unknown';
          }
        }

        // Summary output
        console.log(chalk.green('\nLatest Deployment Information 📋'));
        console.log(chalk.bold('\nResource Group:'), azureProvider.resourceGroup);
        console.log(chalk.bold('Latest Version:'), deploymentVersion);
        console.log(chalk.bold('Branch:'), isFeatureBranch ? chalk.cyan(branchInfo) : branchInfo);
        console.log(chalk.bold('Deployment Name:'), latestDeployment.name);
        console.log(
          chalk.bold('Status:'),
          latestDeployment.provisioningState === 'Succeeded'
            ? chalk.green(latestDeployment.provisioningState)
            : latestDeployment.provisioningState,
        );
        console.log(chalk.bold('Deployed:'), new Date(latestDeployment.timestamp).toLocaleString());
        console.log(chalk.bold('Correlation ID:'), latestDeployment.correlationId);

        if (isFeatureBranch) {
          console.log(
            chalk.cyan(chalk.bold('\nInfo:'), 'This deployment is from a feature branch'),
          );
        }
        if (hasFlags) {
          console.log(chalk.yellow(chalk.bold('\nWarning Flags:')), flags.join(', '));
        }
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        spinner?.fail(chalk.red(errorMessage));
        process.exit(1);
      }
    });
}
