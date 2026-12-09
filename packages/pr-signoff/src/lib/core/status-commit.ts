import fs from 'fs';
import { z } from 'zod';
import { isAzureDevOpsPipeline, isGitHubActions, readEnv } from '../config/env.js';
import { isFullCommitSha } from '../config/validation.js';
import { SignoffError } from '../errors.js';
import { describeError } from './error-message.js';

/**
 * Decide which commit a signoff status is posted to.
 *
 * - No PR head known (local run): the checked-out commit.
 * - The checked-out commit is the PR head: that commit.
 * - The checked-out commit is a merge commit with the PR head as a parent
 *   (GitHub Actions `refs/pull/N/merge`, Azure DevOps PR builds): the PR head.
 *   The validated tree contains the head, and the platform evaluates
 *   required checks on the head, not the synthetic merge commit.
 * - Anything else: refuse, since the status would vouch for code that wasn't
 *   validated.
 */
export function selectStatusCommit(input: {
  headSha: string;
  headParents: readonly string[];
  prHeadSha: string | undefined;
}): string {
  const { headSha, headParents, prHeadSha } = input;
  if (!prHeadSha) return headSha;

  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  if (same(headSha, prHeadSha)) return headSha;

  if (headParents.length >= 2 && headParents.some((parent) => same(parent, prHeadSha))) {
    return prHeadSha;
  }

  throw new SignoffError(
    `The checked-out commit ${headSha} is neither the pull request head ${prHeadSha} ` +
      'nor a merge commit of it, so no status was posted. Check out the pull request head ' +
      '(for GitHub Actions: `ref: ${{ github.event.pull_request.head.sha }}`) or its merge ref.',
  );
}

const GitHubEventSchema = z
  .object({
    pull_request: z
      .object({ head: z.object({ sha: z.string() }).passthrough() })
      .passthrough()
      .optional(),
  })
  .passthrough();

/**
 * The pull request head SHA the CI run was triggered for, when known:
 * `pull_request.head.sha` from `$GITHUB_EVENT_PATH` in GitHub Actions, or
 * `$SYSTEM_PULLREQUEST_SOURCECOMMITID` in an Azure DevOps PR build.
 * Returns `undefined` outside CI or for non-PR events.
 */
export function readCiPullRequestHeadSha(): string | undefined {
  const env = readEnv();

  if (isGitHubActions() && env.GITHUB_EVENT_PATH) {
    if (!fs.existsSync(env.GITHUB_EVENT_PATH)) return undefined;
    let event: z.infer<typeof GitHubEventSchema>;
    try {
      event = GitHubEventSchema.parse(JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8')));
    } catch (error: unknown) {
      throw new SignoffError(
        `Could not read the GitHub Actions event payload: ${describeError(error)}`,
        { cause: error },
      );
    }
    const sha = event.pull_request?.head.sha;
    if (sha === undefined) return undefined;
    if (!isFullCommitSha(sha)) {
      throw new SignoffError(`pull_request.head.sha in the event payload is not a commit SHA`);
    }
    return sha;
  }

  if (isAzureDevOpsPipeline()) {
    const sha = env.SYSTEM_PULLREQUEST_SOURCECOMMITID;
    return sha && isFullCommitSha(sha) ? sha : undefined;
  }

  return undefined;
}
