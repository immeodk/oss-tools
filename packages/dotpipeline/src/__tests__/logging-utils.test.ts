/**
 * Unit tests for logging-utils
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'fs';
import {
  verboseLog,
  createSpinner,
  showHeader,
  displayConfigOverrides,
  formatDuration,
  showCompletionSummary,
} from '../lib/core/logging-utils.js';

// Mock dependencies
vi.mock('ora', () => ({
  default: vi.fn((message) => ({
    start: vi.fn(),
    succeed: vi.fn(),
    fail: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    stop: vi.fn(),
    text: message,
  })),
}));

vi.mock('fs');

vi.mock('chalk', () => {
  const mockChalk = {
    dim: vi.fn((text) => `[DIM]${text}[/DIM]`),
    blue: vi.fn((text) => `[BLUE]${text}[/BLUE]`),
    green: vi.fn((text) => `[GREEN]${text}[/GREEN]`),
    red: vi.fn((text) => `[RED]${text}[/RED]`),
    yellow: vi.fn((text) => `[YELLOW]${text}[/YELLOW]`),
    cyan: vi.fn((text) => `[CYAN]${text}[/CYAN]`),
    hex: vi.fn((color) => (text) => `[HEX:${color}]${text}[/HEX]`),
  };
  return { default: mockChalk };
});

describe('Logging Utils', () => {
  let consoleSpy: any;

  beforeEach(() => {
    vi.clearAllMocks();
    consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  describe('verboseLog', () => {
    it('should log message when verbose is enabled', () => {
      verboseLog({
        message: 'Test message',
        isVerbose: true,
      });

      expect(consoleSpy).toHaveBeenCalledWith('[DIM][VERBOSE] Test message[/DIM]');
    });

    it('should not log message when verbose is disabled', () => {
      verboseLog({
        message: 'Test message',
        isVerbose: false,
      });

      expect(consoleSpy).not.toHaveBeenCalled();
    });

    it('should log output when provided and verbose is enabled', () => {
      verboseLog({
        message: 'Test message',
        isVerbose: true,
        output: 'Command output',
      });

      expect(consoleSpy).toHaveBeenCalledWith('[DIM][VERBOSE] Test message[/DIM]');
      expect(consoleSpy).toHaveBeenCalledWith('[DIM]Command output[/DIM]');
    });

    it('should log data when provided and verbose is enabled', () => {
      const testData = { key: 'value' };

      verboseLog({
        message: 'Test message',
        isVerbose: true,
        data: testData,
      });

      expect(consoleSpy).toHaveBeenCalledWith('[DIM][VERBOSE] Test message[/DIM]');
      expect(consoleSpy).toHaveBeenCalledWith('[DIM]{\n  "key": "value"\n}[/DIM]');
    });

    it('should log all components when provided and verbose is enabled', () => {
      const testData = { status: 'success' };

      verboseLog({
        message: 'Command executed',
        isVerbose: true,
        output: 'Command succeeded',
        data: testData,
      });

      expect(consoleSpy).toHaveBeenCalledWith('[DIM][VERBOSE] Command executed[/DIM]');
      expect(consoleSpy).toHaveBeenCalledWith('[DIM]Command succeeded[/DIM]');
      expect(consoleSpy).toHaveBeenCalledWith('[DIM]{\n  "status": "success"\n}[/DIM]');
    });
  });

  describe('createSpinner', () => {
    it('should create real spinner when verbose is false', () => {
      const spinner = createSpinner({
        message: 'Loading...',
        isVerbose: false,
      });

      expect(spinner).toBeDefined();
      expect(typeof spinner.start).toBe('function');
      expect(typeof spinner.succeed).toBe('function');
      expect(typeof spinner.fail).toBe('function');
    });

    it('should create mock spinner when verbose is true', () => {
      consoleSpy.mockClear();

      const spinner = createSpinner({
        message: 'Loading...',
        isVerbose: true,
      });

      expect(consoleSpy).toHaveBeenCalledWith('[BLUE]⏳ Loading......[/BLUE]');
      expect(spinner).toBeDefined();
      expect(typeof spinner.start).toBe('function');
    });

    it('should create real spinner when verbose is true but alwaysSpinner is true', () => {
      const spinner = createSpinner({
        message: 'Loading...',
        options: { alwaysSpinner: true },
        isVerbose: true,
      });

      expect(spinner).toBeDefined();
      // Real spinner from ora mock
    });

    it('should handle mock spinner methods correctly', () => {
      consoleSpy.mockClear();

      const spinner = createSpinner({
        message: 'Initial message',
        isVerbose: true,
      });

      // Test mock spinner methods
      spinner.start('Starting...');
      expect(consoleSpy).toHaveBeenCalledWith('[BLUE]⏳ Starting......[/BLUE]');

      spinner.succeed('Success!');
      expect(consoleSpy).toHaveBeenCalledWith('[GREEN]✅ Success![/GREEN]');

      spinner.fail('Failed!');
      expect(consoleSpy).toHaveBeenCalledWith('[RED]❌ Failed![/RED]');

      spinner.warn('Warning!');
      expect(consoleSpy).toHaveBeenCalledWith('[YELLOW]⚠️  Warning![/YELLOW]');

      spinner.info('Info!');
      expect(consoleSpy).toHaveBeenCalledWith('[CYAN]ℹ️  Info![/CYAN]');

      spinner.stop();
      // Silent stop - no console output expected
    });

    it('should handle null message', () => {
      const spinner = createSpinner({
        message: null,
        isVerbose: false,
      });

      expect(spinner).toBeDefined();
    });
  });

  describe('showHeader', () => {
    it('should display header with default subtitle', () => {
      vi.mocked(fs.readFileSync).mockReturnValueOnce('{"version": "1.0.0"}');

      showHeader();

      expect(consoleSpy).toHaveBeenCalled();
      expect(fs.readFileSync).toHaveBeenCalled();
    });

    it('should display header with custom subtitle', () => {
      vi.mocked(fs.readFileSync).mockReturnValueOnce('{"version": "2.0.0"}');

      showHeader('custom automation tool');

      expect(consoleSpy).toHaveBeenCalled();
    });

    it('should handle missing package.json gracefully', () => {
      vi.mocked(fs.readFileSync).mockImplementationOnce(() => {
        throw new Error('File not found');
      });

      showHeader('test subtitle');

      expect(consoleSpy).toHaveBeenCalled();
    });

    it('should handle very long subtitle', () => {
      vi.mocked(fs.readFileSync).mockReturnValueOnce('{"version": "1.0.0"}');

      const longSubtitle = 'a'.repeat(100);
      showHeader(longSubtitle);

      expect(consoleSpy).toHaveBeenCalled();
    });
  });

  describe('displayConfigOverrides', () => {
    it('should display nothing when no options provided', () => {
      displayConfigOverrides({});

      expect(consoleSpy).not.toHaveBeenCalled();
    });

    it('should display nothing when options is undefined', () => {
      displayConfigOverrides({ options: undefined });

      expect(consoleSpy).not.toHaveBeenCalled();
    });

    it('should display release override', () => {
      displayConfigOverrides({
        options: { release: true },
        context: 'build',
      });

      expect(consoleSpy).toHaveBeenCalledWith('[DIM]  └─ release build[/DIM]');
    });

    it('should display dirty override', () => {
      displayConfigOverrides({
        options: { allowDirty: true },
      });

      expect(consoleSpy).toHaveBeenCalledWith('[DIM]  └─ [YELLOW]dirty[/YELLOW][/DIM]');
    });

    it('should display outdated override', () => {
      displayConfigOverrides({
        options: { allowOutdated: true },
      });

      expect(consoleSpy).toHaveBeenCalledWith('[DIM]  └─ [YELLOW]outdated[/YELLOW][/DIM]');
    });

    it('should display multiple overrides', () => {
      displayConfigOverrides({
        options: {
          release: true,
          allowDirty: true,
          allowOutdated: true,
        },
        context: 'deploy',
      });

      expect(consoleSpy).toHaveBeenCalledWith(
        '[DIM]  └─ release deploy, [YELLOW]dirty[/YELLOW], [YELLOW]outdated[/YELLOW][/DIM]',
      );
    });

    it('should use default context when not provided', () => {
      displayConfigOverrides({
        options: { release: true },
      });

      expect(consoleSpy).toHaveBeenCalledWith('[DIM]  └─ release build[/DIM]');
    });
  });

  describe('formatDuration', () => {
    it('should format seconds only for durations under 60s', () => {
      expect(formatDuration(30)).toBe('30s');
      expect(formatDuration(59)).toBe('59s');
      expect(formatDuration(0)).toBe('0s');
    });

    it('should format minutes and seconds for durations 60s-3599s', () => {
      expect(formatDuration(60)).toBe('1m');
      expect(formatDuration(90)).toBe('1m 30s');
      expect(formatDuration(120)).toBe('2m');
      expect(formatDuration(3599)).toBe('59m 59s');
    });

    it('should format hours and minutes for durations over 1 hour', () => {
      expect(formatDuration(3600)).toBe('1h');
      expect(formatDuration(3660)).toBe('1h 1m');
      expect(formatDuration(7200)).toBe('2h');
      expect(formatDuration(7260)).toBe('2h 1m');
      expect(formatDuration(25200)).toBe('7h');
    });

    it('should handle edge cases', () => {
      expect(formatDuration(1)).toBe('1s');
      expect(formatDuration(61)).toBe('1m 1s');
      expect(formatDuration(3601)).toBe('1h'); // Duration logic only shows hours and minutes, not seconds when over 1 hour
    });
  });

  describe('showCompletionSummary', () => {
    it('should display title with default styling', () => {
      showCompletionSummary({ title: 'Operation completed' });

      expect(consoleSpy).toHaveBeenCalledWith('[GREEN]✔ Operation completed[/GREEN]');
    });

    it('should display title with custom styling', () => {
      showCompletionSummary({
        title: 'Warning occurred',
        titleColor: 'yellow',
        icon: '⚠️',
      });

      expect(consoleSpy).toHaveBeenCalledWith('[YELLOW]⚠️ Warning occurred[/YELLOW]');
    });

    it('should display details when provided', () => {
      showCompletionSummary({
        title: 'Build completed',
        details: {
          duration: '45s',
          status: 'success',
          emptyValue: undefined,
        },
      });

      expect(consoleSpy).toHaveBeenCalledWith('[GREEN]✔ Build completed[/GREEN]');
      expect(consoleSpy).toHaveBeenCalledWith(
        '[DIM]   duration: 45s[/DIM]\n[DIM]   status: success[/DIM]',
      );
    });

    it('should filter out empty detail values', () => {
      showCompletionSummary({
        title: 'Test completed',
        details: {
          passed: '10',
          failed: undefined,
          skipped: '',
          duration: '30s',
        },
      });

      // Only non-empty values should be displayed
      expect(consoleSpy).toHaveBeenCalledWith(
        '[DIM]   passed: 10[/DIM]\n[DIM]   duration: 30s[/DIM]',
      );
    });

    it('should handle no details', () => {
      showCompletionSummary({ title: 'Simple completion' });

      expect(consoleSpy).toHaveBeenCalledWith('[GREEN]✔ Simple completion[/GREEN]');
      expect(consoleSpy).toHaveBeenCalledTimes(1);
    });

    it('should handle empty details object', () => {
      showCompletionSummary({
        title: 'Empty details',
        details: {},
      });

      expect(consoleSpy).toHaveBeenCalledWith('[GREEN]✔ Empty details[/GREEN]');
      expect(consoleSpy).toHaveBeenCalledTimes(1);
    });
  });
});
