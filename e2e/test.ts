/**
 * The `test` every spec uses. On top of Playwright's own it:
 *  - keeps the browser off the network: map tiles are stubbed with empty ones, anything else
 *    that isn't the test server is blocked;
 *  - stands in for the trip server (no one signed in, no way to sign in), unless a test asks
 *    for the real one (`test.use({ server: 'real' })`);
 *  - seeds the trip (and display preferences) into localStorage before the app loads;
 *  - fails the test on any console error or uncaught page error, except the "Failed to load
 *    resource" lines for requests it blocked on purpose.
 */
import { test as base, expect } from '@playwright/test';
import type { BrowserContext, BrowserContextOptions } from '@playwright/test';
import type { TripFile, TripFileV1, TripFileV2, TripFileV3 } from '@shared';
import { tripFile } from './fixture.ts';

export { expect };

export const TRIP_KEY = 'trip-planner:trip';
export const PREFS_KEY = 'trip-planner:prefs';
/** Set by the seeding script, so a reload keeps what the test did instead of seeding again. */
const SEEDED_KEY = 'trip-planner:e2e-seeded';

/** What a context starts with in localStorage. Null leaves the key out. */
export interface Seed {
  /** An older file (version 1, 2 or 3) is seeded as it is, for the app to bring up to date. */
  trip: TripFile | TripFileV1 | TripFileV2 | TripFileV3 | null;
  /** Merged over the app's defaults by the app itself (store/ui.ts). */
  prefs: Record<string, unknown> | null;
}

const TILES = 'https://tiles.openfreemap.org/';
/**
 * The style's vector source. No `vector_layers`, so MapLibre doesn't check the style's
 * source layers against it; every tile is empty, so no glyphs are ever asked for.
 */
const TILEJSON = {
  tilejson: '3.0.0',
  tiles: [`${TILES}e2e-empty/{z}/{x}/{y}.pbf`],
  minzoom: 0,
  maxzoom: 14,
  attribution: '',
};

/**
 * Stubs the map tiles and blocks every other request that leaves the test server. With `server`
 * 'stub', answers the trip server's /api/ in the browser too.
 */
async function offline(context: BrowserContext, origin: string, blocked: Set<string>, server: TripServer): Promise<void> {
  const host = new URL(origin).host;
  await context.route(
    (url) => (url.protocol === 'http:' || url.protocol === 'https:') && url.host !== host,
    async (route) => {
      const url = route.request().url();
      if (url === `${TILES}planet`) return route.fulfill({ json: TILEJSON });
      if (url.startsWith(TILES)) return route.fulfill({ status: 200, contentType: 'application/x-protobuf', body: '' });
      blocked.add(url);
      return route.abort('blockedbyclient');
    },
  );
  // The real trip server, reached through the preview's proxy: its calls go out as they are.
  if (server === 'real') return;
  // No trip server unless a test brings its own: no one is signed in, and there is no way to.
  // Any other call to it fails the test through the console check.
  await context.route(
    (url) => url.host === host && url.pathname.startsWith('/api/'),
    (route) =>
      new URL(route.request().url()).pathname === '/api/me'
        ? route.fulfill({ json: { account: null, signIn: { google: false, dev: false } } })
        : route.fulfill({ status: 404, json: { error: 'not-found', message: 'No trip server in this test' } }),
  );
}

/** Collects console errors and page errors from every page of the context. */
function watch(context: BrowserContext, problems: string[], blocked: Set<string>): void {
  context.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const where = msg.location().url;
    if (blocked.has(where) && msg.text().startsWith('Failed to load resource')) return;
    problems.push(`console.error: ${msg.text()}${where ? `\n    at ${where}` : ''}`);
  });
  context.on('weberror', (err) => {
    problems.push(`page error: ${err.error().stack ?? err.error().message}`);
  });
}

async function seed(context: BrowserContext, origin: string, { trip, prefs }: Seed): Promise<void> {
  await context.addInitScript(
    ({ origin, trip, prefs, keys }) => {
      if (location.origin !== origin) return;
      if (localStorage.getItem(keys.seeded)) return;
      localStorage.setItem(keys.seeded, '1');
      if (trip) localStorage.setItem(keys.trip, JSON.stringify(trip));
      // Travel between stops is looked up from a service the tests keep the browser away from,
      // so it is off unless a test turns it on (and answers for the service itself).
      localStorage.setItem(keys.prefs, JSON.stringify({ autoTravel: false, ...prefs }));
    },
    { origin, trip, prefs, keys: { seeded: SEEDED_KEY, trip: TRIP_KEY, prefs: PREFS_KEY } },
  );
}

/**
 * Which trip server the pages talk to.
 * - 'stub' (the default): none. `/api/me` says no one is signed in and there is no way to sign
 *   in, anything else under /api/ is a 404; a test can stand in for the server itself
 *   (live-mock.ts).
 * - 'real': the trip server the config starts (playwright.config.ts), reached through the
 *   preview's proxy, live connection too. Its database is in memory and every test shares it:
 *   a test signs in with emails of its own and never counts on it being empty.
 */
export type TripServer = 'stub' | 'real';

interface Options {
  /** The trip in localStorage when the page first loads. Null opens the start screen. */
  trip: TripFile | TripFileV1 | TripFileV2 | TripFileV3 | null;
  prefs: Record<string, unknown> | null;
  server: TripServer;
}

interface Fixtures {
  /** Console and page errors seen so far. The test fails at the end if any are left. */
  problems: string[];
  /** Another browser context (a "fresh browser") set up like the test's own: offline and watched. */
  newPlannerContext: (seed?: Partial<Seed>) => Promise<BrowserContext>;
}

export const test = base.extend<Options & Fixtures>({
  trip: [tripFile(), { option: true }],
  prefs: [null, { option: true }],
  server: ['stub', { option: true }],

  problems: async ({}, use) => {
    const problems: string[] = [];
    await use(problems);
    expect(problems, 'console errors or page errors during the test').toEqual([]);
  },

  context: async ({ context, baseURL, trip, prefs, server, problems }, use) => {
    const blocked = new Set<string>();
    watch(context, problems, blocked);
    await offline(context, baseURL!, blocked, server);
    await seed(context, baseURL!, { trip, prefs });
    await use(context);
  },

  newPlannerContext: async ({ browser, baseURL, viewport, timezoneId, locale, colorScheme, server, problems }, use) => {
    const made: BrowserContext[] = [];
    await use(async (initial = {}) => {
      const options: BrowserContextOptions = { baseURL, viewport, timezoneId, locale, colorScheme, acceptDownloads: true };
      const context = await browser.newContext(options);
      made.push(context);
      const blocked = new Set<string>();
      watch(context, problems, blocked);
      await offline(context, baseURL!, blocked, server);
      await seed(context, baseURL!, { trip: null, prefs: null, ...initial });
      return context;
    });
    for (const context of made) await context.close();
  },
});
