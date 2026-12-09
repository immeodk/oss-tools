/**
 * Tests for command configuration to prevent the "too many arguments" regression
 *
 * This file focuses on testing the Commander.js configuration that prevents
 * the argument parsing errors we fixed.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { Command } from 'commander';
import { addBuildCommands } from '../../commands/build/build.js';
import { addDeployCommands } from '../../commands/deploy/deploy.js';

describe('Command Configuration - Argument Handling', () => {
  let program: Command;

  beforeEach(async () => {
    program = new Command();
    program.name('dotpipeline');

    // Add both commands
    await addBuildCommands(program);
    await addDeployCommands(program);
  });

  describe('Build Command Configuration', () => {
    it('should allow unknown options to prevent argument parsing errors', () => {
      const buildCommand = program.commands.find((cmd) => cmd.name() === 'build');
      expect(buildCommand).toBeDefined();

      // This prevents "unknown option" errors for subcommand flags
      expect((buildCommand as any)._allowUnknownOption).toBe(true);
    });

    it('should allow excess arguments to prevent "too many arguments" errors', () => {
      const buildCommand = program.commands.find((cmd) => cmd.name() === 'build');
      expect(buildCommand).toBeDefined();

      // This prevents "too many arguments" errors when using default subcommands with flags
      expect((buildCommand as any)._allowExcessArguments).toBe(true);
    });

    it('should have the expected parent-level options', () => {
      const buildCommand = program.commands.find((cmd) => cmd.name() === 'build');
      expect(buildCommand).toBeDefined();

      const optionNames = buildCommand!.options.map((opt) => opt.long);

      // Verify all expected parent options are present
      expect(optionNames).toContain('--config');
      expect(optionNames).toContain('--release');
      expect(optionNames).toContain('--allow-outdated');
      expect(optionNames).toContain('--allow-dirty');

      // Verify short aliases
      const shortNames = buildCommand!.options.map((opt) => opt.short).filter(Boolean);
      expect(shortNames).toContain('-c');
      expect(shortNames).toContain('-r');
      expect(shortNames).toContain('-o');
      expect(shortNames).toContain('-d');
    });
  });

  describe('Deploy Command Configuration', () => {
    it('should allow unknown options to prevent argument parsing errors', () => {
      const deployCommand = program.commands.find((cmd) => cmd.name() === 'deploy');
      expect(deployCommand).toBeDefined();

      // This prevents "unknown option" errors for subcommand flags
      expect((deployCommand as any)._allowUnknownOption).toBe(true);
    });

    it('should allow excess arguments to prevent "too many arguments" errors', () => {
      const deployCommand = program.commands.find((cmd) => cmd.name() === 'deploy');
      expect(deployCommand).toBeDefined();

      // This prevents "too many arguments" errors when using default subcommands with flags
      expect((deployCommand as any)._allowExcessArguments).toBe(true);
    });

    it('should have the expected parent-level options', () => {
      const deployCommand = program.commands.find((cmd) => cmd.name() === 'deploy');
      expect(deployCommand).toBeDefined();

      const optionNames = deployCommand!.options.map((opt) => opt.long);

      // Verify all expected parent options are present
      expect(optionNames).toContain('--config');
      expect(optionNames).toContain('--environment');
      expect(optionNames).toContain('--release');
      expect(optionNames).toContain('--allow-outdated');
      expect(optionNames).toContain('--allow-dirty');

      // Verify short aliases
      const shortNames = deployCommand!.options.map((opt) => opt.short).filter(Boolean);
      expect(shortNames).toContain('-c');
      expect(shortNames).toContain('-e');
      expect(shortNames).toContain('-r');
      expect(shortNames).toContain('-o');
      expect(shortNames).toContain('-d');
    });

    it('should require environment option', () => {
      const deployCommand = program.commands.find((cmd) => cmd.name() === 'deploy');
      expect(deployCommand).toBeDefined();

      const environmentOption = deployCommand!.options.find((opt) => opt.long === '--environment');
      expect(environmentOption).toBeDefined();
      expect(environmentOption!.required).toBe(true);
    });
  });

  describe('Regression Prevention', () => {
    it('should have both allowUnknownOption and allowExcessArguments on build command', () => {
      // This specific combination was the fix for the "too many arguments" error
      const buildCommand = program.commands.find((cmd) => cmd.name() === 'build');
      expect(buildCommand).toBeDefined();

      expect((buildCommand as any)._allowUnknownOption).toBe(true);
      expect((buildCommand as any)._allowExcessArguments).toBe(true);
    });

    it('should have both allowUnknownOption and allowExcessArguments on deploy command', () => {
      // This specific combination was the fix for the "too many arguments" error
      const deployCommand = program.commands.find((cmd) => cmd.name() === 'deploy');
      expect(deployCommand).toBeDefined();

      expect((deployCommand as any)._allowUnknownOption).toBe(true);
      expect((deployCommand as any)._allowExcessArguments).toBe(true);
    });
  });

  describe('Command Structure Validation', () => {
    it('should have action handlers defined', () => {
      const buildCommand = program.commands.find((cmd) => cmd.name() === 'build');
      const deployCommand = program.commands.find((cmd) => cmd.name() === 'deploy');

      expect(buildCommand).toBeDefined();
      expect(deployCommand).toBeDefined();

      // Both commands should have action handlers for default subcommand logic
      expect((buildCommand as any)._actionHandler).toBeDefined();
      expect((deployCommand as any)._actionHandler).toBeDefined();
    });

    it('should have preAction hooks for validation', () => {
      const buildCommand = program.commands.find((cmd) => cmd.name() === 'build');
      const deployCommand = program.commands.find((cmd) => cmd.name() === 'deploy');

      expect(buildCommand).toBeDefined();
      expect(deployCommand).toBeDefined();

      // Commands should have preAction hooks for git validation, config loading, etc.
      expect((buildCommand as any)._lifeCycleHooks?.preAction).toBeDefined();
      expect((deployCommand as any)._lifeCycleHooks?.preAction).toBeDefined();
    });
  });
});
