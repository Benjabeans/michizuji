/**
 * Times, durations, calendar dates and time zones, with no dependencies beyond `Intl` and `Date`.
 *
 * Wall times are `Minutes` after local midnight in the trip's zone, dates are 'YYYY-MM-DD'
 * strings (see types.ts). Date arithmetic is plain UTC math, so it never depends on the zone
 * of the machine it runs on. Zone conversions go through `Intl.DateTimeFormat`.
 */
import type { DateStr, Minutes } from './types.ts';

export type Clock = '24' | '12';

const MIN_PER_DAY = 1440;
const MS_PER_MIN = 60_000;
const MS_PER_DAY = 86_400_000;

const WEEKDAY_ABBR = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Remainder that is never negative: mod(-60, 1440) → 1380. */
function mod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

// ---------------------------------------------------------------------------------------------
// Typed times
// ---------------------------------------------------------------------------------------------

/**
 * One side of a typed time. `value` is the plain reading (24-hour clock for bare numbers).
 * `alt` is the other half of the day when the hour could be either ("5" → 05:00 or 17:00).
 */
interface Reading {
  value: Minutes;
  alt: Minutes | null;
  /** Written with am/pm, or as noon/midnight: the half of the day is settled. */
  fixed: boolean;
}

const RANGE_SEP = /\s*(?:[-‐−–—~〜]|until|till|to)\s*/;
const CLOCK = /^(\d{1,4})(?:\s*([:.h])\s*(\d{2}))?(?:\s*h)?(?:\s*([ap])\.?(?:m\.?)?)?$/;

function normalizeTyped(text: string): string {
  // NFKC folds full-width digits, colon, tilde and hyphen to ASCII (１７：３０ → 17:30).
  return text.normalize('NFKC').trim().toLowerCase();
}

function readClock(token: string): Reading | null {
  let t = token.trim();
  if (/^(?:12\s*)?noon$/.test(t)) return { value: 720, alt: null, fixed: true };
  if (/^(?:12\s*)?midnight$/.test(t)) return { value: 0, alt: null, fixed: true };

  // Japanese: 午前/午後 before the time, 17時, 17時30分, 5時半.
  let jp: 'a' | 'p' | null = null;
  const prefix = /^(午前|午後)\s*/.exec(t);
  if (prefix) {
    jp = prefix[1] === '午前' ? 'a' : 'p';
    t = t.slice(prefix[0].length);
  }
  t = t
    .replace(/時\s*半$/, ':30')
    .replace(/時\s*(\d{1,2})\s*分?$/, (_, m: string) => `:${m.padStart(2, '0')}`)
    .replace(/時$/, '');

  const match = CLOCK.exec(t);
  if (!match) return null;
  const digits = match[1]!;
  const sep = match[2];
  const ap = match[4] ?? jp;
  if (match[4] && jp) return null;

  let hourText: string;
  let m: number;
  if (sep !== undefined) {
    if (digits.length > 2) return null;
    hourText = digits;
    m = Number(match[3]);
  } else if (digits.length <= 2) {
    hourText = digits;
    m = 0;
  } else {
    hourText = digits.slice(0, -2);
    m = Number(digits.slice(-2));
  }
  const h = Number(hourText);
  if (m >= 60) return null;

  if (ap) {
    if (h < 1 || h > 12) return null;
    return { value: (h % 12) * 60 + m + (ap === 'p' ? 720 : 0), alt: null, fixed: true };
  }
  // 24:00 is only good as an end; the caller rejects it as a start.
  if (h === 24 && m === 0) return { value: MIN_PER_DAY, alt: null, fixed: false };
  if (h > 23) return null;
  const value = h * 60 + m;
  const either = h >= 1 && h <= 12 && !hourText.startsWith('0');
  return { value, alt: either ? (h === 12 ? m : value + 720) : null, fixed: false };
}

