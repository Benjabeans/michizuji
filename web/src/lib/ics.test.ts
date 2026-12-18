/**
 * The plan as an .ics file (ics.ts). Each test builds a small made-up trip, exports it, and
 * reads the file back the way a calendar does: lines unfolded, then each VEVENT as a map of
 * its properties.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_CATEGORIES, DEFAULT_PARTS, NO_BOOKING, candidatePlaces, encodePath, isBackup, nameOf } from '@shared';
import type { Booking, DateStr, EventRoute, Money, Place, RouteLeg, Stay, Transport, Trip, TripEvent, TripState } from '@shared';
import { TRIP_ID as FIXTURE_ID, tripState as fixtureState } from '../../../e2e/fixture.ts';
import { localMonthDay } from '../plan/format.ts';
import { OPEN_MIN, escapeText, foldLine, transportName, tripToIcs, utcText } from './ics.ts';

// ---------------------------------------------------------------------------------------------
// Building trips
// ---------------------------------------------------------------------------------------------

const TRIP = 't1';
const DAY = '2030-05-02';
const NEXT = '2030-05-03';
/** When the file is made: 15 Jan 2030, 08:30:00 UTC. */
const NOW = Date.UTC(2030, 0, 15, 8, 30, 0);
const STAMP = '20300115T083000Z';

const h = (hours: number, minutes = 0) => hours * 60 + minutes;

function trip(over: Partial<Trip> = {}): Trip {
  return {
    id: TRIP,
    name: 'Coast trip',
    tz: 'Asia/Tokyo',
    startDate: '2030-05-01',
    endDate: '2030-05-05',
    currency: 'JPY',
    usesParts: true,
    parts: DEFAULT_PARTS,
    categories: DEFAULT_CATEGORIES,
    ...over,
  };
}

function ev(id: string, over: Partial<TripEvent> = {}): TripEvent {
  return {
    id,
    date: DAY,
    pos: 'i',
    partId: null,
    start: null,
    end: null,
    estMin: null,
    title: '',
    categoryId: null,
    placeId: null,
    backupOf: null,
    cost: null,
    booking: NO_BOOKING,
    url: '',
    notes: '',
    ...over,
  };
}

/** A made-up place on the map, unless `over` takes its spot away. */
function place(id: string, name: string, over: Partial<Place> = {}): Place {
  return { id, name, nameLocal: '', lat: 35.01, lng: 135.75, address: '', url: '', notes: '', located: 'manual', ...over };
}

function stay(id: string, over: Partial<Stay> = {}): Stay {
  return { id, name: id, placeId: null, checkIn: DAY, nights: 1, cost: null, url: '', notes: '', ...over };
}

function transport(over: Partial<Transport> = {}): Transport {
  return { kind: over.route ? 'route' : 'own', title: '', start: null, end: null, estMin: null, route: null, cost: null, booking: NO_BOOKING, notes: '', ...over };
}

function leg(over: Partial<RouteLeg>): RouteLeg {
  return { mode: 'walk', line: '', code: '', toward: '', operator: '', from: '', to: '', start: 0, end: 0, stops: 0, color: null, path: encodePath([[35, 135], [35.01, 135.01]]), ...over };
}

function route(legs: RouteLeg[], date: DateStr = DAY): EventRoute {
  return { source: 'transitous', date, from: { lat: 35.01, lng: 135.75 }, to: { lat: 35.03, lng: 135.77 }, legs };
}

/**
 * A booking's due date, shown as a date where the reader is: 20 Mar from UTC-11 to UTC+11, 21
 * Mar further east. The tests read it the way the app does, so they hold in any zone.
 */
const DUE = '2030-03-20T12:00:00.000Z';

const yen = (amount: number, perPerson = false): Money => ({ amount, currency: 'JPY', perPerson });
const booking = (over: Partial<Booking>): Booking => ({ ...NO_BOOKING, ...over });

interface Plan {
  trip?: Partial<Trip>;
  events?: TripEvent[];
  places?: Place[];
  stays?: Stay[];
  /** Each day's transport to the night's stay, or out of the plan. */
  outbound?: Record<DateStr, Transport>;
}

function plan({ trip: over = {}, events = [], places = [], stays = [], outbound = {} }: Plan = {}): TripState {
  const state: TripState = { trip: trip(over), days: {}, events: {}, places: {}, stays: {} };
  for (const e of events) state.events[e.id] = e;
  for (const p of places) state.places[p.id] = p;
  for (const s of stays) state.stays[s.id] = s;
  for (const [date, t] of Object.entries(outbound)) state.days[date] = { date, label: '', notes: '', outbound: t };
  return state;
}

// ---------------------------------------------------------------------------------------------
// Reading the file back
// ---------------------------------------------------------------------------------------------

interface Prop {
  name: string;
  params: string[];
  value: string;
}

/** A TEXT value as written, back to plain text. */
function unescape(value: string): string {
  return value.replace(/\\([\\;,nN])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c));
}

class Vevent {
  readonly props: Map<string, Prop>;
  constructor(props: Map<string, Prop>) {
    this.props = props;
  }
  get uid(): string {
    return this.raw('UID')!;
  }
  has(name: string): boolean {
    return this.props.has(name);
  }
  /** The value as written, escapes and all. */
  raw(name: string): string | undefined {
    return this.props.get(name)?.value;
  }
  /** A TEXT value as plain text. */
  text(name: string): string | undefined {
    const value = this.raw(name);
    return value === undefined ? undefined : unescape(value);
  }
  params(name: string): string[] {
    return this.props.get(name)?.params ?? [];
  }
  /** The description, one note a line. */
  notes(): string[] {
    const text = this.text('DESCRIPTION');
    return text === undefined ? [] : text.split('\n');
  }
}

interface Calendar {
  text: string;
  /** The lines as they are in the file, folded. */
  physical: string[];
  /** The content lines, unfolded. */
  lines: string[];
  /** The calendar's own properties, outside any VEVENT. */
  head: Map<string, Prop>;
  events: Vevent[];
  uids: string[];
  /** The entry with this key (`event-<id>`, `stay-<id>`, `transport-…`). Fails when there is none. */
  entry(key: string): Vevent;
  /** The same, or undefined. */
  find(key: string): Vevent | undefined;
}

/** The UID of an entry, as the export writes it. */
const uidOf = (key: string, tripId = TRIP) => `${key}.${tripId}@trip-planner`;

/** Lines folded as RFC 5545 says: a line starting with a space carries on the one before. */
function unfold(physical: string[]): string[] {
  const out: string[] = [];
  for (const line of physical) {
    if (line.startsWith(' ')) {
      if (out.length === 0) throw new Error('The file starts with a continuation line');
      out[out.length - 1] += line.slice(1);
    } else {
      out.push(line);
    }
  }
  return out;
}

function parseLine(line: string): Prop {
  const m = /^([A-Z][A-Z0-9-]*)((?:;[^:;]+)*):(.*)$/s.exec(line);
  if (!m) throw new Error(`Not a content line: ${JSON.stringify(line)}`);
  return { name: m[1]!, params: m[2] ? m[2].slice(1).split(';') : [], value: m[3]! };
}

function parse(text: string, tripId = TRIP): Calendar {
  if (!text.endsWith('\r\n')) throw new Error('The file does not end with CRLF');
  const physical = text.slice(0, -2).split('\r\n');
  const lines = unfold(physical);
  const head = new Map<string, Prop>();
  const events: Vevent[] = [];
  let current: Map<string, Prop> | null = null;
  for (const line of lines.slice(1, -1)) {
    if (line === 'BEGIN:VEVENT') {
      if (current) throw new Error('A VEVENT inside a VEVENT');
      current = new Map();
    } else if (line === 'END:VEVENT') {
      if (!current) throw new Error('END:VEVENT with no BEGIN');
      events.push(new Vevent(current));
      current = null;
    } else {
      const prop = parseLine(line);
      const into = current ?? head;
      if (into.has(prop.name)) throw new Error(`${prop.name} twice in one component`);
      into.set(prop.name, prop);
    }
  }
  if (current) throw new Error('A VEVENT that never ends');
  const find = (key: string) => events.find((e) => e.uid === uidOf(key, tripId));
  return {
    text,
    physical,
    lines,
    head,
    events,
    uids: events.map((e) => e.uid),
    find,
    entry(key) {
      const found = find(key);
      if (!found) throw new Error(`No entry ${key}; there are ${events.map((e) => e.uid).join(', ')}`);
      return found;
    },
  };
}

const exportOf = (state: TripState, opts: Parameters<typeof tripToIcs>[1] = {}) => parse(tripToIcs(state, { now: NOW, ...opts }), state.trip.id);

