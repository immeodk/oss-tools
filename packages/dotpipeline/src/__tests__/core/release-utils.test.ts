import { describe, it, expect } from 'vitest';
import { generateDeploymentName } from '../../lib/core/release-utils.js';

describe('generateDeploymentName', () => {
  it('should generate a name ≤ 64 chars for normal inputs', () => {
    const name = generateDeploymentName('1.2.3', 'test', true);
    expect(name.length).toBeLessThanOrEqual(64);
    expect(name.startsWith('dp-')).toBe(true);
  });

  it('should truncate very long versions to keep name ≤ 64 chars', () => {
    const longVersion = 'v' + 'x'.repeat(200);
    const name = generateDeploymentName(longVersion, 'flags', true);
    expect(name.length).toBeLessThanOrEqual(64);
    expect(name.startsWith('dp-')).toBe(true);
  });

  it('should preserve trailing commit hash when truncating, if present', () => {
    const commitHash = '.abcdef1';
    const longWithHash = 'version-' + 'y'.repeat(150) + commitHash;
    const name = generateDeploymentName(longWithHash, 'x', true);
    expect(name.length).toBeLessThanOrEqual(64);
    expect(name).toContain(commitHash);
  });
});