/**
 * Free typing to a time or range. Null when it can't be read.
 *
 * A single time is read on the 24-hour clock unless it carries am/pm ("7" → 07:00). In a range,
 * an hour of 1–12 written without am/pm and without a leading zero may be read in either half of
 * the day; the reading that gives the shorter span wins:
 * - the end's am/pm settles a bare start: "5-7pm" → 17:00–19:00, "11-1pm" → 11:00–13:00,
 *   "11-1am" → 23:00–01:00;
 * - a bare end follows the start: "5pm-7" → 17:00–19:00, "9-5" → 09:00–17:00, but
 *   "22-1" → 22:00–01:00 and "11:00-01:00" → 11:00–01:00 (leading zero: taken as written).
 * An end at or before the start runs into the next day (end + 1440). "24:00" is allowed as an
 * end only. An end equal to the start is not a range: the start comes back with end null.
 */
export function parseTimeInput(text: string): { start: Minutes; end: Minutes | null } | null {
  const s = normalizeTyped(text);
  if (s === '') return null;
  const parts = s.split(RANGE_SEP);
  if (parts.length > 2 || parts.some((p) => p === '')) return null;

  const a = readClock(parts[0]!);
  if (!a || a.value === MIN_PER_DAY) return null;
  if (parts.length === 1) return { start: a.value, end: null };

  const b = readClock(parts[1]!);
  if (!b) return null;
  if (a.value === b.value) return { start: a.value, end: null };

  const starts = b.fixed && a.alt !== null ? [a.value, a.alt] : [a.value];
  const ends = b.alt !== null ? [b.value, b.alt] : [b.value];
  let best: { start: Minutes; end: Minutes } | null = null;
  for (const st of starts) {
    for (const en of ends) {
      let span = en - st;
      if (span <= 0) span += MIN_PER_DAY;
      if (!best || span < best.end - best.start) best = { start: st, end: st + span };
    }
  }
  return best;
}

const DURATION_HM = /^(\d+(?:\.\d+)?|\.\d+)\s*(?:h|hrs?|hours?)(?:\s*(\d+)\s*(?:m|mins?|minutes?)?)?$/;
const DURATION_M = /^(\d+(?:\.\d+)?|\.\d+)\s*(?:m|mins?|minutes?)$/;

/**
 * "90", "45m", "45 min", "1h", "1h30", "1 h 30", "1:30", "1.5h", "2 hours", "1時間30分" → minutes,
 * rounded to a whole minute. Null when unreadable or not positive. A bare number is minutes and
 * must be whole ("1.5" alone is null: it could be hours or minutes).
 */
export function parseDurationInput(text: string): number | null {
  const s = normalizeTyped(text).replace(/,/g, '.').replace(/時間/g, 'h').replace(/分/g, 'm');
  let total: number;
  let m: RegExpExecArray | null;
  if (/^\d+$/.test(s)) {
    total = Number(s);
  } else if ((m = /^(\d+):(\d{2})$/.exec(s))) {
    const mins = Number(m[2]);
    if (mins >= 60) return null;
    total = Number(m[1]) * 60 + mins;
  } else if ((m = DURATION_HM.exec(s))) {
    const hours = Number(m[1]);
    if (m[2] === undefined) {
      total = hours * 60;
    } else {
      const mins = Number(m[2]);
      if (!Number.isInteger(hours) || mins >= 60) return null;
      total = hours * 60 + mins;
    }
  } else if ((m = DURATION_M.exec(s))) {
    total = Number(m[1]);
  } else {
    return null;
  }
  total = Math.round(total);
  return total > 0 ? total : null;
}

/** 1020 → "17:00" / "5:00 pm". Values of 1440 and above (or below 0) wrap to the clock time. */
export function formatTime(min: Minutes, clock: Clock = '24'): string {
  const t = mod(Math.floor(min), MIN_PER_DAY);
  const h = Math.floor(t / 60);
  const m = t % 60;
  if (clock === '24') return `${pad2(h)}:${pad2(m)}`;
  return `${h % 12 === 0 ? 12 : h % 12}:${pad2(m)} ${h < 12 ? 'am' : 'pm'}`;
}

/** How many midnights a value is past its own day: 1530 → 1, 1020 → 0, -60 → -1. */
export function dayOverflow(min: Minutes): number {
  return Math.floor(min / MIN_PER_DAY);
}

