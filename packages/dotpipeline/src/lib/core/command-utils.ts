import { verboseLog } from './logging-utils.js';
import { execa } from 'execa';

// Types and interfaces
export interface ExecuteCommandOptions {
  command: string;
  args: string[];
  isVerbose?: boolean;
  stdio?: 'pipe' | 'inherit';
  env?: NodeJS.ProcessEnv;
  // Optional timeout in milliseconds to guard against hanging commands
  timeoutMs?: number;
  /**
   * When false, verbose mode logs only that the command ran, never its
   * stdout/stderr. Use for commands whose output can contain secrets
   * (e.g. `az deployment group create` echoes parameters and outputs).
   */
  logOutput?: boolean;
}

export interface ExecuteCommandResult {
  stdout?: string;
  stderr?: string;
}

/**
 * Execute a shell command with proper error handling and verbose logging
 */
export async function executeCommand({
  command,
  args,
  isVerbose = false,
  stdio = 'pipe',
  env,
  timeoutMs,
  logOutput = true,
}: ExecuteCommandOptions): Promise<string> {
  // For commands whose output is sensitive, the arguments can be too (e.g.
  // inline `--parameters name=value`): log only the command and subcommand.
  const shownArgs = logOutput ? args : [...args.slice(0, 3), '…'];
  const fullCommand = `${command} ${shownArgs.join(' ')}`;
  verboseLog({ message: `Executing command: ${fullCommand}`, isVerbose });

  try {
    const mergedEnv: Record<string, string> | undefined = env
      ? Object.fromEntries(
          Object.entries({ ...process.env, ...env }).filter(([, v]) => typeof v === 'string') as [
            string,
            string,
          ][],
        )
      : undefined;
    const options: {
      stdio: 'pipe' | 'inherit';
      env?: Readonly<Partial<Record<string, string>>>;
      timeout?: number;
    } = { stdio };
    if (typeof timeoutMs === 'number' && timeoutMs > 0) {
      options.timeout = timeoutMs;
    }
    if (mergedEnv) options.env = mergedEnv;
    const result = await execa(command, args, options);
    const output = stdio === 'inherit' ? '' : (result.stdout?.trim() ?? '');

    if (isVerbose) {
      verboseLog({ message: `Command completed successfully`, isVerbose });
      if (!logOutput) {
        verboseLog({ message: `Command output: (not logged)`, isVerbose });
      } else if (output) {
        verboseLog({ message: `Command output:`, output, isVerbose });
      } else {
        verboseLog({ message: `Command output: (empty)`, isVerbose });
      }
    }

    return output;
  } catch (error) {
    if (!logOutput) {
      // execa's `message` (printed by callers via spinner.fail) embeds the full
      // argument list plus stdout/stderr. Replace it with a summary; the
      // original stays available as `cause` for debugging in code.
      const exitCode =
        error && typeof error === 'object' && 'exitCode' in error ? error.exitCode : undefined;
      const summary = `'${[command, ...args.slice(0, 3)].join(' ')}' failed${
        typeof exitCode === 'number' ? ` with exit code ${exitCode}` : ''
      }`;
      // stderr carries the tool's own error description (e.g. ARM validation
      // errors) and is only shown when the user asked for verbose output.
      if (isVerbose && error && typeof error === 'object' && 'stderr' in error) {
        verboseLog({ message: `Command stderr: ${String(error.stderr)}`, isVerbose });
      }
      throw new Error(
        `${summary}${isVerbose ? '' : ' (run with --verbose for the error details)'}`,
        { cause: error },
      );
    }
    const errorMessage = error instanceof Error ? error.message : String(error);
    verboseLog({ message: `Command failed: ${errorMessage}`, isVerbose });
    if (error && typeof error === 'object' && 'stderr' in error) {
      verboseLog({ message: `Command stderr: ${error.stderr}`, isVerbose });
    }
    throw error;
  }
}

/**
 * Re-invoke this same dotpipeline process with new arguments (used for
 * default-subcommand dispatch and workflow steps).
 *
 * Spawns the running Node binary with the running entry script instead of a
 * bare `dotpipeline` name, so a `dotpipeline.cmd` planted in the working
 * directory (searched first on Windows) or a different install earlier on
 * PATH can never be executed in its place. `execArgv` is forwarded so dev
 * mode (tsx loader flags) keeps working.
 */
export async function runSelf(args: string[]): Promise<void> {
  const entry = process.argv[1];
  if (!entry) {
    throw new Error('Cannot determine the dotpipeline entry script to re-invoke');
  }
  await execa(process.execPath, [...process.execArgv, entry, ...args], {
    stdio: 'inherit',
    cwd: process.cwd(),
  });
}
