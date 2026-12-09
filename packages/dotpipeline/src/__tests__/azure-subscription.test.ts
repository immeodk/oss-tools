/**
 * Unit tests for resolveAzureSubscription and the circular-YAML guard
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import YAML from 'yaml';
import { executeCommand } from '../lib/core/command-utils.js';
import { resolveAzureSubscription } from '../lib/azure/azure-utils.js';
import { assertAcyclic } from '../lib/config/config.js';

vi.mock('../lib/core/command-utils.js', () => ({ executeCommand: vi.fn() }));
vi.mock('../lib/core/logging-utils.js', () => ({ verboseLog: vi.fn() }));

const SUB = '00000000-0000-0000-0000-000000000001';
const spinner = () => ({ start: vi.fn(), succeed: vi.fn(), fail: vi.fn(), warn: vi.fn() }) as any;

describe('resolveAzureSubscription', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('verifies a configured subscription without changing the az default', async () => {
    vi.mocked(executeCommand).mockResolvedValueOnce(
      JSON.stringify({ id: SUB, name: 'Test', tenantId: 't' }),
    );

    await expect(resolveAzureSubscription(SUB, spinner())).resolves.toBe(SUB);

    expect(executeCommand).toHaveBeenCalledTimes(1);
    expect(executeCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        command: 'az',
        args: ['account', 'show', '--output', 'json', '--subscription', SUB],
      }),
    );
    const allArgs = vi.mocked(executeCommand).mock.calls.flatMap(([o]) => o.args);
    expect(allArgs).not.toContain('set');
  });

  it('falls back to the current subscription with a visible warning when none is configured', async () => {
    vi.mocked(executeCommand).mockResolvedValueOnce(
      JSON.stringify({ id: SUB, name: 'Whatever is selected', tenantId: 't' }),
    );
    const s = spinner();

    await expect(resolveAzureSubscription(undefined, s)).resolves.toBe(SUB);

    expect(s.warn).toHaveBeenCalledWith(expect.stringContaining(SUB));
  });

  it('fails clearly when the configured subscription is not accessible', async () => {
    vi.mocked(executeCommand).mockRejectedValueOnce(new Error('Subscription not found'));

    await expect(resolveAzureSubscription(SUB, spinner())).rejects.toThrow(
      new RegExp(`Cannot access Azure subscription ${SUB}`),
    );
  });
});

describe('assertAcyclic', () => {
  it('accepts ordinary configuration, including shared (non-circular) aliases', () => {
    const parsed: unknown = YAML.parse('base: &b { x: 1 }\na: *b\nb: [*b, *b]');
    expect(() => assertAcyclic(parsed)).not.toThrow();
  });

  it('rejects a self-referencing alias instead of overflowing the stack', () => {
    const parsed: unknown = YAML.parse('c: &x [*x]');
    expect(() => assertAcyclic(parsed)).toThrow(/circular YAML alias/);
  });
});
