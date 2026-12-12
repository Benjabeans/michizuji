/**
 * Signing in: with Google (OAuth 2 code flow with PKCE and a nonce), or, on a local test
 * server only, by typing an email. Either way the result is an account (one per Google
 * identity), the invites waiting for its email turned into memberships, and a session cookie.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import type { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { MeResponse } from '../../shared/src/index.ts';
import type { Deps, Env } from './http.ts';
import { HttpError, isRecord, normalEmail, readObject } from './http.ts';
import type { Live } from './live.ts';
import { signInAccount } from './members.ts';
import { clearSessionCookie, createSession, randomToken, setSessionCookie } from './sessions.ts';

export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);
export const LOGIN_COOKIE = 'trip_login';
/** How long a sign-in may take, from leaving for Google to coming back. */
export const LOGIN_MS = 10 * 60_000;
const LOGIN_PATH = '/api/auth';
/**
 * Sign-ins under way at once. Past this it is a flood, not people: the oldest are let go to
 * make room, so a flood can't keep a person from signing in for long.
 */
export const MAX_PENDING_LOGINS = 5000;

/**
 * Where to go after signing in: a path on this site, or '/'. Never another site: not '//host',
 * not '/\host' (which browsers read the same), and nothing with control characters, which
 * browsers drop from a URL before reading it.
 */
export function safeReturn(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2000) return '/';
  if (!value.startsWith('/') || value.startsWith('//')) return '/';
  if (/[\u0000-\u001f\u007f\\]/.test(value)) return '/';
  try {
    if (new URL(value, 'http://here.invalid').host !== 'here.invalid') return '/';
    // A Location header holds plain ASCII: anything else (a space, a name in Japanese) is escaped.
    return value.replace(/[^\x21-\x7e]/gu, (ch) => encodeURIComponent(ch));
  } catch {
    return '/';
  }
}

function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export interface IdClaims {
  sub: string;
  email: string;
  name: unknown;
}

/**
 * The claims of an id token that came straight from Google's token endpoint over TLS. Its
 * signature is not checked, which Google's guidance allows for a token received that way; the
 * claims are. Answers the reason as text when one is wrong.
 */
export function readIdToken(token: unknown, expected: { clientId: string; nonce: string; now: number }): IdClaims | string {
  if (typeof token !== 'string') return 'no id token';
  const parts = token.split('.');
  if (parts.length !== 3) return 'id token is malformed';
  let claims: unknown;
  try {
    claims = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8'));
  } catch {
    return 'id token is malformed';
  }
  if (!isRecord(claims)) return 'id token is malformed';
  if (typeof claims.iss !== 'string' || !GOOGLE_ISSUERS.has(claims.iss)) return 'wrong issuer';
  const aud = claims.aud;
  const audOk = aud === expected.clientId || (Array.isArray(aud) && aud.includes(expected.clientId) && claims.azp === expected.clientId);
  if (!audOk) return 'wrong audience';
  if (typeof claims.exp !== 'number' || claims.exp * 1000 <= expected.now) return 'id token expired';
  if (typeof claims.nonce !== 'string' || !sameText(claims.nonce, expected.nonce)) return 'wrong nonce';
  if (claims.email_verified !== true) return 'email not verified';
  const email = normalEmail(claims.email);
  if (!email) return 'no email';
  if (typeof claims.sub !== 'string' || claims.sub.length === 0 || claims.sub.length > 255) return 'no subject';
  return { sub: claims.sub, email, name: claims.name };
}

interface LoginRow {
  state: string;
  verifier: string;
  nonce: string;
  return_to: string;
  created_at: number;
}

