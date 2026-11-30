/**
 * Main configuration types - re-exports all type modules
 */

// Provider types
export type { AzureUuid, AzureProvider, Providers } from './providers.js';

// Build types
export type {
  AcrName,
  DockerImage,
  DockerLocalImage,
  DockerAcrBuildConfig,
  DockerBuildConfig,
  BuildConfigurations,
} from './build.js';

// Deploy types
export type {
  BicepDockerImage,
  AppSettingsConfig,
  BicepTemplate,
  BicepDockerDeployConfig,
  DockerLocalContainer,
  DockerLocalDeployConfig,
  DeployConfigurations,
} from './deploy.js';

// Pipeline types
export type { CommandName, AzureDevOpsPipeline, PipelineConfigurations } from './pipelines.js';

// Workflow types
export type {
  EnvironmentName,
  WorkflowStep,
  ExtendedWorkflow,
  WorkflowDefinition,
  WorkflowConfigurations,
} from './workflows.js';

// Environment types
export type { EnvironmentConfig, EnvironmentConfigurations } from './environments.js';

// Spinner interface
export type { Spinner } from './spinner.js';

// Configuration utilities
export { loadSharedConfiguration } from '../lib/config/config.js';

// Azure utilities
export { validateAzureLogin, resolveAzureSubscription } from '../lib/azure/azure-utils.js';
export { loadAppSettings, loadMergedAppSettings } from '../lib/azure/app-settings.js';
export type { AppSetting } from '../lib/azure/app-settings.js';
export { pushDockerImageToAcr } from '../lib/azure/docker-utils.js';
export type { PushDockerImageToAcrOptions } from '../lib/azure/docker-utils.js';

// Logging utilities (includes display/formatting functions)
export {
  verboseLog,
  createSpinner,
  showCompletionSummary,
  showHeader,
  displayConfigOverrides,
  formatDuration,
} from '../lib/core/logging-utils.js';
export type {
  VerboseLogOptions,
  CreateSpinnerOptions,
  MockSpinner,
  ShowCompletionSummaryOptions,
  DisplayConfigOverridesOptions,
} from '../lib/core/logging-utils.js';

// Core utilities - organized by purpose
export { executeCommand } from '../lib/core/command-utils.js';
export type { ExecuteCommandOptions } from '../lib/core/command-utils.js';

export { validateGitState } from '../lib/core/git-utils.js';
export type { ValidateGitStateOptions } from '../lib/core/git-utils.js';

export {
  generateDeploymentName,
  validateReleaseFlags,
  getDeploymentVersion,
} from '../lib/core/release-utils.js';
export type { GetDeploymentVersionOptions } from '../lib/core/release-utils.js';

// Main configuration interfaces
import type { Providers } from './providers.js';
import type { BuildConfigurations } from './build.js';
import type { DeployConfigurations } from './deploy.js';
import type { PipelineConfigurations } from './pipelines.js';
import type { WorkflowConfigurations } from './workflows.js';
import type { EnvironmentConfigurations } from './environments.js';

/**
 * Release strategy for version determination
 */
export type ReleaseStrategy = 'tag' | 'branch';

/**
 * Root dotpipeline configuration
 * @rootSchema
 */
export interface DotPipelineConfig {
  /**
   * Minimum dotpipeline tool version required for this configuration
   * @example "1.5.0"
   */
  minToolVersion?: string;

  /**
   * Cloud provider configurations
   */
  providers?: Providers;

  /**
   * Strategy for determining release versions
   * @default "tag"
   */
  releaseStrategy?: ReleaseStrategy;

  /**
   * Pattern for branch-based releases (used when releaseStrategy=branch)
   * @example "release/{version}"
   */
  releaseBranchPattern?: string;

  /**
   * CI/CD pipeline platform configurations
   */
  pipelines?: PipelineConfigurations;

  /**
   * Predefined workflows combining build, deploy, and pipeline steps
   */
  workflows?: WorkflowConfigurations;

  /**
   * Build configurations
   */
  build?: BuildConfigurations;

  /**
   * Deploy configurations
   */
  deploy?: DeployConfigurations;

  /**
   * Environment-specific configurations and overrides
   */
  environments?: EnvironmentConfigurations;
}

/**
 * Resolved configuration after environment merging
 */
export interface ResolvedConfig extends DotPipelineConfig {
  /**
   * Current environment name (if specified)
   */
  _environment?: string;

  /**
   * Merged providers configuration
   */
  providers: Providers;

  /**
   * Legacy property: whether this configuration requires a release build
   * @deprecated Use environment-specific configuration instead
   */
  requiresRelease?: boolean;

  /**
   * Legacy property: whether feature branch deployment is allowed
   * @deprecated Use environment-specific configuration instead
   */
  allowFeatureBranchDeployment?: boolean;

  /**
   * Non-enumerable resolved environment name
   */
  _resolvedEnvName?: string;
}

/**
 * Schema generation metadata
 */
export interface SchemaMetadata {
  configSchemas: Record<
    string,
    {
      category: 'build' | 'deploy' | 'pipeline';
      interface: string;
      description: string;
    }
  >;

  rootSchema: {
    interface: 'DotPipelineConfig';
    description: string;
  };
}
