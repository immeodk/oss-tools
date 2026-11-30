import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { Command, Option } from 'commander';
import chalk from 'chalk';
import { createSpinner, showHeader } from '../../lib/core/logging-utils.js';
import { validateGitState } from '../../lib/core/git-utils.js';
import { loadSharedConfiguration } from '../../lib/config/config.js';
import { getCurrentBranch } from '@immeodk/git-utils';
import type { ResolvedConfig, ReleaseStrategy, PipelineConfigurations } from '../../types/index.js';

interface PipelineOptions {
  config?: string;
  deployedEnvironments?: string;
  deploymentVersion?: string;
  triggeredBy?: string;
  deploymentTimestamp?: string;
  allowDirty?: boolean;
  allowOutdated?: boolean;
  skipGitValidation?: boolean;
  skipHeader?: boolean;
  _resolvedConfig?: ResolvedConfig;
  _startTimeMs?: number;
}

interface GlobalOptions {
  verbose?: boolean;
}

/**
 * Register the top-level pipeline command and its subcommands.
 *
 * Behavior:
 * - Supports multiple pipeline platforms (azdo, github, etc.)
 * - Uses default platform from configuration when no explicit platform specified
 * - Dynamically loads subcommands from ./subcommands
 *
 * Usage examples:
 *   dotpipeline pipeline run
 *   dotpipeline pipeline azdo run
 *   dotpipeline pipeline status
 *   dotpipeline pipeline azdo status
 *
 * @param program CLI root command
 */
