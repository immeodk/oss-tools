import path from 'path';

/**
 * On Windows, execa resolves bare command names (`git`, `gh`, `az`, `code`)
 * from the current directory before PATH unless this variable is set. Passing
 * it on the tool's own lookups means a `git.cmd`/`gh.exe`/`az.cmd` committed
 * to the repository being signed off is never executed in their place. It has
 * no effect on other platforms.
 *
 * It is passed per call and never set on `process.env`: cmd.exe honours it
 * too, and `signoff.commands` must keep the behaviour users get in their own
 * terminal.
 */
export const SAFE_LOOKUP_ENV = { NoDefaultCurrentDirectoryInExePath: '1' } as const;

/**
 * execa options for running one of the tool's own executables by bare name.
 * execa merges `env` into `process.env` (`extendEnv` defaults to true), so
 * this only adds the lookup flag.
 */
export function toolExecOptions(): { env: typeof SAFE_LOOKUP_ENV } {
  return { env: SAFE_LOOKUP_ENV };
}

/**
 * Environment variables holding pr-signoff's own API credentials. They are
 * removed from the environment given to `signoff.commands`: the user's build
 * and test commands don't need them, and a command (or a dependency it runs)
 * shouldn't be able to read a token that can post statuses or edit PRs.
 */
export const SIGNOFF_TOKEN_ENV_VARS: readonly string[] = [
  'AZURE_DEVOPS_TOKEN',
  'GITHUB_TOKEN',
  'GH_TOKEN',
];

/**
 * A copy of `baseEnv` without {@link SIGNOFF_TOKEN_ENV_VARS}. The match is
 * case-insensitive because Windows environment variable names are.
 */
export function buildSignoffCommandEnv(
  baseEnv: NodeJS.ProcessEnv = process.env,
): Record<string, string | undefined> {
  const blocked = new Set(SIGNOFF_TOKEN_ENV_VARS.map((name) => name.toUpperCase()));
  return Object.fromEntries(
    Object.entries(baseEnv).filter(([name]) => !blocked.has(name.toUpperCase())),
  );
}

/**
 * The shell used to run `signoff.commands`. On Windows this is `%ComSpec%`
 * (an absolute path to cmd.exe), falling back to
 * `%SystemRoot%\System32\cmd.exe`, so a `cmd.bat`/`cmd.exe` in the working
 * directory can't stand in for it. POSIX lookups never search the current
 * directory, so `sh` is looked up on PATH as usual.
 */
export function getShellInvocation(
  command: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): { file: string; args: string[] } {
  if (platform === 'win32') {
    const comSpec = env.ComSpec ?? env.COMSPEC;
    const file =
      comSpec && path.win32.isAbsolute(comSpec)
        ? comSpec
        : path.win32.join(env.SystemRoot ?? env.SYSTEMROOT ?? 'C:\\Windows', 'System32', 'cmd.exe');
    return { file, args: ['/c', command] };
  }
  return { file: 'sh', args: ['-c', command] };
}
