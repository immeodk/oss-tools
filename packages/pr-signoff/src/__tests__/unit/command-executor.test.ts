import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { execa } from 'execa';
import { createCommandExecutor } from '../../lib/core/command-executor.js';
import { CommandExecutionError, ConfigError } from '../../lib/errors.js';

vi.mock('execa', () => ({ execa: vi.fn() }));

function silentSpinner() {
  return {
    start: vi.fn(),
    succeed: vi.fn(),
    fail: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    stop: vi.fn(),
  };
}

describe('command-executor', () => {
  const mockExeca = vi.mocked(execa);
  const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  const SAFE_ENV = { env: { NoDefaultCurrentDirectoryInExePath: '1' } };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    Object.defineProperty(process, 'platform', originalPlatform);
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  function printedLines(): string {
    return vi
      .mocked(console.log)
      .mock.calls.flat()
      .map((value) => String(value))
      .join('\n');
  }

  test('executeCommand returns trimmed stdout and sets the safe lookup env', async () => {
    mockExeca.mockResolvedValueOnce({ stdout: '  out  ', stderr: '', exitCode: 0 } as any);
    const exec = createCommandExecutor();
    expect(await exec.executeCommand('az', ['version'])).toBe('out');
    expect(mockExeca).toHaveBeenCalledWith('az', ['version'], SAFE_ENV);
  });

  test('executeCommand re-throws the original error', async () => {
    const boom = new Error('spawn failed');
    mockExeca.mockRejectedValueOnce(boom);
    const exec = createCommandExecutor();
    await expect(exec.executeCommand('az', ['x'])).rejects.toBe(boom);
  });

  test('executeCommand never logs the output of a sensitive command, even verbose', async () => {
    mockExeca.mockResolvedValueOnce({
      stdout: '{"accessToken":"plain-secret-value"}',
      stderr: '',
      exitCode: 0,
    } as any);
    const exec = createCommandExecutor({ verbose: true });
    const out = await exec.executeCommand('az', ['account', 'get-access-token'], {
      sensitive: true,
    });
    expect(out).toContain('plain-secret-value');
    expect(printedLines()).not.toContain('plain-secret-value');
    expect(printedLines()).toContain('hidden');
  });

  test('executeCommand does not log stderr or message of a failed sensitive command', async () => {
    mockExeca.mockRejectedValueOnce(
      Object.assign(new Error('failed: plain-secret-value'), {
        exitCode: 1,
        stderr: 'plain-secret-value',
      }),
    );
    const exec = createCommandExecutor({ verbose: true });
    await expect(
      exec.executeCommand('az', ['account', 'show'], { sensitive: true }),
    ).rejects.toThrow();
    expect(printedLines()).not.toContain('plain-secret-value');
    expect(printedLines()).toContain('exit code 1');
  });

  test('executeCommand scrubs tokens from verbose output of a normal command', async () => {
    const jwt = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJl';
    mockExeca.mockResolvedValueOnce({ stdout: `token ${jwt}`, stderr: '', exitCode: 0 } as any);
    const exec = createCommandExecutor({ verbose: true });
    await exec.executeCommand('az', ['something']);
    expect(printedLines()).not.toContain(jwt);
    expect(printedLines()).toContain('[REDACTED]');
  });

  test('executeCommands wraps a failing command in CommandExecutionError', async () => {
    const execaError = Object.assign(new Error('failed'), {
      exitCode: 2,
      stdout: 'partial out',
      stderr: 'the stderr',
      command: 'npm test',
    });
    mockExeca.mockRejectedValueOnce(execaError);

    const exec = createCommandExecutor();
    const error = await exec
      .executeCommands(['npm test'], silentSpinner())
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(CommandExecutionError);
    const e = error as CommandExecutionError;
    expect(e.command).toBe('npm test');
    expect(e.exitCode).toBe(2);
    expect(e.stderr).toBe('the stderr');
    expect(e.cause).toBe(execaError);
  });

  test('executeCommands scrubs tokens from the stdout/stderr printed on failure', async () => {
    const pat = `ghp_${'a'.repeat(36)}`;
    mockExeca.mockRejectedValueOnce(
      Object.assign(new Error('failed'), {
        exitCode: 1,
        stdout: `out ${pat}`,
        stderr: `err ${pat}`,
      }),
    );
    const exec = createCommandExecutor();
    const error = (await exec
      .executeCommands(['npm test'], silentSpinner())
      .catch((e: unknown) => e)) as CommandExecutionError;

    expect(printedLines()).not.toContain(pat);
    expect(error.stdout).not.toContain(pat);
    expect(error.stderr).not.toContain(pat);
  });

  test('executeCommands runs via %ComSpec% /c on win32, without the lookup flag', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    vi.stubEnv('ComSpec', 'C:\\Windows\\System32\\cmd.exe');
    // The flag may already be set in the developer's environment; make sure
    // the executor does not add it.
    vi.stubEnv('NoDefaultCurrentDirectoryInExePath', undefined);
    mockExeca.mockResolvedValue({ stdout: '', stderr: '', exitCode: 0 } as any);

    const exec = createCommandExecutor();
    await exec.executeCommands(['echo hi'], silentSpinner());

    const [file, args, options] = mockExeca.mock.calls[0] as unknown as [
      string,
      string[],
      { env: Record<string, string>; extendEnv: boolean },
    ];
    expect(file).toBe('C:\\Windows\\System32\\cmd.exe');
    expect(args).toEqual(['/c', 'echo hi']);
    expect(options.extendEnv).toBe(false);
    expect(options.env).not.toHaveProperty('NoDefaultCurrentDirectoryInExePath');
  });

  test('executeCommands runs via sh -c on non-win32', async () => {
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
    mockExeca.mockResolvedValue({ stdout: '', stderr: '', exitCode: 0 } as any);

    const exec = createCommandExecutor();
    await exec.executeCommands(['echo hi'], silentSpinner());

    expect(mockExeca).toHaveBeenCalledWith('sh', ['-c', 'echo hi'], expect.any(Object));
  });

  test.each([false, true])(
    'executeCommands removes pr-signoff tokens from the command env (streamOutput=%s)',
    async (streamOutput) => {
      Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
      vi.stubEnv('AZURE_DEVOPS_TOKEN', 'ado');
      vi.stubEnv('GITHUB_TOKEN', 'gh1');
      vi.stubEnv('GH_TOKEN', 'gh2');
      vi.stubEnv('KEEP_ME', 'yes');
      mockExeca.mockResolvedValue({ stdout: '', stderr: '', exitCode: 0 } as any);

      await createCommandExecutor({ streamOutput }).executeCommands(['env'], silentSpinner());

      const options = mockExeca.mock.calls[0]![2] as unknown as {
        env: Record<string, string>;
        extendEnv: boolean;
      };
      expect(options.extendEnv).toBe(false);
      expect(options.env).not.toHaveProperty('AZURE_DEVOPS_TOKEN');
      expect(options.env).not.toHaveProperty('GITHUB_TOKEN');
      expect(options.env).not.toHaveProperty('GH_TOKEN');
      expect(options.env.KEEP_ME).toBe('yes');
    },
  );

  test.each([[['']], [['  ']], [[null]], [[{}]], [['ok', '']]])(
    'executeCommands refuses invalid entries %j instead of skipping them',
    async (commands) => {
      const exec = createCommandExecutor();
      await expect(exec.executeCommands(commands, silentSpinner())).rejects.toBeInstanceOf(
        ConfigError,
      );
      expect(mockExeca).not.toHaveBeenCalled();
    },
  );

  test('executeCommands refuses an empty command list', async () => {
    await expect(
      createCommandExecutor().executeCommands([], silentSpinner()),
    ).rejects.toBeInstanceOf(ConfigError);
  });

  test('executeCommands aborts on the first failing command', async () => {
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
    mockExeca
      .mockResolvedValueOnce({ stdout: '', stderr: '', exitCode: 0 } as any)
      .mockRejectedValueOnce(Object.assign(new Error('boom'), { exitCode: 1 }));

    const exec = createCommandExecutor();
    await expect(
      exec.executeCommands(['first', 'second', 'third'], silentSpinner()),
    ).rejects.toBeInstanceOf(CommandExecutionError);

    // first (ok) + second (fails) = 2 calls; third never runs
    expect(mockExeca).toHaveBeenCalledTimes(2);
  });
});
