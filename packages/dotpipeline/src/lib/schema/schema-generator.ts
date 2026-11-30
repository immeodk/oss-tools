#!/usr/bin/env tsx

/**
 * Schema generator for dotpipeline
 * Simple wrapper around the shared schema-tools library
 */

import { generateAndSaveSchema } from '@immeodk/schema-tools';

// Generate and save schema using shared library
generateAndSaveSchema(
  {
    toolName: 'dotpipeline',
    rootInterfaceName: 'DotPipelineConfig',
    typesPath: './src/types/index.ts',
    tsconfigPath: './tsconfig.json',
    title: 'dotpipeline Configuration',
    description: 'JSON Schema for dotpipeline.yaml configuration files',
  },
  './dotpipeline-schema.json',
).catch((error: unknown) => {
  console.error(
    'Schema generation failed:',
    error instanceof Error ? error.message : String(error),
  );
  process.exit(1);
});
