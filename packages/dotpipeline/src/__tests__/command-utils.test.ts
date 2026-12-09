/**
 * Unit tests for command-utils
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { execa } from 'execa';
import { executeCommand, runSelf } from '../lib/core/command-utils.js';
import { verboseLog } from '../lib/core/logging-utils.js';

// Mock dependencies
vi.mock('execa');
vi.mock('../lib/core/logging-utils.js', () => ({
  verboseLog: vi.fn(),
}));

describe('Command Utils', () => {
  const mockExeca = vi.mocked(execa);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('executeCommand', () => {
    it('should execute command successfully and return stdout', async () => {
      const mockResult = {
        stdout: 'command output',
        stderr: '',
        exitCode: 0,
      } as any;

      mockExeca.mockResolvedValueOnce(mockResult);

      const result = await executeCommand({
        command: 'echo',
        args: ['hello'],
        isVerbose: false,
      });

      expect(mockExeca).toHaveBeenCalledWith('echo', ['hello'], { stdio: 'pipe' });
      expect(result).toBe('command output');
    });

    it('should trim stdout output', async () => {
      const mockResult = {
        stdout: '  command output  \n',
        stderr: '',
        exitCode: 0,
      } as any;

      mockExeca.mockResolvedValueOnce(mockResult);

      const result = await executeCommand({
        command: 'echo',
        args: ['hello'],
        isVerbose: false,
      });

      expect(result).toBe('command output');
    });

    it('should handle empty stdout', async () => {
      const mockResult = {
        stdout: undefined,
        stderr: '',
        exitCode: 0,
      } as any;

      mockExeca.mockResolvedValueOnce(mockResult);

      const result = await executeCommand({
        command: 'echo',
        args: [''],
        isVerbose: false,
      });

      expect(result).toBe('');
    });

    it('should handle command with multiple arguments', async () => {
      const mockResult = {
        stdout: 'success',
        stderr: '',
        exitCode: 0,
      } as any;

      mockExeca.mockResolvedValueOnce(mockResult);

      const result = await executeCommand({
        command: 'npm',
        args: ['run', 'build', '--verbose'],
        isVerbose: true,
      });

      expect(mockExeca).toHaveBeenCalledWith('npm', ['run', 'build', '--verbose'], {
        stdio: 'pipe',
      });
      expect(result).toBe('success');
    });

    it('should throw error when command fails', async () => {
      const mockError = new Error('Command failed');
      mockExeca.mockRejectedValueOnce(mockError);

      await expect(
        executeCommand({
          command: 'invalid-command',
          args: [],
          isVerbose: false,
        }),
      ).rejects.toThrow('Command failed');

      expect(mockExeca).toHaveBeenCalledWith('invalid-command', [], { stdio: 'pipe' });
    });

    it('should handle error with stderr property', async () => {
      const mockError = {
        message: 'Command failed',
        stderr: 'Error details',
      };
      mockExeca.mockRejectedValueOnce(mockError);

      await expect(
        executeCommand({
          command: 'failing-command',
          args: ['arg1'],
          isVerbose: true,
        }),
      ).rejects.toThrow('Command failed');
    });

    it('should handle non-Error objects thrown', async () => {
      const mockError = 'String error';
      mockExeca.mockRejectedValueOnce(mockError);

      await expect(
        executeCommand({
          command: 'failing-command',
          args: [],
          isVerbose: false,
        }),
      ).rejects.toThrow('String error');
    });

    it('should work with verbose logging disabled', async () => {
      const mockResult = {
        stdout: 'output',
        stderr: '',
        exitCode: 0,
      } as any;

      mockExeca.mockResolvedValueOnce(mockResult);

      const result = await executeCommand({
        command: 'test',
        args: ['arg'],
        isVerbose: false,
      });

      expect(result).toBe('output');
    });

    it('should work with verbose logging enabled', async () => {
      const mockResult = {
        stdout: 'verbose output',
        stderr: '',
        exitCode: 0,
      } as any;

      mockExeca.mockResolvedValueOnce(mockResult);

      const result = await executeCommand({
        command: 'test',
        args: ['verbose'],
        isVerbose: true,
      });

      expect(result).toBe('verbose output');
    });

    it('should handle commands with no arguments', async () => {
      const mockResult = {
        stdout: 'no args',
        stderr: '',
        exitCode: 0,
      } as any;

      mockExeca.mockResolvedValueOnce(mockResult);

      const result = await executeCommand({
        command: 'pwd',
        args: [],
        isVerbose: false,
      });

      expect(mockExeca).toHaveBeenCalledWith('pwd', [], { stdio: 'pipe' });
      expect(result).toBe('no args');
    });

    describe('with logOutput: false', () => {
      const SECRET = 'super-secret-app-setting-value';

      it('does not log stdout in verbose mode', async () => {
        mockExeca.mockResolvedValueOnce({ stdout: `{"parameters":"${SECRET}"}` } as any);

        const result = await executeCommand({
          command: 'az',
          args: ['deployment', 'group', 'create'],
          isVerbose: true,
          logOutput: false,
        });

        expect(result).toContain(SECRET);
        expect(JSON.stringify(vi.mocked(verboseLog).mock.calls)).not.toContain(SECRET);
      });

      const failure = () => ({
        message: `Command failed with exit code 1: az deployment group create --parameters x=${SECRET}\n\n${SECRET}`,
        shortMessage: `Command failed with exit code 1: az deployment group create --parameters x=${SECRET}`,
        exitCode: 1,
        stdout: SECRET,
        stderr: `ARM error ${SECRET}`,
      });
      const args = ['deployment', 'group', 'create', '--parameters', `x=${SECRET}`];

      it('throws a summary without args, stdout or stderr (callers print error.message in every mode)', async () => {
        mockExeca.mockRejectedValueOnce(failure());

        const error = await executeCommand({ command: 'az', args, logOutput: false }).catch(
          (e: Error) => e,
        );

        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toBe(
          "'az deployment group create' failed with exit code 1 (run with --verbose for the error details)",
        );
        expect((error as Error).message).not.toContain(SECRET);
        expect((error as Error).cause).toBeDefined();
      });

      it('logs nothing from the failure outside verbose mode', async () => {
        mockExeca.mockRejectedValueOnce(failure());

        await executeCommand({ command: 'az', args, isVerbose: false, logOutput: false }).catch(
          () => undefined,
        );

        const verboseCalls = vi.mocked(verboseLog).mock.calls.filter(([o]) => o.isVerbose);
        expect(verboseCalls).toHaveLength(0);
      });

      it('shows only stderr (never stdout) when the user asked for --verbose', async () => {
        mockExeca.mockRejectedValueOnce(failure());

        const error = await executeCommand({
          command: 'az',
          args,
          isVerbose: true,
          logOutput: false,
        }).catch((e: Error) => e);

        const logged = JSON.stringify(vi.mocked(verboseLog).mock.calls.map(([o]) => o.message));
        expect(logged).toContain('ARM error');
        expect((error as Error).message).not.toContain(SECRET);
        expect((error as Error).message).not.toContain('--verbose');
      });
    });
  });

  describe('runSelf', () => {
    it('re-invokes the running node binary and entry script, never a bare "dotpipeline" name', async () => {
      mockExeca.mockResolvedValueOnce({} as any);

      await runSelf(['build', 'docker', '--push']);

      expect(mockExeca).toHaveBeenCalledWith(
        process.execPath,
        [...process.execArgv, process.argv[1], 'build', 'docker', '--push'],
        { stdio: 'inherit', cwd: process.cwd() },
      );
      expect(mockExeca).not.toHaveBeenCalledWith(
        'dotpipeline',
        expect.anything(),
        expect.anything(),
      );
    });
  });
});
