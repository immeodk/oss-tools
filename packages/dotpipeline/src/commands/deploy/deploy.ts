import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { Command, Option } from 'commander';
import chalk from 'chalk';
import { createSpinner, displayConfigOverrides, showHeader } from '../../lib/core/logging-utils.js';
import { runSelf } from '../../lib/core/command-utils.js';
import { assertImageTag } from '../../lib/core/validation.js';
import { validateGitState } from '../../lib/core/git-utils.js';
import {
  validateReleaseFlags,
  getDeploymentVersion,
  assertReleaseVersionOverride,
} from '../../lib/core/release-utils.js';
import { loadSharedConfiguration } from '../../lib/config/config.js';
import type { ResolvedConfig, ReleaseStrategy, DeployConfigurations } from '../../types/index.js';

interface DeployOptions {
  config?: string;
  environment: string;
  release?: boolean;
  allowOutdated?: boolean;
  allowDirty?: boolean;
  skipHeader?: boolean;
  deployedEnvironments?: string;
  triggeredBy?: string;
  deploymentTimestamp?: string;
  deploymentVersion?: string;
  _resolvedConfig?: ResolvedConfig;
  _startTimeMs?: number;
}

interface GlobalOptions {
  verbose?: boolean;
}

interface EnvironmentConfig {
  requiresRelease?: boolean;
  allowFeatureBranchDeployment?: boolean;
}

/**
 * Register the top-level deploy command and its subcommands.
 *
 * Behavior:
 * - Reads shared + environment overrides via -e/--environment on the parent command
 * - Validates release flags and git state
 * - Computes deployment version and exposes it to subcommands via hidden option
 * - Dynamically loads subcommands from ./subcommands
 *
 * Usage examples:
 *   dotpipeline deploy -e ./profile.dev.json bicep-docker
 *   dotpipeline deploy -e ./profile.prod.json bicep-docker --release
 *   dotpipeline deploy -e ./profile.dev.json docker-local
 *   dotpipeline deploy -e ./profile.dev.json npm-publish
 *
 * @param program CLI root command
 */
