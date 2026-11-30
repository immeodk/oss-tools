/**
 * Integration tests for default subcommand execution
 *
 * These tests run the compiled CLI (dist/index.js, so `npm run build` first)
 * and verify that argument parsing reaches command execution.
 *
 * They are hermetic: the CLI runs with PATH set to only the Node.js directory,
 * so docker, az and git cannot be found and no real container, Azure or git
 * operation can run, even on a machine where those tools are installed and
 * logged in.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const cliPath = path.join(packageRoot, 'dist', 'index.js');
const wrapperPath = path.join(packageRoot, 'dotpipeline.js');
const packageVersion = (
  JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as {
    version: string;
  }
).version;

/** process.env without any PATH entry (Windows spells it 'Path'), PATH = node's directory only */
const hermeticEnv = (extra: Record<string, string> = {}): NodeJS.ProcessEnv => ({
  ...Object.fromEntries(
    Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'path'),
  ),
  PATH: path.dirname(process.execPath),
  ...extra,
});

interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

const runNode = (args: string[], env: Record<string, string> = {}): CliResult => {
  const result = spawnSync(process.execPath, args, {
    cwd: packageRoot,
    env: hermeticEnv(env),
    timeout: 15000,
    encoding: 'utf8',
  });
  if (result.error) {
    throw new Error(`Failed to run node ${args.join(' ')}`, { cause: result.error });
  }
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
};

const runCli = (args: string[], env: Record<string, string> = {}): CliResult =>
  runNode([cliPath, ...args], env);

const expectNoArgumentParsingError = (output: string): void => {
  expect(output).not.toMatch(/too many arguments/i);
  expect(output).not.toMatch(/Expected 0 arguments but got \d+/);
};

// Test configuration file content
const testConfig = `
build:
  docker-acr:
    default: true
    acrName: test-acr
    images:
      - name: test
        imageNamespace: test/app
        dockerfilePath: Dockerfile
        context: .

deploy:
  docker-local:
    default: true
    images:
      - containerName: test-local
        imageNamespace: test/app
        port: 8080

environments:
  test:
    requiresRelease: false
    allowFeatureBranchDeployment: true
`;

describe('Default Subcommand Integration Tests', () => {
  let tempConfigFile: string;

  beforeEach(() => {
    tempConfigFile = path.join(packageRoot, 'test-dotpipeline.yaml');
    fs.writeFileSync(tempConfigFile, testConfig);
  });

  afterEach(() => {
    if (fs.existsSync(tempConfigFile)) {
      fs.unlinkSync(tempConfigFile);
    }
  });

  describe('Command Parsing Regression Tests', () => {
    it('should NOT throw "too many arguments" error for build with single flag', () => {
      // This was the original bug - these commands would fail with "too many arguments"
      const argSets = [
        ['build', '-p', '--config', 'test-dotpipeline.yaml'],
        ['build', '-d', '--config', 'test-dotpipeline.yaml'],
        ['build', '--push', '--config', 'test-dotpipeline.yaml'],
        ['build', '--allow-dirty', '--config', 'test-dotpipeline.yaml'],
      ];

      argSets.forEach((args) => {
        const { status, stderr } = runCli(args);

        expectNoArgumentParsingError(stderr);
        // Parsing worked: the config was loaded and the default subcommand ran,
        // then failed because git/docker are not on PATH.
        expect(stderr).toContain('Configuration loaded');
        expect(status).not.toBe(0);
      });
    });

    it('should NOT throw "too many arguments" error for deploy with multiple flags', () => {
      const argSets = [
        ['deploy', '-e', 'test', '--config', 'test-dotpipeline.yaml'],
        ['deploy', '-e', 'test', '-d', '--config', 'test-dotpipeline.yaml'],
        ['deploy', '--environment', 'test', '--allow-dirty', '--config', 'test-dotpipeline.yaml'],
      ];

      argSets.forEach((args) => {
        const { status, stderr } = runCli(args);

        expectNoArgumentParsingError(stderr);
        expect(stderr).toContain('Configuration loaded');
        expect(stderr).toContain('Using environment: test');
        expect(status).not.toBe(0);
      });
    });

    it('should show proper help when no default subcommand is configured', () => {
      const noDefaultConfig = `
build:
  docker-acr:
    acrName: test-acr
    images:
      - name: test
        imageNamespace: test/app
        dockerfilePath: Dockerfile

deploy:
  docker-local:
    images:
      - containerName: test-local
        imageNamespace: test/app
        port: 8080
`;

      const noDefaultConfigFile = path.join(packageRoot, 'no-default-config.yaml');
      fs.writeFileSync(noDefaultConfigFile, noDefaultConfig);

      try {
        const argSets = [
          ['build', '--config', 'no-default-config.yaml'],
          ['deploy', '-e', 'test', '--config', 'no-default-config.yaml'],
        ];

        argSets.forEach((args) => {
          const { stdout, stderr } = runCli(args);
          const output = stdout + stderr;

          expectNoArgumentParsingError(output);
          expect(
            output.includes('must be invoked with a subcommand') ||
              output.includes('Usage:') ||
              output.includes('Commands:'),
          ).toBe(true);
        });
      } finally {
        if (fs.existsSync(noDefaultConfigFile)) {
          fs.unlinkSync(noDefaultConfigFile);
        }
      }
    });
  });

  describe('Error Conditions', () => {
    it('should handle missing configuration file gracefully', () => {
      const { status, stderr } = runCli(['build', '--config', 'nonexistent.yaml']);

      expectNoArgumentParsingError(stderr);
      expect(stderr).toMatch(/configuration file not found/i);
      expect(status).not.toBe(0);
    });
  });

  describe('CLI entry', () => {
    // An ambient NODE_ENV=test (or VITEST) on a CI runner must not turn the CLI
    // into a silent no-op that exits 0 without doing anything.
    const testEnv = { NODE_ENV: 'test', VITEST: 'true' };

    it.each([
      ['dist/index.js', cliPath],
      ['dotpipeline.js wrapper', wrapperPath],
    ])('%s still runs commands when NODE_ENV=test', (_name, entry) => {
      const { status, stdout } = runNode([entry, '--version'], testEnv);

      expect(stdout.trim()).toBe(packageVersion);
      expect(status).toBe(0);
    });

    it('dist/index.js fails an invalid tag command when NODE_ENV=test', () => {
      const { status, stderr } = runCli(['tag', '1.0.0+build'], testEnv);

      expect(stderr).toContain('build metadata');
      expect(status).toBe(1);
    });

    it('runs via the exported run(), as the wrapper does in production mode', () => {
      const script = `import(${JSON.stringify(pathToFileURL(cliPath).href)}).then((cli) => cli.run(['node', 'dotpipeline', '--version']))`;
      const { status, stdout } = runNode(['--input-type=module', '-e', script], testEnv);

      expect(stdout.trim()).toBe(packageVersion);
      expect(status).toBe(0);
    });
  });
});
