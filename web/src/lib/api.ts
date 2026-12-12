/**
 * The trip server's HTTP routes (server/ and docs/plan.md §7). Every call goes to the same
 * address the page came from, with the sign-in cookie. A page served without the server (the
 * plain files on the tailnet, the test build) gets "unavailable" back, never an exception it
 * did not expect.
 */
import type { Id, InviteRole, Invite, Member, MeResponse, MembersResponse, Role, TripState, TripSummary } from '@shared';

export type ApiErrorCode = 'offline' | 'unavailable' | 'signed-out' | 'not-found' | 'forbidden' | 'conflict' | 'invalid' | 'error';

export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  constructor(status: number, code: ApiErrorCode, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

function codeOf(status: number): ApiErrorCode {
  if (status === 401) return 'signed-out';
  if (status === 404) return 'not-found';
  if (status === 403) return 'forbidden';
  if (status === 409) return 'conflict';
  if (status === 400 || status === 413 || status === 422) return 'invalid';
  return 'error';
}

async function call<T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: body === undefined ? { Accept: 'application/json' } : { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'offline', 'No connection to the trip server.');
  }
  // Plain file hosting answers with the page itself, or a 404 page: there is no server here.
  if (!(res.headers.get('content-type') ?? '').includes('application/json')) {
    throw new ApiError(res.status, res.status >= 500 ? 'offline' : 'unavailable', 'The trip server is not reachable from this address.');
  }
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    throw new ApiError(res.status, 'error', 'The trip server sent something unreadable.');
  }
  if (!res.ok) {
    const message = data && typeof data === 'object' && typeof (data as { message?: unknown }).message === 'string' ? (data as { message: string }).message : `The trip server said no (${res.status}).`;
    throw new ApiError(res.status, res.status >= 502 ? 'offline' : codeOf(res.status), message);
  }
  return data as T;
}

const trip = (id: Id) => `/api/trips/${encodeURIComponent(id)}`;

export const api = {
  me: () => call<MeResponse>('GET', '/api/me'),
  /** Local testing only: the server offers it when started with AUTH_DEV=1. */
  devSignIn: (email: string, name: string) => call<unknown>('POST', '/api/auth/dev', { email, name }),
  signOut: () => call<unknown>('POST', '/api/auth/logout'),

  trips: () => call<{ trips: TripSummary[] }>('GET', '/api/trips'),
  createTrip: (state: TripState) => call<{ id: Id; rev: number }>('POST', '/api/trips', { state }),
  trip: (id: Id) => call<{ state: TripState; rev: number; role: Role }>('GET', trip(id)),
  deleteTrip: (id: Id) => call<unknown>('DELETE', trip(id)),

  members: (id: Id) => call<MembersResponse>('GET', `${trip(id)}/members`),
  invite: (id: Id, email: string, role: InviteRole) => call<{ member?: Member; invite?: Invite }>('POST', `${trip(id)}/invites`, { email, role }),
  revokeInvite: (id: Id, inviteId: Id) => call<unknown>('DELETE', `${trip(id)}/invites/${encodeURIComponent(inviteId)}`),
  setRole: (id: Id, accountId: Id, role: InviteRole) => call<unknown>('PATCH', `${trip(id)}/members/${encodeURIComponent(accountId)}`, { role }),
  /** Removes someone from the trip; with one's own id, leaves it. */
  removeMember: (id: Id, accountId: Id) => call<unknown>('DELETE', `${trip(id)}/members/${encodeURIComponent(accountId)}`),
};

/** Where "Sign in with Google" goes: the server sends the person to Google and back to `returnTo`. */
export function googleSignInUrl(returnTo: string): string {
  return `/api/auth/google?return=${encodeURIComponent(returnTo)}`;
}
