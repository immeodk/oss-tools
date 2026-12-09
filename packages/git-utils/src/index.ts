import { execa } from 'execa';

/**
 * Git validation utilities for platform engineering tools
 * Contains common git operations that work with any git repository
 */

export interface GitUtilsOptions {
  verbose?: boolean;
}

export interface UpToDateCheckOptions extends GitUtilsOptions {
  /**
   * Skip the up-to-date check when running in an Azure DevOps pipeline
   * (`SYSTEM_TEAMFOUNDATIONCOLLECTIONURI` or `BUILD_BUILDID` is set), where
   * checkouts are detached and can't contain unpushed commits.
   * Defaults to `true` for backward compatibility; set `false` to always check.
   * The skip is always announced on stdout, not only in verbose mode.
   */
  skipUpToDateCheckInCi?: boolean;
}

export interface GitValidationOptions extends UpToDateCheckOptions {
  allowDirty?: boolean;
  allowOutdated?: boolean;
  remote?: string;
}

/**
 * On Windows, execa resolves bare command names from the current directory
 * before PATH unless this variable is set — so a `git.exe`/`git.cmd`
 * committed to the repository being inspected would run instead of git.
 * Passed per call so the library never mutates the host's process.env.
 */
const GIT_ENV = { NoDefaultCurrentDirectoryInExePath: '1' } as const;

/** Never let `git fetch` wait for credentials on a terminal (it would hang CI). */
const FETCH_ENV = { ...GIT_ENV, GIT_TERMINAL_PROMPT: '0' } as const;
const DEFAULT_FETCH_TIMEOUT_MS = 120_000;

/**
 * Replace credentials embedded in URLs (`https://user:token@host`,
 * `https://token@host`) with `***`. Best effort: applied to everything this
 * library logs and to the errors it rethrows.
 */
export function redactCredentials(text: string): string {
  return text.replace(/([a-z][a-z0-9+.-]*:\/\/)[^/\s@]+@/gi, '$1***@');
}

/**
 * Remote names are passed to git as a separate argument, but git would still
 * parse a value starting with `-` as an option (e.g. `--upload-pack=<cmd>`
 * runs a command). Only plain remote names are accepted.
 */
export function assertValidRemoteName(remote: string): void {
  if (!/^[A-Za-z0-9_][A-Za-z0-9._/-]*$/.test(remote) || remote.includes('..')) {
    throw new Error(
      `Invalid git remote name "${remote}": use letters, digits, "_", "-", "." or "/" and do not start with "-"`,
    );
  }
}

/** Branch names follow (a conservative subset of) `git check-ref-format`. */
export function assertValidBranchName(branch: string): void {
  const invalid =
    branch.length === 0 ||
    branch.startsWith('-') ||
    branch.startsWith('/') ||
    branch.endsWith('/') ||
    branch.endsWith('.') ||
    branch.endsWith('.lock') ||
    branch.includes('..') ||
    branch.includes('@{') ||
    branch.includes('//') ||
    // eslint-disable-next-line no-control-regex -- rejecting control characters is the point
    /[\u0000- \u007f~^:?*[\\]/.test(branch);
  if (invalid) {
    throw new Error(`Invalid git branch name "${branch}"`);
  }
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return redactCredentials(error.message);
  return redactCredentials(String(error));
}

/**
 * Redact credentials in the string fields of an execa error in place. The
 * same error object is rethrown so callers can keep inspecting `exitCode`.
 */
function redactErrorInPlace(error: unknown): void {
  if (typeof error !== 'object' || error === null) return;
  const record = error as Record<string, unknown>;
  for (const key of ['message', 'shortMessage', 'command', 'escapedCommand', 'stdout', 'stderr']) {
    const value = record[key];
    if (typeof value === 'string') {
      try {
        record[key] = redactCredentials(value);
      } catch {
        // read-only property: leave as is
      }
    }
  }
}

interface ExecOptions {
  env?: Readonly<Record<string, string>>;
  timeoutMs?: number;
}

function hasExitCode(error: unknown, code: number): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'exitCode' in error &&
    (error as { exitCode: unknown }).exitCode === code
  );
}

/**
 * Execute git command with proper error handling
 */
export async function executeGitCommand(
  args: string[],
  options: GitUtilsOptions = {},
): Promise<string> {
  return runGit(args, options);
}

async function runGit(
  args: string[],
  options: GitUtilsOptions,
  exec: ExecOptions = {},
): Promise<string> {
  const { verbose = false } = options;

  if (verbose) {
    console.log(`[GIT] Executing: ${redactCredentials(`git ${args.join(' ')}`)}`);
  }

  try {
    const result = await execa('git', args, {
      env: exec.env ?? GIT_ENV,
      ...(exec.timeoutMs !== undefined ? { timeout: exec.timeoutMs } : {}),
    });
    const output = result.stdout?.trim() ?? '';

    if (verbose && output) {
      console.log(`[GIT] Output: ${redactCredentials(output)}`);
    }

    return output;
  } catch (error: unknown) {
    redactErrorInPlace(error);
    if (verbose) {
      console.log(`[GIT] Command failed: ${getErrorMessage(error)}`);
    }
    throw error;
  }
}

/**
 * Check for unstaged changes in the working directory
 * @param options - Options object
 * @throws {Error} If unstaged changes are found
 */
export async function checkUnstagedChanges(options: GitUtilsOptions = {}): Promise<void> {
  try {
    await executeGitCommand(['diff', '--exit-code'], options);
  } catch (error: unknown) {
    if (hasExitCode(error, 1)) {
      throw new Error('You have unstaged changes. Please commit or stash them first.', {
        cause: error,
      });
    }
    throw error;
  }
}

