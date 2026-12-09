# IntelliSense Setup for dotpipeline.yaml

This guide explains how to enable IntelliSense (auto-completion, validation, and documentation) for `dotpipeline.yaml` configuration files.

## Table of Contents

- [VS Code Setup](#vs-code-setup)
  - [Method 1: File Association (Recommended)](#method-1-file-association-recommended)
  - [Method 2: Inline Schema Reference](#method-2-inline-schema-reference)
  - [Method 3: Project-Level Configuration](#method-3-project-level-configuration)
- [JetBrains IDEs Setup](#jetbrains-ides-setup)
- [Other Editors](#other-editors)
- [Schema Features](#schema-features)
- [Troubleshooting](#troubleshooting)

## VS Code Setup

### Method 0: Global Install (Simplest)

The easiest way to set up IntelliSense for dotpipeline.yaml files is to use the built-in command:

```bash
dotpipeline schema install --global
```

This command automatically configures VS Code globally to provide IntelliSense for all `dotpipeline.yaml` and `dotpipeline.yml` files across all your projects. No manual configuration required!

### Method 1: File Association (Manual Setup)

Add the following to your VS Code settings to automatically apply the schema to all `dotpipeline.yaml` and `dotpipeline.yml` files:

#### User Settings (Global)

1. Open VS Code settings (`Cmd+,` on Mac, `Ctrl+,` on Windows/Linux)
2. Click the "Open Settings (JSON)" icon in the top right
3. Add the following configuration:

```json
{
  "yaml.schemas": {
    "./tools/dotpipeline/dotpipeline-schema.json": ["**/dotpipeline.yaml", "**/dotpipeline.yml"]
  }
}
```

#### Workspace Settings (Per Project)

1. Create or edit `.vscode/settings.json` in your project root
2. Add the configuration:

```json
{
  "yaml.schemas": {
    "${workspaceFolder}/tools/dotpipeline/dotpipeline-schema.json": [
      "**/dotpipeline.yaml",
      "**/dotpipeline.yml"
    ]
  }
}
```

### Method 2: Inline Schema Reference

Add a schema reference directly in your `dotpipeline.yaml` file:

```yaml
# yaml-language-server: $schema=./tools/dotpipeline/dotpipeline-schema.json

providers:
  azure:
    tenantId: 'your-tenant-id'
    # IntelliSense will now provide suggestions here
```

Or use a URL if the schema is hosted:

```yaml
# yaml-language-server: $schema=https://[hosted-url]/dotpipeline-schema.json

providers:
  azure:
    tenantId: 'your-tenant-id'
```

### Method 3: Project-Level Configuration

For team-wide consistency, add a `.vscode/extensions.json` file to recommend the YAML extension:

```json
{
  "recommendations": ["redhat.vscode-yaml"]
}
```

## JetBrains IDEs Setup

### IntelliJ IDEA, WebStorm, PyCharm, etc.

1. **Go to Settings/Preferences**:
   - Mac: `IntelliJ IDEA` → `Preferences` → `Languages & Frameworks` → `Schemas and DTDs` → `JSON Schema Mappings`
   - Windows/Linux: `File` → `Settings` → `Languages & Frameworks` → `Schemas and DTDs` → `JSON Schema Mappings`

2. **Add a new mapping**:
   - Click the `+` button
   - Name: `dotpipeline`
   - Schema file or URL: Browse to `tools/dotpipeline/dotpipeline-schema.json`
   - File path pattern: Add these patterns:
     - `**/dotpipeline.yaml`
     - `**/dotpipeline.yml`

3. **Apply and OK**

### Alternative: Inline Reference

Add the schema reference at the top of your YAML file:

```yaml
# $schema: ./tools/dotpipeline/dotpipeline-schema.json
```

## Schema Features

The JSON Schema provides:

### 1. **Auto-completion**

- Property names and values
- Enum values for fixed options (e.g., `releaseStrategy: tag|branch`)
- Pattern-based suggestions

### 2. **Validation**

- Required fields enforcement
- Type checking (string, number, boolean, array, object)
- Pattern validation (e.g., UUID format for tenant/subscription IDs)
- Enum constraints

### 3. **Documentation**

- Inline descriptions for all properties
- Examples for common values
- Hover documentation in editors

### 4. **Advanced Features**

- Support for `${@...}` interpolation syntax
- Environment-specific overrides
- Default value indicators
- Conditional property requirements

## Examples

### Basic Configuration with IntelliSense

```yaml
# With schema enabled, you'll get suggestions as you type
providers:
  azure:
    tenantId: '' # Hover shows: "Azure AD tenant ID used for login/validation"
    subscriptionId: '' # Shows UUID pattern requirement

build:
  docker-acr:
    default: true # Shows this makes it the default build config
    acrName: '' # Shows pattern requirement: alphanumeric only
    images:
      - name: '' # Shows this is optional
        imageNamespace: '' # Shows this is required
        dockerfilePath: '' # Shows examples like "./Dockerfile"
```

### Workflow Configuration

```yaml
workflows:
  test: # Custom workflow name
    - build: '' # IntelliSense shows available build configurations
      push: true # Shows boolean type
      skipIfExists: true # Shows description about ACR checking
    - deploy: '' # Shows available deploy configurations
      environment: '' # Shows this is required for deploy steps
```

## Troubleshooting

### VS Code Issues

1. **Schema not working**:
   - Ensure the Red Hat YAML extension is installed
   - Check the schema file path is correct relative to your workspace
   - Try reloading VS Code (`Cmd+Shift+P` → "Developer: Reload Window")

2. **Path issues**:
   - Use absolute paths or workspace-relative paths
   - For team sharing, use `${workspaceFolder}` variable

3. **Validation errors on valid config**:
   - Check if you're using features not yet in the schema
   - Update the schema file from the repository

### General Issues

1. **Schema updates not reflected**:
   - Clear editor cache
   - Restart the language server
   - Reload the editor

2. **Performance issues**:
   - Large schema files may cause slowdown
   - Consider using the URL-based schema for better caching

## Schema Generation

The JSON Schema is automatically generated from TypeScript interface definitions to ensure it stays perfectly in sync with the implementation.

### Regenerating the Schema

When adding new features or commands to dotpipeline:

```bash
# Generate schema from TypeScript definitions
cd tools/dotpipeline
npm run generate-schema

# Or generate schema (same as generate-schema)
npm run schema
```

### How It Works

The schema generator (`src/lib/schema/schema-generator.ts`) uses TypeScript's compiler API to:

1. **Parse TypeScript Interfaces**: Analyzes `src/types/*.ts` for configuration structure
2. **Extract JSDoc Annotations**: Reads descriptions, examples, patterns, and validation rules
3. **Generate JSON Schema**: Uses `ts-json-schema-generator` for robust type-to-schema conversion
4. **Enhance Schema**: Adds interpolation support, pattern properties, and conditional validation

This approach ensures the schema is always accurate and up-to-date with the actual type definitions.

### Contributing Schema Updates

Instead of manually editing the schema:

1. **Update TypeScript types** in `src/types/*.ts`
2. **Add JSDoc annotations** with descriptions, examples, and validation rules
3. **Run the generator**: `npm run schema`
4. **Test IntelliSense** with your changes in VS Code
5. **Submit PR** with updated types and generated schema

### Example: Adding New Command Type

```typescript
/**
 * @configSchema my-new-command
 * @category build
 */
export interface MyNewCommandConfig {
  /**
   * @description Command-specific property
   * @pattern ^[a-zA-Z0-9-]+$
   * @example "example-value"
   */
  myProperty: string;
}

// Then add to BuildConfigurations interface
export interface BuildConfigurations {
  'my-new-command'?: MyNewCommandConfig;
  // ... existing commands
}
```

## Additional Resources

- [JSON Schema Documentation](https://json-schema.org/)
- [VS Code YAML Extension](https://marketplace.visualstudio.com/items?itemName=redhat.vscode-yaml)
- [YAML Language Server Protocol](https://github.com/redhat-developer/yaml-language-server)
