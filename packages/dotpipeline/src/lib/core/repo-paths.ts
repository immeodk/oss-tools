import fs from 'fs';
import path from 'path';

/**
 * Find the root of the git repository containing `start` (the nearest
 * ancestor with a `.git` directory or file). Falls back to `start` when not
 * inside a repository. Walks the filesystem rather than spawning `git`, so it
 * can't be redirected by a planted executable.
 */
export function findRepositoryRoot(start: string = process.cwd()): string {
  let dir = path.resolve(start);
  for (;;) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return path.resolve(start);
    dir = parent;
  }
}

const isInside = (child: string, parent: string): boolean => {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

/**
 * Resolve a path from dotpipeline.yaml (relative to the working directory)
 * and ensure it stays inside the repository — after following symlinks.
 *
 * Config files and the files they point to come from the checked-out branch.
 * Without this, a branch could point an app-settings file, Bicep file or
 * Docker build context at (or symlink it to) something like the Azure CLI's
 * token cache, and dotpipeline would send it to Azure or bake it into an
 * image.
 *
 * Returns the resolved (non-canonical) absolute path for use in commands.
 * Paths that don't exist yet are checked lexically only; the tool reading
 * them will fail on its own.
 */
export function resolveRepositoryPath(
  configPath: string,
  label: string,
  root: string = findRepositoryRoot(),
): string {
  const shown = JSON.stringify(configPath);
  // Remote references (git/https URLs, scp-style `git@host:repo`) are not
  // paths; tools like `docker build` would fetch them.
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(configPath) || /^[^/\\]+@[^/\\]+:/.test(configPath)) {
    throw new Error(`${label} ${shown} must be a path inside the repository, not a URL`);
  }

  const resolved = path.resolve(process.cwd(), configPath);
  const realRoot = fs.realpathSync.native(root);

  if (!isInside(resolved, root) && !isInside(resolved, realRoot)) {
    throw new Error(`${label} ${shown} is outside the repository (${root})`);
  }
  // `.git/` holds credentials persisted by CI checkouts and hooks; it is never
  // a legitimate input for an app settings file, Bicep file or build context.
  const insideGitDir = (dir: string, base: string): boolean =>
    isInside(dir, path.join(base, '.git'));
  if (insideGitDir(resolved, root) || insideGitDir(resolved, realRoot)) {
    throw new Error(`${label} ${shown} points into the repository's .git directory`);
  }
  if (fs.existsSync(resolved)) {
    const real = fs.realpathSync.native(resolved);
    if (!isInside(real, realRoot) || insideGitDir(real, realRoot)) {
      throw new Error(
        `${label} ${shown} resolves through a symbolic link to a location outside the repository`,
      );
    }
  }
  return resolved;
}
