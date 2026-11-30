import { Command } from 'commander';
import { existsSync, readFileSync } from 'fs';
import { join, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';
import chalk from 'chalk';
import { showHeader } from '../../lib/core/logging-utils.js';
import {
  installGlobalSchema,
  installProjectSchema,
  uninstallGlobalSchema,
  uninstallProjectSchema,
  getSchemaInfo,
  getSupportedEditors,
  getDefaultEditor,
  getEditorConfig,
  SchemaInstallerConfig,
  SchemaInstallerOptions,
  EditorType,
} from '@immeodk/schema-tools';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

/**
 * Get the path to the bundled schema file, resolving it relative to the package directory
 */
function getBundledSchemaPath(): string {
  // In production (compiled), this will be dist/commands/schema/schema.js
  // In development, this will be src/commands/schema/schema.ts
  const currentModuleUrl = import.meta.url;
  const currentModulePath = fileURLToPath(currentModuleUrl);
  const currentDir = dirname(currentModulePath);

  // Navigate to package root (../../../ from dist/commands/schema/ or src/commands/schema/)
  const packageRoot = join(currentDir, '..', '..', '..');

  return join(packageRoot, 'dotpipeline-schema.json');
}

interface SchemaOptions {
  global?: boolean;
  force?: boolean;
  verbose?: boolean;
  editor?: EditorType;
  allEditors?: boolean;
}

interface GlobalOptions {
  verbose?: boolean;
}

/**
 * Show schema information using the shared schema-tools library
 */
async function showSchemaInfo(): Promise<void> {
  const config: SchemaInstallerConfig = {
    toolName: 'dotpipeline',
    schemaFileName: 'dotpipeline-schema.json',
    yamlPatterns: ['dotpipeline.yaml', 'dotpipeline.yml'],
    bundledSchemaPath: getBundledSchemaPath(),
  };

  try {
    const info = await getSchemaInfo(config);

    console.log(chalk.blue('📋 dotpipeline Schema Installation Status\n'));

    // Tool version
    if (info.toolVersion) {
      console.log(chalk.bold('Tool Information:'));
      console.log(`  Version: ${chalk.green(info.toolVersion)}\n`);
    }

    // Show information for each editor
    for (const editorInfo of info.editors) {
      console.log(chalk.bold(`${editorInfo.editorName}:`));

      // Global installation
      console.log(chalk.dim('  Global:'));
      console.log(
        `    Status: ${editorInfo.globalInstalled ? chalk.green('✓ Installed') : chalk.yellow('✗ Not installed')}`,
      );
      if (editorInfo.globalInstalled) {
        const globalVersion = editorInfo.globalSchemaVersion || 'missing';
        const isLatest = editorInfo.globalSchemaVersion === info.toolVersion;
        const versionColor = isLatest ? chalk.green : chalk.yellow;
        console.log(`    Schema Version: ${versionColor(globalVersion)}`);
      }
      console.log(chalk.dim(`    Schema: ${editorInfo.globalPath}`));
      console.log(chalk.dim(`    Settings: ${editorInfo.globalSettingsPath}`));

      // Local installation
      console.log(chalk.dim('  Local:'));
      console.log(
        `    Status: ${editorInfo.localInstalled ? chalk.green('✓ Installed') : chalk.yellow('✗ Not installed')}`,
      );
      if (editorInfo.localInstalled) {
        const localVersion = editorInfo.localSchemaVersion || 'missing';
        const isLatest = editorInfo.localSchemaVersion === info.toolVersion;
        const versionColor = isLatest ? chalk.green : chalk.yellow;
        console.log(`    Schema Version: ${versionColor(localVersion)}`);
      }
      console.log(chalk.dim(`    Schema: ${editorInfo.localPath}`));
      console.log(chalk.dim(`    Settings: ${editorInfo.workspaceSettingsPath}`));
      console.log(); // Empty line between editors
    }

    // Installation instructions
    const hasAnyInstallation = info.editors.some((e) => e.globalInstalled || e.localInstalled);
    if (!hasAnyInstallation) {
      console.log(chalk.yellow('💡 To enable intellisense, run:'));
      console.log(
        chalk.dim('  dotpipeline schema install --global           # Install globally for VS Code'),
      );
      console.log(
        chalk.dim('  dotpipeline schema install --all-editors      # Install for all editors'),
      );
      console.log(
        chalk.dim('  dotpipeline schema install --editor cursor    # Install for specific editor'),
      );
      console.log(
        chalk.dim('  dotpipeline schema install                    # Install locally for VS Code'),
      );
    }
  } catch (error) {
    console.log(
      chalk.red(
        `✗ Failed to get schema info: ${error instanceof Error ? error.message : 'Unknown error'}`,
      ),
    );
    process.exit(1);
  }
}

/**
 * Add schema commands to the program
 */
export function addSchemaCommands(program: Command): void {
  const schemaCmd = program
    .command('schema')
    .description('Manage dotpipeline YAML schema for IDE intellisense');

  // Install command
  schemaCmd
    .command('install')
    .description('Install schema for IDE intellisense')
    .option('-g, --global', 'Install schema globally instead of current project')
    .option('-f, --force', 'Force overwrite existing schema')
    .option('-v, --verbose', 'Show detailed installation steps')
    .option(
      '-e, --editor <editor>',
      `Target editor (${getSupportedEditors().join(', ')}) [default: ${getDefaultEditor()}]`,
    )
    .option('-a, --all-editors', 'Install for all supported editors')
    .action(async (options: SchemaOptions, cmd: Command) => {
      const globalOptions = cmd.optsWithGlobals() as GlobalOptions;
      const mergedOptions = { ...options, verbose: globalOptions.verbose ?? false };

      showHeader('dotpipeline schema install');

      const config: SchemaInstallerConfig = {
        toolName: 'dotpipeline',
        schemaFileName: 'dotpipeline-schema.json',
        yamlPatterns: ['dotpipeline.yaml', 'dotpipeline.yml'],
        bundledSchemaPath: getBundledSchemaPath(),
      };

      const installerOptions: SchemaInstallerOptions = {
        verbose: mergedOptions.verbose,
        force: mergedOptions.force || false,
        editor: mergedOptions.editor as EditorType,
        allEditors: mergedOptions.allEditors || false,
      };

      const targetDescription = mergedOptions.allEditors
        ? 'all supported editors'
        : `${mergedOptions.editor || getDefaultEditor()}`;
      console.log(chalk.blue(`📋 Installing dotpipeline JSON Schema for ${targetDescription}...`));

      try {
        const result = options.global
          ? await installGlobalSchema(config, installerOptions)
          : await installProjectSchema(config, installerOptions);

        if (result.success) {
          console.log(chalk.green(`✓ ${result.message}`));
          if (result.schemaPath) {
            console.log(chalk.dim(`  Schema: ${result.schemaPath}`));
          }
          if (result.settingsPath) {
            console.log(chalk.dim(`  Settings: ${result.settingsPath}`));
          }

          // Show extension requirements
          const editor = mergedOptions.editor || getDefaultEditor();
          if (mergedOptions.allEditors) {
            console.log(chalk.yellow('\n📋 Extension Requirements:'));
            console.log(
              chalk.dim('  VS Code/Cursor: Install "YAML Language Support by Red Hat" extension'),
            );
            console.log(
              chalk.dim('  JetBrains Rider: Built-in support (manual configuration required)'),
            );
          } else {
            if (editor === 'vscode' || editor === 'cursor') {
              console.log(chalk.yellow('\n💡 Extension Required:'));
              console.log(
                chalk.dim(
                  `  Install "YAML Language Support by Red Hat" extension in ${getEditorConfig(editor).name}`,
                ),
              );
            } else if (editor === 'rider') {
              console.log(chalk.yellow('\n💡 Manual Setup Required:'));
              console.log(
                chalk.dim(
                  '  Configure schema in Rider: File > Settings > Languages & Frameworks > Schemas and DTDs > JSON Schema Mappings',
                ),
              );
            }
          }
        } else {
          console.log(chalk.red(`✗ ${result.message}`));
          process.exit(1);
        }
      } catch (error) {
        console.log(
          chalk.red(
            `✗ Installation failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
          ),
        );
        process.exit(1);
      }
    });

  // Info command
  schemaCmd
    .command('info')
    .description('Show schema installation status')
    .action(async () => {
      showHeader('dotpipeline schema info');
      await showSchemaInfo();
    });

  // Update command
  schemaCmd
    .command('update')
    .description('Update existing schema installation')
    .option('-g, --global', 'Update global schema instead of project schema')
    .option('-v, --verbose', 'Show detailed update steps')
    .option(
      '-e, --editor <editor>',
      `Target editor (${getSupportedEditors().join(', ')}) [default: ${getDefaultEditor()}]`,
    )
    .option('-a, --all-editors', 'Update for all supported editors')
    .action(async (options: SchemaOptions, cmd: Command) => {
      const globalOptions = cmd.optsWithGlobals() as GlobalOptions;

      showHeader('dotpipeline schema update');

      const config: SchemaInstallerConfig = {
        toolName: 'dotpipeline',
        schemaFileName: 'dotpipeline-schema.json',
        yamlPatterns: ['dotpipeline.yaml', 'dotpipeline.yml'],
        bundledSchemaPath: getBundledSchemaPath(),
      };

      const installerOptions: SchemaInstallerOptions = {
        verbose: globalOptions.verbose ?? false,
        force: true, // Always force update
        editor: options.editor as EditorType,
        allEditors: options.allEditors || false,
      };

      const targetDescription = options.allEditors
        ? 'all supported editors'
        : `${options.editor || getDefaultEditor()}`;
      console.log(chalk.blue(`📋 Updating dotpipeline JSON Schema for ${targetDescription}...`));

      try {
        const result = options.global
          ? await installGlobalSchema(config, installerOptions)
          : await installProjectSchema(config, installerOptions);

        if (result.success) {
          console.log(chalk.green(`✓ ${result.message}`));
          if (result.schemaPath) {
            console.log(chalk.dim(`  Schema: ${result.schemaPath}`));
          }
          if (result.settingsPath) {
            console.log(chalk.dim(`  Settings: ${result.settingsPath}`));
          }
        } else {
          console.log(chalk.red(`✗ ${result.message}`));
          process.exit(1);
        }
      } catch (error) {
        console.log(
          chalk.red(`✗ Update failed: ${error instanceof Error ? error.message : 'Unknown error'}`),
        );
        process.exit(1);
      }
    });

  // Uninstall command
  schemaCmd
    .command('uninstall')
    .description('Uninstall schema and remove IDE configuration')
    .option('-g, --global', 'Uninstall global schema instead of project schema')
    .option(
      '-e, --editor <editor>',
      `Target editor (${getSupportedEditors().join(', ')}) [default: ${getDefaultEditor()}]`,
    )
    .option('-a, --all-editors', 'Uninstall from all supported editors')
    .action(async (options: SchemaOptions, cmd: Command) => {
      const globalOptions = cmd.optsWithGlobals() as GlobalOptions;

      showHeader('dotpipeline schema uninstall');

      const config: SchemaInstallerConfig = {
        toolName: 'dotpipeline',
        schemaFileName: 'dotpipeline-schema.json',
        yamlPatterns: ['dotpipeline.yaml', 'dotpipeline.yml'],
        bundledSchemaPath: getBundledSchemaPath(),
      };

      const installerOptions: SchemaInstallerOptions = {
        verbose: globalOptions.verbose ?? false,
        editor: options.editor as EditorType,
        allEditors: options.allEditors || false,
      };

      const targetDescription = options.allEditors
        ? 'all supported editors'
        : `${options.editor || getDefaultEditor()}`;
      console.log(
        chalk.blue(`📋 Uninstalling dotpipeline JSON Schema from ${targetDescription}...`),
      );

      try {
        const result = options.global
          ? await uninstallGlobalSchema(config, installerOptions)
          : await uninstallProjectSchema(config, installerOptions);

        if (result.success) {
          console.log(chalk.green(`✓ ${result.message}`));
        } else {
          console.log(chalk.red(`✗ ${result.message}`));
          process.exit(1);
        }
      } catch (error) {
        console.log(
          chalk.red(
            `✗ Uninstallation failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
          ),
        );
        process.exit(1);
      }
    });

  // Validate command
  schemaCmd
    .command('validate')
    .description('Validate dotpipeline configuration files against schema')
    .argument('[files...]', 'Specific files to validate (default: find all dotpipeline.yaml files)')
    .option('--verbose', 'Show detailed validation information')
    .action(async (files: string[], options: { verbose?: boolean }, cmd: Command) => {
      const globalOptions = cmd.optsWithGlobals() as GlobalOptions;
      const validateOptions = {
        verbose: options.verbose || globalOptions.verbose || false,
      };

      showHeader('dotpipeline schema validate');

      try {
        // Import required modules for validation without using validate-schema module
        const YAML = await import('yaml');
        const Ajv = await import('ajv');
        const addFormats = (await import('ajv-formats')).default;

        // Load package.json for version checking
        const packageJsonPath = join(__dirname, '..', '..', '..', 'package.json');
        const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8'));

        // Try to find schema file (bundled schema from package root)
        const bundledSchemaPath = getBundledSchemaPath();
        if (!existsSync(bundledSchemaPath)) {
          console.error(chalk.red('Schema file not found. Please run: npm run schema'));
          process.exit(1);
        }

        const schema = JSON.parse(readFileSync(bundledSchemaPath, 'utf8'));

        // Initialize AJV
        const ajv = new Ajv.default({
          allErrors: true,
          verbose: true,
          strict: false,
          allowUnionTypes: true,
        });
        addFormats(ajv);
        const validate = ajv.compile(schema);

        const filesToValidate: string[] = [];

        if (files && files.length > 0) {
          // Validate specific files
          for (const file of files) {
            const resolvedPath = resolve(file);
            if (!existsSync(resolvedPath)) {
              console.error(chalk.red(`File not found: ${file}`));
              process.exit(1);
            }
            filesToValidate.push(resolvedPath);
          }
        } else {
          // Find all config files using glob
          const { globSync } = await import('glob');
          const patterns = ['**/dotpipeline.yaml', '**/dotpipeline.yml'];
          const ignore = ['node_modules/**', '.git/**', 'dist/**', 'build/**'];

          for (const pattern of patterns) {
            const matches = globSync(pattern, { ignore });
            filesToValidate.push(...matches.map((f) => resolve(f)));
          }

          if (filesToValidate.length === 0) {
            console.log(chalk.yellow('No dotpipeline.yaml files found'));
            return;
          }
        }

        console.log(chalk.gray(`Found ${filesToValidate.length} configuration file(s)\n`));

        // Validate each file
        let passed = 0;
        let failed = 0;

        for (const file of filesToValidate) {
          const relativePath = file.replace(process.cwd() + '/', '');

          try {
            // Read and parse YAML
            const content = readFileSync(file, 'utf8');
            const data = YAML.parse(content);

            // Validate against schema
            const valid = validate(data);

            if (valid) {
              console.log(chalk.green('✓'), chalk.gray(relativePath));

              // Check for version compatibility
              if (
                data &&
                typeof data === 'object' &&
                'minToolVersion' in data &&
                typeof data.minToolVersion === 'string'
              ) {
                const semver = await import('semver');
                const currentVersion = packageJson.version;
                const requiredVersion = data.minToolVersion;

                if (semver.lt(currentVersion, requiredVersion)) {
                  console.log(
                    chalk.yellow(
                      `  ⚠️  Configuration requires dotpipeline v${requiredVersion}, but you have v${currentVersion}`,
                    ),
                  );
                  console.log(chalk.gray(`      Run: npm install -g @immeodk/dotpipeline@latest`));
                } else if (validateOptions.verbose) {
                  console.log(
                    chalk.gray(
                      `  Tool version v${currentVersion} meets minimum requirement v${requiredVersion}`,
                    ),
                  );
                }
              }

              if (validateOptions.verbose) {
                console.log(chalk.gray('  All schema validations passed'));
              }
              passed++;
            } else {
              console.log(chalk.red('✗'), chalk.yellow(relativePath));
              console.log(chalk.red('  Validation errors:'));

              // Format and display errors
              if (validate.errors) {
                validate.errors.forEach((error) => {
                  const path = error.instancePath || '/';
                  const message = error.message || 'Unknown error';

                  if (validateOptions.verbose) {
                    console.log(chalk.red(`    ${path}: ${message}`));
                    if (error.params) {
                      console.log(chalk.gray(`      Params: ${JSON.stringify(error.params)}`));
                    }
                    if (error.data !== undefined) {
                      console.log(chalk.gray(`      Value: ${JSON.stringify(error.data)}`));
                    }
                  } else {
                    console.log(chalk.red(`    ${path}: ${message}`));
                  }
                });
              }
              failed++;
            }
          } catch (error) {
            console.log(chalk.red('✗'), chalk.yellow(relativePath));
            const errorMessage = error instanceof Error ? error.message : String(error);
            console.log(chalk.red(`  Error: ${errorMessage}`));
            failed++;
          }
        }

        // Summary
        console.log(chalk.bold('\n📊 Summary:'));
        console.log(chalk.green(`  ✓ ${passed} file(s) passed validation`));
        if (failed > 0) {
          console.log(chalk.red(`  ✗ ${failed} file(s) failed validation`));
        }

        if (failed > 0) {
          process.exit(1);
        }
      } catch (error) {
        console.error(
          chalk.red('Validation failed:'),
          error instanceof Error ? error.message : String(error),
        );
        process.exit(1);
      }
    });
}