const encoder = new TextEncoder();
const octets = (s: string) => encoder.encode(s).length;
/** A UTF-16 half of a character, on its own: what a line split mid-character would hold. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** Every physical line of a file fits in 75 octets and holds whole characters only. */
function expectFoldedWell(text: string): void {
  const physical = text.slice(0, -2).split('\r\n');
  for (const line of physical) {
    expect(octets(line), line).toBeLessThanOrEqual(75);
    expect(LONE_SURROGATE.test(line), line).toBe(false);
  }
}

// ---------------------------------------------------------------------------------------------
// The tests
// ---------------------------------------------------------------------------------------------

describe('the calendar', () => {
  it('is wrapped in a VCALENDAR with the properties a calendar needs', () => {
    const cal = exportOf(plan({ trip: { name: 'Coast trip' }, events: [ev('a', { title: 'Lunch', start: h(12) })] }));
    expect(cal.lines[0]).toBe('BEGIN:VCALENDAR');
    expect(cal.lines.at(-1)).toBe('END:VCALENDAR');
    expect(cal.lines.slice(1, 7)).toEqual([
      'VERSION:2.0',
      'PRODID:-//Trip planner//Trip planner//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'X-WR-CALNAME:Coast trip',
      'X-WR-TIMEZONE:Asia/Tokyo',
    ]);
    expect(cal.events).toHaveLength(1);
  });

  it('escapes the calendar name', () => {
    const cal = exportOf(plan({ trip: { name: 'Coast, hills; and more' } }));
    expect(cal.head.get('X-WR-CALNAME')!.value).toBe('Coast\\, hills\\; and more');
  });

  it('uses CRLF for every line and ends with one', () => {
    const text = tripToIcs(plan({ events: [ev('a', { title: 'Lunch', notes: 'one\ntwo\r\nthree' })] }), { now: NOW });
    expect(text.endsWith('END:VCALENDAR\r\n')).toBe(true);
    // Take the CRLFs away: no line break of any other kind is left.
    expect(/[\r\n]/.test(text.replaceAll('\r\n', ''))).toBe(false);
  });

  it('is a valid calendar for a trip with nothing planned', () => {
    const cal = exportOf(plan());
    expect(cal.events).toEqual([]);
    expect(cal.lines.at(-1)).toBe('END:VCALENDAR');
  });

  it('gives every entry a UID, a DTSTAMP from `now`, a DTSTART, a DTEND and a SUMMARY', () => {
    const cal = exportOf(
      plan({
        events: [ev('a', { title: 'Timed', start: h(9) }), ev('b', { title: 'Open', partId: 'morning' })],
        places: [place('p1', 'North Gate'), place('p2', 'Cedar Inn', { lat: 35.02 })],
        stays: [stay('s1', { placeId: 'p2' })],
        outbound: { [DAY]: transport({ title: 'Taxi', start: h(20) }) },
      }),
    );
    expect(cal.events.length).toBe(4);
    for (const e of cal.events) {
      expect(e.uid).toMatch(/^[A-Za-z0-9._-]+@trip-planner$/);
      expect(e.raw('DTSTAMP')).toBe(STAMP);
      expect(e.has('DTSTART')).toBe(true);
      expect(e.has('DTEND')).toBe(true);
      expect(e.text('SUMMARY')).toBeTruthy();
    }
  });

  it('writes the stamp as UTC date-time, seconds kept and milliseconds dropped', () => {
    expect(utcText(Date.UTC(2025, 3, 7, 1, 0, 0))).toBe('20250407T010000Z');
    expect(utcText(Date.UTC(2025, 3, 7, 1, 2, 3, 999))).toBe('20250407T010203Z');
    expect(() => utcText(Date.UTC(10000, 0, 1))).toThrow(RangeError);
  });

  it('defaults the stamp to the time of the export', () => {
    const before = Date.now();
    const cal = parse(tripToIcs(plan({ events: [ev('a', { title: 'Lunch' })] })));
    const after = Date.now();
    const stamp = cal.entry('event-a').raw('DTSTAMP')!;
    expect(stamp >= utcText(Math.floor(before / 1000) * 1000)).toBe(true);
    expect(stamp <= utcText(after)).toBe(true);
  });
});

describe('UIDs', () => {
  const busy = () =>
    plan({
      events: [
        ev('a', { title: 'Breakfast', start: h(8), placeId: 'p1' }),
        ev('b', { title: 'Garden', start: h(11), placeId: 'p2', inbound: transport({ title: 'Taxi', start: h(10, 30) }) }),
        ev('c', { title: 'Tea', partId: 'afternoon' }),
        ev('d', { title: 'Dinner', date: NEXT, start: h(19) }),
      ],
      places: [place('p1', 'North Gate'), place('p2', 'River Garden', { lat: 35.03 }), place('p3', 'Cedar Inn', { lat: 35.04 })],
      stays: [stay('s1', { placeId: 'p3', nights: 2 }), stay('s2', { checkIn: '2030-05-04' })],
      outbound: { [DAY]: transport({ title: 'Walk back', start: h(21) }) },
    });

  it('are made from the kind of entry, its id and the trip', () => {
    const cal = exportOf(busy());
    expect(cal.uids.sort()).toEqual(
      ['event-a', 'event-b', 'event-c', 'event-d', 'stay-s1', 'stay-s2', 'transport-event-b', `transport-day-${DAY}`].map((k) => uidOf(k)).sort(),
    );
  });

  it('are unique within the file', () => {
    const cal = exportOf(busy());
    expect(new Set(cal.uids).size).toBe(cal.uids.length);
  });

  it('turn anything but letters, digits, dot, dash and underscore into a dash', () => {
    const state = plan({ trip: { id: 'trip #1/ä' }, events: [ev('ev 1/ä:x_y.z', { title: 'Odd id' })] });
    const cal = exportOf(state);
    expect(cal.uids).toEqual(['event-ev-1---x_y.z.trip--1--@trip-planner']);
  });

  it('are the same in a later export, where only DTSTAMP changes', () => {
    const state = busy();
    const first = tripToIcs(state, { now: NOW });
    const later = tripToIcs(state, { now: NOW + 3 * 86_400_000 + 1234 });
    expect(first).not.toBe(later);
    expect(parse(first).uids).toEqual(parse(later).uids);
    const withoutStamps = (text: string) => text.split('\r\n').filter((l) => !l.startsWith('DTSTAMP:'));
    expect(withoutStamps(first)).toEqual(withoutStamps(later));
    expect(parse(later).events.every((e) => e.raw('DTSTAMP') === '20300118T083001Z')).toBe(true);
  });

  it('stay the same when the plan around an entry changes', () => {
    const state = busy();
    const before = exportOf(state).entry('event-c').uid;
    state.events.c!.start = h(15);
    state.events.c!.title = 'Tea house';
    expect(exportOf(state).entry('event-c').uid).toBe(before);
  });
});

