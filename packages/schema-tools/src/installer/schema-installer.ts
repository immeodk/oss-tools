/**
 * Generic JSON Schema installer for VS Code intellisense support
 * Functional approach for consistency
 *
 * Safety properties (see SECURITY.md):
 * - `schemaFileName` must be a plain file name; project paths must stay inside cwd.
 * - Project-local installs refuse to write through, or delete, a symbolic link at the
 *   destination file or any directory between cwd and it. Global installs refuse a
 *   symbolic link at the destination file.
 * - Every write goes to a temp file in the same directory and is renamed into place.
 * - Editor settings are edited as JSONC: only the schema mapping changes, and a file
 *   that cannot be parsed is reported as a failure and left untouched.
 */

import { promises as fs } from 'fs';
import { resolve, join, dirname } from 'path';
import { existsSync } from 'fs';
import chalk from 'chalk';
import {
  getEditorConfig,
  getSupportedEditors,
  getDefaultEditor,
  schemaMappingKey,
  supportsAutomaticSettings,
  toGlobPatterns,
} from '../editor-configs/editor-configs.js';
import {
  assertContained,
  assertNoSymlinksBelow,
  assertNotSymlink,
  assertSafeFileName,
  describeError,
  lstatIfExists,
  readRegularFileIfExists,
  writeFileAtomic,
} from '../internal/safe-fs.js';
import {
  removeSchemaMappings,
  setSchemaMapping,
  type SettingsEdit,
} from '../internal/jsonc-settings.js';
import type {
  SchemaInstallerConfig,
  SchemaInstallerOptions,
  SchemaInstallResult,
  SchemaInfo,
  EditorSchemaInfo,
  EditorType,
} from '../types/index.js';

/**
 * Resolved, validated locations for one editor and scope.
 */
interface InstallTargets {
  editor: EditorType;
  global: boolean;
  /** Working directory the project-local paths are contained in */
  cwd: string;
  schemaPath: string;
  /** Undefined for editors that need manual setup (Rider) */
  settingsPath?: string;
  /** Key under the editor's schema settings, as written by install */
  mappingKey: string;
}

