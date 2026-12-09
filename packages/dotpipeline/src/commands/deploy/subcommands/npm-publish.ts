import fs from 'fs';
import path from 'path';
import { createSpinner } from '../../../lib/core/logging-utils.js';
import { executeCommand } from '../../../lib/core/command-utils.js';
import { findRepositoryRoot, resolveRepositoryPath } from '../../../lib/core/repo-paths.js';
import { quoteForLog } from '../../../lib/core/validation.js';
import type { Command } from 'commander';

interface NpmPublishOptions {
  allowRepositoryRegistry?: boolean;
}

interface PackageManifest {
  name?: unknown;
  version?: unknown;
  publishConfig?: unknown;
}

/** `publishConfig` keys that don't affect where the package or the token goes. */
const SAFE_PUBLISH_CONFIG_KEYS = new Set(['access', 'tag', 'provenance']);

/**
 * npm configuration committed to the repository that could redirect where the
 * package — and the npm auth token — is sent: a registry, proxy, CA or TLS
 * setting in an `.npmrc`, or a `publishConfig` override. This is a
 * default-deny check: any `.npmrc` with settings, and any `publishConfig` key
 * other than `access`/`tag`/`provenance`, counts.
 */
export function findRepositoryNpmConfig(
  manifest: PackageManifest,
  npmrcContents: ReadonlyArray<{ file: string; content: string }>,
): string[] {
  const found: string[] = [];
  if (manifest.publishConfig !== undefined) {
    const keys =
      manifest.publishConfig !== null && typeof manifest.publishConfig === 'object'
        ? Object.keys(manifest.publishConfig)
        : ['(not an object)'];
    const unsafe = keys.filter((k) => !SAFE_PUBLISH_CONFIG_KEYS.has(k));
    if (unsafe.length > 0) {
      found.push(`package.json publishConfig (${unsafe.join(', ')})`);
    }
  }
  for (const { file, content } of npmrcContents) {
    const hasSettings = content
      .split(/\r?\n/)
      .map((l) => l.trim())
      .some((l) => l !== '' && !l.startsWith('#') && !l.startsWith(';'));
    if (hasSettings) found.push(file);
  }
  return found;
}

/**
 * For release deployments the published version must be the release version
 * (tag strategy: `X.Y.Z` / `vX.Y.Z`; branch strategy: `X.Y.Z.<commit>`).
 * Dirty releases and non-matching versions are refused.
 */
export function assertPublishVersionMatchesRelease(
  packageVersion: string,
  deploymentVersion: string,
): void {
  const release = deploymentVersion.replace(/^v/, '');
  const isFullVersion = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(packageVersion);
  if (/-dirty-[0-9a-z]+$/.test(release)) {
    throw new Error(
      `Refusing to publish a release built from a dirty working tree (${deploymentVersion})`,
    );
  }
  if (!isFullVersion || (release !== packageVersion && !release.startsWith(`${packageVersion}.`))) {
    throw new Error(
      `package.json version ${quoteForLog(packageVersion)} does not match the release version ${deploymentVersion}`,
    );
  }
}

/** Directories from `start` up to and including `root`. */
export function directoriesUpTo(start: string, root: string): string[] {
  const dirs: string[] = [];
  let dir = path.resolve(start);
  const top = path.resolve(root);
  for (;;) {
    dirs.push(dir);
    if (dir === top) break;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return dirs;
}

/** Hide credentials embedded in a registry URL before printing it. */
const redactUrl = (url: string): string => url.replace(/(\/\/)[^/@\s]+@/, '$1***@');

const readIfExists = (file: string): string | undefined =>
  fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined;

function readManifest(): { name: string; version: string; manifest: PackageManifest } {
  const manifestPath = resolveRepositoryPath('package.json', 'package.json');
  const text = readIfExists(manifestPath);
  if (text === undefined) throw new Error('No package.json in the current directory');
  let manifest: PackageManifest;
  try {
    manifest = JSON.parse(text) as PackageManifest;
  } catch (error) {
    // Never quote the file: report only that it is invalid.
    throw new Error('package.json is not valid JSON', { cause: error });
  }
  const { name, version } = manifest;
  if (typeof name !== 'string' || typeof version !== 'string' || !name || !version) {
    throw new Error('package.json must define name and version');
  }
  return { name, version, manifest };
}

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
      'Allow npm settings committed to the repository (.npmrc files, publishConfig)',
    )
    .action(async (options: NpmPublishOptions, command: Command) => {
      const spinner = createSpinner({ message: null, isVerbose: false });
      try {
        const parentOpts = command.parent?.opts() as
          { release?: boolean; deploymentVersion?: string } | undefined;

        const { name, version, manifest } = readManifest();

        const root = findRepositoryRoot();
        const npmrcFiles = directoriesUpTo(process.cwd(), root)
          .map((dir) => path.join(dir, '.npmrc'))
          .map((file) => ({ file: path.relative(root, file) || file, content: readIfExists(file) }))
          .filter((f): f is { file: string; content: string } => f.content !== undefined);
        const repositoryConfig = findRepositoryNpmConfig(manifest, npmrcFiles);
        if (repositoryConfig.length > 0 && !options.allowRepositoryRegistry) {
          throw new Error(
            `The repository contains npm settings that could change where the package and your npm token are sent: ${repositoryConfig.join('; ')}. ` +
              'Review them and re-run with --allow-repository-registry if they are intended.',
          );
        }

        if (parentOpts?.release) {
          if (!parentOpts.deploymentVersion) {
            throw new Error('Release version not provided by parent command');
          }
          assertPublishVersionMatchesRelease(version, parentOpts.deploymentVersion);
        }

        const registry = redactUrl(
          await executeCommand({ command: 'npm', args: ['config', 'get', 'registry'] }),
        );
        const target = `${quoteForLog(name)}@${quoteForLog(version)} to ${registry}`;
        spinner.start(`Publishing ${target}`);
        await executeCommand({ command: 'npm', args: ['publish'], isVerbose: false });
        spinner.succeed(`Published ${target}`);
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        spinner?.fail(errorMessage);
        process.exit(1);
      }
    });
}
