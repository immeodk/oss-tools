/**
 * Provider configuration types
 */

/**
 * UUID pattern for Azure resource identifiers
 */
export type AzureUuid = string;

/**
 * Azure provider configuration
 */
export interface AzureProvider {
  /**
   * Azure AD tenant ID for authentication and validation
   * @pattern ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$
   * @example "00000000-0000-0000-0000-000000000000"
   */
  tenantId: AzureUuid;

  /**
   * Azure subscription ID to switch to before operations
   * @pattern ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$
   * @example "00000000-0000-0000-0000-000000000000"
   */
  subscriptionId?: AzureUuid;

  /**
   * Target resource group for deployments (usually set per environment)
   * @example "myapp-test-rg"
   */
  resourceGroup?: string;
}

/**
 * Cloud provider configurations
 */
export interface Providers {
  /**
   * Azure provider configuration
   */
  azure?: AzureProvider;
}
