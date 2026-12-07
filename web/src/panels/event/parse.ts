/**
 * Pure helpers for the event panel: reading what is typed into its parsed fields, and the text
 * it shows for times in another zone. No React, no store.
 */
import { dateParts, epochMsToZoned, formatTime, parseDurationInput, parseTimeInput, zoneAbbrev, zonedToEpochMs } from '@shared';
import type { BookingStatus, Clock, DateStr, Minutes, Place } from '@shared';
import { longDay } from '../../plan/format.ts';

/** A field's reading: a value, `null` for an emptied field, or not readable. */
export type Read<T> = { ok: true; value: T | null } | { ok: false };

const fail = { ok: false } as const;
const cleared = { ok: true, value: null } as const;

function fold(text: string): string {
  return text.normalize('NFKC').trim();
}

/**
 * The start field. A range sets both ends. A single time moves the start and keeps the
 * event's length when it has an end. Empty clears the time.
 */
export function readStart(text: string, current: { start: Minutes | null; end: Minutes | null }): Read<{ start: Minutes; end: Minutes | null }> {
  if (fold(text) === '') return cleared;
  const r = parseTimeInput(text);
  if (!r) return fail;
  if (r.end !== null) return { ok: true, value: r };
  const length = current.start !== null && current.end !== null ? current.end - current.start : null;
  return { ok: true, value: { start: r.start, end: length !== null ? r.start + length : null } };
}

/**
 * The end field: one time, read against the start the way a typed range is ("7" after 17:00 is
 * 19:00). An end at or before the start runs into the next day (end ≥ 1440).
 */
export function readEnd(text: string, start: Minutes): Read<Minutes> {
  if (fold(text) === '') return cleared;
  const single = parseTimeInput(text);
  if (single && single.end !== null) return fail;
  // The start written with am/pm, so only the end's reading is open.
  const r = parseTimeInput(`${formatTime(start, '12')}-${fold(text)}`);
  if (!r || r.start !== start) return fail;
  return { ok: true, value: r.end ?? start + 1440 };
}

/** One clock time, no range. */
export function readClockTime(text: string): Read<Minutes> {
  if (fold(text) === '') return cleared;
  const r = parseTimeInput(text);
  return r && r.end === null ? { ok: true, value: r.start } : fail;
}

/** A rough length in minutes. */
export function readDuration(text: string): Read<number> {
  if (fold(text) === '') return cleared;
  const min = parseDurationInput(text);
  return min === null ? fail : { ok: true, value: min };
}

/** An amount of money: "24,200", "¥24,200", "12.50", "3000円". Never negative. */
export function readAmount(text: string): Read<number> {
  const s = fold(text).replace(/[\s,¥$€£]|円$/g, '');
  if (s === '') return cleared;
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(s)) return fail;
  return { ok: true, value: Math.round(Number(s) * 100) / 100 };
}

/** How many people a booking is for: a whole number from 1 to 999, "4" or "4 people". */
export function readParty(text: string): Read<number> {
  const s = fold(text);
  if (s === '') return cleared;
  const m = /^(\d{1,3})(?:\s*(?:people|persons?|pax|guests?))?$/i.exec(s);
  const n = m ? Number(m[1]) : 0;
  return n >= 1 ? { ok: true, value: n } : fail;
}

/** 24200 → "24,200", 12.5 → "12.50". */
export function formatAmount(n: number): string {
  const whole = Math.abs(n - Math.round(n)) < 0.005;
  return new Intl.NumberFormat('en-US', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 }).format(n);
}

