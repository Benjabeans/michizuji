/**
 * What every part of the server shares: its dependencies, the signed-in person on a request,
 * errors as JSON, and reading a JSON body within a size limit.
 */
import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { Account } from '../../shared/src/index.ts';
import type { Config } from './config.ts';
import type { Store } from './db.ts';

export interface Deps {
  store: Store;
  config: Config;
  /** Used for Google's token endpoint, so tests can stand in for Google. */
  fetch: typeof fetch;
  /** Milliseconds since 1970. */
  now: () => number;
  /** One line to the log. Never pass it a secret, a cookie, a code, a token or an email. */
  log: (line: string) => void;
}

export interface Auth {
  /** The session's id: the sha256 of its token. */
  sessionId: string;
  account: Account;
}

export type Env = { Variables: { auth: Auth | null } };

export type ErrorCode =
  | 'bad-request'
  | 'bad-origin'
  | 'signed-out'
  | 'forbidden'
  | 'not-found'
  | 'conflict'
  | 'limit'
  | 'invalid'
  | 'too-big'
  | 'unsupported'
  | 'server';

/** An error the client is told about: `{ error: code, message }` with this status. */
export class HttpError extends Error {
  readonly status: ContentfulStatusCode;
  readonly code: ErrorCode;

  constructor(status: ContentfulStatusCode, code: ErrorCode, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The signed-in person, or a 401. */
export function requireAuth(c: Context<Env>): Auth {
  const auth = c.get('auth');
  if (!auth) throw new HttpError(401, 'signed-out', 'Sign in first.');
  return auth;
}

/** The request's body as JSON, refused when it is not JSON or is larger than `max` bytes. */
export async function readJson(c: Context<Env>, max: number): Promise<unknown> {
  const type = c.req.header('content-type') ?? '';
  if (!/^application\/json\s*(;|$)/i.test(type)) throw new HttpError(415, 'unsupported', 'Send JSON.');
  const declared = Number(c.req.header('content-length'));
  if (Number.isFinite(declared) && declared > max) throw new HttpError(413, 'too-big', 'That is too large.');
  const body = c.req.raw.body;
  if (!body) throw new HttpError(400, 'bad-request', 'The body is empty.');
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      throw new HttpError(413, 'too-big', 'That is too large.');
    }
    chunks.push(value);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'bad-request', 'The body is not valid JSON.');
  }
}

/** The body as an object, or a 400. */
export async function readObject(c: Context<Env>, max: number): Promise<Record<string, unknown>> {
  const body = await readJson(c, max);
  if (!isRecord(body)) throw new HttpError(400, 'bad-request', 'Send a JSON object.');
  return body;
}

const EMAIL_RE = /^[^\s@<>()",;:\\[\]]+@[^\s@<>()",;:\\[\]]+\.[^\s@<>()",;:\\[\]]+$/;

/** An email trimmed and lowercased, or null when it doesn't look like one. */
export function normalEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && EMAIL_RE.test(email) ? email : null;
}

/** What to call someone with no name: the part of the email before the @. */
export function nameOr(name: unknown, email: string): string {
  const given = typeof name === 'string' ? name.trim().slice(0, 100).trim() : '';
  return given || email.split('@')[0]!.slice(0, 100);
}
