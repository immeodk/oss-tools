/**
 * Editor-specific configurations for schema installation
 */

import { join, relative } from 'path';
import { homedir, platform } from 'os';
import type { EditorType, EditorConfig } from '../types/index.js';
import { isPathInside } from '../internal/safe-fs.js';

/**
 * Value returned instead of a settings path for editors whose schema settings
 * cannot be edited automatically (JetBrains Rider).
 */
export const MANUAL_SETUP_SETTINGS = 'manual setup: not supported for automatic install';

/**
 * Editors whose settings this package never edits; install only copies the
 * schema file and the user maps it in the IDE.
 */
const MANUAL_SETUP_EDITORS: ReadonlySet<EditorType> = new Set<EditorType>(['rider']);

/**
 * Whether the editor's settings can be updated automatically.
 */
export function supportsAutomaticSettings(editor: EditorType): boolean {
  return !MANUAL_SETUP_EDITORS.has(editor);
}

/**
 * Key used in `yaml.schemas` for a schema file. Inside `workspaceRoot` it is a
 * `./`-prefixed relative path; otherwise (or with no root) the absolute path
 * with forward slashes. Install and uninstall both use this function.
 */
export function schemaMappingKey(schemaPath: string, workspaceRoot?: string): string {
  if (workspaceRoot !== undefined && isPathInside(workspaceRoot, schemaPath)) {
    return './' + relative(workspaceRoot, schemaPath).replace(/\\/g, '/');
  }
  return schemaPath.replace(/\\/g, '/');
}

/**
 * Turn file names into `**`-prefixed globs, without doubling an existing prefix.
 */
export function toGlobPatterns(patterns: string[]): string[] {
  return patterns.map((p) => (p.startsWith('**/') ? p : `**/${p}`));
}

/**
 * Build a `yaml.schemas` mapping (VS Code and Cursor).
 */
function createYamlSchemaMapping(schemaPath: string, patterns: string[]): Record<string, unknown> {
  // Relative path rather than a file:// URL: the YAML extension resolves those
  // more reliably, especially on Windows.
  return {
    [schemaMappingKey(schemaPath, process.cwd())]: toGlobPatterns(patterns),
  };
}

/**
 * VS Code editor configuration
 * Note: "Global" settings are user-specific, not system-wide
 */
const vscodeConfig: EditorConfig = {
  name: 'VS Code',

  getGlobalSettingsPath: () => {
    const homeDir = homedir();
    switch (platform()) {
      case 'darwin': // macOS
        return join(homeDir, 'Library', 'Application Support', 'Code', 'User', 'settings.json');
      case 'win32': // Windows
        return join(homeDir, 'AppData', 'Roaming', 'Code', 'User', 'settings.json');
      default: // Linux and others
        return join(homeDir, '.config', 'Code', 'User', 'settings.json');
    }
  },

  getWorkspaceSettingsPath: () => {
    return join(process.cwd(), '.vscode', 'settings.json');
  },

  getSchemaDirectory: () => {
    // User-specific schema directory
    return join(homedir(), '.vscode', 'schemas');
  },

  createSchemaMapping: createYamlSchemaMapping,

  schemaSettingsKey: 'yaml.schemas',
};

/**
 * Cursor editor configuration (uses VS Code-compatible settings)
 * Note: These are user-specific paths, not system-global
 */
const cursorConfig: EditorConfig = {
  name: 'Cursor',

  getGlobalSettingsPath: () => {
    const homeDir = homedir();
    switch (platform()) {
      case 'darwin': // macOS
        return join(homeDir, 'Library', 'Application Support', 'Cursor', 'User', 'settings.json');
      case 'win32': // Windows - follows VS Code pattern
        return join(homeDir, 'AppData', 'Roaming', 'Cursor', 'User', 'settings.json');
      default: // Linux and others
        return join(homeDir, '.config', 'Cursor', 'User', 'settings.json');
    }
  },

  getWorkspaceSettingsPath: () => {
    // Cursor uses .vscode for workspace settings (VS Code compatible)
    return join(process.cwd(), '.vscode', 'settings.json');
  },

  getSchemaDirectory: () => {
    const homeDir = homedir();
    switch (platform()) {
      case 'darwin': // macOS
        return join(homeDir, 'Library', 'Application Support', 'Cursor', 'User', 'schemas');
      case 'win32': // Windows - follows VS Code pattern
        return join(homeDir, 'AppData', 'Roaming', 'Cursor', 'User', 'schemas');
      default: // Linux and others
        return join(homeDir, '.config', 'Cursor', 'User', 'schemas');
    }
  },

  createSchemaMapping: createYamlSchemaMapping,

  schemaSettingsKey: 'yaml.schemas',
};

/**
 * JetBrains Rider configuration.
 * Rider has built-in JSON/YAML schema support, but its mappings live in IDE
 * settings this package does not edit: install copies the schema file only,
 * and the settings-path getters return {@link MANUAL_SETUP_SETTINGS}.
 */
const riderConfig: EditorConfig = {
  name: 'JetBrains Rider',

  getGlobalSettingsPath: () => MANUAL_SETUP_SETTINGS,

  getWorkspaceSettingsPath: () => MANUAL_SETUP_SETTINGS,

  getSchemaDirectory: () => {
    const homeDir = homedir();
    switch (platform()) {
      case 'darwin': // macOS
        return join(homeDir, 'Library', 'Application Support', 'JetBrains', 'Rider', 'schemas');
      case 'win32': // Windows
        return join(homeDir, 'AppData', 'Roaming', 'JetBrains', 'Rider', 'schemas');
      default: // Linux
        return join(homeDir, '.config', 'JetBrains', 'Rider', 'schemas');
    }
  },

  createSchemaMapping: (schemaPath: string, patterns: string[]) => {
    // Rider doesn't use external JSON for schema mapping
    // Return instructions for manual setup
    return {
      instructions: `To configure in Rider:
1. File > Settings > Languages & Frameworks > Schemas and DTDs > JSON Schema Mappings
2. Click '+' to add new mapping
3. Schema file: ${schemaPath}
4. File path patterns: ${patterns.join(', ')}`,
    };
  },

  schemaSettingsKey: 'manual_configuration',
};

/**
 * Map of editor types to their configurations
 */
export const editorConfigs: Record<EditorType, EditorConfig> = {
  vscode: vscodeConfig,
  cursor: cursorConfig,
  rider: riderConfig,
};

/**
 * Get editor configuration by type
 */
export function getEditorConfig(editor: EditorType): EditorConfig {
  return editorConfigs[editor];
}

/**
 * Get all supported editor types
 */
export function getSupportedEditors(): EditorType[] {
  return Object.keys(editorConfigs) as EditorType[];
}

/**
 * Get default editor (VS Code)
 */
export function getDefaultEditor(): EditorType {
  return 'vscode';
}
