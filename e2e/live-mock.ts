/**
 * A stand-in for the trip server, for tests of the screens around shared trips without the
 * real one: the HTTP routes the page asks and the live connection (Playwright's
 * `routeWebSocket`). Ops the page sends are taken and sent back, as the server does, so the
 * page sees its own changes confirmed. Tests of the server itself, and of two browsers on the
 * real one, are elsewhere.
 */
import type { Page, WebSocketRoute } from '@playwright/test';
import type { Account, ClientMessage, Id, Invite, InviteRole, Member, MeResponse, Role, ServerMessage, TripState, TripSummary } from '@shared';

export interface MockServer {
  /** Every message the page sent on the live connection, oldest first. */
  received: ClientMessage[];
  /** Sends a message to the page, as the server would. */
  send: (msg: ServerMessage) => void;
  /** The live connection, once the page has opened it. */
  socket: () => WebSocketRoute | null;
  /** Who is on the shared trip now, as the page's calls have changed it. */
  members: Member[];
  /** Invites waiting for someone to sign in, as the page's calls have changed them. */
  invites: Invite[];
  /** The trips `/api/trips` lists now. */
  trips: TripSummary[];
  /** Every call that changes something on the server, oldest first: "POST /api/trips/…/invites" and its body. */
  calls: { method: string; path: string; body: unknown }[];
  /** No connection: the live connection drops and is refused until it comes back. */
  offline: (on: boolean) => void;
  /** The server forgets who this is, as when a session runs out: the live connection closes as signed out. */
  endSession: () => void;
}

export interface MockOptions {
  /** The shared trip the page can open, at `/?trip=<its id>`. */
  state: TripState;
  role: Role;
  /** Signed in as this account; null: signed out (then the trip and the connection are refused). */
  account?: Account | null;
  members?: Member[];
  /** The trips `/api/trips` lists. Defaults to the one trip. */
  trips?: TripSummary[];
  /** Ways to sign in the server says it offers. */
  signIn?: MeResponse['signIn'];
  /** Invites waiting when the page loads (only the owner sees them). */
  invites?: Invite[];
  /** People who have signed in before: an invite to one of their emails adds them at once. */
  known?: Account[];
  /** Who has the trip open when the page connects (account ids). Defaults to the page's own account. */
  here?: Id[];
}

export const YOU: Account = { id: 'ac-you', name: 'Sam Rivers', email: 'sam@example.com' };

