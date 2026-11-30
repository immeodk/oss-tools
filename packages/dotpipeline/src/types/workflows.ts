/**
 * Workflow configuration types
 */

import type { CommandName } from './pipelines.js';

/**
 * Environment name pattern
 */
export type EnvironmentName = string;

/**
 * Individual workflow step
 */
export interface WorkflowStep {
  /**
   * Build subcommand to execute
   * @example "docker-acr"
   */
  build?: CommandName;

  /**
   * Push built images to registry (for build steps)
   * @default false
   */
  push?: boolean;

  /**
   * Skip build if image already exists in registry
   * @default false
   */
  skipIfExists?: boolean;

  /**
   * Use release versioning for this step
   * @default false
   */
  release?: boolean;

  /**
   * Deploy subcommand to execute
   * @example "bicep-docker"
   */
  deploy?: CommandName;

  /**
   * Target environment (required for deploy steps)
   * @example "test"
   */
  environment?: EnvironmentName;

  /**
   * Pipeline action to execute
   */
  pipeline?: 'run' | 'status' | 'list';
}

/**
 * Extended workflow configuration with metadata
 */
export interface ExtendedWorkflow {
  /**
   * Require --release flag for this workflow
   * @default false
   */
  requiresRelease?: boolean;

  /**
   * Allow execution from feature branches
   * @default true
   */
  allowFeatureBranchDeployment?: boolean;

  /**
   * Array of workflow steps to execute
   * @minItems 1
   */
  steps: WorkflowStep[];
}

/**
 * Workflow definition (legacy array format or extended object format)
 */
export type WorkflowDefinition = WorkflowStep[] | ExtendedWorkflow;

/**
 * Predefined workflows combining build, deploy, and pipeline steps
 */
export interface WorkflowConfigurations {
  [workflowName: string]: WorkflowDefinition;
}
