import { describe, expect, it } from 'vitest';
import { checkOps, checkState, isSafeId } from '../src/checkOp.ts';
import { applyOp, applyOps } from '../src/ops.ts';
import type { Op } from '../src/ops.ts';
import { revertOps } from '../src/revert.ts';
import { MAX_BATCH_OPS } from '../src/sync.ts';
import type { TripState } from '../src/types.ts';
import { validateState } from '../src/validate.ts';
import { newId } from '../src/id.ts';
import { DAY, day, emptyState, ev, place, route, stay, transport } from './helpers.ts';

/** What a value looks like after a trip over the wire. */
const wire = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** A made-up trip with something of every kind: timed, flexible and part-of-day events, a backup, transport both ways, costs, bookings, stays. */
function sampleTrip(): TripState {
  const s = emptyState({ id: 'tr-sample', name: 'Sample trip', startDate: '2030-05-01', endDate: '2030-05-05' });
  const harbour = place('pl-harbour', 35.1, 139.1);
  const museum = place('pl-museum', 35.12, 139.15);
  const noodle = { ...place('pl-noodle'), name: 'Noodle bar', notes: 'Cash only' };
  const inn = { ...place('pl-inn', 35.11, 139.12), url: 'https://example.com/inn' };
  for (const p of [harbour, museum, noodle, inn]) s.places[p.id] = p;
  const events = [
    ev('ev-harbour', { start: 540, end: 600, placeId: harbour.id, pos: 'c' }),
    ev('ev-museum', {
      start: 660,
      end: 780,
      flexible: true,
      placeId: museum.id,
      pos: 'i',
      cost: { amount: 1200, currency: 'JPY', perPerson: true },
      booking: { status: 'needed', dueAt: '2030-04-20T12:00:00.000Z', ref: '', party: 2, note: 'Ask for the guided tour' },
      inbound: transport({ start: 600, end: 630, route: route(harbour, museum) }),
    }),
    ev('ev-lunch', { title: 'Lunch', categoryId: 'meal', partId: 'midday', estMin: 45, pos: 'm', placeId: noodle.id, inbound: transport({ title: 'Taxi', estMin: 15, cost: { amount: 2000, currency: 'JPY', perPerson: false } }) }),
    ev('ev-lunch-alt', { title: 'Picnic', categoryId: 'meal', pos: 'n', backupOf: 'ev-lunch' }),
    ev('ev-walk', { title: 'Evening walk', categoryId: null, partId: 'evening', pos: 'u', url: 'https://example.com/walk', notes: 'Bring a torch' }),
  ];
  for (const e of events) s.events[e.id] = e;
  s.stays['stay-inn'] = stay('stay-inn', { name: 'Seaside Inn', placeId: inn.id, nights: 2, cost: { amount: 15000, currency: 'JPY', perPerson: false } });
  s.days[DAY] = day({ label: 'Harbour day', notes: 'Early start', outbound: transport({ title: 'Bus', start: 1200, end: 1230 }) });
  s.days['2030-05-03'] = day({ label: 'Rest' }, '2030-05-03');
  return s;
}

function expectOk(ops: Op[]): void {
  const result = checkOps(wire(ops));
  expect(result.ok ? 'ok' : result.error).toBe('ok');
}

function expectBad(ops: unknown, match?: RegExp): string {
  const result = checkOps(ops);
  expect(result.ok).toBe(false);
  const error = result.ok ? '' : result.error;
  if (match) expect(error).toMatch(match);
  return error;
}

/** A single op that fails, with the reason matching. */
function bad(op: unknown, match?: RegExp): string {
  return expectBad([op], match);
}

