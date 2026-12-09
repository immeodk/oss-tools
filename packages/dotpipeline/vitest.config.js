import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Coverage configuration
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      include: ['src/**/*.ts'],
      exclude: [
        'node_modules/',
        'src/__tests__/',
        'coverage/',
        'dist/',
        '**/*.config.js',
        '**/*.config.ts',
        '**/*.test.ts',
        '**/*.spec.ts',
        // Exclude CLI entry points and command files that mainly call other functions
        'src/index.ts',
        'src/commands/**/*.ts',
        // Exclude schema generator (standalone utility)
        'src/lib/schema/schema-generator.ts',
      ],
      // Metric keys go directly under `thresholds`: any other key (like the
      // previous `global`) is treated by Vitest as a file glob and never matched.
      thresholds: {
        statements: 70,
        branches: 65,
        functions: 75,
        lines: 70,
      },
    },

    // Test environment
    environment: 'node',

    // Global test utilities
    globals: true,

    // Test file patterns
    include: ['src/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],

    // Test timeout
    testTimeout: 10000,

    // Setup files
    setupFiles: ['src/__tests__/setup.ts'],
  },
});
