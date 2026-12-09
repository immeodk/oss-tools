// config is passed down from parent as _resolvedConfig; no need to load here
import {
  createSpinner,
  showCompletionSummary,
  formatDuration,
} from '../../../lib/core/logging-utils.js';
import { validateAzureLogin, resolveAzureSubscription } from '../../../lib/azure/azure-utils.js';
import chalk from 'chalk';
import { executeCommand } from '../../../lib/core/command-utils.js';
import { generateDeploymentName } from '../../../lib/core/release-utils.js';
import { loadAppSettings, loadMergedAppSettings } from '../../../lib/azure/app-settings.js';
import type { AppSetting } from '../../../lib/azure/app-settings.js';
import { assertImageName, assertNotOption } from '../../../lib/core/validation.js';
import { resolveRepositoryPath } from '../../../lib/core/repo-paths.js';
import {
  addDeploymentParameter,
  withDeploymentParameterArgs,
} from '../../../lib/azure/deployment-parameters.js';
import inquirer from 'inquirer';
import type { Command } from 'commander';
import type {
  ResolvedConfig,
  BicepDockerDeployConfig,
  AppSettingsConfig,
} from '../../../types/index.js';

/**
 * Append the deployment version as tag unless the reference already has a
 * tag or digest. A tag is a `:` in the last path segment; an earlier `:`
 * belongs to a registry port (`host:5000/app`) and must not suppress the
 * version. The repository part is validated so the value can't act as a flag.
 */
export function withDefaultImageTag(image: string, version: string, label: string): string {
  const lastSegment = image.slice(image.lastIndexOf('/') + 1);
  const hasTagOrDigest = lastSegment.includes(':') || image.includes('@');
  const full = hasTagOrDigest ? image : `${image}:${version}`;
  assertNotOption(full, label);
  const repository = full.replace(/@.*$/, '').replace(/:[^/:]*$/, '');
  assertImageName(repository, label);
  return full;
}

interface BicepDockerOptions {
  testPipelineOnly?: boolean;
}

interface ParentOptions {
  deploymentVersion?: string;
  _resolvedConfig?: ResolvedConfig;
  _startTimeMs?: number;
}

interface AllOptions extends BicepDockerOptions, ParentOptions {
  verbose?: boolean;
  allowDirty?: boolean;
  allowOutdated?: boolean;
  environment?: string;
  deployedEnvironments?: string;
  triggeredBy?: string;
  deploymentTimestamp?: string;
}

interface ResolvedImage {
  parameterName: string;
  image: string;
}

/**
 * Deploy subcommand: bicep-docker
 * - Deploys using pre-built Docker images (no build/push here)
 * - Deploys Bicep template using parameters (.json or .bicepparam)
 * - Passes additional parameters (dockerImage, appsettings) safely via files
 * - Uses merged config: shared defaults from dotpipeline.json + env overrides
 *
 * Usage:
 *   dotpipeline deploy -e ./profile.dev.json bicep-docker [--push] [--platform linux/amd64]
 */
