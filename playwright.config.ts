import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './test/browser',
  workers: 1,
  fullyParallel: false,
  timeout: 45_000,
  expect: { timeout: 8_000 },
  reporter: 'list',
  use: {
    baseURL: process.env.PILOT_URL,
    // Workflow tests exercise an already-open studio. First-run tests start without preferences.
    storageState: process.env.PILOT_URL
      ? {
          cookies: [],
          origins: [
            {
              origin: new URL(process.env.PILOT_URL).origin,
              localStorage: [
                { name: 'leapnews.welcome.v1', value: 'dismissed' },
              ],
            },
          ],
        }
      : undefined,
    headless: true,
    viewport: { width: 1440, height: 960 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    launchOptions: process.env.CHROMIUM_PATH
      ? { executablePath: process.env.CHROMIUM_PATH }
      : {},
  },
});
