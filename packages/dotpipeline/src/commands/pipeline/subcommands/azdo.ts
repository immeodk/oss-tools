import chalk from 'chalk';
import {
  createSpinner,
  verboseLog,
  showCompletionSummary,
  formatDuration,
} from '../../../lib/core/logging-utils.js';
import { AzureDevOpsClient } from '../../../lib/azure/azure-devops-client.js';
import {
  assertEnvironmentList,
  assertImageTag,
  assertIsoTimestamp,
  assertTriggeredBy,
} from '../../../lib/core/validation.js';
import { getCurrentBranch } from '@immeodk/git-utils';
import type { Command } from 'commander';
import type { ResolvedConfig, AzureDevOpsPipeline } from '../../../types/index.js';

interface AzdoRunOptions {
  testOnly?: boolean;
  deployedEnvironments?: string;
  deploymentVersion?: string;
  triggeredBy?: string;
  deploymentTimestamp?: string;
}

// Options for the azdo parent command (none currently)
type AzdoOptions = Record<string, never>;

interface PipelineOptions {
  _resolvedConfig?: ResolvedConfig;
  _startTimeMs?: number;
  deployedEnvironments?: string;
  deploymentVersion?: string;
  triggeredBy?: string;
  deploymentTimestamp?: string;
  testOnly?: boolean;
}

interface GlobalOptions {
  verbose?: boolean;
}

export type PipelineParams = {
  deployedEnvironments?: string;
  deploymentVersion?: string;
  triggeredBy: string;
  deploymentTimestamp: string;
};

export interface PipelineParamInput {
  deployedEnvironments?: string | undefined;
  deploymentVersion?: string | undefined;
  triggeredBy?: string | undefined;
  deploymentTimestamp?: string | undefined;
}

/**
 * Build the `templateParameters` sent to Azure DevOps, validating every value.
 * Pipeline templates often expand these into scripts, so each one is held to
 * a strict format rather than forwarded as-is.
 */
export function buildPipelineParams(
  input: PipelineParamInput,
  now: Date = new Date(),
): PipelineParams {
  const params: PipelineParams = {
    triggeredBy: 'local',
    deploymentTimestamp: now.toISOString(),
  };

  const environments = input.deployedEnvironments?.trim();
  if (environments) {
    assertEnvironmentList(environments);
    params.deployedEnvironments = environments;
  }

  if (input.deploymentVersion && input.deploymentVersion !== 'none') {
    assertImageTag(input.deploymentVersion, '--deployment-version');
    params.deploymentVersion = input.deploymentVersion;
  }

  if (input.triggeredBy) {
    assertTriggeredBy(input.triggeredBy);
    params.triggeredBy = input.triggeredBy;
  }

  if (input.deploymentTimestamp) {
    assertIsoTimestamp(input.deploymentTimestamp);
    params.deploymentTimestamp = input.deploymentTimestamp;
  }

  return params;
}

/**
 * The run is requested on `refs/heads/<branch>`. A detached HEAD has no branch
 * (`git rev-parse --abbrev-ref HEAD` prints `HEAD`), so fail instead of
 * sending `refs/heads/HEAD`.
 */
export function assertTriggerableBranch(branch: string): void {
  if (branch === 'HEAD') {
    throw new Error(
      'Cannot trigger the pipeline from a detached HEAD: check out a branch first (the run is requested on refs/heads/<current branch>)',
    );
  }
}

/**
 * Pipeline subcommand: azdo
 * - Handles Azure DevOps pipeline operations
 * - Supports run, status, list actions
 */
