import { describe, expect, it } from 'vitest';
import { applyOp, applyOps } from '../src/ops.ts';
import type { Op } from '../src/ops.ts';
import { revertOps } from '../src/revert.ts';
import type { TripState } from '../src/types.ts';
import { DAY, day, ev, place, route, stateWith, stay, transport } from './helpers.ts';

/** Applies `op`, then `later`, then takes `op` back. */
function takeBack(start: TripState, op: Op, later: Op[] = []): TripState {
  const after = applyOp(start, op);
  return applyOps(applyOps(after, later), revertOps(start, after));
}

describe('revertOps', () => {
  it('is empty when nothing changed', () => {
    const s = stateWith([ev('a')]);
    expect(revertOps(s, s)).toEqual([]);
    expect(revertOps(s, applyOp(s, { t: 'event.delete', id: 'gone' }))).toEqual([]);
  });

  it('brings a deleted event back and keeps an edit made to another event since', () => {
    const start = stateWith([ev('a', { title: 'Shop' }), ev('b', { title: 'Castle' })]);
    const s = takeBack(start, { t: 'event.delete', id: 'a' }, [{ t: 'event.patch', id: 'b', patch: { title: 'Nijo Castle' } }]);
    expect(s.events.a).toEqual(start.events.a);
    expect(s.events.b?.title).toBe('Nijo Castle');
  });

  it('takes back a time made flexible, and gives a flexible time back with the time', () => {
    const fixed = stateWith([ev('a', { start: 600, end: 660 })]);
    const s = takeBack(fixed, { t: 'event.patch', id: 'a', patch: { flexible: true } }, [{ t: 'event.patch', id: 'a', patch: { title: 'Renamed since' } }]);
    expect(s.events.a).toEqual({ ...fixed.events.a, title: 'Renamed since' });
    const flexible = stateWith([ev('a', { start: 600, end: 660, flexible: true })]);
    const off = takeBack(flexible, { t: 'event.patch', id: 'a', patch: { start: null, end: null, estMin: 60, partId: 'morning' } });
    expect(off.events.a).toEqual(flexible.events.a);
  });

  it('puts a deleted main event back above its backups', () => {
    const start = stateWith([
      ev('main', { pos: 'c', partId: 'evening' }),
      ev('alt', { pos: 'd', backupOf: 'main' }),
      ev('alt2', { pos: 'e', backupOf: 'main' }),
    ]);
    const s = takeBack(start, { t: 'event.delete', id: 'main' }, [{ t: 'event.patch', id: 'alt', patch: { title: 'Renamed since' } }]);
    expect(s.events.main).toEqual(start.events.main);
    expect(s.events.alt).toEqual({ ...start.events.alt, title: 'Renamed since' });
    expect(s.events.alt2).toEqual(start.events.alt2);
  });

  it('brings a deleted place back to the events and stays that used it', () => {
    const p = place('p', 35, 135);
    // The way to b, at p, from somewhere else.
    const inbound = transport({ route: route(place('q', 35.1, 135.1), p) });
    const start: TripState = {
      ...stateWith([ev('a', { pos: 'c', placeId: 'p' }), ev('b', { pos: 'd', placeId: 'p', inbound })], [p]),
      stays: { s: stay('s', { placeId: 'p' }) },
    };
    const s = takeBack(start, { t: 'place.delete', id: 'p' }, [{ t: 'event.patch', id: 'a', patch: { title: 'Later' } }]);
    expect(s.places.p).toEqual(start.places.p);
    expect(s.events.a).toMatchObject({ placeId: 'p', title: 'Later' });
    expect(s.events.b).toEqual(start.events.b);
    expect(s.stays.s?.placeId).toBe('p');
  });

  it('brings a deleted stay back', () => {
    const start: TripState = { ...stateWith([]), stays: { s: stay('s') } };
    expect(takeBack(start, { t: 'stay.delete', id: 's' }).stays.s).toEqual(start.stays.s);
  });

  it('restores a removed part of the day and the events filed under it', () => {
    const start = stateWith([ev('a', { partId: 'morning' }), ev('b', { partId: 'evening' })]);
    const s = takeBack(start, { t: 'parts.set', parts: start.trip.parts.filter((p) => p.id !== 'morning') }, [
      { t: 'event.patch', id: 'b', patch: { title: 'Later' } },
    ]);
    expect(s.trip.parts).toEqual(start.trip.parts);
    expect(s.events.a?.partId).toBe('morning');
    expect(s.events.b).toMatchObject({ partId: 'evening', title: 'Later' });
  });

  it('restores a removed category and the events that were in it', () => {
    const start = stateWith([ev('a', { categoryId: 'meal' })]);
    const s = takeBack(start, { t: 'categories.set', categories: start.trip.categories.filter((c) => c.id !== 'meal') });
    expect(s.trip.categories).toEqual(start.trip.categories);
    expect(s.events.a?.categoryId).toBe('meal');
  });

  it('takes back an edit to some fields without touching the others', () => {
    const start = stateWith([ev('a', { title: 'Museum', notes: '' })]);
    const s = takeBack(start, { t: 'event.patch', id: 'a', patch: { title: 'Gallery' } }, [{ t: 'event.patch', id: 'a', patch: { notes: 'Closed Mondays' } }]);
    expect(s.events.a).toMatchObject({ title: 'Museum', notes: 'Closed Mondays' });
  });

  it('removes what the change added, and restores day notes and trip settings', () => {
    const start = stateWith([]);
    expect(takeBack(start, { t: 'event.put', event: ev('new') }).events.new).toBeUndefined();
    expect(takeBack(start, { t: 'day.patch', date: DAY, patch: { notes: 'Rain' } }).days[DAY]).toBeUndefined();
    expect(takeBack(start, { t: 'trip.patch', patch: { name: 'Other' } }).trip.name).toBe(start.trip.name);
  });
});