describe('checkState', () => {
  it('passes a sound trip of every kind of thing, before and after a trip over the wire', () => {
    const s = sampleTrip();
    expect(validateState(s)).toEqual([]);
    expect(checkState(s)).toEqual({ ok: true, state: s });
    expect(checkState(wire(s)).ok).toBe(true);
  });

  it('refuses what is not a trip', () => {
    for (const raw of [null, 'trip', [], 7, { trip: emptyState().trip }]) expect(checkState(raw).ok).toBe(false);
  });

  it('refuses unknown fields anywhere', () => {
    const s = wire(sampleTrip()) as unknown as Record<string, any>;
    expect(checkState({ ...s, extra: 1 }).ok).toBe(false);
    expect(checkState({ ...s, trip: { ...s.trip, owner: 'x' } }).ok).toBe(false);
    const withTitleLocal = wire(s);
    withTitleLocal.events['ev-harbour'].titleLocal = 'x';
    const result = checkState(withTitleLocal);
    expect(result.ok ? '' : result.error).toMatch(/events\["ev-harbour"\] has an unknown field "titleLocal"/);
    const withLegExtra = wire(s);
    withLegExtra.events['ev-museum'].inbound.route.legs[0].headsign = 'Harbour';
    expect(checkState(withLegExtra).ok).toBe(false);
  });

  it('refuses keys that are not ids or dates, the prototype names among them', () => {
    const s = wire(sampleTrip());
    const json = JSON.stringify(s).replace('"events":{', '"events":{"__proto__":' + JSON.stringify(s.events['ev-harbour']) + ',');
    const parsed = JSON.parse(json);
    expect(Object.keys(parsed.events)).toContain('__proto__');
    expect(checkState(parsed).ok).toBe(false);
    expect(checkState({ ...s, places: { ...s.places, 'not an id': place('not an id') } }).ok).toBe(false);
    expect(checkState({ ...s, days: { ...s.days, tomorrow: day({ label: 'x' }, 'tomorrow') } }).ok).toBe(false);
  });

  it('refuses wrong types', () => {
    const base = wire(sampleTrip());
    const cases: ((s: any) => void)[] = [
      (s) => (s.trip.usesParts = 'yes'),
      (s) => (s.trip.parts[0].from = '06:00'),
      (s) => (s.trip.categories[0].paint = 'pink'),
      (s) => (s.events['ev-harbour'].start = '540'),
      (s) => (s.events['ev-harbour'].flexible = false),
      (s) => (s.events['ev-harbour'].booking = null),
      (s) => (s.events['ev-museum'].inbound.kind = 'car'),
      (s) => (s.events['ev-museum'].inbound.booking.status = 'maybe'),
      (s) => (s.events['ev-museum'].inbound.route.legs[1].mode = 'rocket'),
      (s) => (s.events['ev-museum'].cost.amount = '1200'),
      (s) => (s.places['pl-harbour'].lat = '35.1'),
      (s) => (s.places['pl-harbour'].located = 'gps'),
      (s) => (s.stays['stay-inn'].nights = '2'),
      (s) => (s.stays['stay-inn'].checkIn = '1 May'),
      (s) => delete s.stays['stay-inn'].notes,
      (s) => (s.days[DAY].notes = 'x'.repeat(20_001)),
    ];
    for (const change of cases) {
      const s = structuredClone(base);
      change(s);
      expect(checkState(s).ok, String(change)).toBe(false);
    }
  });
});

