import { defineConfig } from 'vitest/config';

// the specs of the parts without Angular (schema-builder, mock-data): describe / it / expect as globals
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.spec.ts'],
  },
});