describe('times', () => {
  it('converts Tokyo wall times to UTC', () => {
    const cal = exportOf(plan({ events: [ev('a', { title: 'Museum', start: h(10), end: h(11, 30) })] }));
    const e = cal.entry('event-a');
    expect(e.raw('DTSTART')).toBe('20300502T010000Z');
    expect(e.raw('DTEND')).toBe('20300502T023000Z');
    expect(e.params('DTSTART')).toEqual([]);
  });

  it('puts an early-morning Tokyo start on the UTC day before', () => {
    const cal = exportOf(plan({ events: [ev('a', { title: 'Fish market', start: h(7, 30), end: h(9) })] }));
    expect(cal.entry('event-a').raw('DTSTART')).toBe('20300501T223000Z');
    expect(cal.entry('event-a').raw('DTEND')).toBe('20300502T000000Z');
  });

  it('runs an event past midnight into the next day', () => {
    const cal = exportOf(
      plan({ events: [ev('a', { title: 'Night bus', start: h(23), end: h(24 + 10) }), ev('b', { title: 'Late bar', start: h(22), end: h(25, 30) })] }),
    );
    expect(cal.entry('event-a').raw('DTSTART')).toBe('20300502T140000Z');
    expect(cal.entry('event-a').raw('DTEND')).toBe('20300503T010000Z');
    expect(cal.entry('event-b').raw('DTEND')).toBe('20300502T163000Z');
  });

  describe('in Los Angeles', () => {
    const la = (events: TripEvent[], over: Partial<Trip> = {}) =>
      exportOf(plan({ trip: { tz: 'America/Los_Angeles', startDate: '2030-03-08', endDate: '2030-03-12', ...over }, events }));

    it('is eight hours behind UTC in winter and seven in summer', () => {
      const cal = la([ev('w', { title: 'Winter', date: '2030-03-09', start: h(9) }), ev('s', { title: 'Summer', date: '2030-03-11', start: h(9) })]);
      expect(cal.head.get('X-WR-TIMEZONE')!.value).toBe('America/Los_Angeles');
      expect(cal.entry('event-w').raw('DTSTART')).toBe('20300309T170000Z');
      expect(cal.entry('event-s').raw('DTSTART')).toBe('20300311T160000Z');
    });

    it('changes offset on the day the clocks go forward', () => {
      // 10 March 2030: 02:00 PST becomes 03:00 PDT.
      const cal = la([ev('a', { title: 'Brunch', date: '2030-03-10', start: h(1), end: h(4) })]);
      // 01:00 PST is 09:00Z; 04:00 PDT is 11:00Z: two hours of real time.
      expect(cal.entry('event-a').raw('DTSTART')).toBe('20300310T090000Z');
      expect(cal.entry('event-a').raw('DTEND')).toBe('20300310T110000Z');
    });

    it('runs an overnight event across the change', () => {
      // 22:00 on the 9th (PST) to 04:00 on the 10th (PDT): five hours, not six.
      const cal = la([ev('a', { title: 'Overnight train', date: '2030-03-09', start: h(22), end: h(24 + 4) })]);
      expect(cal.entry('event-a').raw('DTSTART')).toBe('20300310T060000Z');
      expect(cal.entry('event-a').raw('DTEND')).toBe('20300310T110000Z');
    });

    it('moves a start in the hour that never happens forward by the gap', () => {
      const cal = la([ev('a', { title: 'Lost hour', date: '2030-03-10', start: h(2, 15) })]);
      // 02:15 is read as 03:15 PDT (10:15Z); its half hour ends at 02:45, read as 03:45 PDT.
      expect(cal.entry('event-a').raw('DTSTART')).toBe('20300310T101500Z');
      expect(cal.entry('event-a').raw('DTEND')).toBe('20300310T104500Z');
    });

    it('takes the first of the two times a wall clock shows when the clocks go back', () => {
      // 3 November 2030: 02:00 PDT becomes 01:00 PST. 01:30 is first read as PDT.
      const cal = la([ev('a', { title: 'Double hour', date: '2030-11-03', start: h(1, 30), end: h(2, 30) })], { startDate: '2030-11-02', endDate: '2030-11-04' });
      expect(cal.entry('event-a').raw('DTSTART')).toBe('20301103T083000Z');
      expect(cal.entry('event-a').raw('DTEND')).toBe('20301103T103000Z');
    });

    it('puts an evening start on the next UTC day', () => {
      const cal = la([ev('a', { title: 'Show', date: '2030-03-09', start: h(20), end: h(22) })]);
      expect(cal.entry('event-a').raw('DTSTART')).toBe('20300310T040000Z');
      expect(cal.entry('event-a').raw('DTEND')).toBe('20300310T060000Z');
    });
  });

  it('writes an all-day entry as dates, the same in every zone', () => {
    const tokyo = exportOf(plan({ events: [ev('a', { title: 'Beach day' })] })).entry('event-a');
    const la = exportOf(plan({ trip: { tz: 'America/Los_Angeles' }, events: [ev('a', { title: 'Beach day' })] })).entry('event-a');
    for (const e of [tokyo, la]) {
      expect(e.raw('DTSTART')).toBe('20300502');
      expect(e.params('DTSTART')).toEqual(['VALUE=DATE']);
      expect(e.raw('DTEND')).toBe('20300503');
      expect(e.params('DTEND')).toEqual(['VALUE=DATE']);
    }
  });
});

describe('when a timed block ends', () => {
  const ends = (over: Partial<TripEvent>, tz = 'Asia/Tokyo') => {
    const e = exportOf(plan({ trip: { tz }, events: [ev('a', { title: 'Block', start: h(10), ...over })] })).entry('event-a');
    return [e.raw('DTSTART'), e.raw('DTEND')];
  };

  it('at its end', () => {
    expect(ends({ end: h(12, 15) })).toEqual(['20300502T010000Z', '20300502T031500Z']);
  });

  it('at its end, ahead of a rough length', () => {
    expect(ends({ end: h(11), estMin: 240 })).toEqual(['20300502T010000Z', '20300502T020000Z']);
  });

  it('after its rough length, with no end', () => {
    expect(ends({ estMin: 45 })).toEqual(['20300502T010000Z', '20300502T014500Z']);
  });

  it('after OPEN_MIN (half an hour) with neither', () => {
    expect(OPEN_MIN).toBe(30);
    expect(ends({})).toEqual(['20300502T010000Z', '20300502T013000Z']);
  });

  it('never before it starts, even with an end before the start', () => {
    expect(ends({ end: h(9) })).toEqual(['20300502T010000Z', '20300502T010000Z']);
    expect(ends({ end: h(10) })).toEqual(['20300502T010000Z', '20300502T010000Z']);
  });

  it('never before it starts when the start falls in the hour the clocks skip', () => {
    // 02:45 on 10 March 2030 in Los Angeles never happens: it is read as 03:45 PDT. The half
    // hour after it, to 03:15, would end before that.
    const cal = exportOf(
      plan({
        trip: { tz: 'America/Los_Angeles', startDate: '2030-03-09', endDate: '2030-03-11' },
        events: [ev('a', { title: 'Red-eye check-in', date: '2030-03-10', start: h(2, 45) }), ev('b', { title: 'Gap', date: '2030-03-10', start: h(2, 30), end: h(3) })],
      }),
    );
    for (const key of ['event-a', 'event-b']) {
      const e = cal.entry(key);
      expect(e.raw('DTSTART')! <= e.raw('DTEND')!, key).toBe(true);
    }
    expect(cal.entry('event-a').raw('DTSTART')).toBe('20300310T104500Z');
    expect(cal.entry('event-a').raw('DTEND')).toBe('20300310T104500Z');
    // 02:30–03:00 is read as 03:30 PDT to 03:00 PDT: it ends where it starts.
    expect(cal.entry('event-b').raw('DTSTART')).toBe('20300310T103000Z');
    expect(cal.entry('event-b').raw('DTEND')).toBe('20300310T103000Z');
  });

  it('is busy: a timed entry has no TRANSP, so it takes the default, opaque', () => {
    expect(exportOf(plan({ events: [ev('a', { title: 'Block', start: h(10) })] })).entry('event-a').has('TRANSP')).toBe(false);
  });
});

describe('blocks with no clock time', () => {
  it('are all-day entries on their day that leave the person free', () => {
    const e = exportOf(plan({ events: [ev('a', { title: 'Wander', partId: 'afternoon' })] })).entry('event-a');
    expect(e.raw('DTSTART')).toBe('20300502');
    expect(e.raw('DTEND')).toBe('20300503');
    expect(e.raw('TRANSP')).toBe('TRANSPARENT');
    expect(e.text('SUMMARY')).toBe('Wander');
  });

  it('start their notes with their part of the day', () => {
    const e = exportOf(plan({ events: [ev('a', { title: 'Wander', partId: 'afternoon' })] })).entry('event-a');
    expect(e.notes()).toEqual(['Afternoon']);
  });

  it('add their rough length to the part', () => {
    const e = exportOf(plan({ events: [ev('a', { title: 'Wander', partId: 'morning', estMin: 90 })] })).entry('event-a');
    expect(e.notes()).toEqual(['Morning, about 1 h 30']);
  });

  it('are "Any time" with no part, in a trip that uses parts', () => {
    const cal = exportOf(plan({ events: [ev('a', { title: 'Postcards' }), ev('b', { title: 'Laundry', estMin: 120 })] }));
    expect(cal.entry('event-a').notes()).toEqual(['Any time']);
    expect(cal.entry('event-b').notes()).toEqual(['Any time, about 2 h']);
  });

  it('are "Any time" with a part the trip no longer has', () => {
    const e = exportOf(plan({ events: [ev('a', { title: 'Postcards', partId: 'gone' })] })).entry('event-a');
    expect(e.notes()).toEqual(['Any time']);
  });

  it('name no part in a trip that does not use parts', () => {
    const cal = exportOf(
      plan({
        trip: { usesParts: false },
        events: [ev('a', { title: 'Postcards', partId: 'morning' }), ev('b', { title: 'Laundry', estMin: 45 })],
      }),
    );
    expect(cal.entry('event-a').has('DESCRIPTION')).toBe(false);
    expect(cal.entry('event-b').notes()).toEqual(['About 45 min']);
  });

  it('name no part in a trip that uses parts but has none', () => {
    const e = exportOf(plan({ trip: { parts: [] }, events: [ev('a', { title: 'Postcards' })] })).entry('event-a');
    expect(e.has('DESCRIPTION')).toBe(false);
  });

  it('say nothing of their part when they have a clock time', () => {
    const e = exportOf(plan({ events: [ev('a', { title: 'Lunch', start: h(12), estMin: 60 })] })).entry('event-a');
    expect(e.has('DESCRIPTION')).toBe(false);
  });
});

