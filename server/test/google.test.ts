import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { GOOGLE_AUTH_URL, GOOGLE_TOKEN_URL, LOGIN_MS, MAX_PENDING_LOGINS, safeReturn } from '../src/auth.ts';
import { call, CLIENT_ID, CLIENT_SECRET, createTrip, json, makeServer, PUBLIC_URL, setCookies, signIn, startGoogle } from './helpers.ts';
import type { Harness } from './helpers.ts';

/** Comes back from Google with a code, as the browser would. */
async function callback(h: Harness, query: string, cookie?: string): Promise<Response> {
  return call(h, 'GET', `/api/auth/google/callback?${query}`, { cookie });
}

function sessionOf(res: Response): string | null {
  const session = setCookies(res).get('trip_session');
  return session && session.value ? `trip_session=${session.value}` : null;
}

describe('starting a Google sign-in', () => {
  it('sends the browser to Google with state, PKCE and a nonce, and keeps them', async () => {
    const h = makeServer();
    const res = await call(h, 'GET', '/api/auth/google?return=/trip/tr-sample');
    expect(res.status).toBe(302);
    const to = new URL(res.headers.get('location')!);
    expect(`${to.origin}${to.pathname}`).toBe(GOOGLE_AUTH_URL);
    const q = Object.fromEntries(to.searchParams);
    expect(q).toEqual({
      client_id: CLIENT_ID,
      redirect_uri: `${PUBLIC_URL}/api/auth/google/callback`,
      response_type: 'code',
      scope: 'openid email profile',
      state: expect.stringMatching(/^[\w-]{43}$/),
      code_challenge: expect.stringMatching(/^[\w-]{43}$/),
      code_challenge_method: 'S256',
      nonce: expect.stringMatching(/^[\w-]{22}$/),
      prompt: 'select_account',
    });
    const login = setCookies(res).get('trip_login')!;
    expect(login.value).toBe(q.state);
    expect(login.raw).toMatch(/HttpOnly/);
    expect(login.raw).toMatch(/SameSite=Lax/);
    expect(login.raw).toMatch(/Path=\/api\/auth/);
    expect(login.raw).toMatch(/Max-Age=600/);
    const row = h.db.prepare('SELECT * FROM logins').get() as Record<string, unknown>;
    expect(row).toMatchObject({ state: q.state, nonce: q.nonce, return_to: '/trip/tr-sample', created_at: h.clock.t });
    expect(createHash('sha256').update(String(row.verifier)).digest('base64url')).toBe(q.code_challenge);
  });

  it('first moves to the public URL’s host when asked on another', async () => {
    const h = makeServer();
    const res = await call(h, 'GET', '/api/auth/google?return=/x', { host: '100.64.0.1:5173' });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`${PUBLIC_URL}/api/auth/google?return=/x`);
    expect(setCookies(res).has('trip_login')).toBe(false);
    expect(h.db.prepare('SELECT count(*) AS n FROM logins').get()).toEqual({ n: 0 });
    // Behind a proxy that names the public host, it goes ahead.
    const proxied = await call(h, 'GET', '/api/auth/google', { host: '127.0.0.1:8787', headers: { 'x-forwarded-host': '127.0.0.1:5173' } });
    expect(new URL(proxied.headers.get('location')!).origin).toBe('https://accounts.google.com');
  });

  it('lets the oldest sign-ins go when too many are under way, and forgets stale ones', async () => {
    const h = makeServer();
    const insert = h.db.prepare("INSERT INTO logins (state, verifier, nonce, return_to, created_at) VALUES (?, 'v', 'n', '/', ?)");
    for (let i = 0; i < MAX_PENDING_LOGINS; i++) insert.run(`flood-${i}`, h.clock.t);
    h.clock.advance(1000);
    // A person signing in during a flood still gets through.
    const { state, cookie } = await startGoogle(h);
    expect(h.db.prepare('SELECT count(*) AS n FROM logins').get()).toEqual({ n: MAX_PENDING_LOGINS });
    expect(h.db.prepare("SELECT count(*) AS n FROM logins WHERE state = 'flood-0'").get()).toEqual({ n: 0 });
    const back = await callback(h, `state=${state}&code=c`, cookie);
    expect(back.headers.get('location')).toBe('/');
    expect(sessionOf(back)).toBeTruthy();
    h.clock.advance(LOGIN_MS);
    await call(h, 'GET', '/api/auth/google');
    expect(h.db.prepare('SELECT count(*) AS n FROM logins').get()).toEqual({ n: 1 });
  });

  it('is not there when Google sign-in is off', async () => {
    const h = makeServer({ config: { google: null } });
    expect((await call(h, 'GET', '/api/auth/google')).status).toBe(404);
    const back = await callback(h, 'state=x&code=y', 'trip_login=x');
    expect(back.headers.get('location')).toBe('/?signin=failed');
  });
});

