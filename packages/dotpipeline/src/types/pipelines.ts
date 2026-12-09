/**
 * Pipeline configuration types
 */

import type { AzureUuid } from './providers.js';

/**
 * Command name pattern (alphanumeric with hyphens)
 */
export type CommandName = string;

/**
 * Azure DevOps pipeline configuration
 */
export interface AzureDevOpsPipeline {
  /**
   * Mark as default pipeline platform
   * @default false
   */
  default?: boolean;

  /**
   * Azure DevOps organization name
   * @example "contoso"
   */
  organization: string;

  /**
   * Azure DevOps project name
   * @example "MyProject"
   */
  project: string;

  /**
   * Azure AD tenant ID for Azure DevOps authentication
   * @pattern ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$
   */
  tenantId: AzureUuid;

  /**
   * Azure DevOps pipeline definition ID
   * @example 42
   */
  pipelineId: number;
}

/**
 * CI/CD pipeline platform configurations
 */
export interface PipelineConfigurations {
  /**
   * Azure DevOps pipeline configuration
   */
  azdo?: AzureDevOpsPipeline;

  /**
   * Custom pipeline platform configurations
   */
  [key: string]:
    | {
        default?: boolean;
        [key: string]: unknown;
      }
    | AzureDevOpsPipeline
    | undefined;
}