export async function addPipelineCommands(program: Command): Promise<void> {
  const pipelineCommand = program
    .command('pipeline')
    .description('Pipeline operations (run, status, list)')
    .allowUnknownOption()
    .option(
      '-c, --config <path>',
      'Path to shared configuration (dotpipeline.yaml|yml). Defaults to CWD',
    )
    .option(
      '--deployed-environments <envs>',
      'Comma-separated list of already deployed environments',
    )
    .option('--deployment-version <version>', 'Deployment version to pass to pipeline')
    .option('--triggered-by <source>', 'Who triggered this (default: local)')
    .option('--deployment-timestamp <timestamp>', 'When deployment occurred')
    .option('--allow-dirty', 'Allow triggering pipeline with uncommitted changes')
    .option('--allow-outdated', 'Allow triggering pipeline with unpushed commits')
    .addOption(
      new Option(
        '--skip-git-validation',
        'Skip git validation (used when called from workflow)',
      ).hideHelp(),
    )
    .addOption(new Option('--skip-header', 'Skip showing the dotpipeline header').hideHelp())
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
        const options = thisCommand.opts() as PipelineOptions;

        // Header first with subcommand context (unless skipped)
        if (!options.skipHeader) {
          const subName =
            typeof actionCommand?.name === 'function' ? actionCommand.name() : 'pipeline';
          const header =
            subName && subName !== 'pipeline'
              ? `dotpipeline pipeline - ${subName}`
              : 'dotpipeline pipeline';
          showHeader(header);
        }

        // Load configuration
        spinner.start('Loading configuration');
        const config = loadSharedConfiguration(options, isVerbose);
        // expose to subcommands
        thisCommand.setOptionValue('_resolvedConfig', config);
        spinner.succeed('Configuration loaded');

        // Git safety checks (skip if already validated by workflow)
        if (!options.skipGitValidation) {
          // Pipeline is agnostic - use basic validation
          spinner.start('Validating git state');
          await validateGitState({
            allowOutdated: options.allowOutdated,
            isRelease: false, // Pipeline triggers are not releases by themselves
            allowDirty: options.allowDirty,
            requireMain: false, // Allow triggering from any branch but warn
            isVerbose,
            releaseStrategy: config.releaseStrategy as ReleaseStrategy | undefined,
            releaseBranchPattern: config.releaseBranchPattern,
          });

          // Additional pipeline-specific warning for non-main branches
          const currentBranch = await getCurrentBranch({ verbose: isVerbose });
          const mainBranches = ['main', 'master'];
          if (!mainBranches.includes(currentBranch)) {
            console.log(
              chalk.yellow(
                `\n⚠️  Warning: You are on branch '${currentBranch}', not on main/master.`,
              ),
            );
            console.log(
              chalk.dim('   Pipelines triggered from feature branches might behave differently.'),
            );
          }

          spinner.succeed('Git state validated');
        }
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        spinner?.fail(chalk.red(errorMessage));
        process.exit(1);
      }
    })
    .action(async (options: PipelineOptions, command: Command) => {
      // This action handler is only called when NO subcommand is specified
      // E.g., "dotpipeline pipeline" without "azdo" or other subcommand
      // If a subcommand is specified, Commander.js routes directly to that subcommand

      try {
        const parentOpts = command.parent?.opts() as GlobalOptions | undefined;
        // Load configuration (preAction hook doesn't run when no subcommand specified)
        const config =
          options._resolvedConfig || loadSharedConfiguration(options, parentOpts?.verbose || false);

        // Look for pipeline platform marked as default: true
        let defaultPlatform: string | null = null;
        if (config?.pipelines) {
          const pipelineConfigs = config.pipelines as PipelineConfigurations;
          for (const [key, pipelineConfig] of Object.entries(pipelineConfigs)) {
            if (pipelineConfig?.default === true) {
              defaultPlatform = key;
              break;
            }
          }
        }

        if (defaultPlatform) {
          console.log(chalk.dim(`Using default pipeline platform: ${defaultPlatform}`));

          // Find the subcommand and execute it properly
          const subCmd = command.commands.find((cmd) => cmd.name() === defaultPlatform);
          if (!subCmd) {
            console.error(
              chalk.red(
                `Default platform '${defaultPlatform}' not found. Make sure it's properly loaded.`,
              ),
            );
            process.exit(1);
          }

          // Create proper argument array for the subcommand
          const pipelineIndex = process.argv.indexOf('pipeline');
          if (pipelineIndex !== -1) {
            const originalArgs = process.argv.slice(pipelineIndex + 1); // Everything after 'pipeline'

            // Filter out parent-level options that the subcommand doesn't know about
            const parentOptions = [
              '--allow-dirty',
              '-d',
              '--allow-outdated',
              '-o',
              '--release',
              '-r',
              '--config',
              '-c',
              '--environment',
              '-e',
            ];
            const filteredArgs: string[] = [];

            for (let i = 0; i < originalArgs.length; i++) {
              const arg = originalArgs[i];
              if (arg && parentOptions.includes(arg)) {
                // Skip this argument and its value if it has one
                if (
                  ['--config', '-c', '--environment', '-e'].includes(arg) &&
                  i + 1 < originalArgs.length &&
                  originalArgs[i + 1] &&
                  !originalArgs[i + 1]!.startsWith('-')
                ) {
                  i++; // Skip the next argument too (the value)
                }
              } else if (arg) {
                filteredArgs.push(arg);
              }
            }

            // The pipeline command structure is: pipeline <platform> <action> [args]
            // Default to 'run' action if no action is specified
            const subcommandArgs = ['pipeline', defaultPlatform, 'run', ...filteredArgs];

            // Parse the subcommand directly to avoid infinite recursion
            await subCmd.parseAsync(subcommandArgs, { from: 'user' });
            return;
          } else {
            console.error(chalk.red('Could not find pipeline command in process arguments'));
            process.exit(1);
          }
        }

        // No default found, show help
        const help = command.helpInformation();
        console.error(chalk.red('\\nThis command must be invoked with a platform subcommand.'));
        console.error(help);
        process.exit(1);
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        console.error(chalk.red(`Error: ${errorMessage}`));
        process.exit(1);
      }
    });

  await addSubCommands(pipelineCommand);
}

async function addSubCommands(pipelineCommand: Command): Promise<void> {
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
        subcommandModule.addSubCommand(pipelineCommand);
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        console.warn(`Failed to load pipeline subcommand ${subcommand}:`, errorMessage);
      }
    }
  }
}
