/**
 * Editor configuration tests: mapping keys, glob patterns, Rider manual setup.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { join } from 'path';
import {
  getEditorConfig,
  MANUAL_SETUP_SETTINGS,
  schemaMappingKey,
  supportsAutomaticSettings,
  toGlobPatterns,
} from '../../editor-configs/editor-configs.js';
import { createSandbox, type Sandbox } from '../helpers/sandbox.js';

describe('schemaMappingKey', () => {
  const root = join('/work', 'proj');

  it('uses a ./-relative key for a file inside the workspace', () => {
    expect(schemaMappingKey(join(root, 'sub', 'x.json'), root)).toBe('./sub/x.json');
  });

  it('does not treat a sibling directory with a common prefix as inside', () => {
    const sibling = join('/work', 'proj-evil', 'x.json');
    expect(schemaMappingKey(sibling, root)).toBe(sibling.replace(/\\/g, '/'));
  });

  it('uses the absolute path when no workspace root is given', () => {
    const path = join(root, 'x.json');
    expect(schemaMappingKey(path)).toBe(path.replace(/\\/g, '/'));
  });

  it.runIf(process.platform === 'win32')('compares case-insensitively on Windows', () => {
    expect(schemaMappingKey('C:\\Work\\Proj\\x.json', 'c:\\work\\proj')).toBe('./x.json');
  });
});

describe('toGlobPatterns', () => {
  it('adds a single **/ prefix and never doubles it', () => {
    expect(toGlobPatterns(['a.yaml', '**/b.yml'])).toEqual(['**/a.yaml', '**/b.yml']);
  });
});

describe('createSchemaMapping', () => {
  let sandbox: Sandbox;

  beforeEach(() => {
    sandbox = createSandbox();
  });

  afterEach(() => {
    sandbox.cleanup();
  });

  it('is relative inside cwd and absolute for a sibling directory of cwd', () => {
    const vscode = getEditorConfig('vscode');
    const inside = vscode.createSchemaMapping(join(sandbox.project, 'x.json'), ['x.yaml']);
    const siblingPath = join(`${sandbox.project}-evil`, 'x.json');
    const sibling = vscode.createSchemaMapping(siblingPath, ['x.yaml']);

    expect(inside).toEqual({ './x.json': ['**/x.yaml'] });
    expect(sibling).toEqual({ [siblingPath.replace(/\\/g, '/')]: ['**/x.yaml'] });
  });

  it('does not double an existing **/ prefix', () => {
    const mapping = getEditorConfig('cursor').createSchemaMapping(join(sandbox.project, 'x.json'), [
      '**/x.yaml',
    ]);
    expect(mapping).toEqual({ './x.json': ['**/x.yaml'] });
  });

  it('resolves global paths under the (sandboxed) home directory', () => {
    expect(getEditorConfig('vscode').getGlobalSettingsPath().startsWith(sandbox.home)).toBe(true);
    expect(getEditorConfig('cursor').getSchemaDirectory().startsWith(sandbox.home)).toBe(true);
  });
});

describe('Rider', () => {
  it('is manual setup only, without fake settings paths', () => {
    const rider = getEditorConfig('rider');
    expect(supportsAutomaticSettings('rider')).toBe(false);
    expect(supportsAutomaticSettings('vscode')).toBe(true);
    expect(rider.getGlobalSettingsPath()).toBe(MANUAL_SETUP_SETTINGS);
    expect(rider.getWorkspaceSettingsPath()).toBe(MANUAL_SETUP_SETTINGS);
  });
});
