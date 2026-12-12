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
// E2E_PORT lets two runs go side by side, each with its own build and results.
const PORT = Number(process.env.E2E_PORT ?? 5199);
const BASE = `http://127.0.0.1:${PORT}`;
const SUFFIX = PORT === 5199 ? '' : `-${PORT}`;
/** The trip server's own port, beside the page's. The page reaches it through the preview's proxy. */
const API_PORT = PORT + 600;
const API = `http://127.0.0.1:${API_PORT}`;
const DIST = `../.cache/e2e-dist${SUFFIX}`;
const CI = !!process.env.CI;

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  outputDir: `../test-results/e2e${SUFFIX}`,
  fullyParallel: true,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  reporter: CI ? [['github'], ['html', { open: 'never', outputFolder: `../playwright-report${SUFFIX}` }]] : [['list'], ['html', { open: 'never', outputFolder: `../playwright-report${SUFFIX}` }]],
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
  webServer: [
    {
      cwd: '../web',
      command:
        `npx vite build --mode development --outDir ${DIST} --emptyOutDir --bypass-lock --logLevel error` +
        ` && npx vite preview --outDir ${DIST} --host 127.0.0.1 --port ${PORT} --strictPort --bypass-lock`,
      // A development build: React keeps its warnings, and the app its dev-only paths. Its
      // /api/ goes on to the trip server below; most tests answer /api/ in the browser
      // instead (test.ts), and only those using the real server reach it.
      env: { NODE_ENV: 'development', E2E_API: API },
      url: `${BASE}/`,
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      // The real trip server, run from source, for the tests of several browsers on one shared
      // trip (`test.use({ server: 'real' })`). Its database lives in memory and goes with it.
      // The testing sign-in (anyone, by email) is on, which it allows only on this machine.
      cwd: '..',
      command: 'node server/src/main.ts',
      env: {
        HOST: '127.0.0.1',
        PORT: String(API_PORT),
        DB_PATH: ':memory:',
        AUTH_DEV: '1',
        PUBLIC_URL: BASE,
        ORIGINS: '',
        // No Google here, whatever the shell has.
        GOOGLE_CLIENT_ID: '',
        GOOGLE_CLIENT_SECRET: '',
      },
      url: `${API}/api/health`,
      reuseExistingServer: false,
      timeout: 30_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
  ],
});