describe('a block', () => {
  it('is called by its place, then its words, then its category, else "Untitled"', () => {
    const cal = exportOf(
      plan({
        events: [
          ev('a', { title: 'Lunch', categoryId: 'meal', placeId: 'p1' }),
          ev('b', { title: 'Lunch', categoryId: 'meal' }),
          ev('c', { categoryId: 'meal' }),
          ev('d', {}),
        ],
        places: [place('p1', 'Lantern Market')],
      }),
    );
    expect(cal.entry('event-a').text('SUMMARY')).toBe('Lantern Market');
    expect(cal.entry('event-b').text('SUMMARY')).toBe('Lunch');
    expect(cal.entry('event-c').text('SUMMARY')).toBe('Meal');
    expect(cal.entry('event-d').text('SUMMARY')).toBe('Untitled');
  });

  it('has its category, and what its title leaves out, in its notes', () => {
    const cal = exportOf(
      plan({
        events: [ev('a', { title: 'Lunch', categoryId: 'meal', placeId: 'p1', start: h(12) }), ev('b', { title: 'Lunch', categoryId: 'meal', start: h(12) })],
        places: [place('p1', 'Lantern Market')],
      }),
    );
    expect(cal.entry('event-a').notes()).toEqual(['Meal · Lunch']);
    expect(cal.entry('event-a').raw('CATEGORIES')).toBe('Meal');
    expect(cal.entry('event-b').notes()).toEqual(['Meal']);
  });

  it('has no CATEGORIES without a category', () => {
    expect(exportOf(plan({ events: [ev('a', { title: 'Lunch' })] })).entry('event-a').has('CATEGORIES')).toBe(false);
  });

  it('lists everything it says in order: part, category, getting there, cost, booking, notes, backups', () => {
    const cal = exportOf(
      plan({
        events: [
          ev('temple', { title: '', placeId: 'p1', start: h(9), end: h(10) }),
          ev('lunch', {
            title: 'Lunch',
            categoryId: 'meal',
            placeId: 'p2',
            partId: 'midday',
            estMin: 60,
            inbound: transport({ title: 'Taxi', estMin: 15 }),
            cost: yen(1500, true),
            booking: { status: 'needed', dueAt: DUE, ref: ' ABC123 ', party: 2, note: ' Ask for the counter ' },
            notes: '  Try the eel  ',
          }),
          ev('udon', { title: 'Udon stand', backupOf: 'lunch', pos: 'k' }),
          ev('ramen', { title: 'Ramen bar', backupOf: 'lunch', pos: 'm', start: h(12, 30) }),
        ],
        places: [place('p1', 'Hill Temple'), place('p2', 'Lantern Market', { lat: 35.05 })],
      }),
    );
    const e = cal.entry('event-lunch');
    expect(e.notes()).toEqual([
      'Midday, about 1 h',
      'Meal · Lunch',
      'Getting there: Taxi, about 15 min from Hill Temple',
      'Cost: ¥1,500 each',
      `Book by ${localMonthDay(DUE)}, reference ABC123, for 2`,
      'Ask for the counter',
      'Try the eel',
      'Backup: Udon stand',
      'Backup: Ramen bar at 12:30',
    ]);
    expect(e.raw('DESCRIPTION')).toContain(`Cost: ¥1\\,500 each\\nBook by ${localMonthDay(DUE)}\\, reference ABC123\\, for 2`);
  });

  it('says how a booking stands', () => {
    const notes = (b: Partial<Booking>) => exportOf(plan({ events: [ev('a', { title: 'Show', booking: booking(b) })] })).entry('event-a').notes().slice(1);
    expect(notes({ status: 'booked', ref: 'Z-1' })).toEqual(['Booked, reference Z-1']);
    expect(notes({ status: 'needed' })).toEqual(['Needs booking']);
    expect(notes({ status: 'opens' })).toEqual(['Booking not open yet']);
    expect(localMonthDay(DUE)).toMatch(/^Mar 2[01]$/);
    expect(notes({ status: 'needed', dueAt: DUE })).toEqual([`Book by ${localMonthDay(DUE)}`]);
    expect(notes({ status: 'opens', dueAt: DUE })).toEqual([`Booking opens ${localMonthDay(DUE)}`]);
    expect(notes({ status: 'none', ref: 'Q7', party: 4 })).toEqual(['Reference Q7, for 4']);
    expect(notes({ status: 'none', note: 'Pay at the door' })).toEqual(['Pay at the door']);
    expect(notes({ status: 'none' })).toEqual([]);
  });
});

describe('backups', () => {
  const lunch = (backups: TripEvent[], over: Partial<TripEvent> = {}) =>
    plan({ events: [ev('main', { title: 'Lunch', start: h(12), end: h(13), ...over }), ...backups] });

  it('are not entries of their own', () => {
    const cal = exportOf(lunch([ev('b1', { title: 'Udon stand', backupOf: 'main' }), ev('b2', { title: 'Ramen bar', backupOf: 'main', start: h(12, 30) })]));
    expect(cal.uids).toEqual([uidOf('event-main')]);
  });

  it('are named in their main, in their own order, with their time when they have one', () => {
    const cal = exportOf(
      lunch([
        ev('b2', { title: 'Ramen bar', backupOf: 'main', pos: 'p', start: h(12, 30) }),
        ev('b1', { title: 'Udon stand', backupOf: 'main', pos: 'k' }),
        ev('b3', { backupOf: 'main', pos: 'z' }),
      ]),
    );
    expect(cal.entry('event-main').notes()).toEqual(['Backup: Udon stand', 'Backup: Ramen bar at 12:30', 'Backup: Untitled']);
  });

  it('are named by their place', () => {
    const state = lunch([ev('b1', { title: 'Noodles', backupOf: 'main', placeId: 'p1' })]);
    state.places.p1 = place('p1', 'Noodle Alley');
    expect(exportOf(state).entry('event-main').notes()).toEqual(['Backup: Noodle Alley']);
  });

  it('give their time on the clock asked for', () => {
    const cal = exportOf(lunch([ev('b1', { title: 'Ramen bar', backupOf: 'main', start: h(13, 5) })]), { clock: '12' });
    expect(cal.entry('event-main').notes()).toEqual(['Backup: Ramen bar at 1:05 pm']);
  });

  it('come after the main block’s own notes, and are named in an all-day main too', () => {
    const cal = exportOf(lunch([ev('b1', { title: 'Udon stand', backupOf: 'main' })], { start: null, end: null, partId: 'midday', notes: 'Near the pier' }));
    expect(cal.entry('event-main').notes()).toEqual(['Midday', 'Near the pier', 'Backup: Udon stand']);
  });

  it('are entries of their own when their main is on another day', () => {
    const cal = exportOf(lunch([ev('b1', { title: 'Udon stand', backupOf: 'main', date: NEXT })]));
    expect(cal.find('event-b1')?.text('SUMMARY')).toBe('Udon stand');
    expect(cal.entry('event-main').has('DESCRIPTION')).toBe(false);
  });
});

