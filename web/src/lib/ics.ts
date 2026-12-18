/**
 * The plan as an iCalendar file (RFC 5545), to add to Google Calendar, Apple Calendar or
 * Outlook. It is a copy of the plan as it is now: it doesn't follow later changes, though
 * exporting again and adding the new file updates what calendars that go by UID already hold.
 *
 * What goes in:
 *  - each block on a day of the trip. A block with a clock time is put at that time; one
 *    with an end or a rough length lasts that long, and one with neither takes half an hour,
 *    as the timeline draws it. A block with no clock time is an all-day entry on its day,
 *    with its part of the day ("Morning") at the top of its notes. A backup is not an entry
 *    of its own: it is named in the notes of the block it would replace;
 *  - each stay, as an all-day entry from the day it checks in to the day it checks out, that
 *    doesn't mark the person busy;
 *  - each piece of saved transport with a clock time ("Shinkansen to Tokyo", a flight), at
 *    its times, with its rides one to a line. One with no clock time is named in the notes of
 *    the block it gets to, or is an all-day entry on its day when there is no such block.
 *
 * The ways found on screen and not kept are not part of the trip, and are left out; so are
 * places not placed yet.
 *
 * Times are written in UTC: every calendar reads those the same way, and shows them in the
 * zone it is set to. A day with no clock time is a date, the same day wherever it is read.
 */
import {
  UNTITLED,
  addDays,
  buildDay,
  datesInRange,
  endOf,
  faceOf,
  formatDuration,
  orderDay,
  ownerKey,
  transportEnd,
  transportLength,
  tzOffsetMinutes,
  zonedToEpochMs,
} from '@shared';
import type { Booking, Clock, DateStr, HopOwner, Minutes, Place, Transport, TripEvent, TripState } from '@shared';
import { bookingLabel, clockText, costText } from '../plan/format.ts';
import { MODE_NAME, rideName } from '../routes/names.ts';

/** How long a block with a start and nothing to say when it ends is put down for, as the timeline draws it. */
export const OPEN_MIN = 30;

export interface IcsOptions {
  /** When the file is made, for each entry's DTSTAMP. Defaults to now. */
  now?: number;
  /** How clock times are written in the notes (a ride's times). The entries' own times are the calendar's to show. */
  clock?: Clock;
}

