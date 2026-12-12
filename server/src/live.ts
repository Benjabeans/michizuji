/**
 * The live connection (docs/plan.md §6): one WebSocket per open trip page. The server sends
 * the whole trip on connect, then every edit it applies, to everyone on the trip. Edits on a
 * trip are handled one at a time, in the order they arrive: everything here is synchronous,
 * so one batch is applied and stored before the next is looked at.
 *
 * While a trip has sockets open, its state is kept parsed in memory; it is read from the
 * database again when the first socket connects.
 *
 * Editors are trusted with the plan, not with the server: what one account may send is
 * limited (batches per socket, bytes per account, sockets per account), and a trip's stored
 * history is kept within a size, so no one can fill the disk or keep the server busy.
 */
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import type { RawData } from 'ws';
import {
  applyOp,
  checkOps,
  CLOSE_NOT_FOUND,
  CLOSE_SIGNED_OUT,
  MAX_MESSAGE_BYTES,
  MAX_TRIP_BYTES,
  opAllowed,
  validateState,
} from '../../shared/src/index.ts';
import type { Id, RejectReason, Role, ServerMessage, TripState } from '../../shared/src/index.ts';
import type { Deps } from './http.ts';
import { isRecord } from './http.ts';
import { membersFor, memberRows, roleOf } from './members.ts';
import { findSession, sessionValid, tokenFromCookieHeader } from './sessions.ts';

export interface LiveLimits {
  /** Batches one socket may send per second, on average. */
  batchesPerSecond: number;
  /** Batches one socket may send at once: a page sending what it had waiting after a reconnect. */
  batchBurst: number;
  /** Bytes one account may send per second over all its sockets, on average. */
  bytesPerSecond: number;
  /** Bytes one account may send at once. */
  byteBurst: number;
  /** Sockets one account may have open at once, over all trips. */
  socketsPerAccount: number;
  /** When a trip's stored edits pass this many bytes, the oldest are let go… */
  historyBytes: number;
  /** …down to this many. Enough to know a batch sent again long after. */
  keepHistoryBytes: number;
  heartbeatMs: number;
}

export const LIMITS: LiveLimits = {
  batchesPerSecond: 30,
  batchBurst: 120,
  bytesPerSecond: 1024 * 1024,
  byteBurst: 16 * 1024 * 1024,
  socketsPerAccount: 20,
  historyBytes: 20 * 1024 * 1024,
  keepHistoryBytes: 10 * 1024 * 1024,
  heartbeatMs: 30_000,
};

const MAX_CLIENT_ID = 100;
/** Policy violation: a message that is not part of the protocol. */
const CLOSE_PROTOCOL = 1008;
const CLOSE_GOING_AWAY = 1001;
const CLOSE_SERVER_ERROR = 1011;
/** Try again later: too many sockets, or too much sent. */
const CLOSE_TRY_LATER = 1013;

/** A token bucket: `capacity` at once, topped up by `perSecond`. */
class Allowance {
  private left: number;
  private at: number;
  private readonly capacity: number;
  private readonly perSecond: number;

  constructor(capacity: number, perSecond: number, now: number) {
    this.capacity = capacity;
    this.perSecond = perSecond;
    this.left = capacity;
    this.at = now;
  }

  take(amount: number, now: number): boolean {
    this.left = Math.min(this.capacity, this.left + (Math.max(0, now - this.at) * this.perSecond) / 1000);
    this.at = now;
    if (this.left < amount) return false;
    this.left -= amount;
    return true;
  }
}

interface Conn {
  ws: WebSocket;
  tripId: Id;
  accountId: Id;
  sessionId: string;
  role: Role;
  alive: boolean;
  closed: boolean;
  batches: Allowance;
}

interface LiveTrip {
  id: Id;
  state: TripState;
  rev: number;
  conns: Set<Conn>;
  /** The `here` list last sent, joined, to tell when it changes. */
  here: string;
  /** About how many bytes of edits the trip's history holds. */
  historyBytes: number;
}

