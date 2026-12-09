import fs from 'fs';
import path from 'path';

/**
 * Rendering and path checks for `setup pr-signoff-pipeline`, kept free of
 * CLI concerns so they can be tested directly.
 */

/** Replaced with a semver range for the generating tool's major version. */
export const VERSION_RANGE_PLACEHOLDER = '{{PR_SIGNOFF_VERSION_RANGE}}';

/**
 * The template's "find the config" block, between two marker comments. The
 * template's version searches the checkout and fails unless exactly one
 * config file is found; `setup` replaces it with the known folder.
 */
const CONFIG_BLOCK =
  /^([ \t]*)# >>> pr-signoff: locate config[^\n]*\n[\s\S]*?^[ \t]*# <<< pr-signoff: locate config[^\n]*$/m;

/** `^<major>` for a `major.minor.patch` version string. */
export function majorVersionRange(version: string): string {
  const match = /^(\d+)\.\d+\.\d+/.exec(version);
  if (!match) {
    throw new Error(`Cannot derive a major version range from '${version}'`);
  }
  return `^${match[1]}`;
}

const SAFE_FOLDER_SEGMENT = /^[A-Za-z0-9._@+ -]+$/;

/**
 * Validate the repository-relative folder holding `pr-signoff.yaml` before it
 * is written into the pipeline's shell script. Only a conservative character
 * set is accepted (no quotes, `$`, backslashes or newlines), and no `.`/`..`
 * segments. Returns the folder without a trailing slash; `''` means the
 * repository root.
 */
export function normalizePipelineFolder(scopedFolder: string): string {
  const folder = scopedFolder.replace(/\/+$/, '');
  if (folder === '') return '';
  const segments = folder.split('/');
  const unsafe = segments.some(
    (segment) => segment === '.' || segment === '..' || !SAFE_FOLDER_SEGMENT.test(segment),
  );
  if (folder.startsWith('/') || unsafe) {
    throw new Error(
      `The folder '${scopedFolder}' can't be written into the pipeline script safely. ` +
        "Use folder names made of letters, digits, spaces and '._@+-', or edit the generated pipeline by hand.",
    );
  }
  return folder;
}

/**
 * Fill in the pipeline template: pin the install to `versionRange` and
 * replace the config search with a `cd` into the known folder. Replacement
 * text is built with replacer functions, so `$` sequences in it are never
 * interpreted as `String.replace` patterns.
 */
export function renderPipelineTemplate(
  template: string,
  options: { scopedFolder: string; versionRange: string },
): string {
  const folder = normalizePipelineFolder(options.scopedFolder);
  if (!/^\^\d+$/.test(options.versionRange)) {
    throw new Error(`Invalid pr-signoff version range '${options.versionRange}'`);
  }
  if (!template.includes(VERSION_RANGE_PLACEHOLDER) || !CONFIG_BLOCK.test(template)) {
    throw new Error('The pipeline template is missing its placeholders; reinstall pr-signoff');
  }

  const locateLines =
    folder === ''
      ? [
          '# pr-signoff.yaml is at the repository root (set by `pr-signoff setup pr-signoff-pipeline`)',
        ]
      : [
          '# Folder holding pr-signoff.yaml (set by `pr-signoff setup pr-signoff-pipeline`)',
          `cd -- './${folder}'`,
        ];

  return template
    .split(VERSION_RANGE_PLACEHOLDER)
    .join(options.versionRange)
    .replace(CONFIG_BLOCK, (_match: string, indent: string) =>
      locateLines.map((line) => `${indent}${line}`).join('\n'),
    );
}

/**
 * Resolve `signoff.pipelineSignoff.pipelineDefinition` for writing. It must be
 * relative, resolve inside the git root (after following symlinks in the
 * directories above it), and not itself be a symlink — otherwise `setup`
 * could be pointed at a file outside the repository.
 *
 * Returns the absolute path to write and the repository-relative path (with
 * `/` separators) to register with Azure DevOps.
 */
export function resolvePipelineDefinitionPath(options: {
  gitRoot: string;
  cwd: string;
  definition: string;
}): { absolutePath: string; repoRelativePath: string } {
  const { gitRoot, cwd, definition } = options;
  if (path.isAbsolute(definition) || path.win32.isAbsolute(definition)) {
    throw new Error(`pipelineDefinition must be a relative path (got '${definition}')`);
  }

  const absolutePath = path.resolve(cwd, definition);

  if (fs.existsSync(absolutePath) && fs.lstatSync(absolutePath).isSymbolicLink()) {
    throw new Error(
      `pipelineDefinition '${definition}' is a symlink; refusing to write through it`,
    );
  }

  // Follow symlinks in the nearest existing ancestor, then re-append the rest.
  let ancestor = absolutePath;
  while (!fs.existsSync(ancestor)) {
    const parent = path.dirname(ancestor);
    if (parent === ancestor) break;
    ancestor = parent;
  }
  const realTarget = path.join(fs.realpathSync(ancestor), path.relative(ancestor, absolutePath));
  const repoRelative = path.relative(fs.realpathSync(gitRoot), realTarget);

  if (
    repoRelative === '' ||
    repoRelative === '..' ||
    repoRelative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(repoRelative)
  ) {
    throw new Error(`pipelineDefinition '${definition}' resolves outside the git repository`);
  }

  return { absolutePath, repoRelativePath: repoRelative.split(path.sep).join('/') };
}
