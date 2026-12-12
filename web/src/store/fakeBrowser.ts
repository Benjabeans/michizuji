/**
 * For tests only: a browser the stores can run in under Node, with the parts shared trips use
 * (storage, the address, the live connection and the trip server) held where a test can see and
 * drive them. Each `visit` loads the stores afresh, as a page load does, on the same storage, so
 * a test can leave the page and come back to it.
 *
 * Use with fake timers (`vi.useFakeTimers()`): a page's timers die with it when it is left.
 */
import { vi } from 'vitest';
import { DEFAULT_CATEGORIES, DEFAULT_PARTS, NO_BOOKING, encodePath } from '@shared';
import type { ClientMessage, EventRoute, Member, Op, Place, Role, RouteLeg, ServerMessage, Transport, TripEvent, TripState } from '@shared';
import type { Note } from './notify.ts';

// ---------------------------------------------------------------------------------------------
// Made-up trips

export const DAY = '2030-05-02';

export function event(id: string, over: Partial<TripEvent> = {}): TripEvent {
  return { id, date: DAY, pos: 'i', partId: null, start: null, end: null, estMin: null, title: id, categoryId: null, placeId: null, backupOf: null, cost: null, booking: NO_BOOKING, url: '', notes: '', ...over };
}

type Spot = { lat: number; lng: number };

export function place(id: string, lat: number, lng: number): Place & Spot {
  return { id, name: id, nameLocal: '', lat, lng, address: '', url: '', notes: '', located: 'search' };
}

/** A small trip: two events on one day and a place. */
export function smallTrip(id: string, name = 'Lakes weekend'): TripState {
  return {
    trip: { id, name, tz: 'Europe/Zurich', startDate: '2030-05-01', endDate: '2030-05-04', currency: 'EUR', usesParts: true, parts: DEFAULT_PARTS, categories: DEFAULT_CATEGORIES },
    days: {},
    events: {
      a: event('a', { pos: 'b', start: 600, end: 660, title: 'Boat' }),
      b: event('b', { pos: 'c', start: 780, end: 840, title: 'Museum' }),
    },
    places: { p1: place('p1', 46.01, 8.95) },
    stays: {},
  };
}

const spots = { hotel: place('hotel', 35, 139), p1: place('p1', 35.01, 139), p2: place('p2', 35.02, 139) };
const at = (p: Spot): Spot => ({ lat: p.lat, lng: p.lng });

function legs(from: Spot, to: Spot): RouteLeg[] {
  return [
    { mode: 'walk', line: '', code: '', toward: '', operator: '', from: '', to: 'Station', start: 595, end: 600, stops: 0, color: null, path: encodePath([[from.lat, from.lng], [from.lat, from.lng]]) },
    { mode: 'rail', line: 'Loop Line', code: 'L', toward: 'Harbour', operator: 'City Rail', from: 'Station', to: '', start: 600, end: 630, stops: 3, color: '#80c747', path: encodePath([[from.lat, from.lng], [to.lat, to.lng]]) },
  ];
}
const route = (from: Spot, to: Spot): EventRoute => ({ source: 'transitous', date: DAY, from: at(from), to: at(to), legs: legs(from, to) });
const kept = (from: Spot, to: Spot): Transport => ({ kind: 'route', title: '', start: null, end: null, estMin: null, route: route(from, to), cost: null, booking: NO_BOOKING, notes: '' });

/**
 * A trip whose stretches have kept routes: the hotel to a (on a), a to b (on b), b back to the
 * hotel (on the day). Moving b's start takes the route to b away.
 */
export function routedTrip(id: string): TripState {
  return {
    trip: { id, name: 'Harbour days', tz: 'Asia/Tokyo', startDate: '2030-05-01', endDate: '2030-05-05', currency: 'USD', usesParts: true, parts: DEFAULT_PARTS, categories: DEFAULT_CATEGORIES },
    days: { [DAY]: { date: DAY, label: '', notes: '', outbound: kept(spots.p2, spots.hotel) } },
    events: {
      a: event('a', { pos: 'b', start: 600, end: 660, placeId: 'p1', inbound: kept(spots.hotel, spots.p1) }),
      b: event('b', { pos: 'c', start: 780, end: 840, placeId: 'p2', inbound: kept(spots.p1, spots.p2) }),
    },
    places: { ...spots },
    stays: { h: { id: 'h', name: 'h', placeId: 'hotel', checkIn: '2030-05-01', nights: 2, cost: null, url: '', notes: '' } },
  };
}

