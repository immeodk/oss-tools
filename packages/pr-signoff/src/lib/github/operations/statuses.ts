import fs from 'fs';
import { readEnv, isGitHubActions } from '../../config/env.js';
import { describeError } from '../../core/error-message.js';
import { httpJson, throwIfNotOk } from '../../platform/http.js';
import { parseGitHubPullDetail, parseGitHubCombinedStatus } from '../schemas.js';
import { GITHUB_API, authHeaders, jsonHeaders, type GitHubContext } from './context.js';
import type { Repository, StatusCheck } from '../../platform/types.js';

/** GitHub state values used by the commit Statuses API. */
type GitHubStatusState = 'success' | 'failure' | 'pending' | 'error';

/**
 * Translate the neutral AzDO-style state vocabulary to GitHub's. `notSet` has
 * no GitHub equivalent and is treated as `pending`.
 */
function toGitHubState(neutralState: string): GitHubStatusState {
  switch (neutralState) {
    case 'succeeded':
      return 'success';
    case 'failed':
      return 'failure';
    case 'pending':
      return 'pending';
    case 'error':
      return 'error';
    default:
      return 'pending';
  }
}

/** Reverse translation for displaying GitHub statuses through the neutral shape. */
function fromGitHubState(githubState: string): string {
  switch (githubState) {
    case 'success':
      return 'succeeded';
    case 'failure':
      return 'failed';
    case 'pending':
      return 'pending';
    case 'error':
      return 'error';
    default:
      return githubState;
  }
}

export async function getStatusChecks(
  ctx: GitHubContext,
  token: string,
  _repo: Repository,
  prId: number,
): Promise<StatusCheck[]> {
  const { owner, repo, logger } = ctx;
  try {
    const detail = await httpJson(
      `${GITHUB_API}/repos/${owner}/${repo}/pulls/${prId}`,
      parseGitHubPullDetail,
      { headers: authHeaders(token) },
    );
    if (!detail.headSha) return [];

    const statuses = await httpJson(
      `${GITHUB_API}/repos/${owner}/${repo}/commits/${detail.headSha}/status`,
      parseGitHubCombinedStatus,
      { headers: authHeaders(token) },
    );

    return statuses.map((s) => ({
      state: fromGitHubState(s.state),
      description: s.description,
      context: { name: s.context, genre: 'pr-signoff' },
      creationDate: s.created_at ?? new Date().toISOString(),
      targetUrl: s.target_url,
    }));
  } catch (error: unknown) {
    logger.verboseLog(`Failed to fetch status checks: ${describeError(error)}`);
    return [];
  }
}

export async function createCommitStatusCheck(
  ctx: GitHubContext,
  token: string,
  _repo: Repository,
  commitHash: string,
  message: string,
  contextName: string,
  prId?: number,
): Promise<Response> {
  const { owner, repo } = ctx;
  const targetUrl = prId
    ? `https://github.com/${owner}/${repo}/pull/${prId}`
    : `https://github.com/${owner}/${repo}/commit/${commitHash}`;

  const url = `${GITHUB_API}/repos/${owner}/${repo}/statuses/${commitHash}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: jsonHeaders(token),
    body: JSON.stringify({
      state: toGitHubState('succeeded'),
      description: message,
      context: contextName,
      target_url: targetUrl,
    }),
  });

  await throwIfNotOk(response, 'POST', url, 'Failed to create commit status check');
  return response;
}

export async function createPrStatusCheck(
  ctx: GitHubContext,
  token: string,
  repo: Repository,
  prId: number,
  message: string,
  commitHash: string,
  contextName: string,
): Promise<Response> {
  // GitHub has no PR-iteration-level status concept. The "PR" status is the
  // same commit status applied to the PR head SHA. The orchestrator passes the
  // head SHA: from the event payload in Actions (see getCiSourceCommit), or
  // the local HEAD otherwise.
  return createCommitStatusCheck(ctx, token, repo, commitHash, message, contextName, prId);
}

/**
 * The PR head commit when running in GitHub Actions on a `pull_request` /
 * `pull_request_target` event, read from the event payload
 * (`pull_request.head.sha`). `GITHUB_SHA` and the default checkout are the
 * *merge* commit for these events, and a status posted on the merge commit is
 * not shown on the PR. Returns `undefined` outside such a run or when the
 * payload can't be read.
 */
export function getCiSourceCommit(): string | undefined {
  if (!isGitHubActions()) return undefined;
  const env = readEnv();
  if (env.GITHUB_EVENT_NAME !== 'pull_request' && env.GITHUB_EVENT_NAME !== 'pull_request_target') {
    return undefined;
  }
  if (!env.GITHUB_EVENT_PATH) return undefined;
  try {
    const payload: unknown = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
    const sha = (payload as { pull_request?: { head?: { sha?: unknown } } })?.pull_request?.head
      ?.sha;
    return typeof sha === 'string' && sha ? sha : undefined;
  } catch {
    return undefined;
  }
}
