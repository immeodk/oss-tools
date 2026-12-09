/**
 * Pushing an image to Azure Container Registry, with the command runner mocked
 * (no real az or docker).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { executeCommand } from '../../lib/core/command-utils.js';
import { pushDockerImageToAcr } from '../../lib/azure/docker-utils.js';

vi.mock('../../lib/core/command-utils.js', () => ({ executeCommand: vi.fn() }));
vi.mock('../../lib/core/logging-utils.js', () => ({ verboseLog: vi.fn() }));

const spinner = () => ({ start: vi.fn(), succeed: vi.fn(), fail: vi.fn(), warn: vi.fn() }) as any;
const IMAGE = 'myregistry.azurecr.io/team/app:1.2.3';
const calls = () => vi.mocked(executeCommand).mock.calls.map(([o]) => [o.command, ...o.args]);

describe('pushDockerImageToAcr', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(executeCommand).mockResolvedValue('');
  });

  it('logs in to the registry, pushes, then removes the local image', async () => {
    const s = spinner();

    await pushDockerImageToAcr({ acrName: 'myregistry', imageName: IMAGE, spinner: s });

    expect(calls()).toEqual([
      ['az', 'acr', 'login', '--name', 'myregistry'],
      ['docker', 'push', IMAGE],
      ['docker', 'image', 'rm', IMAGE],
    ]);
    expect(s.succeed).toHaveBeenCalledWith('Image pushed to ACR');
  });

  it('targets the resolved subscription when logging in', async () => {
    await pushDockerImageToAcr({
      acrName: 'myregistry',
      imageName: IMAGE,
      spinner: spinner(),
      subscriptionId: '00000000-0000-0000-0000-000000000001',
    });

    expect(calls()[0]).toEqual([
      'az',
      'acr',
      'login',
      '--name',
      'myregistry',
      '--subscription',
      '00000000-0000-0000-0000-000000000001',
    ]);
  });

  it('treats a failed local cleanup as a warning, not a failed push', async () => {
    vi.mocked(executeCommand)
      .mockResolvedValueOnce('')
      .mockResolvedValueOnce('')
      .mockRejectedValueOnce(new Error('image is in use'));

    await expect(
      pushDockerImageToAcr({ acrName: 'myregistry', imageName: IMAGE, spinner: spinner() }),
    ).resolves.toBeUndefined();
  });

  it('fails the push when docker push fails', async () => {
    vi.mocked(executeCommand)
      .mockResolvedValueOnce('')
      .mockRejectedValueOnce(new Error('denied: requested access to the resource is denied'));

    await expect(
      pushDockerImageToAcr({ acrName: 'myregistry', imageName: IMAGE, spinner: spinner() }),
    ).rejects.toThrow(/denied/);
    expect(calls()).toHaveLength(2); // no cleanup after a failed push
  });

  it.each([
    [{ acrName: '', imageName: IMAGE }, /ACR name is required/],
    [{ acrName: 'myregistry', imageName: '' }, /Image name is required/],
    [{ acrName: '-bad', imageName: IMAGE }, /Invalid acrName/],
    [{ acrName: 'myregistry', imageName: '--privileged' }, /Invalid image name/],
  ])('rejects invalid input %j before running anything', async (input, error) => {
    await expect(pushDockerImageToAcr({ ...input, spinner: spinner() })).rejects.toThrow(error);
    expect(executeCommand).not.toHaveBeenCalled();
  });
});
