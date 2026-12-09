import ora from 'ora';
import chalk from 'chalk';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import type { Spinner } from '../../types/index.js';

// Types and interfaces
export interface VerboseLogOptions {
  message: string;
  isVerbose: boolean;
  data?: unknown;
  output?: string;
}

export interface CreateSpinnerOptions {
  message: string | null;
  options?: {
    alwaysSpinner?: boolean;
  };
  isVerbose: boolean;
}

export interface MockSpinner extends Spinner {
  start(msg?: string): this;
  succeed(msg?: string): this;
  fail(msg?: string): this;
  warn(msg?: string): this;
  info(msg?: string): this;
  stop(): this;
  text: string;
}

export interface ShowCompletionSummaryOptions {
  title: string;
  details?: Record<string, string | undefined>;
  titleColor?: keyof typeof chalk | string;
  icon?: string;
}

export interface DisplayConfigOverridesOptions {
  options?: {
    release?: boolean;
    allowDirty?: boolean;
    allowOutdated?: boolean;
  };
  context?: string;
}

export function verboseLog({ message, isVerbose, data = null, output }: VerboseLogOptions): void {
  if (isVerbose) {
    console.log(chalk.dim(`[VERBOSE] ${message}`));
    if (output) {
      console.log(chalk.dim(output));
    }
    if (data) {
      console.log(chalk.dim(JSON.stringify(data, null, 2)));
    }
  }
}

export function createSpinner({ message, options = {}, isVerbose }: CreateSpinnerOptions): Spinner {
  // For long-running tasks, always show spinner even in verbose mode
  if (isVerbose && !options.alwaysSpinner) {
    if (message) {
      console.log(chalk.blue(`⏳ ${message}...`));
    }
    const mockSpinner: MockSpinner = {
      start: function (msg?: string) {
        if (msg) {
          console.log(chalk.blue(`⏳ ${msg}...`));
        }
        return this;
      },
      succeed: function (msg?: string) {
        if (msg) {
          console.log(chalk.green(`✅ ${msg}`));
        }
        return this;
      },
      fail: function (msg?: string) {
        if (msg) {
          console.log(chalk.red(`❌ ${msg}`));
        }
        return this;
      },
      warn: function (msg?: string) {
        if (msg) {
          console.log(chalk.yellow(`⚠️  ${msg}`));
        }
        return this;
      },
      info: function (msg?: string) {
        if (msg) {
          console.log(chalk.cyan(`ℹ️  ${msg}`));
        }
        return this;
      },
      stop: function () {
        // Silent stop for verbose mode - no output needed
        return this;
      },
      text: message || '',
    };
    return mockSpinner;
  } else {
    return ora(message || undefined);
  }
}

/**
 * Display the dotpipeline CLI header with version
 */
export const showHeader = (subtitle = 'pipeline automation for azure'): void => {
  const boxContentWidth = 79; // Width of content inside the box (without borders)
  const borderOffset = 1; // Account for left border character

  // Get version from package.json
  let version = '';
  try {
    const __filename = fileURLToPath(import.meta.url);
    const __dirname = path.dirname(__filename);
    const packagePath = path.join(__dirname, '../../../', 'package.json');
    const packageJson = JSON.parse(readFileSync(packagePath, 'utf8'));
    version = ` v${packageJson.version}`;
  } catch {
    // Ignore if we can't read the version
  }

  const centerSubtitle = (text: string): string => {
    // Append version with hyphen if we have both text and version
    const fullText = text + (version ? ` -${version}` : '');
    if (fullText.length >= boxContentWidth) {
      return ' '.repeat(borderOffset) + fullText.substring(0, boxContentWidth);
    }
    const contentPadding = Math.floor((boxContentWidth - fullText.length) / 2);
    const totalPadding = borderOffset + contentPadding;
    const leftPad = ' '.repeat(totalPadding);
    return leftPad + fullText;
  };

  console.log(
    chalk.hex('#9bcda0')(`
┌────────────────────────────────────────────────────────────────────────────────────┐
│ .immeo                                                                             │
│ ██████╗  ██████╗ ████████╗██████╗ ██╗██████╗ ███████╗██╗     ██╗███╗   ██╗███████╗ │
│ ██╔══██╗██╔═══██╗╚══██╔══╝██╔══██╗██║██╔══██╗██╔════╝██║     ██║████╗  ██║██╔════╝ │
│ ██║  ██║██║   ██║   ██║   ██████╔╝██║██████╔╝█████╗  ██║     ██║██╔██╗ ██║█████╗   │
│ ██║  ██║██║   ██║   ██║   ██╔═══╝ ██║██╔═══╝ ██╔══╝  ██║     ██║██║╚██╗██║██╔══╝   │
│ ██████╔╝╚██████╔╝   ██║   ██║     ██║██║     ███████╗███████╗██║██║ ╚████║███████╗ │
│ ╚═════╝  ╚═════╝    ╚═╝   ╚═╝     ╚═╝╚═╝     ╚══════╝╚══════╝╚═╝╚═╝  ╚═══╝╚══════╝ │
└────────────────────────────────────────────────────────────────────────────────────┘
${centerSubtitle(subtitle)}
`),
  );
};

/**
 * Display a one-line summary of override flags (release/dirty/outdated)
 */
export const displayConfigOverrides = ({
  options,
  context = 'build',
}: DisplayConfigOverridesOptions): void => {
  if (!options) return;
  const overrides: string[] = [];
  if (options.release) overrides.push(`release ${context}`);
  if (options.allowDirty) overrides.push(chalk.yellow('dirty'));
  if (options.allowOutdated) overrides.push(chalk.yellow('outdated'));
  if (overrides.length > 0) {
    console.log(chalk.dim(`  └─ ${overrides.join(', ')}`));
  }
};

/**
 * Format duration in seconds to human-readable format
 * @param seconds - Duration in seconds
 * @returns Formatted duration (e.g., "45s", "2m 30s", "1h 15m")
 */
export const formatDuration = (seconds: number): string => {
  if (seconds < 60) {
    return `${seconds}s`;
  }

  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;

  if (minutes < 60) {
    return remainingSeconds > 0 ? `${minutes}m ${remainingSeconds}s` : `${minutes}m`;
  }

  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;

  if (remainingMinutes > 0) {
    return `${hours}h ${remainingMinutes}m`;
  } else {
    return `${hours}h`;
  }
};

/**
 * Display a completion summary with optional details
 */
export function showCompletionSummary({
  title,
  details = {},
  titleColor = 'green',
  icon = '✔',
}: ShowCompletionSummaryOptions): void {
  const colorFn =
    (chalk as unknown as Record<string, ((text: string) => string) | undefined>)[titleColor] ||
    chalk.green;
  console.log(colorFn(`${icon} ${title}`));

  // Show details in a compact format
  const detailEntries = Object.entries(details).filter(([_, value]) => value);
  if (detailEntries.length > 0) {
    const detailLines = detailEntries.map(([key, value]) => {
      const formattedKey = key.charAt(0).toLowerCase() + key.slice(1);
      return chalk.dim(`   ${formattedKey}: ${value}`);
    });
    console.log(detailLines.join('\n'));
  }
}