/** The plan as the text of an .ics file. Throws when the trip's zone isn't one the browser knows. */
export function tripToIcs(state: TripState, { now = Date.now(), clock = '24' }: IcsOptions = {}): string {
  const { trip } = state;
  // An unknown zone throws here: inside an entry it would only leave out every timed one.
  tzOffsetMinutes(now, trip.tz);
  const stamp = `DTSTAMP:${utcText(now)}`;
  const tripKey = safeKey(trip.id);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Trip planner//Trip planner//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(trip.name)}`,
    `X-WR-TIMEZONE:${escapeText(trip.tz)}`,
  ];
  /** One entry. An entry that can't be put into words (a date past the year 9999) is left out rather than losing the whole file. */
  const entry = (key: string, make: () => string[]) => {
    let props: string[];
    try {
      props = make();
    } catch {
      return;
    }
    lines.push('BEGIN:VEVENT', `UID:${safeKey(key)}.${tripKey}@trip-planner`, stamp, ...props, 'END:VEVENT');
  };
  const at = (date: DateStr, min: Minutes) => utcText(zonedToEpochMs(date, min, trip.tz));

  for (const stay of Object.values(state.stays).sort((a, b) => (a.checkIn < b.checkIn ? -1 : a.checkIn > b.checkIn ? 1 : 0))) {
    entry(`stay-${stay.id}`, () => {
      const place = placeOf(state, stay.placeId);
      const nights = Math.max(1, Math.floor(stay.nights));
      const notes = [nights === 1 ? '1 night' : `${nights} nights`];
      if (stay.cost) notes.push(`${costText(stay.cost)} a night`);
      if (stay.notes.trim()) notes.push(stay.notes.trim());
      return [
        ...allDay(stay.checkIn, addDays(stay.checkIn, nights)),
        `SUMMARY:${escapeText(`Stay: ${stay.name.trim() || place?.name.trim() || 'Untitled stay'}`)}`,
        ...placeProps(place),
        ...descriptionProps(notes),
        ...urlProps(stay.url || place?.url || ''),
        'TRANSP:TRANSPARENT',
      ];
    });
  }

  for (const date of datesInRange(trip.startDate, trip.endDate)) {
    const view = buildDay(state, date);
    // Saved transport, with the two ends it goes between.
    const moves: { owner: HopOwner; t: Transport; from: string; to: string }[] = [
      ...view.hops.flatMap((hop) => (hop.transport ? [{ owner: hop.owner, t: hop.transport, from: hop.fromName, to: hop.toName }] : [])),
      ...view.loose.map((l) => ({ owner: l.owner, t: l.transport, from: l.end === 'leave' ? l.name : '', to: l.end === 'arrive' ? l.name : '' })),
    ];
    const groups = orderDay(state, date);
    const mains = new Set(groups.flatMap((g) => g.items.map((it) => it.event.id)));
    // Transport with no clock time is told about in the notes of the block it gets to.
    const told = new Map<string, string>();
    for (const m of moves) {
      if (m.t.start !== null || m.owner.kind !== 'event' || !mains.has(m.owner.id)) continue;
      const length = transportLength(m.t);
      told.set(m.owner.id, `Getting there: ${transportName(m.t)}${length !== null ? `, about ${formatDuration(length)}` : ''}${m.from ? ` from ${m.from}` : ''}`);
    }

    for (const group of groups) {
      for (const { event: ev, backups } of group.items) {
        entry(`event-${ev.id}`, () => {
          const face = faceOf(state, ev);
          const notes: string[] = [];
          if (ev.start === null) {
            const part = group.part?.name ?? (trip.usesParts && trip.parts.length > 0 ? 'Any time' : '');
            const about = ev.estMin !== null ? `about ${formatDuration(ev.estMin)}` : '';
            const first = [part, about].filter(Boolean).join(', ');
            if (first) notes.push(first.charAt(0).toUpperCase() + first.slice(1));
          }
          const under = [face.categoryUnder?.name ?? '', face.wordsUnder].filter(Boolean).join(' · ');
          if (under) notes.push(under);
          const getting = told.get(ev.id);
          if (getting) notes.push(getting);
          if (ev.cost) notes.push(`Cost: ${costText(ev.cost)}`);
          notes.push(...bookingNotes(ev.booking));
          if (ev.notes.trim()) notes.push(ev.notes.trim());
          for (const b of backups) notes.push(`Backup: ${backupText(state, b, clock)}`);
          return [
            ...(ev.start !== null ? timed(at(date, ev.start), at(date, Math.max(ev.start, endOf(ev) ?? ev.start + OPEN_MIN))) : allDay(date, addDays(date, 1))),
            `SUMMARY:${escapeText(face.title || UNTITLED)}`,
            ...placeProps(face.place),
            ...descriptionProps(notes),
            ...urlProps(ev.url || face.place?.url || ''),
            ...(face.category ? [`CATEGORIES:${escapeText(face.category.name)}`] : []),
            ...(ev.start === null ? ['TRANSP:TRANSPARENT'] : []),
          ];
        });
      }
    }

    for (const m of moves) {
      const { t } = m;
      if (t.start === null && m.owner.kind === 'event' && told.has(m.owner.id)) continue;
      entry(`transport-${ownerKey(m.owner)}`, () => {
        const name = transportName(t);
        const notes: string[] = [];
        if (m.from) notes.push(`From ${m.from}`);
        const length = transportLength(t);
        if (t.start === null && length !== null) notes.push(`About ${formatDuration(length)}`);
        if (t.route) notes.push(...legLines(t, clock));
        if (t.cost) notes.push(`Cost: ${costText(t.cost)}`);
        notes.push(...bookingNotes(t.booking));
        if (t.notes.trim()) notes.push(t.notes.trim());
        const end = transportEnd(t);
        return [
          ...(t.start !== null ? timed(at(date, t.start), at(date, Math.max(t.start, end ?? t.start + OPEN_MIN))) : allDay(date, addDays(date, 1))),
          `SUMMARY:${escapeText(m.to ? `${name} to ${m.to}` : m.from ? `${name} from ${m.from}` : name)}`,
          ...(m.from ? [`LOCATION:${escapeText(m.from)}`] : []),
          ...descriptionProps(notes),
          ...(t.start === null ? ['TRANSP:TRANSPARENT'] : []),
        ];
      });
    }
  }

  lines.push('END:VCALENDAR');
  return `${lines.map(foldLine).join('\r\n')}\r\n`;
}

/** What a piece of transport is called: the person's words, else the lines it rides, else "Walk". */
export function transportName(t: Transport): string {
  if (t.title.trim()) return t.title.trim();
  const rides = (t.route?.legs ?? []).filter((l) => l.mode !== 'walk').map(rideName);
  if (rides.length > 0) return rides.join(' → ');
  return t.route ? MODE_NAME.walk : 'Transport';
}

/** A route's walks and rides, one to a line: "12:45–13:05 Karasuma Line toward Kokusaikaikan, Kyoto → Shijo". */
function legLines(t: Transport, clock: Clock): string[] {
  return (t.route?.legs ?? []).flatMap((leg) => {
    const length = Math.max(0, leg.end - leg.start);
    if (leg.mode === 'walk') return length > 0 ? [`Walk ${formatDuration(length)}`] : [];
    const between = leg.from && leg.to ? `, ${leg.from} → ${leg.to}` : '';
    return [`${clockText(leg.start, clock)}–${clockText(leg.end, clock)} ${rideName(leg)}${leg.toward ? ` toward ${leg.toward}` : ''}${between}`];
  });
}

