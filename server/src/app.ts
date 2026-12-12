/**
 * The server as one object: the HTTP app, the live connection and the store, made from a
 * database and settings. Tests make one with an in-memory database, a stand-in for Google and
 * a clock of their own.
 */
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import { authRoutes } from './auth.ts';
import type { Config } from './config.ts';
import { Store } from './db.ts';
import type { Deps, Env } from './http.ts';
import { HttpError } from './http.ts';
import { Live } from './live.ts';
import type { LiveLimits } from './live.ts';
import { clearSessionCookie, findSession, sessionCookie, touchSession } from './sessions.ts';
import { tripRoutes } from './trips.ts';

export interface AppOptions {
  db: DatabaseSync;
  config: Config;
  fetch?: typeof fetch;
  now?: () => number;
  log?: (line: string) => void;
  /** The live connection's limits, where tests want others (see LIMITS in live.ts). */
  limits?: Partial<LiveLimits>;
}

export interface TripServer {
  app: Hono<Env>;
  live: Live;
  store: Store;
  /** For the HTTP server's `upgrade` event. */
  upgrade: (req: IncomingMessage, socket: Duplex, head: Buffer) => void;
  /** Closes the live sockets (the database is the caller's). */
  close: () => void;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function createApp(options: AppOptions): TripServer {
  const d: Deps = {
    store: new Store(options.db),
    config: options.config,
    fetch: options.fetch ?? globalThis.fetch,
    now: options.now ?? Date.now,
    log: options.log ?? ((line) => console.log(line)),
  };
  const { config } = d;
  const live = new Live(d, options.limits);
  const app = new Hono<Env>();

  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    c.header('X-Content-Type-Options', 'nosniff');
    // Changes come only from the app's own pages: a form or script on another site can't make one.
    if (!SAFE_METHODS.has(c.req.method)) {
      const origin = c.req.header('origin');
      if (!origin || !config.origins.has(origin)) throw new HttpError(403, 'bad-origin', 'This request did not come from the app.');
    }
    const token = getCookie(c, sessionCookie(config));
    const found = findSession(d, token);
    c.set('auth', found?.auth ?? null);
    if (found && token) touchSession(c, d, found, token);
    else if (token) clearSessionCookie(c, config);
    await next();
  });

  authRoutes(app, d, live);
  tripRoutes(app, d, live);
  app.get('/api/health', (c) => c.json({ ok: true }));

  app.notFound((c) => c.json({ error: 'not-found', message: 'Not found.' }, 404));
  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.code, message: err.message }, err.status);
    d.log(`error on ${c.req.method} ${new URL(c.req.url).pathname}: ${err instanceof Error ? err.message : 'unknown'}`);
    return c.json({ error: 'server', message: 'Something went wrong on the server.' }, 500);
  });

  return {
    app,
    live,
    store: d.store,
    upgrade: (req, socket, head) => live.handleUpgrade(req, socket, head),
    close: () => live.close(),
  };
}
