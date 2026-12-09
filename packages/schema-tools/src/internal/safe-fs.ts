/**
 * Filesystem helpers that refuse to follow symbolic links and write atomically.
 *
 * Internal module: not exported from the package entry points.
 */

import { promises as fs, constants as fsConstants } from 'fs';
import type { Stats } from 'fs';
import { basename, dirname, isAbsolute, join, relative, sep } from 'path';
import { randomBytes } from 'crypto';

/** Upper bound for JSON files this package reads (schemas, editor settings). */
export const MAX_JSON_FILE_BYTES = 10 * 1024 * 1024;

/**
 * True when `error` is a Node.js system error with the given `code`.
 */
export function hasErrorCode(error: unknown, code: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === code
  );
}

/**
 * Render an error and its `cause` chain as a single line.
 */
export function describeError(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; current !== undefined && current !== null && depth < 5; depth++) {
    parts.push(current instanceof Error ? current.message : String(current));
    current = current instanceof Error ? current.cause : undefined;
  }
  return parts.length > 0 ? parts.join(': ') : 'Unknown error';
}

/**
 * Validate that `name` is a plain file name: no directory separators, not `.`/`..`,
 * not absolute, no drive or stream designator (`:`), and no NUL bytes.
 */
export function assertSafeFileName(
  name: unknown,
  label = 'schemaFileName',
): asserts name is string {
  if (typeof name !== 'string' || name.length === 0) {
    throw new Error(`Invalid ${label}: must be a non-empty file name`);
  }
  const invalid =
    name === '.' ||
    name === '..' ||
    isAbsolute(name) ||
    /[\\/:\0]/.test(name) ||
    basename(name) !== name;
  if (invalid) {
    throw new Error(
      `Invalid ${label} "${name}": must be a plain file name without directory separators`,
    );
  }
}

/**
 * True when `target` is `root` itself or a path inside `root`.
 * Uses `path.relative`, so sibling directories (`proj` vs `proj-evil`) are not
 * considered inside, and comparison is case-insensitive on Windows.
 */
export function isPathInside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return !(rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel));
}

/**
 * Throw unless `target` is strictly inside `root`.
 */
export function assertContained(root: string, target: string): void {
  if (relative(root, target) === '' || !isPathInside(root, target)) {
    throw new Error(`Refusing to use ${target}: it is outside ${root}`);
  }
}

/**
 * `lstat` that returns `undefined` for a missing path instead of throwing.
 */
export async function lstatIfExists(path: string): Promise<Stats | undefined> {
  try {
    return await fs.lstat(path);
  } catch (error: unknown) {
    if (hasErrorCode(error, 'ENOENT')) {
      return undefined;
    }
    throw new Error(`Could not inspect ${path}`, { cause: error });
  }
}

/**
 * Throw if `path` itself is a symbolic link (dangling or not). A missing path is fine.
 */
export async function assertNotSymlink(path: string): Promise<void> {
  const stats = await lstatIfExists(path);
  if (stats?.isSymbolicLink()) {
    throw new Error(`Refusing to use ${path}: it is a symbolic link`);
  }
}

/**
 * Throw if `target` or any directory between `root` (exclusive) and `target` is a
 * symbolic link. Missing components are fine: the walk stops at the first one.
 */
export async function assertNoSymlinksBelow(root: string, target: string): Promise<void> {
  assertContained(root, target);
  let current = root;
  for (const part of relative(root, target).split(sep)) {
    current = join(current, part);
    const stats = await lstatIfExists(current);
    if (!stats) {
      return;
    }
    if (stats.isSymbolicLink()) {
      throw new Error(`Refusing to use ${target}: ${current} is a symbolic link`);
    }
  }
}

/**
 * Read a regular file as UTF-8 without following a symbolic link at `path`
 * (directories above it may still be links). Returns `undefined` when missing.
 */
export async function readRegularFileIfExists(
  path: string,
  maxBytes = MAX_JSON_FILE_BYTES,
): Promise<string | undefined> {
  const stats = await lstatIfExists(path);
  if (!stats) {
    return undefined;
  }
  if (stats.isSymbolicLink()) {
    throw new Error(`Refusing to read ${path}: it is a symbolic link`);
  }
  if (!stats.isFile()) {
    throw new Error(`Refusing to read ${path}: it is not a regular file`);
  }

  // O_NOFOLLOW closes the lstat/open race on platforms that support it.
  const noFollow = fsConstants.O_NOFOLLOW ?? 0;
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(path, fsConstants.O_RDONLY | noFollow);
    const opened = await handle.stat();
    if (!opened.isFile()) {
      throw new Error('not a regular file');
    }
    if (opened.size > maxBytes) {
      throw new Error(`larger than ${maxBytes} bytes`);
    }
    return await handle.readFile('utf8');
  } catch (error: unknown) {
    throw new Error(`Could not read ${path}`, { cause: error });
  } finally {
    await handle?.close();
  }
}

const RENAME_RETRY_CODES = ['EPERM', 'EACCES', 'EBUSY'];

async function renameWithRetry(from: string, to: string): Promise<void> {
  // Windows can briefly lock files (antivirus, indexers); retry a few times there.
  const attempts = process.platform === 'win32' ? 4 : 1;
  for (let attempt = 1; ; attempt++) {
    try {
      await fs.rename(from, to);
      return;
    } catch (error: unknown) {
      const retryable = RENAME_RETRY_CODES.some((code) => hasErrorCode(error, code));
      if (!retryable || attempt >= attempts) {
        throw error;
      }
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 50 * attempt));
    }
  }
}

export interface AtomicWriteOptions {
  /** Create missing parent directories first. */
  createParents?: boolean;
}

/**
 * Write `data` to `target` atomically: write a uniquely named temp file in the
 * same directory (opened with O_CREAT|O_EXCL, so it never follows a pre-planted
 * link), flush it, then `rename` it over `target`. A symbolic link at `target`
 * is replaced, not followed, and a crash never leaves a truncated `target`.
 * The existing file's permission bits are preserved when `target` is a regular file.
 */
export async function writeFileAtomic(
  target: string,
  data: string,
  options: AtomicWriteOptions = {},
): Promise<void> {
  const directory = dirname(target);
  if (options.createParents) {
    await fs.mkdir(directory, { recursive: true });
  }

  const existing = await lstatIfExists(target);
  const mode = existing?.isFile() ? existing.mode & 0o777 : 0o666;
  const tempPath = join(
    directory,
    `.${basename(target)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`,
  );

  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(tempPath, 'wx', mode);
    await handle.writeFile(data, 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    await renameWithRetry(tempPath, target);
  } catch (error: unknown) {
    await handle?.close().catch(() => undefined);
    await fs.rm(tempPath, { force: true }).catch(() => undefined);
    throw new Error(`Could not write ${target}`, { cause: error });
  }
}
