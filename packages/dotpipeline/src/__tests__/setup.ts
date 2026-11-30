/**
 * Test setup for dotpipeline
 * Global test configuration and utilities
 */

// Set up test environment variables
process.env.NODE_ENV = 'test';

// Mock console methods for cleaner test output
const originalConsoleLog = console.log;
const originalConsoleError = console.error;
const originalConsoleWarn = console.warn;

// Only show console output if VERBOSE_TESTS is set
if (!process.env.VERBOSE_TESTS) {
  console.log = () => {};
  console.error = () => {};
  console.warn = () => {};
}

// Cleanup function to restore console
export function restoreConsole() {
  console.log = originalConsoleLog;
  console.error = originalConsoleError;
  console.warn = originalConsoleWarn;
}

// Global test utilities
export const mockExecaResult = (stdout: string = '', exitCode: number = 0) => ({
  stdout,
  stderr: '',
  exitCode,
  failed: exitCode !== 0,
  signal: null,
  command: 'mock-command',
});

export const mockAzureDevOpsConfig = {
  organization: 'test-org',
  project: 'test-project',
  repository: 'test-repo',
};
