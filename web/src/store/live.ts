/**
 * A shared trip, kept in step with the server over one live connection (docs/plan.md §6).
 *
 * The server's copy (`base`, at revision `rev`) is what really happened. What the page shows is
 * that copy with this page's own changes laid on top until the server has taken them
 * (`pending`), so an edit shows at once and others' edits slot in underneath it. The same
 * `applyOp` runs on both ends, so when the server takes a change the page already shows the
 * result.
 *
 * The copy and the changes not yet taken are kept in this browser too, so the trip opens with no
 * connection, and changes made without one are sent when it is back.
 */
import { create } from 'zustand';
import { CLOSE_NOT_FOUND, CLOSE_SIGNED_OUT, MAX_BATCH_OPS, applyOp, canEdit, newId, revertOps } from '@shared';
import type { Batch, ClientMessage, Id, Member, Op, Role, ServerMessage, TripState } from '@shared';
import { ApiError, api } from '../lib/api.ts';
import { notify } from './notify.ts';
import { forgetLocal, showRemote, useTrip } from './trip.ts';
import type { TripLink } from './trip.ts';

/**
 * - opening: fetching a shared trip this browser has no copy of yet
 * - connecting: showing the copy, joining the live connection
 * - live: in step; others' changes come in as they are made
 * - offline: no connection; showing the copy, changes wait to be sent
 * - signed-out: the server no longer knows who this is; changes wait until the person signs in
 */
export type LiveStatus = 'idle' | 'opening' | 'connecting' | 'live' | 'offline' | 'signed-out';

export interface OpenError {
  tripId: Id;
  code: 'signed-out' | 'not-found' | 'offline' | 'unavailable' | 'error';
  message: string;
}

interface LiveStore {
  /** The shared trip open now, or being opened. */
  tripId: Id | null;
  status: LiveStatus;
  /** Why the last try at opening a shared trip failed, for the start screen. */
  error: OpenError | null;
  /** The signed-in person's account id, as the server gave it with the trip. */
  you: Id | null;
  members: Member[];
  /** The people with the trip open right now (account ids). */
  here: Id[];
  /** Changes made here that the server has not taken yet. */
  waiting: number;
  /** When the copy shown was last known to be the server's (ms since 1970). */
  syncedAt: number | null;
}

const IDLE = { tripId: null, status: 'idle', you: null, members: [], here: [], waiting: 0, syncedAt: null } satisfies Omit<LiveStore, 'error'>;

export const useLive = create<LiveStore>(() => ({ ...IDLE, error: null }));

/** True when the open trip may be changed here: a trip of this browser's own, or a shared one as owner or editor. */
export function useCanEdit(): boolean {
  return useTrip((s) => s.role === null || canEdit(s.role));
}

/** True when the trip's name, dates and time zone may be changed here: a trip of this browser's own, or as its owner. */
export function useCanChangeTrip(): boolean {
  return useTrip((s) => s.role === null || s.role === 'owner');
}

// ---------------------------------------------------------------------------------------------
// The copy kept in this browser

const PREFIX = 'trip-planner:shared:';

interface Cached {
  v: 1;
  rev: number;
  base: TripState;
  role: Role;
  /** Changes made here not yet taken by the server, oldest first. */
  pending: Batch[];
  syncedAt: number | null;
  you: Id | null;
  members: Member[];
}

function readCache(id: Id): Cached | null {
  try {
    const raw = localStorage.getItem(PREFIX + id);
    const cached = raw ? (JSON.parse(raw) as Cached) : null;
    if (!cached || cached.v !== 1 || !cached.base?.trip || cached.base.trip.id !== id || !Array.isArray(cached.pending)) return null;
    return cached;
  } catch {
    return null;
  }
}

function writeCache(id: Id, cached: Cached): void {
  try {
    localStorage.setItem(PREFIX + id, JSON.stringify(cached));
  } catch (err) {
    // Storage full or blocked: the trip still works while the page is open.
    console.warn('Could not keep a copy of the shared trip in this browser', err);
  }
}

function forgetCache(id: Id): void {
  try {
    localStorage.removeItem(PREFIX + id);
  } catch {
    // Nothing to do.
  }
}

