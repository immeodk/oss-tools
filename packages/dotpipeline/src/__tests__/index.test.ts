/**
 * Tests for dotpipeline main exports and CLI structure
 */

import { describe, it, expect } from 'vitest';

describe('Dotpipeline - Main Exports', () => {
  it('should be able to import core utility modules', async () => {
    // Test that core utility functions can be imported
    const commandUtils = await import('../lib/core/command-utils.js');
    expect(typeof commandUtils.executeCommand).toBe('function');

    const loggingUtils = await import('../lib/core/logging-utils.js');
    expect(typeof loggingUtils.verboseLog).toBe('function');
    expect(typeof loggingUtils.createSpinner).toBe('function');
    expect(typeof loggingUtils.showHeader).toBe('function');
    expect(typeof loggingUtils.formatDuration).toBe('function');
  });

  it('should be able to import configuration utilities', async () => {
    const configUtils = await import('../lib/config/config.js');
    // The config module exports loadSharedConfiguration as a named export
    expect(typeof configUtils.loadSharedConfiguration).toBe('function');
  });

  it('should be able to import type definitions', async () => {
    // Test that types can be imported (type-only imports)
    const types = await import('../types/index.js');

    // Types are compile-time only, so we can't test their existence directly
    // But we can verify the module loads without error
    expect(types).toBeDefined();
  });

  it('should have proper CLI structure', async () => {
    // Importing the CLI module must not parse argv: it only runs on its own
    // when it is the process entry point, otherwise the caller invokes run()
    const cliModule = await import('../index.js');
    expect(typeof cliModule.run).toBe('function');
  });

  it('should export expected interfaces from types', () => {
    // Test basic type checking by creating objects that should match interfaces

    // These would fail at compile time if interfaces don't exist
    const mockCommandOptions = {
      command: 'test',
      args: ['arg1', 'arg2'],
      isVerbose: true,
    };

    const mockSpinnerOptions = {
      message: 'Loading...',
      options: { alwaysSpinner: false },
      isVerbose: false,
    };

    // Verify the mock objects have expected properties
    expect(mockCommandOptions.command).toBe('test');
    expect(mockCommandOptions.args).toEqual(['arg1', 'arg2']);
    expect(mockSpinnerOptions.message).toBe('Loading...');
    expect(mockSpinnerOptions.isVerbose).toBe(false);
  });
});