/** 150 → "2 h 30", 120 → "2 h", 45 → "45 min", 65 → "1 h 05", 0 → "0 min". Rounds to whole minutes. */
export function formatDuration(min: number): string {
  const total = Math.round(min);
  if (total < 0) return `-${formatDuration(-total)}`;
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${pad2(m)}`;
}

// ---------------------------------------------------------------------------------------------
// Calendar dates (UTC math; independent of the runtime's zone)
// ---------------------------------------------------------------------------------------------

function isLeapYear(y: number): boolean {
  return y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
}

function daysInMonth(y: number, month: number): number {
  return month === 2 ? (isLeapYear(y) ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;
}

function splitDate(s: unknown): [number, number, number] | null {
  if (typeof s !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null;
  return [y, mo, d];
}

/** Midnight UTC of a date, in epoch ms. Throws a RangeError for anything but a real date. */
function dateToUtcMs(date: DateStr): number {
  const p = splitDate(date);
  if (!p) throw new RangeError(`Not a date (YYYY-MM-DD): ${JSON.stringify(date)}`);
  const t = new Date(0);
  t.setUTCFullYear(p[0], p[1] - 1, p[2]); // unlike Date.UTC, keeps years 0–99 as written
  return t.getTime();
}

function utcMsToDate(ms: number): DateStr {
  const t = new Date(ms);
  const y = t.getUTCFullYear();
  if (!(y >= 0 && y <= 9999)) throw new RangeError(`Date out of range: ${ms}`);
  return `${String(y).padStart(4, '0')}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`;
}

/** Real calendar dates only: '2028-02-29' yes, '2026-02-29' and '2026-1-5' no. */
export function isDateStr(s: string): boolean {
  return splitDate(s) !== null;
}

export function addDays(date: DateStr, n: number): DateStr {
  if (!Number.isInteger(n)) throw new RangeError(`addDays needs a whole number of days, got ${n}`);
  return utcMsToDate(dateToUtcMs(date) + n * MS_PER_DAY);
}

/** b − a in days. */
export function daysBetween(a: DateStr, b: DateStr): number {
  return Math.round((dateToUtcMs(b) - dateToUtcMs(a)) / MS_PER_DAY);
}

/** Every date from start to end, both included; [] when end < start. */
export function datesInRange(start: DateStr, end: DateStr): DateStr[] {
  const out: DateStr[] = [];
  const last = dateToUtcMs(end);
  for (let t = dateToUtcMs(start); t <= last; t += MS_PER_DAY) out.push(utcMsToDate(t));
  return out;
}

/** Parts for a day header, independent of the runtime's zone: { weekday: 'Mon', day: 28, month: 'Dec', year: 2026 }. */
export function dateParts(date: DateStr): { weekday: string; day: number; month: string; year: number } {
  const t = new Date(dateToUtcMs(date));
  return {
    weekday: WEEKDAY_ABBR[t.getUTCDay()]!,
    day: t.getUTCDate(),
    month: MONTH_ABBR[t.getUTCMonth()]!,
    year: t.getUTCFullYear(),
  };
}

// ---------------------------------------------------------------------------------------------
// Time zones
// ---------------------------------------------------------------------------------------------

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(locale: string, tz: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}|${tz}|${opts.timeZoneName ?? ''}`;
  let f = formatters.get(key);
  if (!f) {
    if (typeof tz !== 'string' || tz.trim() === '') {
      throw new RangeError(`Time zone must be an IANA name such as "Asia/Tokyo", got ${JSON.stringify(tz)}`);
    }
    try {
      f = new Intl.DateTimeFormat(locale, { ...opts, timeZone: tz });
    } catch (e) {
      if (e instanceof RangeError) throw new RangeError(`Unknown time zone ${JSON.stringify(tz)}`);
      throw e;
    }
    formatters.set(key, f);
  }
  return f;
}

const WALL_OPTS: Intl.DateTimeFormatOptions = {
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
};

