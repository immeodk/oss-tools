/**
 * App settings loading: flattening to App Service `__` keys and merging a root
 * file with environment overrides. Real temp files; a `.git` marker directory
 * stands in for the repository root (no real git).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { loadAppSettings, loadMergedAppSettings } from '../../lib/azure/app-settings.js';

let workspace: string;
let repo: string;
let originalCwd: string;

const write = (rel: string, value: unknown): string => {
  const file = path.join(repo, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
  return rel;
};

const asMap = (settings: Array<{ name: string; value: string }>): Record<string, string> =>
  Object.fromEntries(settings.map((s) => [s.name, s.value]));

beforeEach(() => {
  originalCwd = process.cwd();
  workspace = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dp-appsettings-')));
  repo = path.join(workspace, 'repo');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  process.chdir(repo);
});

afterEach(() => {
  process.chdir(originalCwd);
  fs.rmSync(workspace, { recursive: true, force: true });
});

describe('loadAppSettings', () => {
  it('flattens nested objects to App Service "__" keys and stringifies values', () => {
    const file = write('appsettings.json', {
      $schema: 'https://example.com/schema.json',
      Logging: { LogLevel: { Default: 'Information' } },
      Feature: { Enabled: true, Retries: 3 },
      Name: 'api',
    });

    expect(asMap(loadAppSettings(file))).toEqual({
      Logging__LogLevel__Default: 'Information',
      Feature__Enabled: 'true',
      Feature__Retries: '3',
      Name: 'api',
    });
  });

  it('indexes arrays of primitives and of objects', () => {
    const file = write('appsettings.json', {
      Hosts: ['a.example', 'b.example'],
      Endpoints: [{ Url: 'https://one' }, { Url: 'https://two', Weight: 2 }],
    });

    expect(asMap(loadAppSettings(file))).toEqual({
      Hosts__0: 'a.example',
      Hosts__1: 'b.example',
      Endpoints__0__Url: 'https://one',
      Endpoints__1__Url: 'https://two',
      Endpoints__1__Weight: '2',
    });
  });

  it('skips null values and the $schema property', () => {
    const file = write('appsettings.json', { $schema: 'x', Keep: 'yes', Drop: null });
    expect(asMap(loadAppSettings(file))).toEqual({ Keep: 'yes' });
  });

  it('accepts comments in the JSON file', () => {
    const file = write('appsettings.json', '{\n  // a comment\n  "A": "1" /* inline */\n}\n');
    expect(asMap(loadAppSettings(file))).toEqual({ A: '1' });
  });

  it('reports a missing file clearly', () => {
    expect(() => loadAppSettings('missing.json')).toThrow(
      /App settings file not found: missing.json/,
    );
  });
});

describe('loadMergedAppSettings', () => {
  it('lets the environment file override the root file, merging nested objects', () => {
    const root = write('appsettings.json', {
      Logging: { LogLevel: { Default: 'Information', Microsoft: 'Warning' } },
      Api: { Url: 'https://root', TimeoutSeconds: 30 },
      Hosts: ['root-a', 'root-b', 'root-c'],
    });
    const env = write('appsettings.Production.json', {
      Logging: { LogLevel: { Default: 'Error' } },
      Api: { Url: 'https://prod' },
      Hosts: ['prod-a'],
    });

    expect(asMap(loadMergedAppSettings(root, env))).toEqual({
      Logging__LogLevel__Default: 'Error',
      Logging__LogLevel__Microsoft: 'Warning',
      Api__Url: 'https://prod',
      Api__TimeoutSeconds: '30',
      // Arrays are replaced, not merged element by element
      Hosts__0: 'prod-a',
    });
  });

  it('lets the environment file remove a value with null and replace an object with a scalar', () => {
    const root = write('appsettings.json', { Remove: 'me', Shape: { A: '1' } });
    const env = write('appsettings.Test.json', { Remove: null, Shape: 'flat' });

    expect(asMap(loadMergedAppSettings(root, env))).toEqual({ Shape: 'flat' });
  });

  it('confines both files to the repository', () => {
    const root = write('appsettings.json', { A: '1' });
    fs.writeFileSync(path.join(workspace, 'outside.json'), '{"Secret":"x"}');

    expect(() => loadMergedAppSettings(root, '../outside.json')).toThrow(/outside the repository/);
  });
});