interface BundledSchema {
  path: string;
  content: string;
  schema: Record<string, unknown>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function scopeLabel(global: boolean, capitalized: boolean): string {
  if (capitalized) {
    return global ? 'Global' : 'Local';
  }
  return global ? 'globally' : 'locally';
}

/**
 * Get global schema directory path for a specific editor
 */
function getGlobalSchemaPath(config: SchemaInstallerConfig, editor: EditorType): string {
  assertSafeFileName(config.schemaFileName);
  return join(getEditorConfig(editor).getSchemaDirectory(), config.schemaFileName);
}

/**
 * Get project-local schema path (always a direct child of `cwd`)
 */
function getProjectSchemaPath(config: SchemaInstallerConfig, cwd: string): string {
  assertSafeFileName(config.schemaFileName);
  const schemaPath = resolve(cwd, config.schemaFileName);
  assertContained(cwd, schemaPath);
  return schemaPath;
}

/**
 * Resolve and validate every path an install or uninstall will touch.
 */
function resolveTargets(
  config: SchemaInstallerConfig,
  editor: EditorType,
  global: boolean,
): InstallTargets {
  const cwd = process.cwd();
  const editorConfig = getEditorConfig(editor);
  const schemaPath = global
    ? getGlobalSchemaPath(config, editor)
    : getProjectSchemaPath(config, cwd);

  let settingsPath: string | undefined;
  if (supportsAutomaticSettings(editor)) {
    settingsPath = global
      ? editorConfig.getGlobalSettingsPath()
      : editorConfig.getWorkspaceSettingsPath();
    if (!global) {
      assertContained(cwd, settingsPath);
    }
  }

  const mappingKey = schemaMappingKey(schemaPath, global ? undefined : cwd);
  return { editor, global, cwd, schemaPath, settingsPath, mappingKey };
}

/**
 * Refuse destinations reached through symbolic links. Project-local: the file and
 * every directory from cwd down to it. Global: the file itself (users commonly
 * symlink directories such as ~/.config, which is their own choice).
 */
async function assertSafeDestination(targets: InstallTargets, path: string): Promise<void> {
  if (targets.global) {
    await assertNotSymlink(path);
  } else {
    await assertNoSymlinksBelow(targets.cwd, path);
  }
}

/**
 * Load and validate the bundled schema: a regular file (not a symbolic link)
 * containing a JSON object. Returns undefined when it does not exist.
 */
async function loadBundledSchema(
  config: SchemaInstallerConfig,
  cwd: string,
): Promise<BundledSchema | undefined> {
  const path = config.bundledSchemaPath
    ? resolve(config.bundledSchemaPath)
    : resolve(cwd, config.schemaFileName);
  const content = await readRegularFileIfExists(path);
  if (content === undefined) {
    return undefined;
  }
  let schema: unknown;
  try {
    schema = JSON.parse(content);
  } catch (error: unknown) {
    throw new Error(`Bundled schema ${path} is not valid JSON`, { cause: error });
  }
  if (!isPlainObject(schema)) {
    throw new Error(`Bundled schema ${path} does not contain a JSON object`);
  }
  return { path, content, schema };
}

/**
 * Log message if verbose mode is enabled
 */
function log(
  message: string,
  config: SchemaInstallerConfig,
  options: SchemaInstallerOptions,
): void {
  if (options.verbose) {
    console.log(chalk.dim(`[${config.toolName}] ${message}`));
  }
}

function settingsFailure(
  targets: InstallTargets,
  reason: string,
  action: 'install' | 'uninstall',
): SchemaInstallResult {
  const editorConfig = getEditorConfig(targets.editor);
  const scope = scopeLabel(targets.global, true);
  const manual =
    action === 'install'
      ? `add "${targets.mappingKey}" under "${editorConfig.schemaSettingsKey}" manually`
      : `remove "${targets.mappingKey}" from "${editorConfig.schemaSettingsKey}" manually`;
  return {
    success: false,
    message: `${scope} ${action} failed for ${editorConfig.name}: could not update ${targets.settingsPath} (${reason}). Nothing was changed; ${manual}.`,
    schemaPath: targets.schemaPath,
    settingsPath: targets.settingsPath,
  };
}

/**
 * Install schema globally for specified editor(s)
 */
export async function installGlobalSchema(
  config: SchemaInstallerConfig,
  options: SchemaInstallerOptions = {},
): Promise<SchemaInstallResult> {
  const editor = options.editor || getDefaultEditor();

  if (options.allEditors) {
    return await installForAllEditors(config, { ...options, global: true });
  }

  return await installForSingleEditor(config, editor, { ...options, global: true });
}

/**
 * Install schema for a single editor (global or project-local per `options.global`)
 */
async function installForSingleEditor(
  config: SchemaInstallerConfig,
  editor: EditorType,
  options: SchemaInstallerOptions,
): Promise<SchemaInstallResult> {
  const global = options.global || false;
  try {
    const editorConfig = getEditorConfig(editor);
    const targets = resolveTargets(config, editor, global);
    const bundled = await loadBundledSchema(config, targets.cwd);
    if (!bundled) {
      return {
        success: false,
        message: `Schema file not found. Run "npm run schema" to generate it first.`,
      };
    }

    await assertSafeDestination(targets, targets.schemaPath);
    if (targets.settingsPath) {
      await assertSafeDestination(targets, targets.settingsPath);
    }

    const existing = await lstatIfExists(targets.schemaPath);
    if (existing && !existing.isFile()) {
      throw new Error(`${targets.schemaPath} exists and is not a regular file`);
    }
    if (existing && !options.force) {
      return {
        success: true,
        message: `${scopeLabel(global, true)} schema already installed for ${editorConfig.name}`,
      };
    }

    // Compute the settings change before writing anything, so an unparsable
    // settings file leaves the system exactly as it was.
    const edit = await planSettingsInstall(config, targets);
    if (edit && !edit.ok) {
      return settingsFailure(targets, edit.reason, 'install');
    }

    await writeFileAtomic(targets.schemaPath, bundled.content, { createParents: true });
    log(`Schema installed to: ${targets.schemaPath}`, config, options);

    if (targets.settingsPath && edit?.ok && edit.changed) {
      await writeFileAtomic(targets.settingsPath, edit.text, { createParents: true });
      log(`Updated ${editorConfig.name} settings: ${targets.settingsPath}`, config, options);
    }

    return buildInstallResult(config, targets, options);
  } catch (error: unknown) {
    return {
      success: false,
      message: `${scopeLabel(global, true)} installation failed for ${getEditorConfig(editor).name}: ${describeError(error)}`,
    };
  }
}

/**
 * Read the editor settings (if any) and compute the edited text. Undefined for
 * editors without automatic settings support.
 */
async function planSettingsInstall(
  config: SchemaInstallerConfig,
  targets: InstallTargets,
): Promise<SettingsEdit | undefined> {
  if (!targets.settingsPath) {
    return undefined;
  }
  const current = (await readRegularFileIfExists(targets.settingsPath)) ?? '';
  return setSchemaMapping(
    current,
    getEditorConfig(targets.editor).schemaSettingsKey,
    targets.mappingKey,
    toGlobPatterns(config.yamlPatterns),
  );
}

function buildInstallResult(
  config: SchemaInstallerConfig,
  targets: InstallTargets,
  options: SchemaInstallerOptions,
): SchemaInstallResult {
  const editorConfig = getEditorConfig(targets.editor);
  let message = `Schema installed ${scopeLabel(targets.global, false)} for ${editorConfig.name}`;

  if (targets.settingsPath) {
    message += ' and configured for intellisense';
  } else {
    const mapping = editorConfig.createSchemaMapping(targets.schemaPath, config.yamlPatterns);
    log(`${editorConfig.name} schema configuration requires manual setup:`, config, options);
    log(typeof mapping.instructions === 'string' ? mapping.instructions : '', config, options);
    message += ' - Manual IDE configuration required (automatic settings update not supported)';
  }

  return {
    success: true,
    message,
    schemaPath: targets.schemaPath,
    settingsPath: targets.settingsPath,
  };
}

/**
 * Install schema locally for specified editor(s)
 */
export async function installProjectSchema(
  config: SchemaInstallerConfig,
  options: SchemaInstallerOptions = {},
): Promise<SchemaInstallResult> {
  const editor = options.editor || getDefaultEditor();

  if (options.allEditors) {
    return await installForAllEditors(config, { ...options, global: false });
  }

  return await installForSingleEditor(config, editor, { ...options, global: false });
}

/**
 * Install schema for all supported editors
 */
async function installForAllEditors(
  config: SchemaInstallerConfig,
  options: SchemaInstallerOptions,
): Promise<SchemaInstallResult> {
  const editors = getSupportedEditors();
  const results: SchemaInstallResult[] = [];

  for (const editor of editors) {
    const result = await installForSingleEditor(config, editor, options);
    results.push(result);
  }

  const successCount = results.filter((r) => r.success).length;
  const failureCount = results.length - successCount;
  const failures = results.filter((r) => !r.success).map((r) => r.message);

  if (failureCount === 0) {
    const scope = scopeLabel(options.global || false, false);
    return {
      success: true,
      message: `Schema installed ${scope} for all ${editors.length} supported editors`,
    };
  } else if (successCount > 0) {
    const scope = scopeLabel(options.global || false, false);
    return {
      success: true,
      message: `Schema installed ${scope} for ${successCount}/${editors.length} editors (${failureCount} failed: ${failures.join('; ')})`,
    };
  } else {
    const scope = scopeLabel(options.global || false, true);
    return {
      success: false,
      message: `${scope} installation failed for all editors: ${failures.join('; ')}`,
    };
  }
}

/**
 * Uninstall global schema for specified editor(s)
 */
export async function uninstallGlobalSchema(
  config: SchemaInstallerConfig,
  options: SchemaInstallerOptions = {},
): Promise<SchemaInstallResult> {
  const editor = options.editor || getDefaultEditor();

  if (options.allEditors) {
    return await uninstallForAllEditors(config, { ...options, global: true });
  }

  return await uninstallForSingleEditor(config, editor, { ...options, global: true });
}

function normalizeName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Decide whether `content` is the schema this tool installed. Returns a refusal
 * reason, or undefined when it is safe to delete.
 *
 * The file must be a JSON object with a string `$schema`. If the bundled schema
 * is available, its `$id` (or, without one, its `title`) must match. Otherwise
 * the file's `$id` or `title` must mention the tool name (ignoring case and
 * punctuation).
 */
