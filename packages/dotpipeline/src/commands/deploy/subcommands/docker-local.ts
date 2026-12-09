// config is passed down from parent as _resolvedConfig; no need to load here
import { createSpinner, verboseLog } from '../../../lib/core/logging-utils.js';
import { executeCommand } from '../../../lib/core/command-utils.js';
import {
  assertContainerName,
  assertImageName,
  assertImageTag,
  assertPort,
} from '../../../lib/core/validation.js';
import chalk from 'chalk';
import type { Command } from 'commander';
import type { ResolvedConfig, DockerLocalDeployConfig } from '../../../types/index.js';

// No specific options for docker-local currently
type DockerLocalOptions = object;

interface ParentOptions {
  deploymentVersion?: string;
  _resolvedConfig?: ResolvedConfig;
  _startTimeMs?: number;
}

interface AllOptions extends DockerLocalOptions, ParentOptions {
  verbose?: boolean;
}

interface StartedContainer {
  containerName: string;
  port: number;
  imageName: string;
}

export function addSubCommand(deployCommand: Command): void {
  deployCommand
    .command('docker-local')
    .description('Run a local deployment using Docker')
    .action(async (options: DockerLocalOptions, command: Command) => {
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

        const commandStaticConfiguration = config?.deploy?.['docker-local'] as
          DockerLocalDeployConfig | undefined;
        if (!commandStaticConfiguration) {
          throw new Error(
            'Missing deploy command configuration for docker-local in configuration (commands.deploy["docker-local"])',
          );
        }

        // Require images array (no legacy single-image fallback)
        if (
          !Array.isArray(commandStaticConfiguration.images) ||
          commandStaticConfiguration.images.length === 0
        ) {
          throw new Error(
            'No images configured. Define images under commands.deploy["docker-local"].images[].',
          );
        }

        // Determine deployment version from parent command
        const deploymentVersion = parentOpts?.deploymentVersion;
        if (!deploymentVersion) {
          throw new Error('Deployment version not provided by parent command');
        }

        const started: StartedContainer[] = [];
        for (const local of commandStaticConfiguration.images) {
          const containerName = local.containerName;
          const imageNamespace = local.imageNamespace;
          const port = local.port;
          if (!containerName || !port) {
            throw new Error('Each docker-local image must define containerName and port');
          }
          if (!imageNamespace) {
            throw new Error('Each docker-local image must define imageNamespace');
          }

          assertContainerName(containerName);
          assertImageName(imageNamespace);
          assertPort(port);
          assertImageTag(deploymentVersion);
          const imageName = `${imageNamespace}:${deploymentVersion}`;

          // Stop and remove existing container if it exists
          spinner.start(`Preparing local deployment: ${containerName}`);
          try {
            // `docker stop/rm <name>` also match container ID prefixes, so a
            // short name like `a1b2` could hit an unrelated container. Resolve
            // the exact name to an ID first and act only on that.
            const containerId = await executeCommand({
              command: 'docker',
              args: [
                'ps',
                '--all',
                '--quiet',
                '--no-trunc',
                '--filter',
                // The filter is a regex; escape `.` (the only metacharacter a
                // validated container name can contain).
                `name=^/${containerName.replace(/\./g, '\\.')}$`,
              ],
              isVerbose,
            });
            if (containerId && !containerId.includes('\n')) {
              await executeCommand({ command: 'docker', args: ['stop', containerId], isVerbose });
              await executeCommand({ command: 'docker', args: ['rm', containerId], isVerbose });
              spinner.info(`Stopped and removed existing container: ${containerName}`);
            }
          } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            verboseLog({
              message: `Container ${containerName} doesn't exist or couldn't be stopped: ${errorMessage}`,
              isVerbose,
            });
          }

          // Run the container locally
          spinner.start(`Starting local container: ${containerName}`);
          await executeCommand({
            command: 'docker',
            args: ['run', '-d', '--name', containerName, '-p', `127.0.0.1:${port}:8080`, imageName],
            isVerbose,
          });
          spinner.succeed(`Local container started: ${containerName}`);
          started.push({ containerName, port, imageName });
        }

        // Summary
        console.log(chalk.green('\nLocal deployment completed! 🎉'));
        if (started.length === 1 && started[0]) {
          const s = started[0];
          console.log(chalk.bold('Container Name:'), s.containerName);
          console.log(chalk.bold('Port:'), s.port);
          console.log(chalk.bold('Image:'), s.imageName);
          console.log(chalk.bold('URL:'), `http://localhost:${s.port}`);
        } else {
          console.log(chalk.bold('Containers:'));
          for (const s of started) {
            console.log(` - ${s.containerName} (${s.imageName}) → http://localhost:${s.port}`);
          }
        }
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        spinner?.fail(chalk.red(errorMessage));
        process.exit(1);
      }
    });
}