/** The shared trips this browser keeps a copy of. */
export function cachedTripIds(): Id[] {
  const ids: Id[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(PREFIX)) ids.push(key.slice(PREFIX.length));
    }
  } catch {
    // Storage blocked: there are none.
  }
  return ids;
}

/** The name and dates of a shared trip from the copy kept here, without opening it. */
export function peekCached(id: Id): { name: string; startDate: string; endDate: string; waiting: number } | null {
  const cached = readCache(id);
  if (!cached) return null;
  const { name, startDate, endDate } = cached.base.trip;
  return { name, startDate, endDate, waiting: cached.pending.length };
}

/** Drops every shared trip's copy from this browser (signing out). */
export function forgetAllShared(): void {
  for (const id of cachedTripIds()) forgetCache(id);
}

/**
 * Someone signed in: copies kept here for another account go, the open trip too if it is
 * theirs. Copies of unknown owner (not yet joined) stay; the server decides when they join.
 */
export function forgetSharedOf(others: (you: Id) => boolean): void {
  if (session && session.owner !== null && others(session.owner) && useTrip.getState().role !== null) useTrip.getState().openLocal();
  for (const id of cachedTripIds()) {
    const you = readCache(id)?.you ?? null;
    if (you !== null && others(you)) forgetCache(id);
  }
}

/** Drops one shared trip's copy from this browser: it was deleted, or the person left it. Close it first. */
export function forgetShared(id: Id): void {
  forgetCache(id);
}

// ---------------------------------------------------------------------------------------------
// The live connection

/** This page. Batches from an earlier visit keep the id they were made with. */
const CLIENT = newId('cl');
let seq = 0;

/** Seconds to wait before trying again, by how many tries have failed in a row. */
const RETRY_S = [1, 2, 5, 10, 20, 30];
/** How long to gather the ops of a burst of changes (typing) into one batch. */
const FLUSH_MS = 60;
const PING_MS = 25_000;
/** With nothing heard for this long the connection is taken as dead (a phone that slept). */
const SILENT_MS = 65_000;

function liveUrl(id: Id): string {
  const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${scheme}//${location.host}/api/live?trip=${encodeURIComponent(id)}`;
}

/** The session of the shared trip open now. */
let session: Session | null = null;
/** When the server last refused a change, so a run of refusals makes one message. */
let rejectedAt = 0;
/** Trips this person is leaving or deleting themselves: the server's "gone" needs no message. */
const goingAway = new Map<Id, number>();

/** This person is about to leave or delete trip `id`, so its going needs no message of its own. */
export function expectGone(id: Id): () => void {
  goingAway.set(id, (goingAway.get(id) ?? 0) + 1);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const left = (goingAway.get(id) ?? 1) - 1;
    if (left > 0) goingAway.set(id, left);
    else goingAway.delete(id);
  };
}

/** Who is told when the server says no one is signed in on the live connection (account.ts). */
let signedOutHook: (() => void) | null = null;

export function onLiveSignedOut(fn: () => void): void {
  signedOutHook = fn;
}

class Session implements TripLink {
  readonly id: Id;
  private base: TripState;
  private rev: number;
  private role: Role;
  private pending: Batch[];
  private outbox: Op[] = [];
  private you: Id | null;
  private members: Member[];
  private syncedAt: number | null;
  private ws: WebSocket | null = null;
  /** The server has said hello on the current connection, so batches may go. */
  private ready = false;
  private closed = false;
  /** The trip is no longer this person's: nothing is kept when it closes. */
  private dropped = false;
  private tries = 0;
  /** Waiting out a pause the server asked for. */
  private pausing = false;
  private lastHeard = 0;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private flushTimer: ReturnType<typeof setTimeout> | undefined;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private pingTimer: ReturnType<typeof setInterval> | undefined;

  constructor(id: Id, cached: Cached) {
    this.id = id;
    this.base = cached.base;
    this.rev = cached.rev;
    this.role = cached.role;
    this.pending = cached.pending;
    this.you = cached.you;
    this.members = cached.members;
    this.syncedAt = cached.syncedAt;
  }

  get currentRole(): Role {
    return this.role;
  }

  /** The account this trip was opened for, once the server has said. */
  get owner(): Id | null {
    return this.you;
  }

