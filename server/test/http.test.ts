import { describe, expect, it } from 'vitest';
import { MAX_TRIP_BYTES } from '../../shared/src/index.ts';
import type { MembersResponse, TripSummary } from '../../shared/src/index.ts';
import { loadConfig } from '../src/config.ts';
import { EXTEND_UNDER_MS, SESSION_MS } from '../src/sessions.ts';
import { MAX_OWNED_TRIPS } from '../src/trips.ts';
import { call, createTrip, json, makeServer, ORIGIN, sampleTrip, setCookies, signIn, tripWithTeam } from './helpers.ts';

describe('basics', () => {
  it('answers health and me, and says how one can sign in', async () => {
    const h = makeServer();
    const health = await call(h, 'GET', '/api/health');
    expect(health.status).toBe(200);
    expect(await json(health)).toEqual({ ok: true });
    expect(health.headers.get('cache-control')).toBe('no-store');
    expect(await json(await call(h, 'GET', '/api/me'))).toEqual({ account: null, signIn: { google: true, dev: true } });
    const off = makeServer({ config: { google: null, authDev: false } });
    expect(await json(await call(off, 'GET', '/api/me'))).toEqual({ account: null, signIn: { google: false, dev: false } });
  });

  it('answers unknown routes with JSON 404s', async () => {
    const h = makeServer();
    const res = await call(h, 'GET', '/api/nope');
    expect(res.status).toBe(404);
    expect(await json(res)).toEqual({ error: 'not-found', message: 'Not found.' });
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});

describe('the dev sign-in and sessions', () => {
  it('signs in, lowercasing the email and naming by it when no name is given', async () => {
    const h = makeServer();
    const res = await call(h, 'POST', '/api/auth/dev', { body: { email: '  Pat@Example.TEST ' } });
    expect(res.status).toBe(200);
    const cookie = setCookies(res).get('trip_session')!;
    expect(cookie.raw).toMatch(/HttpOnly/);
    expect(cookie.raw).toMatch(/SameSite=Lax/);
    expect(cookie.raw).toMatch(/Path=\//);
    expect(cookie.raw).toMatch(/Max-Age=7776000/);
    expect(cookie.raw).not.toMatch(/Secure/);
    const me = await json(await call(h, 'GET', '/api/me', { cookie: `trip_session=${cookie.value}` }));
    expect(me.account).toMatchObject({ name: 'pat', email: 'pat@example.test' });
    // Only the hash of the token is kept.
    const rows = h.db.prepare('SELECT id FROM sessions').all() as { id: string }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0]!.id).not.toBe(cookie.value);
  });

  it('is the same account each time for the same email, with the name brought up to date', async () => {
    const h = makeServer();
    const a = await signIn(h, 'pat@example.test', 'Pat');
    const b = await signIn(h, 'PAT@example.test', 'Pat Two');
    expect(b.id).toBe(a.id);
    expect((await json(await call(h, 'GET', '/api/me', { cookie: a.cookie }))).account.name).toBe('Pat Two');
  });

  it('refuses a bad email, and is not there at all without AUTH_DEV', async () => {
    const h = makeServer();
    expect((await call(h, 'POST', '/api/auth/dev', { body: { email: 'not an email' } })).status).toBe(400);
    const off = makeServer({ config: { authDev: false } });
    expect((await call(off, 'POST', '/api/auth/dev', { body: { email: 'pat@example.test' } })).status).toBe(404);
  });

  it('stretches a session in use, and ends one that ran out', async () => {
    const h = makeServer();
    const { cookie } = await signIn(h, 'pat@example.test');
    // With plenty left, no new cookie.
    h.clock.advance(10 * 86_400_000);
    expect(setCookies(await call(h, 'GET', '/api/me', { cookie })).has('trip_session')).toBe(false);
    // Under 60 days left: back to 90, with a fresh cookie.
    h.clock.advance(SESSION_MS - EXTEND_UNDER_MS);
    const res = await call(h, 'GET', '/api/me', { cookie });
    expect((await json(res)).account).not.toBeNull();
    expect(setCookies(res).get('trip_session')?.raw).toMatch(/Max-Age=7776000/);
    const row = h.db.prepare('SELECT expires_at FROM sessions').get() as { expires_at: number };
    expect(row.expires_at).toBe(h.clock.t + SESSION_MS);
    // Unused for 90 days: gone, and the cookie is cleared.
    h.clock.advance(SESSION_MS);
    const late = await call(h, 'GET', '/api/me', { cookie });
    expect((await json(late)).account).toBeNull();
    expect(setCookies(late).get('trip_session')?.raw).toMatch(/Max-Age=0/);
    expect(h.db.prepare('SELECT count(*) AS n FROM sessions').get()).toEqual({ n: 0 });
  });

  it('signs out: the session is deleted and the cookie cleared', async () => {
    const h = makeServer();
    const { cookie } = await signIn(h, 'pat@example.test');
    const res = await call(h, 'POST', '/api/auth/logout', { cookie });
    expect(res.status).toBe(200);
    expect(setCookies(res).get('trip_session')?.raw).toMatch(/Max-Age=0/);
    expect((await json(await call(h, 'GET', '/api/me', { cookie }))).account).toBeNull();
    expect((await call(h, 'GET', '/api/trips', { cookie })).status).toBe(401);
  });

  it('uses a Secure __Host- cookie when the public URL is https', async () => {
    const h = makeServer({ config: { publicUrl: 'https://trips.example.test', publicHost: 'trips.example.test', secure: true, origins: new Set(['https://trips.example.test']) } });
    const res = await call(h, 'POST', '/api/auth/dev', { body: { email: 'pat@example.test' }, origin: 'https://trips.example.test' });
    const cookie = setCookies(res).get('__Host-trip_session');
    expect(cookie?.raw).toMatch(/Secure/);
    expect(cookie?.raw).toMatch(/Path=\//);
    expect((await json(await call(h, 'GET', '/api/me', { cookie: `__Host-trip_session=${cookie!.value}` }))).account.email).toBe('pat@example.test');
  });
});

describe('origins', () => {
  it('refuses a change without the app’s Origin, and allows the extra ones', async () => {
    const h = makeServer({ config: { origins: new Set([ORIGIN, 'http://100.64.0.1:5173']) } });
    const { cookie } = await signIn(h, 'pat@example.test');
    for (const origin of [null, 'https://evil.example', 'http://127.0.0.1:5174', 'null']) {
      const res = await call(h, 'POST', '/api/trips', { cookie, origin, body: { state: sampleTrip() } });
      expect(res.status, String(origin)).toBe(403);
      expect((await json(res)).error).toBe('bad-origin');
    }
    expect((await call(h, 'POST', '/api/auth/dev', { origin: null, body: { email: 'x@example.test' } })).status).toBe(403);
    expect((await call(h, 'POST', '/api/auth/logout', { cookie, origin: 'https://evil.example' })).status).toBe(403);
    expect((await call(h, 'POST', '/api/trips', { cookie, origin: 'http://100.64.0.1:5173', body: { state: sampleTrip() } })).status).toBe(201);
    // Reading needs none.
    expect((await call(h, 'GET', '/api/trips', { cookie })).status).toBe(200);
  });
});

describe('access', () => {
  it('asks for a session everywhere but health, me and sign-in', async () => {
    const h = makeServer();
    const routes: [string, string, unknown?][] = [
      ['GET', '/api/trips'],
      ['POST', '/api/trips', { state: sampleTrip() }],
      ['GET', '/api/trips/tr-sample'],
      ['DELETE', '/api/trips/tr-sample'],
      ['GET', '/api/trips/tr-sample/members'],
      ['POST', '/api/trips/tr-sample/invites', { email: 'a@example.test', role: 'editor' }],
      ['DELETE', '/api/trips/tr-sample/invites/in1'],
      ['PATCH', '/api/trips/tr-sample/members/ac1', { role: 'viewer' }],
      ['DELETE', '/api/trips/tr-sample/members/ac1'],
    ];
    for (const [method, path, body] of routes) {
      const res = await call(h, method, path, { body });
      expect(res.status, `${method} ${path}`).toBe(401);
      expect((await json(res)).error).toBe('signed-out');
    }
  });

  it('answers 404 to someone not on the trip, the same as for no trip at all', async () => {
    const h = makeServer();
    const { stranger, editor, tripId } = await tripWithTeam(h);
    for (const id of [tripId, 'tr-none']) {
      const routes: [string, string, unknown?][] = [
        ['GET', `/api/trips/${id}`],
        ['DELETE', `/api/trips/${id}`],
        ['GET', `/api/trips/${id}/members`],
        ['POST', `/api/trips/${id}/invites`, { email: 'a@example.test', role: 'editor' }],
        ['DELETE', `/api/trips/${id}/invites/in1`],
        ['PATCH', `/api/trips/${id}/members/${editor.id}`, { role: 'viewer' }],
        ['DELETE', `/api/trips/${id}/members/${editor.id}`],
        ['DELETE', `/api/trips/${id}/members/${stranger.id}`],
      ];
      for (const [method, path, body] of routes) {
        const res = await call(h, method, path, { body, cookie: stranger.cookie });
        expect(res.status, `${method} ${path}`).toBe(404);
        expect((await json(res)).error).toBe('not-found');
      }
    }
  });

  it('answers 403 to an editor or a viewer on the owner’s routes', async () => {
    const h = makeServer();
    const { owner, editor, viewer, tripId } = await tripWithTeam(h);
    for (const who of [editor, viewer]) {
      const routes: [string, string, unknown?][] = [
        ['DELETE', `/api/trips/${tripId}`],
        ['POST', `/api/trips/${tripId}/invites`, { email: 'a@example.test', role: 'editor' }],
        ['DELETE', `/api/trips/${tripId}/invites/in1`],
        ['PATCH', `/api/trips/${tripId}/members/${viewer.id}`, { role: 'editor' }],
        ['DELETE', `/api/trips/${tripId}/members/${owner.id}`],
        ['DELETE', `/api/trips/${tripId}/members/${who === editor ? viewer.id : editor.id}`],
      ];
      for (const [method, path, body] of routes) {
        const res = await call(h, method, path, { body, cookie: who.cookie });
        expect(res.status, `${method} ${path}`).toBe(403);
        expect((await json(res)).error).toBe('forbidden');
      }
    }
    // Nothing changed.
    expect((await call(h, 'GET', `/api/trips/${tripId}`, { cookie: owner.cookie })).status).toBe(200);
  });
});

describe('trips', () => {
  it('takes a trip, makes its uploader the owner, and gives it back', async () => {
    const h = makeServer();
    const { cookie } = await signIn(h, 'pat@example.test', 'Pat');
    const state = sampleTrip();
    const res = await call(h, 'POST', '/api/trips', { cookie, body: { state } });
    expect(res.status).toBe(201);
    expect(await json(res)).toEqual({ id: 'tr-sample', rev: 0 });
    const got = await call(h, 'GET', '/api/trips/tr-sample', { cookie });
    expect(got.headers.get('content-type')).toMatch(/application\/json/);
    expect(await json(got)).toEqual({ state, rev: 0, role: 'owner' });
  });

  it('gives an uploaded trip a new id when its own is taken', async () => {
    const h = makeServer();
    const a = await signIn(h, 'pat@example.test');
    const b = await signIn(h, 'kim@example.test');
    expect(await createTrip(h, a.cookie)).toBe('tr-sample');
    const second = await createTrip(h, b.cookie);
    expect(second).not.toBe('tr-sample');
    expect(second).toMatch(/^tr[0-9a-z]{16}$/);
    const got = await json(await call(h, 'GET', `/api/trips/${second}`, { cookie: b.cookie }));
    expect(got.state.trip.id).toBe(second);
    expect(got.state.trip.name).toBe('Coast walk');
    // The first is still the first uploader's alone.
    expect((await call(h, 'GET', '/api/trips/tr-sample', { cookie: b.cookie })).status).toBe(404);
  });

  it('refuses a trip that is not well-formed or doesn’t hold together', async () => {
    const h = makeServer();
    const { cookie } = await signIn(h, 'pat@example.test');
    const extra = await call(h, 'POST', '/api/trips', { cookie, body: { state: { ...sampleTrip(), extra: 1 } } });
    expect(extra.status).toBe(400);
    expect(await json(extra)).toMatchObject({ error: 'invalid', message: expect.stringMatching(/unknown field "extra"/) });
    const broken = sampleTrip();
    broken.events['ev-picnic']!.placeId = 'pl-missing';
    const res = await call(h, 'POST', '/api/trips', { cookie, body: { state: broken } });
    expect(res.status).toBe(400);
    expect((await json(res)).message).toMatch(/pl-missing/);
    expect((await call(h, 'POST', '/api/trips', { cookie, body: {} })).status).toBe(400);
    expect((await call(h, 'POST', '/api/trips', { cookie, raw: '{"state":' })).status).toBe(400);
    expect((await call(h, 'POST', '/api/trips', { cookie, raw: JSON.stringify({ state: sampleTrip() }), contentType: 'text/plain' })).status).toBe(415);
    expect((await call(h, 'POST', '/api/trips', { cookie, raw: ' '.repeat(MAX_TRIP_BYTES + 70_000) })).status).toBe(413);
    expect((await json(await call(h, 'GET', '/api/trips', { cookie }))).trips).toEqual([]);
  });

  it('refuses a trip larger than the server keeps', async () => {
    const h = makeServer();
    const { cookie } = await signIn(h, 'pat@example.test');
    const big = sampleTrip();
    for (let i = 0; i < 101; i++) big.events[`ev-big-${i}`] = { ...big.events['ev-picnic']!, id: `ev-big-${i}`, notes: 'x'.repeat(20_000) };
    const res = await call(h, 'POST', '/api/trips', { cookie, body: { state: big } });
    expect(res.status).toBe(413);
    expect((await json(res)).error).toBe('too-big');
  });

  it(`lets one account own at most ${MAX_OWNED_TRIPS} trips`, async () => {
    const h = makeServer();
    const { cookie } = await signIn(h, 'pat@example.test');
    for (let i = 0; i < MAX_OWNED_TRIPS; i++) await createTrip(h, cookie, sampleTrip(`tr-${i}`));
    const res = await call(h, 'POST', '/api/trips', { cookie, body: { state: sampleTrip('tr-one-more') } });
    expect(res.status).toBe(403);
    expect((await json(res)).error).toBe('limit');
  });

  it('lists the trips one is on, newest first, with role, owner and head count', async () => {
    const h = makeServer();
    const { owner, editor, tripId } = await tripWithTeam(h);
    h.clock.advance(1000);
    const own = await createTrip(h, editor.cookie, { ...sampleTrip('tr-editors'), trip: { ...sampleTrip().trip, id: 'tr-editors', name: 'Hill hike', startDate: '2030-06-01', endDate: '2030-06-03' } });
    const { trips } = await json<{ trips: TripSummary[] }>(await call(h, 'GET', '/api/trips', { cookie: editor.cookie }));
    expect(trips).toEqual([
      { id: own, name: 'Hill hike', startDate: '2030-06-01', endDate: '2030-06-03', role: 'owner', owner: 'Eddie Editor', members: 1, updatedAt: h.clock.t },
      { id: tripId, name: 'Coast walk', startDate: '2030-05-01', endDate: '2030-05-05', role: 'editor', owner: 'Olive Owner', members: 3, updatedAt: h.clock.t - 1000 },
    ]);
    expect((await json(await call(h, 'GET', '/api/trips', { cookie: owner.cookie }))).trips).toHaveLength(1);
  });

  it('lets the owner delete the trip, with everything on it', async () => {
    const h = makeServer();
    const { owner, editor, tripId } = await tripWithTeam(h);
    await call(h, 'POST', `/api/trips/${tripId}/invites`, { cookie: owner.cookie, body: { email: 'later@example.test', role: 'viewer' } });
    const res = await call(h, 'DELETE', `/api/trips/${tripId}`, { cookie: owner.cookie });
    expect(res.status).toBe(200);
    expect((await call(h, 'GET', `/api/trips/${tripId}`, { cookie: owner.cookie })).status).toBe(404);
    expect((await json(await call(h, 'GET', '/api/trips', { cookie: editor.cookie }))).trips).toEqual([]);
    for (const table of ['members', 'invites', 'ops']) expect(h.db.prepare(`SELECT count(*) AS n FROM ${table}`).get(), table).toEqual({ n: 0 });
  });
});

describe('members and invites', () => {
  it('shows emails and invites to the owner only', async () => {
    const h = makeServer();
    const { owner, editor, viewer, tripId } = await tripWithTeam(h);
    await call(h, 'POST', `/api/trips/${tripId}/invites`, { cookie: owner.cookie, body: { email: 'later@example.test', role: 'viewer' } });
    const asOwner = await json<MembersResponse>(await call(h, 'GET', `/api/trips/${tripId}/members`, { cookie: owner.cookie }));
    expect(asOwner.members).toEqual([
      { id: owner.id, name: 'Olive Owner', email: 'owner@example.test', role: 'owner' },
      { id: editor.id, name: 'Eddie Editor', email: 'editor@example.test', role: 'editor' },
      { id: viewer.id, name: 'Vera Viewer', email: 'viewer@example.test', role: 'viewer' },
    ]);
    expect(asOwner.invites).toEqual([{ id: expect.any(String), email: 'later@example.test', role: 'viewer' }]);
    for (const who of [editor, viewer]) {
      const res = await call(h, 'GET', `/api/trips/${tripId}/members`, { cookie: who.cookie });
      const text = await res.text();
      expect(text).not.toMatch(/@/);
      expect(JSON.parse(text)).toEqual({
        members: [
          { id: owner.id, name: 'Olive Owner', role: 'owner' },
          { id: editor.id, name: 'Eddie Editor', role: 'editor' },
          { id: viewer.id, name: 'Vera Viewer', role: 'viewer' },
        ],
      });
    }
  });

  it('adds someone who has signed in before at once, and refuses anyone already on the trip', async () => {
    const h = makeServer();
    const owner = await signIn(h, 'owner@example.test', 'Olive Owner');
    const kim = await signIn(h, 'kim@example.test', 'Kim');
    const tripId = await createTrip(h, owner.cookie);
    const res = await call(h, 'POST', `/api/trips/${tripId}/invites`, { cookie: owner.cookie, body: { email: ' KIM@example.test ', role: 'viewer' } });
    expect(res.status).toBe(201);
    expect(await json(res)).toEqual({ member: { id: kim.id, name: 'Kim', email: 'kim@example.test', role: 'viewer' } });
    expect((await json(await call(h, 'GET', `/api/trips/${tripId}`, { cookie: kim.cookie }))).role).toBe('viewer');
    for (const email of ['kim@example.test', 'owner@example.test']) {
      const again = await call(h, 'POST', `/api/trips/${tripId}/invites`, { cookie: owner.cookie, body: { email, role: 'editor' } });
      expect(again.status, email).toBe(409);
      expect((await json(again)).error).toBe('conflict');
    }
    expect((await json(await call(h, 'GET', `/api/trips/${tripId}/members`, { cookie: owner.cookie }))).invites).toEqual([]);
  });

  it('keeps an invite for someone new, once per email, and turns it into a membership when they sign in', async () => {
    const h = makeServer();
    const owner = await signIn(h, 'owner@example.test', 'Olive Owner');
    const tripId = await createTrip(h, owner.cookie);
    const first = await json(await call(h, 'POST', `/api/trips/${tripId}/invites`, { cookie: owner.cookie, body: { email: 'new@example.test', role: 'viewer' } }));
    expect(first).toEqual({ invite: { id: expect.stringMatching(/^in/), email: 'new@example.test', role: 'viewer' } });
    const second = await json(await call(h, 'POST', `/api/trips/${tripId}/invites`, { cookie: owner.cookie, body: { email: 'New@Example.test', role: 'editor' } }));
    expect(second).toEqual({ invite: { id: first.invite.id, email: 'new@example.test', role: 'editor' } });

    const newcomer = await signIn(h, 'new@example.test', 'Nia');
    const { trips } = await json(await call(h, 'GET', '/api/trips', { cookie: newcomer.cookie }));
    expect(trips).toMatchObject([{ id: tripId, role: 'editor', owner: 'Olive Owner', members: 2 }]);
    const members = await json<MembersResponse>(await call(h, 'GET', `/api/trips/${tripId}/members`, { cookie: owner.cookie }));
    expect(members.invites).toEqual([]);
    expect(members.members.map((m) => m.id)).toEqual([owner.id, newcomer.id]);
  });

  it('checks an invite’s email and role, and limits how many wait', async () => {
    const h = makeServer();
    const owner = await signIn(h, 'owner@example.test');
    const tripId = await createTrip(h, owner.cookie);
    for (const body of [{ email: 'nope', role: 'editor' }, { email: 'a@example.test', role: 'owner' }, { email: 'a@example.test' }, { email: 'a b@example.test', role: 'viewer' }]) {
      expect((await call(h, 'POST', `/api/trips/${tripId}/invites`, { cookie: owner.cookie, body })).status, JSON.stringify(body)).toBe(400);
    }
    for (let i = 0; i < 100; i++) {
      expect((await call(h, 'POST', `/api/trips/${tripId}/invites`, { cookie: owner.cookie, body: { email: `guest${i}@example.test`, role: 'viewer' } })).status).toBe(201);
    }
    const over = await call(h, 'POST', `/api/trips/${tripId}/invites`, { cookie: owner.cookie, body: { email: 'one-more@example.test', role: 'viewer' } });
    expect(over.status).toBe(403);
    expect((await json(over)).error).toBe('limit');
    // Changing the role of one already waiting is still fine.
    expect((await call(h, 'POST', `/api/trips/${tripId}/invites`, { cookie: owner.cookie, body: { email: 'guest1@example.test', role: 'editor' } })).status).toBe(201);
  });

  it('lets the owner take an invite back', async () => {
    const h = makeServer();
    const owner = await signIn(h, 'owner@example.test');
    const tripId = await createTrip(h, owner.cookie);
    const { invite } = await json(await call(h, 'POST', `/api/trips/${tripId}/invites`, { cookie: owner.cookie, body: { email: 'new@example.test', role: 'viewer' } }));
    expect((await call(h, 'DELETE', `/api/trips/${tripId}/invites/${invite.id}`, { cookie: owner.cookie })).status).toBe(200);
    expect((await call(h, 'DELETE', `/api/trips/${tripId}/invites/${invite.id}`, { cookie: owner.cookie })).status).toBe(404);
    const newcomer = await signIn(h, 'new@example.test');
    expect((await json(await call(h, 'GET', '/api/trips', { cookie: newcomer.cookie }))).trips).toEqual([]);
  });

  it('changes a member’s role, but never the owner’s', async () => {
    const h = makeServer();
    const { owner, editor, stranger, tripId } = await tripWithTeam(h);
    const res = await call(h, 'PATCH', `/api/trips/${tripId}/members/${editor.id}`, { cookie: owner.cookie, body: { role: 'viewer' } });
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ member: { id: editor.id, name: 'Eddie Editor', email: 'editor@example.test', role: 'viewer' } });
    expect((await json(await call(h, 'GET', `/api/trips/${tripId}`, { cookie: editor.cookie }))).role).toBe('viewer');
    expect((await call(h, 'PATCH', `/api/trips/${tripId}/members/${owner.id}`, { cookie: owner.cookie, body: { role: 'viewer' } })).status).toBe(403);
    expect((await call(h, 'PATCH', `/api/trips/${tripId}/members/${editor.id}`, { cookie: owner.cookie, body: { role: 'owner' } })).status).toBe(400);
    expect((await call(h, 'PATCH', `/api/trips/${tripId}/members/${stranger.id}`, { cookie: owner.cookie, body: { role: 'editor' } })).status).toBe(404);
  });

  it('lets the owner remove anyone else, and anyone else leave; not the owner', async () => {
    const h = makeServer();
    const { owner, editor, viewer, tripId } = await tripWithTeam(h);
    expect((await call(h, 'DELETE', `/api/trips/${tripId}/members/${owner.id}`, { cookie: owner.cookie })).status).toBe(403);
    expect((await call(h, 'DELETE', `/api/trips/${tripId}/members/${editor.id}`, { cookie: owner.cookie })).status).toBe(200);
    expect((await call(h, 'GET', `/api/trips/${tripId}`, { cookie: editor.cookie })).status).toBe(404);
    expect((await call(h, 'DELETE', `/api/trips/${tripId}/members/${viewer.id}`, { cookie: viewer.cookie })).status).toBe(200);
    expect((await call(h, 'GET', `/api/trips/${tripId}`, { cookie: viewer.cookie })).status).toBe(404);
    const { members } = await json<MembersResponse>(await call(h, 'GET', `/api/trips/${tripId}/members`, { cookie: owner.cookie }));
    expect(members.map((m) => m.id)).toEqual([owner.id]);
  });
});

