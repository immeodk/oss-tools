/**
 * Build configuration types
 */

/**
 * Azure Container Registry name (alphanumeric only)
 */
export type AcrName = string;

/**
 * Docker image configuration for ACR builds
 */
export interface DockerImage {
  /**
   * Logical name for the image (optional, used for referencing)
   * @example "api"
   */
  name?: string;

  /**
   * ACR name override for this specific image
   * @pattern ^[a-zA-Z0-9]+$
   * @example "myregistry"
   */
  acrName?: AcrName;

  /**
   * Repository path inside ACR (required)
   * @example "myapp/api"
   */
  imageNamespace: string;

  /**
   * Path to Dockerfile (required)
   * @example "./Dockerfile"
   */
  dockerfilePath: string;

  /**
   * Docker build context path (defaults to dockerfile directory)
   * @example "src"
   */
  context?: string;
}

/**
 * Docker image configuration for local builds
 */
export interface DockerLocalImage {
  /**
   * Logical name for the image
   * @example "api"
   */
  name?: string;

  /**
   * Local image name and tag pattern
   * @example "myapp/api"
   */
  imageNamespace: string;

  /**
   * Path to Dockerfile
   * @example "./Dockerfile"
   */
  dockerfilePath: string;

  /**
   * Docker build context path
   * @example "src"
   */
  context?: string;
}

/**
 * Build configuration for Docker images with ACR push
 * @configSchema docker-acr
 * @category build
 */
export interface DockerAcrBuildConfig {
  /**
   * Mark this as the default build configuration
   * @default false
   */
  default?: boolean;

  /**
   * Azure Container Registry name (without .azurecr.io suffix)
   * Can be overridden per image.
   * @pattern ^[a-zA-Z0-9]+$
   * @example "myregistry"
   */
  acrName?: AcrName;

  /**
   * Array of Docker images to build
   * @minItems 1
   */
  images: DockerImage[];
}

/**
 * Build configuration for local Docker images (no registry push)
 * @configSchema docker
 * @category build
 */
export interface DockerBuildConfig {
  /**
   * Mark this as the default build configuration
   * @default false
   */
  default?: boolean;

  /**
   * Array of Docker images to build locally
   * @minItems 1
   */
  images: DockerLocalImage[];
}

/**
 * All available build configurations
 */
export interface BuildConfigurations {
  /**
   * Build Docker images and push to Azure Container Registry
   */
  'docker-acr'?: DockerAcrBuildConfig;

  /**
   * Build Docker images locally (no registry push)
   */
  docker?: DockerBuildConfig;

  /**
   * Custom build configurations
   */
  [key: string]:
    | {
        default?: boolean;
        [key: string]: unknown;
      }
    | DockerAcrBuildConfig
    | DockerBuildConfig
    | undefined;
}
