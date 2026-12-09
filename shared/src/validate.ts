/**
 * Checks that a trip holds together: dates are real, references point at things that exist,
 * times and order keys are in range. Returns one human-readable line per problem, or an empty
 * list when the state is sound. Used on a trip file before it is opened.
 *
 * Whatever the app itself can save must pass, so a file it wrote always opens again unchanged:
 * a check here is only for what the app never writes. Two things it does write, and so are not
 * problems: events sharing an order key on a day (keys are made within each part of the day,
 * see keyAtIndex in day.ts, and the order breaks ties by id), and events, stays and day notes
 * outside the trip's dates (they are kept when the dates are narrowed, and show again when the
 * dates cover them).
 */
import { faceFrom } from './face.ts';
import { isOrderKey } from './order.ts';
import { tidyTransport } from './transport.ts';
import type { TripEvent, TripState } from './types.ts';

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar date written 'YYYY-MM-DD' (no 2026-02-30). */
export function isRealDate(s: unknown): s is string {
  if (typeof s !== 'string') return false;
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

function isInt(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n);
}

/** True when two plain values hold the same things, whatever order their fields are written in. */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => k in b && sameJson((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

export function validateState(state: TripState): string[] {
  const problems: string[] = [];
  const say = (msg: string): void => {
    problems.push(msg);
  };
  const { trip } = state;

  // Trip dates
  const startOk = isRealDate(trip.startDate);
  const endOk = isRealDate(trip.endDate);
  if (!startOk) say(`trip start date "${trip.startDate}" is not a real date`);
  if (!endOk) say(`trip end date "${trip.endDate}" is not a real date`);
  if (startOk && endOk && trip.startDate > trip.endDate) say(`trip ends (${trip.endDate}) before it starts (${trip.startDate})`);

  // Parts
  const partIds = new Set<string>();
  trip.parts.forEach((p, i) => {
    if (partIds.has(p.id)) say(`part id "${p.id}" is used twice`);
    partIds.add(p.id);
    if (!isInt(p.from) || p.from < 0 || p.from > 1439) say(`part "${p.id}" starts at ${p.from}, outside 0–1439`);
    const prev = trip.parts[i - 1];
    if (prev && p.from < prev.from) say(`parts are not sorted by start: "${p.id}" (${p.from}) comes after "${prev.id}" (${prev.from})`);
  });

  // Categories
  const categoryIds = new Set<string>();
  for (const c of trip.categories) {
    if (categoryIds.has(c.id)) say(`category id "${c.id}" is used twice`);
    categoryIds.add(c.id);
  }

  // Days
  for (const [key, day] of Object.entries(state.days)) {
    if (day.date !== key) say(`day stored under ${key} says its date is ${day.date}`);
    if (!isRealDate(key)) say(`day "${key}" is not a real date`);
    if (day.outbound !== undefined && !sameJson(tidyTransport(day.outbound), day.outbound)) say(`day ${key} has transport to its stay that is not well-formed`);
  }

  // Places
  for (const [key, p] of Object.entries(state.places)) {
    const name = `place "${p.name || key}"`;
    if (p.id !== key) say(`${name} is stored under ${key} but its id is ${p.id}`);
    const hasLat = p.lat !== null;
    const hasLng = p.lng !== null;
    if (hasLat !== hasLng) say(`${name} has only one of latitude and longitude`);
    if (hasLat && (typeof p.lat !== 'number' || !Number.isFinite(p.lat) || p.lat < -90 || p.lat > 90)) say(`${name} has latitude ${p.lat}, outside -90–90`);
    if (hasLng && (typeof p.lng !== 'number' || !Number.isFinite(p.lng) || p.lng < -180 || p.lng > 180)) say(`${name} has longitude ${p.lng}, outside -180–180`);
    if (p.located === 'none' && (hasLat || hasLng)) say(`${name} has coordinates but is marked as not located`);
    if (p.located !== 'none' && !(hasLat && hasLng)) say(`${name} is marked located ("${p.located}") but has no coordinates`);
  }

  // Events
  const events = state.events;
  /** A block as the screens call it (its place, else its words, else its category), then its key. */
  const eventName = (e: TripEvent, key: string) => {
    const place = (e.placeId !== null ? state.places[e.placeId] : undefined) ?? null;
    const category = trip.categories.find((c) => c.id === e.categoryId) ?? null;
    const called = faceFrom(e, place, category).title;
    return called ? `event "${called}" (${key})` : `event ${key}`;
  };
  for (const [key, e] of Object.entries(events)) {
    const name = eventName(e, key);
    if (e.id !== key) say(`${name} is stored under ${key} but its id is ${e.id}`);
    if (!isRealDate(e.date)) say(`${name} has date "${e.date}", not a real date`);

    if (e.categoryId !== null && !categoryIds.has(e.categoryId)) say(`${name} has category "${e.categoryId}", which does not exist`);
    if (e.partId !== null && !partIds.has(e.partId)) say(`${name} is under part "${e.partId}", which does not exist`);
    if (e.placeId !== null && !state.places[e.placeId]) say(`${name} points at place "${e.placeId}", which does not exist`);

    if (e.backupOf !== null) {
      const main = events[e.backupOf];
      if (e.backupOf === key) say(`${name} is a backup of itself`);
      else if (!main) say(`${name} is a backup of "${e.backupOf}", which does not exist`);
      else {
        if (main.date !== e.date) say(`${name} is on ${e.date} but the event it backs up is on ${main.date}`);
        if (main.backupOf !== null) say(`${name} backs up ${eventName(main, main.id)}, which is itself a backup`);
      }
    }

    if (e.start !== null && (!isInt(e.start) || e.start < 0 || e.start > 1439)) say(`${name} starts at ${e.start}, outside 0–1439`);
    if (e.end !== null && !isInt(e.end)) say(`${name} ends at ${e.end}, not a whole minute`);
    if (e.start !== null && e.end !== null && e.end <= e.start) say(`${name} ends (${e.end}) at or before it starts (${e.start})`);
    if (e.flexible !== undefined && e.flexible !== true) say(`${name} has flexible set to ${JSON.stringify(e.flexible)}; a fixed start leaves it out`);
    else if (e.flexible && e.start === null) say(`${name} is marked flexible but has no start`);

    if (e.inbound !== undefined && !sameJson(tidyTransport(e.inbound), e.inbound)) say(`${name} has transport to it that is not well-formed`);
    if (e.inbound !== undefined && e.backupOf !== null) say(`${name} is a backup but has transport to it`);

    if (!isOrderKey(e.pos)) say(`${name} has position "${e.pos}", not a valid order key`);
  }

  // Stays
  for (const [key, s] of Object.entries(state.stays)) {
    const name = `stay "${s.name || key}"`;
    if (s.id !== key) say(`${name} is stored under ${key} but its id is ${s.id}`);
    if (!isInt(s.nights) || s.nights < 1) say(`${name} has ${s.nights} nights; it needs at least 1`);
    if (!isRealDate(s.checkIn)) say(`${name} checks in on "${s.checkIn}", not a real date`);
    if (s.placeId !== null && !state.places[s.placeId]) say(`${name} points at place "${s.placeId}", which does not exist`);
  }

  return problems;
}
