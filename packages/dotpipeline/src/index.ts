#!/usr/bin/env node

import { Command } from 'commander';
import chalk from 'chalk';
import semver from 'semver';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { readFileSync, realpathSync } from 'fs';
import { addDeployCommands } from './commands/deploy/deploy.js';
import { addBuildCommands } from './commands/build/build.js';
import { addStatusCommands } from './commands/status/status.js';
import { addWorkflowCommands } from './commands/workflows/workflows.js';
import { addPipelineCommands } from './commands/pipeline/pipeline.js';
import { addSchemaCommands } from './commands/schema/schema.js';
import { validateGitState, isOnRemoteBranch } from './lib/core/git-utils.js';
import { showHeader, verboseLog, createSpinner } from './lib/core/logging-utils.js';
import { executeGitCommand, getCurrentCommit } from '@immeodk/git-utils';

// On Windows, execa resolves bare command names ('git', 'az', 'docker', 'npm')
// from the current directory before PATH. Without this, a `git.cmd` committed
// to the repository being deployed would run with the operator's credentials.
// Set process-wide so every execa call (including in @immeodk/git-utils) and
// every child process inherits it. No effect on other platforms.
process.env.NoDefaultCurrentDirectoryInExePath = '1';

// Types
interface CliDefaults {
  // Global options
  // environment selection is via -e or --environment on subcommands

  // Build command options
  push: boolean; // -p or --push
  release: boolean; // -r or --release
  allowOutdated: boolean; // -o or --allow-outdated
  allowDirty: boolean; // --allow-dirty
  acrName: string | null; // --acr-name
  dockerfile: string | null; // --dockerfile

  // Deploy command options
  resourceGroup: string | null; // --resource-group
  bicepTemplate: string | null; // --bicep-template
}

interface TagOptions {
  allowDirty?: boolean;
  allowOutdated?: boolean;
  message?: string;
}

interface GlobalOptions {
  verbose?: boolean;
}

interface PackageJson {
  version: string;
  name: string;
}

// Timing utilities are available in utils.ts if needed

// Default values for CLI parameters
const CLI_DEFAULTS: CliDefaults = {
  // Global options
  // environment selection is via -e or --environment on subcommands

  // Build command options
  push: false, // -p or --push
  release: false, // -r or --release
  allowOutdated: false, // -o or --allow-outdated
  allowDirty: false, // --allow-dirty
  acrName: null, // --acr-name
  dockerfile: null, // --dockerfile

  // Deploy command options
  resourceGroup: null, // --resource-group
  bicepTemplate: null, // --bicep-template
};

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Load package.json to get version
const packageJsonPath = join(__dirname, '..', 'package.json');
const packageJson: PackageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8'));

const program = new Command();
program.name('dotpipeline');

// Add global options
program
  .version(packageJson.version, '-v, --version', 'Display version number')
  .option('-V, --verbose', 'Enable verbose logging');

// Global verbose flag
let isVerbose = false;

// Helper to set verbose flag from global options
const setVerboseFlag = (): void => {
  // Check only global verbose flag
  const globalOpts = program.opts() as GlobalOptions;
  isVerbose = globalOpts.verbose || false;
  if (isVerbose) {
    verboseLog({ message: 'Verbose logging enabled', isVerbose });
  }
};

/**
 * A version accepted by `dotpipeline tag`: `X.Y.Z` or `X.Y.Z-prerelease`.
 * With the `v` prefix added this matches what release checks accept
 * (RELEASE_TAG_PATTERN in lib/core/git-utils.ts).
 */
const TAG_VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

export interface ReleaseVersion {
  /** Normalized version without prefix, e.g. `1.0.0` */
  version: string;
  /** Tag name to create, e.g. `v1.0.0` */
  tag: string;
}

/**
 * Normalize user input for `dotpipeline tag` to a version and tag name.
 * Strips one leading `v` or `=`, rejects build metadata (`+...`) because a
 * tag carrying it can never be released, and rejects anything that is not a
 * canonical semver `X.Y.Z[-prerelease]`.
 */
export const normalizeReleaseVersion = (input: string): ReleaseVersion => {
  const version = input.replace(/^[v=]/, '');
  if (version.includes('+')) {
    throw new Error(
      `Invalid version '${input}': build metadata (+...) is not supported in release tags. Expected format: X.Y.Z[-prerelease]`,
    );
  }
  if (!TAG_VERSION_PATTERN.test(version) || semver.valid(version) !== version) {
    throw new Error(`Invalid version '${input}'. Expected format: X.Y.Z[-prerelease]`);
  }
  return { version, tag: `v${version}` };
};