describe('revertOps on transport', () => {
  const taxi = transport({ title: 'Taxi', estMin: 20 });
  const bus = transport({ title: 'Bus', start: 600, end: 640 });

  it('takes back transport saved on an event, keeping later edits to its other fields', () => {
    const start = stateWith([ev('a')]);
    const s = takeBack(start, { t: 'event.patch', id: 'a', patch: { inbound: taxi } }, [{ t: 'event.patch', id: 'a', patch: { title: 'Later' } }]);
    expect('inbound' in s.events.a!).toBe(false);
    expect(s.events.a?.title).toBe('Later');
  });

  it("brings back an event's transport that was removed or changed", () => {
    const start = stateWith([ev('a', { inbound: taxi })]);
    const removed = takeBack(start, { t: 'event.patch', id: 'a', patch: { inbound: null } }, [{ t: 'event.patch', id: 'a', patch: { title: 'Later' } }]);
    expect(removed.events.a).toEqual({ ...start.events.a, title: 'Later' });
    expect(takeBack(start, { t: 'event.patch', id: 'a', patch: { inbound: bus } }).events.a?.inbound).toEqual(taxi);
  });

  it('takes back only the transport when the same change also edited something else', () => {
    const start = stateWith([ev('a', { title: 'Museum' })]);
    const s = takeBack(start, { t: 'event.patch', id: 'a', patch: { title: 'Gallery', inbound: taxi } }, [{ t: 'event.patch', id: 'a', patch: { notes: 'Since' } }]);
    expect(s.events.a).toEqual(ev('a', { title: 'Museum', notes: 'Since' }));
  });

  it('brings back a deleted event with its transport, and takes it off the backup that inherited it', () => {
    const start = stateWith([ev('main', { pos: 'c', inbound: taxi }), ev('alt', { pos: 'd', backupOf: 'main' })]);
    const s = takeBack(start, { t: 'event.delete', id: 'main' });
    expect(s.events.main).toEqual(start.events.main);
    expect(s.events.alt).toEqual(start.events.alt);
    expect('inbound' in s.events.alt!).toBe(false);
  });

  it('puts the transport back on the old main when a promotion is taken back', () => {
    const start = stateWith([ev('main', { pos: 'c', start: 600, inbound: taxi }), ev('alt', { pos: 'd', backupOf: 'main' })]);
    const s = takeBack(start, { t: 'event.promote', id: 'alt' });
    expect(s.events).toEqual(start.events);
  });

  it('makes the old backup a backup again when a promotion is taken back, whatever order the events are stored in', () => {
    const start = stateWith([ev('alt', { pos: 'd', backupOf: 'main' }), ev('main', { pos: 'c', start: 600, inbound: taxi })]);
    const s = takeBack(start, { t: 'event.promote', id: 'alt' });
    expect(s.events.alt?.backupOf).toBe('main');
    expect(s.events).toEqual(start.events);
  });

  it("takes back transport to the night's stay, saved on a day", () => {
    const start = stateWith([]);
    expect(takeBack(start, { t: 'day.patch', date: DAY, patch: { outbound: taxi } }).days[DAY]).toBeUndefined();
  });

  it("brings back a day's transport that was removed or changed", () => {
    const start = stateWith([]);
    start.days[DAY] = day({ label: 'Kyoto', outbound: taxi });
    expect(takeBack(start, { t: 'day.patch', date: DAY, patch: { outbound: null } }).days[DAY]).toEqual(start.days[DAY]);
    expect(takeBack(start, { t: 'day.patch', date: DAY, patch: { outbound: bus } }).days[DAY]).toEqual(start.days[DAY]);
    // A later edit to the day's other fields stays.
    const relabelled = takeBack(start, { t: 'day.patch', date: DAY, patch: { outbound: null } }, [{ t: 'day.patch', date: DAY, patch: { label: 'Nara' } }]);
    expect(relabelled.days[DAY]).toEqual(day({ label: 'Nara', outbound: taxi }));
  });
});
