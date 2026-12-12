/**
 * Test helpers: a server with an in-memory database, a clock of its own and a stand-in for
 * Google; sign-in, requests with cookies and origins; and live sockets that collect messages.
 * Every name, email and place here is made up.
 */
import { createHash } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { createAdaptorServer } from '@hono/node-server';
import { WebSocket } from 'ws';
import { DEFAULT_CATEGORIES, DEFAULT_PARTS, NO_BOOKING } from '../../shared/src/index.ts';
import type { ServerMessage, TripEvent, TripState } from '../../shared/src/index.ts';
import { createApp } from '../src/app.ts';
import type { TripServer } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import type { LiveLimits } from '../src/live.ts';
import { openDb } from '../src/db.ts';

export const PUBLIC_URL = 'http://127.0.0.1:5173';
export const ORIGIN = PUBLIC_URL;
export const CLIENT_ID = 'test-client.apps.googleusercontent.com';
export const CLIENT_SECRET = 'test-secret';
export const START = Date.UTC(2030, 0, 1);

export function testConfig(over: Partial<Config> = {}): Config {
  return {
    port: 0,
    host: '127.0.0.1',
    dbPath: ':memory:',
    publicUrl: PUBLIC_URL,
    publicHost: new URL(PUBLIC_URL).host,
    secure: false,
    origins: new Set([ORIGIN]),
    google: { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET },
    authDev: true,
    ...over,
  };
}

export class Clock {
  t = START;
  now = (): number => this.t;
  advance(ms: number): void {
    this.t += ms;
  }
}

