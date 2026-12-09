import {
  createSpinner,
  showCompletionSummary,
  formatDuration,
} from '../../../lib/core/logging-utils.js';
import chalk from 'chalk';
import { executeCommand } from '../../../lib/core/command-utils.js';
import { resolveRepositoryPath } from '../../../lib/core/repo-paths.js';
import {
  assertAcrName,
  assertImageRepository,
  assertImageTag,
  assertNotOption,
  assertPlatform,
} from '../../../lib/core/validation.js';
import { pushDockerImageToAcr } from '../../../lib/azure/docker-utils.js';
import { getCurrentBranch } from '@immeodk/git-utils';
import { validateAzureLogin, resolveAzureSubscription } from '../../../lib/azure/azure-utils.js';
import path from 'path';
import type { Command } from 'commander';
import type { ResolvedConfig, DockerAcrBuildConfig, DockerImage } from '../../../types/index.js';

interface DockerAcrOptions {
  push?: boolean;
  skipIfExists?: boolean;
  platform?: string;
}

interface ParentOptions {
  deploymentVersion?: string;
  _resolvedConfig?: ResolvedConfig;
  _startTimeMs?: number;
  release?: boolean;
  allowDirty?: boolean;
}

interface AllOptions extends DockerAcrOptions, ParentOptions {
  verbose?: boolean;
}

/**
 * Build subcommand: docker-acr
 * - Builds a Docker image (with platform option)
 * - Optionally logs into ACR and pushes the image when --push is provided
 * - Uses deploymentVersion passed from parent build command
 * - Reads docker config from config.commands.build[name='docker-acr']
 *
 * Usage:
 *   dotpipeline build docker-acr --push [--platform linux/amd64]
 */
