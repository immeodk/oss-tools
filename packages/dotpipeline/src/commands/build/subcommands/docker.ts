import { createSpinner } from '../../../lib/core/logging-utils.js';
import chalk from 'chalk';
import { executeCommand } from '../../../lib/core/command-utils.js';
import {
  assertImageName,
  assertImageTag,
  assertNotOption,
  assertPlatform,
} from '../../../lib/core/validation.js';
import { resolveRepositoryPath } from '../../../lib/core/repo-paths.js';
import { getCurrentBranch } from '@immeodk/git-utils';
import path from 'path';
import type { Command } from 'commander';
import type { ResolvedConfig, DockerBuildConfig, DockerLocalImage } from '../../../types/index.js';

interface DockerOptions {
  platform?: string;
}

interface ParentOptions {
  deploymentVersion?: string;
  _resolvedConfig?: ResolvedConfig;
  _startTimeMs?: number;
}

interface AllOptions extends DockerOptions, ParentOptions {
  verbose?: boolean;
}

/**
 * Build subcommand: docker
 * - Builds a Docker image like docker-acr but without any Azure login/push
 * - Uses deploymentVersion from parent command
 * - Reads config only from build['docker'] (no dependency on docker-acr)
 */
export function addSubCommand(buildCommand: Command): void {
  buildCommand
    .command('docker')
    .description('Build Docker image without Azure dependencies')
    .option(
      '--platform <platform>',
      'Target platform for Docker build (e.g., linux/amd64, linux/arm64)',
      'linux/amd64',
    )
    .action(async (options: DockerOptions, command: Command) => {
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

        const deploymentVersion = parentOpts?.deploymentVersion;
        if (!deploymentVersion) {
          throw new Error('Deployment version not provided by parent command');
        }

        // Read dedicated docker config
        const dockerCfg = config?.build?.['docker'] as DockerBuildConfig | undefined;
        if (!dockerCfg) {
          throw new Error(
            'Missing build configuration. Expected build.docker in dotpipeline config',
          );
        }
        // Require images array (no legacy single-image fallback)
        if (!Array.isArray(dockerCfg.images) || dockerCfg.images.length === 0) {
          throw new Error('No images configured. Define images under build.docker.images[].');
        }
        const images: DockerLocalImage[] = dockerCfg.images;

        // Platform compatibility warning (non-blocking)
        for (const p of [options.platform, allOptions.platform]) {
          if (p) assertPlatform(p);
        }
        if (allOptions.platform && allOptions.platform !== 'linux/amd64') {
          console.log(
            chalk.yellow(
              `\n⚠ Warning: Building for ${allOptions.platform} - may not be compatible with Azure App Service`,
            ),
          );
          console.log(chalk.dim('  Use linux/amd64 for Azure deployments'));
        }

        // Build Docker image(s)
        const startMs = Date.now();
        const built: string[] = [];
        for (const img of images) {
          if (!img.imageNamespace) throw new Error('imageNamespace missing for one of the images');
          if (!img.dockerfilePath) throw new Error('dockerfilePath missing for one of the images');
          assertImageName(img.imageNamespace);
          assertImageTag(deploymentVersion);
          const imageName = `${img.imageNamespace}:${deploymentVersion}`;
          const contextDir = img.context || path.dirname(img.dockerfilePath) || '.';
          assertNotOption(img.dockerfilePath, 'dockerfilePath');
          assertNotOption(contextDir, 'context');
          // Confine both to the repository (after following symlinks) so a
          // branch cannot point the build at, or bake in, files outside it.
          // docker gets the resolved absolute paths: a URL-like value (git repo,
          // tarball) can then only ever be a local path inside the repository.
          const dockerfileAbs = resolveRepositoryPath(img.dockerfilePath, 'dockerfilePath');
          const contextAbs = resolveRepositoryPath(contextDir, 'context');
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
          built.push(imageName);
        }

        // Summary
        console.log(chalk.green('\nDocker build completed! 🎉'));
        if (built.length === 1) {
          console.log(chalk.bold('Image:'), built[0]);
        } else {
          console.log(chalk.bold('Images:'));
          for (const img of built) console.log(' -', img);
        }
        console.log(chalk.bold('Version:'), deploymentVersion);
        console.log(chalk.bold('Platform:'), allOptions.platform || 'linux/amd64');
        try {
          const branch = await getCurrentBranch({ verbose: isVerbose });
          console.log(chalk.bold('Branch:'), branch);
        } catch {}
        try {
          const endMs = Date.now();
          const elapsedSec = Math.max(0, Math.round((endMs - startMs) / 1000));
          const completedAtStr = new Date(endMs)
            .toISOString()
            .replace('T', ' ')
            .replace('Z', ' UTC')
            .split('.')[0];
          console.log(chalk.bold('Duration:'), `${elapsedSec}s`);
          console.log(chalk.bold('Completed at:'), completedAtStr);
        } catch {}
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        spinner?.fail(chalk.red(errorMessage));
        process.exit(1);
      }
    });
}
