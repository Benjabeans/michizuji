/**
 * Who is on a trip, as the database has it: accounts, members and invites.
 */
import { newId } from '../../shared/src/index.ts';
import type { Account, Invite, InviteRole, Member, Role } from '../../shared/src/index.ts';
import type { Deps } from './http.ts';
import { nameOr } from './http.ts';

/** The role someone has on a trip, or null when they are not on it (or there is no such trip). */
export function roleOf(d: Deps, tripId: string, accountId: string): Role | null {
  return d.store.get<{ role: Role }>('SELECT role FROM members WHERE trip_id = ? AND account_id = ?', tripId, accountId)?.role ?? null;
}

interface MemberRow {
  id: string;
  name: string;
  email: string;
  role: Role;
}

/** Everyone on a trip, the owner first, then in the order they joined. */
export function memberRows(d: Deps, tripId: string): MemberRow[] {
  return d.store.all<MemberRow>(
    `SELECT a.id, a.name, a.email, m.role FROM members m JOIN accounts a ON a.id = m.account_id
     WHERE m.trip_id = ? ORDER BY m.role <> 'owner', m.added_at, m.rowid`,
    tripId,
  );
}

/** A member as someone with `viewerRole` sees them: only the owner sees emails. */
export function asMember(row: MemberRow, viewerRole: Role): Member {
  const member: Member = { id: row.id, name: row.name, role: row.role };
  if (viewerRole === 'owner') member.email = row.email;
  return member;
}

export function membersFor(rows: MemberRow[], viewerRole: Role): Member[] {
  return rows.map((row) => asMember(row, viewerRole));
}

export function invitesOf(d: Deps, tripId: string): Invite[] {
  return d.store.all<Invite>('SELECT id, email, role FROM invites WHERE trip_id = ? ORDER BY created_at, rowid', tripId).map((r) => ({ id: r.id, email: r.email, role: r.role }));
}

/** The account that signs in with this email, the one seen last when there are several. */
export function accountByEmail(d: Deps, email: string): Account | null {
  const row = d.store.get<Account>('SELECT id, name, email FROM accounts WHERE email = ? ORDER BY seen_at DESC, id LIMIT 1', email);
  return row ? { id: row.id, name: row.name, email: row.email } : null;
}

export function addMember(d: Deps, tripId: string, accountId: string, role: Role, addedBy: string | null): boolean {
  return d.store.run('INSERT INTO members (trip_id, account_id, role, added_at, added_by) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING', tripId, accountId, role, d.now(), addedBy) > 0;
}

/**
 * Creates or updates the account that signs in as `sub`, then turns the invites waiting for its
 * email into memberships. Answers the account and the trips it joined.
 */
export function signInAccount(d: Deps, who: { sub: string; email: string; name: unknown }): { account: Account; joined: string[] } {
  const email = who.email.toLowerCase();
  const name = nameOr(who.name, email);
  const now = d.now();
  return d.store.tx(() => {
    const existing = d.store.get<{ id: string }>('SELECT id FROM accounts WHERE google_sub = ?', who.sub);
    const id = existing?.id ?? newId('ac');
    if (existing) d.store.run('UPDATE accounts SET email = ?, name = ?, seen_at = ? WHERE id = ?', email, name, now, id);
    else d.store.run('INSERT INTO accounts (id, google_sub, email, name, created_at, seen_at) VALUES (?, ?, ?, ?, ?, ?)', id, who.sub, email, name, now, now);
    const joined = new Set<string>();
    for (const invite of d.store.all<{ id: string; trip_id: string; role: InviteRole; created_by: string | null }>('SELECT id, trip_id, role, created_by FROM invites WHERE email = ?', email)) {
      if (addMember(d, invite.trip_id, id, invite.role, invite.created_by)) joined.add(invite.trip_id);
      d.store.run('DELETE FROM invites WHERE id = ?', invite.id);
    }
    return { account: { id, name, email }, joined: [...joined] };
  });
}