export async function addDeployCommands(program: Command): Promise<void> {
  const deployCommand = program
    .command('deploy')
    .description('Deploy the application')
    .allowUnknownOption()
    .allowExcessArguments()
    .option(
      '-c, --config <path>',
      'Path to shared configuration (dotpipeline.yaml|yml). Defaults to CWD',
    )
    .requiredOption('-e, --environment <name>', 'Environment key in environments to apply')
    .option('-r, --release', 'Deploy a release version (requires git tag)')
    .option('-o, --allow-outdated', 'Allow deploying from outdated commit')
    .option('-d, --allow-dirty', 'Allow deploying with unstaged or uncommitted changes')
    .addOption(new Option('--skip-header', 'Skip showing the dotpipeline header').hideHelp())
    .addOption(
      new Option(
        '--deployed-environments <envs>',
        'Comma-separated list of already deployed environments (from pipeline)',
      ).hideHelp(),
    )
    .addOption(
      new Option(
        '--triggered-by <source>',
        'Who triggered this deployment (from pipeline)',
      ).hideHelp(),
    )
    .addOption(
      new Option(
        '--deployment-timestamp <timestamp>',
        'When the original deployment occurred (from pipeline)',
      ).hideHelp(),
    )
    .addOption(new Option('--deployment-version <ver>').hideHelp())
    .hook('preAction', async (thisCommand: Command, actionCommand: Command) => {
      // Skip pre-hook when invoking parent without a subcommand
      if (actionCommand === thisCommand) {
        return;
      }
      const globalOpts = program.opts() as GlobalOptions;
      const isVerbose = globalOpts.verbose || false;
      const spinner = createSpinner({ message: null, isVerbose });
      try {
        // Track start time for duration summary in subcommands
        thisCommand.setOptionValue('_startTimeMs', Date.now());
        const options = thisCommand.opts() as DeployOptions;

        // Header first with subcommand context (unless skipped)
        if (!options.skipHeader) {
          const subName =
            typeof actionCommand?.name === 'function' ? actionCommand.name() : 'deploy';
          const header =
            subName && subName !== 'deploy'
              ? `dotpipeline deploy - ${subName}`
              : 'dotpipeline deploy';
          showHeader(header);
        }

        // Load configuration (shared + environments overrides)
        spinner.start('Loading configuration');
        const config = loadSharedConfiguration(options, isVerbose);
        // expose to subcommands
        thisCommand.setOptionValue('_resolvedConfig', config);
        spinner.succeed('Configuration loaded');
        displayConfigOverrides({ options, context: 'deploy' });

        // Announce resolved environment (case-insensitive match)
        const resolvedEnv = config._resolvedEnvName || options.environment;
        if (resolvedEnv) {
          spinner.info(`Using environment: ${resolvedEnv}`);
        }

        // Validate release flags
        if (config.requiresRelease && !options.release) {
          throw new Error(
            'This environment requires a release deployment. Use the --release flag to deploy.',
          );
        }
        await validateReleaseFlags(options, 'deploy');

        // Validate git state based on target environment requirements
        spinner.start('Validating git state');

        // Get environment-specific requirements
        // The exact key matched by the (case-insensitive) config lookup
        const targetEnvironment = config._resolvedEnvName ?? options.environment;
        const environmentConfig = targetEnvironment
          ? (config.environments?.[targetEnvironment] as EnvironmentConfig | undefined)
          : null;

        // Use environment-specific requirements, fallback to global config
        const environmentRequiresRelease =
          environmentConfig?.requiresRelease ?? config.requiresRelease ?? false;
        const environmentAllowsFeatureBranch =
          environmentConfig?.allowFeatureBranchDeployment ??
          config.allowFeatureBranchDeployment ??
          true;

        // Environment-specific validation takes priority over workflow settings
        const requireMainBranch =
          config.releaseStrategy === 'branch' && options.release
            ? false
            : environmentRequiresRelease || !environmentAllowsFeatureBranch;

        if (targetEnvironment && environmentConfig && isVerbose) {
          console.log(
            chalk.dim(
              `Environment '${targetEnvironment}' requires release: ${environmentRequiresRelease}, allows feature branch: ${environmentAllowsFeatureBranch}`,
            ),
          );
        }

        await validateGitState({
          allowOutdated: options.allowOutdated,
          isRelease: options.release || environmentRequiresRelease,
          allowDirty: options.allowDirty,
          requireMain: requireMainBranch,
          isVerbose,
          releaseStrategy: config.releaseStrategy as ReleaseStrategy | undefined,
          releaseBranchPattern: config.releaseBranchPattern,
        });
        spinner.succeed('Git state validated');

        // Determine deployment version and pass to subcommands (prefer override from workflow)
        let deploymentVersion = options.deploymentVersion;
        if (!deploymentVersion) {
          spinner.start('Determining deployment version');
          deploymentVersion = await getDeploymentVersion({
            isRelease: options.release || environmentRequiresRelease,
            isDirty: options.allowDirty,
            isVerbose,
            releaseStrategy: config.releaseStrategy as ReleaseStrategy | undefined,
            releaseBranchPattern: config.releaseBranchPattern,
          });
          spinner.succeed(`Using deployment version: ${deploymentVersion}`);
        } else {
          // Workflows pass the parent's version to child commands; it must be the
          // version derived from git, so the hidden option can't relabel a build.
          assertReleaseVersionOverride(
            deploymentVersion,
            await getDeploymentVersion({
              isRelease: Boolean(options.release || environmentRequiresRelease),
              isDirty: options.allowDirty,
              isVerbose,
              releaseStrategy: config.releaseStrategy as ReleaseStrategy | undefined,
              releaseBranchPattern: config.releaseBranchPattern,
            }),
            Boolean(options.allowDirty),
          );
          spinner.info(`Using deployment version: ${deploymentVersion}`);
        }
        // set on parent (this command) so subcommands can read command.parent.opts().deploymentVersion
        // Fail early on a malformed version (it becomes a Docker tag and deployment name)
        assertImageTag(deploymentVersion);
        thisCommand.setOptionValue('deploymentVersion', deploymentVersion);
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        spinner?.fail(chalk.red(errorMessage));
        process.exit(1);
      }
    })
    .action(async (options: DeployOptions, command: Command) => {
      // This action handler is only called when NO subcommand is specified
      // E.g., "dotpipeline deploy" without "bicep-docker" or other subcommand
      // If a subcommand is specified, Commander.js routes directly to that subcommand

      const globalOpts = command.parent?.opts() as GlobalOptions | undefined;
      const isVerbose = globalOpts?.verbose || false;

      try {
        // Load configuration (preAction hook doesn't run when no subcommand specified)
        const config = options._resolvedConfig || loadSharedConfiguration(options, isVerbose);

        // Look for subcommand marked as default: true
        let defaultSubcommand: string | null = null;
        if (config?.deploy) {
          const deployConfigs = config.deploy as DeployConfigurations;
          for (const [key, deployConfig] of Object.entries(deployConfigs)) {
            if (deployConfig?.default === true) {
              defaultSubcommand = key;
              break;
            }
          }
        }

        if (defaultSubcommand) {
          console.log(chalk.dim(`Using default deploy subcommand: ${defaultSubcommand}`));

          // Find the subcommand and execute it properly
          const subCmd = command.commands.find((cmd) => cmd.name() === defaultSubcommand);
          if (!subCmd) {
            console.error(
              chalk.red(
                `Default subcommand '${defaultSubcommand}' not found. Make sure it's properly loaded.`,
              ),
            );
            process.exit(1);
          }

          // Use the same approach as the build command and workflow command
          const deployIndex = process.argv.indexOf('deploy');
          if (deployIndex !== -1) {
            const originalArgs = process.argv.slice(deployIndex + 1); // Everything after 'deploy'

            // Re-invoke this same CLI with the default subcommand (see runSelf)

            const deployArgs = ['deploy', defaultSubcommand];

            // Add all the original arguments after the subcommand name
            deployArgs.push(...originalArgs);

            await runSelf(deployArgs);
            return;
          } else {
            console.error(chalk.red('Could not find deploy command in process arguments'));
            process.exit(1);
          }
        }

        // No default found, show help
        const help = command.helpInformation();
        console.error(chalk.red('\nThis command must be invoked with a subcommand.'));
        console.error(help);
        process.exit(1);
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        console.error(chalk.red(`Error: ${errorMessage}`));
        process.exit(1);
      }
    });
  await addSubCommands(deployCommand);
}

async function addSubCommands(deployCommand: Command): Promise<void> {
  // Get __dirname equivalent for ES modules
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);

  // dynamically import all files in the subcommands folder
  const subcommands = fs.readdirSync(path.join(__dirname, 'subcommands'));

  // Load all subcommands synchronously
  for (const subcommand of subcommands) {
    // Handle both .js (production) and .ts (development) files
    if (subcommand.endsWith('.js') || subcommand.endsWith('.ts')) {
      try {
        const subcommandPath = path.join(__dirname, 'subcommands', subcommand);
        // Convert Windows path to proper file:// URL for ES modules
        const fileUrl = pathToFileURL(subcommandPath).href;

        // Use dynamic import and wait for it to complete
        const subcommandModule = (await import(fileUrl)) as {
          addSubCommand: (command: Command) => void;
        };
        subcommandModule.addSubCommand(deployCommand);
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        console.warn(`Failed to load subcommand ${subcommand}:`, errorMessage);
      }
    }
  }
}
