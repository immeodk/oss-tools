#!/usr/bin/env node

/**
 * dotpipeline wrapper script
 *
 * This wrapper provides seamless local development with npm link without requiring rebuilds.
 *
 * How it works:
 * - Development mode: When src/ exists and tsx is available, runs TypeScript directly
 * - Production mode: When published or src/ doesn't exist, runs compiled JavaScript
 *
 * Benefits:
 * - No rebuilds needed during local development with npm link
 * - Instant feedback on code changes
 * - Same command works in both environments
 * - No production impact - published packages use compiled JS
 * - Automatic detection - no manual switching
 */

import { fileURLToPath, pathToFileURL } from 'url';
import { dirname, join } from 'path';
import { existsSync } from 'fs';
import { spawn } from 'child_process';
import os from 'os';

// Get the directory where this script is located (package root)
const __filename = fileURLToPath(import.meta.url);
const packageRoot = dirname(__filename);

// Check if we're in development mode (source files exist and tsx is available)
const srcExists = existsSync(join(packageRoot, 'src', 'index.ts'));
const nodeModulesExists = existsSync(join(packageRoot, 'node_modules'));

// Prefer invoking tsx via its CLI module to avoid .cmd spawning issues on Windows
const tsxCliPath = join(packageRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const tsxExists = nodeModulesExists && existsSync(tsxCliPath);

const isDevelopment = srcExists && tsxExists;

if (isDevelopment) {
  // Development mode: run TypeScript directly via tsx CLI module using Node
  const srcEntry = join(packageRoot, 'src', 'index.ts');

  // Forward all arguments to tsx with the TypeScript entry point
  const args = [tsxCliPath, srcEntry, ...process.argv.slice(2)];

  const child = spawn(process.execPath, args, {
    stdio: 'inherit',
    env: process.env,
    windowsHide: false,
  });

  // Forward termination signals to the child, and never report success for a
  // child that was killed: a killed deploy must fail the calling CI step.
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => child.kill(signal));
  }

  child.on('exit', (code, signal) => {
    if (signal) {
      process.exit(128 + (os.constants.signals[signal] ?? 1));
    }
    process.exit(code ?? 1);
  });

  child.on('error', (err) => {
    console.error('Failed to start development mode:', err.message);
    process.exit(1);
  });
} else {
  // Production mode: run compiled JavaScript
  const distEntry = join(packageRoot, 'dist', 'index.js');

  if (!existsSync(distEntry)) {
    console.error('Error: Compiled files not found. Please run "npm run build" first.');
    process.exit(1);
  }

  // Import the compiled module and run it explicitly: dist/index.js only
  // parses argv on its own when it is the process entry point, and here the
  // entry point is this wrapper.
  import(pathToFileURL(distEntry).href)
    .then((cli) => cli.run(process.argv))
    .catch((err) => {
      console.error('Failed to start production mode:', err.message);
      process.exit(1);
    });
}
