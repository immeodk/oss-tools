import { describe, test, expect, vi } from 'vitest';
import {
  buildSignoffCommandEnv,
  getShellInvocation,
  toolExecOptions,
} from '../../lib/core/exec-options.js';

describe('toolExecOptions', () => {
  test('sets NoDefaultCurrentDirectoryInExePath for the tool’s own lookups', () => {
    expect(toolExecOptions()).toEqual({ env: { NoDefaultCurrentDirectoryInExePath: '1' } });
  });

  test('does not set the flag process-wide', () => {
    const before = process.env.NoDefaultCurrentDirectoryInExePath;
    vi.stubEnv('NoDefaultCurrentDirectoryInExePath', undefined);
    try {
      toolExecOptions();
      expect(process.env.NoDefaultCurrentDirectoryInExePath).toBeUndefined();
    } finally {
      vi.unstubAllEnvs();
    }
    expect(process.env.NoDefaultCurrentDirectoryInExePath).toBe(before);
  });
});

describe('getShellInvocation', () => {
  test('uses %ComSpec% on Windows', () => {
    expect(
      getShellInvocation('npm test', 'win32', { ComSpec: 'D:\\Win\\System32\\cmd.exe' }),
    ).toEqual({ file: 'D:\\Win\\System32\\cmd.exe', args: ['/c', 'npm test'] });
  });

  test('falls back to %SystemRoot%\\System32\\cmd.exe, never a bare "cmd"', () => {
    expect(getShellInvocation('x', 'win32', { SystemRoot: 'E:\\Windows' }).file).toBe(
      'E:\\Windows\\System32\\cmd.exe',
    );
    expect(getShellInvocation('x', 'win32', {}).file).toBe('C:\\Windows\\System32\\cmd.exe');
  });

  test('ignores a relative ComSpec', () => {
    expect(getShellInvocation('x', 'win32', { ComSpec: 'cmd.bat', SystemRoot: 'C:\\W' }).file).toBe(
      'C:\\W\\System32\\cmd.exe',
    );
  });

  test('uses sh -c on POSIX', () => {
    expect(getShellInvocation('npm test', 'linux', {})).toEqual({
      file: 'sh',
      args: ['-c', 'npm test'],
    });
  });
});

describe('buildSignoffCommandEnv', () => {
  test('removes pr-signoff API tokens, case-insensitively, and keeps everything else', () => {
    const env = buildSignoffCommandEnv({
      AZURE_DEVOPS_TOKEN: 'a',
      GITHUB_TOKEN: 'b',
      gh_token: 'c',
      PATH: '/bin',
      NPM_TOKEN: 'kept',
    });
    expect(env).toEqual({ PATH: '/bin', NPM_TOKEN: 'kept' });
  });

  test('returns a copy and leaves the source untouched', () => {
    const source = { GH_TOKEN: 'x' };
    buildSignoffCommandEnv(source);
    expect(source).toEqual({ GH_TOKEN: 'x' });
  });
});
