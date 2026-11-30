/**
 * Unit tests for the Azure DevOps templateParameters built by `pipeline azdo run`
 */

import { describe, it, expect } from 'vitest';
import {
  assertTriggerableBranch,
  buildPipelineParams,
} from '../../commands/pipeline/subcommands/azdo.js';

const NOW = new Date('2026-01-31T12:00:00.000Z');

describe('buildPipelineParams', () => {
  it('defaults triggeredBy to local and the timestamp to now', () => {
    expect(buildPipelineParams({}, NOW)).toEqual({
      triggeredBy: 'local',
      deploymentTimestamp: '2026-01-31T12:00:00.000Z',
    });
  });

  it('forwards valid values', () => {
    expect(
      buildPipelineParams(
        {
          deployedEnvironments: 'dev,test',
          deploymentVersion: '1.2.3-beta.1',
          triggeredBy: 'workflow',
          deploymentTimestamp: '2026-01-30T08:00:00Z',
        },
        NOW,
      ),
    ).toEqual({
      deployedEnvironments: 'dev,test',
      deploymentVersion: '1.2.3-beta.1',
      triggeredBy: 'workflow',
      deploymentTimestamp: '2026-01-30T08:00:00Z',
    });
  });

  it('omits an empty environment list and a "none" version, and passes "none" through', () => {
    expect(
      buildPipelineParams(
        {
          deployedEnvironments: '  ',
          deploymentVersion: 'none',
          triggeredBy: 'none',
          deploymentTimestamp: 'none',
        },
        NOW,
      ),
    ).toEqual({ triggeredBy: 'none', deploymentTimestamp: 'none' });
  });

  it.each([
    [{ deploymentVersion: '1.0.0; curl evil' }, /Invalid --deployment-version/],
    [{ deploymentVersion: '$(whoami)' }, /Invalid --deployment-version/],
    [{ deployedEnvironments: 'dev,$(whoami)' }, /Invalid --deployed-environments/],
    [{ deployedEnvironments: 'dev; rm -rf /' }, /Invalid --deployed-environments/],
    [{ triggeredBy: '`id`' }, /Invalid --triggered-by/],
    [{ triggeredBy: 'x'.repeat(101) }, /Invalid --triggered-by/],
    [{ deploymentTimestamp: 'yesterday' }, /Invalid --deployment-timestamp/],
    [{ deploymentTimestamp: '2026-01-31T12:00:00Z && echo' }, /Invalid --deployment-timestamp/],
  ])('rejects %j', (input, message) => {
    expect(() => buildPipelineParams(input, NOW)).toThrow(message);
  });
});

describe('assertTriggerableBranch', () => {
  it.each(['main', 'feature/x', 'unknown'])('accepts %s', (branch) => {
    expect(() => assertTriggerableBranch(branch)).not.toThrow();
  });

  it('rejects a detached HEAD', () => {
    expect(() => assertTriggerableBranch('HEAD')).toThrow(/detached HEAD/);
  });
});
