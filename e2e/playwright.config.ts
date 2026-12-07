import { defineConfig, devices } from '@playwright/test';

/**
 * Browser smoke tests: `npm run e2e`.
 *
 * The tests run against their own server, never the dev server someone may be using. It is a
 * development-mode build (React's dev warnings stay on, so they fail tests through the console
 * check) served by `vite preview`: no HMR, so edits made in the tree during a run can't reload a
 * page mid-test, and no shared dependency cache with a running dev server. The build goes to
 * `.cache/e2e-dist` (ignored by git) and takes well under a second.
 */
const PORT = 5199;
const BASE = `http://127.0.0.1:${PORT}`;
const DIST = '../.cache/e2e-dist';
const CI = !!process.env.CI;

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  outputDir: '../test-results/e2e',
  fullyParallel: true,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  reporter: CI ? [['github'], ['html', { open: 'never', outputFolder: '../playwright-report' }]] : [['list'], ['html', { open: 'never', outputFolder: '../playwright-report' }]],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: BASE,
    viewport: { width: 1280, height: 720 },
    // Planning in Pacific time for a trip in Japan, as the app is meant to be used.
    timezoneId: 'America/Los_Angeles',
    locale: 'en-US',
    colorScheme: 'light',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium' }],
  webServer: {
    cwd: '../web',
    command:
      `npx vite build --mode development --outDir ${DIST} --emptyOutDir --bypass-lock --logLevel error` +
      ` && npx vite preview --outDir ${DIST} --host 127.0.0.1 --port ${PORT} --strictPort --bypass-lock`,
    // A development build: React keeps its warnings, and the app its dev-only paths.
    env: { NODE_ENV: 'development' },
    url: `${BASE}/`,
    reuseExistingServer: false,
    timeout: 60_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
