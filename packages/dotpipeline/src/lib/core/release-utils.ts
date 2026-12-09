import { verboseLog } from './logging-utils.js';
import chalk from 'chalk';
import inquirer from 'inquirer';
import semver from 'semver';
import { getCurrentBranch, getCurrentCommit, executeGitCommand } from '@immeodk/git-utils';
import { getReleaseTag } from './git-utils.js';

/**
 * Generate a compact, Docker tag-compliant timestamp for dirty builds
 * Short base36-encoded UTC epoch seconds (e.g., "l5hd8u").
 */
const generateDirtyTimestamp = (): string => {
  return Math.floor(Date.now() / 1000).toString(36);
};

/**
 * Generate deployment name with version, flags, and timestamp
 */
export const generateDeploymentName = (
  deploymentVersion: string,
  deploymentFlags: string,
  isVerbose = false,
  verbose = verboseLog,
): string => {
  verbose({
    message: 'Generating deployment name',
    isVerbose,
    data: { deploymentVersion, deploymentFlags },
  });
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const basePrefix = 'dp-';
  const flagsSuffix = deploymentFlags ? `-${deploymentFlags}` : '';
  const fixedLength = basePrefix.length + flagsSuffix.length + 1 + timestamp.length;
  const maxVersionLength = 64 - fixedLength;
  let truncatedVersion = deploymentVersion;
  if (deploymentVersion.length > maxVersionLength) {
    const commitHashMatch = deploymentVersion.match(/\.([a-f0-9]+)$/);
    if (commitHashMatch) {
      const commitHash = commitHashMatch[0];
      const versionWithoutHash = deploymentVersion.substring(
        0,
        deploymentVersion.length - commitHash.length,
      );
      const availableForVersion = maxVersionLength - commitHash.length;
      truncatedVersion =
        availableForVersion > 0
          ? versionWithoutHash.substring(0, availableForVersion) + commitHash
          : deploymentVersion.substring(0, maxVersionLength);
    } else {
      truncatedVersion = deploymentVersion.substring(0, maxVersionLength);
    }
    verbose({
      message: `Version truncated from '${deploymentVersion}' to '${truncatedVersion}'`,
      isVerbose,
    });
  }
  const finalName = `${basePrefix}${truncatedVersion}${flagsSuffix}-${timestamp}`;
  verbose({
    message: `Generated deployment name: ${finalName} (length: ${finalName.length}/64)`,
    isVerbose,
  });
  return finalName;
};

// Types and interfaces
export interface GetDeploymentVersionOptions {
  isRelease?: boolean | undefined;
  isDirty?: boolean | undefined;
  isVerbose?: boolean | undefined;
  releaseStrategy?: 'tag' | 'branch' | undefined;
  releaseBranchPattern?: string | undefined;
}

/**
 * Validate release flags with user confirmation prompts
 */
export const validateReleaseFlags = async (
  options: { release?: boolean; allowDirty?: boolean; allowOutdated?: boolean },
  context = 'build',
): Promise<void> => {
  if (!options.release) return;
  if (options.allowDirty) {
    const { confirm } = await inquirer.prompt([
      {
        type: 'confirm',
        name: 'confirm',
        message: chalk.yellow(
          `Warning: You are creating a ${context} with uncommitted changes. This is not recommended. Continue?`,
        ),
        default: false,
      },
    ]);
    if (!confirm) throw new Error('Operation cancelled by user');
  }
  if (options.allowOutdated) {
    const { confirm } = await inquirer.prompt([
      {
        type: 'confirm',
        name: 'confirm',
        message: chalk.yellow(
          `Warning: You are creating a ${context} from an outdated branch. This is not recommended. Continue?`,
        ),
        default: false,
      },
    ]);
    if (!confirm) throw new Error('Operation cancelled by user');
  }
};

/**
 * Generate deployment version based on git state and release strategy
 */
