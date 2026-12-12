/**
 * Trips and who is on them, over HTTP. A trip the caller is not on is answered 404, never 403,
 * so whether it exists is not given away. A member without the right role gets 403.
 */
import type { Context, Hono } from 'hono';
import { checkState, isInviteRole, MAX_TRIP_BYTES, newId, validateState } from '../../shared/src/index.ts';
import type { Invite, MembersResponse, Role, TripState, TripSummary } from '../../shared/src/index.ts';
import type { Auth, Deps, Env } from './http.ts';
import { HttpError, normalEmail, readObject, requireAuth } from './http.ts';
import type { Live } from './live.ts';
import { accountByEmail, addMember, asMember, invitesOf, memberRows, membersFor, roleOf } from './members.ts';

/** The most trips one account may own. */
export const MAX_OWNED_TRIPS = 50;
/** The most invites waiting on one trip. */
export const MAX_INVITES = 100;
/** Room for the `{ "state": … }` around an uploaded trip. */
const UPLOAD_SLACK = 64 * 1024;

/** The caller and their role on the trip in the path; 401 signed out, 404 when not on it. */
function onTrip(c: Context<Env>, d: Deps): { auth: Auth; tripId: string; role: Role } {
  const auth = requireAuth(c);
  const tripId = c.req.param('id') ?? '';
  const role = roleOf(d, tripId, auth.account.id);
  if (!role) throw new HttpError(404, 'not-found', 'No such trip.');
  return { auth, tripId, role };
}

/** As onTrip, and 403 unless the caller owns the trip. */
function asOwner(c: Context<Env>, d: Deps): { auth: Auth; tripId: string } {
  const on = onTrip(c, d);
  if (on.role !== 'owner') throw new HttpError(403, 'forbidden', 'Only the trip’s owner can do that.');
  return on;
}

interface SummaryRow {
  id: string;
  name: string | null;
  startDate: string | null;
  endDate: string | null;
  role: Role;
  owner: string | null;
  members: number;
  updated_at: number;
}