export function authRoutes(app: Hono<Env>, d: Deps, live: Live): void {
  const { config } = d;
  const redirectUri = `${config.publicUrl}/api/auth/google/callback`;
  const loginCookie = { httpOnly: true, secure: config.secure, sameSite: 'Lax', path: LOGIN_PATH } as const;

  /** Signs the account in on this response: account, invites, session cookie. */
  const signIn = (c: Parameters<typeof setSessionCookie>[0], who: IdClaims) => {
    const { account, joined } = signInAccount(d, who);
    setSessionCookie(c, config, createSession(d, account.id));
    for (const tripId of joined) live.pushMembers(tripId);
    return account;
  };

  app.get('/api/me', (c) => {
    const body: MeResponse = { account: c.get('auth')?.account ?? null, signIn: { google: config.google !== null, dev: config.authDev } };
    return c.json(body);
  });

  app.get('/api/auth/google', (c) => {
    if (!config.google) throw new HttpError(404, 'not-found', 'Google sign-in is not set up on this server.');
    // The login cookie has to be set on the host Google sends the person back to.
    const url = new URL(c.req.url);
    const forwarded = c.req.header('x-forwarded-host')?.split(',')[0]?.trim().toLowerCase();
    if (url.host !== config.publicHost && forwarded !== config.publicHost) return c.redirect(`${config.publicUrl}${url.pathname}${url.search}`, 302);

    const now = d.now();
    const state = randomToken();
    const verifier = randomToken();
    const nonce = randomToken(16);
    d.store.run('DELETE FROM logins WHERE created_at <= ?', now - LOGIN_MS);
    const pending = d.store.get<{ n: number }>('SELECT count(*) AS n FROM logins')!.n;
    if (pending >= MAX_PENDING_LOGINS) {
      d.log('Google sign-in: too many under way, the oldest let go');
      d.store.run('DELETE FROM logins WHERE state IN (SELECT state FROM logins ORDER BY created_at, rowid LIMIT ?)', pending - MAX_PENDING_LOGINS + 1);
    }
    d.store.run('INSERT INTO logins (state, verifier, nonce, return_to, created_at) VALUES (?, ?, ?, ?, ?)', state, verifier, nonce, safeReturn(c.req.query('return')), now);
    setCookie(c, LOGIN_COOKIE, state, { ...loginCookie, maxAge: LOGIN_MS / 1000 });
    const params = new URLSearchParams({
      client_id: config.google.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      code_challenge: pkceChallenge(verifier),
      code_challenge_method: 'S256',
      nonce,
      prompt: 'select_account',
    });
    return c.redirect(`${GOOGLE_AUTH_URL}?${params}`, 302);
  });

  app.get('/api/auth/google/callback', async (c) => {
    const failed = (reason: string) => {
      d.log(`Google sign-in failed: ${reason}`);
      return c.redirect('/?signin=failed', 302);
    };
    deleteCookie(c, LOGIN_COOKIE, loginCookie);
    const state = c.req.query('state') ?? '';
    const login = state ? d.store.get<LoginRow>('SELECT * FROM logins WHERE state = ?', state) : undefined;
    if (login) d.store.run('DELETE FROM logins WHERE state = ?', state);
    if (c.req.query('error') !== undefined) return c.redirect('/?signin=cancelled', 302);
    if (!config.google) return failed('Google sign-in is off');

    const cookieState = getCookie(c, LOGIN_COOKIE) ?? '';
    if (!state || !cookieState || !sameText(state, cookieState)) return failed('state does not match the login cookie');
    if (!login) return failed('no such login');
    if (d.now() - login.created_at >= LOGIN_MS) return failed('login took too long');
    const code = c.req.query('code');
    if (!code) return failed('no code');

    let idToken: unknown;
    try {
      const res = await d.fetch(GOOGLE_TOKEN_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: new URLSearchParams({
          code,
          client_id: config.google.clientId,
          client_secret: config.google.clientSecret,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
          code_verifier: login.verifier,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) return failed(`token endpoint answered ${res.status}`);
      const body: unknown = await res.json();
      idToken = isRecord(body) ? body.id_token : undefined;
    } catch {
      return failed('token endpoint could not be reached');
    }
    const claims = readIdToken(idToken, { clientId: config.google.clientId, nonce: login.nonce, now: d.now() });
    if (typeof claims === 'string') return failed(claims);
    signIn(c, claims);
    return c.redirect(safeReturn(login.return_to), 302);
  });

  app.post('/api/auth/dev', async (c) => {
    if (!config.authDev) throw new HttpError(404, 'not-found', 'Not found.');
    const body = await readObject(c, 4096);
    const email = normalEmail(body.email);
    if (!email) throw new HttpError(400, 'bad-request', 'That is not an email address.');
    const account = signIn(c, { sub: `dev:${email}`, email, name: body.name });
    return c.json({ account });
  });

  app.post('/api/auth/logout', (c) => {
    const auth = c.get('auth');
    if (auth) {
      d.store.run('DELETE FROM sessions WHERE id = ?', auth.sessionId);
      live.closeSession(auth.sessionId);
    }
    clearSessionCookie(c, config);
    return c.json({ ok: true });
  });
}
