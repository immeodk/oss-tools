import fs from 'fs';
import os from 'os';
import path from 'path';

/** Bicep parameter identifiers: a letter or underscore, then letters, digits or underscores. */
const PARAMETER_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Names that are valid identifiers but would collide with JavaScript object internals. */
const RESERVED_NAMES = new Set(['__proto__', 'constructor', 'prototype']);

export function assertValidParameterName(name: string): void {
  if (!PARAMETER_NAME_PATTERN.test(name)) {
    throw new Error(
      `Invalid Bicep parameter name "${name}": must start with a letter or underscore and contain only letters, digits and underscores`,
    );
  }
  if (RESERVED_NAMES.has(name)) {
    throw new Error(`Invalid Bicep parameter name "${name}": reserved name`);
  }
}

/**
 * Add a parameter, failing on a duplicate name instead of silently letting
 * the later entry win (which would deploy the template default or the wrong
 * value for the overwritten one).
 */
export function addDeploymentParameter(
  parameters: Map<string, unknown>,
  name: string,
  value: unknown,
  source: string,
): void {
  assertValidParameterName(name);
  if (parameters.has(name)) {
    throw new Error(`Bicep parameter "${name}" is defined more than once (${source})`);
  }
  parameters.set(name, value);
}

/** Termination signals Node can observe on this platform (SIGBREAK is Windows' Ctrl+Break). */
const CLEANUP_SIGNALS: readonly NodeJS.Signals[] =
  process.platform === 'win32'
    ? ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']
    : ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT'];

/** Re-raise a signal; where that isn't supported (e.g. SIGHUP on Windows), exit with 128+n. */
function reraise(signal: NodeJS.Signals): void {
  try {
    process.kill(process.pid, signal);
  } catch {
    process.exit(128 + (os.constants.signals[signal] ?? 1));
  }
}

/**
 * Build `--parameters name=value` arguments for `az deployment group create`
 * and run `fn` with them.
 *
 * Object/array values (e.g. merged app settings) are passed as `name=@file`.
 * Those files are written to a private directory created with `mkdtemp`, each
 * with the exclusive `wx` flag. On POSIX the directory is mode 0700 and the
 * files 0600; on Windows those modes don't apply and the directory inherits
 * the ACL of %TEMP% (private to the user by default).
 *
 * The directory is removed when `fn` settles (success or failure), on
 * `process.exit`, and on termination signals (SIGINT, SIGTERM, SIGHUP, plus
 * SIGQUIT on POSIX / SIGBREAK on Windows), after which the signal is
 * re-raised. A hard kill (SIGKILL, Windows TerminateProcess) or a crash of
 * Node itself can still leave it behind.
 *
 * Scalar values are passed inline and must not start with `@`, which the
 * Azure CLI would treat as "read this file".
 */
export async function withDeploymentParameterArgs<T>(
  parameters: ReadonlyMap<string, unknown> | Record<string, unknown>,
  fn: (args: string[]) => Promise<T>,
): Promise<T> {
  const entries =
    parameters instanceof Map ? [...parameters.entries()] : Object.entries(parameters);
  for (const [name, value] of entries) {
    assertValidParameterName(name);
    if (typeof value === 'string' && value.startsWith('@')) {
      throw new Error(
        `Bicep parameter "${name}" value must not start with "@" (the Azure CLI would read it as a file path)`,
      );
    }
  }

  const needsFiles = entries.some(([, value]) => value !== null && typeof value === 'object');
  const tempDir = needsFiles ? fs.mkdtempSync(path.join(os.tmpdir(), 'dotpipeline-')) : undefined;

  const cleanup = (): void => {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  };
  const onSignal = (signal: NodeJS.Signals): void => {
    cleanup();
    removeHandlers();
    reraise(signal);
  };
  const removeHandlers = (): void => {
    for (const s of CLEANUP_SIGNALS) process.removeListener(s, onSignal);
    process.removeListener('exit', cleanup);
  };
  if (tempDir) {
    for (const s of CLEANUP_SIGNALS) process.once(s, onSignal);
    process.once('exit', cleanup);
  }

  try {
    const args: string[] = [];
    entries.forEach(([name, value], index) => {
      if (tempDir && value !== null && typeof value === 'object') {
        const filePath = path.join(tempDir, `param-${index}.json`);
        fs.writeFileSync(filePath, JSON.stringify(value), { mode: 0o600, flag: 'wx' });
        args.push('--parameters', `${name}=@${filePath}`);
      } else {
        args.push('--parameters', `${name}=${String(value)}`);
      }
    });
    return await fn(args);
  } finally {
    removeHandlers();
    cleanup();
  }
}