describe('settings', () => {
  it('starts with dev defaults', () => {
    const { config } = loadConfig({});
    expect(config).toMatchObject({ port: 8787, host: '127.0.0.1', dbPath: '.cache/dev.db', publicUrl: 'http://127.0.0.1:5173', publicHost: '127.0.0.1:5173', secure: false, google: null, authDev: false });
    expect([...config.origins]).toEqual(['http://127.0.0.1:5173']);
  });

  it('reads the production settings', () => {
    const { config, warnings } = loadConfig({
      PORT: '9000',
      HOST: '0.0.0.0',
      DB_PATH: '/srv/data/trips.db',
      PUBLIC_URL: 'https://trips.example.test/',
      ORIGINS: ' http://100.64.0.1:5173 , https://other.example.test/ ',
      GOOGLE_CLIENT_ID: 'id',
      GOOGLE_CLIENT_SECRET: 'secret',
    });
    expect(warnings).toEqual([]);
    expect(config).toMatchObject({ port: 9000, host: '0.0.0.0', dbPath: '/srv/data/trips.db', publicUrl: 'https://trips.example.test', publicHost: 'trips.example.test', secure: true, google: { clientId: 'id', clientSecret: 'secret' } });
    expect([...config.origins]).toEqual(['https://trips.example.test', 'http://100.64.0.1:5173', 'https://other.example.test']);
  });

  it('keeps Google off with only half its settings, and says so', () => {
    const { config, warnings } = loadConfig({ GOOGLE_CLIENT_SECRET: 'not-to-be-printed' });
    expect(config.google).toBeNull();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).not.toMatch(/not-to-be-printed/);
  });

  it('allows AUTH_DEV only on a loopback host with a local http public URL', () => {
    expect(loadConfig({ AUTH_DEV: '1' }).config.authDev).toBe(true);
    expect(loadConfig({ AUTH_DEV: '1', HOST: '::1', PUBLIC_URL: 'http://localhost:5173' }).config.authDev).toBe(true);
    expect(() => loadConfig({ AUTH_DEV: '1', HOST: '0.0.0.0' })).toThrow(/HOST/);
    expect(() => loadConfig({ AUTH_DEV: '1', HOST: '100.64.0.1' })).toThrow(/HOST/);
    expect(() => loadConfig({ AUTH_DEV: '1', PUBLIC_URL: 'https://trips.example.test' })).toThrow(/PUBLIC_URL/);
    expect(() => loadConfig({ AUTH_DEV: '1', PUBLIC_URL: 'http://100.64.0.1:5173' })).toThrow(/PUBLIC_URL/);
  });

  it('refuses settings that make no sense', () => {
    expect(() => loadConfig({ PUBLIC_URL: 'trips' })).toThrow(/PUBLIC_URL/);
    expect(() => loadConfig({ PUBLIC_URL: 'https://trips.example.test/app' })).toThrow(/PUBLIC_URL/);
    expect(() => loadConfig({ ORIGINS: 'ftp://x' })).toThrow(/ORIGINS/);
    expect(() => loadConfig({ PORT: 'eighty' })).toThrow(/PORT/);
  });
});
