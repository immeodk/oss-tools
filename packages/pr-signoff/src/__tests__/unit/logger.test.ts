import { describe, test, expect, afterEach, vi } from 'vitest';
import { createLogger } from '../../lib/core/logger.js';

describe('createLogger().verboseLog', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function printed(): string {
    return vi
      .mocked(console.log)
      .mock.calls.flat()
      .map((value) => String(value))
      .join('\n');
  }

  test('redacts tokens in the message and in data', () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln';
    const logger = createLogger(true);
    logger.verboseLog(`token is ${jwt}`, { accessToken: 'raw-token-value', nested: jwt });
    expect(printed()).not.toContain(jwt);
    expect(printed()).not.toContain('raw-token-value');
    expect(printed()).toContain('[REDACTED]');
  });

  test('prints nothing when not verbose', () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    createLogger(false).verboseLog('hidden');
    expect(console.log).not.toHaveBeenCalled();
  });
});
