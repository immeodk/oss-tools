import { execa } from 'execa';
import chalk from 'chalk';
import { createLogger, Logger } from './logger.js';
import { CommandExecutionError, ConfigError } from '../errors.js';
import { describeError } from './error-message.js';
import { redactSecrets } from './secret-scrubbing.js';
import { buildSignoffCommandEnv, getShellInvocation, toolExecOptions } from './exec-options.js';
import type { Spinner } from './spinner.js';

export interface CommandExecutorOptions {
  verbose?: boolean;
  streamOutput?: boolean;
}

export interface ExecuteCommandOptions {
  /**
   * The command's output carries credentials or account details (e.g.
   * `az account get-access-token`). Its stdout/stderr and error text are
   * never logged, even in verbose mode.
   */
  sensitive?: boolean;
}

export interface CommandExecutor {
  readonly logger: Logger;
  readonly streamOutput: boolean;
  /**
   * Run one of the tool's own executables (`az`, ...) with an argv array.
   * Bare names are resolved without searching the current directory on
   * Windows (see `exec-options.ts`).
   */
  executeCommand(command: string, args: string[], options?: ExecuteCommandOptions): Promise<string>;
  /** Run `signoff.commands` in order through the shell; throws on the first failure. */
  executeCommands(commands: readonly unknown[], spinner: Spinner): Promise<void>;
}

/**
 * Reject `signoff.commands` entries that aren't non-empty strings. Config
 * validation already enforces this; this guard keeps the executor from
 * skipping an entry and reporting a vacuous success if it's ever bypassed.
 */
function assertRunnableCommands(commands: readonly unknown[]): asserts commands is string[] {
  commands.forEach((command, index) => {
    if (typeof command !== 'string' || command.trim().length === 0) {
      throw new ConfigError(
        `signoff.commands[${index}] must be a non-empty string; refusing to run signoff`,
      );
    }
  });
}

/**
 * Create a command executor with streaming and non-streaming support
 */
export function createCommandExecutor(options: CommandExecutorOptions = {}): CommandExecutor {
  const logger = createLogger(options.verbose || false, options.streamOutput || false);
  const streamOutput = options.streamOutput || false;

  async function executeCommand(
    command: string,
    args: string[],
    execOptions: ExecuteCommandOptions = {},
  ): Promise<string> {
    const sensitive = execOptions.sensitive === true;
    logger.verboseLog(`Executing command: ${command} ${args.join(' ')}`);

    try {
      const result = await execa(command, args, toolExecOptions());
      const output = result.stdout?.trim() ?? '';

      logger.verboseLog(`Command completed successfully`);
      if (sensitive) {
        logger.verboseLog(`Command output: (hidden — contains credentials or account details)`);
      } else if (output) {
        logger.verboseLog(`Command output:`, output);
      } else {
        logger.verboseLog(`Command output: (empty)`);
      }

      return output;
    } catch (error: unknown) {
      if (sensitive) {
        const exitCode = (error as { exitCode?: unknown })?.exitCode;
        logger.verboseLog(
          `Command failed${typeof exitCode === 'number' ? ` with exit code ${exitCode}` : ''} (output hidden)`,
        );
      } else {
        logger.verboseLog(`Command failed: ${describeError(error)}`);
        const stderr = (error as { stderr?: unknown })?.stderr;
        if (typeof stderr === 'string' && stderr) {
          logger.verboseLog(`Command stderr:`, stderr);
        }
      }
      throw error;
    }
  }

  /**
   * Run one `signoff.commands` entry through the shell. The shell is
   * launched by absolute path on Windows, and the environment is a copy of
   * the user's without pr-signoff's own API tokens. No lookup flag is added,
   * so the command behaves as it would in the user's terminal.
   */
  async function runShellCommand(command: string, step: string): Promise<string> {
    const { file, args } = getShellInvocation(command);
    const env = buildSignoffCommandEnv();

    if (streamOutput) {
      console.log(chalk.cyan(`\n[${step}] Running: ${command}`));
      console.log(chalk.dim('─'.repeat(60)));
      try {
        await execa(file, args, {
          stdio: ['pipe', 'inherit', 'inherit'],
          extendEnv: false,
          env: {
            ...env,
            FORCE_COLOR: '1', // Ensure colors are preserved
            CI: 'false', // Some tools behave differently in CI mode
          },
        });
      } catch (error: unknown) {
        console.log(chalk.dim('─'.repeat(60)));
        console.log(chalk.red(`✗ [${step}] Failed\n`));
        throw error;
      }
      console.log(chalk.dim('─'.repeat(60)));
      console.log(chalk.green(`✓ [${step}] Completed successfully\n`));
      return ''; // We don't capture output in streaming mode
    }

    logger.verboseLog(`Executing command: ${command}`);
    const result = await execa(file, args, { extendEnv: false, env });
    return result.stdout?.trim() ?? '';
  }

  async function executeCommands(commands: readonly unknown[], spinner: Spinner): Promise<void> {
    if (!commands || commands.length === 0) {
      throw new ConfigError('signoff.commands is empty; refusing to run signoff');
    }
    assertRunnableCommands(commands);

    // Highlight the start of validation checks
    console.log(chalk.bold.cyan('\n🧪 Running Validation Checks'));
    console.log(chalk.dim('─'.repeat(50)));

    for (const [i, command] of commands.entries()) {
      const step = `${i + 1}/${commands.length}`;

      // If streaming, don't use spinner
      if (!streamOutput) {
        spinner.start(`[${step}] ${command}`);
      }

      try {
        const output = await runShellCommand(command, step);
        if (!streamOutput) {
          spinner.succeed(`[${step}] ${command}`);
          if (output && logger.isVerbose) {
            logger.verboseLog(`Command output for "${command}":`, output);
          }
        }
      } catch (error: unknown) {
        if (!streamOutput) {
          spinner.fail(`[${step}] ${command}`);
        }

        // execa errors carry stdout/stderr/exitCode; read them defensively.
        const e = (error ?? {}) as {
          stdout?: unknown;
          stderr?: unknown;
          exitCode?: unknown;
        };
        const stdout = typeof e.stdout === 'string' ? redactSecrets(e.stdout) : undefined;
        const stderr = typeof e.stderr === 'string' ? redactSecrets(e.stderr) : undefined;
        const exitCode = typeof e.exitCode === 'number' ? e.exitCode : undefined;
        const errorMsg = `Command failed: ${command}`;
        logger.error(errorMsg);

        if (stdout) {
          console.log(chalk.dim('   stdout:', stdout));
        }
        if (stderr) {
          console.log(chalk.dim('   stderr:', stderr));
        }

        throw new CommandExecutionError(
          `${errorMsg}\nCommand failed with exit code ${exitCode}: ${command}`,
          command,
          exitCode,
          stdout,
          stderr,
          { cause: error },
        );
      }
    }

    // Final success message
    console.log(chalk.dim('─'.repeat(50)));
    console.log(chalk.green('✅ All validation checks passed\n'));
  }

  return {
    logger,
    streamOutput,
    executeCommand,
    executeCommands,
  };
}
