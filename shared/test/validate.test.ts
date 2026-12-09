import { describe, expect, it } from 'vitest';
import { DEFAULT_CATEGORIES, DEFAULT_PARTS, NO_BOOKING } from '../src/types.ts';
import type { Place, Stay, Transport, TripEvent, TripState } from '../src/types.ts';
import { isRealDate, validateState } from '../src/validate.ts';
import { route, transport } from './helpers.ts';

function event(id: string, over: Partial<TripEvent> = {}): TripEvent {
  return {
    id,
    date: '2030-05-02',
    pos: 'i',
    partId: null,
    start: null,
    end: null,
    estMin: null,
    title: id,
    categoryId: 'activity',
    placeId: null,
    backupOf: null,
    cost: null,
    booking: { ...NO_BOOKING },
    url: '',
    notes: '',
    ...over,
  };
}

function place(id: string, over: Partial<Place> = {}): Place {
  return { id, name: id, nameLocal: '', lat: null, lng: null, address: '', url: '', notes: '', located: 'none', ...over };
}

function stay(id: string, over: Partial<Stay> = {}): Stay {
  return { id, name: id, placeId: null, checkIn: '2030-05-01', nights: 2, cost: null, url: '', notes: '', ...over };
}

const CAFE = { lat: 38.71, lng: -9.14 };
const MUSEUM = { lat: 38.7, lng: -9.2 };
/** The tram from the museum to the café for lunch, with the route picked for it. */
const tram = (): Transport => transport({ route: route(MUSEUM, CAFE, '2030-05-02'), start: 715, end: 745, cost: { amount: 3, currency: 'EUR', perPerson: true } });
/** The taxi back to the stay at night, typed by hand. */
const taxi = (): Transport => transport({ title: 'Taxi', estMin: 15, booking: { ...NO_BOOKING, status: 'booked', ref: 'T-1' } });

/** A small, sound trip: three days, two places, a main event with a backup and transport to it, a day with transport to its stay, one stay. */
function sound(): TripState {
  return {
    trip: {
      id: 't',
      name: 'Test trip',
      tz: 'Europe/Lisbon',
      startDate: '2030-05-01',
      endDate: '2030-05-03',
      currency: 'EUR',
      usesParts: true,
      parts: DEFAULT_PARTS.map((p) => ({ ...p })),
      categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
    },
    days: { '2030-05-02': { date: '2030-05-02', label: 'Old town', notes: '', outbound: taxi() } },
    events: {
      lunch: event('lunch', { pos: 'c', categoryId: 'meal', start: 750, end: 840, placeId: 'p-cafe', inbound: tram() }),
      picnic: event('picnic', { pos: 'd', categoryId: 'meal', backupOf: 'lunch', partId: 'midday' }),
      bar: event('bar', { pos: 'k', placeId: 'p-cafe', start: 1380, end: 1470 }),
      walk: event('walk', { pos: 'i', date: '2030-05-03', partId: 'morning' }),
    },
    places: {
      'p-cafe': place('p-cafe', { lat: 38.71, lng: -9.14, located: 'search' }),
      'p-hotel': place('p-hotel'),
    },
    stays: { s1: stay('s1', { placeId: 'p-hotel' }) },
  };
}

function problemsAfter(change: (s: TripState) => void): string[] {
  const s = sound();
  change(s);
  return validateState(s);
}

describe('isRealDate', () => {
  it('accepts real dates and rejects impossible ones', () => {
    expect(isRealDate('2028-02-29')).toBe(true);
    expect(isRealDate('2030-02-29')).toBe(false);
    expect(isRealDate('2030-13-01')).toBe(false);
    expect(isRealDate('2030-5-1')).toBe(false);
    expect(isRealDate(20300501)).toBe(false);
  });
});

