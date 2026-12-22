/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { defineConfig, devices } from '@playwright/test';

const APP_PORT = 4174;
const MOCK_PORT = 4010;

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  globalSetup: './tests/e2e/global-setup.ts',
  reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }], ['./tests/e2e/screenshot-reporter.ts']],
  use: {
    baseURL: `http://127.0.0.1:${APP_PORT}`,
    // Signed-in admin session created by global-setup.ts.
    storageState: '.e2e-data/auth-state.json',
    channel: process.env.PW_CHANNEL ?? 'chrome',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chrome', use: { ...devices['Desktop Chrome'], channel: process.env.PW_CHANNEL ?? 'chrome', storageState: '.e2e-data/auth-state.json' } }],
  webServer: [
    {
      command: 'node tests/mock-server.ts',
      url: `http://127.0.0.1:${MOCK_PORT}/health`,
      reuseExistingServer: false,
      env: { MOCK_PORT: String(MOCK_PORT), E2E_SECRET_TOKEN: 's3cr3t-value' },
    },
    {
      // Clear the data folder here: Playwright starts web servers before global setup runs.
      command: `node -e "require('fs').rmSync('.e2e-data',{recursive:true,force:true})" && node server/index.ts`,
      url: `http://127.0.0.1:${APP_PORT}/api/health`,
      reuseExistingServer: false,
      env: {
        STS_PORT: String(APP_PORT),
        STS_HOST: '127.0.0.1',
        STS_DATA_DIR: '.e2e-data',
        // 4011 is allowed but nothing listens there, to exercise transport errors.
        STS_ALLOWED_HOSTS: `127.0.0.1:${MOCK_PORT},127.0.0.1:4011`,
        STS_SOURCE_ROOTS: 'tests/fixtures/src',
        STS_REQUEST_TIMEOUT_MS: '8000',
        E2E_SECRET_TOKEN: 's3cr3t-value',
        // Server variables environments may read with env:NAME; the fresh administrator's one-time password.
        STS_ENV_VARIABLES: 'E2E_SECRET_TOKEN',
        STS_ADMIN_PASSWORD: 'e2e-first-Login-5',
      },
    },
  ],
});
