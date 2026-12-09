import { verboseLog } from '../core/logging-utils.js';
import { executeCommand } from '../core/command-utils.js';
import type { Spinner } from '../../types/index.js';
import { assertAcrName, assertNotOption } from '../core/validation.js';

export interface PushDockerImageToAcrOptions {
  acrName: string;
  imageName: string;
  spinner: Spinner;
  isVerbose?: boolean;
  /** Passed as --subscription to `az acr login` (see resolveAzureSubscription). */
  subscriptionId?: string | undefined;
}

/**
 * Log in to Azure Container Registry and push a Docker image.
 */
export const pushDockerImageToAcr = async ({
  acrName,
  imageName,
  spinner,
  isVerbose = false,
  subscriptionId,
}: PushDockerImageToAcrOptions): Promise<void> => {
  if (!acrName) throw new Error('ACR name is required to push image');
  if (!imageName) throw new Error('Image name is required to push image');
  assertAcrName(acrName);
  assertNotOption(imageName, 'image name');

  spinner.start('Pushing image to ACR');

  // Login to ACR
  await executeCommand({
    command: 'az',
    args: [
      'acr',
      'login',
      '--name',
      acrName,
      ...(subscriptionId ? ['--subscription', subscriptionId] : []),
    ],
    isVerbose,
  });

  // Push image
  await executeCommand({ command: 'docker', args: ['push', imageName], isVerbose });

  spinner.succeed('Image pushed to ACR');

  // Best-effort local cleanup to avoid piling up images (silent)
  try {
    await executeCommand({ command: 'docker', args: ['image', 'rm', imageName], isVerbose });
  } catch (cleanupError) {
    const errorMessage =
      cleanupError instanceof Error ? cleanupError.message : String(cleanupError);
    verboseLog({ message: `Cleanup warning: ${errorMessage}`, isVerbose });
  }
};