describe('validateState', () => {
  it('finds nothing wrong with a sound trip', () => {
    expect(validateState(sound())).toEqual([]);
  });

  it('allows an end past midnight and a one-day trip', () => {
    expect(problemsAfter((s) => (s.events.bar!.end = 1530))).toEqual([]);
    expect(
      problemsAfter((s) => {
        s.trip.startDate = '2030-05-02';
        s.trip.endDate = '2030-05-02';
        s.events.walk!.date = '2030-05-02';
        s.events.walk!.pos = 'z';
        s.stays.s1!.checkIn = '2030-05-02';
      }),
    ).toEqual([]);
  });

  it('rejects trip dates that are not real or out of order', () => {
    expect(problemsAfter((s) => (s.trip.startDate = '2030-04-31'))).toEqual([expect.stringContaining('not a real date')]);
    expect(problemsAfter((s) => (s.trip.endDate = '2030-04-30')).join('\n')).toContain('before it starts');
  });

  it('allows events, stays and days outside the trip, as narrowing its dates leaves them', () => {
    expect(problemsAfter((s) => (s.events.walk!.date = '2030-05-04'))).toEqual([]);
    expect(problemsAfter((s) => (s.days['2030-06-01'] = { date: '2030-06-01', label: 'Later', notes: '' }))).toEqual([]);
    expect(problemsAfter((s) => (s.stays.s1!.checkIn = '2030-04-30'))).toEqual([]);
    expect(
      problemsAfter((s) => {
        // The whole trip moved on: nothing planned falls inside it any more.
        s.trip.startDate = '2030-07-01';
        s.trip.endDate = '2030-07-02';
      }),
    ).toEqual([]);
  });

  it('rejects event and day dates that are not real', () => {
    expect(problemsAfter((s) => (s.events.walk!.date = '2030-05-32'))).toEqual([expect.stringContaining('not a real date')]);
    expect(problemsAfter((s) => (s.days['2030-02-30'] = { date: '2030-02-30', label: '', notes: '' }))).toEqual([expect.stringContaining('not a real date')]);
    expect(problemsAfter((s) => (s.days['2030-05-02']!.date = '2030-05-03'))).toEqual([expect.stringContaining('says its date is')]);
  });

  it('rejects references to things that do not exist', () => {
    expect(problemsAfter((s) => (s.events.walk!.categoryId = 'nope'))).toEqual([expect.stringContaining('category "nope"')]);
    expect(problemsAfter((s) => (s.events.walk!.partId = 'brunch'))).toEqual([expect.stringContaining('part "brunch"')]);
    expect(problemsAfter((s) => (s.events.walk!.placeId = 'p-gone'))).toEqual([expect.stringContaining('place "p-gone"')]);
    expect(problemsAfter((s) => (s.events.picnic!.backupOf = 'gone'))).toEqual([expect.stringContaining('backup of "gone"')]);
    expect(problemsAfter((s) => (s.stays.s1!.placeId = 'p-gone'))).toEqual([expect.stringContaining('place "p-gone"')]);
  });

  it('keeps a backup on its main event’s day, one level deep', () => {
    expect(problemsAfter((s) => (s.events.picnic!.date = '2030-05-03'))).toEqual([expect.stringContaining('the event it backs up is on 2030-05-02')]);
    expect(
      problemsAfter((s) => {
        s.events.extra = event('extra', { pos: 'e', backupOf: 'picnic' });
      }),
    ).toEqual([expect.stringContaining('itself a backup')]);
    expect(problemsAfter((s) => (s.events.picnic!.backupOf = 'picnic'))).toEqual([expect.stringContaining('backup of itself')]);
  });

  it('checks start and end times', () => {
    expect(problemsAfter((s) => (s.events.walk!.start = 1440))).toEqual([expect.stringContaining('outside 0–1439')]);
    expect(problemsAfter((s) => (s.events.walk!.start = -5))).toEqual([expect.stringContaining('outside 0–1439')]);
    expect(problemsAfter((s) => (s.events.lunch!.end = 750))).toEqual([expect.stringContaining('at or before it starts')]);
    expect(problemsAfter((s) => (s.events.lunch!.end = 600))).toEqual([expect.stringContaining('at or before it starts')]);
  });

  it('checks a flexible time: only true, and only with a start', () => {
    expect(problemsAfter((s) => (s.events.lunch!.flexible = true))).toEqual([]);
    expect(problemsAfter((s) => ((s.events.lunch as { flexible?: unknown }).flexible = false))).toEqual([expect.stringContaining('a fixed start leaves it out')]);
    expect(
      problemsAfter((s) => {
        const open = Object.values(s.events).find((e) => e.start === null)!;
        open.flexible = true;
      }),
    ).toEqual([expect.stringContaining('marked flexible but has no start')]);
  });

  it('checks transport to an event: exactly as tidyTransport would write it', () => {
    const broken: [string, (t: Transport) => void][] = [
      ['an unknown kind', (t) => (t.kind = 'bus' as never)],
      ['a route kind with no route', (t) => (t.route = null)],
      ['a broken route', (t) => (t.route!.legs = [])],
      ['a route on one typed by hand', (t) => (t.kind = 'own')],
      ['an end before its start', (t) => (t.end = 700)],
      ['an end without a start', (t) => (t.start = null)],
      ['a start after the night that follows the day', (t) => (t.start = 1800)],
      ['a time that is not a whole minute', (t) => (t.end = 745.5)],
      ['a rough length of 0', (t) => (t.estMin = 0)],
      ['a title too long', (t) => (t.title = 'x'.repeat(201))],
      ['a cost with no currency', (t) => (t.cost = { amount: 3, currency: '', perPerson: true })],
      ['an unknown booking status', (t) => (t.booking = { ...t.booking, status: 'maybe' as never })],
      ['no booking', (t) => delete (t as Partial<Transport>).booking],
      ['a field the model does not know', (t) => Object.assign(t, { toPlaceId: 'p-hotel' })],
    ];
    for (const [name, spoil] of broken) {
      expect(problemsAfter((s) => spoil(s.events.lunch!.inbound!)), name).toEqual([expect.stringContaining('event "p-cafe" (lunch) has transport to it that is not well-formed')]);
    }
    expect(problemsAfter((s) => (s.events.lunch!.inbound = 'Tram' as never))).toEqual([expect.stringContaining('not well-formed')]);
  });

  it("checks a day's transport to its stay the same way", () => {
    expect(problemsAfter((s) => (s.days['2030-05-02']!.outbound!.end = 30))).toEqual(['day 2030-05-02 has transport to its stay that is not well-formed']);
    expect(problemsAfter((s) => (s.days['2030-05-02']!.outbound!.kind = 'route'))).toEqual([expect.stringContaining('not well-formed')]);
    expect(problemsAfter((s) => delete s.days['2030-05-02']!.outbound)).toEqual([]);
  });

  it('does not allow transport to a backup', () => {
    expect(problemsAfter((s) => (s.events.picnic!.inbound = taxi()))).toEqual(['event "picnic" (picnic) is a backup but has transport to it']);
    expect(
      problemsAfter((s) => {
        s.events.picnic!.inbound = taxi();
        s.events.picnic!.inbound.estMin = -1;
      }),
    ).toEqual([expect.stringContaining('not well-formed'), expect.stringContaining('is a backup but has transport to it')]);
  });

  it('checks that order keys are valid', () => {
    expect(problemsAfter((s) => (s.events.lunch!.pos = 'c0'))).toEqual([expect.stringContaining('not a valid order key')]);
    expect(problemsAfter((s) => (s.events.lunch!.pos = 'C'))).toEqual([expect.stringContaining('not a valid order key')]);
  });

  it('allows events on one day to share an order key, as the app gives each part its own keys', () => {
    // A backup sharing its main's key.
    expect(problemsAfter((s) => (s.events.picnic!.pos = 'c'))).toEqual([]);
    // Two events in different parts of the day, each the first in its part.
    expect(
      problemsAfter((s) => {
        s.events.lunch!.pos = 'i';
        s.events.bar!.pos = 'i';
      }),
    ).toEqual([]);
    // The same two once parts are turned off, so they share the day's one group.
    expect(
      problemsAfter((s) => {
        s.trip.usesParts = false;
        s.events.lunch!.pos = 'i';
        s.events.bar!.pos = 'i';
      }),
    ).toEqual([]);
  });

  it('checks coordinates and the located flag', () => {
    expect(problemsAfter((s) => (s.places['p-cafe']!.lat = 91))).toEqual([expect.stringContaining('latitude 91')]);
    expect(problemsAfter((s) => (s.places['p-cafe']!.lng = -181))).toEqual([expect.stringContaining('longitude -181')]);
    expect(problemsAfter((s) => (s.places['p-cafe']!.lng = null))).toEqual(
      expect.arrayContaining([expect.stringContaining('only one of'), expect.stringContaining('no coordinates')]),
    );
    expect(problemsAfter((s) => (s.places['p-cafe']!.located = 'none'))).toEqual([expect.stringContaining('marked as not located')]);
    expect(problemsAfter((s) => (s.places['p-hotel']!.located = 'manual'))).toEqual([expect.stringContaining('no coordinates')]);
  });

  it('checks stays', () => {
    expect(problemsAfter((s) => (s.stays.s1!.nights = 0))).toEqual([expect.stringContaining('at least 1')]);
    expect(problemsAfter((s) => (s.stays.s1!.nights = 1.5))).toEqual([expect.stringContaining('at least 1')]);
    expect(problemsAfter((s) => (s.stays.s1!.checkIn = 'soon'))).toEqual([expect.stringContaining('not a real date')]);
  });

  it('checks parts and categories', () => {
    expect(
      problemsAfter((s) => {
        s.trip.parts.push({ id: 'sunset', name: 'Sunset', from: 960 });
      }),
    ).toEqual([expect.stringContaining('not sorted')]);
    expect(
      problemsAfter((s) => {
        s.trip.parts[2] = { ...s.trip.parts[2]!, id: 'evening' };
      }),
    ).toEqual([expect.stringContaining('"evening" is used twice')]);
    expect(
      problemsAfter((s) => {
        s.trip.categories.push({ id: 'meal', name: 'Food', paint: 'olive' });
      }),
    ).toEqual(['category id "meal" is used twice']);
  });

  it('allows a trip with no categories, and a block with none', () => {
    expect(problemsAfter((s) => (s.events.walk!.categoryId = null))).toEqual([]);
    expect(
      problemsAfter((s) => {
        s.trip.categories = [];
        for (const e of Object.values(s.events)) e.categoryId = null;
      }),
    ).toEqual([]);
  });

  it('still rejects a category that does not exist, also in a trip with none', () => {
    expect(problemsAfter((s) => (s.trip.categories = []))).toEqual([
      'event "p-cafe" (lunch) has category "meal", which does not exist',
      'event "picnic" (picnic) has category "meal", which does not exist',
      'event "p-cafe" (bar) has category "activity", which does not exist',
      'event "walk" (walk) has category "activity", which does not exist',
    ]);
  });

  it('names a block in a message the way the screens do: its place, else its words, else its category', () => {
    const spoil = (change: (s: TripState) => void) =>
      problemsAfter((s) => {
        change(s);
        s.events.lunch!.partId = 'nowhere';
      });
    // Its place.
    expect(spoil(() => {})).toEqual(['event "p-cafe" (lunch) is under part "nowhere", which does not exist']);
    // Its words, with no place.
    expect(spoil((s) => Object.assign(s.events.lunch!, { placeId: null, title: 'Lunch' }))).toEqual(['event "Lunch" (lunch) is under part "nowhere", which does not exist']);
    // Its category, with neither.
    expect(spoil((s) => Object.assign(s.events.lunch!, { placeId: null, title: '' }))[0]).toMatch(/^event "\w+" \(lunch\) is under part/);
    // Nothing to call it by: its key alone, not twice.
    expect(spoil((s) => Object.assign(s.events.lunch!, { placeId: null, title: '', categoryId: null }))).toEqual(['event lunch is under part "nowhere", which does not exist']);
  });

  it('flags records stored under the wrong id', () => {
    expect(
      problemsAfter((s) => {
        s.places['p-hotel']!.id = 'p-other';
      }),
    ).toEqual([expect.stringContaining('stored under p-hotel')]);
  });
});
