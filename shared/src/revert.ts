/**
 * Taking back one change after others have followed it. Undo steps back through history in
 * order; this instead works out the ops that put right what one change did, so "Undo" on a
 * "Deleted …" message still restores that thing when something else has been edited since.
 */
import type { Op } from './ops.ts';
import type { Id, TripState } from './types.ts';

function same(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/** The fields of `before` that `after` changed, with their earlier values. Null when there are none. */
function changedFields<T extends object>(before: T, after: T): Partial<T> | null {
  const patch: Partial<T> = {};
  let any = false;
  // A field the change added (the transport to an event) goes back to "none", which a patch says with null.
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)]) as Set<keyof T>) {
    if (key === 'id' || same(before[key], after[key])) continue;
    patch[key] = (key in before ? before[key] : null) as T[keyof T];
    any = true;
  }
  return any ? patch : null;
}

interface Entity {
  id: Id;
}

/** For one kind of thing: put back what was removed, restore changed fields, list what was added. */
function diff<T extends Entity>(before: Record<Id, T>, after: Record<Id, T>) {
  const removed: T[] = [];
  const changed: { id: Id; patch: Partial<T> }[] = [];
  const added: Id[] = [];
  for (const item of Object.values(before)) {
    const now = after[item.id];
    if (!now) removed.push(item);
    else if (now !== item) {
      const patch = changedFields(item, now);
      if (patch) changed.push({ id: item.id, patch });
    }
  }
  for (const id of Object.keys(after)) if (!before[id]) added.push(id);
  return { removed, changed, added };
}

/**
 * The ops that take back the change from `before` to `after`, to apply to the trip as it is
 * now. Things the change removed come back whole; things it altered get only the altered fields
 * back, so later edits to their other fields are kept; things it added are removed.
 */
export function revertOps(before: TripState, after: TripState): Op[] {
  if (before === after) return [];
  const ops: Op[] = [];

  // Settings first: an event put back under a part or category needs it to exist.
  const tripPatch = changedFields(
    { name: before.trip.name, tz: before.trip.tz, startDate: before.trip.startDate, endDate: before.trip.endDate, currency: before.trip.currency, usesParts: before.trip.usesParts },
    { name: after.trip.name, tz: after.trip.tz, startDate: after.trip.startDate, endDate: after.trip.endDate, currency: after.trip.currency, usesParts: after.trip.usesParts },
  );
  if (tripPatch) ops.push({ t: 'trip.patch', patch: tripPatch });
  if (!same(before.trip.parts, after.trip.parts)) ops.push({ t: 'parts.set', parts: before.trip.parts });
  if (!same(before.trip.categories, after.trip.categories)) ops.push({ t: 'categories.set', categories: before.trip.categories });

  // Places before the events and stays that point at them.
  const places = diff(before.places, after.places);
  for (const place of places.removed) ops.push({ t: 'place.put', place });
  for (const { id, patch } of places.changed) ops.push({ t: 'place.patch', id, patch });

  const stays = diff(before.stays, after.stays);
  for (const stay of stays.removed) ops.push({ t: 'stay.put', stay });
  for (const { id, patch } of stays.changed) ops.push({ t: 'stay.patch', id, patch });

  // Main events before backups, so a backup put back finds the event it hangs off.
  const events = diff(before.events, after.events);
  const mainsFirst = [...events.removed].sort((a, b) => Number(a.backupOf !== null) - Number(b.backupOf !== null));
  for (const event of mainsFirst) ops.push({ t: 'event.put', event });
  // The same among the changed: an event that goes back to being a main does so before another
  // goes back to being its backup. The other way round, the two would point at each other for
  // a moment, and the reducer refuses a backup of a backup.
  const rank = (patch: { backupOf?: Id | null }): number => (!('backupOf' in patch) ? 1 : patch.backupOf === null ? 0 : 2);
  const freedFirst = [...events.changed].sort((a, b) => rank(a.patch) - rank(b.patch));
  for (const { id, patch } of freedFirst) ops.push({ t: 'event.patch', id, patch });

  for (const date of new Set([...Object.keys(before.days), ...Object.keys(after.days)])) {
    const was = before.days[date] ?? { date, label: '', notes: '' };
    const now = after.days[date] ?? { date, label: '', notes: '' };
    const patch = changedFields({ label: was.label, notes: was.notes, outbound: was.outbound ?? null }, { label: now.label, notes: now.notes, outbound: now.outbound ?? null });
    if (patch) ops.push({ t: 'day.patch', date, patch });
  }

  // What the change added goes last, events before the places they use.
  for (const id of events.added) ops.push({ t: 'event.delete', id });
  for (const id of stays.added) ops.push({ t: 'stay.delete', id });
  for (const id of places.added) ops.push({ t: 'place.delete', id });
  return ops;
}