// Tag Command
program
  .command('tag')
  .description('Create and push a new version tag')
  .argument('<version>', 'Version number to tag: X.Y.Z[-prerelease] (e.g. 1.0.0 or 1.0.0-rc.1)')
  .option('-d, --allow-dirty', 'Allow tagging with unstaged or uncommitted changes')
  .option('-o, --allow-outdated', 'Allow tagging from outdated commit')
  .option('-m, --message <message>', 'Custom tag message', (value: string) => value)
  .action(async (versionInput: string, options: TagOptions) => {
    setVerboseFlag();

    // Display header
    showHeader('dotpipeline tag');

    const spinner = createSpinner({ message: null, isVerbose });
    try {
      const { version, tag } = normalizeReleaseVersion(versionInput);

      // Validate git state (this also fetches from origin) - using false for
      // isRelease since we're creating a new tag
      spinner.start('Validating git state');
      await validateGitState({
        allowOutdated: options.allowOutdated || CLI_DEFAULTS.allowOutdated,
        isRelease: false, // isRelease - we don't want to check for existing tags
        allowDirty: options.allowDirty || CLI_DEFAULTS.allowDirty,
        requireMain: true, // requireMain - tags must be created on main branch
        isVerbose,
      });
      // A local branch named 'main' is not enough: the commit being tagged
      // must actually be on origin/main.
      const headCommit = await getCurrentCommit(false, { verbose: isVerbose });
      if (!(await isOnRemoteBranch(headCommit, 'main', isVerbose))) {
        throw new Error('HEAD is not on origin/main. Push it to main before tagging.');
      }
      spinner.succeed('Git state validated');

      // Check if the tag already exists, with or without the 'v' prefix
      const existingTags = (
        await executeGitCommand(['tag', '-l', tag, version], { verbose: isVerbose })
      ).trim();
      if (existingTags) {
        throw new Error(`Tag already exists: ${existingTags.split(/\r?\n/).join(', ')}`);
      }

      // Create tag with custom or default message
      const tagMessage = options.message || `Release version ${version}`;
      spinner.start(`Creating tag ${tag}`);
      await executeGitCommand(['tag', '-a', tag, '-m', tagMessage], {
        verbose: isVerbose,
      });
      spinner.succeed(`Tag ${tag} created`);

      // Push with an explicit ref so a branch with the same name is never pushed
      spinner.start('Pushing tag to remote');
      try {
        await executeGitCommand(['push', 'origin', `refs/tags/${tag}`], { verbose: isVerbose });
      } catch (pushError) {
        // Don't leave a local-only tag behind: it would block the retry with
        // "Tag already exists" and could be mistaken for a release.
        await executeGitCommand(['tag', '-d', tag], { verbose: isVerbose }).catch(() => undefined);
        throw new Error(`Failed to push tag ${tag}; the local tag was removed`, {
          cause: pushError,
        });
      }
      spinner.succeed('Tag pushed to remote');

      console.log(chalk.green('\nTag created and pushed successfully! 🎉'));
      console.log(chalk.bold('\nVersion:'), tag);
      console.log(chalk.bold('Message:'), tagMessage);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      spinner.fail(chalk.red(errorMessage));
      process.exit(1);
    }
  });

await addDeployCommands(program);
await addBuildCommands(program);
await addStatusCommands(program);
await addWorkflowCommands(program);
await addPipelineCommands(program);
addSchemaCommands(program);

/**
 * Parse `argv` and run the matching command. Called by the `dotpipeline.js`
 * wrapper, or below when this module is executed directly.
 */
export const run = async (argv: readonly string[] = process.argv): Promise<void> => {
  await program.parseAsync([...argv]);
};

/**
 * True when this module is the process entry point (`node dist/index.js`,
 * `tsx src/index.ts`), false when it is imported (by the wrapper or tests).
 * Deliberately independent of NODE_ENV/VITEST: an ambient NODE_ENV=test must
 * never turn the CLI into a silent no-op.
 */
const isEntryPoint = (): boolean => {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  const self = realpathSync(__filename);
  // `node dist/index` and `node dist` resolve to this file without the
  // extension appearing in argv[1]; try the forms Node itself would resolve.
  for (const candidate of [entry, `${entry}.js`, join(entry, 'index.js')]) {
    try {
      if (realpathSync(candidate) === self) return true;
    } catch {
      // not this form — try the next one
    }
  }
  return false;
};

if (isEntryPoint()) {
  await run(process.argv);
}