export function tripRoutes(app: Hono<Env>, d: Deps, live: Live): void {
  app.get('/api/trips', (c) => {
    const auth = requireAuth(c);
    const rows = d.store.all<SummaryRow>(
      `SELECT t.id,
              json_extract(t.state, '$.trip.name') AS name,
              json_extract(t.state, '$.trip.startDate') AS startDate,
              json_extract(t.state, '$.trip.endDate') AS endDate,
              m.role,
              (SELECT a.name FROM members o JOIN accounts a ON a.id = o.account_id WHERE o.trip_id = t.id AND o.role = 'owner') AS owner,
              (SELECT count(*) FROM members n WHERE n.trip_id = t.id) AS members,
              t.updated_at
       FROM members m JOIN trips t ON t.id = m.trip_id
       WHERE m.account_id = ?
       ORDER BY t.updated_at DESC, t.id`,
      auth.account.id,
    );
    const trips: TripSummary[] = rows.map((r) => ({
      id: r.id,
      name: r.name ?? '',
      startDate: r.startDate ?? '',
      endDate: r.endDate ?? '',
      role: r.role,
      owner: r.owner ?? '',
      members: r.members,
      updatedAt: r.updated_at,
    }));
    return c.json({ trips });
  });

  app.post('/api/trips', async (c) => {
    const auth = requireAuth(c);
    const body = await readObject(c, MAX_TRIP_BYTES + UPLOAD_SLACK);
    const checked = checkState(body.state);
    if (!checked.ok) throw new HttpError(400, 'invalid', checked.error);
    const problems = validateState(checked.state);
    if (problems.length > 0) throw new HttpError(400, 'invalid', problems[0]!);
    const owned = d.store.get<{ n: number }>("SELECT count(*) AS n FROM members WHERE account_id = ? AND role = 'owner'", auth.account.id)!.n;
    if (owned >= MAX_OWNED_TRIPS) throw new HttpError(403, 'limit', `You can own at most ${MAX_OWNED_TRIPS} trips. Delete one first.`);

    let state: TripState = checked.state;
    let id = state.trip.id;
    while (d.store.get('SELECT 1 AS taken FROM trips WHERE id = ?', id)) id = newId('tr');
    if (id !== state.trip.id) state = { ...state, trip: { ...state.trip, id } };
    const json = JSON.stringify(state);
    if (Buffer.byteLength(json) > MAX_TRIP_BYTES) throw new HttpError(413, 'too-big', 'The trip is larger than the server keeps.');

    const now = d.now();
    d.store.tx(() => {
      d.store.run('INSERT INTO trips (id, state, rev, created_at, updated_at, created_by) VALUES (?, ?, 0, ?, ?, ?)', id, json, now, now, auth.account.id);
      addMember(d, id, auth.account.id, 'owner', auth.account.id);
    });
    return c.json({ id, rev: 0 }, 201);
  });

  app.get('/api/trips/:id', (c) => {
    const { tripId, role } = onTrip(c, d);
    const row = d.store.get<{ state: string; rev: number }>('SELECT state, rev FROM trips WHERE id = ?', tripId);
    if (!row) throw new HttpError(404, 'not-found', 'No such trip.');
    // The state is stored as JSON already: passed through, not parsed and written again.
    return c.body(`{"state":${row.state},"rev":${row.rev},"role":${JSON.stringify(role)}}`, 200, { 'content-type': 'application/json; charset=utf-8' });
  });

  app.delete('/api/trips/:id', (c) => {
    const { tripId } = asOwner(c, d);
    d.store.run('DELETE FROM trips WHERE id = ?', tripId);
    live.deleted(tripId);
    return c.json({ ok: true });
  });

  app.get('/api/trips/:id/members', (c) => {
    const { tripId, role } = onTrip(c, d);
    const body: MembersResponse = { members: membersFor(memberRows(d, tripId), role) };
    if (role === 'owner') body.invites = invitesOf(d, tripId);
    return c.json(body);
  });

  app.post('/api/trips/:id/invites', async (c) => {
    const { auth, tripId } = asOwner(c, d);
    const body = await readObject(c, 4096);
    const email = normalEmail(body.email);
    if (!email) throw new HttpError(400, 'bad-request', 'That is not an email address.');
    if (!isInviteRole(body.role)) throw new HttpError(400, 'bad-request', 'An invite is for an editor or a viewer.');
    const role = body.role;

    // Someone who has signed in before is added at once.
    const account = accountByEmail(d, email);
    if (account) {
      if (roleOf(d, tripId, account.id)) throw new HttpError(409, 'conflict', 'They are already on this trip.');
      d.store.tx(() => {
        addMember(d, tripId, account.id, role, auth.account.id);
        d.store.run('DELETE FROM invites WHERE trip_id = ? AND email = ?', tripId, email);
      });
      live.pushMembers(tripId);
      return c.json({ member: asMember({ ...account, role }, 'owner') }, 201);
    }

    const waiting = d.store.get<{ n: number }>('SELECT count(*) AS n FROM invites WHERE trip_id = ? AND email <> ?', tripId, email)!.n;
    if (waiting >= MAX_INVITES) throw new HttpError(403, 'limit', `A trip can have at most ${MAX_INVITES} invites waiting.`);
    d.store.run(
      `INSERT INTO invites (id, trip_id, email, role, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (trip_id, email) DO UPDATE SET role = excluded.role`,
      newId('in'),
      tripId,
      email,
      role,
      d.now(),
      auth.account.id,
    );
    const invite = d.store.get<Invite>('SELECT id, email, role FROM invites WHERE trip_id = ? AND email = ?', tripId, email)!;
    return c.json({ invite: { id: invite.id, email: invite.email, role: invite.role } }, 201);
  });

  app.delete('/api/trips/:id/invites/:inviteId', (c) => {
    const { tripId } = asOwner(c, d);
    const gone = d.store.run('DELETE FROM invites WHERE id = ? AND trip_id = ?', c.req.param('inviteId') ?? '', tripId);
    if (!gone) throw new HttpError(404, 'not-found', 'No such invite.');
    return c.json({ ok: true });
  });

  app.patch('/api/trips/:id/members/:accountId', async (c) => {
    const { tripId } = asOwner(c, d);
    const accountId = c.req.param('accountId') ?? '';
    const body = await readObject(c, 4096);
    if (!isInviteRole(body.role)) throw new HttpError(400, 'bad-request', 'A member is an editor or a viewer.');
    const role = body.role;
    const was = roleOf(d, tripId, accountId);
    if (!was) throw new HttpError(404, 'not-found', 'They are not on this trip.');
    if (was === 'owner') throw new HttpError(403, 'forbidden', 'The owner’s role can’t be changed.');
    if (was !== role) {
      d.store.run('UPDATE members SET role = ? WHERE trip_id = ? AND account_id = ?', role, tripId, accountId);
      live.setRole(tripId, accountId, role);
    }
    const row = memberRows(d, tripId).find((m) => m.id === accountId)!;
    return c.json({ member: asMember(row, 'owner') });
  });

  app.delete('/api/trips/:id/members/:accountId', (c) => {
    const { auth, tripId, role } = onTrip(c, d);
    const accountId = c.req.param('accountId') ?? '';
    if (accountId === auth.account.id) {
      if (role === 'owner') throw new HttpError(403, 'forbidden', 'The owner can’t leave their own trip. Delete it instead.');
    } else {
      if (role !== 'owner') throw new HttpError(403, 'forbidden', 'Only the trip’s owner can remove people.');
      if (!roleOf(d, tripId, accountId)) throw new HttpError(404, 'not-found', 'They are not on this trip.');
    }
    d.store.run('DELETE FROM members WHERE trip_id = ? AND account_id = ?', tripId, accountId);
    live.removed(tripId, accountId);
    return c.json({ ok: true });
  });
}
