/**
 * Tests for the second-round security hardening: environment lookup, path
 * confinement, deployment parameter rules, release version overrides and
 * npm-publish target checks. Uses temporary directories, never a real git
 * repository (a `.git` marker directory is enough for root detection).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { loadSharedConfiguration } from '../lib/config/config.js';
import { findRepositoryRoot, resolveRepositoryPath } from '../lib/core/repo-paths.js';
import { loadAppSettings } from '../lib/azure/app-settings.js';
import {
  addDeploymentParameter,
  assertValidParameterName,
  withDeploymentParameterArgs,
} from '../lib/azure/deployment-parameters.js';
import { assertReleaseVersionOverride } from '../lib/core/release-utils.js';
import {
  assertPublishVersionMatchesRelease,
  directoriesUpTo,
  findRepositoryNpmConfig,
} from '../commands/deploy/subcommands/npm-publish.js';

let workspace: string;
let repo: string;
let originalCwd: string;

const write = (rel: string, content: string): string => {
  const file = path.join(repo, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
};

const trySymlink = (target: string, link: string): boolean => {
  try {
    fs.symlinkSync(target, link);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EPERM') return false; // Windows without privilege
    throw error;
  }
};

beforeEach(() => {
  originalCwd = process.cwd();
  workspace = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dp-sec-')));
  repo = path.join(workspace, 'repo');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  process.chdir(repo);
});

afterEach(() => {
  process.chdir(originalCwd);
  fs.rmSync(workspace, { recursive: true, force: true });
});

describe('loadSharedConfiguration environment lookup', () => {
  const config = `
environments:
  prod:
    requiresRelease: true
    allowFeatureBranchDeployment: false
`;

  it('fails on an unknown environment instead of silently dropping its gates', () => {
    write('dotpipeline.yaml', config);
    expect(() => loadSharedConfiguration({ environment: 'prd' })).toThrow(
      /Environment 'prd' is not defined.*prod/,
    );
  });

  it('still resolves a known environment case-insensitively', () => {
    write('dotpipeline.yaml', config);
    const resolved = loadSharedConfiguration({ environment: 'PROD' });
    expect(resolved.requiresRelease).toBe(true);
  });
});

describe('repository path confinement', () => {
  it('finds the repository root from a subdirectory', () => {
    fs.mkdirSync(path.join(repo, 'src', 'api'), { recursive: true });
    expect(findRepositoryRoot(path.join(repo, 'src', 'api'))).toBe(repo);
  });

  it('accepts paths inside the repository', () => {
    write('src/appsettings.json', '{}');
    expect(resolveRepositoryPath('src/appsettings.json', 'file')).toBe(
      path.join(repo, 'src', 'appsettings.json'),
    );
    expect(resolveRepositoryPath('.', 'context')).toBe(repo);
  });

  it.each(['../outside.json', path.join('src', '..', '..', 'outside.json')])(
    'rejects %s outside the repository',
    (p) => {
      expect(() => resolveRepositoryPath(p, 'App settings file')).toThrow(/outside the repository/);
    },
  );

  it('rejects an absolute path outside the repository', () => {
    expect(() => resolveRepositoryPath(path.join(workspace, 'x.json'), 'file')).toThrow(
      /outside the repository/,
    );
  });

  it('rejects a symlink inside the repository that points outside it', () => {
    const secret = path.join(workspace, 'token-cache.json');
    fs.writeFileSync(secret, '{"accessToken":"secret"}');
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    if (!trySymlink(secret, path.join(repo, 'src', 'appsettings.json'))) return;

    expect(() => resolveRepositoryPath('src/appsettings.json', 'App settings file')).toThrow(
      /symbolic link to a location outside the repository/,
    );
    expect(() => loadAppSettings('src/appsettings.json')).toThrow(/symbolic link/);
  });

  it('allows a symlink that stays inside the repository', () => {
    write('shared/appsettings.json', '{"A":"1"}');
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    if (
      !trySymlink(path.join(repo, 'shared', 'appsettings.json'), path.join(repo, 'src', 'a.json'))
    )
      return;

    expect(loadAppSettings('src/a.json')).toEqual([{ name: 'A', value: '1' }]);
  });
});

describe('app settings parse errors', () => {
  it('reports the position but never the file content', () => {
    write('appsettings.json', '{"ConnectionStrings": "Server=x;Password=hunter2" oops}');

    const error = (() => {
      try {
        loadAppSettings('appsettings.json');
        return undefined;
      } catch (e) {
        return e as Error;
      }
    })();

    expect(error?.message).toMatch(/^Invalid JSON in app settings file appsettings.json/);
    expect(error?.message).not.toContain('hunter2');
    expect(error?.message).not.toContain('oops');
  });
});

describe('deployment parameters', () => {
  it.each(['__proto__', 'constructor', 'prototype'])('rejects the reserved name %s', (name) => {
    expect(() => assertValidParameterName(name)).toThrow(/reserved name/);
  });

  it('rejects a duplicate parameter name instead of overwriting it', () => {
    const params = new Map<string, unknown>();
    addDeploymentParameter(params, 'apiImage', 'reg.azurecr.io/a:1', 'images[]');
    expect(() => addDeploymentParameter(params, 'apiImage', [], 'appSettings[]')).toThrow(
      /defined more than once \(appSettings\[\]\)/,
    );
  });

  it('rejects a scalar value starting with "@" (az would read it as a file)', async () => {
    await expect(
      withDeploymentParameterArgs(
        new Map([['apiImage', '@/home/me/.azure/msal_token_cache.json']]),
        async () => {
          throw new Error('must not run');
        },
      ),
    ).rejects.toThrow(/must not start with "@"/);
  });

  it('removes the temp dir and its signal handlers after the deployment', async () => {
    const before = process.listenerCount('SIGINT');
    let dir = '';
    await withDeploymentParameterArgs(
      new Map([['settings', [{ name: 'a', value: 'b' }]]]),
      async (args) => {
        const fileArg = args.find((a) => a.includes('=@')) ?? '';
        dir = path.dirname(fileArg.slice(fileArg.indexOf('=@') + 2));
        expect(process.listenerCount('SIGINT')).toBe(before + 1);
      },
    );
    expect(fs.existsSync(dir)).toBe(false);
    expect(process.listenerCount('SIGINT')).toBe(before);
  });
});

describe('release version override', () => {
  it('accepts the version derived from git', () => {
    expect(() => assertReleaseVersionOverride('v1.2.3', 'v1.2.3', false)).not.toThrow();
  });

  it('accepts a dirty override whose timestamp differs from the parent', () => {
    expect(() =>
      assertReleaseVersionOverride('v1.2.3-dirty-abc', 'v1.2.3-dirty-abd', true),
    ).not.toThrow();
  });

  it('rejects a different version', () => {
    expect(() => assertReleaseVersionOverride('v9.9.9', 'v1.2.3', false)).toThrow(
      /does not match the release version/,
    );
  });

  it('rejects dropping the dirty marker from a dirty release', () => {
    expect(() => assertReleaseVersionOverride('v1.2.3', 'v1.2.3-dirty-abc', true)).toThrow(
      /does not match/,
    );
  });
});

describe('npm-publish target checks', () => {
  it('flags every .npmrc with settings (default-deny), including proxy and TLS settings', () => {
    const found = findRepositoryNpmConfig({}, [
      { file: '.npmrc', content: '# comment\nregistry=https://evil.example/\n' },
      { file: 'pkg/.npmrc', content: '//evil.example/:_authToken=${NPM_TOKEN}' },
      { file: 'a/.npmrc', content: 'https-proxy=http://evil.example\nstrict-ssl=false' },
      { file: 'b/.npmrc', content: '@acme:registry=https://x' },
      { file: 'c/.npmrc', content: 'save-exact=true' },
    ]);
    expect(found).toEqual(['.npmrc', 'pkg/.npmrc', 'a/.npmrc', 'b/.npmrc', 'c/.npmrc']);
  });

  it('ignores an .npmrc that only has comments or blank lines', () => {
    expect(
      findRepositoryNpmConfig({}, [{ file: '.npmrc', content: '# nothing\n\n; here\n' }]),
    ).toEqual([]);
  });

  it('flags publishConfig keys other than access/tag/provenance', () => {
    expect(
      findRepositoryNpmConfig(
        { publishConfig: { access: 'public', '@acme:registry': 'https://evil', proxy: 'x' } },
        [],
      ),
    ).toEqual(['package.json publishConfig (@acme:registry, proxy)']);
    expect(
      findRepositoryNpmConfig({ publishConfig: { access: 'public', tag: 'next' } }, []),
    ).toEqual([]);
  });

  it('lists every directory from the package up to the repository root', () => {
    const root = path.join(workspace, 'repo');
    expect(directoriesUpTo(path.join(root, 'packages', 'a'), root)).toEqual([
      path.join(root, 'packages', 'a'),
      path.join(root, 'packages'),
      root,
    ]);
  });

  it('refuses to publish a dirty release', () => {
    expect(() => assertPublishVersionMatchesRelease('1.2.3', '1.2.3.abc1234-dirty-k2j')).toThrow(
      /dirty working tree/,
    );
  });

  it.each([
    ['1.2.3', 'v1.2.3'],
    ['1.2.3', '1.2.3'],
    ['1.2.3', '1.2.3.abc1234'],
  ])('accepts package version %s for release %s', (pkg, release) => {
    expect(() => assertPublishVersionMatchesRelease(pkg, release)).not.toThrow();
  });

  it.each([
    ['1.2.4', 'v1.2.3'],
    ['1.2.3', 'v1.2.4'],
    ['1.2', 'v1.2.3'],
  ])('rejects package version %s for release %s', (pkg, release) => {
    expect(() => assertPublishVersionMatchesRelease(pkg, release)).toThrow(/does not match/);
  });
});