export function addSubCommand(buildCommand: Command): void {
  buildCommand
    .command('docker-acr')
    .description('Build docker image and optionally push to ACR')
    .option('-p, --push', 'Push the image to ACR')
    .option(
      '--skip-if-exists',
      'Skip build if image already exists in ACR (always builds dirty images)',
    )
    .option(
      '--platform <platform>',
      'Target platform for Docker build (e.g., linux/amd64, linux/arm64)',
      'linux/amd64',
    )
    .action(async (options: DockerAcrOptions, command: Command) => {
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

        const commandStaticConfiguration = config?.build?.['docker-acr'] as
          DockerAcrBuildConfig | undefined;
        const deploymentVersion = parentOpts?.deploymentVersion;

        if (!deploymentVersion) {
          throw new Error('Deployment version not provided by parent command');
        }

        // Platform compatibility warning (non-blocking for build)
        for (const p of [options.platform, allOptions.platform]) {
          if (p) assertPlatform(p);
        }
        if (allOptions.platform && allOptions.platform !== 'linux/amd64') {
          console.log(
            chalk.yellow(
              `\n⚠ Warning: Building for ${allOptions.platform} - not compatible with Azure App Service`,
            ),
          );
          console.log(chalk.dim('  Use linux/amd64 for Azure deployments'));
        }

        // Azure login needed for push or checking if image exists
        let subscriptionId: string | undefined;
        if (allOptions.push || allOptions.skipIfExists) {
          spinner.start('Validating Azure login');
          const azureProvider = config.providers?.azure;
          if (!azureProvider) {
            throw new Error('Azure provider not configured');
          }
          await validateAzureLogin(azureProvider.tenantId, spinner, isVerbose);
          subscriptionId = await resolveAzureSubscription(
            azureProvider.subscriptionId,
            spinner,
            isVerbose,
          );
        }

        // Normalize configuration to an images array (supports legacy single-image schema)
        const topLevelAcrName = commandStaticConfiguration?.acrName;
        let images: DockerImage[] = [];
        if (Array.isArray(commandStaticConfiguration?.images)) {
          images = commandStaticConfiguration.images;
        }

        if (!images.length) {
          throw new Error(
            'No images configured. Define images under commands.build["docker-acr"].images[].',
          );
        }

        // Build and optionally push each image
        const builtImages: string[] = [];
        const skippedImages: string[] = [];
        for (const img of images) {
          const acrName = img.acrName || topLevelAcrName;
          if (!acrName) {
            throw new Error(
              `ACR name not configured for image ${img.name || img.imageNamespace}. Set images[].acrName or top-level acrName.`,
            );
          }
          if (!img.imageNamespace) {
            throw new Error(
              `imageNamespace missing for one of the images${img.name ? ` (name=${img.name})` : ''}.`,
            );
          }
          if (!img.dockerfilePath) {
            throw new Error(`dockerfilePath missing for image ${img.name || img.imageNamespace}.`);
          }

          assertAcrName(acrName);
          assertImageRepository(img.imageNamespace);
          assertImageTag(deploymentVersion);
          const imageName = `${acrName}.azurecr.io/${img.imageNamespace}:${deploymentVersion}`;
          const buildContext = img.context || path.dirname(img.dockerfilePath) || '.';
          assertNotOption(img.dockerfilePath, 'dockerfilePath');
          assertNotOption(buildContext, 'context');
          // Keep the Dockerfile and build context inside the repository so a
          // branch can't COPY host files (e.g. credential caches) into the image.
          const dockerfileAbs = resolveRepositoryPath(img.dockerfilePath, 'dockerfilePath');
          const contextAbs = resolveRepositoryPath(buildContext, 'context');

          // Check if we should skip build (only if --skip-if-exists is used and not in dirty state)
          // Skip existence check when --allow-dirty is used since dirty builds should always be rebuilt
          const shouldCheckExistence =
            allOptions.skipIfExists && !allOptions.allowDirty && allOptions.push;

          if (shouldCheckExistence) {
            spinner.start(`Checking if image exists in ACR: ${imageName}`);
            try {
              const result = await executeCommand({
                command: 'az',
                args: [
                  'acr',
                  'repository',
                  'show-tags',
                  '--name',
                  acrName,
                  '--repository',
                  img.imageNamespace,
                  ...(subscriptionId ? ['--subscription', subscriptionId] : []),
                  '--output',
                  'tsv',
                ],
                isVerbose,
              });

              const tags = result || '';
              const tagList = tags
                ? tags
                    .split('\n')
                    .map((t: string) => t.trim())
                    .filter((t: string) => t)
                : [];
              if (tagList.includes(deploymentVersion)) {
                spinner.succeed(`Image already exists in ACR, skipping build: ${imageName}`);
                skippedImages.push(imageName);
                continue;
              } else {
                spinner.info(`Image not found in ACR, proceeding with build`);
              }
            } catch (error) {
              // If we can't check ACR (permissions, network, etc.), proceed with build
              const errorMessage = error instanceof Error ? error.message : String(error);
              spinner.warn(`Could not check ACR, proceeding with build: ${errorMessage}`);
            }
          }

          spinner.start(`Building Docker image: ${imageName}`);
          await executeCommand({
            command: 'docker',
            args: [
              'build',
              '--platform',
              options.platform || 'linux/amd64',
              '-t',
              imageName,
              '-f',
              dockerfileAbs,
              contextAbs,
            ],
            isVerbose,
          });
          spinner.succeed(`Docker image built: ${imageName}`);

          if (allOptions.push) {
            await pushDockerImageToAcr({ acrName, imageName, spinner, isVerbose, subscriptionId });
          }

          builtImages.push(imageName);
        }

        // Summary
        const details: Record<string, string> = {};
        if (builtImages.length === 1 && builtImages[0]) {
          details.image = builtImages[0];
        } else if (builtImages.length > 1) {
          details.images = builtImages.join(', ');
        }
        if (skippedImages.length > 0) {
          details.skipped = skippedImages.join(', ');
        }

        // Add additional details (version is already in image tag)
        details.platform = allOptions.platform ?? 'linux/amd64';
        try {
          const branch = await getCurrentBranch({ verbose: isVerbose });
          details.branch = branch;
        } catch {}
        try {
          const startTime = parentOpts?._startTimeMs || null;
          const endMs = Date.now();
          const startMs = startTime ?? endMs;
          const elapsedSec = Math.max(0, Math.round((endMs - startMs) / 1000));
          details.duration = formatDuration(elapsedSec);
        } catch {}

        const title = builtImages.length > 0 ? 'Docker build completed' : 'Build check completed';
        showCompletionSummary({ title, details });
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        spinner?.fail(chalk.red(errorMessage));
        process.exit(1);
      }
    });
}