function installedSchemaMismatch(
  content: string,
  config: SchemaInstallerConfig,
  bundled: Record<string, unknown> | undefined,
): string | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return 'it is not valid JSON';
  }
  if (!isPlainObject(parsed) || typeof parsed.$schema !== 'string') {
    return 'it does not look like a JSON Schema (no "$schema" property)';
  }
  if (bundled && typeof bundled.$id === 'string') {
    return parsed.$id === bundled.$id ? undefined : `its "$id" does not match the bundled schema`;
  }
  if (bundled && typeof bundled.title === 'string') {
    return parsed.title === bundled.title
      ? undefined
      : `its "title" does not match the bundled schema`;
  }
  const needle = normalizeName(config.toolName);
  const mentionsTool = [parsed.$id, parsed.title].some(
    (value) => typeof value === 'string' && normalizeName(value).includes(needle),
  );
  return mentionsTool ? undefined : `its "$id"/"title" do not mention ${config.toolName}`;
}

/**
 * Check the installed schema file and report whether it should be deleted.
 * Throws when the path exists but must not be deleted.
 */
async function checkSchemaFileForRemoval(
  config: SchemaInstallerConfig,
  targets: InstallTargets,
): Promise<boolean> {
  const content = await readRegularFileIfExists(targets.schemaPath);
  if (content === undefined) {
    return false;
  }
  const bundled = await loadBundledSchema(config, targets.cwd).catch(() => undefined);
  // When the bundled schema is the file being removed, it cannot identify itself.
  const reference = bundled && bundled.path !== targets.schemaPath ? bundled.schema : undefined;
  const mismatch = installedSchemaMismatch(content, config, reference);
  if (mismatch) {
    throw new Error(`Refusing to delete ${targets.schemaPath}: ${mismatch}`);
  }
  return true;
}