describe('coming back from Google', () => {
  it('signs in: exchanges the code with the verifier, makes the account and a session, and goes where asked', async () => {
    const h = makeServer();
    const { state, cookie } = await startGoogle(h, '/trip/tr-sample?day=2');
    const res = await callback(h, `state=${state}&code=the-code&scope=openid`, cookie);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/trip/tr-sample?day=2');
    expect(setCookies(res).get('trip_login')?.raw).toMatch(/Max-Age=0/);
    expect(h.google.calls).toHaveLength(1);
    const { url, form } = h.google.calls[0]!;
    expect(url).toBe(GOOGLE_TOKEN_URL);
    expect(Object.fromEntries(form)).toEqual({
      code: 'the-code',
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      redirect_uri: `${PUBLIC_URL}/api/auth/google/callback`,
      grant_type: 'authorization_code',
      code_verifier: expect.any(String),
    });
    const session = sessionOf(res)!;
    expect(session).toBeTruthy();
    const me = await json(await call(h, 'GET', '/api/me', { cookie: session }));
    expect(me.account).toEqual({ id: expect.stringMatching(/^ac/), name: 'Robin Example', email: 'robin@example.test' });
    // The login is used up.
    expect(h.db.prepare('SELECT count(*) AS n FROM logins').get()).toEqual({ n: 0 });
    const again = await callback(h, `state=${state}&code=the-code`, cookie);
    expect(again.headers.get('location')).toBe('/?signin=failed');
  });

  it('keeps one account per Google identity, bringing its email and name up to date', async () => {
    const h = makeServer();
    const first = await startGoogle(h);
    const a = sessionOf(await callback(h, `state=${first.state}&code=c`, first.cookie))!;
    h.google.claims = { email: 'Robin.New@Example.test', name: '' };
    const second = await startGoogle(h);
    const b = sessionOf(await callback(h, `state=${second.state}&code=c`, second.cookie))!;
    const meA = await json(await call(h, 'GET', '/api/me', { cookie: a }));
    const meB = await json(await call(h, 'GET', '/api/me', { cookie: b }));
    expect(meB.account.id).toBe(meA.account.id);
    expect(meB.account).toMatchObject({ email: 'robin.new@example.test', name: 'robin.new' });
    expect(h.db.prepare('SELECT count(*) AS n FROM accounts').get()).toEqual({ n: 1 });
  });

  it('turns invites for the email into memberships', async () => {
    const h = makeServer();
    const owner = await signIn(h, 'owner@example.test', 'Olive Owner');
    const tripId = await createTrip(h, owner.cookie);
    await call(h, 'POST', `/api/trips/${tripId}/invites`, { cookie: owner.cookie, body: { email: 'robin@example.test', role: 'editor' } });
    const { state, cookie } = await startGoogle(h);
    const session = sessionOf(await callback(h, `state=${state}&code=c`, cookie))!;
    const { trips } = await json(await call(h, 'GET', '/api/trips', { cookie: session }));
    expect(trips).toMatchObject([{ id: tripId, role: 'editor' }]);
  });

  it('says "cancelled" when Google answers with an error, and uses the login up', async () => {
    const h = makeServer();
    const { state, cookie } = await startGoogle(h);
    const res = await callback(h, `state=${state}&error=access_denied`, cookie);
    expect(res.headers.get('location')).toBe('/?signin=cancelled');
    expect(sessionOf(res)).toBeNull();
    expect(h.google.calls).toHaveLength(0);
    expect(h.db.prepare('SELECT count(*) AS n FROM logins').get()).toEqual({ n: 0 });
  });

  const failures: [string, (h: Harness, login: { state: string; cookie: string }) => Promise<Response>][] = [
    ['no login cookie', (h, { state }) => callback(h, `state=${state}&code=c`)],
    ['a login cookie for another sign-in', async (h, { state }) => callback(h, `state=${state}&code=c`, `trip_login=${(await startGoogle(h)).state}`)],
    ['no state', (h, { cookie }) => callback(h, 'code=c', cookie)],
    ['a state the server never made', (h) => callback(h, 'state=made-up&code=c', 'trip_login=made-up')],
    ['no code', (h, { state, cookie }) => callback(h, `state=${state}`, cookie)],
    [
      'a login older than ten minutes',
      (h, { state, cookie }) => {
        h.clock.advance(LOGIN_MS);
        return callback(h, `state=${state}&code=c`, cookie);
      },
    ],
    [
      'the token endpoint refusing the code',
      (h, { state, cookie }) => {
        h.google.status = 400;
        return callback(h, `state=${state}&code=c`, cookie);
      },
    ],
    ...(
      [
        ['an unverified email', { email_verified: false }],
        ['email_verified as text', { email_verified: 'true' }],
        ['no email', { email: undefined }],
        ['another audience', { aud: 'someone-else.apps.googleusercontent.com' }],
        ['an audience list without this app as azp', { aud: [CLIENT_ID, 'other'], azp: 'other' }],
        ['another issuer', { iss: 'https://accounts.example.test' }],
        ['another nonce', { nonce: 'not-the-one' }],
        ['an expired token', { exp: 1 }],
        ['no subject', { sub: '' }],
      ] as [string, Record<string, unknown>][]
    ).map(([name, claims]): [string, (h: Harness, login: { state: string; cookie: string }) => Promise<Response>] => [
      name,
      (h, { state, cookie }) => {
        h.google.claims = claims;
        return callback(h, `state=${state}&code=c`, cookie);
      },
    ]),
  ];

  const reasons: Record<string, RegExp> = {
    'no login cookie': /state does not match/,
    'a login cookie for another sign-in': /state does not match/,
    'no state': /state does not match/,
    'a state the server never made': /no such login/,
    'no code': /no code/,
    'a login older than ten minutes': /took too long/,
    'the token endpoint refusing the code': /answered 400/,
    'an unverified email': /email not verified/,
    'email_verified as text': /email not verified/,
    'no email': /no email/,
    'another audience': /wrong audience/,
    'an audience list without this app as azp': /wrong audience/,
    'another issuer': /wrong issuer/,
    'another nonce': /wrong nonce/,
    'an expired token': /expired/,
    'no subject': /no subject/,
  };

  for (const [name, attempt] of failures) {
    it(`fails with ${name}`, async () => {
      const h = makeServer();
      const login = await startGoogle(h);
      const res = await attempt(h, login);
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe('/?signin=failed');
      expect(sessionOf(res)).toBeNull();
      expect(h.db.prepare('SELECT count(*) AS n FROM accounts').get()).toEqual({ n: 0 });
      expect(h.logs.join('\n')).toMatch(/Google sign-in failed/);
      expect(h.logs.join('\n')).toMatch(reasons[name]!);
      // Nothing secret goes to the log.
      expect(h.logs.join('\n')).not.toMatch(new RegExp(`${login.state}|${CLIENT_SECRET}|robin@`));
    });
  }

  it('accepts the issuer without https, and an audience list naming this app as azp', async () => {
    for (const claims of [{ iss: 'accounts.google.com' }, { aud: [CLIENT_ID, 'other'], azp: CLIENT_ID }]) {
      const h = makeServer();
      h.google.claims = claims;
      const { state, cookie } = await startGoogle(h);
      expect(sessionOf(await callback(h, `state=${state}&code=c`, cookie))).toBeTruthy();
    }
  });

  it('goes back to a path with letters outside ASCII', async () => {
    const h = makeServer();
    const { state, cookie } = await startGoogle(h, '/trip/東京');
    const res = await callback(h, `state=${state}&code=c`, cookie);
    expect(res.headers.get('location')).toBe('/trip/%E6%9D%B1%E4%BA%AC');
  });

  it('never sends the browser to another site afterwards', async () => {
    for (const unsafe of ['//evil.example/x', '/\\evil.example', 'https://evil.example', 'evil.example', '/\t/evil.example', '/x\r\nSet-Cookie: a=b', '']) {
      const h = makeServer();
      const { state, cookie } = await startGoogle(h, unsafe);
      const res = await callback(h, `state=${state}&code=c`, cookie);
      expect(res.headers.get('location'), JSON.stringify(unsafe)).toBe('/');
    }
  });
});

describe('safeReturn', () => {
  it('keeps paths on this site and nothing else', () => {
    for (const ok of ['/', '/trip/tr-1', '/trip/tr-1?day=2#map', '/a//b', '/%2F%2Fevil.example']) expect(safeReturn(ok), ok).toBe(ok);
    expect(safeReturn('/trip/東京 day')).toBe('/trip/%E6%9D%B1%E4%BA%AC%20day');
    expect(safeReturn('/x\ud800')).toBe('/');
    for (const bad of [undefined, 7, '', 'x', '//evil.example', '///evil.example', '/\\evil.example', '/x\\y', '\\\\evil.example', 'https://evil.example', '/\nx', '/\u0000', `/${'a'.repeat(2000)}`]) {
      expect(safeReturn(bad), JSON.stringify(bad)).toBe('/');
    }
  });
});
