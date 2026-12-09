import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { Command, Option } from 'commander';
import { createSpinner, displayConfigOverrides, showHeader } from '../../lib/core/logging-utils.js';
import { runSelf } from '../../lib/core/command-utils.js';
import { assertImageTag } from '../../lib/core/validation.js';
import { validateGitState } from '../../lib/core/git-utils.js';
import {
  validateReleaseFlags,
  getDeploymentVersion,
  assertReleaseVersionOverride,
} from '../../lib/core/release-utils.js';
import chalk from 'chalk';
import { loadSharedConfiguration } from '../../lib/config/config.js';
import type { ResolvedConfig, ReleaseStrategy, BuildConfigurations } from '../../types/index.js';

interface BuildOptions {
  config?: string;
  release?: boolean;
  allowOutdated?: boolean;
  allowDirty?: boolean;
  skipHeader?: boolean;
  deploymentVersion?: string;
  _resolvedConfig?: ResolvedConfig;
  _startTimeMs?: number;
}

interface GlobalOptions {
  verbose?: boolean;
}

/**
 * Register the top-level build command and its subcommands.
 *
 * Behavior:
 * - Reads shared + environment config via -e/--environment-file on the parent command
 * - Validates release flags and git state (using utils)
 * - Computes deployment version and exposes it to subcommands via hidden option
 * - Dynamically loads subcommands from ./subcommands
 *
 * Usage examples:
 *   dotpipeline build -e ./profile.dev.json docker-acr --push
 *   dotpipeline build -e ./profile.prod.json docker-acr --release
 *
 * @param program CLI root command
 */
export async function addBuildCommands(program: Command): Promise<void> {
  const buildCommand = program
    .command('build')
    .description('Build the application')
    .allowUnknownOption()
    .allowExcessArguments()
    .option(
      '-c, --config <path>',
      'Path to shared configuration (dotpipeline.yaml|yml). Defaults to CWD',
    )
    .option('-r, --release', 'Build a release version')
    .option('-o, --allow-outdated', 'Allow building from outdated commit')
    .option('-d, --allow-dirty', 'Allow building with unstaged or uncommitted changes')
    .addOption(new Option('--deployment-version <ver>').hideHelp())
    .addOption(new Option('--skip-header', 'Skip showing the dotpipeline header').hideHelp())
    .hook('preAction', async (thisCommand: Command, actionCommand: Command) => {
      // Skip pre-hook when invoking parent without a subcommand
      if (actionCommand === thisCommand) {
        return;
      }
      const globalOpts = program.opts() as GlobalOptions;
      const isVerbose = globalOpts.verbose || false;
      // Track start time for duration summary in subcommands
      thisCommand.setOptionValue('_startTimeMs', Date.now());
      const options = thisCommand.opts() as BuildOptions;

      // Header first with subcommand context (unless skipped)
      if (!options.skipHeader) {
        const subName = typeof actionCommand?.name === 'function' ? actionCommand.name() : 'build';
        const header =
          subName && subName !== 'build' ? `dotpipeline build - ${subName}` : 'dotpipeline build';
        showHeader(header);
      }

      // Validates general git state and release state
      const spinner = createSpinner({ message: null, isVerbose });
      try {
        spinner.start('Loading configuration');
        const config = loadSharedConfiguration(options, isVerbose);
        // expose to subcommands
        thisCommand.setOptionValue('_resolvedConfig', config);
        spinner.succeed('Configuration loaded');
        displayConfigOverrides({ options, context: 'build' });

        // Builds are not environment-scoped, so `requiresRelease` (only allowed
        // under environments.<env>) is enforced by `deploy -e <env>`, not here.
        await validateReleaseFlags(options, 'build');

        spinner.start('Validating git state');
        await validateGitState({
          allowOutdated: options.allowOutdated,
          isRelease: options.release,
          allowDirty: options.allowDirty,
          requireMain: false,
          isVerbose: isVerbose,
          releaseStrategy: config.releaseStrategy as ReleaseStrategy | undefined,
          releaseBranchPattern: config.releaseBranchPattern,
        });
        spinner.succeed('Git state validated');
        // Get deployment version (use provided override if present, e.g., from workflow)
        let deploymentVersion = options.deploymentVersion;
        if (!deploymentVersion) {
          spinner.start('Determining deployment version');
          deploymentVersion = await getDeploymentVersion({
            isRelease: options.release,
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
              isRelease: Boolean(options.release),
              isDirty: options.allowDirty,
              isVerbose,
              releaseStrategy: config.releaseStrategy as ReleaseStrategy | undefined,
              releaseBranchPattern: config.releaseBranchPattern,
            }),
            Boolean(options.allowDirty),
          );
          spinner.info(`Using deployment version: ${deploymentVersion}`);
        }

        // Parse deployment version to options
        // Fail early on a malformed version (it becomes a Docker tag and deployment name)
        assertImageTag(deploymentVersion);
        thisCommand.setOptionValue('deploymentVersion', deploymentVersion);
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        spinner?.fail(chalk.red(errorMessage));
        process.exit(1);
      }
    })
    .action(async (options: BuildOptions, command: Command) => {
      // This action handler is only called when NO subcommand is specified
      // E.g., "dotpipeline build" without "docker-acr" or other subcommand
      // If a subcommand is specified, Commander.js routes directly to that subcommand

      try {
        const parentOpts = command.parent?.opts() as GlobalOptions | undefined;
        // Load configuration (preAction hook doesn't run when no subcommand specified)
        const config =
          options._resolvedConfig || loadSharedConfiguration(options, parentOpts?.verbose || false);

        // Look for subcommand marked as default: true
        let defaultSubcommand: string | null = null;
        if (config?.build) {
          const buildConfigs = config.build as BuildConfigurations;
          for (const [key, buildConfig] of Object.entries(buildConfigs)) {
            if (buildConfig?.default === true) {
              defaultSubcommand = key;
              break;
            }
          }
        }

        if (defaultSubcommand) {
          console.log(chalk.dim(`Using default build subcommand: ${defaultSubcommand}`));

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

          // Create proper argument array for the subcommand
          const buildIndex = process.argv.indexOf('build');
          if (buildIndex !== -1) {
            const originalArgs = process.argv.slice(buildIndex + 1); // Everything after 'build'

            // Re-invoke this same CLI with the default subcommand (see runSelf)

            const buildArgs = ['build', defaultSubcommand];

            // Add all the original arguments after the subcommand name
            buildArgs.push(...originalArgs);

            await runSelf(buildArgs);
            return;
          } else {
            console.error(chalk.red('Could not find build command in process arguments'));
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
  await addSubCommands(buildCommand);
}

async function addSubCommands(buildCommand: Command): Promise<void> {
  // Get __dirname equivalent for ES modules
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);

  // dynamically import all files in the subcommands folder
  const subcommandsPath = path.join(__dirname, 'subcommands');

  try {
    const subcommands = fs.readdirSync(subcommandsPath);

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
          subcommandModule.addSubCommand(buildCommand);
        } catch (error) {
          const errorMessage = error instanceof Error ? error.message : String(error);
          console.warn(`Failed to load subcommand ${subcommand}:`, errorMessage);
        }
      }
    }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    console.warn(`Failed to read subcommands directory: ${errorMessage}`);
  }
}
