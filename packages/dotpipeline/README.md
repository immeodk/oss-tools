# dotpipeline

Build, deploy, and manage your Azure applications from your local machine. Skip the pipeline queue, iterate faster.

This package (`@immeodk/dotpipeline`) is published from the [oss-tools](../../README.md) workspace, alongside `@immeodk/pr-signoff`, `@immeodk/git-utils` and `@immeodk/schema-tools`.

## The Problem

You need to test a deployment. You create a PR, wait for the pipeline queue, wait for the build, discover an issue, fix it, wait again. Your local machine sits idle while you wait for shared build agents.

Meanwhile, you have Docker, Azure CLI, and all the tools you need right there. Your laptop is probably faster than the build agents anyway.

## The Solution

dotpipeline brings pipeline operations to your development workflow:

- **Build and push** Docker images to Azure Container Registry
- **Deploy** to Azure environments directly from your branch
- **Skip redundant builds** automatically using intelligent checking
- **Version automatically** using git tags and branch names
- **Feature branch deployments** for faster iteration
- **Simplified commands** with default subcommand support

```bash
# Instead of: commit, push, wait for pipeline, discover issue, repeat
# You do: iterate locally, then deploy when ready
dotpipeline build --push --skip-if-exists  # Build intelligently using defaults
dotpipeline deploy -e test                 # Deploy to test environment using defaults
dotpipeline status -e test azure           # Check deployment status
```

Your development loop becomes: code → test locally → deploy → verify. No waiting.

## When This Makes Sense

dotpipeline works best when:

- You want faster feedback loops during development
- You have Docker and Azure CLI set up locally
- Your team trusts local builds for non-production environments
- Build agent queues are slowing down your development
- You want to test deployments from feature branches

It's perfect for development and staging environments. Production deployments might still benefit from centralized pipelines for audit trails and security.

## Table of Contents