  /** The server's copy with this page's changes on top. */
  view(): TripState {
    let state = this.base;
    for (const b of this.pending) state = b.ops.reduce(applyOp, state);
    return this.outbox.reduce(applyOp, state);
  }

  // TripLink -----------------------------------------------------------------------------------

  send(ops: Op[]): void {
    if (this.closed || ops.length === 0) return;
    this.outbox.push(...ops);
    this.flushTimer ??= setTimeout(() => this.flush(true), FLUSH_MS);
    this.publish();
  }

  close(): void {
    if (this.closed) return;
    // What was gathered goes now, before the connection closes, so others see it.
    this.flush(true);
    this.closed = true;
    if (this.dropped) forgetCache(this.id);
    else this.saveNow();
    clearTimeout(this.retryTimer);
    clearTimeout(this.saveTimer);
    clearInterval(this.pingTimer);
    const ws = this.ws;
    this.ws = null;
    this.ready = false;
    ws?.close(1000);
    if (session === this) {
      session = null;
      useLive.setState({ ...IDLE });
    }
  }

  // Connection ---------------------------------------------------------------------------------

  connect(): void {
    if (this.closed || this.ws) return;
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    let ws: WebSocket;
    try {
      ws = new WebSocket(liveUrl(this.id));
    } catch {
      this.lost();
      return;
    }
    this.ws = ws;
    this.ready = false;
    this.lastHeard = Date.now();
    if (useLive.getState().status !== 'live') this.publish('connecting');
    ws.onmessage = (e) => {
      if (this.ws !== ws) return;
      this.lastHeard = Date.now();
      let msg: ServerMessage;
      try {
        msg = JSON.parse(String(e.data)) as ServerMessage;
      } catch {
        return;
      }
      this.receive(msg);
    };
    ws.onclose = (e) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.ready = false;
      clearInterval(this.pingTimer);
      if (this.closed) return;
      if (e.code === CLOSE_SIGNED_OUT) {
        this.publish('signed-out');
        signedOutHook?.();
        return;
      }
      if (e.code === CLOSE_NOT_FOUND) {
        this.drop('removed');
        return;
      }
      this.lost();
    };
    clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => {
      if (this.ws !== ws) return;
      if (Date.now() - this.lastHeard > SILENT_MS) {
        // Half-open: nothing will come. Start again rather than wait for the close.
        this.ws = null;
        this.ready = false;
        ws.close();
        this.lost();
        return;
      }
      if (ws.readyState === WebSocket.OPEN) this.post({ type: 'ping' });
    }, PING_MS);
  }

  /** Tries again at once: the network came back, the page came to the front, or the person signed in. */
  wake(): void {
    // A pause the server asked for (busy) is kept; otherwise try at once.
    if (this.closed || this.ws || this.pausing) return;
    this.connect();
  }

  /** The browser says the network is gone: show it now rather than when the pings stop. */
  dropNow(): void {
    const ws = this.ws;
    if (this.closed || !ws) return;
    this.ws = null;
    this.ready = false;
    clearInterval(this.pingTimer);
    ws.close();
    this.lost();
  }

  private lost(): void {
    this.publish('offline');
    const wait = (RETRY_S[Math.min(this.tries, RETRY_S.length - 1)] ?? 30) * 1000;
    this.tries++;
    clearTimeout(this.retryTimer);
    // A little spread, so a server coming back isn't met by everyone at the same instant.
    this.retryTimer = setTimeout(() => this.connect(), wait * (0.8 + Math.random() * 0.4));
  }

  private post(msg: ClientMessage): void {
    try {
      this.ws?.send(JSON.stringify(msg));
    } catch {
      // The close that follows starts over.
    }
  }

  /** Moves the gathered ops into batches, and sends them when the server is ready for them. */
  private flush(transmit: boolean): void {
    clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
    while (this.outbox.length > 0) {
      const batch: Batch = { client: CLIENT, batch: ++seq, ops: this.outbox.splice(0, MAX_BATCH_OPS) };
      this.pending.push(batch);
      if (transmit && this.ready) this.post({ type: 'ops', ...batch });
    }
    this.publish();
    this.saveSoon();
  }

  private receive(msg: ServerMessage): void {
    switch (msg.type) {
      case 'hello': {
        // Changes kept here for someone else who was signed in on this browser are not this
        // person's to send.
        if (this.you && this.you !== msg.you) {
          this.pending = [];
          this.outbox = [];
        }
        this.base = msg.state;
        this.rev = msg.rev;
        this.role = msg.role;
        this.you = msg.you;
        this.members = msg.members;
        this.syncedAt = Date.now();
        this.ready = true;
        this.tries = 0;
        this.flush(false);
        // Everything not yet taken goes again. The server knows the ones it already has.
        for (const b of this.pending) this.post({ type: 'ops', ...b });
        useLive.setState({ here: msg.here });
        this.show(true);
        this.publish('live');
        this.saveSoon();
        return;
      }
      case 'ops': {
        if (msg.rev <= this.rev) return;
        if (msg.rev !== this.rev + 1) {
          // Something was missed: start over from the server's copy.
          this.restart();
          return;
        }
        this.base = msg.ops.reduce(applyOp, this.base);
        this.rev = msg.rev;
        this.syncedAt = Date.now();
        const own = this.take(msg.client, msg.batch);
        // A change of this page's own is already shown as it now is; only others' need showing.
        if (!own) this.show(true);
        this.publish();
        this.saveSoon();
        return;
      }
      case 'ack': {
        if (this.take(msg.client, msg.batch)) this.show(false);
        this.publish();
        this.saveSoon();
        return;
      }
      case 'reject': {
        if (msg.reason === 'busy') {
          // Too much at once (a long queue sent again): nothing is lost. Start over in a moment;
          // the server takes what it can each time and knows what it already has.
          this.backOff();
          return;
        }
        if (this.take(msg.client, msg.batch)) this.show(false);
        this.publish();
        this.saveSoon();
        // Several refused at once (sent while offline, say) make one message.
        if (Date.now() - rejectedAt > 3000) notify({ text: `A change could not be saved: ${msg.message}`, tone: 'error' });
        rejectedAt = Date.now();
        return;
      }
      case 'members':
        this.members = msg.members;
        this.publish();
        this.saveSoon();
        return;
      case 'here':
        useLive.setState({ here: msg.here });
        return;
      case 'role':
        this.role = msg.role;
        this.show(false);
        this.saveSoon();
        return;
      case 'gone':
        this.drop(msg.reason);
        return;
      case 'pong':
        return;
    }
  }

  /** Takes a batch out of `pending`. True when it was there. */
  private take(client: string, batch: number): boolean {
    const at = this.pending.findIndex((b) => b.client === client && b.batch === batch);
    if (at < 0) return false;
    this.pending.splice(at, 1);
    return true;
  }

  /** Drops the connection and joins again after a pause, keeping everything not yet taken. */
  private backOff(): void {
    if (this.retryTimer) return;
    const ws = this.ws;
    this.ws = null;
    this.ready = false;
    clearInterval(this.pingTimer);
    ws?.close();
    this.publish('connecting');
    this.pausing = true;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      this.pausing = false;
      this.connect();
    }, 2000);
  }

  private restart(): void {
    const ws = this.ws;
    this.ws = null;
    this.ready = false;
    ws?.close();
    this.connect();
  }

  /** The trip is no longer this person's. */
  private drop(reason: 'removed' | 'deleted'): void {
    const name = this.base.trip.name;
    this.dropped = true;
    if (!goingAway.has(this.id)) {
      const text = reason === 'removed' ? `You are no longer on ${name}.` : this.role === 'owner' ? `${name} was deleted.` : `${name} was deleted by its owner.`;
      notify({ text, tone: reason === 'deleted' && this.role === 'owner' ? undefined : 'error' });
    }
    if (session === this && useTrip.getState().state?.trip.id === this.id) useTrip.getState().close();
    this.close();
  }

  /** Lays the trip as it now is into the screens. `others`: it holds someone else's change. */
  private show(others: boolean): void {
    if (this.closed) return;
    showRemote(this.view(), this.role, others);
  }

  private publish(status?: LiveStatus): void {
    if (session !== this) return;
    useLive.setState({
      ...(status ? { status } : {}),
      you: this.you,
      members: this.members,
      waiting: this.pending.length + (this.outbox.length > 0 ? 1 : 0),
      syncedAt: this.syncedAt,
    });
  }

  private saveSoon(): void {
    if (this.closed) return;
    this.saveTimer ??= setTimeout(() => this.saveNow(), 500);
  }

  saveNow(): void {
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    if (this.dropped) return;
    // Sent too when connected: this stops the wait for the rest of the burst, and nothing else
    // would send it until the connection starts again.
    this.flush(true);
    writeCache(this.id, { v: 1, rev: this.rev, base: this.base, role: this.role, pending: this.pending, syncedAt: this.syncedAt, you: this.you, members: this.members });
  }
}

