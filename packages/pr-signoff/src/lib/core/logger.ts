import chalk from 'chalk';
import { redactSecrets } from './secret-scrubbing.js';

export interface Logger {
  readonly isVerbose: boolean;
  readonly streamOutput: boolean;
  verboseLog(message: string, data?: unknown): void;
  info(message: string): void;
  error(message: string): void;
  success(message: string): void;
  warning(message: string): void;
}

/** Render verbose `data` as JSON, tolerating values JSON can't encode. */
function formatVerboseData(data: unknown): string {
  try {
    return JSON.stringify(data, null, 2) ?? String(data);
  } catch {
    return String(data);
  }
}

/**
 * Create a logger instance with verbose and streaming options.
 *
 * Every verbose line is passed through {@link redactSecrets}, so a token that
 * reaches a verbose message (an HTTP body, a command's output) is redacted
 * before it is printed.
 */
export function createLogger(isVerbose = false, streamOutput = false): Logger {
  return {
    isVerbose,
    streamOutput,

    verboseLog(message: string, data?: unknown): void {
      if (isVerbose) {
        console.log(chalk.dim(redactSecrets(`[VERBOSE] ${message}`)));
        if (data !== undefined) {
          console.log(chalk.dim(redactSecrets(formatVerboseData(data))));
        }
      }
    },

    info(message: string): void {
      console.log(message);
    },

    error(message: string): void {
      console.error(chalk.red(message));
    },

    success(message: string): void {
      console.log(chalk.green(message));
    },

    warning(message: string): void {
      console.log(chalk.yellow(message));
    },
  };
}
