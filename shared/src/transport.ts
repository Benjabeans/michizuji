/**
 * Transport between stops: the checks that keep one inside the model's rules, and what can be
 * read off it. What a transport is and where it lives is described at `Transport` in types.ts.
 */
import { tidyRoute } from './route.ts';
import { NO_BOOKING } from './types.ts';
import type { Booking, BookingStatus, Minutes, Money, Transport } from './types.ts';

const MAX_TITLE = 200;
const MAX_NOTES = 5000;
/** Three days, like a route: a transport may run past midnight, but not for ever. */
const MAX_MINUTES = 3 * 1440;

/**
 * How late a day's travel goes on: 06:00 the morning after, in minutes after the day's
 * midnight. A day's last stop can run to midnight or past it, and the way on from it (back to
 * the night's stay) leaves then, on the same page of the plan.
 */
export const NIGHT_END = 30 * 60;
const STATUSES: readonly BookingStatus[] = ['none', 'needed', 'opens', 'booked'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function tidyMoney(value: unknown): Money | null {
  if (!isRecord(value)) return null;
  const { amount, currency, perPerson } = value;
  if (typeof amount !== 'number' || !Number.isFinite(amount) || typeof currency !== 'string' || !currency) return null;
  return { amount, currency, perPerson: perPerson === true };
}

function tidyBooking(value: unknown): Booking {
  if (!isRecord(value)) return NO_BOOKING;
  const status = STATUSES.find((s) => s === value.status) ?? 'none';
  return {
    status,
    dueAt: typeof value.dueAt === 'string' ? value.dueAt : null,
    ref: typeof value.ref === 'string' ? value.ref : '',
    party: typeof value.party === 'number' && Number.isFinite(value.party) ? value.party : null,
    note: typeof value.note === 'string' ? value.note : '',
  };
}

/**
 * A transport as the model allows it, or null when it is not one. A 'route' must carry a
 * well-formed route; an 'own' never carries one. Times follow an event's rules (an end only
 * with a start, and after it), except that a start may also be in the night after the day,
 * up to `NIGHT_END`: the way back from a stop that runs past midnight. The result holds only
 * the fields the model knows.
 */
export function tidyTransport(value: unknown): Transport | null {
  if (!isRecord(value) || (value.kind !== 'route' && value.kind !== 'own')) return null;
  const route = value.kind === 'route' ? tidyRoute(value.route) : null;
  if (value.kind === 'route' && !route) return null;
  // Rounded first and checked after, so what comes out is something this would give back unchanged.
  const whole = (v: unknown, min: number, max: number): number | null => {
    if (typeof v !== 'number' || !Number.isFinite(v)) return null;
    const n = Math.round(v);
    return n >= min && n <= max ? n : null;
  };
  const start = whole(value.start, 0, NIGHT_END - 1);
  let end = start === null ? null : whole(value.end, 0, MAX_MINUTES);
  if (end !== null && !(end > start!)) end = null;
  const estMin = whole(value.estMin, 1, MAX_MINUTES);
  return {
    kind: value.kind,
    title: typeof value.title === 'string' ? value.title.slice(0, MAX_TITLE) : '',
    start,
    end,
    estMin,
    route,
    cost: tidyMoney(value.cost),
    booking: tidyBooking(value.booking),
    notes: typeof value.notes === 'string' ? value.notes.slice(0, MAX_NOTES) : '',
  };
}

/** When it arrives, from its end or else its rough length. Null when neither is known. */
export function transportEnd(t: Pick<Transport, 'start' | 'end' | 'estMin'>): Minutes | null {
  if (t.start === null) return null;
  if (t.end !== null) return t.end;
  return t.estMin !== null ? t.start + t.estMin : null;
}

/** Minutes it takes, from its times or else its rough length. */
export function transportLength(t: Pick<Transport, 'start' | 'end' | 'estMin'>): number | null {
  if (t.start !== null && t.end !== null) return t.end - t.start;
  return t.estMin;
}

/** A transport typed by hand, with nothing filled in yet. */
export function ownTransport(title: string): Transport {
  return { kind: 'own', title, start: null, end: null, estMin: null, route: null, cost: null, booking: NO_BOOKING, notes: '' };
}
