/**
 * Temp-directory sandbox for filesystem tests: a fake home directory (via HOME and
 * USERPROFILE, which `os.homedir()` honours) and a project directory used as cwd.
 * Never touches the real home directory.
 */

import { mkdtempSync, mkdirSync, rmSync, symlinkSync } from 'fs';
import { createRequire } from 'module';
import { tmpdir } from 'os';
import { join } from 'path';

export interface Sandbox {
  root: string;
  home: string;
  project: string;
  /** A directory outside both home and project, standing in for sensitive files */
  outside: string;
  cleanup: () => void;
}

export function createSandbox(): Sandbox {
  const root = mkdtempSync(join(tmpdir(), 'schema-tools-test-'));
  const home = join(root, 'home');
  const project = join(root, 'proj');
  const outside = join(root, 'outside');
  for (const dir of [home, project, outside]) {
    mkdirSync(dir, { recursive: true });
  }

  const previous = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  const previousCwd = process.cwd();
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.chdir(project);

  const cleanup = (): void => {
    process.chdir(previousCwd);
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
    rmSync(root, { recursive: true, force: true });
  };

  return { root, home, project, outside, cleanup };
}

export const SYMLINK_SKIP_REASON =
  'creating file symlinks needs Developer Mode or admin rights on Windows (EPERM)';

/**
 * Create a symbolic link. Returns false when the OS refuses with EPERM (Windows
 * without symlink privilege) so the caller can skip. Directory links use a
 * junction on Windows, which needs no privilege.
 */
export function trySymlink(target: string, path: string, kind: 'file' | 'dir'): boolean {
  try {
    symlinkSync(target, path, kind === 'dir' ? 'junction' : 'file');
    return true;
  } catch (error: unknown) {
    if ((error as { code?: unknown }).code === 'EPERM') {
      return false;
    }
    throw error;
  }
}

/**
 * Whether the `jsonc-parser` dependency can be resolved from the package.
 */
export function hasJsoncParser(): boolean {
  try {
    createRequire(import.meta.url).resolve('jsonc-parser');
    return true;
  } catch {
    return false;
  }
}
