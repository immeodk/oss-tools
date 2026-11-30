import { createSpinner } from '../../../lib/core/logging-utils.js';
import { validateAzureLogin, resolveAzureSubscription } from '../../../lib/azure/azure-utils.js';
import { executeCommand } from '../../../lib/core/command-utils.js';
import { resolveRepositoryPath } from '../../../lib/core/repo-paths.js';
import { generateDeploymentName } from '../../../lib/core/release-utils.js';
import chalk from 'chalk';
import type { Command } from 'commander';
import type { ResolvedConfig, BicepTemplate } from '../../../types/index.js';

// No specific options for bicep currently
type BicepOptions = object;

interface ParentOptions {
  deploymentVersion?: string;
  _resolvedConfig?: ResolvedConfig;
  _startTimeMs?: number;
}

interface AllOptions extends BicepOptions, ParentOptions {
  verbose?: boolean;
  allowDirty?: boolean;
  allowOutdated?: boolean;
}

interface BicepConfig {
  default?: boolean;
  bicepTemplate?: BicepTemplate;
}

/**
 * Deploy subcommand: bicep
 * - Deploys Bicep template without docker image/appsettings parsing
 * - Parameters can be .json (with --template-file) or .bicepparam (direct)
 * - Useful for infra-only or non-containerized deployments
 *
 * Usage:
 *   dotpipeline deploy -e ./profile.dev.json bicep
 */

export function addSubCommand(deployCommand: Command): void {
  deployCommand
    .command('bicep')
    .description('Deploy the application via bicep (no docker image or appsettings parsing)')
    .action(async (options: BicepOptions, command: Command) => {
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
        // Use resolved shared configuration from parent (set in deploy preAction)
        const config = parentOpts?._resolvedConfig;
        if (!config) {
          throw new Error('Configuration not loaded by parent command');
        }

        const cmdCfg = config?.deploy?.['bicep'] as BicepConfig | undefined;
        if (!cmdCfg) {
          throw new Error(
            'Missing deploy command configuration for bicep in configuration (deploy["bicep"])',
          );
        }

        // Azure login and subscription
        spinner.start('Validating Azure login');
        const azureProvider = config.providers?.azure;
        if (!azureProvider) {
          throw new Error(
            'Azure provider configuration not found in configuration (providers.azure)',
          );
        }
        await validateAzureLogin(azureProvider.tenantId, spinner, isVerbose);
        const subscriptionId = await resolveAzureSubscription(
          azureProvider.subscriptionId,
          spinner,
          isVerbose,
        );

        // Deployment version from parent
        const deploymentVersion = parentOpts?.deploymentVersion;
        if (!deploymentVersion) {
          throw new Error('Deployment version not provided by parent command');
        }

        // Build deployment args
        const deploymentFlags = [
          allOptions.allowDirty ? 'DIRTY' : '',
          allOptions.allowOutdated ? 'OUTDATED' : '',
        ]
          .filter(Boolean)
          .join('-');
        const deploymentName = generateDeploymentName(
          deploymentVersion,
          deploymentFlags,
          isVerbose,
        );

        const deploymentArgs = [
          'deployment',
          'group',
          'create',
          '--name',
          deploymentName,
          '--resource-group',
          azureProvider.resourceGroup || '',
          '--subscription',
          subscriptionId,
        ];

        const parametersFile = cmdCfg.bicepTemplate?.parameters;
        const templatePath = cmdCfg.bicepTemplate?.path;
        if (!parametersFile) {
          throw new Error('Missing required field: bicepTemplate.parameters (deploy["bicep"])');
        }

        if (parametersFile.endsWith('.bicepparam')) {
          deploymentArgs.push(
            '--parameters',
            resolveRepositoryPath(parametersFile, 'bicepTemplate.parameters'),
          );
        } else {
          if (!templatePath) {
            throw new Error('Missing required field: bicepTemplate.path (deploy["bicep"])');
          }
          deploymentArgs.push(
            '--template-file',
            resolveRepositoryPath(templatePath, 'bicepTemplate.path'),
          );
          deploymentArgs.push(
            '--parameters',
            `@${resolveRepositoryPath(parametersFile, 'bicepTemplate.parameters')}`,
          );
        }

        // Start deployment
        spinner.start('Starting Azure deployment');
        // az echoes parameters and outputs; don't put them in verbose logs
        await executeCommand({ command: 'az', args: deploymentArgs, isVerbose, logOutput: false });
        spinner.succeed('Azure deployment completed successfully');

        // Summary
        console.log(chalk.green('\nBicep deployment completed! 🎉'));
        console.log(chalk.bold('Resource Group:'), azureProvider.resourceGroup);
        console.log(chalk.bold('Deployment:'), deploymentName);
        console.log(chalk.bold('Version:'), deploymentVersion);
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        spinner?.fail(chalk.red(errorMessage));
        process.exit(1);
      }
    });
}
