import { verboseLog } from './logging-utils.js';
import semver from 'semver';
import {
  validateBasicGitState,
  fetchLatestChanges,
  getCurrentBranch,
  getCurrentCommit,
  checkBranchUpToDate,
  executeGitCommand,
} from '@immeodk/git-utils';

/**
 * Release tags are `X.Y.Z` or `X.Y.Z-prerelease`, optionally prefixed with
 * `v` (as created by `dotpipeline tag`). Build metadata (`+...`) and semver's
 * other loose forms (`=1.0.0`, surrounding whitespace) are not accepted,
 * because the tag is used verbatim as a Docker image tag.
 */
const RELEASE_TAG_PATTERN = /^v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/**
 * Return the release tag on HEAD. If several valid release tags point at
 * HEAD, the highest version wins. Throws if there is none.
 */
export const getReleaseTag = async (isVerbose = false): Promise<string> => {
  const output = await executeGitCommand(['tag', '--points-at', 'HEAD'], { verbose: isVerbose });
  const tags = (output || '')
    .split(/\r?\n/)
    .map((t) => t.trim())
    .filter((t) => t !== '');
  if (tags.length === 0) {
    throw new Error('No git tag found for the current commit. Releases require a git tag.');
  }
  const [highest] = tags
    .filter((t) => RELEASE_TAG_PATTERN.test(t) && semver.valid(t) !== null)
    .sort((a, b) => semver.rcompare(a, b));
  if (!highest) {
    throw new Error(
      `No release tag on the current commit (found: ${tags.join(', ')}). Expected format: [v]X.Y.Z[-prerelease]`,
    );
  }
  return highest;
};

/**
 * True if `commit` is reachable from `origin/<branch>`. Uses the exact
 * remote-tracking ref, so `release/1.0.0` never matches `x/release/1.0.0`.
 */
export const isOnRemoteBranch = async (
  commit: string,
  branch: string,
  isVerbose = false,
): Promise<boolean> => {
  try {
    await executeGitCommand(
      ['merge-base', '--is-ancestor', commit, `refs/remotes/origin/${branch}`],
      { verbose: isVerbose },
    );
    return true;
  } catch {
    return false;
  }
};

/**
 * True if `refs/tags/<tag>` exists on origin and points at `commit`
 * (peeled for annotated tags).
 */
export const isTagOnRemote = async (
  tag: string,
  commit: string,
  isVerbose = false,
): Promise<boolean> => {
  const ref = `refs/tags/${tag}`;
  const output = await executeGitCommand(['ls-remote', '--tags', 'origin', ref], {
    verbose: isVerbose,
  });
  const refs = new Map(
    (output || '')
      .split(/\r?\n/)
      .map((line) => line.trim().split(/\s+/))
      .filter((parts): parts is [string, string] => parts.length === 2)
      .map(([sha, name]) => [name, sha] as const),
  );
  // Annotated tags list the tag object plus a peeled `^{}` entry with the commit
  const target = refs.get(`${ref}^{}`) ?? refs.get(ref);
  return target !== undefined && target.toLowerCase() === commit.toLowerCase();
};

// Types and interfaces
export interface ValidateGitStateOptions {
  allowOutdated?: boolean | undefined;
  isRelease?: boolean | undefined;
  allowDirty?: boolean | undefined;
  requireMain?: boolean | undefined;
  isVerbose?: boolean | undefined;
  releaseStrategy?: 'tag' | 'branch' | undefined;
  releaseBranchPattern?: string | undefined;
}

/**
 * Validate git repository state for builds and deployments
 */
