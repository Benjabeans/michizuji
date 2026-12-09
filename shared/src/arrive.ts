/**
 * The one-time conversion of a version-3 trip to the current model.
 *
 * In version 3 a stretch's transport was kept on the stop it leaves from (`onward`), and the
 * day held the one out of the morning's stay. Now it is kept on the stop it arrives at
 * (`inbound`), and the day holds the one to the night's stay (`outbound`; see Transport in
 * types.ts). Nothing is added or taken away: on every day each saved transport moves one stop
 * along the line, so every stretch still shows exactly what it showed. (The one thing let go
 * is transport on a backup, which a well-formed version-3 trip never had: a backup holds none.)
 *
 *  - the day's (out of the morning's stay, or the way in from outside the plan) goes to the
 *    first stop; on a day with no stops it stays with the day;
 *  - a stop's goes to the stop after it; the last stop's (to the night's stay, or the way out
 *    of the plan) goes to the day;
 *  - one saved on an event with no place on the map, which no stretch ran from, stays on it.
 */
import { orderDay } from './day.ts';
import type { DateStr, Day, DayV3, Id, Transport, TripEvent, TripEventV3, TripState, TripStateV3 } from './types.ts';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Brings a version-3 trip to the current model. */
export function arriveTransport(old: TripStateV3): TripState {
  // Everything but the transport is as it was.
  const events: Record<Id, TripEvent> = {};
  const onward = new Map<Id, Transport>();
  for (const [id, was] of Object.entries(old.events)) {
    if (!isRecord(was)) continue;
    const { onward: held, ...rest } = was as TripEventV3;
    events[id] = rest;
    if (isRecord(held)) onward.set(id, held);
  }
  const days: Record<DateStr, Day> = {};
  const dayOnward = new Map<DateStr, Transport>();
  for (const [date, was] of Object.entries(old.days)) {
    if (!isRecord(was)) continue;
    const { onward: held, ...rest } = was as DayV3;
    days[date] = rest;
    if (isRecord(held)) dayOnward.set(date, held);
  }
  const state: TripState = { ...old, days, events };
  if (onward.size === 0 && dayOnward.size === 0) return dropEmptyDays(state);

  const inbound = new Map<Id, Transport>();
  const outbound = new Map<DateStr, Transport>();
  const onMap = (ev: TripEvent): boolean => {
    const place = ev.placeId !== null ? state.places[ev.placeId] : undefined;
    return !!place && place.lat !== null && place.lng !== null;
  };
  const dates = new Set<DateStr>(dayOnward.keys());
  for (const id of onward.keys()) dates.add(events[id]!.date);
  for (const date of dates) {
    let mains: TripEvent[];
    try {
      mains = orderDay(state, date).flatMap((group) => group.items.map((item) => item.event));
    } catch {
      // A day that can't be put in order keeps its transport where it was, under the new names.
      mains = [];
    }
    const stops = mains.filter(onMap);
    const fromDay = dayOnward.get(date);
    if (fromDay) {
      const first = stops[0];
      if (first) inbound.set(first.id, fromDay);
      else outbound.set(date, fromDay);
    }
    const listed = new Set(mains.map((ev) => ev.id));
    stops.forEach((stop, i) => {
      const held = onward.get(stop.id);
      if (!held) return;
      const next = stops[i + 1];
      if (next) inbound.set(next.id, held);
      else outbound.set(date, held);
    });
    for (const ev of mains) {
      const held = onward.get(ev.id);
      // No stretch ran from it: it stays with its event.
      if (held && !onMap(ev)) inbound.set(ev.id, held);
    }
    // Anything else the day's order did not list (it could not be read) stays with its event
    // too. Only a backup's is let go: a backup never holds transport, in this model or the last.
    for (const [id, held] of onward) {
      if (events[id]!.date === date && !listed.has(id) && events[id]!.backupOf === null && !inbound.has(id)) inbound.set(id, held);
    }
  }

  for (const [id, transport] of inbound) events[id] = { ...events[id]!, inbound: transport };
  for (const [date, transport] of outbound) days[date] = { ...(days[date] ?? { date, label: '', notes: '' }), outbound: transport };
  return dropEmptyDays(state);
}

/** A day has an entry only while it says something. */
function dropEmptyDays(state: TripState): TripState {
  const days: Record<DateStr, Day> = {};
  for (const [date, day] of Object.entries(state.days)) {
    if (day.label || day.notes || day.outbound) days[date] = day;
  }
  return { ...state, days };
}
