/**
 * Schema installer tests against real temp directories (no fs mocks).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { createRequire } from 'module';
import { dirname, join } from 'path';
import type { SchemaInstallerConfig } from '../../types/index.js';
import { getEditorConfig } from '../../editor-configs/editor-configs.js';
import {
  createSandbox,
  hasJsoncParser,
  SYMLINK_SKIP_REASON,
  trySymlink,
  type Sandbox,
} from '../helpers/sandbox.js';

const JSONC_SKIP = !hasJsoncParser();

const BUNDLED_SCHEMA = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  $id: 'https://example.com/test-schema.json',
  title: 'Test Tool Configuration',
  type: 'object',
};

const JSONC_SETTINGS = `{
  // Editor font, keep this comment
  "editor.fontSize": 14,
  /* block comment */
  "files.eol": "\\n",
}
`;

type JsoncParse = (text: string, errors?: unknown[], options?: object) => unknown;

function parseJsonc(text: string): Record<string, unknown> {
  const { parse } = createRequire(import.meta.url)('jsonc-parser') as { parse: JsoncParse };
  return parse(text, [], { allowTrailingComma: true }) as Record<string, unknown>;
}

async function loadInstaller() {
  return await import('../../installer/schema-installer.js');
}

// Tests that edit settings need the jsonc-parser dependency; they are skipped
// (not failed) when it is not installed. Everything else runs regardless.
describe('schema installer', () => {
  let sandbox: Sandbox;
  let config: SchemaInstallerConfig;
  let settingsPath: string;
  let schemaPath: string;

  beforeEach(() => {
    sandbox = createSandbox();
    const bundledPath = join(sandbox.root, 'pkg', 'test-schema.json');
    mkdirSync(dirname(bundledPath), { recursive: true });
    writeFileSync(bundledPath, JSON.stringify(BUNDLED_SCHEMA, null, 2));
    config = {
      toolName: 'test-tool',
      schemaFileName: 'test-schema.json',
      yamlPatterns: ['test.yaml', 'test.yml'],
      bundledSchemaPath: bundledPath,
    };
    settingsPath = join(sandbox.project, '.vscode', 'settings.json');
    schemaPath = join(sandbox.project, 'test-schema.json');
  });

  afterEach(() => {
    sandbox.cleanup();
  });

  function writeSettings(text: string): void {
    mkdirSync(dirname(settingsPath), { recursive: true });
    writeFileSync(settingsPath, text);
  }

  describe.skipIf(JSONC_SKIP)('JSONC settings (requires jsonc-parser)', () => {
    it('preserves comments and other settings on install', async () => {
      writeSettings(JSONC_SETTINGS);
      const { installProjectSchema } = await loadInstaller();

      const result = await installProjectSchema(config);

      expect(result.success).toBe(true);
      const text = readFileSync(settingsPath, 'utf8');
      expect(text).toContain('// Editor font, keep this comment');
      expect(text).toContain('/* block comment */');
      const settings = parseJsonc(text);
      expect(settings['editor.fontSize']).toBe(14);
      expect(settings['yaml.schemas']).toEqual({
        './test-schema.json': ['**/test.yaml', '**/test.yml'],
      });
      expect(readFileSync(schemaPath, 'utf8')).toBe(JSON.stringify(BUNDLED_SCHEMA, null, 2));
    });

    it('preserves comments on uninstall and removes the mapping', async () => {
      writeSettings(JSONC_SETTINGS);
      const { installProjectSchema, uninstallProjectSchema } = await loadInstaller();
      await installProjectSchema(config);

      const result = await uninstallProjectSchema(config);

      expect(result.success).toBe(true);
      const text = readFileSync(settingsPath, 'utf8');
      expect(text).toContain('// Editor font, keep this comment');
      expect(text).toContain('/* block comment */');
      const settings = parseJsonc(text);
      expect(settings).not.toHaveProperty('yaml.schemas');
      expect(settings['editor.fontSize']).toBe(14);
      expect(existsSync(schemaPath)).toBe(false);
    });

    it('keeps other schema mappings on uninstall', async () => {
      writeSettings('{\n  "yaml.schemas": {\n    "./other.json": ["**/other.yaml"]\n  }\n}\n');
      const { installProjectSchema, uninstallProjectSchema } = await loadInstaller();
      await installProjectSchema(config);

      await uninstallProjectSchema(config);

      expect(parseJsonc(readFileSync(settingsPath, 'utf8'))['yaml.schemas']).toEqual({
        './other.json': ['**/other.yaml'],
      });
    });

    it.each([
      ['a syntax error', '{ "editor.fontSize": 14, "broken": }'],
      ['a non-object top level', '[1, 2, 3]'],
      ['a non-object yaml.schemas', '{ "yaml.schemas": ["nope"] }'],
    ])('leaves settings with %s unchanged and reports failure on install', async (_label, text) => {
      writeSettings(text);
      const { installProjectSchema } = await loadInstaller();

      const result = await installProjectSchema(config);

      expect(result.success).toBe(false);
      expect(result.message).toContain('Nothing was changed');
      expect(readFileSync(settingsPath, 'utf8')).toBe(text);
      expect(existsSync(schemaPath)).toBe(false);
    });

    it('leaves unparsable settings unchanged and keeps the schema on uninstall', async () => {
      const { installProjectSchema, uninstallProjectSchema } = await loadInstaller();
      await installProjectSchema(config);
      const broken = '{ "yaml.schemas": { "./test-schema.json": [ }';
      writeFileSync(settingsPath, broken);

      const result = await uninstallProjectSchema(config);

      expect(result.success).toBe(false);
      expect(readFileSync(settingsPath, 'utf8')).toBe(broken);
      expect(existsSync(schemaPath)).toBe(true);
    });

    it('creates settings when none exist', async () => {
      const { installProjectSchema } = await loadInstaller();

      const result = await installProjectSchema(config);

      expect(result.success).toBe(true);
      expect(result.settingsPath).toBe(settingsPath);
      expect(parseJsonc(readFileSync(settingsPath, 'utf8'))['yaml.schemas']).toEqual({
        './test-schema.json': ['**/test.yaml', '**/test.yml'],
      });
    });
  });

  describe('symbolic links', () => {
    it('refuses a symlinked settings file', async (ctx) => {
      const victim = join(sandbox.outside, 'bashrc');
      writeFileSync(victim, 'export SECRET=1\n');
      mkdirSync(dirname(settingsPath), { recursive: true });
      if (!trySymlink(victim, settingsPath, 'file')) {
        ctx.skip(SYMLINK_SKIP_REASON);
        return;
      }
      const { installProjectSchema } = await loadInstaller();

      const result = await installProjectSchema(config);

      expect(result.success).toBe(false);
      expect(result.message).toMatch(/symbolic link/);
      expect(readFileSync(victim, 'utf8')).toBe('export SECRET=1\n');
      expect(lstatSync(settingsPath).isSymbolicLink()).toBe(true);
      expect(existsSync(schemaPath)).toBe(false);
    });

    it('refuses a symlinked .vscode directory', async () => {
      const victimDir = join(sandbox.outside, 'config');
      mkdirSync(victimDir);
      expect(trySymlink(victimDir, join(sandbox.project, '.vscode'), 'dir')).toBe(true);
      const { installProjectSchema, uninstallProjectSchema } = await loadInstaller();

      const install = await installProjectSchema(config);
      const uninstall = await uninstallProjectSchema(config);

      expect(install.success).toBe(false);
      expect(install.message).toMatch(/symbolic link/);
      expect(uninstall.success).toBe(false);
      expect(existsSync(join(victimDir, 'settings.json'))).toBe(false);
    });

    it('refuses a dangling symlinked .vscode directory', async () => {
      const missingDir = join(sandbox.outside, 'does-not-exist');
      expect(trySymlink(missingDir, join(sandbox.project, '.vscode'), 'dir')).toBe(true);
      const { installProjectSchema } = await loadInstaller();

      const result = await installProjectSchema(config);

      expect(result.success).toBe(false);
      expect(existsSync(missingDir)).toBe(false);
    });

    it('refuses a dangling symlinked settings file', async (ctx) => {
      const missing = join(sandbox.outside, 'created-by-attacker');
      mkdirSync(dirname(settingsPath), { recursive: true });
      if (!trySymlink(missing, settingsPath, 'file')) {
        ctx.skip(SYMLINK_SKIP_REASON);
        return;
      }
      const { installProjectSchema } = await loadInstaller();

      const result = await installProjectSchema(config);

      expect(result.success).toBe(false);
      expect(existsSync(missing)).toBe(false);
    });

    it('refuses to overwrite or delete a symlinked schema file', async (ctx) => {
      const victim = join(sandbox.outside, 'ssh-config');
      writeFileSync(victim, 'Host *\n');
      if (!trySymlink(victim, schemaPath, 'file')) {
        ctx.skip(SYMLINK_SKIP_REASON);
        return;
      }
      const { installProjectSchema, uninstallProjectSchema } = await loadInstaller();

      const install = await installProjectSchema(config, { force: true });
      const uninstall = await uninstallProjectSchema(config);

      expect(install.success).toBe(false);
      expect(uninstall.success).toBe(false);
      expect(readFileSync(victim, 'utf8')).toBe('Host *\n');
      expect(lstatSync(schemaPath).isSymbolicLink()).toBe(true);
    });

    it('refuses a symlinked bundled schema', async (ctx) => {
      const linkPath = join(sandbox.root, 'pkg', 'linked-schema.json');
      if (!trySymlink(config.bundledSchemaPath as string, linkPath, 'file')) {
        ctx.skip(SYMLINK_SKIP_REASON);
        return;
      }
      const { installProjectSchema } = await loadInstaller();

      const result = await installProjectSchema({ ...config, bundledSchemaPath: linkPath });

      expect(result.success).toBe(false);
      expect(existsSync(schemaPath)).toBe(false);
    });
  });

  describe('schemaFileName validation', () => {
    const badNames = [
      '../evil.json',
      '..',
      '.',
      'sub/evil.json',
      'sub\\evil.json',
      'C:evil.json',
      '',
    ];

    it.each(badNames)('rejects %j for project and global installs', async (name) => {
      const { installProjectSchema, installGlobalSchema, uninstallProjectSchema } =
        await loadInstaller();
      const badConfig = { ...config, schemaFileName: name };

      const results = [
        await installProjectSchema(badConfig, { force: true }),
        await installGlobalSchema(badConfig, { force: true }),
        await uninstallProjectSchema(badConfig),
      ];

      for (const result of results) {
        expect(result.success).toBe(false);
        expect(result.message).toMatch(/Invalid schemaFileName/);
      }
      expect(existsSync(join(sandbox.root, 'evil.json'))).toBe(false);
    });

    it('rejects an absolute schemaFileName and does not delete it', async () => {
      const target = join(sandbox.outside, 'abs.json');
      writeFileSync(target, JSON.stringify(BUNDLED_SCHEMA));
      const { installProjectSchema, uninstallGlobalSchema } = await loadInstaller();

      const install = await installProjectSchema({ ...config, schemaFileName: target });
      const uninstall = await uninstallGlobalSchema({ ...config, schemaFileName: target });

      expect(install.success).toBe(false);
      expect(uninstall.success).toBe(false);
      expect(existsSync(target)).toBe(true);
    });
  });

  describe('bundled schema validation', () => {
    it('reports a missing bundled schema', async () => {
      const { installProjectSchema } = await loadInstaller();
      const result = await installProjectSchema({
        ...config,
        bundledSchemaPath: join(sandbox.root, 'missing.json'),
      });
      expect(result.success).toBe(false);
      expect(result.message).toMatch(/Schema file not found/);
    });

    it('rejects a bundled schema that is a directory', async () => {
      const { installProjectSchema } = await loadInstaller();
      const result = await installProjectSchema({ ...config, bundledSchemaPath: sandbox.outside });
      expect(result.success).toBe(false);
      expect(result.message).toMatch(/not a regular file/);
    });

    it('rejects a bundled schema that is not a JSON object', async () => {
      const bad = join(sandbox.root, 'pkg', 'bad.json');
      writeFileSync(bad, '[]');
      const { installProjectSchema } = await loadInstaller();
      const result = await installProjectSchema({ ...config, bundledSchemaPath: bad });
      expect(result.success).toBe(false);
    });
  });

  describe('uninstall', () => {
    it.skipIf(JSONC_SKIP)(
      'removes the global mapping written by install, with single ** prefixes',
      async () => {
        const { installGlobalSchema, uninstallGlobalSchema } = await loadInstaller();
        const globalSettings = getEditorConfig('vscode').getGlobalSettingsPath();
        const globalSchema = join(
          getEditorConfig('vscode').getSchemaDirectory(),
          'test-schema.json',
        );
        const key = globalSchema.replace(/\\/g, '/');

        const install = await installGlobalSchema(config);
        const installed = parseJsonc(readFileSync(globalSettings, 'utf8'));

        expect(install.success).toBe(true);
        expect(globalSettings.startsWith(sandbox.home)).toBe(true);
        expect(installed['yaml.schemas']).toEqual({ [key]: ['**/test.yaml', '**/test.yml'] });

        const uninstall = await uninstallGlobalSchema(config);

        expect(uninstall.success).toBe(true);
        expect(parseJsonc(readFileSync(globalSettings, 'utf8'))).not.toHaveProperty('yaml.schemas');
        expect(existsSync(globalSchema)).toBe(false);
      },
    );

    it('refuses to delete a file that is not the installed schema', async () => {
      const userFile = '{ "name": "my own data" }';
      writeFileSync(schemaPath, userFile);
      const { uninstallProjectSchema } = await loadInstaller();

      const result = await uninstallProjectSchema(config);

      expect(result.success).toBe(false);
      expect(result.message).toMatch(/Refusing to delete/);
      expect(readFileSync(schemaPath, 'utf8')).toBe(userFile);
    });

    it('succeeds when nothing is installed', async () => {
      const { uninstallProjectSchema } = await loadInstaller();
      const result = await uninstallProjectSchema(config);
      expect(result.success).toBe(true);
    });
  });

  describe('editors and info', () => {
    it('installs for Rider without touching any settings file', async () => {
      const { installProjectSchema } = await loadInstaller();

      const result = await installProjectSchema(config, { editor: 'rider' });

      expect(result.success).toBe(true);
      expect(result.settingsPath).toBeUndefined();
      expect(result.message).toMatch(/Manual IDE configuration required/);
      expect(existsSync(schemaPath)).toBe(true);
      expect(existsSync(join(sandbox.project, '.vscode'))).toBe(false);
    });

    it('does not overwrite an existing install without force', async () => {
      writeFileSync(schemaPath, JSON.stringify({ ...BUNDLED_SCHEMA, version: 'old' }));
      const { installProjectSchema } = await loadInstaller();

      const result = await installProjectSchema(config);

      expect(result.success).toBe(true);
      expect(result.message).toMatch(/already installed/);
      expect(JSON.parse(readFileSync(schemaPath, 'utf8')).version).toBe('old');
    });

    it.skipIf(JSONC_SKIP)('reports installation status', async () => {
      const { installProjectSchema, getSchemaInfo } = await loadInstaller();
      await installProjectSchema(config);

      const info = await getSchemaInfo(config);
      const vscode = info.editors.find((e) => e.editor === 'vscode');
      const rider = info.editors.find((e) => e.editor === 'rider');

      expect(vscode?.localInstalled).toBe(true);
      expect(vscode?.globalInstalled).toBe(false);
      expect(vscode?.localSchemaVersion).toBe(BUNDLED_SCHEMA.$id);
      expect(rider?.globalSettingsPath).toMatch(/manual setup/);
    });
  });
});