/** The wall clock in `tz` at an instant, as if that wall time were UTC (whole seconds). */
function wallClockMs(ms: number, tz: string): number {
  const f = formatterFor('en-US-u-ca-gregory-nu-latn', tz, WALL_OPTS);
  let y = 1970;
  let mo = 1;
  let d = 1;
  let h = 0;
  let mi = 0;
  let s = 0;
  for (const p of f.formatToParts(ms)) {
    const v = Number(p.value);
    if (p.type === 'year') y = v;
    else if (p.type === 'month') mo = v;
    else if (p.type === 'day') d = v;
    else if (p.type === 'hour') h = v === 24 ? 0 : v; // old engines wrote midnight as 24
    else if (p.type === 'minute') mi = v;
    else if (p.type === 'second') s = v;
  }
  const t = new Date(0);
  t.setUTCFullYear(y, mo - 1, d);
  t.setUTCHours(h, mi, s, 0);
  return t.getTime();
}

/** Exact offset of `tz` at an instant, in ms (whole seconds; a few historical zones have them). */
function offsetMs(ms: number, tz: string): number {
  return wallClockMs(ms, tz) - Math.floor(ms / 1000) * 1000;
}

/**
 * Wall time in a zone → instant. `min` may be ≥ 1440 or negative; it rolls into the date.
 * A wall time that happens twice (clocks go back) gives the earlier instant. One that never
 * happens (clocks go forward) is moved forward by the gap: 02:30 on a spring-forward night in
 * Los Angeles is the instant of 03:30 PDT.
 */
export function zonedToEpochMs(date: DateStr, min: Minutes, tz: string): number {
  const wall = dateToUtcMs(date) + min * MS_PER_MIN;
  const before = offsetMs(wall - MS_PER_DAY, tz);
  const after = offsetMs(wall + MS_PER_DAY, tz);
  const fits = [wall - before, wall - after].filter((t) => t + offsetMs(t, tz) === wall);
  return fits.length > 0 ? Math.min(...fits) : wall - before;
}

/** Instant → wall time in a zone (seconds dropped). */
export function epochMsToZoned(ms: number, tz: string): { date: DateStr; minutes: Minutes } {
  const wall = wallClockMs(ms, tz);
  const day = Math.floor(wall / MS_PER_DAY) * MS_PER_DAY;
  return { date: utcMsToDate(day), minutes: Math.floor((wall - day) / MS_PER_MIN) };
}

/** Offset east of UTC, in minutes, at that instant (Tokyo → 540, Los Angeles in winter → -480). */
export function tzOffsetMinutes(ms: number, tz: string): number {
  return Math.round(offsetMs(ms, tz) / MS_PER_MIN);
}

/** Today's date and the minutes now, in a zone. `nowMs` defaults to Date.now(). */
export function nowInZone(tz: string, nowMs: number = Date.now()): { date: DateStr; minutes: Minutes } {
  return epochMsToZoned(nowMs, tz);
}

/** The runtime's own zone, e.g. 'America/Los_Angeles'. 'UTC' if the runtime won't say. */
export function localZone(): string {
  return new Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

/**
 * English short names exist only in some locales' data (JST only in ja-JP, IST only in en-IN),
 * so try a few and keep the first that gives letters rather than an offset.
 */
const ABBREV_LOCALES = ['en-US', 'en-CA', 'en-GB', 'en-AU', 'en-IN', 'en-SG', 'en-HK', 'ja-JP'];
const ABBREV_OPTS: Intl.DateTimeFormatOptions = { timeZoneName: 'short' };

function shortZoneName(locale: string, ms: number, tz: string): string {
  const parts = formatterFor(locale, tz, ABBREV_OPTS).formatToParts(ms);
  return parts.find((p) => p.type === 'timeZoneName')?.value ?? '';
}

/** A short human name for a zone at an instant, e.g. 'JST', 'PST', 'PDT', falling back to 'GMT+9' or 'GMT+5:30'. */
export function zoneAbbrev(ms: number, tz: string): string {
  for (const locale of ABBREV_LOCALES) {
    const name = shortZoneName(locale, ms, tz);
    if (/^[A-Z][A-Za-z]{1,5}$/.test(name)) return name;
  }
  const off = tzOffsetMinutes(ms, tz);
  if (off === 0) return 'GMT';
  const a = Math.abs(off);
  return `GMT${off < 0 ? '-' : '+'}${Math.floor(a / 60)}${a % 60 ? `:${pad2(a % 60)}` : ''}`;
}