/** The address when the text is an http(s) link, else null. */
export function webUrl(text: string): string | null {
  const s = text.trim();
  if (!/^https?:\/\//i.test(s)) return null;
  try {
    return new URL(s).href;
  } catch {
    return null;
  }
}

/** Currencies to offer: the trip's first, then JPY, USD, EUR, then whatever the event already uses. */
export function currencyChoices(tripCurrency: string, current?: string): string[] {
  const all = [tripCurrency, 'JPY', 'USD', 'EUR', current ?? ''].map((c) => c.trim().toUpperCase()).filter(Boolean);
  return [...new Set(all)];
}

export const BOOKING_STATUS: { value: BookingStatus; label: string }[] = [
  { value: 'none', label: 'No booking needed' },
  { value: 'needed', label: 'Needs booking' },
  { value: 'opens', label: 'Booking opens later' },
  { value: 'booked', label: 'Booked' },
];

// ---------------------------------------------------------------------------------------------
// Places
// ---------------------------------------------------------------------------------------------

const key = (s: string) => s.normalize('NFKC').toLowerCase().trim();
const byName = (a: Place, b: Place) => a.name.localeCompare(b.name, 'en') || (a.id < b.id ? -1 : 1);

/**
 * Places whose name or local name holds the query, those that start with it first, then by name.
 * An empty query lists every place by name.
 */
export function matchPlaces(places: readonly Place[], query: string): Place[] {
  const q = key(query);
  const sorted = [...places].sort(byName);
  if (!q) return sorted;
  const starts: Place[] = [];
  const holds: Place[] = [];
  for (const p of sorted) {
    const names = [key(p.name), key(p.nameLocal)];
    if (names.some((n) => n.startsWith(q) || n.includes(` ${q}`))) starts.push(p);
    else if (names.some((n) => n.includes(q))) holds.push(p);
  }
  return [...starts, ...holds];
}

/** A place already called exactly this (either name), so "Add" isn't offered twice. */
export function sameNamePlace(places: readonly Place[], query: string): Place | undefined {
  const q = key(query);
  return q ? places.find((p) => key(p.name) === q || (p.nameLocal !== '' && key(p.nameLocal) === q)) : undefined;
}

// ---------------------------------------------------------------------------------------------
// Zones
// ---------------------------------------------------------------------------------------------

/**
 * A fixed time as the reader sees it in their own zone: "00:00 to 02:30", or "Tue 17:00 to
 * 19:30" when it falls on another date. A weekday shows on the start when its date differs from
 * the event's, and on the end when its date differs from the start's. Null without a start.
 */
export function readerTimes(
  ev: { date: DateStr; start: Minutes | null; end: Minutes | null },
  tripTz: string,
  readerTz: string,
  clock: Clock,
): { text: string; zone: string } | null {
  if (ev.start === null) return null;
  const startMs = zonedToEpochMs(ev.date, ev.start, tripTz);
  const s = epochMsToZoned(startMs, readerTz);
  const e = ev.end !== null ? epochMsToZoned(zonedToEpochMs(ev.date, ev.end, tripTz), readerTz) : null;
  const at = (p: { date: DateStr; minutes: Minutes }, day: boolean) => `${day ? `${dateParts(p.date).weekday} ` : ''}${formatTime(p.minutes, clock)}`;
  const startText = at(s, s.date !== ev.date);
  const text = e ? `${startText} to ${at(e, e.date !== s.date)}` : startText;
  return { text, zone: zoneAbbrev(startMs, readerTz) };
}

/** A booking instant as a date and wall time in a zone. Null when unset or unreadable. */
export function dueParts(iso: string | null, zone: string): { date: DateStr; minutes: Minutes } | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? epochMsToZoned(ms, zone) : null;
}

/** A date and wall time in a zone, as an ISO instant. */
export function dueIso(date: DateStr, minutes: Minutes, zone: string): string {
  return new Date(zonedToEpochMs(date, minutes, zone)).toISOString();
}

/** "Thu, Dec 10, 02:00" in a zone, with that zone's short name. */
export function instantIn(iso: string, zone: string, clock: Clock): { text: string; zone: string } | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const p = epochMsToZoned(ms, zone);
  return { text: `${longDay(p.date)}, ${formatTime(p.minutes, clock)}`, zone: zoneAbbrev(ms, zone) };
}