describe('stays', () => {
  it('span their nights, from check-in to check-out, as dates', () => {
    const cal = exportOf(plan({ stays: [stay('s1', { name: 'Cedar Inn', checkIn: '2030-05-01', nights: 3 })] }));
    const e = cal.entry('stay-s1');
    expect(e.raw('DTSTART')).toBe('20300501');
    expect(e.params('DTSTART')).toEqual(['VALUE=DATE']);
    expect(e.raw('DTEND')).toBe('20300504');
    expect(e.params('DTEND')).toEqual(['VALUE=DATE']);
    expect(e.text('SUMMARY')).toBe('Stay: Cedar Inn');
    expect(e.notes()).toEqual(['3 nights']);
    expect(e.raw('TRANSP')).toBe('TRANSPARENT');
  });

  it('say "1 night" for one, and end the next day', () => {
    const e = exportOf(plan({ stays: [stay('s1', { name: 'Cedar Inn' })] })).entry('stay-s1');
    expect(e.notes()).toEqual(['1 night']);
    expect([e.raw('DTSTART'), e.raw('DTEND')]).toEqual(['20300502', '20300503']);
  });

  it('read an odd count of nights as at least one whole night', () => {
    const cal = exportOf(plan({ stays: [stay('zero', { nights: 0 }), stay('part', { nights: 2.7, checkIn: '2030-05-03' })] }));
    expect(cal.entry('stay-zero').notes()).toEqual(['1 night']);
    expect(cal.entry('stay-zero').raw('DTEND')).toBe('20300503');
    expect(cal.entry('stay-part').notes()).toEqual(['2 nights']);
    expect(cal.entry('stay-part').raw('DTEND')).toBe('20300505');
  });

  it('run across the end of a month and of a year', () => {
    const cal = exportOf(plan({ trip: { startDate: '2030-12-28', endDate: '2031-01-03' }, stays: [stay('s1', { checkIn: '2030-12-30', nights: 4 })] }));
    expect(cal.entry('stay-s1').raw('DTSTART')).toBe('20301230');
    expect(cal.entry('stay-s1').raw('DTEND')).toBe('20310103');
  });

  it('are called by their place when they have no name, else "Untitled stay"', () => {
    const cal = exportOf(
      plan({
        stays: [stay('named', { name: ' Cedar Inn ' }), stay('byPlace', { name: '   ', placeId: 'p1' }), stay('none', { name: '', placeId: 'p2' }), stay('bare', { name: '' })],
        places: [place('p1', ' Harbour Hostel '), place('p2', '  ')],
      }),
    );
    expect(cal.entry('stay-named').text('SUMMARY')).toBe('Stay: Cedar Inn');
    expect(cal.entry('stay-byPlace').text('SUMMARY')).toBe('Stay: Harbour Hostel');
    expect(cal.entry('stay-none').text('SUMMARY')).toBe('Stay: Untitled stay');
    expect(cal.entry('stay-bare').text('SUMMARY')).toBe('Stay: Untitled stay');
  });

  it('give their cost a night, then their notes', () => {
    const e = exportOf(plan({ stays: [stay('s1', { nights: 2, cost: yen(12000), notes: ' Late check-in, ask at the bar ' })] })).entry('stay-s1');
    expect(e.notes()).toEqual(['2 nights', '¥12,000 a night', 'Late check-in, ask at the bar']);
  });

  it('give a cost in its own currency', () => {
    const e = exportOf(plan({ stays: [stay('s1', { cost: { amount: 140, currency: 'USD', perPerson: false } })] })).entry('stay-s1');
    expect(e.notes()).toEqual(['1 night', '$140 a night']);
  });

  it('link to their own page, else their place’s, and only to a web address', () => {
    const cal = exportOf(
      plan({
        stays: [
          stay('own', { url: ' https://inn.example/booking?id=7 ', placeId: 'p1' }),
          stay('fromPlace', { placeId: 'p1' }),
          stay('noScheme', { url: 'inn.example/booking' }),
          stay('ftp', { url: 'ftp://inn.example/file' }),
          stay('script', { url: 'javascript:alert(1)' }),
          stay('spaces', { url: 'https://inn.example/a b' }),
          stay('upper', { url: 'HTTP://INN.EXAMPLE/' }),
        ],
        places: [place('p1', 'Cedar Inn', { url: 'https://cedar.example/' })],
      }),
    );
    expect(cal.entry('stay-own').raw('URL')).toBe('https://inn.example/booking?id=7');
    expect(cal.entry('stay-fromPlace').raw('URL')).toBe('https://cedar.example/');
    expect(cal.entry('stay-noScheme').has('URL')).toBe(false);
    expect(cal.entry('stay-ftp').has('URL')).toBe(false);
    expect(cal.entry('stay-script').has('URL')).toBe(false);
    expect(cal.entry('stay-spaces').has('URL')).toBe(false);
    expect(cal.entry('stay-upper').raw('URL')).toBe('HTTP://INN.EXAMPLE/');
  });

  it('say where they are', () => {
    const cal = exportOf(
      plan({
        stays: [stay('s1', { name: 'Cedar Inn', placeId: 'p1' })],
        places: [place('p1', 'Cedar Inn', { nameLocal: '杉の宿', address: '3-1 Hill Road', lat: 35.123456789, lng: 135.5 })],
      }),
    );
    const e = cal.entry('stay-s1');
    expect(e.text('LOCATION')).toBe('Cedar Inn, 杉の宿, 3-1 Hill Road');
    expect(e.raw('GEO')).toBe('35.123457;135.500000');
  });

  it('come in order of check-in', () => {
    const cal = exportOf(plan({ stays: [stay('c', { checkIn: '2030-05-04' }), stay('a', { checkIn: '2030-05-01' }), stay('b', { checkIn: '2030-05-02' })] }));
    expect(cal.uids).toEqual(['stay-a', 'stay-b', 'stay-c'].map((k) => uidOf(k)));
  });
});

describe('LOCATION, GEO and URL of a block', () => {
  const one = (p: Partial<Place>, over: Partial<TripEvent> = {}) =>
    exportOf(plan({ events: [ev('a', { start: h(10), placeId: 'p1', ...over })], places: [place('p1', 'Kite Museum', p)] })).entry('event-a');

  it('give the place’s name, its name in local script and its address', () => {
    const e = one({ nameLocal: '凧の博物館', address: '1-2-3 Shore St, Port Town' });
    expect(e.text('LOCATION')).toBe('Kite Museum, 凧の博物館, 1-2-3 Shore St, Port Town');
    expect(e.raw('LOCATION')).toBe('Kite Museum\\, 凧の博物館\\, 1-2-3 Shore St\\, Port Town');
  });

  it('do not repeat a local name that is the name', () => {
    expect(one({ nameLocal: 'Kite Museum' }).text('LOCATION')).toBe('Kite Museum');
    expect(one({ nameLocal: ' Kite Museum ', address: ' Pier 4 ' }).text('LOCATION')).toBe('Kite Museum, Pier 4');
  });

  it('give the spot as GEO with six decimals', () => {
    expect(one({ lat: 35.0116, lng: 135.7681 }).raw('GEO')).toBe('35.011600;135.768100');
    expect(one({ lat: -33.8688, lng: -151.2093 }).raw('GEO')).toBe('-33.868800;-151.209300');
  });

  it('have no GEO without both coordinates', () => {
    expect(one({ lat: null, lng: null, located: 'none' }).has('GEO')).toBe(false);
    expect(one({ lat: 35, lng: null }).has('GEO')).toBe(false);
    expect(one({ lat: Number.NaN, lng: 135 }).has('GEO')).toBe(false);
    expect(one({ lat: null, lng: null, located: 'none' }).text('LOCATION')).toBe('Kite Museum');
  });

  it('have no LOCATION when the place has no words to give', () => {
    const e = one({ name: '  ', nameLocal: '', address: '' }, { title: 'Kites' });
    expect(e.has('LOCATION')).toBe(false);
    expect(e.has('GEO')).toBe(true);
  });

  it('have none of them with no place', () => {
    const e = exportOf(plan({ events: [ev('a', { title: 'Walk', start: h(10) })] })).entry('event-a');
    expect(e.has('LOCATION')).toBe(false);
    expect(e.has('GEO')).toBe(false);
    expect(e.has('URL')).toBe(false);
  });

  it('link to the block’s page, else its place’s, and only to a web address', () => {
    expect(one({ url: 'https://kites.example/' }, { url: 'https://tickets.example/42' }).raw('URL')).toBe('https://tickets.example/42');
    expect(one({ url: 'https://kites.example/' }).raw('URL')).toBe('https://kites.example/');
    expect(one({}, { url: 'mailto:kites@example.com' }).has('URL')).toBe(false);
    expect(one({}, { url: 'www.kites.example' }).has('URL')).toBe(false);
    expect(one({}, { url: 'https://kites.example/a\nb' }).has('URL')).toBe(false);
  });
});