/** Sets up the stand-in server on `page`. Call before `page.goto`. */
export async function mockServer(page: Page, options: MockOptions): Promise<MockServer> {
  const { state, role } = options;
  const account = options.account === undefined ? YOU : options.account;
  const members: Member[] = options.members ?? (account ? [{ id: account.id, name: account.name, role, ...(role === 'owner' ? { email: account.email } : {}) }] : []);
  const trips: TripSummary[] = options.trips ?? [
    {
      id: state.trip.id,
      name: state.trip.name,
      startDate: state.trip.startDate,
      endDate: state.trip.endDate,
      role,
      owner: role === 'owner' && account ? account.name : 'Alex Moreno',
      members: members.length,
      updatedAt: 0,
    },
  ];
  const received: ClientMessage[] = [];
  const invites: Invite[] = [...(options.invites ?? [])];
  const calls: MockServer['calls'] = [];
  /** Trips the page put on the server (moving the trip of the browser to the account). */
  const created = new Map<Id, TripState>();
  let socket: WebSocketRoute | null = null;
  let rev = 0;
  let signedIn = account;
  let down = false;
  let nextInvite = 1;

  const json = (body: unknown, status = 200) => ({ status, json: body });
  const fail = (status: number, error: string, message: string) => json({ error, message }, status);
  /** Tells the open page who is on the trip now, as the server does after a change. */
  const pushMembers = () => socket?.send(JSON.stringify({ type: 'members', members } satisfies ServerMessage));
  /** The page is no longer on the trip: told, then closed, as the server does. */
  const gone = (reason: 'removed' | 'deleted') => {
    socket?.send(JSON.stringify({ type: 'gone', reason } satisfies ServerMessage));
    void socket?.close({ code: 4404, reason });
  };
  const dropTrip = (id: Id) => {
    const at = trips.findIndex((t) => t.id === id);
    if (at >= 0) trips.splice(at, 1);
  };

  // Registered after the harness's own stub, so these answer first. Only the test server's own
  // /api/: the map search service has an /api/ of its own.
  await page.route((url) => url.hostname === '127.0.0.1' && url.pathname.startsWith('/api/'), (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    const body = (request.postDataJSON() ?? null) as Record<string, unknown> | null;
    if (method !== 'GET') calls.push({ method, path, body });
    if (path === '/api/me') return route.fulfill({ json: { account: signedIn, signIn: options.signIn ?? { google: true, dev: false } } satisfies MeResponse });
    if (path === '/api/auth/logout') {
      signedIn = null;
      return route.fulfill(json({ ok: true }));
    }
    if (path === '/api/auth/dev' && method === 'POST') {
      const email = String(body?.email ?? '');
      signedIn = { id: `ac-${email.split('@')[0]}`, name: String(body?.name ?? email), email };
      return route.fulfill(json({ ok: true }));
    }
    if (!signedIn) return route.fulfill(fail(401, 'signed-out', 'Not signed in.'));
    if (path === '/api/trips' && method === 'POST') {
      const placed = (body as { state: TripState }).state;
      created.set(placed.trip.id, placed);
      trips.unshift({ id: placed.trip.id, name: placed.trip.name, startDate: placed.trip.startDate, endDate: placed.trip.endDate, role: 'owner', owner: signedIn.name, members: 1, updatedAt: 0 });
      return route.fulfill(json({ id: placed.trip.id, rev: 0 }, 201));
    }
    if (path === '/api/trips') return route.fulfill({ json: { trips } });
    const made = created.get(decodeURIComponent(path.split('/')[3] ?? ''));
    if (made && path === `/api/trips/${made.trip.id}`) return route.fulfill(json({ state: made, rev: 0, role: 'owner' }));
    if (made && path === `/api/trips/${made.trip.id}/members`) return route.fulfill(json({ members: [{ id: signedIn.id, name: signedIn.name, email: signedIn.email, role: 'owner' }], invites: [] }));

    const base = `/api/trips/${state.trip.id}`;
    if (path === base && method === 'DELETE') {
      if (role !== 'owner') return route.fulfill(fail(403, 'forbidden', 'Only the owner can delete the trip.'));
      dropTrip(state.trip.id);
      gone('deleted');
      return route.fulfill(json({ ok: true }));
    }
    if (path === base) return route.fulfill({ json: { state, rev, role } });
    if (path === `${base}/members`) return route.fulfill({ json: { members, ...(role === 'owner' ? { invites } : {}) } });
    if (path === `${base}/invites` && method === 'POST') {
      const email = String(body?.email ?? '').toLowerCase();
      const as = body?.role as InviteRole;
      const someone = (options.known ?? []).find((a) => a.email === email);
      if (members.some((m) => m.email === email)) return route.fulfill(fail(409, 'conflict', 'They are already on this trip.'));
      if (someone) {
        const member: Member = { id: someone.id, name: someone.name, email: someone.email, role: as };
        members.push(member);
        pushMembers();
        return route.fulfill(json({ member }, 201));
      }
      const was = invites.findIndex((i) => i.email === email);
      const invite: Invite = { id: was >= 0 ? invites[was]!.id : `in-${nextInvite++}`, email, role: as };
      if (was >= 0) invites[was] = invite;
      else invites.push(invite);
      return route.fulfill(json({ invite }, 201));
    }
    const invite = path.match(new RegExp(`^${base}/invites/([^/]+)$`));
    if (invite && method === 'DELETE') {
      const at = invites.findIndex((i) => i.id === decodeURIComponent(invite[1]!));
      if (at < 0) return route.fulfill(fail(404, 'not-found', 'No such invite.'));
      invites.splice(at, 1);
      return route.fulfill(json({ ok: true }));
    }
    const member = path.match(new RegExp(`^${base}/members/([^/]+)$`));
    if (member) {
      const id = decodeURIComponent(member[1]!);
      const at = members.findIndex((m) => m.id === id);
      if (at < 0) return route.fulfill(fail(404, 'not-found', 'They are not on this trip.'));
      if (method === 'PATCH') {
        members[at] = { ...members[at]!, role: body?.role as InviteRole };
        pushMembers();
        return route.fulfill(json({ member: members[at] }));
      }
      if (method === 'DELETE') {
        members.splice(at, 1);
        if (id === signedIn.id) {
          dropTrip(state.trip.id);
          gone('removed');
        } else pushMembers();
        return route.fulfill(json({ ok: true }));
      }
    }
    return route.fulfill({ status: 404, json: { error: 'not-found', message: 'Not in the mock' } });
  });

  await page.routeWebSocket(/\/api\/live/, (ws) => {
    socket = ws;
    if (down) {
      void ws.close({ code: 4000, reason: 'no connection' });
      return;
    }
    if (!signedIn) {
      void ws.close({ code: 4401, reason: 'signed out' });
      return;
    }
    const you = signedIn;
    const send = (msg: ServerMessage) => ws.send(JSON.stringify(msg));
    const made = created.get(new URL(ws.url()).searchParams.get('trip') ?? '');
    if (made) {
      send({ type: 'hello', rev: 0, state: made, role: 'owner', you: you.id, members: [{ id: you.id, name: you.name, email: you.email, role: 'owner' }], here: [you.id] });
    } else {
      send({ type: 'hello', rev, state, role, you: you.id, members, here: options.here ?? [you.id] });
    }
    ws.onMessage((raw) => {
      const msg = JSON.parse(String(raw)) as ClientMessage;
      received.push(msg);
      if (msg.type === 'ping') return send({ type: 'pong' });
      if (!made && role === 'viewer') return send({ type: 'reject', client: msg.client, batch: msg.batch, reason: 'role', message: 'You can look at this trip but not change it.' });
      rev++;
      send({ type: 'ops', rev, ops: msg.ops, by: you.id, client: msg.client, batch: msg.batch });
    });
  });

  return {
    received,
    send: (msg) => socket?.send(JSON.stringify(msg)),
    socket: () => socket,
    members,
    invites,
    trips,
    calls,
    offline: (on) => {
      down = on;
      if (on) void socket?.close({ code: 4000, reason: 'no connection' });
    },
    endSession: () => {
      signedIn = null;
      void socket?.close({ code: 4401, reason: 'signed out' });
    },
  };
}
