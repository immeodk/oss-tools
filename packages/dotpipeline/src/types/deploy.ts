/**
 * Deploy configuration types
 */

/**
 * Docker image parameter mapping for Bicep deployment
 */
export interface BicepDockerImage {
  /**
   * Bicep parameter name for the Docker image
   * @example "dockerImage"
   */
  parameterName: string;

  /**
   * Docker image repository (supports ${@...} interpolation)
   * Version tag appended automatically.
   * @example "${@build.docker-acr.acrName}.azurecr.io/${@build.docker-acr.images[0].imageNamespace}"
   */
  dockerImage: string;
}

/**
 * Application settings configuration for Bicep parameters
 */
export interface AppSettingsConfig {
  /**
   * Bicep parameter name for the flattened app settings object
   * @example "customAppSettings"
   */
  parameterName: string;

  /**
   * Path to environment-specific appsettings.json file
   * @example "src/ExampleApp.Api/appsettings.Test.json"
   */
  path?: string;

  /**
   * Base appsettings.json file to merge with environment-specific settings
   * @example "src/ExampleApp.Api/appsettings.json"
   */
  rootAppSettingsFile?: string;
}

/**
 * Bicep template deployment configuration
 */
export interface BicepTemplate {
  /**
   * Path to Bicep template file (required when using .json parameters)
   * @example "./deploy/main.bicep"
   */
  path?: string;

  /**
   * Bicep parameters file (.bicepparam for direct use, .json requires path)
   * @example "iac/parameters-test.bicepparam"
   */
  parameters?: string;

  /**
   * Docker image parameter mappings for Bicep deployment (required)
   * @minItems 1
   */
  images?: BicepDockerImage[];

  /**
   * Application settings configuration for Bicep parameters
   */
  appSettings?: AppSettingsConfig[];
}

/**
 * Deploy configuration using Bicep templates with Docker images
 * @configSchema bicep-docker
 * @category deploy
 */
export interface BicepDockerDeployConfig {
  /**
   * Mark this as the default deploy configuration
   * @default false
   */
  default?: boolean;

  /**
   * Bicep template deployment configuration
   */
  bicepTemplate?: BicepTemplate;
}

/**
 * Docker container for local deployment
 */
export interface DockerLocalContainer {
  /**
   * Name for the local Docker container
   * @example "myapp-api"
   */
  containerName: string;

  /**
   * Image repository:tag pattern (deployment version appended automatically)
   * @example "myapp/api"
   */
  imageNamespace: string;

  /**
   * Host port to map to container port 8080
   * @minimum 1
   * @maximum 65535
   * @example 3000
   */
  port: number;
}

/**
 * Deploy configuration for local Docker containers
 * @configSchema docker-local
 * @category deploy
 */
export interface DockerLocalDeployConfig {
  /**
   * Mark this as the default deploy configuration
   * @default false
   */
  default?: boolean;

  /**
   * Local Docker container deployment configuration
   * @minItems 1
   */
  images: DockerLocalContainer[];
}

/**
 * All available deploy configurations
 */
export interface DeployConfigurations {
  /**
   * Deploy using Bicep templates with pre-built Docker images
   */
  'bicep-docker'?: BicepDockerDeployConfig;

  /**
   * Deploy by running Docker containers locally
   */
  'docker-local'?: DockerLocalDeployConfig;

  /**
   * Custom deploy configurations
   */
  [key: string]:
    | {
        default?: boolean;
        [key: string]: unknown;
      }
    | BicepDockerDeployConfig
    | DockerLocalDeployConfig
    | undefined;
}