export const ME: Member = { id: 'ac-me', name: 'Robin Vale', role: 'owner' };
export const OTHER: Member = { id: 'ac-other', name: 'Kit Marsh', role: 'editor' };

// ---------------------------------------------------------------------------------------------
// The browser's parts

/** localStorage, held in a map. */
export class FakeStorage {
  readonly kept = new Map<string, string>();
  get length(): number {
    return this.kept.size;
  }
  key(i: number): string | null {
    return [...this.kept.keys()][i] ?? null;
  }
  getItem(k: string): string | null {
    return this.kept.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.kept.set(k, String(v));
  }
  removeItem(k: string): void {
    this.kept.delete(k);
  }
  clear(): void {
    this.kept.clear();
  }
  /** What a key holds, read as JSON. */
  json<T = unknown>(k: string): T | null {
    const raw = this.kept.get(k);
    return raw === undefined ? null : (JSON.parse(raw) as T);
  }
}

/** Something with event listeners a test can fire: the window or the document. */
export class FakeTarget {
  private readonly listeners = new Map<string, Set<(e: unknown) => void>>();
  addEventListener(type: string, fn: (e: unknown) => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
  }
  removeEventListener(type: string, fn: (e: unknown) => void): void {
    this.listeners.get(type)?.delete(fn);
  }
  fire(type: string, fields: Record<string, unknown> = {}): void {
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn({ type, ...fields });
  }
}

export class FakeDocument extends FakeTarget {
  visibilityState: 'visible' | 'hidden' = 'visible';
  readonly documentElement = { dataset: {} as Record<string, string> };
}

/** The live connection's far end, driven by the test. Closing it from the page fires `onclose` at once. */
export class FakeSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  readonly url: string;
  readyState = 0;
  /** Every message the page sent, oldest first. */
  readonly sent: ClientMessage[] = [];
  /** The code the page closed it with, when it did. */
  closedWith: number | null = null;
  onopen: ((e: unknown) => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;

  constructor(url: string) {
    this.url = url;
  }

  send(data: string): void {
    if (this.readyState !== 1) throw new Error('InvalidStateError: not open');
    this.sent.push(JSON.parse(data) as ClientMessage);
  }

  close(code = 1005): void {
    if (this.readyState >= 2) return;
    this.readyState = 3;
    this.closedWith = code;
    this.onclose?.({ code });
  }

  // The server's side --------------------------------------------------------------------------

  accept(): this {
    this.readyState = 1;
    this.onopen?.({});
    return this;
  }

  say(msg: ServerMessage): void {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }

  /** The connection ends from the far side (or the network). */
  hangUp(code = 1006): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.({ code });
  }

  /** The batches of ops the page sent, oldest first. */
  get batches(): Extract<ClientMessage, { type: 'ops' }>[] {
    return this.sent.filter((m): m is Extract<ClientMessage, { type: 'ops' }> => m.type === 'ops');
  }

  get open(): boolean {
    return this.readyState === 1;
  }
}

export type Reply = { status?: number; json?: unknown; text?: string; type?: string } | 'network-down';
type Handler = (body: unknown, path: string) => Reply | Promise<Reply>;

/** The trip server's HTTP side: replies by "METHOD /path", 404 JSON for anything else. */
export class FakeServer {
  readonly calls: { method: string; path: string; body: unknown; init: RequestInit | undefined }[] = [];
  private readonly routes = new Map<string, Handler>();

  on(route: string, reply: Reply | Handler): this {
    this.routes.set(route, typeof reply === 'function' ? reply : () => reply);
    return this;
  }

  readonly fetch = async (input: unknown, init?: RequestInit): Promise<unknown> => {
    const path = String(input);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    this.calls.push({ method, path, body, init });
    const handler = this.routes.get(`${method} ${path}`);
    const reply = handler ? await handler(body, path) : { status: 404, json: { error: 'not-found', message: 'No such route' } };
    if (reply === 'network-down') throw new TypeError('Failed to fetch');
    const status = reply.status ?? 200;
    const type = reply.type ?? (reply.text !== undefined ? 'text/html' : 'application/json; charset=utf-8');
    const text = reply.text ?? JSON.stringify(reply.json ?? {});
    // A plain object, not a Response: reading a real body leans on timers the test may have faked.
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? type : null) },
      json: async () => JSON.parse(text) as unknown,
    };
  };

  /** The calls made to one route. */
  callsTo(route: string): { body: unknown }[] {
    return this.calls.filter((c) => `${c.method} ${c.path}` === route);
  }
}

