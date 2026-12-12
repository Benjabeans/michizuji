/**
 * Shared trips: who may do what, and the messages the browser and the server pass over the
 * live connection (docs/plan.md §6 and §7). Both ends import this file, so a role means the
 * same thing in the screens as in the server's check, and a message has one shape.
 *
 * The server is the one that decides. The browser uses the same rules only to hide what a role
 * can't do and to stop an edit before it is made.
 */
import type { Op } from './ops.ts';
import type { DateStr, Id, TripState } from './types.ts';

export type Role = 'owner' | 'editor' | 'viewer';
/** The roles an invite can give. There is one owner, the person who put the trip on the server. */
export type InviteRole = Exclude<Role, 'owner'>;

export const ROLES: readonly Role[] = ['owner', 'editor', 'viewer'];
export const INVITE_ROLES: readonly InviteRole[] = ['editor', 'viewer'];

export function isRole(value: unknown): value is Role {
  return value === 'owner' || value === 'editor' || value === 'viewer';
}

export function isInviteRole(value: unknown): value is InviteRole {
  return value === 'editor' || value === 'viewer';
}

/** Can change the plan: events, places, stays, day notes, parts of the day and categories. */
export function canEdit(role: Role | null | undefined): boolean {
  return role === 'owner' || role === 'editor';
}

/** The trip's own fields only its owner changes: its name, its zone and its dates (plan §7). */
export const OWNER_TRIP_FIELDS = ['name', 'tz', 'startDate', 'endDate'] as const;

/** True when someone with `role` may make this edit. */
export function opAllowed(role: Role, op: Op): boolean {
  if (role === 'owner') return true;
  if (role !== 'editor') return false;
  if (op.t === 'trip.patch') return !Object.keys(op.patch).some((key) => (OWNER_TRIP_FIELDS as readonly string[]).includes(key));
  return true;
}

/** What one person on a trip looks like to the others. The email is sent to the trip's owner only. */
export interface Member {
  id: Id;
  name: string;
  email?: string;
  role: Role;
}

/** Someone invited by email who has not signed in yet. Only the owner sees these. */
export interface Invite {
  id: Id;
  email: string;
  role: InviteRole;
}

/** The signed-in person. */
export interface Account {
  id: Id;
  name: string;
  email: string;
}

/** A trip in the list of trips shared with the signed-in person. */
export interface TripSummary {
  id: Id;
  name: string;
  startDate: DateStr;
  endDate: DateStr;
  role: Role;
  /** The owner's name. */
  owner: string;
  /** How many people are on the trip, the owner too. */
  members: number;
  /** Milliseconds since 1970. */
  updatedAt: number;
}

/** What `GET /api/me` answers. */
export interface MeResponse {
  account: Account | null;
  /** The ways to sign in this server offers. `dev` is only ever on for local testing. */
  signIn: { google: boolean; dev: boolean };
}

/** What `GET /api/trips/:id/members` answers. `invites` is there for the owner only. */
export interface MembersResponse {
  members: Member[];
  invites?: Invite[];
}

/** An edit sent by one browser: the ops one change made, in order. */
export interface Batch {
  /** The page that made the edit, so it can tell its own edits apart when they come back. */
  client: string;
  /** Counts up within one client. The server applies a (client, batch) pair once only. */
  batch: number;
  ops: Op[];
}

export type ClientMessage = ({ type: 'ops' } & Batch) | { type: 'ping' };

/** Why the server would not apply an edit. */
export type RejectReason = 'role' | 'invalid' | 'too-big' | 'busy';

export type ServerMessage =
  /** The first message on a connection: the whole trip as the server has it. */
  | { type: 'hello'; rev: number; state: TripState; role: Role; you: Id; members: Member[]; here: Id[] }
  /** An edit the server applied, sent to everyone on the trip, the one who made it too. */
  | { type: 'ops'; rev: number; ops: Op[]; by: Id; client: string; batch: number }
  /** An edit this page sent again that the server had already applied. Nothing changes. */
  | { type: 'ack'; client: string; batch: number }
  /** An edit the server refused. Nothing changed; the page drops it. */
  | { type: 'reject'; client: string; batch: number; reason: RejectReason; message: string }
  /** Who is on the trip changed: someone joined, left or got another role. */
  | { type: 'members'; members: Member[] }
  /** Who has the trip open right now (account ids). */
  | { type: 'here'; here: Id[] }
  /** This person's own role changed. */
  | { type: 'role'; role: Role }
  /** This person is no longer on the trip: they were removed, or the trip was deleted. The connection closes. */
  | { type: 'gone'; reason: 'removed' | 'deleted' }
  | { type: 'pong' };

/**
 * Close codes for the live connection, beyond the standard ones. 4401: not signed in (or the
 * session ended). 4404: no such trip, or not a member of it (the two are not told apart).
 */
export const CLOSE_SIGNED_OUT = 4401;
export const CLOSE_NOT_FOUND = 4404;

/** The largest trip the server keeps, as JSON. A large real trip is well under a tenth of this. */
export const MAX_TRIP_BYTES = 2_000_000;
/** The most ops in one batch. Taking back a big change can make a few hundred. */
export const MAX_BATCH_OPS = 2000;
/** The largest message the live connection accepts, in bytes. */
export const MAX_MESSAGE_BYTES = 4_000_000;
