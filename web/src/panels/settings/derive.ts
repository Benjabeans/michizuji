/**
 * Counts and lookups the panels show, worked out from trip state. Pure functions, no React.
 */
import { addDays, compareKeys, isBackup } from '@shared';
import type { DateStr, Id, Stay, TripEvent, TripState } from '@shared';

/** The dates of a stay's nights, check-in first. */
export function nightsOf(stay: Pick<Stay, 'checkIn' | 'nights'>): DateStr[] {
  return Array.from({ length: Math.max(1, stay.nights) }, (_, i) => addDays(stay.checkIn, i));
}

/** The day the stay ends: the morning after its last night. */
export function checkOutOf(stay: Pick<Stay, 'checkIn' | 'nights'>): DateStr {
  return addDays(stay.checkIn, Math.max(1, stay.nights));
}

/** Stays that have the night of `date`, by check-in. */
export function staysOnNight(state: TripState, date: DateStr): Stay[] {
  return Object.values(state.stays)
    .filter((s) => s.checkIn <= date && date < checkOutOf(s))
    .sort((a, b) => (a.checkIn < b.checkIn ? -1 : a.checkIn > b.checkIn ? 1 : compareKeys(a.id, b.id)));
}

/** Other stays sharing a night with `stay`, with the shared nights. */
export function stayOverlaps(state: TripState, stay: Stay): { stay: Stay; nights: DateStr[] }[] {
  const mine = new Set(nightsOf(stay));
  return Object.values(state.stays)
    .filter((s) => s.id !== stay.id)
    .map((s) => ({ stay: s, nights: nightsOf(s).filter((d) => mine.has(d)) }))
    .filter((o) => o.nights.length > 0)
    .sort((a, b) => (a.nights[0]! < b.nights[0]! ? -1 : 1));
}

/** How many events and stays fall (wholly or partly) outside the dates from `start` to `end`. */
export function outsideDates(state: TripState, start: DateStr, end: DateStr): { events: number; stays: number } {
  const events = Object.values(state.events).filter((e) => e.date < start || e.date > end).length;
  const stays = Object.values(state.stays).filter((s) => s.checkIn < start || addDays(s.checkIn, s.nights - 1) > end).length;
  return { events, stays };
}

/** Events filed under a part without a time of their own: they become "any time" when it goes. */
export function eventsUnderPart(state: TripState, partId: Id): number {
  return Object.values(state.events).filter((e) => e.start === null && e.partId === partId).length;
}

export function eventsInCategory(state: TripState, categoryId: Id): number {
  return Object.values(state.events).filter((e) => e.categoryId === categoryId).length;
}

/** Main events on a day that still need booking (needed, or opening later). */
export function bookingsToMake(state: TripState, date: DateStr): number {
  return Object.values(state.events).filter(
    (e) => e.date === date && !isBackup(state, e) && (e.booking.status === 'needed' || e.booking.status === 'opens'),
  ).length;
}

function byWhen(a: TripEvent, b: TripEvent): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  return (a.start ?? 1440) - (b.start ?? 1440) || compareKeys(a.pos, b.pos) || compareKeys(a.id, b.id);
}

/** What points at a place: events in date order, and stays. */
export function placeUses(state: TripState, placeId: Id): { events: TripEvent[]; stays: Stay[] } {
  const events = Object.values(state.events)
    .filter((e) => e.placeId === placeId)
    .sort(byWhen);
  const stays = Object.values(state.stays)
    .filter((s) => s.placeId === placeId)
    .sort((a, b) => (a.checkIn < b.checkIn ? -1 : a.checkIn > b.checkIn ? 1 : 0));
  return { events, stays };
}

/** "1 event", "3 events". */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