describe('checkOps: what the app sends', () => {
  const s = sampleTrip();
  const museum = s.events['ev-museum']!;
  const harbour = s.places['pl-harbour']!;
  const museumPlace = s.places['pl-museum']!;

  it('passes a put of everything in a trip, and the settings', () => {
    const ops: Op[] = [
      { t: 'trip.patch', patch: { name: s.trip.name, tz: s.trip.tz, startDate: s.trip.startDate, endDate: s.trip.endDate, currency: s.trip.currency, usesParts: s.trip.usesParts } },
      { t: 'parts.set', parts: s.trip.parts },
      { t: 'categories.set', categories: s.trip.categories },
      ...Object.values(s.places).map((place): Op => ({ t: 'place.put', place })),
      ...Object.values(s.stays).map((stay): Op => ({ t: 'stay.put', stay })),
      ...Object.values(s.events).map((event): Op => ({ t: 'event.put', event })),
      ...Object.values(s.days).map((d): Op => ({ t: 'day.patch', date: d.date, patch: { label: d.label, notes: d.notes, ...(d.outbound ? { outbound: d.outbound } : {}) } })),
    ];
    expectOk(ops);
    // And they build the same trip again from an empty one.
    const rebuilt = applyOps(emptyState({ id: s.trip.id, name: 'x' }), wire(ops));
    expect(validateState(rebuilt)).toEqual([]);
  });

  it('passes the patches the screens make', () => {
    const { id: _id, ...whole } = museum;
    const ops: Op[] = [
      // setWhen and moveToTime send the whole event but its id.
      { t: 'event.patch', id: museum.id, patch: whole },
      { t: 'event.patch', id: museum.id, patch: { start: 700, end: 760, pos: 'k' } },
      { t: 'event.patch', id: museum.id, patch: { flexible: false } },
      { t: 'event.patch', id: museum.id, patch: { flexible: true } },
      { t: 'event.patch', id: museum.id, patch: { date: '2030-05-03', partId: null, pos: 'i', backupOf: null, start: null, end: null, estMin: 60 } },
      { t: 'event.patch', id: museum.id, patch: { booking: { ...museum.booking, status: 'booked', ref: 'ABC123' } } },
      { t: 'event.patch', id: museum.id, patch: { inbound: null } },
      { t: 'event.patch', id: museum.id, patch: { inbound: transport({ kind: 'route', route: route(harbour, museumPlace), start: 600, end: 630 }) } },
      { t: 'event.patch', id: museum.id, patch: { cost: null, placeId: null, categoryId: null, title: 'Museum', url: '', notes: 'Closed Mondays' } },
      { t: 'day.patch', date: DAY, patch: { outbound: null } },
      { t: 'day.patch', date: DAY, patch: { label: 'Harbour and museum' } },
      { t: 'place.patch', id: harbour.id, patch: { lat: 35.2, lng: 139.2, located: 'manual' } },
      { t: 'place.patch', id: harbour.id, patch: { name: 'Old harbour', nameLocal: '旧港', address: '1 Quay St', url: 'https://example.com', notes: '' } },
      { t: 'stay.patch', id: 'stay-inn', patch: { nights: 3, checkIn: '2030-05-02', placeId: null } },
      { t: 'trip.patch', patch: { currency: 'EUR' } },
      { t: 'event.promote', id: 'ev-lunch-alt' },
      { t: 'event.delete', id: 'ev-walk' },
      { t: 'place.delete', id: 'pl-noodle' },
      { t: 'stay.delete', id: 'stay-inn' },
      { t: 'event.put', event: { ...ev(newId('ev')), date: DAY } },
      { t: 'place.put', place: { ...place(newId('pl'), 35.3, 139.3), located: 'search' } },
      { t: 'stay.put', stay: stay(newId('stay')) },
      { t: 'categories.set', categories: [...s.trip.categories, { id: newId('cat'), name: 'Shopping', paint: 'olive' }] },
      { t: 'parts.set', parts: [] },
    ];
    expectOk(ops);
  });

  it('passes what revertOps writes, for every kind of change', () => {
    const empty = emptyState({ id: s.trip.id, name: s.trip.name });
    const changes: [TripState, TripState][] = [
      [s, empty],
      [empty, s],
      [s, applyOp(s, { t: 'event.patch', id: 'ev-harbour', patch: { flexible: true } })],
      [s, applyOp(s, { t: 'event.patch', id: 'ev-museum', patch: { flexible: false, inbound: null } })],
      [s, applyOp(s, { t: 'event.patch', id: 'ev-harbour', patch: { inbound: transport({ title: 'Walk', estMin: 10 }) } })],
      [s, applyOp(s, { t: 'day.patch', date: DAY, patch: { outbound: null, label: '' } })],
      [s, applyOp(s, { t: 'event.promote', id: 'ev-lunch-alt' })],
      [s, applyOp(s, { t: 'event.delete', id: 'ev-lunch' })],
      [s, applyOp(s, { t: 'place.delete', id: 'pl-harbour' })],
      [s, applyOp(s, { t: 'trip.patch', patch: { name: 'Renamed', endDate: '2030-05-09', usesParts: false } })],
      [s, applyOp(s, { t: 'categories.set', categories: [] })],
    ];
    for (const [before, after] of changes) {
      const ops = revertOps(before, after);
      expect(ops.length).toBeGreaterThan(0);
      expectOk(ops);
    }
  });
});

