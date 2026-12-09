import { describe, expect, it } from 'vitest';
import { NIGHT_END, ownTransport, tidyTransport, transportEnd, transportLength } from '../src/transport.ts';
import { NO_BOOKING } from '../src/types.ts';
import type { Transport } from '../src/types.ts';
import { validateState } from '../src/validate.ts';
import { DAY, ev, route, stateWith, transport } from './helpers.ts';

const A = { lat: 35, lng: 139 };
const B = { lat: 35.1, lng: 139.1 };
const FIELDS = ['kind', 'title', 'start', 'end', 'estMin', 'route', 'cost', 'booking', 'notes'];

/** tidyTransport of an 'own' transport with these fields laid over it. */
const tidyOwn = (over: Record<string, unknown>) => tidyTransport({ ...transport(), ...over });

describe('tidyTransport', () => {
  it('keeps a well-formed transport of either kind exactly as it is', () => {
    const own = transport({
      title: 'Taxi',
      start: 600,
      end: 630,
      estMin: 30,
      cost: { amount: 2400, currency: 'JPY', perPerson: false },
      booking: { status: 'booked', dueAt: '2030-04-01T00:00:00Z', ref: 'AB12', party: 2, note: 'Pick-up at the door' },
      notes: 'Card accepted',
    });
    expect(tidyTransport(own)).toEqual(own);
    const ride = transport({ route: route(A, B), start: 595, end: 630 });
    expect(ride.kind).toBe('route');
    expect(tidyTransport(ride)).toEqual(ride);
    // Field for field and in the same order, which is what the checker compares.
    expect(JSON.stringify(tidyTransport(own))).toBe(JSON.stringify(own));
    expect(JSON.stringify(tidyTransport(ride))).toBe(JSON.stringify(ride));
  });

  it.each([
    ['nothing', null],
    ['undefined', undefined],
    ['a string', 'own'],
    ['a number', 42],
    ['a list', [transport()]],
    ['an empty object', {}],
    ['no kind', { ...transport(), kind: undefined }],
    ['an unknown kind', { ...transport(), kind: 'bus' }],
    ['a kind in the wrong case', { ...transport(), kind: 'Own' }],
    ['a route kind with no route', { ...transport(), kind: 'route' }],
    ['a route kind with a route that is not one', { ...transport(), kind: 'route', route: { ...route(A, B), legs: [] } }],
    ['a route kind with a string for a route', { ...transport(), kind: 'route', route: 'Loop Line' }],
  ])('refuses %s', (_name, value) => {
    expect(tidyTransport(value)).toBeNull();
  });

  it('drops a route from a transport typed by hand', () => {
    const t = tidyTransport({ ...transport({ title: 'Taxi' }), route: route(A, B) });
    expect(t).toEqual(transport({ title: 'Taxi' }));
    expect(t?.route).toBeNull();
  });

  it('tidies the route it keeps', () => {
    const r = route(A, B);
    const messy = { ...r, extra: 1, legs: r.legs.map((l) => ({ ...l, color: l.color?.toUpperCase() ?? null, extra: 2 })) };
    expect(tidyTransport({ ...transport({ route: r }), route: messy })?.route).toEqual(r);
  });

  it.each([
    [{ start: 600, end: 630 }, { start: 600, end: 630 }],
    [{ start: 600 }, { start: 600, end: null }],
    [{ start: 0, end: 1 }, { start: 0, end: 1 }],
    // An end only with a start.
    [{ end: 630 }, { start: null, end: null }],
    // An end after the start.
    [{ start: 600, end: 600 }, { start: 600, end: null }],
    [{ start: 600, end: 590 }, { start: 600, end: null }],
    // Past midnight, up to three days.
    [{ start: 1380, end: 1530 }, { start: 1380, end: 1530 }],
    [{ start: 1439, end: 4320 }, { start: 1439, end: 4320 }],
    [{ start: 600, end: 4321 }, { start: 600, end: null }],
    // A start inside the day, or in the night after it until six in the morning (the way back from a late stop).
    [{ start: 1440, end: 1500 }, { start: 1440, end: 1500 }],
    [{ start: NIGHT_END - 1, end: NIGHT_END + 20 }, { start: NIGHT_END - 1, end: NIGHT_END + 20 }],
    [{ start: NIGHT_END, end: NIGHT_END + 20 }, { start: null, end: null }],
    [{ start: -1, end: 30 }, { start: null, end: null }],
    [{ start: 600, end: -5 }, { start: 600, end: null }],
    // Whole minutes, rounded before the end is compared with the start (the range is checked first).
    [{ start: 600.4, end: 630.6 }, { start: 600, end: 631 }],
    [{ start: 1438.6 }, { start: 1439, end: null }],
    [{ start: NIGHT_END - 1.4 }, { start: NIGHT_END - 1, end: null }],
    [{ start: NIGHT_END - 0.6 }, { start: NIGHT_END - 1, end: null }],
    [{ start: NIGHT_END - 0.4 }, { start: null, end: null }],
    [{ start: 600, end: 600.4 }, { start: 600, end: null }],
    // Not numbers.
    [{ start: '600', end: 630 }, { start: null, end: null }],
    [{ start: 600, end: '630' }, { start: 600, end: null }],
    [{ start: Number.NaN }, { start: null, end: null }],
    [{ start: 600, end: Number.POSITIVE_INFINITY }, { start: 600, end: null }],
  ])('turns times %j into %j', (times, want) => {
    expect(tidyOwn({ start: null, end: null, ...times })).toMatchObject(want);
  });

  it.each([
    [90, 90],
    [89.6, 90],
    [0, null],
    [-5, null],
    ['90', null],
    [Number.NaN, null],
    [Number.POSITIVE_INFINITY, null],
    [null, null],
    [undefined, null],
  ])('turns a rough length of %j into %j', (estMin, want) => {
    expect(tidyOwn({ estMin })?.estMin).toBe(want);
  });

  it('keeps a rough length without clock times, and alongside them', () => {
    expect(tidyOwn({ estMin: 45 })).toMatchObject({ start: null, end: null, estMin: 45 });
    expect(tidyOwn({ start: 600, end: 700, estMin: 45 })).toMatchObject({ start: 600, end: 700, estMin: 45 });
  });

  it('never gives a rough length of 0 minutes', () => {
    const once = tidyOwn({ estMin: 0.4 });
    expect(once?.estMin).not.toBe(0);
    expect(tidyTransport(once)).toEqual(once);
  });

  it('clips the title and notes, and takes anything else for empty', () => {
    expect(tidyOwn({ title: 'x'.repeat(300) })?.title).toHaveLength(200);
    expect(tidyOwn({ notes: 'x'.repeat(6000) })?.notes).toHaveLength(5000);
    expect(tidyOwn({ title: 'x'.repeat(200), notes: 'y'.repeat(5000) })).toMatchObject({ title: 'x'.repeat(200), notes: 'y'.repeat(5000) });
    // Not trimmed: it is the person's own words.
    expect(tidyOwn({ title: '  Taxi ' })?.title).toBe('  Taxi ');
    expect(tidyOwn({ title: 7, notes: null })).toMatchObject({ title: '', notes: '' });
    expect(tidyTransport({ kind: 'own' })).toEqual(transport());
  });

  it.each([
    [{ amount: 2400, currency: 'JPY', perPerson: true }, { amount: 2400, currency: 'JPY', perPerson: true }],
    [{ amount: 12.5, currency: 'EUR', perPerson: false }, { amount: 12.5, currency: 'EUR', perPerson: false }],
    [{ amount: 0, currency: 'USD' }, { amount: 0, currency: 'USD', perPerson: false }],
    [{ amount: 10, currency: 'USD', perPerson: 'yes' }, { amount: 10, currency: 'USD', perPerson: false }],
    [{ amount: 10, currency: 'USD', perPerson: true, extra: 1 }, { amount: 10, currency: 'USD', perPerson: true }],
    [{ amount: 10, currency: '' }, null],
    [{ amount: 10 }, null],
    [{ amount: '10', currency: 'USD' }, null],
    [{ amount: Number.NaN, currency: 'USD' }, null],
    ['free', null],
    [null, null],
  ])('turns a cost of %j into %j', (cost, want) => {
    expect(tidyOwn({ cost })?.cost).toEqual(want);
  });

  it('fills in a booking field by field, and takes anything else for no booking', () => {
    const full = { status: 'needed', dueAt: '2030-04-01T00:00:00Z', ref: 'R1', party: 4, note: 'Window seats' };
    expect(tidyOwn({ booking: full })?.booking).toEqual(full);
    expect(tidyOwn({ booking: { ...full, extra: 1 } })?.booking).toEqual(full);
    expect(tidyOwn({ booking: { status: 'opens' } })?.booking).toEqual({ ...NO_BOOKING, status: 'opens' });
    expect(tidyOwn({ booking: { ...full, status: 'maybe' } })?.booking).toEqual({ ...full, status: 'none' });
    expect(tidyOwn({ booking: { status: 'booked', dueAt: 5, ref: 7, party: Number.NaN, note: false } })?.booking).toEqual({ ...NO_BOOKING, status: 'booked' });
    expect(tidyOwn({ booking: { status: 'booked', party: '2' } })?.booking.party).toBeNull();
    expect(tidyOwn({ booking: 'booked' })?.booking).toEqual(NO_BOOKING);
    expect(tidyOwn({ booking: undefined })?.booking).toEqual(NO_BOOKING);
  });

  it('keeps only the fields the model knows, in its own order', () => {
    const t = tidyTransport({ notes: 'n', extra: 1, to: 'p2', toPlaceId: 'p2', id: 'x', title: 'Taxi', kind: 'own' });
    expect(Object.keys(t!)).toEqual(FIELDS);
    expect(t).toEqual(transport({ title: 'Taxi', notes: 'n' }));
  });

  it('gives back what it is given when that is already tidy', () => {
    const samples: unknown[] = [
      { kind: 'own', title: '  Bus ', start: 1439.4, end: 9999, estMin: 89.6, cost: { amount: 5, currency: 'USD' }, booking: { status: 'x' } },
      { kind: 'route', route: { ...route(A, B), extra: 1 }, start: 595, end: 630 },
      { kind: 'own', route: route(A, B), start: 600, end: 500 },
    ];
    for (const sample of samples) {
      const once = tidyTransport(sample);
      expect(once).not.toBeNull();
      expect(tidyTransport(once)).toEqual(once);
    }
  });
});