export const getDeploymentVersion = async ({
  isRelease = false,
  isDirty = false,
  isVerbose = false,
  releaseStrategy,
  releaseBranchPattern,
}: GetDeploymentVersionOptions = {}): Promise<string> => {
  verboseLog({ message: `Generating deployment version (isRelease: ${isRelease})`, isVerbose });
  if (isRelease) {
    if (releaseStrategy === 'branch') {
      const currentBranch = await getCurrentBranch({ verbose: isVerbose });
      const pattern = releaseBranchPattern || 'release/{version}';
      const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      let versionBase: string;
      if (pattern.includes('{version}')) {
        const versionRegex = '(\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?)';
        const regexStr = '^' + escaped.replace('\\{version\\}', versionRegex) + '$';
        const re = new RegExp(regexStr);
        const m = currentBranch.match(re);
        if (!m)
          throw new Error(
            `Current branch '${currentBranch}' does not match release pattern '${pattern}'.`,
          );
        const extracted = m[1] || '';
        if (!semver.valid(extracted))
          throw new Error(`Extracted version '${extracted}' is not valid semver.`);
        versionBase = extracted;
      } else {
        // Exact match to a fixed branch name (no version placeholder)
        const regexStr = '^' + escaped + '$';
        const re = new RegExp(regexStr);
        if (!re.test(currentBranch)) {
          throw new Error(
            `Current branch '${currentBranch}' does not match release pattern '${pattern}'.`,
          );
        }
        // Use branch name directly; sanitize for image tag safety
        const sanitized = currentBranch
          .toLowerCase()
          .replace(/[^a-z0-9.-]/g, '-')
          .replace(/-+/g, '-')
          .replace(/^-|-$/g, '');
        versionBase = sanitized || 'release';
      }
      const commitHash = await getCurrentCommit(true, { verbose: isVerbose });
      let out = `${versionBase}.${commitHash}`;
      if (isDirty) out = `${out}-dirty-${generateDirtyTimestamp()}`;
      verboseLog({ message: `Using release version from branch: ${out}`, isVerbose });
      return out;
    } else {
      const tag = await getReleaseTag(isVerbose);
      // A dirty tree must never ship under a clean release version
      const out = isDirty ? `${tag}-dirty-${generateDirtyTimestamp()}` : tag;
      verboseLog({ message: `Using release version: ${out}`, isVerbose });
      return out;
    }
  }
  // Non-release: compute from latest tag, branch and commit
  const tags = await executeGitCommand(['tag', '-l'], { verbose: isVerbose });
  const latestVersion =
    (tags
      ? tags
          .split('\n')
          .filter((t: string) => semver.valid(t))
          .sort((a: string, b: string) => semver.rcompare(a, b))[0]
      : null) || '0.0.0';
  const baseVersion = semver.inc(latestVersion, 'patch') || '0.0.1';
  const commitHash = await getCurrentCommit(true, { verbose: isVerbose });
  const currentBranch = await getCurrentBranch({ verbose: isVerbose });
  let version: string;
  if (currentBranch === 'main') {
    version = `${baseVersion}-beta.${commitHash}`;
    if (isDirty) {
      version = `${version}-dirty-${generateDirtyTimestamp()}`;
    }
  } else {
    let branchName = currentBranch.toLowerCase();
    const commonPrefixes = [
      'feature/',
      'features/',
      'bug/',
      'bugs/',
      'bugfix/',
      'bugfixes/',
      'hotfix/',
      'hotfixes/',
      'fix/',
      'fixes/',
    ];
    for (const prefix of commonPrefixes) {
      if (branchName.startsWith(prefix)) {
        branchName = branchName.substring(prefix.length);
        break;
      }
    }
    let sanitizedBranch = branchName
      .replace(/[^a-z0-9.-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');
    const maxBranchLength = 10;
    if (sanitizedBranch.length > maxBranchLength)
      sanitizedBranch = sanitizedBranch.substring(0, maxBranchLength);
    version = `${baseVersion}-${sanitizedBranch}.${commitHash}`;
    if (isDirty) {
      version = `${version}-dirty-${generateDirtyTimestamp()}`;
    }
  }
  verboseLog({ message: `Generated non-release version: ${version}`, isVerbose });
  return version;
};

const DIRTY_SUFFIX = /-dirty-[0-9a-z]+$/;

/**
 * For releases, a `--deployment-version` override (passed by workflows to
 * their child commands) must match the version derived from git. Otherwise
 * the hidden option could label any build — e.g. a dirty tree — as a clean
 * release. The dirty timestamp may differ between parent and child, so only
 * the base must match, and a dirty build must keep its `-dirty-` marker.
 */
export const assertReleaseVersionOverride = (
  override: string,
  expected: string,
  isDirty: boolean,
): void => {
  const base = (v: string): string => v.replace(DIRTY_SUFFIX, '');
  if (base(override) !== base(expected) || (isDirty && !DIRTY_SUFFIX.test(override))) {
    throw new Error(
      `--deployment-version '${override}' does not match the release version '${expected}' derived from git`,
    );
  }
};