describe('checkOps: what it refuses', () => {
  const good = (): Record<string, any> => wire({ t: 'event.put', event: sampleTrip().events['ev-museum'] });

  it('refuses a batch that is not a list, is empty or is too long', () => {
    expectBad(null, /should be a list/);
    expectBad({ t: 'event.delete', id: 'a' }, /should be a list/);
    expectBad([], /empty/);
    expectBad(Array.from({ length: MAX_BATCH_OPS + 1 }, () => ({ t: 'event.delete', id: 'a' })), /more than/);
    expectOk(Array.from({ length: MAX_BATCH_OPS }, () => ({ t: 'event.delete', id: 'a' })));
  });

  it('refuses unknown ops, prototype names among them', () => {
    for (const t of ['event.move', 'constructor', '__proto__', 'toString', 'hasOwnProperty', '', 7, null]) bad({ t, id: 'a' }, /\.t is not a known op/);
    bad(null, /should be an object/);
    bad(['event.delete', 'a'], /should be an object/);
    bad({ id: 'a' }, /\.t is not a known op/);
  });

  it('refuses unknown and missing fields', () => {
    bad({ t: 'event.delete', id: 'a', extra: true }, /unknown field "extra"/);
    bad({ t: 'event.delete' }, /ops\[0\]\.id is missing/);
    bad({ t: 'event.patch', id: 'a', patch: { id: 'b' } }, /unknown field "id"/);
    bad({ t: 'event.patch', id: 'a', patch: { titleLocal: 'x' } }, /unknown field "titleLocal"/);
    bad({ t: 'event.patch', id: 'a', patch: { constructor: 'x' } }, /unknown field "constructor"/);
    bad(JSON.parse('{"t":"event.patch","id":"a","patch":{"__proto__":{"start":1}}}'), /unknown field "__proto__"/);
    bad({ t: 'trip.patch', patch: { id: 'other' } }, /unknown field "id"/);
    bad({ t: 'trip.patch', patch: { parts: [] } }, /unknown field "parts"/);
    bad({ t: 'place.patch', id: 'a', patch: { located: 'manual', id: 'b' } }, /unknown field "id"/);
    const e = good();
    delete e.event.booking;
    bad(e, /ops\[0\]\.event\.booking is missing/);
    const extra = good();
    extra.event.inbound.route.legs[0].headsign = 'x';
    bad(extra, /legs\[0\] has an unknown field "headsign"/);
  });

  it('refuses ids that are not safe', () => {
    for (const id of ['__proto__', 'constructor', 'prototype', 'toString', 'valueOf', '', 'a b', 'a/b', 'a.b', '<b>', 'é', 'x'.repeat(101), 7, null]) {
      expect(isSafeId(id), String(id)).toBe(false);
      bad({ t: 'event.delete', id }, /id is not a valid id/);
    }
    for (const id of ['ev0123456789abcdef', 'pl-tokyo-station', 'ev-j11-lunch-from-2', 'morning', 'tr-e2e-kyoto', 'A_b-9', 'x'.repeat(100)]) expect(isSafeId(id), id).toBe(true);
    const e = good();
    e.event.placeId = 'hasOwnProperty';
    bad(e, /placeId is not a valid id/);
    bad({ t: 'categories.set', categories: [{ id: '__proto__', name: 'x', paint: 'blue' }] }, /not a valid id/);
  });

  it('refuses wrong types', () => {
    bad({ t: 'event.patch', id: 'a', patch: { start: '10:00' } }, /start should be a number/);
    bad({ t: 'event.patch', id: 'a', patch: { start: Number.NaN } }, /start should be a number/);
    bad({ t: 'event.patch', id: 'a', patch: { start: Infinity } }, /should be a number/);
    bad({ t: 'event.patch', id: 'a', patch: { start: 1e9 } }, /between/);
    bad({ t: 'event.patch', id: 'a', patch: { flexible: 'yes' } }, /flexible should be true or false/);
    bad({ t: 'event.patch', id: 'a', patch: { inbound: { kind: 'own' } } }, /inbound\.title is missing/);
    bad({ t: 'event.patch', id: 'a', patch: { booking: { status: 'maybe', dueAt: null, ref: '', party: null, note: '' } } }, /status should be one of/);
    bad({ t: 'event.patch', id: 'a', patch: { date: '2030-5-1' } }, /should be a date/);
    bad({ t: 'event.patch', id: 'a', patch: { date: new Date() } }, /should be a date/);
    bad({ t: 'event.patch', id: 'a', patch: [] }, /patch should be an object/);
    bad({ t: 'event.patch', id: 'a', patch: new (class Patch {})() }, /patch should be an object/);
    bad({ t: 'trip.patch', patch: { usesParts: 1 } }, /usesParts should be true or false/);
    bad({ t: 'place.patch', id: 'a', patch: { lat: '35' } }, /lat should be a number/);
    bad({ t: 'stay.patch', id: 'a', patch: { nights: '2' } }, /nights should be a number/);
    bad({ t: 'day.patch', date: '__proto__', patch: {} }, /date should be a date/);
    bad({ t: 'categories.set', categories: [{ id: 'c', name: 'x', paint: 'pink' }] }, /paint should be one of/);
    bad({ t: 'parts.set', parts: {} }, /parts should be a list/);
    const putFlexibleFalse = good();
    putFlexibleFalse.event.flexible = false;
    bad(putFlexibleFalse, /flexible should be true or left out/);
  });

  it('refuses text that is too long', () => {
    bad({ t: 'event.patch', id: 'a', patch: { notes: 'x'.repeat(20_001) } }, /notes is longer than 20000/);
    expectOk([{ t: 'event.patch', id: 'a', patch: { notes: 'x'.repeat(20_000) } }]);
    bad({ t: 'event.patch', id: 'a', patch: { title: 'x'.repeat(2001) } }, /title is longer/);
    bad({ t: 'place.patch', id: 'a', patch: { url: 'x'.repeat(8001) } }, /url is longer/);
    bad({ t: 'trip.patch', patch: { tz: 'x'.repeat(101) } }, /tz is longer/);
  });

  it('only checks shape, and leaves the rest to applyOp and validateState', () => {
    // A stale id and a time outside the day are well-formed: the reducer deals with them.
    expectOk([{ t: 'event.patch', id: 'gone', patch: { start: 2000 } }]);
    expectOk([{ t: 'stay.patch', id: 'a', patch: { nights: 0 } }]);
  });
});