/**
 * Uninstall schema for a single editor
 */
async function uninstallForSingleEditor(
  config: SchemaInstallerConfig,
  editor: EditorType,
  options: SchemaInstallerOptions,
): Promise<SchemaInstallResult> {
  const global = options.global || false;
  try {
    const editorConfig = getEditorConfig(editor);
    const targets = resolveTargets(config, editor, global);

    await assertSafeDestination(targets, targets.schemaPath);
    if (targets.settingsPath) {
      await assertSafeDestination(targets, targets.settingsPath);
    }

    const removeFile = await checkSchemaFileForRemoval(config, targets);

    if (targets.settingsPath) {
      const current = await readRegularFileIfExists(targets.settingsPath);
      if (current !== undefined) {
        // Also remove the key an older release might have computed differently.
        const legacyKeys = Object.keys(
          editorConfig.createSchemaMapping(targets.schemaPath, config.yamlPatterns),
        );
        const keys = [...new Set([targets.mappingKey, ...legacyKeys])];
        const edit = removeSchemaMappings(current, editorConfig.schemaSettingsKey, keys);
        if (!edit.ok) {
          return settingsFailure(targets, edit.reason, 'uninstall');
        }
        if (edit.changed) {
          await writeFileAtomic(targets.settingsPath, edit.text);
          log(
            `Removed schema mapping from ${editorConfig.name} settings: ${targets.settingsPath}`,
            config,
            options,
          );
        }
      }
    }

    if (removeFile) {
      await fs.unlink(targets.schemaPath);
      log(`Removed schema: ${targets.schemaPath}`, config, options);
    }

    return {
      success: true,
      message: `${scopeLabel(global, true)} schema uninstalled successfully from ${editorConfig.name}`,
      schemaPath: targets.schemaPath,
      settingsPath: targets.settingsPath,
    };
  } catch (error: unknown) {
    return {
      success: false,
      message: `${scopeLabel(global, true)} uninstall failed for ${getEditorConfig(editor).name}: ${describeError(error)}`,
    };
  }
}

/**
 * Uninstall local schema for specified editor(s)
 */
export async function uninstallProjectSchema(
  config: SchemaInstallerConfig,
  options: SchemaInstallerOptions = {},
): Promise<SchemaInstallResult> {
  const editor = options.editor || getDefaultEditor();

  if (options.allEditors) {
    return await uninstallForAllEditors(config, { ...options, global: false });
  }

  return await uninstallForSingleEditor(config, editor, { ...options, global: false });
}

