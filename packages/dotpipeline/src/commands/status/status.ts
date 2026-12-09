import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { Command } from 'commander';
import chalk from 'chalk';
import { createSpinner, showHeader } from '../../lib/core/logging-utils.js';
import { loadSharedConfiguration } from '../../lib/config/config.js';
import type { ResolvedConfig } from '../../types/index.js';

interface StatusOptions {
  config?: string;
  environment: string;
  _resolvedConfig?: ResolvedConfig;
}

interface GlobalOptions {
  verbose?: boolean;
}

/**
 * Register the top-level status command and its subcommands.
 *
 * Behavior:
 * - Reads shared + environment overrides via -e/--environment on the parent command
 * - Dynamically loads subcommands from ./subcommands
 *
 * Usage examples:
 *   dotpipeline status -e ./profile.dev.json azure
 *
 * @param program CLI root command
 */
export async function addStatusCommands(program: Command): Promise<void> {
  const statusCommand = program
    .command('status')
    .description('Show the latest deployment status for the environment')
    .option(
      '-c, --config <path>',
      'Path to shared configuration (dotpipeline.yaml|yml). Defaults to CWD',
    )
    .requiredOption('-e, --environment <name>', 'Environment key in environments to apply')
    .hook('preAction', async (thisCommand: Command, actionCommand: Command) => {
      // Skip pre-hook when invoking parent without a subcommand
      if (actionCommand === thisCommand) {
        return;
      }
      const subName = typeof actionCommand?.name === 'function' ? actionCommand.name() : 'status';
      const header =
        subName && subName !== 'status' ? `dotpipeline status - ${subName}` : 'dotpipeline status';
      showHeader(header);
      // Preload shared configuration and pass to subcommands
      const globalOpts = program.opts() as GlobalOptions;
      const isVerbose = globalOpts.verbose || false;
      const spinner = createSpinner({ message: null, isVerbose });
      try {
        spinner.start('Loading configuration');
        const options = thisCommand.opts() as StatusOptions;
        const config = loadSharedConfiguration(options, isVerbose);
        thisCommand.setOptionValue('_resolvedConfig', config);
        spinner.succeed('Configuration loaded');
      } catch (e) {
        const errorMessage = e instanceof Error ? e.message : String(e);
        spinner?.fail(errorMessage);
        process.exit(1);
      }
    })
    .action(async (_options: StatusOptions, command: Command) => {
      const help = command.helpInformation();
      console.error(chalk.red('\nThis command must be invoked with a subcommand.'));
      console.error(help);
      process.exit(1);
    });

  await addSubCommands(statusCommand);
}

async function addSubCommands(statusCommand: Command): Promise<void> {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const subcommands = fs.readdirSync(path.join(__dirname, 'subcommands'));
  for (const subcommand of subcommands) {
    // Handle both .js (production) and .ts (development) files
    if (subcommand.endsWith('.js') || subcommand.endsWith('.ts')) {
      try {
        const subcommandPath = path.join(__dirname, 'subcommands', subcommand);
        // Convert Windows path to proper file:// URL for ES modules
        const fileUrl = pathToFileURL(subcommandPath).href;
        const subcommandModule = (await import(fileUrl)) as {
          addSubCommand: (command: Command) => void;
        };
        subcommandModule.addSubCommand(statusCommand);
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        console.warn(`Failed to load subcommand ${subcommand}:`, errorMessage);
      }
    }
  }
}
