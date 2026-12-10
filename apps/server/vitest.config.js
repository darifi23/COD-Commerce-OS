import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    setupFiles: ['./tests/setup.js'],
    testTimeout: 60000,
    hookTimeout: 60000,
    // One worker per file keeps each file's in-memory MongoDB + rate-limit
    // state isolated; files must not share state.
    pool: 'threads',
    reporters: ['default'],
  },
});