describe('transportEnd', () => {
  it('arrives at its end, or after its rough length, and only with a start', () => {
    expect(transportEnd(transport({ start: 600, end: 690 }))).toBe(690);
    expect(transportEnd(transport({ start: 600, end: 690, estMin: 30 }))).toBe(690);
    expect(transportEnd(transport({ start: 600, estMin: 30 }))).toBe(630);
    expect(transportEnd(transport({ start: 1400, estMin: 90 }))).toBe(1490);
    expect(transportEnd(transport({ start: 600 }))).toBeNull();
    expect(transportEnd(transport({ estMin: 30 }))).toBeNull();
    expect(transportEnd(transport())).toBeNull();
  });
});

describe('transportLength', () => {
  it('takes as long as its times say, or else its rough length', () => {
    expect(transportLength(transport({ start: 600, end: 690 }))).toBe(90);
    expect(transportLength(transport({ start: 600, end: 690, estMin: 30 }))).toBe(90);
    expect(transportLength(transport({ start: 600, estMin: 30 }))).toBe(30);
    expect(transportLength(transport({ estMin: 30 }))).toBe(30);
    expect(transportLength(transport({ start: 600 }))).toBeNull();
    expect(transportLength(transport())).toBeNull();
  });
});

describe('ownTransport', () => {
  it('is a transport typed by hand with nothing filled in but its title', () => {
    const taxi: Transport = ownTransport('Taxi');
    expect(taxi).toEqual(transport({ title: 'Taxi' }));
    expect(JSON.stringify(tidyTransport(taxi))).toBe(JSON.stringify(taxi));
    expect(validateState(stateWith([ev('a', { date: DAY, inbound: taxi })]))).toEqual([]);
  });

  it('gives a new object each time', () => {
    expect(ownTransport('Taxi')).not.toBe(ownTransport('Taxi'));
  });
});