export const validateGitState = async ({
  allowOutdated = false,
  isRelease = false,
  allowDirty = false,
  requireMain = true,
  isVerbose = false,
  releaseStrategy,
  releaseBranchPattern,
}: ValidateGitStateOptions = {}): Promise<void> => {
  verboseLog({
    message: 'Validating git state',
    isVerbose,
    data: { allowOutdated, isRelease, allowDirty, requireMain },
  });
  const currentBranch = await getCurrentBranch();
  verboseLog({ message: `Current branch: ${currentBranch}`, isVerbose });
  // Tag-triggered CI checkouts are detached ('HEAD'); for releases that is
  // accepted because the origin/main ancestry check below is what counts.
  const isDetached = currentBranch === 'HEAD';
  if (requireMain && currentBranch !== 'main' && !(isRelease && isDetached)) {
    verboseLog({
      message: `Main branch required but current branch is: ${currentBranch}`,
      isVerbose,
    });
    throw new Error('Not on main branch. Current branch: ' + currentBranch);
  }
  await validateBasicGitState({ allowDirty, verbose: isVerbose });
  await fetchLatestChanges('origin', { verbose: isVerbose });
  const localCommit = await getCurrentCommit(false, { verbose: isVerbose });
  if (requireMain && !(await isOnRemoteBranch(localCommit, 'main', isVerbose))) {
    // A local branch merely named 'main' is not enough (and @immeodk/git-utils
    // skips its up-to-date check on CI agents): the commit must be on origin/main.
    throw new Error(
      'The current commit is not on origin/main. Push it to main (or merge your PR) first.',
    );
  }
  if (isRelease) {
    if (releaseStrategy === 'branch') {
      // Ensure branch matches configurable pattern (e.g., release/{version})
      const pattern = releaseBranchPattern || 'release/{version}';
      const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const versionRegex = '(\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?)';
      const regexStr = '^' + escaped.replace('\\{version\\}', versionRegex) + '$';
      const re = new RegExp(regexStr);
      if (!re.test(currentBranch)) {
        throw new Error(
          `Current branch '${currentBranch}' does not match release pattern '${pattern}'.`,
        );
      }
      // Require that the release branch exists on remote. Query and compare
      // the exact ref: a bare name is a suffix pattern for ls-remote.
      const remoteRef = `refs/heads/${currentBranch}`;
      const remoteBranchCheck = await executeGitCommand(
        ['ls-remote', '--heads', 'origin', remoteRef],
        {
          verbose: isVerbose,
        },
      );
      const remoteExists = (remoteBranchCheck || '')
        .split(/\r?\n/)
        .some((line) => line.trim().split(/\s+/)[1] === remoteRef);
      if (!remoteExists) {
        throw new Error(
          `Remote branch 'origin/${currentBranch}' not found. Please push the branch before releasing.`,
        );
      }
      // Ensure commit exists on the corresponding remote branch
      const targetRemote = `origin/${currentBranch}`;
      if (!(await isOnRemoteBranch(localCommit, currentBranch, isVerbose))) {
        throw new Error(
          `Current commit does not exist on remote branch '${targetRemote}'. Please push the branch (or fast-forward it) before releasing.`,
        );
      }
    } else {
      const tag = await getReleaseTag(isVerbose);
      // The tag must be published, and on origin it must point at this commit:
      // a local-only (or locally moved) tag is not a release.
      if (!(await isTagOnRemote(tag, localCommit, isVerbose))) {
        throw new Error(
          `Tag '${tag}' does not exist on origin for the current commit. Push it with: git push origin refs/tags/${tag}`,
        );
      }
      // With requireMain, origin/main ancestry was already checked above.
      if (!requireMain) {
        const containsOutput = await executeGitCommand(
          ['branch', '-r', '--contains', localCommit],
          { verbose: isVerbose },
        );
        if (!containsOutput || !containsOutput.trim()) {
          throw new Error(
            'Current commit does not exist on any remote branch. Please push your changes first.',
          );
        }
      }
    }
  } else if (!allowOutdated) {
    await checkBranchUpToDate(currentBranch, 'origin', { verbose: isVerbose });
    // Also check if feature branches are behind main (unless we're already on main)
    if (currentBranch !== 'main' && currentBranch !== 'master') {
      // Fetch latest main to ensure we have up-to-date information
      await executeGitCommand(['fetch', 'origin', 'main:main'], { verbose: isVerbose });

      // Find the merge base (common ancestor) between current branch and main
      const mergeBase = await executeGitCommand(['merge-base', 'HEAD', 'main'], {
        verbose: isVerbose,
      });

      // Get the latest commit on main
      const mainCommit = await executeGitCommand(['rev-parse', 'main'], { verbose: isVerbose });

      // If merge base is not the same as main's HEAD, then main has new commits
      if (mergeBase !== mainCommit) {
        throw new Error(
          'Your branch is not up-to-date with main. ' +
            'Please merge the latest changes from main into your branch first, or use --allow-outdated to proceed anyway.',
        );
      }
    }
  }
};