function b64url(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

/** A stand-in for Google's token endpoint. `claims` is laid over a valid id token's. */
export class FakeGoogle {
  nonce = '';
  claims: Record<string, unknown> = {};
  status = 200;
  calls: { url: string; form: URLSearchParams }[] = [];
  /** The PKCE challenge sent to the sign-in page, to check the verifier against. */
  challenge = '';
  private readonly clock: Clock;

  constructor(clock: Clock) {
    this.clock = clock;
  }

  idToken(): string {
    const claims = {
      iss: 'https://accounts.google.com',
      aud: CLIENT_ID,
      azp: CLIENT_ID,
      sub: 'google-sub-1',
      email: 'robin@example.test',
      email_verified: true,
      name: 'Robin Example',
      nonce: this.nonce,
      iat: Math.floor(this.clock.t / 1000),
      exp: Math.floor(this.clock.t / 1000) + 3600,
      ...this.claims,
    };
    return `${b64url({ alg: 'RS256', typ: 'JWT' })}.${b64url(claims)}.c2lnbmF0dXJl`;
  }

  fetch = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const form = new URLSearchParams(String(init?.body ?? ''));
    this.calls.push({ url, form });
    if (this.status !== 200) return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: this.status });
    const verifier = form.get('code_verifier') ?? '';
    if (createHash('sha256').update(verifier).digest('base64url') !== this.challenge) return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
    return new Response(JSON.stringify({ access_token: 'x', id_token: this.idToken(), token_type: 'Bearer' }), { headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
}

export interface Harness {
  trip: TripServer;
  db: DatabaseSync;
  clock: Clock;
  google: FakeGoogle;
  logs: string[];
  config: Config;
}

export function makeServer(options: { db?: DatabaseSync; config?: Partial<Config>; clock?: Clock; limits?: Partial<LiveLimits> } = {}): Harness {
  const db = options.db ?? openDb(':memory:');
  const clock = options.clock ?? new Clock();
  const google = new FakeGoogle(clock);
  const logs: string[] = [];
  const config = testConfig(options.config);
  const trip = createApp({ db, config, fetch: google.fetch, now: clock.now, log: (line) => logs.push(line), limits: options.limits });
  return { trip, db, clock, google, logs, config };
}

interface CallOptions {
  body?: unknown;
  /** Raw body text, sent as is. */
  raw?: string;
  cookie?: string;
  /** null sends none. Mutating requests get the app's origin unless told otherwise. */
  origin?: string | null;
  contentType?: string;
  host?: string;
  headers?: Record<string, string>;
}

/**
 * Starts a Google sign-in as the browser would, and sets the stand-in Google up to answer for
 * it. Answers the state and the Cookie header the browser would send back.
 */
export async function startGoogle(h: Harness, returnTo?: string): Promise<{ state: string; cookie: string; location: URL }> {
  const res = await call(h, 'GET', `/api/auth/google${returnTo === undefined ? '' : `?return=${encodeURIComponent(returnTo)}`}`);
  if (res.status !== 302) throw new Error(`sign-in start answered ${res.status}`);
  const location = new URL(res.headers.get('location')!);
  const login = setCookies(res).get('trip_login');
  if (!login) throw new Error('no login cookie');
  h.google.nonce = location.searchParams.get('nonce')!;
  h.google.challenge = location.searchParams.get('code_challenge')!;
  return { state: location.searchParams.get('state')!, cookie: `trip_login=${login.value}`, location };
}

/** A request to the app, as the browser on PUBLIC_URL would make it. */
export async function call(h: Harness, method: string, path: string, options: CallOptions = {}): Promise<Response> {
  const headers: Record<string, string> = { ...options.headers };
  const mutating = method !== 'GET' && method !== 'HEAD';
  const origin = options.origin === undefined ? (mutating ? ORIGIN : null) : options.origin;
  if (origin) headers.origin = origin;
  if (options.cookie) headers.cookie = options.cookie;
  let body: string | undefined;
  if (options.raw !== undefined) body = options.raw;
  else if (options.body !== undefined) body = JSON.stringify(options.body);
  if (body !== undefined) headers['content-type'] = options.contentType ?? 'application/json';
  return h.trip.app.request(`http://${options.host ?? new URL(PUBLIC_URL).host}${path}`, { method, headers, body });
}

export async function json<T = any>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

/** The cookies a response sets, by name (value and the attributes as written). */
export function setCookies(res: Response): Map<string, { value: string; raw: string }> {
  const out = new Map<string, { value: string; raw: string }>();
  for (const raw of res.headers.getSetCookie()) {
    const [pair] = raw.split(';');
    const at = pair!.indexOf('=');
    out.set(pair!.slice(0, at).trim(), { value: pair!.slice(at + 1).trim(), raw });
  }
  return out;
}

/** Signs in with the dev sign-in and answers the Cookie header to send, and the account id. */
export async function signIn(h: Harness, email: string, name = ''): Promise<{ cookie: string; id: string }> {
  const res = await call(h, 'POST', '/api/auth/dev', { body: { email, name } });
  if (res.status !== 200) throw new Error(`dev sign-in answered ${res.status}`);
  const session = setCookies(res).get('trip_session');
  if (!session) throw new Error('no session cookie');
  const { account } = await json(res);
  return { cookie: `trip_session=${session.value}`, id: account.id };
}

const DAY = '2030-05-02';

export function event(id: string, over: Partial<TripEvent> = {}): TripEvent {
  return {
    id,
    date: DAY,
    pos: 'i',
    partId: null,
    start: null,
    end: null,
    estMin: null,
    title: id,
    categoryId: 'activity',
    placeId: null,
    backupOf: null,
    cost: null,
    booking: NO_BOOKING,
    url: '',
    notes: '',
    ...over,
  };
}

/** A small made-up trip. */
export function sampleTrip(id = 'tr-sample'): TripState {
  return {
    trip: {
      id,
      name: 'Coast walk',
      tz: 'Europe/Lisbon',
      startDate: '2030-05-01',
      endDate: '2030-05-05',
      currency: 'EUR',
      usesParts: true,
      parts: DEFAULT_PARTS,
      categories: DEFAULT_CATEGORIES,
    },
    days: { [DAY]: { date: DAY, label: 'Cliffs', notes: '' } },
    events: {
      'ev-lighthouse': event('ev-lighthouse', { title: 'Lighthouse', start: 600, end: 660, pos: 'c' }),
      'ev-picnic': event('ev-picnic', { title: 'Picnic', categoryId: 'meal', partId: 'midday', pos: 'm' }),
    },
    places: {
      'pl-cove': { id: 'pl-cove', name: 'Quiet cove', nameLocal: '', lat: 38.7, lng: -9.4, address: '', url: '', notes: '', located: 'manual' },
    },
    stays: {
      'stay-hut': { id: 'stay-hut', name: 'Beach hut', placeId: 'pl-cove', checkIn: '2030-05-01', nights: 2, cost: null, url: '', notes: '' },
    },
  };
}

/** Uploads a trip as `cookie` and answers its id. */
export async function createTrip(h: Harness, cookie: string, state: TripState = sampleTrip()): Promise<string> {
  const res = await call(h, 'POST', '/api/trips', { cookie, body: { state } });
  if (res.status !== 201) throw new Error(`creating a trip answered ${res.status}: ${await res.text()}`);
  return (await json(res)).id;
}

/** A trip with an owner, an editor and a viewer, each signed in. */
export async function tripWithTeam(h: Harness) {
  const owner = await signIn(h, 'owner@example.test', 'Olive Owner');
  const editor = await signIn(h, 'editor@example.test', 'Eddie Editor');
  const viewer = await signIn(h, 'viewer@example.test', 'Vera Viewer');
  const stranger = await signIn(h, 'stranger@example.test', 'Sam Stranger');
  const tripId = await createTrip(h, owner.cookie);
  for (const [who, role] of [
    ['editor@example.test', 'editor'],
    ['viewer@example.test', 'viewer'],
  ] as const) {
    const res = await call(h, 'POST', `/api/trips/${tripId}/invites`, { cookie: owner.cookie, body: { email: who, role } });
    if (res.status !== 201) throw new Error(`invite answered ${res.status}`);
  }
  return { owner, editor, viewer, stranger, tripId };
}

/** The app on a real HTTP server on a free port, with the live connection. */
export async function listen(h: Harness): Promise<{ port: number; server: Server; close: () => Promise<void> }> {
  const server = createAdaptorServer({ fetch: h.trip.app.fetch }) as Server;
  server.on('upgrade', h.trip.upgrade);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    server,
    close: () =>
      new Promise<void>((resolve) => {
        h.trip.close();
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

export interface Socket {
  ws: WebSocket;
  /** Every message received, in order. */
  messages: ServerMessage[];
  /** The next message of this type not yet taken (waits for it). */
  next<T extends ServerMessage['type']>(type: T, timeoutMs?: number): Promise<Extract<ServerMessage, { type: T }>>;
  /** Resolves with the close code and reason. */
  closed: Promise<{ code: number; reason: string }>;
  send(message: unknown): void;
}

/** A live socket to the trip, as a browser on PUBLIC_URL with this cookie. */
export function connect(port: number, tripId: string, cookie?: string, origin: string | null = ORIGIN): Socket {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  if (origin) headers.origin = origin;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/live?trip=${encodeURIComponent(tripId)}`, { headers });
  const messages: ServerMessage[] = [];
  const taken = new Set<number>();
  const waiters: (() => void)[] = [];
  ws.on('message', (data) => {
    messages.push(JSON.parse(String(data)) as ServerMessage);
    for (const wake of waiters.splice(0)) wake();
  });
  ws.on('error', () => {});
  const closed = new Promise<{ code: number; reason: string }>((resolve) => ws.on('close', (code, reason) => resolve({ code, reason: String(reason) })));
  const next = <T extends ServerMessage['type']>(type: T, timeoutMs = 2000) =>
    new Promise<Extract<ServerMessage, { type: T }>>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no "${type}" message within ${timeoutMs} ms; got ${JSON.stringify(messages.map((m) => m.type))}`)), timeoutMs);
      const look = () => {
        const i = messages.findIndex((m, k) => !taken.has(k) && m.type === type);
        if (i >= 0) {
          taken.add(i);
          clearTimeout(timer);
          resolve(messages[i] as Extract<ServerMessage, { type: T }>);
        } else waiters.push(look);
      };
      look();
    });
  return { ws, messages, next, closed, send: (message) => ws.send(JSON.stringify(message)) };
}

/** Waits until `check` holds, or fails after `timeoutMs`. */
export async function until(check: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 5));
  }
}