describe('transport', () => {
  const NORTH = place('p1', 'North Gate');
  const GARDEN = place('p2', 'River Garden', { lat: 35.03, lng: 135.77 });
  const INN = place('p3', 'Cedar Inn', { lat: 35.05, lng: 135.79 });

  /** Two stops on the day, the second reached by `inbound`. */
  const hop = (inbound: Transport | undefined, over: Plan = {}) =>
    plan({
      events: [ev('a', { start: h(9), end: h(10), placeId: 'p1' }), ev('b', { start: h(11), end: h(12), placeId: 'p2', inbound })],
      places: [NORTH, GARDEN, INN],
      ...over,
    });

  describe('with a clock time', () => {
    it('is its own entry between the two stops', () => {
      const cal = exportOf(
        hop(
          transport({
            title: 'Taxi',
            start: h(10, 30),
            end: h(10, 50),
            cost: yen(2400),
            booking: booking({ status: 'booked', ref: 'TX-9' }),
            notes: ' Pay by card ',
          }),
        ),
      );
      const e = cal.entry('transport-event-b');
      expect(e.raw('DTSTART')).toBe('20300502T013000Z');
      expect(e.raw('DTEND')).toBe('20300502T015000Z');
      expect(e.text('SUMMARY')).toBe('Taxi to River Garden');
      expect(e.text('LOCATION')).toBe('North Gate');
      expect(e.notes()).toEqual(['From North Gate', 'Cost: ¥2,400', 'Booked, reference TX-9', 'Pay by card']);
      expect(e.has('TRANSP')).toBe(false);
      expect(e.has('GEO')).toBe(false);
      // The block it gets to says nothing of it: it has its own entry.
      expect(cal.entry('event-b').has('DESCRIPTION')).toBe(false);
    });

    it('lasts its rough length, else half an hour, and never ends before it starts', () => {
      const t = (over: Partial<Transport>) => {
        const e = exportOf(hop(transport({ title: 'Taxi', start: h(10, 30), ...over }))).entry('transport-event-b');
        return e.raw('DTEND');
      };
      expect(t({ estMin: 20 })).toBe('20300502T015000Z');
      expect(t({})).toBe('20300502T020000Z');
      expect(t({ end: h(10) })).toBe('20300502T013000Z');
    });

    it('may leave in the small hours after the day', () => {
      const cal = exportOf(
        plan({
          events: [ev('a', { start: h(22), end: h(24 + 1), placeId: 'p1' })],
          places: [NORTH, INN],
          stays: [stay('s1', { name: 'Cedar Inn', placeId: 'p3' })],
          outbound: { [DAY]: transport({ title: 'Night taxi', start: h(24 + 1, 15), end: h(24 + 1, 40) }) },
        }),
      );
      const e = cal.entry(`transport-day-${DAY}`);
      // 01:15 on 3 May in Tokyo.
      expect(e.raw('DTSTART')).toBe('20300502T161500Z');
      expect(e.raw('DTEND')).toBe('20300502T164000Z');
    });

    it('lists a route’s walks and rides, and is named by its lines', () => {
      const legs = [
        leg({ mode: 'walk', to: 'Central', start: h(9, 50), end: h(9, 55) }),
        leg({ mode: 'rail', line: 'Loop Line', toward: 'Harbour', from: 'Central', to: 'Harbour Front', start: h(10), end: h(10, 30) }),
        leg({ mode: 'walk', from: 'Harbour Front', to: 'Bus Stop 4', start: h(10, 30), end: h(10, 30) }),
        leg({ mode: 'bus', from: 'Bus Stop 4', start: h(10, 35), end: h(10, 50) }),
        leg({ mode: 'walk', start: h(10, 50), end: h(10, 55) }),
      ];
      const cal = exportOf(hop(transport({ route: route(legs), start: h(9, 50), end: h(10, 55) })));
      const e = cal.entry('transport-event-b');
      expect(e.text('SUMMARY')).toBe('Loop Line → Bus to River Garden');
      expect(e.notes()).toEqual(['From North Gate', 'Walk 5 min', '10:00–10:30 Loop Line toward Harbour, Central → Harbour Front', '10:35–10:50 Bus', 'Walk 5 min']);
    });

    it('gives a route’s times on the clock asked for, past midnight too', () => {
      const legs = [
        leg({ mode: 'subway', line: 'Night Line', from: 'Central', to: 'Harbour Front', start: h(23, 50), end: h(24, 10) }),
      ];
      const cal = exportOf(hop(transport({ route: route(legs), start: h(23, 50), end: h(24, 10) })), { clock: '12' });
      expect(cal.entry('transport-event-b').notes()).toEqual(['From North Gate', '11:50 pm–12:10 am +1 Night Line, Central → Harbour Front']);
    });

    it('arriving at the first stop from outside the plan is "to" that stop, from nowhere', () => {
      const cal = exportOf(
        plan({ events: [ev('b', { start: h(11), placeId: 'p2', inbound: transport({ title: 'Flight', start: h(8), end: h(10) }) })], places: [GARDEN] }),
      );
      const e = cal.entry('transport-event-b');
      expect(e.text('SUMMARY')).toBe('Flight to River Garden');
      expect(e.has('LOCATION')).toBe(false);
      expect(e.has('DESCRIPTION')).toBe(false);
    });

    it('to a block with no place on the map is called by its name alone', () => {
      const cal = exportOf(plan({ events: [ev('b', { title: 'Somewhere', start: h(11), inbound: transport({ title: 'Ferry', start: h(9) }) })] }));
      expect(cal.entry('transport-event-b').text('SUMMARY')).toBe('Ferry');
    });
  });

  describe('of the day', () => {
    it('to the night’s stay goes from the last stop to the stay', () => {
      const cal = exportOf(
        hop(undefined, {
          stays: [stay('s1', { name: 'Cedar Inn', placeId: 'p3' })],
          outbound: { [DAY]: transport({ title: 'Shuttle', start: h(19), estMin: 25 }) },
        }),
      );
      const e = cal.entry(`transport-day-${DAY}`);
      expect(e.text('SUMMARY')).toBe('Shuttle to Cedar Inn');
      expect(e.text('LOCATION')).toBe('River Garden');
      expect(e.notes()).toEqual(['From River Garden']);
      expect([e.raw('DTSTART'), e.raw('DTEND')]).toEqual(['20300502T100000Z', '20300502T102500Z']);
    });

    it('with no stay to end in leaves the plan from the last stop', () => {
      const cal = exportOf(hop(undefined, { outbound: { [DAY]: transport({ title: 'Flight home', start: h(20), end: h(23) }) } }));
      const e = cal.entry(`transport-day-${DAY}`);
      expect(e.text('SUMMARY')).toBe('Flight home from River Garden');
      expect(e.text('LOCATION')).toBe('River Garden');
      expect(e.notes()).toEqual(['From River Garden']);
    });

    it('from the morning’s stay to the night’s, on a day with no stops', () => {
      const cal = exportOf(
        plan({
          places: [NORTH, INN],
          stays: [stay('s0', { name: 'Old Inn', placeId: 'p1', checkIn: '2030-05-01' }), stay('s1', { name: 'Cedar Inn', placeId: 'p3' })],
          outbound: { [DAY]: transport({ title: 'Limited express', start: h(13) }) },
        }),
      );
      const e = cal.entry(`transport-day-${DAY}`);
      expect(e.text('SUMMARY')).toBe('Limited express to Cedar Inn');
      expect(e.notes()).toEqual(['From Old Inn']);
    });

    it('with no clock time stands alone as an all-day entry', () => {
      const cal = exportOf(
        hop(undefined, {
          stays: [stay('s1', { name: 'Cedar Inn', placeId: 'p3' })],
          outbound: { [DAY]: transport({ title: 'Taxi', estMin: 20 }) },
        }),
      );
      const e = cal.entry(`transport-day-${DAY}`);
      expect(e.text('SUMMARY')).toBe('Taxi to Cedar Inn');
      expect([e.raw('DTSTART'), e.raw('DTEND')]).toEqual(['20300502', '20300503']);
      expect(e.params('DTSTART')).toEqual(['VALUE=DATE']);
      expect(e.raw('TRANSP')).toBe('TRANSPARENT');
      expect(e.notes()).toEqual(['From River Garden', 'About 20 min']);
    });

    it('with no stops and no stays is called by its name alone', () => {
      const cal = exportOf(plan({ outbound: { [DAY]: transport({ title: 'Ferry' }) } }));
      const e = cal.entry(`transport-day-${DAY}`);
      expect(e.text('SUMMARY')).toBe('Ferry');
      expect(e.has('LOCATION')).toBe(false);
      expect(e.raw('DTSTART')).toBe('20300502');
    });
  });

  describe('with no clock time, to a block', () => {
    it('is a line in that block’s notes, not an entry', () => {
      const cal = exportOf(hop(transport({ title: 'Taxi', estMin: 20 })));
      expect(cal.find('transport-event-b')).toBeUndefined();
      expect(cal.entry('event-b').notes()).toEqual(['Getting there: Taxi, about 20 min from North Gate']);
    });

    it('leaves out the length it doesn’t have', () => {
      expect(exportOf(hop(transport({ title: 'Taxi' }))).entry('event-b').notes()).toEqual(['Getting there: Taxi from North Gate']);
    });

    it('leaves out where it comes from when that is outside the plan', () => {
      const cal = exportOf(plan({ events: [ev('b', { start: h(11), placeId: 'p2', inbound: transport({ title: 'Flight', estMin: 95 }) })], places: [GARDEN] }));
      expect(cal.uids).toEqual([uidOf('event-b')]);
      expect(cal.entry('event-b').notes()).toEqual(['Getting there: Flight, about 1 h 35']);
    });

    it('is told in a block with no place on the map', () => {
      const cal = exportOf(plan({ events: [ev('b', { title: 'Somewhere', partId: 'evening', inbound: transport({ title: 'Ferry' }) })] }));
      expect(cal.uids).toEqual([uidOf('event-b')]);
      expect(cal.entry('event-b').notes()).toEqual(['Evening', 'Getting there: Ferry']);
    });

    it('is named by its route when it has no words', () => {
      const legs = [leg({ mode: 'fast-rail', line: 'Coast Express', start: h(10), end: h(11) })];
      expect(exportOf(hop(transport({ route: route(legs), estMin: 60 }))).entry('event-b').notes()).toEqual([
        'Getting there: Coast Express, about 1 h from North Gate',
      ]);
    });
  });

  describe('transportName', () => {
    it('is the person’s words, trimmed', () => {
      expect(transportName(transport({ title: '  Taxi  ' }))).toBe('Taxi');
      expect(transportName(transport({ title: 'Own bike', route: route([leg({ mode: 'rail', line: 'Loop Line' })]) }))).toBe('Own bike');
    });

    it('is the rides of a route, joined by arrows, walks left out', () => {
      const legs = [
        leg({ mode: 'walk' }),
        leg({ mode: 'rail', line: 'Loop Line' }),
        leg({ mode: 'walk' }),
        leg({ mode: 'fast-rail', line: '' }),
        leg({ mode: 'air', line: '' }),
      ];
      expect(transportName(transport({ title: '   ', route: route(legs) }))).toBe('Loop Line → High-speed train → Flight');
    });

    it('is "Walk" for a route of walks only', () => {
      expect(transportName(transport({ route: route([leg({ mode: 'walk' })]) }))).toBe('Walk');
      expect(transportName(transport({ route: route([]) }))).toBe('Walk');
    });

    it('is "Transport" for one typed by hand with no words', () => {
      expect(transportName(transport())).toBe('Transport');
    });

    it('names an entry', () => {
      const cal = exportOf(hop(transport({ start: h(10, 30) })));
      expect(cal.entry('transport-event-b').text('SUMMARY')).toBe('Transport to River Garden');
    });
  });

  it('is left out when nothing is saved for a stretch: the way found on screen is not part of the trip', () => {
    const cal = exportOf(
      hop(undefined, {
        stays: [stay('s0', { name: 'Old Inn', placeId: 'p1', checkIn: '2030-05-01' }), stay('s1', { name: 'Cedar Inn', placeId: 'p3' })],
      }),
    );
    expect(cal.uids.filter((u) => u.startsWith('transport-'))).toEqual([]);
    expect(cal.uids.sort()).toEqual(['event-a', 'event-b', 'stay-s0', 'stay-s1'].map((k) => uidOf(k)).sort());
    expect(cal.lines.some((l) => l.includes('Getting there'))).toBe(false);
  });
});

