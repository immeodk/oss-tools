/**
 * Environment configuration types
 */

import type { AzureUuid } from './providers.js';
import type { BuildConfigurations } from './build.js';
import type { DeployConfigurations } from './deploy.js';

/**
 * Environment name pattern
 */
export type EnvironmentName = string;

/**
 * Environment-specific configuration
 */
export interface EnvironmentConfig {
  /**
   * Require --release flag for this environment
   * @default false
   */
  requiresRelease?: boolean;

  /**
   * Allow deployment from feature branches
   * @default false
   */
  allowFeatureBranchDeployment?: boolean;

  /**
   * Environment-specific provider configurations
   */
  providers?: {
    /**
     * Azure provider overrides for this environment
     */
    azure?: {
      /**
       * Azure AD tenant ID (inherits from root if not specified)
       * @pattern ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$
       */
      tenantId?: AzureUuid;

      /**
       * Azure subscription ID for this environment
       * @pattern ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$
       */
      subscriptionId?: AzureUuid;

      /**
       * Target resource group for this environment
       * @example "myapp-test-rg"
       */
      resourceGroup?: string;
    };
  };

  /**
   * Environment-specific build configuration overrides
   */
  build?: Partial<BuildConfigurations>;

  /**
   * Environment-specific deploy configuration overrides
   */
  deploy?: Partial<DeployConfigurations>;
}

/**
 * Environment-specific configurations and overrides
 */
export interface EnvironmentConfigurations {
  [environmentName: EnvironmentName]: EnvironmentConfig;
}
