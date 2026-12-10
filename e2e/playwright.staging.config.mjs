// Staging QA — no global setup (no local mongod/API/preview).
// Runs against https://cod-commerce-os-staging.vercel.app/ with ONE
// throwaway account created via the staging register API, deleted at the
// end via POST /api/v1/pdpa/account/delete. Never touches Waha's account.
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  testMatch: 'qa-staging.spec.mjs',
  timeout: 120 * 1000,
  expect: { timeout: 15 * 1000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: 'https://cod-commerce-os-staging.vercel.app',
    // The sandbox reaches the internet through an egress proxy (env
    // HTTPS_PROXY); Chromium and Playwright's request context do not pick
    // it up on their own, so pass it explicitly.
    proxy: process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
});
