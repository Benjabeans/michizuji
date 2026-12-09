/**
 * The way in to a day that wakes up nowhere (the flight in: `DayView.ends.arrive`), kept as the
 * way in when the day gains its first stop or loses its last.
 *
 * Where it is saved depends on the day. With stops it is the first stop's (`inbound`), and the
 * day's own transport (`Day.outbound`) is the way from the last stop to the night's stay. With
 * no stops nothing comes before the stay, so the day's own transport is the way in to it. A
 * change that adds the first stop, or takes the last one away, would so turn the one into the
 * other. Run inside dispatch, as kept.ts is, this moves the way in across instead, in the same
 * step, so one undo takes back the change and the move together:
 *
 *  - The first stop comes: the way in goes to that stop, unless it has transport of its own
 *    (then nothing moves, and nothing typed is lost).
 *  - The last stop goes (deleted, moved to another day, taken off the map): the way in it held
 *    comes back to the day. The day's own transport was the way from that stop to the stay; with
 *    the stop gone that stretch is gone too, so it goes as well, whether or not there was a way
 *    in to take its place.
 */
import { buildDay } from './day.ts';
import type { Op } from './ops.ts';
import type { DateStr, Id, TripState } from './types.ts';
import { sameJson } from './validate.ts';

/** The days whose stops a change can have added or taken away: those of the events it changed, or whose places it changed. */
function touched(before: TripState, after: TripState): Set<DateStr> {
  const dates = new Set<DateStr>();
  if (before.events !== after.events) {
    for (const id of new Set([...Object.keys(before.events), ...Object.keys(after.events)])) {
      const was = before.events[id];
      const now = after.events[id];
      if (was === now) continue;
      if (was) dates.add(was.date);
      if (now) dates.add(now.date);
    }
  }
  if (before.places !== after.places) {
    for (const ev of Object.values(after.events)) if (ev.placeId !== null && before.places[ev.placeId] !== after.places[ev.placeId]) dates.add(ev.date);
  }
  return dates;
}

/**
 * The ops that keep the way in to each day the change from `before` to `after` touched where
 * it belongs, to apply after it. `after` is the trip once the change, and the kept routes it
 * left behind, have gone through (kept.ts).
 */
export function arrivalMoves(before: TripState, after: TripState): Op[] {
  if (before.events === after.events && before.places === after.places) return [];
  const ops: Op[] = [];
  /** Events whose transport is moved off them below, so they have room for another. */
  const freed = new Set<Id>();
  const gained: { date: DateStr; first: Id }[] = [];
  for (const date of touched(before, after)) {
    const was = buildDay(before, date).ends.arrive?.owner;
    const now = buildDay(after, date).ends.arrive?.owner;
    if (was?.kind !== 'event' && now?.kind === 'event') gained.push({ date, first: now.id });
    if (was?.kind !== 'event' || now?.kind === 'event') continue;
    // The last stop has gone. Transport the change itself saved on the day is the person's own doing.
    const own = before.days[date]?.outbound ?? null;
    const left = after.days[date]?.outbound ?? null;
    if (left && !sameJson(own, left)) continue;
    const wayIn = before.events[was.id]?.inbound ?? null;
    if (left || wayIn) ops.push({ t: 'day.patch', date, patch: { outbound: wayIn } });
    if (!wayIn) continue;
    // Off the stop it was for, wherever that went; or off the backup that took a deleted stop's place, and its transport with it.
    const holder = Object.values(after.events).find((ev) => sameJson(ev.inbound, wayIn) && (ev.id === was.id || !sameJson(before.events[ev.id]?.inbound, wayIn)));
    if (holder) {
      ops.push({ t: 'event.patch', id: holder.id, patch: { inbound: null } });
      freed.add(holder.id);
    }
  }
  for (const { date, first } of gained) {
    const wayIn = after.days[date]?.outbound;
    if (!wayIn || !sameJson(before.days[date]?.outbound, wayIn)) continue;
    if (after.events[first]?.inbound && !freed.has(first)) continue;
    ops.push({ t: 'event.patch', id: first, patch: { inbound: wayIn } }, { t: 'day.patch', date, patch: { outbound: null } });
  }
  return ops;
}
