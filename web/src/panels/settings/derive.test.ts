import { describe, expect, it } from 'vitest';
import { DEFAULT_CATEGORIES, DEFAULT_PARTS, NO_BOOKING } from '@shared';
import type { Stay, TripEvent, TripState } from '@shared';
import {
  bookingsToMake,
  checkOutOf,
  eventsInCategory,
  eventsUnderPart,
  nightsOf,
  outsideDates,
  placeUses,
  plural,
  stayOverlaps,
  staysOnNight,
} from './derive.ts';

function ev(id: string, over: Partial<TripEvent> = {}): TripEvent {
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
    booking: NO_BOOKING,
    url: '',
    notes: '',
    ...over,
  };
}

function stay(id: string, checkIn: string, nights: number, over: Partial<Stay> = {}): Stay {
  return { id, name: id, placeId: null, checkIn, nights, cost: null, url: '', notes: '', ...over };
}

function state(events: TripEvent[], stays: Stay[] = []): TripState {
  return {
    trip: {
      id: 't',
      name: 'Trip',
      tz: 'Asia/Tokyo',
      startDate: '2030-05-01',
      endDate: '2030-05-05',
      currency: 'USD',
      usesParts: true,
      parts: DEFAULT_PARTS,
      categories: DEFAULT_CATEGORIES,
    },
    days: {},
    events: Object.fromEntries(events.map((e) => [e.id, e])),
    places: {},
    stays: Object.fromEntries(stays.map((s) => [s.id, s])),
  };
}

describe('stays', () => {
  it('lists nights and the check-out day', () => {
    const s = stay('a', '2030-04-30', 3);
    expect(nightsOf(s)).toEqual(['2030-04-30', '2030-05-01', '2030-05-02']);
    expect(checkOutOf(s)).toBe('2030-05-03');
  });

  it('finds the stays of a night, not of the check-out morning', () => {
    const st = state([], [stay('a', '2030-05-01', 2), stay('b', '2030-05-03', 1)]);
    expect(staysOnNight(st, '2030-05-02').map((s) => s.id)).toEqual(['a']);
    expect(staysOnNight(st, '2030-05-03').map((s) => s.id)).toEqual(['b']);
    expect(staysOnNight(st, '2030-05-04')).toEqual([]);
  });

  it('finds overlapping nights', () => {
    const a = stay('a', '2030-05-01', 3);
    const st = state([], [a, stay('b', '2030-05-03', 2), stay('c', '2030-05-04', 1)]);
    expect(stayOverlaps(st, a)).toEqual([{ stay: st.stays.b, nights: ['2030-05-03'] }]);
  });
});

describe('outsideDates', () => {
  it('counts events and stays that would fall outside', () => {
    const st = state([ev('e1', { date: '2030-05-01' }), ev('e2', { date: '2030-05-05' }), ev('e3', { date: '2030-05-04' })], [
      stay('a', '2030-05-01', 2),
      stay('b', '2030-05-04', 2),
    ]);
    expect(outsideDates(st, '2030-05-01', '2030-05-05')).toEqual({ events: 0, stays: 0 });
    expect(outsideDates(st, '2030-05-01', '2030-05-03')).toEqual({ events: 2, stays: 1 });
    expect(outsideDates(st, '2030-05-02', '2030-05-05')).toEqual({ events: 1, stays: 1 });
  });
});

describe('counts', () => {
  const st = state([
    ev('a', { partId: 'morning' }),
    ev('b', { partId: 'morning', start: 600 }),
    ev('c', { partId: 'evening', categoryId: 'meal', booking: { ...NO_BOOKING, status: 'needed' } }),
    ev('d', { categoryId: 'meal', booking: { ...NO_BOOKING, status: 'booked' } }),
    ev('e', { booking: { ...NO_BOOKING, status: 'opens' } }),
    ev('f', { backupOf: 'e', booking: { ...NO_BOOKING, status: 'needed' } }),
  ]);

  it('counts only untimed events under a part', () => {
    expect(eventsUnderPart(st, 'morning')).toBe(1);
    expect(eventsUnderPart(st, 'night')).toBe(0);
  });

  it('counts events in a category', () => {
    expect(eventsInCategory(st, 'meal')).toBe(2);
  });

  it('counts bookings still to make, leaving out backups', () => {
    expect(bookingsToMake(st, '2030-05-02')).toBe(2);
    expect(bookingsToMake(st, '2030-05-03')).toBe(0);
  });
});

describe('placeUses', () => {
  it('lists events in date and time order, and stays', () => {
    const st = state(
      [
        ev('late', { date: '2030-05-03', placeId: 'p' }),
        ev('noon', { date: '2030-05-02', start: 720, placeId: 'p' }),
        ev('open', { date: '2030-05-02', placeId: 'p' }),
        ev('other', { placeId: 'q' }),
      ],
      [stay('s', '2030-05-01', 1, { placeId: 'p' })],
    );
    const uses = placeUses(st, 'p');
    expect(uses.events.map((e) => e.id)).toEqual(['noon', 'open', 'late']);
    expect(uses.stays.map((s) => s.id)).toEqual(['s']);
  });
});

describe('plural', () => {
  it('says one or many', () => {
    expect(plural(1, 'event')).toBe('1 event');
    expect(plural(0, 'event')).toBe('0 events');
    expect(plural(2, 'stay')).toBe('2 stays');
  });
});