export function addSubCommand(deployCommand: Command): void {
  deployCommand
    .command('bicep-docker')
    .description(
      'Deploy the application via bicep (requires pre-built Docker images to be parsed into the template)',
    )
    .option(
      '--test-pipeline-only',
      'Test pipeline triggering without actual deployment (for development)',
    )
    .action(async (options: BicepDockerOptions, command: Command) => {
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

        const commandStaticConfiguration = config?.deploy?.['bicep-docker'] as
          BicepDockerDeployConfig | undefined;
        if (!commandStaticConfiguration) {
          throw new Error(
            'Missing deploy command configuration for bicep-docker in configuration (commands.deploy["bicep-docker"])',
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

        // Determine deployment version (passed from parent if available)
        const deploymentVersion = parentOpts?.deploymentVersion;
        if (!deploymentVersion) {
          throw new Error('Deployment version not provided by parent command');
        }

        // Compose docker image parameters from deploy.bicep-docker.bicepTemplate.images
        const additionalParameters = new Map<string, unknown>();
        const templateImagesOverride = commandStaticConfiguration?.bicepTemplate?.images;
        if (!Array.isArray(templateImagesOverride) || templateImagesOverride.length === 0) {
          throw new Error(
            'deploy.bicep-docker.bicepTemplate.images[] must be configured with at least one entry.',
          );
        }
        const resolvedImages: ResolvedImage[] = [];
        for (const item of templateImagesOverride) {
          if (!item?.parameterName)
            throw new Error('Each images[] entry must define parameterName');
          if (!item?.dockerImage)
            throw new Error(
              'Each images[] entry must define dockerImage (repository[:tag] without version tag)',
            );
          const fullWithTag = withDefaultImageTag(
            item.dockerImage,
            deploymentVersion,
            `images[].dockerImage for ${item.parameterName}`,
          );
          addDeploymentParameter(additionalParameters, item.parameterName, fullWithTag, 'images[]');
          resolvedImages.push({ parameterName: item.parameterName, image: fullWithTag });
        }

        // Load and add app settings (supports single or multiple blocks)
        const appSettingsCfg = commandStaticConfiguration.bicepTemplate?.appSettings;
        const appSettingsList: AppSettingsConfig[] = Array.isArray(appSettingsCfg)
          ? appSettingsCfg
          : appSettingsCfg
            ? [appSettingsCfg]
            : [];
        for (const cfg of appSettingsList) {
          if (!cfg?.parameterName) continue;
          if (!cfg?.path && !cfg?.rootAppSettingsFile) continue;
          let appSettings: AppSetting[];
          if (cfg.rootAppSettingsFile && cfg.path) {
            appSettings = loadMergedAppSettings(cfg.rootAppSettingsFile, cfg.path);
          } else if (cfg.path) {
            appSettings = loadAppSettings(cfg.path);
          } else if (cfg.rootAppSettingsFile) {
            appSettings = loadAppSettings(cfg.rootAppSettingsFile);
          } else {
            continue;
          }
          addDeploymentParameter(
            additionalParameters,
            cfg.parameterName,
            appSettings,
            'appSettings[]',
          );
        }

        // Optional local architecture check (best effort)
        {
          // Verify architecture for provided images
          const toCheck = resolvedImages.map((x) => x.image);
          for (const imgName of toCheck) {
            const arch = await checkImageArchitecture(imgName);
            if (arch && arch !== 'amd64') {
              console.log(
                chalk.red(`\n❌ Error: Image ${imgName} is built for ${arch} architecture`),
              );
              console.log(chalk.red('Azure App Service requires amd64 architecture'));
              console.log(
                chalk.dim('Rebuild with: dotpipeline build docker-acr --platform linux/amd64'),
              );
              const { confirm } = await inquirer.prompt([
                {
                  type: 'confirm',
                  name: 'confirm',
                  message: 'Deploy anyway? (likely to fail)',
                  default: false,
                },
              ]);
              if (!confirm) {
                console.log(chalk.gray('Deploy cancelled due to architecture mismatch'));
                process.exit(0);
              }
            }
          }
        }

        // Build az deployment args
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

        const parametersFile = commandStaticConfiguration.bicepTemplate?.parameters;
        if (!parametersFile) {
          throw new Error('bicepTemplate.parameters is required');
        }

        let templateArgs: string[] = [];
        if (parametersFile.endsWith('.bicepparam')) {
          // bicepparam carries template reference; no template-file flag
          templateArgs = [
            '--parameters',
            resolveRepositoryPath(parametersFile, 'bicepTemplate.parameters'),
          ];
        } else {
          const templatePath = commandStaticConfiguration.bicepTemplate?.path;
          if (!templatePath) {
            throw new Error('bicepTemplate.path is required when using .json parameters');
          }
          templateArgs = [
            '--template-file',
            resolveRepositoryPath(templatePath, 'bicepTemplate.path'),
            '--parameters',
            `@${resolveRepositoryPath(parametersFile, 'bicepTemplate.parameters')}`,
          ];
        }

        // Check if this environment was already deployed (from pipeline parameters)
        const deployedEnvironments = allOptions.deployedEnvironments
          ? allOptions.deployedEnvironments.split(',')
          : [];
        const isAlreadyDeployed = deployedEnvironments.includes(allOptions.environment || '');

        if (isAlreadyDeployed && allOptions.triggeredBy && allOptions.triggeredBy !== 'none') {
          // Environment was already deployed (from pipeline context)
          console.log(chalk.green('\n✅ Environment already deployed'));
          console.log(chalk.dim('  This environment was previously deployed'));
          if (allOptions.deploymentTimestamp && allOptions.deploymentTimestamp !== 'none') {
            console.log(chalk.dim(`  🕐 Deployment timestamp: ${allOptions.deploymentTimestamp}`));
          }
          if (allOptions.deploymentVersion && allOptions.deploymentVersion !== 'none') {
            console.log(chalk.dim(`  🏷️  Deployment version: ${allOptions.deploymentVersion}`));
          }
          console.log(chalk.dim(`  👤 Triggered by: ${allOptions.triggeredBy}`));
          console.log(
            chalk.yellow('\nℹ️  Skipping deployment - environment is already up to date\n'),
          );

          // Skip the actual deployment
          spinner.info('Deployment skipped (already deployed)');
        } else {
          // Skip actual deployment if testing pipeline only
          if (allOptions.testPipelineOnly) {
            spinner.info('Skipping actual deployment (--test-pipeline-only mode)');
          } else {
            spinner.start('Starting Azure deployment');
            // Additional parameters (image refs, app settings) are added per
            // name; complex values go via private temp files removed afterwards.
            await withDeploymentParameterArgs(additionalParameters, (extraArgs) =>
              executeCommand({
                command: 'az',
                args: [...deploymentArgs, ...templateArgs, ...extraArgs],
                isVerbose,
                // az echoes parameters and outputs; don't put them in verbose logs
                logOutput: false,
              }),
            );
            spinner.succeed('Azure deployment completed successfully');
          }
        }

        // Summary
        const details: Record<string, string> = {};

        if (isAlreadyDeployed && allOptions.triggeredBy && allOptions.triggeredBy !== 'none') {
          // No details needed for already deployed
          const title = 'Deployment check completed (already up to date)';
          showCompletionSummary({ title, details: {} });
        } else {
          if (azureProvider.resourceGroup) {
            details.resourceGroup = azureProvider.resourceGroup;
          }
          details.deployment = deploymentName;
          details.version = deploymentVersion;

          if (resolvedImages.length === 1 && resolvedImages[0]) {
            details.image = resolvedImages[0].image;
          } else if (resolvedImages.length > 1) {
            details.images = resolvedImages.map((img) => img.image).join(', ');
          }

          try {
            const { getCurrentBranch } = await import('@immeodk/git-utils');
            const branch = await getCurrentBranch({ verbose: isVerbose });
            details.branch = branch;
          } catch {}

          try {
            const endMs = Date.now();
            const startMs = parentOpts?._startTimeMs ?? endMs;
            const elapsedSec = Math.max(0, Math.round((endMs - startMs) / 1000));
            details.duration = formatDuration(elapsedSec);
          } catch {}

          const title = 'Bicep deployment completed';
          showCompletionSummary({ title, details });
        }
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        spinner?.fail(chalk.red(errorMessage));
        process.exit(1);
      }
    });
}

// Checks the image architecture for a given local Docker image name.
// Returns an architecture string like 'amd64', 'arm64', or null on failure.
async function checkImageArchitecture(
  imageName: string,
  isVerbose = false,
): Promise<string | null> {
  assertNotOption(imageName, 'image name');
  try {
    const result = await executeCommand({
      command: 'docker',
      args: ['image', 'inspect', imageName, '--format', '{{.Architecture}}'],
      isVerbose,
    });
    const stdout = result;
    return stdout?.trim() || null;
  } catch {
    return null; // Image doesn't exist locally
  }
}
