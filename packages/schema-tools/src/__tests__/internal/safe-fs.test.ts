/**
 * Tests for the internal symlink-safe, atomic filesystem helpers.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import {
  assertContained,
  assertNoSymlinksBelow,
  assertSafeFileName,
  isPathInside,
  readRegularFileIfExists,
  writeFileAtomic,
} from '../../internal/safe-fs.js';
import {
  createSandbox,
  SYMLINK_SKIP_REASON,
  trySymlink,
  type Sandbox,
} from '../helpers/sandbox.js';

describe('assertSafeFileName', () => {
  it.each(['schema.json', 'my-tool-schema.json', '.hidden.json'])('accepts %j', (name) => {
    expect(() => assertSafeFileName(name)).not.toThrow();
  });

  it.each(['', '.', '..', '../x.json', 'a/b.json', 'a\\b.json', '/etc/passwd', 'C:x.json', 'x\0'])(
    'rejects %j',
    (name) => {
      expect(() => assertSafeFileName(name)).toThrow(/Invalid schemaFileName/);
    },
  );
});

describe('containment', () => {
  const root = join('/work', 'proj');

  it('treats a sibling directory with a common prefix as outside', () => {
    expect(isPathInside(root, join('/work', 'proj-evil', 'x'))).toBe(false);
    expect(() => assertContained(root, join('/work', 'proj-evil', 'x'))).toThrow(/outside/);
  });

  it('accepts nested paths and file names starting with dots', () => {
    expect(isPathInside(root, join(root, '..foo'))).toBe(true);
    expect(() => assertContained(root, join(root, '.vscode', 'settings.json'))).not.toThrow();
  });

  it('rejects the root itself and parents', () => {
    expect(() => assertContained(root, root)).toThrow();
    expect(() => assertContained(root, join(root, '..'))).toThrow();
  });
});

describe('filesystem helpers', () => {
  let sandbox: Sandbox;

  beforeEach(() => {
    sandbox = createSandbox();
  });

  afterEach(() => {
    sandbox.cleanup();
  });

  it('writes atomically, creating parents and leaving no temp files', async () => {
    const target = join(sandbox.project, 'a', 'b', 'out.json');

    await writeFileAtomic(target, '{"x":1}', { createParents: true });
    await writeFileAtomic(target, '{"x":2}');

    expect(readFileSync(target, 'utf8')).toBe('{"x":2}');
    expect(readdirSync(join(sandbox.project, 'a', 'b'))).toEqual(['out.json']);
  });

  it('replaces a symlink at the target instead of writing through it', async (ctx) => {
    const victim = join(sandbox.outside, 'victim.txt');
    writeFileSync(victim, 'original');
    const target = join(sandbox.project, 'out.json');
    if (!trySymlink(victim, target, 'file')) {
      ctx.skip(SYMLINK_SKIP_REASON);
      return;
    }

    await writeFileAtomic(target, 'new');

    expect(readFileSync(victim, 'utf8')).toBe('original');
    expect(lstatSync(target).isSymbolicLink()).toBe(false);
    expect(readFileSync(target, 'utf8')).toBe('new');
  });

  it('detects a symlinked directory between root and target', async () => {
    const linked = join(sandbox.project, '.vscode');
    expect(trySymlink(sandbox.outside, linked, 'dir')).toBe(true);

    await expect(
      assertNoSymlinksBelow(sandbox.project, join(linked, 'settings.json')),
    ).rejects.toThrow(/symbolic link/);
  });

  it('accepts missing components', async () => {
    await expect(
      assertNoSymlinksBelow(sandbox.project, join(sandbox.project, 'nope', 'settings.json')),
    ).resolves.toBeUndefined();
  });

  it('reads regular files and refuses directories', async () => {
    const file = join(sandbox.project, 'f.json');
    writeFileSync(file, '{}');
    mkdirSync(join(sandbox.project, 'dir'));

    await expect(readRegularFileIfExists(file)).resolves.toBe('{}');
    await expect(readRegularFileIfExists(join(sandbox.project, 'missing'))).resolves.toBe(
      undefined,
    );
    await expect(readRegularFileIfExists(join(sandbox.project, 'dir'))).rejects.toThrow(
      /not a regular file/,
    );
  });
});
