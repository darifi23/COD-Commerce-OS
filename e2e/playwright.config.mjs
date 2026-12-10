// Playwright config — Phase 6 task 6.3.
// Base URL is the production client build on vite preview (:5173); the API
// (:5000) and mongod are started by global-setup.mjs. Tests run serially
// (one worker): the journey tests share the staging server and must not
// race each other's data. Retries are off — a flaky E2E test is a finding,
// not something to retry away.
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  globalSetup: './global-setup.mjs',
  globalTeardown: './global-teardown.mjs',
  timeout: 120 * 1000,
  expect: { timeout: 15 * 1000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: './playwright-report' }]],
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
});
