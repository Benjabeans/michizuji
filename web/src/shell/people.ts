/**
 * How people on a shared trip are shown: the paint of their avatar and the words for their role.
 * Used by the header, the start screen and the Share panel, so a person looks the same in each.
 */
import type { Id, Role } from '@shared';
import { PAINTS } from '../ui/index.ts';
import type { Paint } from '../ui/index.ts';

/** A paint for a person, the same on every screen and every visit: picked by their account id. */
export function paintFor(id: Id): Paint {
  let h = 0;
  for (const ch of id) h = (Math.imul(h, 31) + ch.charCodeAt(0)) >>> 0;
  return PAINTS[h % PAINTS.length]!;
}

/** What a role lets someone do, in the words the screens use. */
export const ROLE_LABEL: Record<Role, string> = {
  owner: 'Owner',
  editor: 'Can edit',
  viewer: 'Can view',
};

/** The error's own message when it has one: the server's words say what went wrong. */
export function messageOf(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}