function start(id: Id, cached: Cached): void {
  const s = new Session(id, cached);
  session = s;
  useLive.setState({ ...IDLE, tripId: id, status: 'connecting', error: null, you: cached.you, members: cached.members, waiting: cached.pending.length, syncedAt: cached.syncedAt });
  useTrip.getState().openShared(s.view(), cached.role, s);
  s.connect();
}

/**
 * Opens a shared trip: at once from the copy kept here, else fetched from the server first.
 * False when it could not be opened; `useLive().error` says why.
 */
export async function openSharedTrip(id: Id): Promise<boolean> {
  if (session?.id === id) return true;
  const cached = readCache(id);
  if (cached) {
    opening = null;
    start(id, cached);
    return true;
  }
  // The trip open now stays open, and in step, until this one is here. With none open, the
  // start screen says this one is being opened.
  const token = {};
  opening = token;
  if (!session) useLive.setState({ ...IDLE, tripId: id, status: 'opening', error: null });
  try {
    const got = await api.trip(id);
    if (opening !== token) return false;
    opening = null;
    start(id, { v: 1, rev: got.rev, base: got.state, role: got.role, pending: [], syncedAt: Date.now(), you: null, members: [] });
    return true;
  } catch (err) {
    if (opening !== token) return false;
    opening = null;
    const code = err instanceof ApiError ? err.code : 'error';
    const error: OpenError = {
      tripId: id,
      code: code === 'signed-out' || code === 'not-found' || code === 'offline' || code === 'unavailable' ? code : 'error',
      message:
        code === 'not-found'
          ? 'That trip is not shared with this account.'
          : code === 'signed-out'
            ? 'Sign in to open this trip.'
            : err instanceof Error
              ? err.message
              : 'The trip could not be opened.',
    };
    if (session) notify({ text: error.message, tone: 'error' });
    else useLive.setState({ ...IDLE, error });
    return false;
  }
}