- [The Problem](#the-problem)
- [The Solution](#the-solution)
- [When This Makes Sense](#when-this-makes-sense)
- [How to Use It](#how-to-use-it)
  - [Basic Workflow](#basic-workflow)
- [Installation](#installation)
- [Commands](#commands)
  - [build](#build)
  - [deploy](#deploy)
  - [workflow](#workflow)
  - [pipeline](#pipeline)
  - [status](#status)
  - [tag](#tag)
  - [schema](#schema)
- [IDE Support & Schema Configuration](#ide-support--schema-configuration)
- [Authentication](#authentication)
- [Advanced Configuration](#advanced-configuration)
  - [Configuration File Structure](#configuration-file-structure)
  - [Configuration Reference](#configuration-reference)
  - [Release strategy](#release-strategy)
  - [Dynamic value interpolation](#dynamic-value-interpolation)
  - [Feature Branch Support](#feature-branch-support)
  - [Azure Subscription Management](#azure-subscription-management)
- [Requirements](#requirements)
- [Development](#development)

## How to Use It

### Basic Workflow

1. **Enable IntelliSense** (optional but recommended):

```bash
# Install schema for VS Code (default)
dotpipeline schema install --global

# Install for Cursor
dotpipeline schema install --global --editor cursor

# Install for all editors
dotpipeline schema install --global --all-editors

# Check schema status anytime
dotpipeline schema info
```

2. **Configure your project** - Create `dotpipeline.yaml` with full IntelliSense support:

```yaml
providers:
  azure:
    tenantId: your-tenant-id
    subscriptionId: your-subscription-id

build:
  docker-acr:
    default: true
    acrName: myregistry
    imageNamespace: myapp/api
    dockerfilePath: ./Dockerfile

deploy:
  bicep-docker:
    default: true
    bicepTemplate:
      path: ./deploy/main.bicep

environments:
  test:
    allowFeatureBranchDeployment: true
    providers:
      azure:
        resourceGroup: myapp-test-rg
```

3. **Build and test locally**:

```bash
dotpipeline build --push
# Builds image using default subcommand, pushes to ACR
```

4. **Deploy to test environment**:

```bash
dotpipeline deploy -e test
# Deploys your infrastructure and app using default subcommand
```

5. **Check status**:

```bash
dotpipeline status -e test azure
# Shows deployment status and version
```

That's it. You're deploying from your machine, testing immediately, iterating faster.

## Installation

```bash
# Install globally
npm install -g @immeodk/dotpipeline

# Or run directly without installation
npx @immeodk/dotpipeline --help
```

Verify:

```bash
dotpipeline --version
dotpipeline --help
```

**Uninstall:**

```bash
npm uninstall -g @immeodk/dotpipeline
```

## Commands

### build

Build your application and optionally push to registry.

```bash
# Build Docker image locally (uses default subcommand)
dotpipeline build

# Build and push to Azure Container Registry
dotpipeline build --push

# Skip if image already exists in ACR
dotpipeline build --push --skip-if-exists

# Release build (requires git tag)
dotpipeline build --release --push

# Explicit subcommand (when you have multiple build configurations)
dotpipeline build docker-acr --push
```

#### Default Subcommands

You can mark a subcommand as default using `default: true` in your configuration:

```yaml
build:
  docker-acr:
    default: true
    acrName: myregistry
    # ... rest of config
```

With a default configured, `dotpipeline build --push` is equivalent to `dotpipeline build docker-acr --push`.

### deploy

Deploy to your Azure environment.

```bash
# Deploy to test environment (uses default subcommand)
dotpipeline deploy -e test

# Deploy to production
dotpipeline deploy -e prod

# Release deployment to production
dotpipeline deploy -e prod --release

# Explicit subcommand (when you have multiple deploy configurations)
dotpipeline deploy -e test bicep-docker
```

#### Default Subcommands

Similar to build, you can configure default deploy subcommands:

```yaml
deploy:
  bicep-docker:
    default: true
    bicepTemplate:
      path: ./deploy/main.bicep
```

### workflow

Run predefined workflows that combine build and deploy steps.

```bash
# Run test workflow
dotpipeline workflow test

# Run release workflow
dotpipeline workflow release

# Run workflow with custom options
dotpipeline workflow test --release
```

#### Workflow Configuration

Define workflows in your configuration file:

```yaml
workflows:
  test:
    - build: docker-acr
      push: true
      skipIfExists: true
    - deploy: bicep-docker
      environment: test

  release:
    - build: docker-acr
      push: true
      skipIfExists: true
    - deploy: bicep-docker
      environment: test
    - pipeline: run
```

### pipeline

Trigger CI/CD pipelines and check their status.

```bash
# Trigger pipeline (uses default platform)
dotpipeline pipeline run

# Trigger specific platform pipeline
dotpipeline pipeline azdo run

# Test pipeline trigger without execution
dotpipeline pipeline run --test-only

# Trigger pipeline with deployed environments
dotpipeline pipeline run --deployed-environments "dev,test"

# Check pipeline status (placeholder)
dotpipeline pipeline status

# List available pipelines (placeholder)
dotpipeline pipeline list
```

#### Pipeline Configuration

Configure pipeline platforms in your configuration file:

```yaml
pipelines:
  azdo:
    default: true
    organization: your-org
    project: your-project
    tenantId: your-tenant-id
    pipelineId: 123
  # Future platforms:
  # github:
  #   owner: your-org
  #   repo: your-repo
  #   workflow: deploy.yml
```

#### Pipeline Integration

The pipeline command enables shift-left deployment workflows:

1. **Deploy locally** to test environment using dotpipeline
2. **Trigger pipeline** as a separate step to continue the process
3. **Pipeline intelligently handles** already-deployed environments
4. **Maintain audit trail** in Azure DevOps for compliance

The pipeline receives deployment status and will log that environments were already deployed locally rather than re-deploying.

### Build Optimization

Build commands support intelligent skipping to avoid unnecessary rebuilds.

```bash
# Always build (default behavior)
dotpipeline build --push

# Skip if image already exists in ACR (recommended for pipelines)
dotpipeline build --push --skip-if-exists

# Note: Dirty builds (with local changes) always build regardless of --skip-if-exists
```

### status

See what's currently deployed.

```bash
# Show deployment status
dotpipeline status -e test azure

# With verbose output
dotpipeline --verbose status -e test azure
```

### tag

Create version tags for releases.

```bash
# Create and push version tag
dotpipeline tag 1.2.0

# With custom message
dotpipeline tag 1.2.0 --message "Major release with new features"
```

### schema

Manage JSON schema for YAML IntelliSense support in VS Code, Cursor, and JetBrains Rider.

```bash
# Install schema for intellisense
dotpipeline schema install [--global] [--editor <editor>] [--all-editors]

# Check installation status for all editors
dotpipeline schema info

# Update existing schema installations
dotpipeline schema update [--global] [--editor <editor>] [--all-editors]

# Remove schema configuration
dotpipeline schema uninstall [--global] [--editor <editor>] [--all-editors]
```

**Supported editors:** `vscode`, `cursor`, `rider`

**Features:**

- Auto-generated from TypeScript definitions (always up-to-date)
- Provides IntelliSense, validation, and documentation in your editor
- Bundled with the tool (no internet required)
- Multi-editor support with proper Windows/macOS/Linux paths

For detailed setup instructions, see [IDE Support & Schema Configuration](#ide-support--schema-configuration).

## IDE Support & Schema Configuration

dotpipeline provides JSON Schema for intelligent autocomplete, validation, and documentation in YAML configuration files. This works with VS Code, Cursor, and JetBrains Rider.

### Quick Setup

**For VS Code or Cursor users:**

1. Install the "YAML Language Support by Red Hat" extension
2. Run the schema installation:

```bash
# Install for VS Code (default)
dotpipeline schema install --global

# Install for Cursor
dotpipeline schema install --global --editor cursor

# Install for all editors
dotpipeline schema install --global --all-editors
```

**For JetBrains Rider users:**

1. Run: `dotpipeline schema install --global --editor rider`
2. In Rider: File > Settings > Languages & Frameworks > Schemas and DTDs > JSON Schema Mappings
3. Click "+" to add new mapping
4. Set schema file path and file patterns as instructed

### Schema Commands

```bash
# Install schema for intellisense
dotpipeline schema install [--global] [--editor <editor>] [--all-editors]

# Check installation status for all editors
dotpipeline schema info

# Update existing schema installations
dotpipeline schema update [--global] [--editor <editor>] [--all-editors]

# Remove schema configuration
dotpipeline schema uninstall [--global] [--editor <editor>] [--all-editors]
```

**Supported editors:** `vscode`, `cursor`, `rider`

### What You Get

With schema installed, editing `dotpipeline.yaml` files provides:

- **Autocomplete** for configuration properties
- **Validation** with error highlighting for invalid values
- **Documentation** on hover for each configuration option
- **Type safety** ensuring correct YAML structure

## Authentication

Uses Azure CLI for authentication. You'll be prompted to login if needed. The tool handles tenant switching and subscription management automatically based on your configuration.

## Advanced Configuration

### Configuration File Structure

Define everything in a single shared configuration file in the repo root: `dotpipeline.yaml` (recommended) or `dotpipeline.yml`. Use named objects instead of arrays and place environment-specific overrides under `environments`.

Example:

```yaml
providers:
  azure:
    tenantId: <tenant-id>
    subscriptionId: <subscription-id>

# Pipeline configurations
pipelines:
  azdo:
    default: true
    organization: <org-name>
    project: <project-name>
    tenantId: <tenant-id>
    pipelineId: <pipeline-definition-id>

# Workflows for combining build and deploy steps
workflows:
  test:
    - build: docker-acr
      push: true
      skipIfExists: true
    - deploy: bicep-docker
      environment: test

  release:
    - build: docker-acr
      push: true
      skipIfExists: true
    - deploy: bicep-docker
      environment: test
    - pipeline: run

build:
  docker-acr:
    default: true
    acrName: <acr-name>
    images:
      - name: app
        imageNamespace: capabilities/cms/app
        dockerfilePath: cms/app/Dockerfile
        context: cms/app

deploy:
  bicep-docker:
    default: true
    bicepTemplate:
      path: cms/iac/main.bicep
      images:
        - parameterName: dockerImage
          dockerImage: '${@build.docker-acr.acrName}.azurecr.io/${@build.docker-acr.images[0].imageNamespace}'
      appSettings:
        - parameterName: customAppSettings
          rootAppSettingsFile: cms/appsettings.json

environments:
  test:
    requiresRelease: false
    allowFeatureBranchDeployment: true
    providers:
      azure:
        resourceGroup: my-rg-test
    deploy:
      bicep-docker:
        bicepTemplate:
          parameters: cms/iac/parameters.Test.bicepparam
          appSettings:
            - parameterName: customAppSettings
              path: cms/appsettings.Test.json
```

### Release strategy

Control how release versions are selected with the following settings (optional):

```yaml
# Default is tag-based releases
releaseStrategy: tag # 'tag' | 'branch'
releaseBranchPattern: release/{version} # Only used when strategy = 'branch'
```

-- **tag** (default): `--release` requires a valid semver git tag on HEAD (e.g., 1.2.3).
-- **branch**: `--release` derives the version from the current branch name using `releaseBranchPattern`.

- Supports patterns with `{version}` (e.g., `release/{version}` → `2.0.1.abc1234`).
- Supports fixed branch names without `{version}` (e.g., `release` → `release.abc1234`).
- The current commit must exist on the matching remote branch (origin/<branch>).

### Dynamic value interpolation

You can reference other values from within the configuration using `${@...}` placeholders. Paths support dot notation and array indices using `[n]`.

Example:

```yaml
build:
  docker-acr:
    default: true
    acrName: myacr
    images:
      - name: api
        imageNamespace: services/api
        dockerfilePath: ./Dockerfile

deploy:
  bicep-docker:
    default: true
    bicepTemplate:
      path: ./deploy/main.bicep
      images:
        - parameterName: dockerImage
          dockerImage: '${@build.docker-acr.acrName}.azurecr.io/${@build.docker-acr.images[0].imageNamespace}'
```

### Feature Branch Support

Enable feature branch deployments by setting `allowFeatureBranchDeployment: true`:

```yaml
environments:
  test:
    allowFeatureBranchDeployment: true
    providers:
      azure:
        resourceGroup: myapp-test-rg
```

The tool automatically generates versions:

- Main branch: `1.3.0-beta.abc123`
- Feature branch: `1.3.0-user-auth.abc123` (branch name sanitized)
- Release: `1.2.0` (from git tags)

### Azure Subscription Management

Configure `subscriptionId` for automatic subscription switching:

```yaml
providers:
  azure:
    tenantId: your-tenant-id
    subscriptionId: your-subscription-id
```

### Configuration Reference

#### providers

| Key                              | Type   | Location                  | Required      | Description                                  |
| -------------------------------- | ------ | ------------------------- | ------------- | -------------------------------------------- |
| `providers.azure.tenantId`       | string | root / environments.<env> | yes           | Azure AD tenant ID used for login/validation |
| `providers.azure.subscriptionId` | string | root / environments.<env> | no            | Subscription to switch to before deploy      |
| `providers.azure.resourceGroup`  | string | environments.<env>        | yes (per-env) | Target resource group for deployments        |

#### release

| Key                    | Type                 | Location | Required           | Description                                                          |
| ---------------------- | -------------------- | -------- | ------------------ | -------------------------------------------------------------------- |
| `releaseStrategy`      | enum(`tag`,`branch`) | root     | no (default `tag`) | Release version source: git tag or release branch                    |
| `releaseBranchPattern` | string               | root     | no                 | Pattern for branch strategy (e.g., `release/{version}` or `release`) |

#### build

| Key                                        | Type     | Location | Required                  | Description                                                        |
| ------------------------------------------ | -------- | -------- | ------------------------- | ------------------------------------------------------------------ |
| `build.<name>.default`                     | boolean  | root     | no                        | Mark this build configuration as default                           |
| `build.docker-acr.acrName`                 | string   | root     | yes (if using docker-acr) | Azure Container Registry name                                      |
| `build.docker-acr.images[].name`           | string   | root     | no                        | Logical name for the image                                         |
| `build.docker-acr.images[].parameterName`  | string   | root     | no                        | Bicep parameter name used by bicep-docker (if deriving from build) |
| `build.docker-acr.images[].imageNamespace` | string   | root     | yes                       | Repository path inside ACR                                         |
| `build.docker-acr.images[].dockerfilePath` | string   | root     | yes                       | Path to Dockerfile                                                 |
| `build.docker-acr.images[].context`        | string   | root     | no                        | Build context path                                                 |
| `build.docker.images[]`                    | object[] | root     | no                        | Local-only docker build targets (no ACR)                           |

#### deploy

| Key                                                                   | Type    | Location   | Required                          | Description                                                                                          |
| --------------------------------------------------------------------- | ------- | ---------- | --------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `deploy.<name>.default`                                               | boolean | root       | no                                | Mark this deploy configuration as default                                                            |
| `deploy.docker-local.images[].containerName`                          | string  | root / env | yes                               | Container name for local run                                                                         |
| `deploy.docker-local.images[].imageNamespace`                         | string  | root / env | yes                               | Repo:tag used for local run (uses deployment version tag)                                            |
| `deploy.docker-local.images[].port`                                   | number  | root / env | yes                               | Host port to map to 8080 in container                                                                |
| `deploy.bicep-docker.bicepTemplate.path`                              | string  | root / env | required when parameters is .json | Path to bicep template file                                                                          |
| `deploy.bicep-docker.bicepTemplate.parameters`                        | string  | root / env | yes                               | Bicep parameters: `.bicepparam` (direct) or `.json` (via --template-file)                            |
| `deploy.bicep-docker.bicepTemplate.images[].parameterName`            | string  | root / env | yes (for containerized apps)      | Bicep parameter name for image                                                                       |
| `deploy.bicep-docker.bicepTemplate.images[].dockerImage`              | string  | root / env | yes (for containerized apps)      | Image repository (tag appended with deployment version if omitted). Supports `${@...}` interpolation |
| `deploy.bicep-docker.bicepTemplate.appSettings[].path`                | string  | root / env | no                                | Path to environment appsettings.json                                                                 |
| `deploy.bicep-docker.bicepTemplate.appSettings[].rootAppSettingsFile` | string  | root / env | no                                | Base appsettings.json to merge with env file                                                         |
| `deploy.bicep-docker.bicepTemplate.appSettings[].parameterName`       | string  | root / env | yes (per entry)                   | Parameter name to pass flattened app settings into bicep                                             |

#### workflows

| Key                               | Type    | Location | Required               | Description                              |
| --------------------------------- | ------- | -------- | ---------------------- | ---------------------------------------- |
| `workflows.<name>[]`              | array   | root     | yes                    | Array of workflow steps                  |
| `workflows.<name>[].build`        | string  | root     | no                     | Build subcommand to execute              |
| `workflows.<name>[].push`         | boolean | root     | no                     | Push built images (for build steps)      |
| `workflows.<name>[].skipIfExists` | boolean | root     | no                     | Skip build if image exists in ACR        |
| `workflows.<name>[].release`      | boolean | root     | no                     | Use release versioning                   |
| `workflows.<name>[].deploy`       | string  | root     | no                     | Deploy subcommand to execute             |
| `workflows.<name>[].environment`  | string  | root     | yes (for deploy steps) | Target environment for deployment        |
| `workflows.<name>[].pipeline`     | string  | root     | no                     | Pipeline action to execute (e.g., 'run') |

#### pipelines

| Key                            | Type    | Location | Required       | Description                            |
| ------------------------------ | ------- | -------- | -------------- | -------------------------------------- |
| `pipelines.<platform>.default` | boolean | root     | no             | Mark this pipeline platform as default |
| `pipelines.azdo.organization`  | string  | root     | yes (for azdo) | Azure DevOps organization name         |
| `pipelines.azdo.project`       | string  | root     | yes (for azdo) | Azure DevOps project name              |
| `pipelines.azdo.tenantId`      | string  | root     | yes (for azdo) | Azure AD tenant ID for authentication  |
| `pipelines.azdo.pipelineId`    | number  | root     | yes (for azdo) | Azure DevOps pipeline definition ID    |

#### environments

| Key                                               | Type      | Location | Required                    | Description                                           |
| ------------------------------------------------- | --------- | -------- | --------------------------- | ----------------------------------------------------- |
| `environments.<env>.requiresRelease`              | boolean   | env      | yes (if environment exists) | Require `--release` for this environment              |
| `environments.<env>.allowFeatureBranchDeployment` | boolean   | env      | yes (if environment exists) | Allow deploy/build from non-main branches             |
| `environments.<env>.*`                            | overrides | env      | no                          | Any keys under root can be overridden per environment |

Notes:

- Values under `environments.<env>` override root-level values.
- `${@...}` interpolation resolves before commands run; arrays/objects serialize to JSON when substituted into strings.

## Requirements

- Node.js 22.22.2 or later on the 22 line, 24.15.0 or later on the 24 line, or 26 and later
- Git
- Docker
- Azure CLI
- Access to Azure Container Registry

## Development

Working on the tool itself? See the [oss-tools root CONTRIBUTING.md](../../CONTRIBUTING.md) and [this package's CONTRIBUTING.md](CONTRIBUTING.md) for the full workspace dev loop.

Quick reference, run from the **workspace root** (`oss-tools/`):

```bash
npm install                              # installs all packages; auto-symlinks
                                         # @immeodk/git-utils and @immeodk/schema-tools
                                         # into this package via npm workspaces
npm run build -w @immeodk/dotpipeline
npm run test -w @immeodk/dotpipeline
npm run type-check -w @immeodk/dotpipeline
```

Or from this package's directory directly:

```bash
cd packages/dotpipeline
npm link
dotpipeline --help                      # runs src/ via tsx, no rebuild needed
npm unlink -g @immeodk/dotpipeline      # when done
```

**How it works:** the `dotpipeline.js` wrapper detects development mode and runs the TypeScript source directly with `tsx` when `src/` is present, so you don't need to rebuild between edits. The published package runs the compiled `dist/` output.

### Schema generation

`dotpipeline-schema.json` (used for IDE IntelliSense on `dotpipeline.yaml`) is generated from the TypeScript interfaces in `src/types/` by `npm run schema`. It is gitignored and regenerated automatically by the `prepublishOnly` hook, so the published package always ships a schema that matches its types.
