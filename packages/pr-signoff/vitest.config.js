import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Coverage configuration
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      exclude: ['node_modules/', 'src/__tests__/', 'coverage/', '**/*.config.js', '**/*.config.ts'],
      // Metric keys go directly under `thresholds`: any other key (like the
      // previous `global`) is treated by Vitest as a file glob and never matched.
      // These are the measured coverage when the thresholds started being
      // enforced, so coverage can't drop. Goal: 80/75/80/80 — raise these as
      // tests are added.
      thresholds: {
        statements: 59,
        branches: 58,
        functions: 75,
        lines: 59,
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
