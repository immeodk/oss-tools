/**
 * Installing and uninstalling for all supported editors at once (`allEditors`),
 * against real temp directories with a fake home (never the real one).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import type { SchemaInstallerConfig } from '../../types/index.js';
import { getSupportedEditors } from '../../editor-configs/editor-configs.js';
import { createSandbox, hasJsoncParser, type Sandbox } from '../helpers/sandbox.js';

const BUNDLED_SCHEMA = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  $id: 'https://example.com/all-editors-schema.json',
  title: 'All Editors Test Configuration',
  type: 'object',
};

/** Every settings.json below `dir` (editor settings live in different subfolders). */
function findSettingsFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) found.push(...findSettingsFiles(full));
    else if (entry === 'settings.json') found.push(full);
  }
  return found;
}

const hasMappingFor = (settingsFile: string, schemaFileName: string): boolean =>
  readFileSync(settingsFile, 'utf8').includes(schemaFileName);

describe.skipIf(!hasJsoncParser())('allEditors install and uninstall', () => {
  let sandbox: Sandbox;
  let config: SchemaInstallerConfig;
  const editors = getSupportedEditors();

  beforeEach(() => {
    sandbox = createSandbox();
    const bundledPath = join(sandbox.root, 'pkg', 'all-editors-schema.json');
    mkdirSync(dirname(bundledPath), { recursive: true });
    writeFileSync(bundledPath, JSON.stringify(BUNDLED_SCHEMA, null, 2));
    config = {
      toolName: 'all-editors-tool',
      schemaFileName: 'all-editors-schema.json',
      yamlPatterns: ['tool.yaml'],
      bundledSchemaPath: bundledPath,
    };
  });

  afterEach(() => {
    sandbox.cleanup();
  });

  it('installs into the project for every editor and uninstalls again', async () => {
    const { installProjectSchema, uninstallProjectSchema } =
      await import('../../installer/schema-installer.js');

    const installed = await installProjectSchema(config, { allEditors: true });

    expect(installed.success).toBe(true);
    expect(installed.message).toContain(`all ${editors.length} supported editors`);
    expect(existsSync(join(sandbox.project, config.schemaFileName))).toBe(true);
    const settingsFiles = findSettingsFiles(sandbox.project);
    expect(settingsFiles.length).toBeGreaterThan(0);
    for (const file of settingsFiles) {
      expect(hasMappingFor(file, config.schemaFileName)).toBe(true);
    }

    const removed = await uninstallProjectSchema(config, { allEditors: true });

    expect(removed.success).toBe(true);
    expect(removed.message).toContain(`all ${editors.length} supported editors`);
    expect(existsSync(join(sandbox.project, config.schemaFileName))).toBe(false);
    for (const file of settingsFiles) {
      expect(hasMappingFor(file, config.schemaFileName)).toBe(false);
    }
  });

  it('installs globally under the (fake) home for every editor and uninstalls again', async () => {
    const { installGlobalSchema, uninstallGlobalSchema } =
      await import('../../installer/schema-installer.js');

    const installed = await installGlobalSchema(config, { allEditors: true });

    expect(installed.success).toBe(true);
    const settingsFiles = findSettingsFiles(sandbox.home);
    expect(settingsFiles.length).toBeGreaterThan(0);
    for (const file of settingsFiles) {
      expect(hasMappingFor(file, config.schemaFileName)).toBe(true);
    }
    // Nothing is written into the project for a global install
    expect(findSettingsFiles(sandbox.project)).toEqual([]);

    const removed = await uninstallGlobalSchema(config, { allEditors: true });

    expect(removed.success).toBe(true);
    for (const file of settingsFiles) {
      expect(hasMappingFor(file, config.schemaFileName)).toBe(false);
    }
  });

  it('reports a partial result and leaves an unparsable settings file untouched', async () => {
    const { installProjectSchema } = await import('../../installer/schema-installer.js');
    // Editors that share a project settings file (VS Code and Cursor both use
    // .vscode/settings.json) all fail on it; editors with manual setup (Rider)
    // still count as installed, so the overall result is a partial success.
    await installProjectSchema(config, { allEditors: true });
    const [broken] = findSettingsFiles(sandbox.project);
    expect(broken).toBeDefined();
    const unparsable = '{ "editor.fontSize": 14, oops';
    writeFileSync(broken!, unparsable);

    const result = await installProjectSchema(config, { allEditors: true, force: true });

    expect(result.success).toBe(true);
    expect(result.message).toMatch(/for \d+\/\d+ editors \(\d+ failed: /);
    expect(result.message).toContain('Nothing was changed');
    expect(readFileSync(broken!, 'utf8')).toBe(unparsable);
  });

  it('reports failure for every editor when the bundled schema is missing', async () => {
    const { installProjectSchema } = await import('../../installer/schema-installer.js');

    const result = await installProjectSchema(
      { ...config, bundledSchemaPath: join(sandbox.root, 'missing.json') },
      { allEditors: true },
    );

    expect(result.success).toBe(false);
    expect(result.message).toMatch(/failed for all editors/);
    expect(existsSync(join(sandbox.project, config.schemaFileName))).toBe(false);
  });
});
