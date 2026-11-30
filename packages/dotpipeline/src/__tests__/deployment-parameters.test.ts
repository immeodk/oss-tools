/**
 * Unit tests for deployment-parameters (temp file handling for az deployment parameters)
 */

import { describe, it, expect } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  assertValidParameterName,
  withDeploymentParameterArgs,
} from '../lib/azure/deployment-parameters.js';

const fileFromArgs = (args: string[]): string => {
  const fileArg = args.find((a) => a.includes('=@'));
  if (!fileArg) throw new Error('no @file parameter in args');
  return fileArg.slice(fileArg.indexOf('=@') + 2);
};

describe('assertValidParameterName', () => {
  it.each(['apiImage', '_private', 'customAppSettings2'])('accepts %s', (name) => {
    expect(() => assertValidParameterName(name)).not.toThrow();
  });

  it.each(['x/../../etc/foo', '..\\evil', '--template-file', '-p', '1abc', 'a b', 'a=b', ''])(
    'rejects %j',
    (name) => {
      expect(() => assertValidParameterName(name)).toThrow(/Invalid Bicep parameter name/);
    },
  );
});

describe('withDeploymentParameterArgs', () => {
  it('passes scalar values inline and writes no temp files', async () => {
    const before = fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('dotpipeline-')).length;

    const args = await withDeploymentParameterArgs(
      { apiImage: 'reg.azurecr.io/app:1.0.0' },
      async (a) => a,
    );

    expect(args).toEqual(['--parameters', 'apiImage=reg.azurecr.io/app:1.0.0']);
    const after = fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('dotpipeline-')).length;
    expect(after).toBe(before);
  });

  it('writes object values to a private temp dir that exists only during the callback', async () => {
    const settings = [{ name: 'ConnectionStrings__Db', value: 'secret' }];
    let seenFile = '';

    await withDeploymentParameterArgs({ customAppSettings: settings }, async (args) => {
      seenFile = fileFromArgs(args);
      expect(path.basename(path.dirname(seenFile))).toMatch(/^dotpipeline-/);
      expect(path.dirname(path.dirname(seenFile))).toBe(os.tmpdir());
      expect(JSON.parse(fs.readFileSync(seenFile, 'utf8'))).toEqual(settings);
      if (process.platform !== 'win32') {
        expect(fs.statSync(seenFile).mode & 0o777).toBe(0o600);
        expect(fs.statSync(path.dirname(seenFile)).mode & 0o777).toBe(0o700);
      }
    });

    expect(seenFile).not.toBe('');
    expect(fs.existsSync(path.dirname(seenFile))).toBe(false);
  });

  it('removes the temp dir when the deployment fails', async () => {
    let seenFile = '';

    await expect(
      withDeploymentParameterArgs(
        { customAppSettings: [{ name: 'a', value: 'b' }] },
        async (args) => {
          seenFile = fileFromArgs(args);
          throw new Error('az deployment failed');
        },
      ),
    ).rejects.toThrow('az deployment failed');

    expect(seenFile).not.toBe('');
    expect(fs.existsSync(path.dirname(seenFile))).toBe(false);
  });

  it('rejects an unsafe parameter name before writing anything', async () => {
    let called = false;
    await expect(
      withDeploymentParameterArgs({ '../../evil': [{ name: 'a', value: 'b' }] }, async () => {
        called = true;
      }),
    ).rejects.toThrow(/Invalid Bicep parameter name/);
    expect(called).toBe(false);
  });
});