function send(conn: Conn, message: ServerMessage | string): void {
  if (conn.closed || conn.ws.readyState !== WebSocket.OPEN) return;
  conn.ws.send(typeof message === 'string' ? message : JSON.stringify(message));
}

function describe(e: unknown): string {
  return e instanceof Error ? e.message : 'unknown error';
}

export class Live {
  private readonly trips = new Map<Id, LiveTrip>();
  private readonly sessions = new Map<string, Set<Conn>>();
  private readonly accounts = new Map<Id, Set<Conn>>();
  /** Bytes each account may still send. Kept after its sockets close, so reconnecting doesn't top it up. */
  private readonly bytes = new Map<Id, Allowance>();
  private readonly wss: WebSocketServer;
  private readonly heartbeat: ReturnType<typeof setInterval>;
  private readonly d: Deps;
  private readonly limits: LiveLimits;

  constructor(d: Deps, limits: Partial<LiveLimits> = {}) {
    this.d = d;
    this.limits = { ...LIMITS, ...limits };
    this.wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES, clientTracking: false });
    this.heartbeat = setInterval(() => this.beat(), this.limits.heartbeatMs);
    this.heartbeat.unref();
  }

  /** For the HTTP server's `upgrade` event. Never throws: an error here would end the process. */
  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    socket.on('error', () => socket.destroy());
    try {
      let url: URL;
      try {
        url = new URL(req.url ?? '/', 'http://upgrade.invalid');
      } catch {
        return refuse(socket, 400, 'Bad Request');
      }
      if (url.pathname !== '/api/live') return refuse(socket, 404, 'Not Found');
      const origin = req.headers.origin;
      if (!origin || !this.d.config.origins.has(origin)) return refuse(socket, 403, 'Forbidden');
      const tripId = url.searchParams.get('trip') ?? '';
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        ws.on('error', () => {});
        try {
          this.connect(ws, req, tripId);
        } catch (e) {
          this.d.log(`live connection failed: ${describe(e)}`);
          ws.close(CLOSE_SERVER_ERROR, 'server error');
        }
      });
    } catch (e) {
      this.d.log(`live upgrade failed: ${describe(e)}`);
      socket.destroy();
    }
  }

  private connect(ws: WebSocket, req: IncomingMessage, tripId: Id): void {
    const found = findSession(this.d, tokenFromCookieHeader(this.d.config, req.headers.cookie));
    if (!found) return ws.close(CLOSE_SIGNED_OUT, 'signed out');
    const accountId = found.auth.account.id;
    const role = tripId ? roleOf(this.d, tripId, accountId) : null;
    if (!role) return ws.close(CLOSE_NOT_FOUND, 'not found');
    if ((this.accounts.get(accountId)?.size ?? 0) >= this.limits.socketsPerAccount) return ws.close(CLOSE_TRY_LATER, 'too many connections');
    const trip = this.load(tripId);
    if (!trip) return ws.close(CLOSE_NOT_FOUND, 'not found');

    const conn: Conn = {
      ws,
      tripId,
      accountId,
      sessionId: found.auth.sessionId,
      role,
      alive: true,
      closed: false,
      batches: new Allowance(this.limits.batchBurst, this.limits.batchesPerSecond, this.d.now()),
    };
    trip.conns.add(conn);
    add(this.sessions, conn.sessionId, conn);
    add(this.accounts, accountId, conn);

    ws.on('pong', () => (conn.alive = true));
    ws.on('message', (data, isBinary) => {
      try {
        this.onMessage(conn, data, isBinary);
      } catch (e) {
        this.d.log(`live message failed on trip ${conn.tripId}: ${describe(e)}`);
        this.end(conn, CLOSE_SERVER_ERROR, 'server error');
      }
    });
    ws.on('close', () => this.drop(conn));

    const here = this.hereOf(trip);
    send(conn, { type: 'hello', rev: trip.rev, state: trip.state, role, you: accountId, members: membersFor(memberRows(this.d, tripId), role), here });
    this.pushHere(trip, conn);
  }

  /** The trip as kept in memory, read from the database when no socket has it open. */
  private load(tripId: Id): LiveTrip | null {
    const open = this.trips.get(tripId);
    if (open) return open;
    const row = this.d.store.get<{ state: string; rev: number }>('SELECT state, rev FROM trips WHERE id = ?', tripId);
    if (!row) return null;
    const history = this.d.store.get<{ n: number }>('SELECT coalesce(sum(length(ops)), 0) AS n FROM ops WHERE trip_id = ?', tripId)!.n;
    const trip: LiveTrip = { id: tripId, state: JSON.parse(row.state) as TripState, rev: row.rev, conns: new Set(), here: '', historyBytes: history };
    this.trips.set(tripId, trip);
    return trip;
  }

  private onMessage(conn: Conn, data: RawData, isBinary: boolean): void {
    if (conn.closed) return;
    conn.alive = true;
    if (isBinary) return this.end(conn, CLOSE_PROTOCOL, 'text only');
    const bytes = Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data);
    // Counted before it is read, so a flood costs the sender, not the server.
    let allowance = this.bytes.get(conn.accountId);
    if (!allowance) this.bytes.set(conn.accountId, (allowance = new Allowance(this.limits.byteBurst, this.limits.bytesPerSecond, this.d.now())));
    if (!allowance.take(bytes.byteLength, this.d.now())) return this.end(conn, CLOSE_TRY_LATER, 'too much at once');
    let message: unknown;
    try {
      message = JSON.parse(bytes.toString('utf8'));
    } catch {
      return this.end(conn, CLOSE_PROTOCOL, 'not JSON');
    }
    if (!isRecord(message)) return this.end(conn, CLOSE_PROTOCOL, 'not a message');
    if (message.type === 'ping') return send(conn, { type: 'pong' });
    if (message.type === 'ops') return this.onBatch(conn, message);
    this.end(conn, CLOSE_PROTOCOL, 'unknown message');
  }

  private onBatch(conn: Conn, message: Record<string, unknown>): void {
    const { client, batch } = message;
    if (typeof client !== 'string' || client.length === 0 || client.length > MAX_CLIENT_ID || typeof batch !== 'number' || !Number.isSafeInteger(batch) || batch < 0) {
      return this.end(conn, CLOSE_PROTOCOL, 'a batch needs a client and a batch number');
    }
    const reject = (reason: RejectReason, text: string) => send(conn, { type: 'reject', client, batch, reason, message: text });
    const ack = () => send(conn, { type: 'ack', client, batch });

    if (!conn.batches.take(1, this.d.now())) return reject('busy', 'Too many edits at once. Wait a moment and try again.');
    if (!sessionValid(this.d, conn.sessionId)) return this.end(conn, CLOSE_SIGNED_OUT, 'signed out');
    const role = roleOf(this.d, conn.tripId, conn.accountId);
    const trip = this.trips.get(conn.tripId);
    if (!role || !trip) {
      send(conn, { type: 'gone', reason: trip ? 'removed' : 'deleted' });
      return this.end(conn, CLOSE_NOT_FOUND, 'not found');
    }
    conn.role = role;

    // Sent again (after a reconnect, say) once it was applied: nothing more to do. A batch id
    // counts only for the account that sent it, so no one can spoil another page's ids.
    const done = this.d.store.get('SELECT 1 AS done FROM ops WHERE trip_id = ? AND account_id = ? AND client = ? AND batch = ?', trip.id, conn.accountId, client, batch);
    if (done) return ack();

    const checked = checkOps(message.ops);
    if (!checked.ok) return reject('invalid', checked.error);
    const ops = checked.ops;
    if (ops.some((op) => !opAllowed(role, op))) {
      return reject('role', role === 'viewer' ? 'Viewers can’t change the trip.' : 'Only the trip’s owner can rename it or change its time zone or dates.');
    }

    let next: TripState;
    try {
      next = ops.reduce(applyOp, trip.state);
    } catch {
      return reject('invalid', 'The edit could not be applied.');
    }
    if (next === trip.state) return ack();
    if (next.trip.id !== trip.id) return reject('invalid', 'An edit can’t change the trip’s id.');
    const problems = validateState(next);
    if (problems.length > 0) return reject('invalid', problems[0]!);
    const json = JSON.stringify(next);
    if (Buffer.byteLength(json) > MAX_TRIP_BYTES) return reject('too-big', 'The trip would be larger than the server keeps.');

    const rev = trip.rev + 1;
    const at = this.d.now();
    const stored = JSON.stringify(ops);
    try {
      this.d.store.tx(() => {
        this.d.store.run('INSERT INTO ops (trip_id, rev, account_id, at, client, batch, ops) VALUES (?, ?, ?, ?, ?, ?, ?)', trip.id, rev, conn.accountId, at, client, batch, stored);
        const changed = this.d.store.run('UPDATE trips SET state = ?, rev = ?, updated_at = ? WHERE id = ? AND rev = ?', json, rev, at, trip.id, trip.rev);
        if (changed !== 1) throw new Error('the trip changed underneath the live connection');
      });
    } catch (e) {
      this.d.log(`edit not stored for trip ${trip.id}: ${describe(e)}`);
      return reject('invalid', 'The server could not store the edit.');
    }
    trip.state = next;
    trip.rev = rev;
    trip.historyBytes += stored.length;
    const out = JSON.stringify({ type: 'ops', rev, ops, by: conn.accountId, client, batch } satisfies ServerMessage);
    for (const other of trip.conns) send(other, out);
    if (trip.historyBytes > this.limits.historyBytes) this.trimHistory(trip);
  }

  /** Lets the trip's oldest stored edits go, keeping the newest `keepHistoryBytes`. */
  private trimHistory(trip: LiveTrip): void {
    try {
      const rows = this.d.store.all<{ rev: number; size: number }>('SELECT rev, length(ops) AS size FROM ops WHERE trip_id = ? ORDER BY rev DESC', trip.id);
      let kept = 0;
      let cut = -1;
      for (const row of rows) {
        if (kept + row.size > this.limits.keepHistoryBytes) {
          cut = row.rev;
          break;
        }
        kept += row.size;
      }
      if (cut >= 0) this.d.store.run('DELETE FROM ops WHERE trip_id = ? AND rev <= ?', trip.id, cut);
      trip.historyBytes = kept;
    } catch (e) {
      this.d.log(`history of trip ${trip.id} not trimmed: ${describe(e)}`);
    }
  }

  private hereOf(trip: LiveTrip): Id[] {
    return [...new Set([...trip.conns].map((c) => c.accountId))].sort();
  }

  /** Tells everyone on the trip (but `except`) who has it open, when that has changed. */
  private pushHere(trip: LiveTrip, except?: Conn): void {
    const here = this.hereOf(trip);
    const key = here.join(',');
    if (key === trip.here) return;
    trip.here = key;
    const out = JSON.stringify({ type: 'here', here } satisfies ServerMessage);
    for (const conn of trip.conns) if (conn !== except) send(conn, out);
  }

  /** Forgets a socket that has closed (or is being closed). Safe to call twice. */
  private drop(conn: Conn): void {
    conn.closed = true;
    remove(this.sessions, conn.sessionId, conn);
    remove(this.accounts, conn.accountId, conn);
    const trip = this.trips.get(conn.tripId);
    if (!trip || !trip.conns.delete(conn)) return;
    if (trip.conns.size === 0) this.trips.delete(trip.id);
    else this.pushHere(trip);
  }

  private end(conn: Conn, code: number, reason: string): void {
    this.drop(conn);
    if (conn.ws.readyState === WebSocket.OPEN || conn.ws.readyState === WebSocket.CONNECTING) conn.ws.close(code, reason);
  }

  private connsOf(tripId: Id, accountId?: Id): Conn[] {
    const trip = this.trips.get(tripId);
    if (!trip) return [];
    return [...trip.conns].filter((c) => accountId === undefined || c.accountId === accountId);
  }

  /**
   * Runs a push that follows a change already saved over HTTP. It must not fail the request:
   * what went wrong is logged, and the pages catch up when they next connect.
   */
  private safely(what: string, fn: () => void): void {
    try {
      fn();
    } catch (e) {
      this.d.log(`live ${what} failed: ${describe(e)}`);
    }
  }

  /** Sends the member list to everyone with the trip open, each as their role sees it. */
  pushMembers(tripId: Id): void {
    this.safely('members', () => {
      const conns = this.connsOf(tripId);
      if (conns.length === 0) return;
      const rows = memberRows(this.d, tripId);
      for (const conn of conns) send(conn, { type: 'members', members: membersFor(rows, conn.role) });
    });
  }

  /** Someone's role changed: their open pages hear it (and check edits by it at once), then everyone gets the list. */
  setRole(tripId: Id, accountId: Id, role: Role): void {
    this.safely('role', () => {
      for (const conn of this.connsOf(tripId, accountId)) {
        conn.role = role;
        send(conn, { type: 'role', role });
      }
    });
    this.pushMembers(tripId);
  }

  /** Someone is no longer on the trip: their pages are told and closed, and the rest get the list. */
  removed(tripId: Id, accountId: Id): void {
    this.safely('removal', () => {
      for (const conn of this.connsOf(tripId, accountId)) {
        send(conn, { type: 'gone', reason: 'removed' });
        this.end(conn, CLOSE_NOT_FOUND, 'removed');
      }
    });
    this.pushMembers(tripId);
  }

  /** The trip is gone: everyone's pages are told and closed. */
  deleted(tripId: Id): void {
    this.safely('deletion', () => {
      const trip = this.trips.get(tripId);
      if (!trip) return;
      // Forgotten first, so the pages closing don't hear about each other leaving.
      this.trips.delete(tripId);
      for (const conn of trip.conns) {
        send(conn, { type: 'gone', reason: 'deleted' });
        this.end(conn, CLOSE_NOT_FOUND, 'deleted');
      }
    });
  }

  /** The session ended (signed out): its pages are closed. */
  closeSession(sessionId: string): void {
    this.safely('sign-out', () => {
      for (const conn of [...(this.sessions.get(sessionId) ?? [])]) this.end(conn, CLOSE_SIGNED_OUT, 'signed out');
    });
  }

  /** Pings every socket; one that didn't answer the last ping is dropped. Sessions that ran out are closed. */
  private beat(): void {
    for (const trip of [...this.trips.values()]) {
      for (const conn of [...trip.conns]) {
        this.safely('heartbeat', () => {
          if (!conn.alive) {
            this.drop(conn);
            conn.ws.terminate();
            return;
          }
          if (!sessionValid(this.d, conn.sessionId)) return this.end(conn, CLOSE_SIGNED_OUT, 'signed out');
          conn.alive = false;
          conn.ws.ping();
        });
      }
    }
  }

  /** How many sockets are open, on one trip or on all. */
  count(tripId?: Id): number {
    if (tripId !== undefined) return this.trips.get(tripId)?.conns.size ?? 0;
    let n = 0;
    for (const trip of this.trips.values()) n += trip.conns.size;
    return n;
  }

  /** Closes every socket (going away) and stops the heartbeat. */
  close(): void {
    clearInterval(this.heartbeat);
    const conns = [...this.trips.values()].flatMap((trip) => [...trip.conns]);
    this.trips.clear();
    for (const conn of conns) this.end(conn, CLOSE_GOING_AWAY, 'server shutting down');
    this.wss.close();
  }
}

function add<K, V>(map: Map<K, Set<V>>, key: K, value: V): void {
  let set = map.get(key);
  if (!set) map.set(key, (set = new Set()));
  set.add(value);
}

function remove<K, V>(map: Map<K, Set<V>>, key: K, value: V): void {
  const set = map.get(key);
  if (!set) return;
  set.delete(value);
  if (set.size === 0) map.delete(key);
}

function refuse(socket: Duplex, status: number, text: string): void {
  socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}