/** The latest try at opening a shared trip that has to be fetched first; an older one that ends later is ignored. */
let opening: object | null = null;

/** Forgets why the last shared trip could not be opened. */
export function clearOpenError(): void {
  useLive.setState({ error: null });
}

/**
 * Puts the trip of this browser on the server, in the signed-in person's account, and opens it
 * from there. The browser's own copy is moved out of the way (kept once, quietly, in case), so
 * there are never two copies being changed apart. Returns the trip's id on the server.
 */
export async function moveToAccount(): Promise<Id> {
  const { state, role } = useTrip.getState();
  if (!state || role !== null) throw new Error('Only a trip of this browser can be moved to an account.');
  const { id, rev } = await api.createTrip(state);
  // Changes made while it went up are made on the server's copy too.
  const latest = useTrip.getState();
  const since = latest.role === null && latest.state && latest.state !== state && latest.state.trip.id === state.trip.id ? latest.state : null;
  const placed = id === state.trip.id ? state : { ...state, trip: { ...state.trip, id } };
  const cached: Cached = { v: 1, rev, base: placed, role: 'owner', pending: [], syncedAt: Date.now(), you: null, members: [] };
  writeCache(id, cached);
  start(id, cached);
  if (since) {
    const ops = revertOps(since, state);
    if (ops.length > 0) useTrip.getState().dispatch(ops, { label: 'Edit' });
  }
  forgetLocal(since ?? state);
  return id;
}

/** Tries the live connection again now, if one is waiting to (after signing in, or the network coming back). */
export function wakeLive(): void {
  session?.wake();
}

/** Writes the open shared trip's copy at once (the page is being left). */
export function saveLive(): void {
  session?.saveNow();
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', wakeLive);
  window.addEventListener('offline', () => session?.dropNow());
  window.addEventListener('pagehide', saveLive);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saveLive();
    else wakeLive();
  });
}
