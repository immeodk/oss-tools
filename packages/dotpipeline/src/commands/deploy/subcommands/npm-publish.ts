import fs from 'fs';
import path from 'path';
import { createSpinner } from '../../../lib/core/logging-utils.js';
import { executeCommand } from '../../../lib/core/command-utils.js';
import { findRepositoryRoot } from '../../../lib/core/repo-paths.js';
import type { Command } from 'commander';

interface NpmPublishOptions {
  allowRepositoryRegistry?: boolean;
}

interface PackageManifest {
  name?: string;
  version?: string;
  publishConfig?: { registry?: string };
}

/**
 * Settings committed to the repository that would redirect where the package
 * — and the npm auth token — is sent. They come from the checked-out branch,
 * so they are refused unless explicitly allowed.
 */
export function findRepositoryRegistryOverrides(
  manifest: PackageManifest,
  npmrcContents: ReadonlyArray<{ file: string; content: string }>,
): string[] {
  const found: string[] = [];
  if (manifest.publishConfig?.registry) {
    found.push(`package.json publishConfig.registry (${manifest.publishConfig.registry})`);
  }
  for (const { file, content } of npmrcContents) {
    const lines = content
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l !== '' && !l.startsWith('#') && !l.startsWith(';'));
    if (lines.some((l) => /^(@[^:]+:)?registry\s*=/.test(l) || /_authToken\s*=/.test(l))) {
      found.push(`${file} (registry or _authToken setting)`);
    }
  }
  return found;
}

/**
 * For release deployments the published version must be the release version
 * (tag strategy: `X.Y.Z` / `vX.Y.Z`; branch strategy: `X.Y.Z.<commit>`).
 * Dirty or non-matching versions are refused.
 */
export function assertPublishVersionMatchesRelease(
  packageVersion: string,
  deploymentVersion: string,
): void {
  const release = deploymentVersion.replace(/^v/, '');
  const isFullVersion = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(packageVersion);
  if (!isFullVersion || (release !== packageVersion && !release.startsWith(`${packageVersion}.`))) {
    throw new Error(
      `package.json version ${packageVersion} does not match the release version ${deploymentVersion}`,
    );
  }
}

const readIfExists = (file: string): string | undefined =>
  fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined;

/**
 * Deploy subcommand: npm-publish
 * - Publishes the package in the current directory using the npm registry and
 *   credentials from the user's own npm configuration
 * - Runs that package's npm lifecycle scripts (as `npm publish` always does)
 *
 * Usage:
 *   dotpipeline deploy -e <env> npm-publish
 */
export function addSubCommand(deployCommand: Command): void {
  deployCommand
    .command('npm-publish')
    .description('Publish current package to npm registry')
    .option(
      '--allow-repository-registry',
      'Allow a registry/_authToken set by the repository (.npmrc or publishConfig.registry)',
    )
    .action(async (options: NpmPublishOptions, command: Command) => {
      const spinner = createSpinner({ message: null, isVerbose: false });
      try {
        const parentOpts = command.parent?.opts() as
          { release?: boolean; deploymentVersion?: string } | undefined;

        const manifestText = readIfExists(path.join(process.cwd(), 'package.json'));
        if (!manifestText) throw new Error('No package.json in the current directory');
        const manifest = JSON.parse(manifestText) as PackageManifest;
        if (!manifest.name || !manifest.version) {
          throw new Error('package.json must define name and version');
        }

        const root = findRepositoryRoot();
        const npmrcFiles = [...new Set([process.cwd(), root])]
          .map((dir) => path.join(dir, '.npmrc'))
          .map((file) => ({ file: path.relative(root, file) || file, content: readIfExists(file) }))
          .filter((f): f is { file: string; content: string } => f.content !== undefined);
        const overrides = findRepositoryRegistryOverrides(manifest, npmrcFiles);
        if (overrides.length > 0 && !options.allowRepositoryRegistry) {
          throw new Error(
            `The repository sets where the package is published: ${overrides.join('; ')}. ` +
              'Review it and re-run with --allow-repository-registry if it is intended.',
          );
        }

        if (parentOpts?.release) {
          if (!parentOpts.deploymentVersion) {
            throw new Error('Release version not provided by parent command');
          }
          assertPublishVersionMatchesRelease(manifest.version, parentOpts.deploymentVersion);
        }

        const registry = await executeCommand({
          command: 'npm',
          args: ['config', 'get', 'registry'],
        });
        spinner.start(`Publishing ${manifest.name}@${manifest.version} to ${registry}`);
        await executeCommand({ command: 'npm', args: ['publish'], isVerbose: false });
        spinner.succeed(`Published ${manifest.name}@${manifest.version} to ${registry}`);
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        spinner?.fail(errorMessage);
        process.exit(1);
      }
    });
}