/**
 * Check for uncommitted (staged) changes
 * @param options - Options object
 * @throws {Error} If uncommitted changes are found
 */
export async function checkUncommittedChanges(options: GitUtilsOptions = {}): Promise<void> {
  try {
    await executeGitCommand(['diff', '--cached', '--exit-code'], options);
  } catch (error: unknown) {
    if (hasExitCode(error, 1)) {
      throw new Error('You have uncommitted changes. Please commit or stash them first.', {
        cause: error,
      });
    }
    throw error;
  }
}

/**
 * Check for untracked files in the working directory
 * @param options - Options object
 * @throws {Error} If untracked files are found
 */
export async function checkUntrackedFiles(options: GitUtilsOptions = {}): Promise<void> {
  const untrackedFiles = await executeGitCommand(
    ['ls-files', '--others', '--exclude-standard'],
    options,
  );

  if (untrackedFiles) {
    const fileList = untrackedFiles
      .split('\n')
      .filter((file) => file.trim())
      .join('\n  ');
    throw new Error(
      `You have untracked files. Please add, commit, or ignore them first:\n  ${fileList}`,
    );
  }
}

/**
 * Fetch latest changes from remote
 * @param remote - Remote name (default: 'origin')
 * @param options - Options object
 */
export async function fetchLatestChanges(
  remote: string = 'origin',
  options: GitUtilsOptions & { timeoutMs?: number } = {},
): Promise<void> {
  assertValidRemoteName(remote);
  const { timeoutMs = DEFAULT_FETCH_TIMEOUT_MS, ...gitOptions } = options;
  await runGit(['fetch', remote], gitOptions, { env: FETCH_ENV, timeoutMs });
}

/**
 * Get current branch name
 * @param options - Options object
 * @returns Current branch name
 */
export async function getCurrentBranch(options: GitUtilsOptions = {}): Promise<string> {
  return await executeGitCommand(['rev-parse', '--abbrev-ref', 'HEAD'], options);
}

/**
 * Get current commit hash
 * @param short - Return short hash (default: false)
 * @param options - Options object
 * @returns Current commit hash
 */
export async function getCurrentCommit(
  short: boolean = false,
  options: GitUtilsOptions = {},
): Promise<string> {
  const args = short ? ['rev-parse', '--short', 'HEAD'] : ['rev-parse', 'HEAD'];
  return await executeGitCommand(args, options);
}

/**
 * Check if local branch is up-to-date with remote branch
 * @param branch - Branch name to check
 * @param remote - Remote name (default: 'origin')
 * @param options - Options object
 * @throws {Error} If branch is not up-to-date
 */
export async function checkBranchUpToDate(
  branch: string,
  remote: string = 'origin',
  options: UpToDateCheckOptions = {},
): Promise<void> {
  assertValidRemoteName(remote);
  assertValidBranchName(branch);

  // Azure DevOps pipeline checkouts are detached and can't contain unpushed
  // commits; skipping is the historical default but is always announced.
  const { skipUpToDateCheckInCi = true } = options;
  const inAzurePipeline = Boolean(
    process.env.SYSTEM_TEAMFOUNDATIONCOLLECTIONURI || process.env.BUILD_BUILDID,
  );
  if (skipUpToDateCheckInCi && inAzurePipeline) {
    console.log(
      'Skipping branch up-to-date check in an Azure DevOps pipeline (pass skipUpToDateCheckInCi: false to enforce it)',
    );
    return;
  }

  const localCommit = await executeGitCommand(['rev-parse', 'HEAD'], options);

  let remoteCommit: string;
  try {
    remoteCommit = await executeGitCommand(['rev-parse', `${remote}/${branch}`], options);
  } catch (error: unknown) {
    throw new Error(
      `Remote branch '${remote}/${branch}' not found. Please push your branch to remote first.`,
      { cause: error },
    );
  }

  if (localCommit !== remoteCommit) {
    throw new Error(
      `Local branch is not up to date with ${remote}/${branch}.\n` +
        `Local commit:  ${localCommit.substring(0, 8)}\n` +
        `Remote commit: ${remoteCommit.substring(0, 8)}`,
    );
  }
}

/**
 * Validate basic git state (unstaged, uncommitted, and untracked changes)
 * @param options - Options object
 */
export async function validateBasicGitState(
  options: Partial<GitValidationOptions> = {},
): Promise<void> {
  const { allowDirty = false, verbose = false } = options;

  if (!allowDirty) {
    await checkUnstagedChanges({ verbose });
    await checkUncommittedChanges({ verbose });
    await checkUntrackedFiles({ verbose });
  }
}

/**
 * Validate git state including remote synchronization
 * @param options - Options object
 */
export async function validateGitState(options: GitValidationOptions = {}): Promise<void> {
  const {
    allowDirty = false,
    allowOutdated = false,
    remote = 'origin',
    verbose = false,
    skipUpToDateCheckInCi,
  } = options;
  assertValidRemoteName(remote);

  // Check for local changes
  await validateBasicGitState({ allowDirty, verbose });

  // Fetch latest changes
  await fetchLatestChanges(remote, { verbose });

  // Check if branch is up-to-date
  if (!allowOutdated) {
    const currentBranch = await getCurrentBranch({ verbose });
    await checkBranchUpToDate(currentBranch, remote, {
      verbose,
      ...(skipUpToDateCheckInCi !== undefined ? { skipUpToDateCheckInCi } : {}),
    });
  }
}