/** A backup in a few words: its name, and its time when it has one. */
function backupText(state: TripState, ev: TripEvent, clock: Clock): string {
  const face = faceOf(state, ev);
  return `${face.title || UNTITLED}${ev.start !== null ? ` at ${clockText(ev.start, clock)}` : ''}`;
}

function bookingNotes(booking: Booking): string[] {
  let label: string | null;
  try {
    label = bookingLabel(booking)?.text ?? null;
  } catch {
    // A date the browser can't put on a calendar: say what there is to do, without it.
    label = booking.status === 'booked' ? 'Booked' : booking.status === 'needed' ? 'Needs booking' : booking.status === 'opens' ? 'Booking not open yet' : null;
  }
  const parts = [label ?? '', booking.ref.trim() ? `reference ${booking.ref.trim()}` : '', booking.party ? `for ${booking.party}` : ''].filter(Boolean);
  const out = parts.length > 0 ? [parts.join(', ').replace(/^./, (c) => c.toUpperCase())] : [];
  if (booking.note.trim()) out.push(booking.note.trim());
  return out;
}

function placeOf(state: TripState, id: string | null): Place | null {
  return (id ? state.places[id] : undefined) ?? null;
}

/** Where an entry is: the place's name, its name in local script and its address; and its spot, for a map. */
function placeProps(place: Place | null): string[] {
  if (!place) return [];
  const name = place.name.trim();
  const local = place.nameLocal.trim();
  const words = [name, local && local !== name ? local : '', place.address.trim()].filter(Boolean).join(', ');
  const out = words ? [`LOCATION:${escapeText(words)}`] : [];
  if (place.lat !== null && place.lng !== null && Number.isFinite(place.lat) && Number.isFinite(place.lng)) out.push(`GEO:${place.lat.toFixed(6)};${place.lng.toFixed(6)}`);
  return out;
}

function descriptionProps(notes: string[]): string[] {
  return notes.length > 0 ? [`DESCRIPTION:${escapeText(notes.join('\n'))}`] : [];
}

/** A link, when it is a web address: a calendar opens it. */
function urlProps(url: string): string[] {
  const clean = url.trim();
  return /^https?:\/\/[^\s]+$/i.test(clean) ? [`URL:${clean}`] : [];
}

/** Never ending before it starts: a start in the hour the clocks skip is moved on by the gap, and can pass its end. */
function timed(start: string, end: string): string[] {
  return [`DTSTART:${start}`, `DTEND:${end < start ? start : end}`];
}

/** From one day up to another, which is not included (an entry on one day ends on the next). */
function allDay(from: DateStr, until: DateStr): string[] {
  return [`DTSTART;VALUE=DATE:${dateText(from)}`, `DTEND;VALUE=DATE:${dateText(until)}`];
}

/** '2025-04-07' → '20250407' */
function dateText(date: DateStr): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new RangeError(`Not a date for a calendar: ${date}`);
  return date.replaceAll('-', '');
}

/** An instant as UTC date-time: '20250407T010000Z'. */
export function utcText(ms: number): string {
  const iso = new Date(ms).toISOString();
  if (!/^\d{4}-/.test(iso)) throw new RangeError('Not a year a calendar can hold');
  return `${iso.slice(0, 19).replace(/[-:]/g, '')}Z`;
}

/** Letters, digits, dot, dash and underscore, for an entry's UID. */
function safeKey(key: string): string {
  return key.replace(/[^A-Za-z0-9._-]/g, '-');
}

/** Text as an iCalendar TEXT value: backslash, semicolon, comma and line breaks escaped, other control characters dropped. */
export function escapeText(text: string): string {
  return (
    text
      .replace(/\r\n?/g, '\n')
      .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
      .replace(/[\\;,]/g, (c) => `\\${c}`)
      .replace(/\n/g, '\\n')
  );
}

const encoder = new TextEncoder();

/**
 * A content line folded to at most 75 octets a line, as RFC 5545 asks: each line after the
 * first starts with a space. A character is never split between two lines.
 */
export function foldLine(line: string): string {
  if (encoder.encode(line).length <= 75) return line;
  const out: string[] = [];
  let current = '';
  let bytes = 0;
  // The first line has 75 octets; the ones after it 74, after their space.
  let room = 75;
  for (const ch of line) {
    const size = encoder.encode(ch).length;
    if (bytes + size > room) {
      out.push(current);
      current = '';
      bytes = 0;
      room = 74;
    }
    current += ch;
    bytes += size;
  }
  out.push(current);
  return out.join('\r\n ');
}
