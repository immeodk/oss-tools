import { describe, test, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import YAML from 'yaml';
import {
  VERSION_RANGE_PLACEHOLDER,
  majorVersionRange,
  normalizePipelineFolder,
  renderPipelineTemplate,
  resolvePipelineDefinitionPath,
} from '../../lib/pipeline/pipeline-template.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const templatePath = path.join(here, '../../../templates/pr-signoff-pipeline.yml');
const template = fs.readFileSync(templatePath, 'utf8');

type PipelineDoc = {
  jobs: { condition: string; steps: Record<string, unknown>[] }[];
};

function runStep(doc: PipelineDoc): Record<string, unknown> {
  const step = doc.jobs[0]!.steps.find((s) => s.displayName === 'Run pr-signoff');
  if (!step) throw new Error('Run pr-signoff step not found');
  return step;
}

describe('templates/pr-signoff-pipeline.yml', () => {
  const doc = YAML.parse(template) as PipelineDoc;

  test('skips only on an exact signoff-method-local label match', () => {
    const condition = doc.jobs[0]!.condition;
    expect(condition).toContain(
      "containsValue(split(variables['System.PullRequest.PullRequestLabels'], ','), 'signoff-method-local')",
    );
    expect(condition).not.toMatch(/\bcontains\(/);
  });

  test('does not persist checkout credentials', () => {
    const checkout = doc.jobs[0]!.steps.find((s) => s.checkout === 'self');
    expect(checkout).toBeDefined();
    expect(checkout).not.toHaveProperty('persistCredentials');
  });

  test('passes System.AccessToken only to the pr-signoff step', () => {
    const stepsWithEnv = doc.jobs[0]!.steps.filter((s) => s.env !== undefined);
    expect(stepsWithEnv).toHaveLength(1);
    expect(runStep(doc).env).toEqual({ AZURE_DEVOPS_TOKEN: '$(System.AccessToken)' });
  });

  test('pins the install through the version placeholder', () => {
    expect(template).toContain(`npm install -g "@immeodk/pr-signoff@${VERSION_RANGE_PLACEHOLDER}"`);
  });

  test('the default config search fails unless exactly one config exists', () => {
    expect(template).not.toContain('head -1');
    expect(template).toContain('if [ "$CONFIG_COUNT" -ne 1 ]');
  });
});

describe('majorVersionRange', () => {
  test('derives ^major', () => {
    expect(majorVersionRange('2.0.2')).toBe('^2');
    expect(majorVersionRange('10.1.0-beta.1')).toBe('^10');
  });

  test('rejects a non-semver version', () => {
    expect(() => majorVersionRange('latest')).toThrow();
  });
});

describe('normalizePipelineFolder', () => {
  test.each([
    ['', ''],
    ['apps/web/', 'apps/web'],
    ['My App/src', 'My App/src'],
    ['.config/x', '.config/x'],
  ])('accepts %j', (input, expected) => {
    expect(normalizePipelineFolder(input)).toBe(expected);
  });

  test.each([
    'a/../b',
    './a',
    '/abs',
    'a"b',
    "a'b",
    'a$(rm -rf ~)',
    'a`id`',
    'a\\b',
    'a\nb',
    'a;b',
  ])('rejects %j', (input) => {
    expect(() => normalizePipelineFolder(input)).toThrow(/can't be written/);
  });
});

describe('renderPipelineTemplate', () => {
  test('pins the version and cds into the scoped folder', () => {
    const out = renderPipelineTemplate(template, { scopedFolder: 'apps/web/', versionRange: '^2' });
    expect(out).toContain('npm install -g "@immeodk/pr-signoff@^2"');
    expect(out).not.toContain(VERSION_RANGE_PLACEHOLDER);
    expect(out).not.toContain('CONFIG_FILES=$(find');
    expect(out).toContain("          cd -- './apps/web'\n          pr-signoff signoff");
    // still valid YAML with the same step structure
    const doc = YAML.parse(out) as PipelineDoc;
    expect(String(runStep(doc).script)).toContain("cd -- './apps/web'");
  });

  test('omits the cd for the repository root', () => {
    const out = renderPipelineTemplate(template, { scopedFolder: '', versionRange: '^2' });
    expect(out).not.toContain('cd --');
    expect(out).not.toContain('CONFIG_FILES=$(find');
    expect(out).toContain('pr-signoff.yaml is at the repository root');
  });

  test('does not interpret $ replacement patterns in the folder', () => {
    // `$&`/`$1` would be expanded by String.replace with a string replacement.
    expect(() =>
      renderPipelineTemplate(template, { scopedFolder: "a$&'", versionRange: '^2' }),
    ).toThrow();
    const out = renderPipelineTemplate(template, { scopedFolder: 'a@b+c', versionRange: '^2' });
    expect(out).toContain("cd -- './a@b+c'");
  });

  test('rejects a template without placeholders and a bad version range', () => {
    expect(() =>
      renderPipelineTemplate('steps: []', { scopedFolder: '', versionRange: '^2' }),
    ).toThrow(/placeholders/);
    expect(() =>
      renderPipelineTemplate(template, { scopedFolder: '', versionRange: 'latest' }),
    ).toThrow(/version range/);
  });
});

describe('resolvePipelineDefinitionPath', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-signoff-pipe-'));
    fs.mkdirSync(path.join(root, 'apps', 'web'), { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('resolves a relative path inside the root', () => {
    const result = resolvePipelineDefinitionPath({
      gitRoot: root,
      cwd: path.join(root, 'apps', 'web'),
      definition: '.pipeline/pr-signoff.yml',
    });
    expect(result.absolutePath).toBe(path.join(root, 'apps', 'web', '.pipeline', 'pr-signoff.yml'));
    expect(result.repoRelativePath).toBe('apps/web/.pipeline/pr-signoff.yml');
  });

  test.each(['../../../outside.yml', path.join(os.tmpdir(), 'abs.yml')])(
    'rejects %j',
    (definition) => {
      expect(() =>
        resolvePipelineDefinitionPath({
          gitRoot: root,
          cwd: path.join(root, 'apps', 'web'),
          definition,
        }),
      ).toThrow(/relative path|outside the git repository/);
    },
  );

  test('rejects a symlinked definition file', (ctx) => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-signoff-outside-'));
    try {
      const target = path.join(outside, 'target.yml');
      fs.writeFileSync(target, '');
      try {
        fs.symlinkSync(target, path.join(root, 'link.yml'), 'file');
      } catch {
        ctx.skip(); // creating symlinks needs extra privileges on some Windows setups
      }
      expect(() =>
        resolvePipelineDefinitionPath({ gitRoot: root, cwd: root, definition: 'link.yml' }),
      ).toThrow(/symlink/);
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  test('rejects a path through a symlinked directory that leaves the root', (ctx) => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-signoff-outside-'));
    try {
      try {
        fs.symlinkSync(outside, path.join(root, 'linkdir'), 'junction');
      } catch {
        ctx.skip();
      }
      expect(() =>
        resolvePipelineDefinitionPath({
          gitRoot: root,
          cwd: root,
          definition: 'linkdir/new/pipeline.yml',
        }),
      ).toThrow(/outside the git repository/);
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });
});