/**
 * Uninstall schema for all supported editors
 */
async function uninstallForAllEditors(
  config: SchemaInstallerConfig,
  options: SchemaInstallerOptions,
): Promise<SchemaInstallResult> {
  const editors = getSupportedEditors();
  const results: SchemaInstallResult[] = [];

  for (const editor of editors) {
    const result = await uninstallForSingleEditor(config, editor, options);
    results.push(result);
  }

  const successCount = results.filter((r) => r.success).length;
  const failureCount = results.length - successCount;
  const failures = results.filter((r) => !r.success).map((r) => r.message);

  const scope = scopeLabel(options.global || false, true);
  if (failureCount === 0) {
    return {
      success: true,
      message: `${scope} schema uninstalled from all ${editors.length} supported editors`,
    };
  } else if (successCount > 0) {
    return {
      success: true,
      message: `${scope} schema uninstalled from ${successCount}/${editors.length} editors (${failureCount} failed: ${failures.join('; ')})`,
    };
  } else {
    return {
      success: false,
      message: `${scope} uninstall failed for all editors: ${failures.join('; ')}`,
    };
  }
}

/**
 * Read version from a schema file (regular files only; symbolic links are ignored)
 */
async function getSchemaVersion(schemaPath: string): Promise<string | undefined> {
  try {
    const schemaContent = await readRegularFileIfExists(schemaPath);
    if (schemaContent === undefined) {
      return undefined;
    }
    const schema: unknown = JSON.parse(schemaContent);
    if (!isPlainObject(schema)) {
      return undefined;
    }
    const version = schema.version ?? schema.$id;
    return typeof version === 'string' ? version : undefined;
  } catch {
    return undefined;
  }
}

async function isRegularFile(path: string): Promise<boolean> {
  try {
    return (await lstatIfExists(path))?.isFile() === true;
  } catch {
    return false;
  }
}

/**
 * Get tool version from package.json
 */
async function getToolVersion(config?: SchemaInstallerConfig): Promise<string | undefined> {
  try {
    // If config with bundled schema path is provided, use that to find package.json
    if (config?.bundledSchemaPath) {
      const schemaPath = resolve(config.bundledSchemaPath);
      const packagePath = join(dirname(schemaPath), 'package.json');
      if (existsSync(packagePath)) {
        const packageContent = await fs.readFile(packagePath, 'utf-8');
        const packageJson = JSON.parse(packageContent);
        return packageJson.version;
      }
    }

    // Fallback: Look for package.json in current directory or parent directories
    let currentDir = process.cwd();
    while (currentDir !== dirname(currentDir)) {
      const packagePath = join(currentDir, 'package.json');
      if (existsSync(packagePath)) {
        const packageContent = await fs.readFile(packagePath, 'utf-8');
        const packageJson = JSON.parse(packageContent);
        return packageJson.version;
      }
      currentDir = dirname(currentDir);
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/**
 * Get schema installation information for all editors
 */
export async function getSchemaInfo(config: SchemaInstallerConfig): Promise<SchemaInfo> {
  const editors = getSupportedEditors();
  const toolVersion = await getToolVersion(config);
  const projectSchemaPath = getProjectSchemaPath(config, process.cwd());

  const editorInfos = await Promise.all(
    editors.map(async (editor): Promise<EditorSchemaInfo> => {
      const editorConfig = getEditorConfig(editor);
      const globalSchemaPath = getGlobalSchemaPath(config, editor);

      const [globalSchemaVersion, localSchemaVersion, globalInstalled, localInstalled] =
        await Promise.all([
          getSchemaVersion(globalSchemaPath),
          getSchemaVersion(projectSchemaPath),
          isRegularFile(globalSchemaPath),
          isRegularFile(projectSchemaPath),
        ]);

      return {
        editor,
        editorName: editorConfig.name,
        globalInstalled,
        localInstalled,
        globalPath: globalSchemaPath,
        localPath: projectSchemaPath,
        globalSettingsPath: editorConfig.getGlobalSettingsPath(),
        workspaceSettingsPath: editorConfig.getWorkspaceSettingsPath(),
        globalSchemaVersion,
        localSchemaVersion,
      };
    }),
  );

  return {
    toolVersion,
    editors: editorInfos,
  };
}