describe('escaping', () => {
  it('escapes backslash, semicolon and comma', () => {
    expect(escapeText('a,b;c\\d')).toBe('a\\,b\\;c\\\\d');
    expect(escapeText('\\,')).toBe('\\\\\\,');
  });

  it('writes every kind of line break as \\n', () => {
    expect(escapeText('one\r\ntwo\nthree\rfour')).toBe('one\\ntwo\\nthree\\nfour');
    expect(escapeText('a\r\n\r\nb')).toBe('a\\n\\nb');
  });

  it('drops other control characters', () => {
    expect(escapeText('a\u0000b\u0007c\u000bd\u000ce\u001bf\u001fg\u007fh')).toBe('abcdefgh');
  });

  it('leaves the rest of Unicode alone', () => {
    expect(escapeText('京都駅 🍜 café — “quoted” :colon')).toBe('京都駅 🍜 café — “quoted” :colon');
  });

  it('escapes the summary, the description and the location of an entry', () => {
    const cal = exportOf(
      plan({
        events: [ev('a', { title: 'Tea, cake; and\\more', start: h(15), placeId: 'p1', notes: 'Line one\r\nLine two\nC:\\path;x,y\u0007' })],
        places: [place('p1', 'Café; Bar, Inc', { address: 'Unit 3\\4' })],
      }),
    );
    const e = cal.entry('event-a');
    expect(e.raw('SUMMARY')).toBe('Café\\; Bar\\, Inc');
    expect(e.raw('LOCATION')).toBe('Café\\; Bar\\, Inc\\, Unit 3\\\\4');
    expect(e.raw('DESCRIPTION')).toBe('Tea\\, cake\\; and\\\\more\\nLine one\\nLine two\\nC:\\\\path\\;x\\,y');
    expect(e.notes()).toEqual(['Tea, cake; and\\more', 'Line one', 'Line two', 'C:\\path;x,y']);
  });

  it('keeps a line break in the notes from starting a property of its own', () => {
    const cal = exportOf(plan({ events: [ev('a', { title: 'Sneaky\r\nDTSTART:19990101T000000Z', notes: 'x\nEND:VEVENT\nBEGIN:VEVENT' })] }));
    expect(cal.events).toHaveLength(1);
    expect(cal.entry('event-a').raw('DTSTART')).toBe('20300502');
    expect(cal.entry('event-a').text('SUMMARY')).toBe('Sneaky\nDTSTART:19990101T000000Z');
  });

  it('escapes a category’s name', () => {
    const state = plan({ trip: { categories: [{ id: 'x', name: 'Food, drink', paint: 'rust' }] }, events: [ev('a', { categoryId: 'x', title: 'Snack' })] });
    expect(exportOf(state).entry('event-a').raw('CATEGORIES')).toBe('Food\\, drink');
  });
});

describe('folding', () => {
  it('leaves a line of 75 octets as it is', () => {
    const line = `SUMMARY:${'a'.repeat(67)}`;
    expect(octets(line)).toBe(75);
    expect(foldLine(line)).toBe(line);
  });

  it('folds a long ASCII line into 75 octets, then a space and 74', () => {
    const line = `DESCRIPTION:${'abcdefghij'.repeat(20)}`;
    const physical = foldLine(line).split('\r\n');
    expect(physical[0]).toBe(line.slice(0, 75));
    expect(physical[1]).toBe(` ${line.slice(75, 149)}`);
    expect(physical.slice(1).every((l) => l.startsWith(' '))).toBe(true);
    for (const l of physical) expect(octets(l)).toBeLessThanOrEqual(75);
    expect(unfold(physical).join('')).toBe(line);
  });

  it('folds one octet over onto a line of its own', () => {
    const line = `SUMMARY:${'a'.repeat(68)}`;
    expect(foldLine(line)).toBe(`SUMMARY:${'a'.repeat(67)}\r\n a`);
  });

  it('never splits a Japanese character', () => {
    // 12 octets of name, then three octets a character: 21 fit on the first line (75), and 24
    // on each one after (1 + 72).
    const line = `DESCRIPTION:${'京都の朝市と錦市場'.repeat(10)}`;
    const physical = foldLine(line).split('\r\n');
    expect(octets(physical[0]!)).toBe(75);
    expect(octets(physical[1]!)).toBe(73);
    for (const l of physical) {
      expect(octets(l)).toBeLessThanOrEqual(75);
      expect(new TextDecoder('utf-8', { fatal: true }).decode(encoder.encode(l))).toBe(l);
    }
    expect(unfold(physical).join('')).toBe(line);
  });

  it('never splits an emoji, even where it would straddle the line', () => {
    // 74 octets, then a four-octet emoji that would take the line to 78.
    const line = `DESCRIPTION:${'a'.repeat(62)}🍜🍜`;
    const physical = foldLine(line).split('\r\n');
    expect(physical).toEqual([`DESCRIPTION:${'a'.repeat(62)}`, ' 🍜🍜']);
  });

  it('keeps every line of emoji, accents and joined emoji whole', () => {
    const line = `SUMMARY:${'é👩‍👩‍👧🇯🇵x'.repeat(30)}`;
    const physical = foldLine(line).split('\r\n');
    expect(physical.length).toBeGreaterThan(1);
    for (const l of physical) {
      expect(octets(l)).toBeLessThanOrEqual(75);
      expect(LONE_SURROGATE.test(l)).toBe(false);
    }
    expect(unfold(physical).join('')).toBe(line);
  });

  it('may split an escape, which unfolding puts back together', () => {
    const line = `SUMMARY:${'a'.repeat(66)}\\,b`;
    const physical = foldLine(line).split('\r\n');
    expect(physical).toEqual([`SUMMARY:${'a'.repeat(66)}\\`, ' ,b']);
    expect(unfold(physical).join('')).toBe(line);
  });

  it('keeps every line of a whole file within 75 octets, and unfolds back to what was written', () => {
    const long = 'Walk along the river, past the old warehouses; the café on the corner does good coffee. ';
    const japanese = '朝ごはんは市場で。魚の店が並ぶ通りを歩いて、海沿いの公園へ。';
    const state = plan({
      trip: { name: `A very long trip name that goes on and on — ${japanese}` },
      events: [
        ev('a', { title: long.repeat(3), start: h(9), notes: `${japanese.repeat(4)}\n${long.repeat(2)}🍜🍣🍱`.repeat(2), placeId: 'p1' }),
        ev('b', { title: '🍜'.repeat(40), partId: 'evening', url: `https://example.com/${'path/'.repeat(30)}` }),
      ],
      places: [place('p1', japanese, { nameLocal: japanese.slice(5), address: long })],
      stays: [stay('s1', { name: japanese.repeat(3), notes: long.repeat(4) })],
    });
    const text = tripToIcs(state, { now: NOW });
    expectFoldedWell(text);
    const cal = parse(text);
    expect(cal.physical.length).toBeGreaterThan(cal.lines.length);
    // Called by its place; its own words go first in its notes.
    expect(cal.entry('event-a').text('SUMMARY')).toBe(japanese);
    expect(cal.entry('event-a').text('LOCATION')).toBe(`${japanese}, ${japanese.slice(5)}, ${long.trim()}`);
    expect(cal.entry('event-a').notes()[0]).toBe(long.repeat(3).trim());
    expect(cal.entry('event-b').text('SUMMARY')).toBe('🍜'.repeat(40));
    expect(cal.entry('event-b').raw('URL')).toBe(`https://example.com/${'path/'.repeat(30)}`);
    expect(cal.entry('stay-s1').text('SUMMARY')).toBe(`Stay: ${japanese.repeat(3)}`);
    // Each content line, folded on its own, is what the file holds.
    expect(cal.lines.map(foldLine).join('\r\n') + '\r\n').toBe(text);
  });
});