class FakeAddress {
  url: URL;
  readonly assign = vi.fn((to: string) => {
    this.url = new URL(to, this.url);
  });
  constructor(href: string) {
    this.url = new URL(href);
  }
  get href(): string {
    return this.url.href;
  }
  get search(): string {
    return this.url.search;
  }
  get pathname(): string {
    return this.url.pathname;
  }
  get protocol(): string {
    return this.url.protocol;
  }
  get host(): string {
    return this.url.host;
  }
  get origin(): string {
    return this.url.origin;
  }
}

// ---------------------------------------------------------------------------------------------
// The browser

export interface Page {
  trip: typeof import('./trip.ts');
  live: typeof import('./live.ts');
  account: typeof import('./account.ts');
  boot: typeof import('./boot.ts');
  /** What the page has said to the person, oldest first. */
  said: Note[];
  window: FakeTarget;
  document: FakeDocument;
}

export class FakeBrowser {
  readonly storage = new FakeStorage();
  readonly server = new FakeServer();
  /** Every live connection the page opened, oldest first. */
  readonly sockets: FakeSocket[] = [];
  readonly address: FakeAddress;
  readonly history = {
    state: null as unknown,
    replaceState: vi.fn((state: unknown, _title: string, url?: string | URL | null) => {
      this.history.state = state;
      if (url != null) this.address.url = new URL(String(url), this.address.url);
    }),
  };
  page: Page | null = null;

  constructor(href = 'https://trips.example.test/') {
    this.address = new FakeAddress(href);
  }

  /** The `?trip=` of the address, or null. */
  get tripInAddress(): string | null {
    return this.address.url.searchParams.get('trip');
  }

  /** The newest live connection. */
  get socket(): FakeSocket {
    const ws = this.sockets.at(-1);
    if (!ws) throw new Error('No live connection was opened');
    return ws;
  }

  /**
   * Loads the page (again): the last one is left first, as a reload does (pagehide, then its
   * timers die). `href` goes to another address first. Does not boot: call `page.boot.boot()`.
   */
  async visit(href?: string): Promise<Page> {
    if (this.page) this.leave();
    if (href) this.address.url = new URL(href, this.address.url);
    vi.resetModules();
    const win = new FakeTarget();
    const doc = new FakeDocument();
    const sockets = this.sockets;
    vi.stubGlobal('localStorage', this.storage);
    vi.stubGlobal('location', this.address);
    vi.stubGlobal('history', this.history);
    vi.stubGlobal('window', win);
    vi.stubGlobal('document', doc);
    vi.stubGlobal('fetch', this.server.fetch);
    vi.stubGlobal(
      'WebSocket',
      class extends FakeSocket {
        constructor(url: string) {
          super(url);
          sockets.push(this);
        }
      },
    );
    const account = await import('./account.ts');
    const trip = await import('./trip.ts');
    const live = await import('./live.ts');
    const boot = await import('./boot.ts');
    const notify = await import('./notify.ts');
    const said: Note[] = [];
    notify.setNotifySink((note) => said.push(note));
    this.page = { trip, live, account, boot, said, window: win, document: doc };
    return this.page;
  }

  /** The page is left: it saves what it keeps, and its timers stop. */
  leave(): void {
    if (!this.page) return;
    this.page.document.visibilityState = 'hidden';
    this.page.document.fire('visibilitychange');
    this.page.window.fire('pagehide');
    vi.clearAllTimers();
    this.page = null;
  }

  /** Answers the newest connection as the server does on joining: open, then hello. */
  hello(state: TripState, options: { rev?: number; role?: Role; you?: string; members?: Member[]; here?: string[] } = {}): FakeSocket {
    const ws = this.socket;
    if (!ws.open) ws.accept();
    ws.say({ type: 'hello', rev: options.rev ?? 0, state, role: options.role ?? 'owner', you: options.you ?? ME.id, members: options.members ?? [ME], here: options.here ?? [ME.id] });
    return ws;
  }
}

/** Lets promises that are already settled run their follow-ups. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

/** Ops as the server sends them on to everyone: one batch, applied at `rev`. */
export function opsFrom(by: string, client: string, batch: number, rev: number, ops: Op[]): ServerMessage {
  return { type: 'ops', rev, ops, by, client, batch };
}
