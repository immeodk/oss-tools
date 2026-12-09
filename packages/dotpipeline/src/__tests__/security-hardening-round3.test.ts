/**
 * Third-round security hardening: empty/ambiguous environments, config-file
 * confinement and parse errors, URL and .git paths, log-safe quoting, workflow
 * step names and image tag handling. Uses temp directories only; a `.git`
 * marker directory stands in for a repository (no real git).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { loadSharedConfiguration } from '../lib/config/config.js';
import { resolveRepositoryPath } from '../lib/core/repo-paths.js';
import { assertStepName, quoteForLog } from '../lib/core/validation.js';
import { withDefaultImageTag } from '../commands/deploy/subcommands/bicep-docker.js';

let workspace: string;
let repo: string;
let originalCwd: string;

const write = (rel: string, content: string): string => {
  const file = path.join(repo, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
};

const errorOf = (fn: () => unknown): Error => {
  try {
    fn();
  } catch (e) {
    return e as Error;
  }
  throw new Error('expected an error');
};

beforeEach(() => {
  originalCwd = process.cwd();
  workspace = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dp-sec3-')));
  repo = path.join(workspace, 'repo');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  process.chdir(repo);
});

afterEach(() => {
  process.chdir(originalCwd);
  fs.rmSync(workspace, { recursive: true, force: true });
});

const gatedConfig = `
environments:
  prod:
    requiresRelease: true
    allowFeatureBranchDeployment: false
`;

describe('environment selection', () => {
  it.each(['', '   '])(
    'rejects an empty environment name %j instead of skipping the gates',
    (env) => {
      write('dotpipeline.yaml', gatedConfig);
      expect(() => loadSharedConfiguration({ environment: env })).toThrow(
        /Environment name must not be empty/,
      );
    },
  );

  it('rejects names that are ambiguous because they differ only by case', () => {
    write(
      'dotpipeline.yaml',
      `environments:
  prod: { requiresRelease: true, allowFeatureBranchDeployment: false }
  Prod: { requiresRelease: false, allowFeatureBranchDeployment: true }
`,
    );
    expect(() => loadSharedConfiguration({ environment: 'PROD' })).toThrow(/ambiguous/);
  });

  it('requires the gate flags in the legacy environmentOverrides container too', () => {
    write('dotpipeline.yaml', 'environmentOverrides:\n  prod:\n    foo: bar\n');
    expect(() => loadSharedConfiguration({ environment: 'prod' })).toThrow(
      /must define both requiresRelease and allowFeatureBranchDeployment/,
    );
  });

  it('still loads without an environment', () => {
    write('dotpipeline.yaml', gatedConfig);
    expect(() => loadSharedConfiguration({})).not.toThrow();
  });
});

describe('config file handling', () => {
  it('reports a YAML error by position without quoting the file', () => {
    write('dotpipeline.yaml', 'secret: "hunter2-token\nother: [unclosed\n');
    const error = errorOf(() => loadSharedConfiguration({}));
    expect(error.message).toMatch(/Invalid YAML/);
    expect(error.message).not.toContain('hunter2');
  });

  it('refuses a discovered dotpipeline.yaml that is a symlink to a file outside the repository', () => {
    const outside = path.join(workspace, 'credentials');
    fs.writeFileSync(outside, '[default]\naws_secret_access_key = hunter2\n');
    try {
      fs.symlinkSync(outside, path.join(repo, 'dotpipeline.yaml'));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EPERM') return; // Windows without privilege
      throw e;
    }
    const error = errorOf(() => loadSharedConfiguration({}));
    expect(error.message).toMatch(/outside the repository/);
    expect(error.message).not.toContain('hunter2');
  });
});

describe('repository paths', () => {
  it.each([
    'https://evil.example/repo.git',
    'git://evil.example/repo',
    'git@github.com:org/repo.git',
    'ssh://git@github.com/org/repo',
  ])('rejects the remote reference %s', (p) => {
    expect(() => resolveRepositoryPath(p, 'context')).toThrow(/not a URL/);
  });

  it('turns a host-looking relative path into a local path inside the repository', () => {
    expect(resolveRepositoryPath('github.com/org/repo', 'context')).toBe(
      path.join(repo, 'github.com', 'org', 'repo'),
    );
  });

  it.each(['.git', '.git/config', path.join('.git', 'hooks', 'pre-commit')])(
    'rejects %s inside the .git directory',
    (p) => {
      expect(() => resolveRepositoryPath(p, 'App settings file')).toThrow(/\.git directory/);
    },
  );

  it('still accepts the repository root itself as a build context', () => {
    expect(resolveRepositoryPath('.', 'context')).toBe(repo);
  });
});

describe('log-safe output', () => {
  it('quotes values so newlines cannot start a CI log command', () => {
    const quoted = quoteForLog('x\n##vso[task.prependpath]/evil');
    expect(quoted).not.toContain('\n');
    expect(quoted).toBe('"x\\n##vso[task.prependpath]/evil"');
  });

  it('escapes terminal control sequences and truncates long values', () => {
    expect(quoteForLog('\u001b[31mred')).toContain('\\u001b');
    expect(quoteForLog('a'.repeat(500)).length).toBeLessThanOrEqual(200);
  });
});

describe('workflow step names', () => {
  it.each(['docker-acr', 'bicep', 'run', 'prod', 'test_1'])('accepts %s', (name) => {
    expect(() => assertStepName(name, 'step')).not.toThrow();
  });

  it.each(['--allow-dirty', '-e', '', 'a b', 'x\ny', 42, undefined])('rejects %j', (name) => {
    expect(() => assertStepName(name, 'step')).toThrow(/Invalid step/);
  });
});

describe('bicep-docker image references', () => {
  it.each([
    ['reg.azurecr.io/app', '1.2.3', 'reg.azurecr.io/app:1.2.3'],
    ['reg.azurecr.io/app:pinned', '1.2.3', 'reg.azurecr.io/app:pinned'],
    ['localhost:5000/app', '1.2.3', 'localhost:5000/app:1.2.3'],
    ['localhost:5000/app:pinned', '1.2.3', 'localhost:5000/app:pinned'],
    ['app@sha256:abc', '1.2.3', 'app@sha256:abc'],
  ])('%s with version %s becomes %s', (image, version, expected) => {
    expect(withDefaultImageTag(image, version, 'image')).toBe(expected);
  });

  it.each(['-app', '--privileged', 'App/UPPER'])('rejects %j', (image) => {
    expect(() => withDefaultImageTag(image, '1.0.0', 'image')).toThrow(/Invalid/);
  });
});
