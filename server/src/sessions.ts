/**
 * Sessions: a random token in an HttpOnly cookie, of which the server keeps only the sha256.
 * A session lasts 90 days and is stretched back to 90 whenever it is used with under 60 left.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { Context } from 'hono';
import { deleteCookie, setCookie } from 'hono/cookie';
import { parse } from 'hono/utils/cookie';
import type { Config } from './config.ts';
import type { Auth, Deps, Env } from './http.ts';

const DAY_MS = 86_400_000;
export const SESSION_MS = 90 * DAY_MS;
/** A session used with less than this left is stretched again. */
export const EXTEND_UNDER_MS = 60 * DAY_MS;
/** How often a session's (and its account's) seen_at is written while it is in use. */
const SEEN_EVERY_MS = 60 * 60_000;

export function sessionCookie(config: Config): string {
  return config.secure ? '__Host-trip_session' : 'trip_session';
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** Starts a session for the account and answers its token. */
export function createSession(d: Deps, accountId: string): string {
  const token = randomToken();
  const now = d.now();
  d.store.run('DELETE FROM sessions WHERE expires_at <= ?', now);
  d.store.run('INSERT INTO sessions (id, account_id, created_at, seen_at, expires_at) VALUES (?, ?, ?, ?, ?)', hashToken(token), accountId, now, now, now + SESSION_MS);
  return token;
}

interface SessionRow {
  id: string;
  expires_at: number;
  seen_at: number;
  account_id: string;
  name: string;
  email: string;
}

export interface FoundSession {
  auth: Auth;
  expiresAt: number;
  seenAt: number;
}

/** The session a token belongs to, when it is still valid. An expired one is deleted. */
export function findSession(d: Deps, token: string | undefined): FoundSession | null {
  if (!token || token.length > 200) return null;
  const id = hashToken(token);
  const row = d.store.get<SessionRow>(
    'SELECT s.id, s.expires_at, s.seen_at, a.id AS account_id, a.name, a.email FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.id = ?',
    id,
  );
  if (!row) return null;
  if (row.expires_at <= d.now()) {
    d.store.run('DELETE FROM sessions WHERE id = ?', id);
    return null;
  }
  return { auth: { sessionId: id, account: { id: row.account_id, name: row.name, email: row.email } }, expiresAt: row.expires_at, seenAt: row.seen_at };
}

/** True while the session with this id exists and has not run out. */
export function sessionValid(d: Deps, sessionId: string): boolean {
  const row = d.store.get<{ expires_at: number }>('SELECT expires_at FROM sessions WHERE id = ?', sessionId);
  return !!row && row.expires_at > d.now();
}

/** The session token in a raw Cookie header (for the live connection, which Hono doesn't see). */
export function tokenFromCookieHeader(config: Config, header: string | undefined): string | undefined {
  if (!header) return undefined;
  return parse(header, sessionCookie(config))[sessionCookie(config)];
}

export function setSessionCookie(c: Context<Env>, config: Config, token: string): void {
  setCookie(c, sessionCookie(config), token, { httpOnly: true, secure: config.secure, sameSite: 'Lax', path: '/', maxAge: SESSION_MS / 1000 });
}

export function clearSessionCookie(c: Context<Env>, config: Config): void {
  deleteCookie(c, sessionCookie(config), { httpOnly: true, secure: config.secure, sameSite: 'Lax', path: '/' });
}

/**
 * Stretches a session that is in use: back to 90 days when under 60 are left (with a fresh
 * cookie), and notes when it was last seen, at most once an hour.
 */
export function touchSession(c: Context<Env>, d: Deps, found: FoundSession, token: string): void {
  const now = d.now();
  const { sessionId, account } = found.auth;
  if (found.expiresAt - now < EXTEND_UNDER_MS) {
    d.store.run('UPDATE sessions SET expires_at = ?, seen_at = ? WHERE id = ?', now + SESSION_MS, now, sessionId);
    d.store.run('UPDATE accounts SET seen_at = ? WHERE id = ?', now, account.id);
    setSessionCookie(c, d.config, token);
  } else if (now - found.seenAt > SEEN_EVERY_MS) {
    d.store.run('UPDATE sessions SET seen_at = ? WHERE id = ?', now, sessionId);
    d.store.run('UPDATE accounts SET seen_at = ? WHERE id = ?', now, account.id);
  }
}
