import { loadSharedConfiguration } from '../../lib/config/config.js';
import {
  createSpinner,
  verboseLog,
  showCompletionSummary,
  showHeader,
  formatDuration,
} from '../../lib/core/logging-utils.js';
import { validateGitState } from '../../lib/core/git-utils.js';
import { runSelf } from '../../lib/core/command-utils.js';
import { assertStepName, quoteForLog } from '../../lib/core/validation.js';
import { getDeploymentVersion } from '../../lib/core/release-utils.js';
import chalk from 'chalk';
import type { Command } from 'commander';
import type {
  ReleaseStrategy,
  WorkflowStep,
  ExtendedWorkflow,
  WorkflowDefinition,
} from '../../types/index.js';

interface WorkflowOptions {
  config?: string;
  release?: boolean;
  allowOutdated?: boolean;
  allowDirty?: boolean;
}

interface GlobalOptions {
  verbose?: boolean;
}

/**
 * Add workflows commands
 * @param program CLI root command
 */
export async function addWorkflowCommands(program: Command): Promise<void> {
  program
    .command('workflow')
    .description('Run workflow (build, deploy, trigger pipeline)')
    .argument('<name>', 'Workflow to run')
    .option(
      '-c, --config <path>',
      'Path to shared configuration (dotpipeline.yaml|yml). Defaults to CWD',
    )
    .option('-r, --release', 'Run as release build/deployment')
    .option('-o, --allow-outdated', 'Allow running from outdated commit')
    .option('-d, --allow-dirty', 'Allow running with unstaged or uncommitted changes')
    .action(async (workflowName: string, options: WorkflowOptions) => {
      const globalOpts = program.opts() as GlobalOptions;
      const isVerbose = globalOpts.verbose || false;
      const spinner = createSpinner({ message: null, isVerbose });
      const startTimeMs = Date.now();

      try {
        // Show header
        showHeader(`dotpipeline workflow - ${workflowName}`);
        // Load configuration
        const config = loadSharedConfiguration(options, isVerbose);
        if (!config.workflows) {
          throw new Error('No workflows defined in configuration');
        }

        // Workflow name is now required
        if (!workflowName) {
          throw new Error(
            'Workflow name is required. Available workflows: ' +
              Object.keys(config.workflows).join(', '),
          );
        }

        const workflow = config.workflows[workflowName] as WorkflowDefinition | undefined;
        if (!workflow) {
          throw new Error(`Workflow '${workflowName}' not found in configuration`);
        }

        console.log(chalk.blue(`🎯 Running workflow: ${quoteForLog(workflowName)}`));

        // Check for workflow-level release requirements
        const extendedWorkflow = workflow as ExtendedWorkflow;
        const workflowRequiresRelease = extendedWorkflow.requiresRelease || false;
        const workflowAllowsFeatureBranch = extendedWorkflow.allowFeatureBranchDeployment !== false;
        const isRelease = options.release || workflowRequiresRelease;
        // Mirrors deploy: branch-strategy releases run from the release branch,
        // which validateGitState verifies against origin instead.
        const requireMainBranch =
          config.releaseStrategy === 'branch' && isRelease
            ? false
            : isRelease || !workflowAllowsFeatureBranch;

        // Validate git state based on workflow requirements
        spinner.start('Validating git state for workflow');
        await validateGitState({
          allowOutdated: options.allowOutdated,
          isRelease: isRelease,
          allowDirty: options.allowDirty,
          requireMain: requireMainBranch,
          isVerbose,
          releaseStrategy: config.releaseStrategy as ReleaseStrategy | undefined,
          releaseBranchPattern: config.releaseBranchPattern,
        });
        spinner.succeed('Git state validated for workflow');

        // Determine deployment version for the workflow
        spinner.start('Determining deployment version');
        const deploymentVersion = await getDeploymentVersion({
          isRelease: isRelease,
          isDirty: options.allowDirty,
          isVerbose,
          releaseStrategy: config.releaseStrategy as ReleaseStrategy | undefined,
          releaseBranchPattern: config.releaseBranchPattern,
        });
        spinner.succeed(`Using deployment version: ${deploymentVersion}`);

        // Get the workflow steps
        const steps =
          extendedWorkflow.steps ||
          (Array.isArray(workflow)
            ? workflow
            : Object.values(workflow).filter(
                (step): step is WorkflowStep =>
                  typeof step === 'object' && step !== null && step !== true,
              ));

        const deployedEnvironments: string[] = [];

        // Execute each step in the workflow
        for (let i = 0; i < steps.length; i++) {
          const step = steps[i];
          if (!step) continue;

          if (step.build) {
            // Build step
            assertStepName(step.build, `workflow step ${i + 1} build`);
            console.log(chalk.blue(`\n▶ Step ${i + 1}/${steps.length}: Build [${step.build}]`));

            const buildArgs = ['build', step.build, '--skip-header'];
            if (step.push) buildArgs.push('--push');
            if (isRelease || step.release) buildArgs.push('--release');
            if (options.allowOutdated) buildArgs.push('--allow-outdated');
            if (options.allowDirty) buildArgs.push('--allow-dirty');
            if (step.skipIfExists) buildArgs.push('--skip-if-exists');
            if (isVerbose) buildArgs.push('--verbose');
            // Pass stable deployment version computed for the workflow
            if (deploymentVersion) buildArgs.push('--deployment-version', deploymentVersion);
            if (options.config) buildArgs.push('--config', options.config);

            await runSelf(buildArgs);
          } else if (step.deploy) {
            // Deploy step
            const environment = step.environment;
            if (!environment) {
              throw new Error(`Deploy step must specify an environment`);
            }
            assertStepName(step.deploy, `workflow step ${i + 1} deploy`);
            assertStepName(environment, `workflow step ${i + 1} environment`);

            console.log(
              chalk.blue(
                `\n▶ Step ${i + 1}/${steps.length}: Deploy [${step.deploy}] → ${environment}`,
              ),
            );

            const deployArgs = ['deploy', '-e', environment, step.deploy, '--skip-header'];
            if (isRelease || step.release) deployArgs.push('--release');
            if (options.allowOutdated) deployArgs.push('--allow-outdated');
            if (options.allowDirty) deployArgs.push('--allow-dirty');
            if (isVerbose) deployArgs.push('--verbose');
            // Pass stable deployment version computed for the workflow
            if (deploymentVersion) deployArgs.push('--deployment-version', deploymentVersion);
            if (options.config) deployArgs.push('--config', options.config);

            await runSelf(deployArgs);

            deployedEnvironments.push(environment);
          } else if (step.pipeline) {
            // Pipeline step - determine which platform will be used
            assertStepName(step.pipeline, `workflow step ${i + 1} pipeline`);
            let platformName: string = step.pipeline;
            if (step.pipeline === 'run') {
              // Find default platform
              for (const [key, pipelineConfig] of Object.entries(config.pipelines || {})) {
                if (
                  pipelineConfig &&
                  typeof pipelineConfig === 'object' &&
                  'default' in pipelineConfig &&
                  pipelineConfig.default === true
                ) {
                  platformName = key;
                  break;
                }
              }
            }
            console.log(
              chalk.blue(
                `\n▶ Step ${i + 1}/${steps.length}: Pipeline [${quoteForLog(platformName)}]`,
              ),
            );

            // Use explicit azdo command since we know it's the default platform
            const pipelineArgs = ['pipeline', 'azdo', step.pipeline, '--skip-header'];
            if (isVerbose) pipelineArgs.push('--verbose');
            if (options.config) pipelineArgs.push('--config', options.config);

            // Pass workflow validation flags to skip duplicate git checks
            pipelineArgs.push('--skip-git-validation'); // Workflow already validated
            if (options.allowDirty) pipelineArgs.push('--allow-dirty');
            if (options.allowOutdated) pipelineArgs.push('--allow-outdated');

            // Pass deployment information to pipeline
            verboseLog({
              message: `Workflow pipeline step - deployedEnvironments: [${deployedEnvironments.join(', ')}]`,
              isVerbose,
            });
            verboseLog({
              message: `Workflow pipeline step - deploymentVersion: ${deploymentVersion}`,
              isVerbose,
            });

            if (deployedEnvironments.length > 0) {
              pipelineArgs.push('--deployed-environments', deployedEnvironments.join(','));
            }
            if (deploymentVersion) {
              pipelineArgs.push('--deployment-version', deploymentVersion);
            }
            pipelineArgs.push('--triggered-by', 'workflow');
            pipelineArgs.push('--deployment-timestamp', new Date().toISOString());

            verboseLog({
              message: `Workflow pipeline step - constructed args: ${JSON.stringify(pipelineArgs)}`,
              isVerbose,
            });

            await runSelf(pipelineArgs);
          }
        }

        // Summary with blue title for workflow
        const details: Record<string, string> = {};
        try {
          const endMs = Date.now();
          const elapsedSec = Math.max(0, Math.round((endMs - startTimeMs) / 1000));
          details.duration = formatDuration(elapsedSec);
        } catch {}

        const title = `Workflow '${workflowName}' completed`;
        console.log(''); // Add line break before workflow completion
        showCompletionSummary({ title, details, titleColor: 'blue', icon: '✅' });
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        spinner?.fail(chalk.red(errorMessage));
        verboseLog({ message: 'Workflow error details', data: error, isVerbose });
        process.exit(1);
      }
    });
}