export function addSubCommand(pipelineCommand: Command): void {
  const azdoCommand = pipelineCommand
    .command('azdo')
    .description('Azure DevOps pipeline operations')
    .action(async (_options: AzdoOptions, command: Command) => {
      // Default to 'run' if no action specified
      const parentOpts = command.parent?.opts() as PipelineOptions | undefined;

      // Find the 'run' subcommand and execute it directly
      const runCmd = command.commands.find((cmd) => cmd.name() === 'run');
      if (!runCmd) {
        throw new Error('Run subcommand not found in azdo command');
      }

      const args = ['azdo', 'run'];
      if (parentOpts?.deployedEnvironments)
        args.push('--deployed-environments', parentOpts.deployedEnvironments);
      if (parentOpts?.deploymentVersion)
        args.push('--deployment-version', parentOpts.deploymentVersion);
      if (parentOpts?.triggeredBy) args.push('--triggered-by', parentOpts.triggeredBy);
      if (parentOpts?.deploymentTimestamp)
        args.push('--deployment-timestamp', parentOpts.deploymentTimestamp);
      if (parentOpts?.testOnly) args.push('--test-only');
      // Note: --verbose is handled globally, not passed to subcommands

      // Parse the run subcommand directly to avoid infinite recursion
      await runCmd.parseAsync(args, { from: 'user' });
      return;
    });

  // Run subcommand
  azdoCommand
    .command('run')
    .description('Trigger Azure DevOps pipeline')
    .option('--test-only', 'Test pipeline triggering without actual execution')
    .option(
      '--deployed-environments <envs>',
      'Comma-separated list of already deployed environments',
    )
    .option('--deployment-version <version>', 'Deployment version to pass to pipeline')
    .option('--triggered-by <source>', 'Who triggered this (default: local)')
    .option('--deployment-timestamp <timestamp>', 'When deployment occurred')
    .action(async (options: AzdoRunOptions, command: Command) => {
      // const _azdoOpts = command.parent?.opts() as AzdoOptions | undefined;
      const pipelineOpts = command.parent?.parent?.opts() as PipelineOptions | undefined;
      const globalOpts = command.parent?.parent?.parent?.opts() as GlobalOptions | undefined;
      const isVerbose = globalOpts?.verbose || false;
      const spinner = createSpinner({ message: null, isVerbose });

      try {
        const config = pipelineOpts?._resolvedConfig;
        if (!config) {
          throw new Error('Configuration not loaded by parent command');
        }

        // Validate Azure DevOps configuration
        if (!config.pipelines?.azdo) {
          throw new Error(
            'Azure DevOps pipeline configuration missing. Add pipelines.azdo to your dotpipeline.yaml',
          );
        }

        const azdoConfig = config.pipelines.azdo as AzureDevOpsPipeline;
        if (!azdoConfig.organization || !azdoConfig.project || !azdoConfig.pipelineId) {
          throw new Error(
            'Azure DevOps pipeline configuration incomplete. Required: organization, project, pipelineId',
          );
        }

        // Get current branch for context
        let currentBranch = 'unknown';
        try {
          currentBranch = await getCurrentBranch({ verbose: isVerbose });
        } catch (error) {
          verboseLog({ message: 'Could not determine current branch', data: error, isVerbose });
        }
        assertTriggerableBranch(currentBranch);

        // Merge options from command and parent (parent options take precedence for workflow calls)
        const mergedOptions = { ...options, ...pipelineOpts };

        // Log option names only: parent options carry the whole resolved config
        // (_resolvedConfig), which must not be dumped into CI logs.
        verboseLog({
          message: 'Options received by azdo run command',
          data: Object.keys(mergedOptions).filter((key) => !key.startsWith('_')),
          isVerbose,
        });

        // Only non-empty values are included; each is validated.
        const pipelineParams = buildPipelineParams(mergedOptions);

        spinner.start('Triggering Azure DevOps pipeline');

        if (mergedOptions.testOnly) {
          console.log(chalk.yellow('🧪 Test mode - pipeline would be triggered with:'));
          console.log(chalk.dim(JSON.stringify(pipelineParams, null, 2)));
          console.log(chalk.green('✅ Test completed successfully'));
          return;
        }

        // Initialize Azure DevOps client and trigger pipeline
        const client = new AzureDevOpsClient(config, isVerbose);

        const pipelineRun = await client.triggerPipeline({
          pipelineId: azdoConfig.pipelineId.toString(),
          parameters: pipelineParams,
          sourceBranch: currentBranch,
        });

        spinner.stop();

        // Summary
        const details: Record<string, string> = {
          url: pipelineRun.url || 'N/A',
          pipelineId: azdoConfig.pipelineId.toString(),
          runId: pipelineRun.id.toString(),
          branch: currentBranch,
        };

        if (mergedOptions.deployedEnvironments) {
          details.environments = mergedOptions.deployedEnvironments;
        }
        if (mergedOptions.deploymentVersion && mergedOptions.deploymentVersion !== 'none') {
          details.version = mergedOptions.deploymentVersion;
        }

        try {
          const startTime = pipelineOpts?._startTimeMs;
          const endMs = Date.now();
          const startMs = startTime ?? endMs;
          const elapsedSec = Math.max(0, Math.round((endMs - startMs) / 1000));
          details.duration = formatDuration(elapsedSec);
        } catch {}

        const title = 'Pipeline triggered';
        showCompletionSummary({ title, details });
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        spinner?.fail(chalk.red(errorMessage));
        verboseLog({ message: 'Pipeline trigger error details', data: error, isVerbose });
        process.exit(1);
      }
    });

  // Status subcommand (placeholder for future implementation)
  azdoCommand
    .command('status')
    .description('Get Azure DevOps pipeline status')
    .action(async (_options: Record<string, never>, _command: Command) => {
      console.log(chalk.yellow('Pipeline status command not yet implemented'));
    });

  // List subcommand (placeholder for future implementation)
  azdoCommand
    .command('list')
    .description('List Azure DevOps pipelines')
    .action(async (_options: Record<string, never>, _command: Command) => {
      console.log(chalk.yellow('Pipeline list command not yet implemented'));
    });
}