describe('what can’t be written', () => {
  it('leaves out a stay that would check out past the year 9999, and keeps the rest', () => {
    const state = plan({
      events: [ev('a', { title: 'Lunch', start: h(12) })],
      stays: [stay('far', { checkIn: '9999-12-31', nights: 1 }), stay('near', { name: 'Cedar Inn' })],
    });
    let text = '';
    expect(() => (text = tripToIcs(state, { now: NOW }))).not.toThrow();
    const cal = parse(text);
    expect(cal.find('stay-far')).toBeUndefined();
    expect(cal.entry('stay-near').text('SUMMARY')).toBe('Stay: Cedar Inn');
    expect(cal.entry('event-a').text('SUMMARY')).toBe('Lunch');
    expect(cal.lines.at(-1)).toBe('END:VCALENDAR');
  });

  it('says a booking is needed without a due date the browser can’t put on a calendar', () => {
    const odd = '+010000-06-01T00:00:00Z';
    const state = plan({
      events: [
        ev('a', { title: 'Show', start: h(19), booking: booking({ status: 'needed', dueAt: odd, ref: 'S-1' }) }),
        ev('b', { title: 'Tour', start: h(9), booking: booking({ status: 'opens', dueAt: odd }) }),
        ev('c', { title: 'Museum', start: h(11), booking: booking({ status: 'none', dueAt: odd }) }),
        ev('d', { title: 'Garden', start: h(13), placeId: 'p2', inbound: transport({ title: 'Boat', start: h(12), booking: booking({ status: 'booked', dueAt: odd }) }) }),
      ],
      places: [place('p2', 'Island Garden')],
    });
    let text = '';
    expect(() => (text = tripToIcs(state, { now: NOW }))).not.toThrow();
    const cal = parse(text);
    expect(cal.entry('event-a').notes()).toEqual(['Needs booking, reference S-1']);
    expect(cal.entry('event-b').notes()).toEqual(['Booking not open yet']);
    expect(cal.entry('event-c').has('DESCRIPTION')).toBe(false);
    expect(cal.entry('transport-event-d').notes()).toEqual(['Booked']);
  });

  it('ignores a due date that is not a date at all', () => {
    const cal = exportOf(plan({ events: [ev('a', { title: 'Show', booking: booking({ status: 'needed', dueAt: 'soon' }) })] }));
    expect(cal.entry('event-a').notes()).toEqual(['Any time', 'Needs booking']);
  });

  it('leaves out what falls past the year 9999 in UTC, and keeps the rest', () => {
    const cal = exportOf(
      plan({
        trip: { tz: 'America/Los_Angeles', startDate: '9999-12-30', endDate: '9999-12-31' },
        events: [
          ev('early', { title: 'Early', date: '9999-12-31', start: h(10) }),
          ev('late', { title: 'Late', date: '9999-12-31', start: h(20) }),
          ev('allDayLast', { title: 'Last day', date: '9999-12-31' }),
          ev('allDayFirst', { title: 'First day', date: '9999-12-30' }),
        ],
      }),
    );
    expect(cal.uids.sort()).toEqual(['event-allDayFirst', 'event-early'].map((k) => uidOf(k)).sort());
    expect(cal.entry('event-early').raw('DTSTART')).toBe('99991231T180000Z');
    expect(cal.entry('event-allDayFirst').raw('DTEND')).toBe('99991231');
  });

  it('throws for a time zone the browser doesn’t know', () => {
    const state = plan({ trip: { tz: 'Mars/Olympus_Mons' }, events: [ev('a', { title: 'Lunch', start: h(12) })], stays: [stay('s1')] });
    expect(() => tripToIcs(state, { now: NOW })).toThrow(RangeError);
    expect(() => tripToIcs(state, { now: NOW })).toThrow(/time zone/i);
  });

  it('throws for an unknown time zone with no clock time in the plan, too', () => {
    const state = plan({ trip: { tz: 'Mars/Olympus_Mons' }, events: [ev('a', { title: 'Beach day' })], stays: [stay('s1')] });
    expect(() => tripToIcs(state, { now: NOW })).toThrow(RangeError);
  });

  it('throws for an empty time zone', () => {
    expect(() => tripToIcs(plan({ trip: { tz: '' }, events: [ev('a', { title: 'Lunch', start: h(12) })] }), { now: NOW })).toThrow(RangeError);
  });
});

describe('what is left out', () => {
  it('blocks on days outside the trip, and their transport', () => {
    const cal = exportOf(
      plan({
        events: [
          ev('before', { title: 'Before', date: '2030-04-30', start: h(10) }),
          ev('first', { title: 'First', date: '2030-05-01' }),
          ev('last', { title: 'Last', date: '2030-05-05', start: h(10) }),
          ev('after', { title: 'After', date: '2030-05-06', start: h(10), inbound: transport({ title: 'Bus', start: h(9) }) }),
        ],
        outbound: { '2030-05-06': transport({ title: 'Flight', start: h(20) }), '2030-04-30': transport({ title: 'Train' }) },
      }),
    );
    expect(cal.uids.sort()).toEqual(['event-first', 'event-last'].map((k) => uidOf(k)).sort());
    expect(cal.text).not.toContain('Before');
    expect(cal.text).not.toContain('After');
    expect(cal.text).not.toContain('Flight');
  });

  it('places that are not placed yet', () => {
    const cal = exportOf(
      plan({
        events: [ev('a', { start: h(10), placeId: 'p1' })],
        places: [place('p1', 'North Gate'), place('p9', 'Candidate Waterfall', { nameLocal: '候補の滝' }), place('p8', 'Unpinned Shrine', { lat: null, lng: null, located: 'none' })],
      }),
    );
    expect(cal.uids).toEqual([uidOf('event-a')]);
    expect(cal.text).not.toContain('Candidate');
    expect(cal.text).not.toContain('候補');
    expect(cal.text).not.toContain('Unpinned');
  });

  it('days with no plan at all', () => {
    const state = plan({ events: [ev('a', { title: 'Lunch', start: h(12) })] });
    state.days[NEXT] = { date: NEXT, label: 'Rest day', notes: 'Nothing planned' };
    const cal = exportOf(state);
    expect(cal.uids).toEqual([uidOf('event-a')]);
    expect(cal.text).not.toContain('Rest day');
  });
});

describe('the test trip', () => {
  it('exports whole: every block and stay, no backups, unique UIDs and short lines', () => {
    const state = fixtureState();
    const text = tripToIcs(state, { now: NOW });
    expectFoldedWell(text);
    const cal = parse(text, FIXTURE_ID);
    expect(new Set(cal.uids).size).toBe(cal.uids.length);
    for (const e of cal.events) {
      expect(e.raw('DTSTAMP')).toBe(STAMP);
      expect(e.has('DTSTART')).toBe(true);
      expect(e.text('SUMMARY')).toBeTruthy();
    }

    const inTrip = Object.values(state.events).filter((e) => e.date >= state.trip.startDate && e.date <= state.trip.endDate);
    for (const e of inTrip) {
      if (isBackup(state, e)) {
        expect(cal.find(`event-${e.id}`), e.id).toBeUndefined();
        const main = cal.entry(`event-${e.backupOf}`);
        expect(main.notes().some((n) => n.startsWith(`Backup: ${nameOf(state, e)}`)), e.id).toBe(true);
      } else {
        expect(cal.entry(`event-${e.id}`).text('SUMMARY')).toBe(nameOf(state, e));
      }
    }
    for (const s of Object.values(state.stays)) expect(cal.find(`stay-${s.id}`), s.id).toBeDefined();
    for (const p of candidatePlaces(state)) expect(text).not.toContain(p.name);
  });

  it('exports the same entries twice', () => {
    const state = fixtureState();
    const a = parse(tripToIcs(state, { now: NOW }), FIXTURE_ID);
    const b = parse(tripToIcs(state, { now: NOW + 60_000 }), FIXTURE_ID);
    expect(b.uids).toEqual(a.uids);
    expect(b.lines.filter((l) => !l.startsWith('DTSTAMP:'))).toEqual(a.lines.filter((l) => !l.startsWith('DTSTAMP:')));
  });
});
