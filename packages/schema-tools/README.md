# @immeodk/schema-tools

Generic JSON Schema generation and VS Code integration tools for YAML configuration files.

## Overview

This library provides reusable functionality for:

- **Schema Generation**: Convert TypeScript interfaces to JSON Schema
- **VS Code Integration**: Install schemas for YAML intellisense support
- **Cross-Platform Support**: Works on macOS, Windows, and Linux

## Installation

```bash
npm install @immeodk/schema-tools
```

## Usage

### Schema Generation

Generate JSON Schema from TypeScript interfaces:

```typescript
import { generateAndSaveSchema } from '@immeodk/schema-tools/generator';

const config = {
  toolName: 'my-tool',
  rootInterfaceName: 'MyConfig',
  typesPath: './src/types/config.ts',
  schemaId: 'https://example.com/my-tool-schema.json',
  title: 'My Tool Configuration',
  description: 'Schema for my-tool.yaml files',
};

await generateAndSaveSchema(config, './my-tool-schema.json');
```

### Schema Installation

Install schemas for VS Code intellisense:

```typescript
import {
  installProjectSchema,
  installGlobalSchema,
  getSchemaInfo,
} from '@immeodk/schema-tools/installer';

const config = {
  toolName: 'my-tool',
  schemaFileName: 'my-tool-schema.json',
  yamlPatterns: ['my-tool.yaml', 'my-tool.yml'],
};

// Install locally for current project
await installProjectSchema(config, { verbose: true });

// Or install globally for all projects
await installGlobalSchema(config, { verbose: true });

// Check installation status
const info = await getSchemaInfo(config);
console.log(info);
```

### How the installer touches your files

- **Settings are edited as JSONC.** VS Code and Cursor `settings.json` files may contain
  comments and trailing commas. Install and uninstall change only the
  `yaml.schemas` entry for this schema; comments, formatting and other settings are kept.
- **Unparsable settings are never overwritten.** If `settings.json` has a syntax error,
  its top level is not an object, or `yaml.schemas` is not an object, the operation
  returns `success: false`, writes nothing (not even the schema file) and tells you which
  mapping to add or remove by hand.
- **Atomic writes.** Schema files, settings files and `generateAndSaveSchema` output are
  written to a temporary file in the same directory and renamed into place, so an
  interrupted run never leaves a truncated file.
- **Symbolic links are refused.** For project-local installs, the operation fails if the
  destination file (schema or `.vscode/settings.json`) or any directory between the
  current directory and it (such as `.vscode`) is a symbolic link, including a dangling
  one. For global installs, it fails if the destination file itself is a symbolic link;
  symlinked parent directories in your home directory (for example a dotfiles-managed
  `~/.config`) are allowed. Rename-based writes replace a path rather than writing through
  it, so a link is never followed.
- **`schemaFileName` must be a plain file name.** Names containing `/`, `\`, `:`, NUL,
  `.`/`..` or an absolute path are rejected; project-local paths must resolve inside the
  current directory.
- **`bundledSchemaPath` must be a regular file containing a JSON object.** A symbolic
  link at that path, a directory, or invalid JSON is rejected.
- **Uninstall removes the mapping install wrote** (same key: `./<schemaFileName>` for
  project installs, the absolute schema path for global installs) and returns
  `success: false` if the settings cannot be updated. It deletes the schema file only if it
  is a regular file (not a link) that looks like the installed schema: a JSON object with a
  `$schema` property whose `$id` (or, if the bundled schema has no `$id`, its `title`)
  matches the bundled schema. When the bundled schema is unavailable, its `$id` or `title`
  must mention `toolName`. Anything else is left in place and reported as a failure.
- **Glob patterns** are prefixed with `**/` exactly once (`test.yaml` → `**/test.yaml`).
- **JetBrains Rider** is manual setup only: install copies the schema file and returns
  `settingsPath: undefined`; the settings-path getters return
  `"manual setup: not supported for automatic install"` instead of a path. Map the schema
  in _Settings > Languages & Frameworks > Schemas and DTDs > JSON Schema Mappings_.

## API Reference

### Types

#### `SchemaGeneratorConfig`

Configuration for schema generation:

- `toolName`: Name of the tool
- `rootInterfaceName`: TypeScript interface to generate from
- `typesPath`: Path to TypeScript file
- `schemaId?`: Optional schema ID URL
- `title?`: Schema title
- `description?`: Schema description
- `tsconfigPath?`: Path to tsconfig.json
- `additionalTypes?`: Additional types to include
- `postProcess?`: Custom post-processing function

#### `SchemaInstallerConfig`

Configuration for schema installation:

- `toolName`: Name of the tool
- `schemaFileName`: Schema file name
- `yamlPatterns`: YAML file patterns to associate
- `bundledSchemaPath?`: Custom path to bundled schema

#### `SchemaInstallerOptions`

Options for installation:

- `verbose?`: Enable verbose logging
- `force?`: Force overwrite existing
- `global?`: Install globally
- `editor?`: Target editor (`vscode`, `cursor`, `rider`; default `vscode`)
- `allEditors?`: Install for all supported editors

### Functions

#### `generateSchema(config)`

Generate JSON Schema from TypeScript interfaces.

#### `generateAndSaveSchema(config, outputPath)`

Generate and save schema to file. The file is written atomically and missing parent
directories are created.

#### Installer functions (`@immeodk/schema-tools/installer`)

Each takes a `SchemaInstallerConfig` (plus optional `SchemaInstallerOptions`):

- `installGlobalSchema(config, options?)`: Install globally
- `installProjectSchema(config, options?)`: Install locally
- `uninstallGlobalSchema(config, options?)`: Remove global installation
- `uninstallProjectSchema(config, options?)`: Remove local installation
- `getSchemaInfo(config)`: Get installation status

## Examples

### Creating a CLI Schema Command

```typescript
import { Command } from 'commander';
import { installGlobalSchema, installProjectSchema } from '@immeodk/schema-tools/installer';

const schemaCmd = new Command('schema');

schemaCmd
  .command('install')
  .option('-g, --global', 'Install globally')
  .action(async (options) => {
    const config = {
      toolName: 'my-tool',
      schemaFileName: 'my-tool-schema.json',
      yamlPatterns: ['my-tool.yaml', 'my-tool.yml'],
    };

    const result = options.global
      ? await installGlobalSchema(config, options)
      : await installProjectSchema(config, options);

    console.log(result.message);
  });
```

### Generating Schema in Build Process

```json
{
  "scripts": {
    "generate-schema": "node scripts/generate-schema.js",
    "prepublishOnly": "npm run generate-schema"
  }
}
```

```javascript
// scripts/generate-schema.js
import { generateAndSaveSchema } from '@immeodk/schema-tools/generator';

const config = {
  toolName: 'my-tool',
  rootInterfaceName: 'MyConfig',
  typesPath: './src/types/config.ts',
};

await generateAndSaveSchema(config, './my-tool-schema.json');
```

## License

MIT
