import { describe, expect, it } from 'vitest';
import { applyOp, applyOps } from '../src/ops.ts';
import type { Op } from '../src/ops.ts';
import type { Transport, TripState } from '../src/types.ts';
import { validateState } from '../src/validate.ts';
import { DAY, day, emptyState, ev, place, route, stateWith, stay, transport } from './helpers.ts';

describe('events', () => {
  it('adds, edits and removes', () => {
    let s = applyOp(emptyState(), { t: 'event.put', event: ev('a', { title: 'Museum' }) });
    expect(s.events.a?.title).toBe('Museum');
    s = applyOp(s, { t: 'event.patch', id: 'a', patch: { start: 600, end: 690 } });
    expect(s.events.a).toMatchObject({ start: 600, end: 690 });
    s = applyOp(s, { t: 'event.delete', id: 'a' });
    expect(s.events.a).toBeUndefined();
  });

  it('never changes the state it was given', () => {
    const before = stateWith([ev('a')]);
    const copy = structuredClone(before);
    applyOps(before, [
      { t: 'event.patch', id: 'a', patch: { title: 'x' } },
      { t: 'event.delete', id: 'a' },
      { t: 'parts.set', parts: [] },
    ]);
    expect(before).toEqual(copy);
  });

  it('returns the same object when nothing changes, so a delete beats a later edit', () => {
    const s = stateWith([ev('a')]);
    expect(applyOp(s, { t: 'event.patch', id: 'gone', patch: { title: 'x' } })).toBe(s);
    expect(applyOp(s, { t: 'event.delete', id: 'gone' })).toBe(s);
    expect(applyOp(s, { t: 'event.patch', id: 'a', patch: { title: 'a' } })).toBe(s);
    expect(applyOp(s, { t: 'event.promote', id: 'a' })).toBe(s);
  });

  it('keeps an id fixed through a patch', () => {
    const s = applyOp(stateWith([ev('a')]), { t: 'event.patch', id: 'a', patch: { id: 'b' } as never });
    expect(Object.keys(s.events)).toEqual(['a']);
  });

  it.each([
    [{ start: null, end: 700 }, { start: null, end: null }],
    [{ start: 700, end: 700 }, { start: 700, end: null }],
    [{ start: 700, end: 650 }, { start: 700, end: null }],
    [{ start: 1380, end: 1500 }, { start: 1380, end: 1500 }],
    [{ start: 1440 }, { start: null }],
    [{ start: -5 }, { start: null }],
    [{ estMin: 0 }, { estMin: null }],
    [{ partId: 'nope' }, { partId: null }],
    [{ categoryId: 'nope' }, { categoryId: null }],
    [{ categoryId: null }, { categoryId: null }],
    [{ categoryId: 'meal' }, { categoryId: 'meal' }],
    [{ placeId: 'nope' }, { placeId: null }],
    [{ pos: 'not a key' }, { pos: 'i' }],
    [{ backupOf: 'a' }, { backupOf: null }],
    [{ backupOf: 'nope' }, { backupOf: null }],
  ])('tidies %j to %j', (patch, want) => {
    const s = applyOp(emptyState(), { t: 'event.put', event: ev('a', patch) });
    expect(s.events.a).toMatchObject(want);
  });

  it('leaves a block with no category when a patch gives it one that is not in the trip, or none', () => {
    const s = stateWith([ev('a', { categoryId: 'meal' })]);
    expect(applyOp(s, { t: 'event.patch', id: 'a', patch: { categoryId: 'nope' } }).events.a?.categoryId).toBeNull();
    expect(applyOp(s, { t: 'event.patch', id: 'a', patch: { categoryId: null } }).events.a?.categoryId).toBeNull();
    expect(applyOp(s, { t: 'event.patch', id: 'a', patch: { categoryId: 'activity' } }).events.a?.categoryId).toBe('activity');
    const none = stateWith([ev('a', { categoryId: null })]);
    expect(applyOp(none, { t: 'event.patch', id: 'a', patch: { categoryId: null } })).toBe(none);
    expect(applyOp(none, { t: 'event.patch', id: 'a', patch: { categoryId: 'nope' } })).toBe(none);
  });
});

describe('backups', () => {
  const base = () => stateWith([ev('main', { pos: 'c' }), ev('alt', { pos: 'd', backupOf: 'main' })]);

  it('puts a backup on its main event\'s day', () => {
    const s = applyOp(base(), { t: 'event.put', event: ev('alt2', { date: '2030-05-04', backupOf: 'main' }) });
    expect(s.events.alt2?.date).toBe(DAY);
  });

  it('moves backups with their main event to another day', () => {
    const s = applyOp(base(), { t: 'event.patch', id: 'main', patch: { date: '2030-05-04' } });
    expect(s.events.alt?.date).toBe('2030-05-04');
  });

  it('does not let a backup have backups: they hang off the same main event', () => {
    let s = applyOp(base(), { t: 'event.put', event: ev('alt2', { backupOf: 'alt' }) });
    expect(s.events.alt2?.backupOf).toBe('main');
    // Making a main event into a backup carries its own backups across.
    s = applyOp(s, { t: 'event.put', event: ev('other') });
    s = applyOp(s, { t: 'event.patch', id: 'main', patch: { backupOf: 'other' } });
    expect(s.events.main?.backupOf).toBe('other');
    expect(s.events.alt?.backupOf).toBe('other');
    expect(s.events.alt2?.backupOf).toBe('other');
  });

  it('refuses a loop', () => {
    const s = applyOp(base(), { t: 'event.patch', id: 'main', patch: { backupOf: 'alt' } });
    expect(s.events.main?.backupOf).toBeNull();
  });

  it('turns backups into ordinary events when their main event is deleted', () => {
    const s = applyOp(base(), { t: 'event.delete', id: 'main' });
    expect(s.events.alt?.backupOf).toBeNull();
  });

  it('gives a deleted event\'s slot to its first backup, and its other backups with it', () => {
    let s = stateWith([
      ev('main', { pos: 'c', partId: 'evening', estMin: 90 }),
      ev('alt', { pos: 'd', backupOf: 'main' }),
      ev('alt2', { pos: 'e', backupOf: 'main', start: 1080, end: 1140 }),
    ]);
    s = applyOp(s, { t: 'event.delete', id: 'main' });
    expect(s.events.alt).toMatchObject({ backupOf: null, pos: 'c', partId: 'evening', estMin: 90 });
    expect(s.events.alt2).toMatchObject({ backupOf: 'alt', start: 1080, end: 1140 });
  });

  it('promotes a backup: it takes the slot and the time, the old main becomes its backup', () => {
    let s = stateWith([
      ev('main', { pos: 'c', start: 1020, end: 1170, partId: null }),
      ev('alt', { pos: 'd', backupOf: 'main' }),
      ev('alt2', { pos: 'e', backupOf: 'main' }),
    ]);
    s = applyOp(s, { t: 'event.promote', id: 'alt' });
    expect(s.events.alt).toMatchObject({ backupOf: null, pos: 'c', start: 1020, end: 1170 });
    expect(s.events.main).toMatchObject({ backupOf: 'alt', pos: 'd', start: 1020 });
    expect(s.events.alt2?.backupOf).toBe('alt');
  });

  it('keeps a backup\'s own time when it has one', () => {
    let s = stateWith([ev('main', { start: 1020 }), ev('alt', { backupOf: 'main', start: 1080, end: 1140 })]);
    s = applyOp(s, { t: 'event.promote', id: 'alt' });
    expect(s.events.alt).toMatchObject({ start: 1080, end: 1140 });
  });

  it('hands on whether the time is a flexible one with the time, and not without it', () => {
    const start = stateWith([
      ev('main', { pos: 'c', start: 1020, estMin: 60, flexible: true }),
      ev('alt', { pos: 'd', backupOf: 'main' }),
      ev('own', { pos: 'e', backupOf: 'main', start: 1080 }),
    ]);
    expect(applyOp(start, { t: 'event.promote', id: 'alt' }).events.alt).toMatchObject({ start: 1020, estMin: 60, flexible: true });
    expect(applyOp(start, { t: 'event.promote', id: 'own' }).events.own).toEqual({ ...start.events.own, backupOf: null, pos: 'c' });
    expect(applyOp(start, { t: 'event.delete', id: 'main' }).events.alt).toMatchObject({ backupOf: null, start: 1020, flexible: true });
    const fixed = stateWith([ev('main', { start: 1020 }), ev('alt', { pos: 'd', backupOf: 'main' })]);
    expect('flexible' in applyOp(fixed, { t: 'event.promote', id: 'alt' }).events.alt!).toBe(false);
  });
});

describe('a flexible time', () => {
  it('is saved on an event with a start, and "fixed" is the field left out', () => {
    let s = stateWith([ev('a', { start: 600 })]);
    expect('flexible' in s.events.a!).toBe(false);
    s = applyOp(s, { t: 'event.patch', id: 'a', patch: { flexible: true } });
    expect(s.events.a?.flexible).toBe(true);
    expect(validateState(s)).toEqual([]);
    const fixed = applyOp(s, { t: 'event.patch', id: 'a', patch: { flexible: false } });
    expect(fixed.events.a).toEqual(ev('a', { start: 600 }));
    expect(validateState(fixed)).toEqual([]);
  });

  it('changes nothing when asked for what it is already', () => {
    const fixed = stateWith([ev('a', { start: 600 })]);
    expect(applyOp(fixed, { t: 'event.patch', id: 'a', patch: { flexible: false } })).toBe(fixed);
    const flexible = stateWith([ev('a', { start: 600, flexible: true })]);
    expect(applyOp(flexible, { t: 'event.patch', id: 'a', patch: { flexible: true } })).toBe(flexible);
  });

  it('is not kept without a start: an event with no clock time is flexible as it is', () => {
    const open = stateWith([ev('a', { partId: 'morning' })]);
    expect(applyOp(open, { t: 'event.patch', id: 'a', patch: { flexible: true } })).toBe(open);
    let s = applyOp(stateWith([]), { t: 'event.put', event: ev('b', { flexible: true }) });
    expect('flexible' in s.events.b!).toBe(false);
    s = applyOp(stateWith([ev('c', { start: 600, end: 660, flexible: true })]), { t: 'event.patch', id: 'c', patch: { start: null } });
    expect(s.events.c).toEqual(ev('c'));
    expect(validateState(s)).toEqual([]);
  });

  it('stays through other edits, and through a change of time', () => {
    let s = stateWith([ev('a', { start: 600, flexible: true })]);
    s = applyOps(s, [
      { t: 'event.patch', id: 'a', patch: { title: 'Walk' } },
      { t: 'event.patch', id: 'a', patch: { start: 720, end: 780 } },
    ]);
    expect(s.events.a).toMatchObject({ title: 'Walk', start: 720, end: 780, flexible: true });
  });

  it('is only ever written as true', () => {
    const s = applyOp(stateWith([ev('a', { start: 600 })]), { t: 'event.patch', id: 'a', patch: { flexible: 'yes' as never } });
    expect('flexible' in s.events.a!).toBe(false);
  });
});

describe('trip settings', () => {
  it('sorts parts by start and frees events from parts that are gone', () => {
    let s = stateWith([ev('a', { partId: 'night' }), ev('b', { partId: 'morning' })]);
    s = applyOp(s, {
      t: 'parts.set',
      parts: [
        { id: 'late', name: 'Late', from: 1200 },
        { id: 'morning', name: 'Morning', from: 300 },
      ],
    });
    expect(s.trip.parts.map((p) => p.id)).toEqual(['morning', 'late']);
    expect(s.events.a?.partId).toBeNull();
    expect(s.events.b?.partId).toBe('morning');
  });

  it('refuses a list of parts or categories with a blank name, a bad start or a repeated id', () => {
    const s = stateWith([ev('a', { partId: 'morning' })]);
    const morning = { id: 'morning', name: 'Morning', from: 300 };
    expect(applyOp(s, { t: 'parts.set', parts: [morning, { id: 'x', name: ' ', from: 500 }] })).toBe(s);
    expect(applyOp(s, { t: 'parts.set', parts: [morning, { id: 'x', name: 'Bad', from: 1440 }] })).toBe(s);
    expect(applyOp(s, { t: 'parts.set', parts: [morning, { id: 'morning', name: 'Again', from: 400 }] })).toBe(s);
    expect(applyOp(s, { t: 'parts.set', parts: s.trip.parts })).toBe(s);
    const fun = { id: 'fun', name: 'Fun', paint: 'violet' as const };
    expect(applyOp(s, { t: 'categories.set', categories: [fun, { id: 'y', name: '', paint: 'blue' }] })).toBe(s);
    expect(applyOp(s, { t: 'categories.set', categories: [fun, fun] })).toBe(s);
    expect(applyOp(s, { t: 'categories.set', categories: s.trip.categories })).toBe(s);
  });

  it('leaves events with no category when theirs is removed, and keeps the others where they are', () => {
    let s = stateWith([ev('a', { categoryId: 'meal' }), ev('b', { categoryId: 'activity', pos: 'j' }), ev('c', { categoryId: null, pos: 'k' })]);
    s = applyOp(s, { t: 'categories.set', categories: [{ id: 'activity', name: 'Activity', paint: 'blue' }, { id: 'fun', name: 'Fun', paint: 'violet' }] });
    expect(s.trip.categories.map((c) => c.id)).toEqual(['activity', 'fun']);
    expect(s.events.a?.categoryId).toBeNull();
    expect(s.events.b?.categoryId).toBe('activity');
    expect(s.events.c?.categoryId).toBeNull();
    expect(validateState(s)).toEqual([]);
  });

  it('allows a trip with no categories at all: every block is left with none', () => {
    const before = stateWith([ev('a', { categoryId: 'meal' }), ev('b', { categoryId: 'activity', pos: 'j' })]);
    const s = applyOp(before, { t: 'categories.set', categories: [] });
    expect(s).not.toBe(before);
    expect(s.trip.categories).toEqual([]);
    expect(s.events.a?.categoryId).toBeNull();
    expect(s.events.b?.categoryId).toBeNull();
    expect(validateState(s)).toEqual([]);
    // Nothing left to take away.
    expect(applyOp(s, { t: 'categories.set', categories: [] })).toBe(s);
    // A block put in a trip with none gets none, whatever it asks for.
    expect(applyOp(s, { t: 'event.put', event: ev('c', { categoryId: 'activity', pos: 'k' }) }).events.c?.categoryId).toBeNull();
  });

  it('rejects a trip that ends before it starts or has no name', () => {
    const s = emptyState();
    expect(applyOp(s, { t: 'trip.patch', patch: { endDate: '2030-04-01' } })).toBe(s);
    expect(applyOp(s, { t: 'trip.patch', patch: { name: '  ' } })).toBe(s);
    expect(applyOp(s, { t: 'trip.patch', patch: { name: 'New' } }).trip.name).toBe('New');
  });

  it('keeps a day entry only while it says something', () => {
    let s = applyOp(emptyState(), { t: 'day.patch', date: DAY, patch: { label: 'Kyoto' } });
    expect(s.days[DAY]).toEqual({ date: DAY, label: 'Kyoto', notes: '' });
    s = applyOp(s, { t: 'day.patch', date: DAY, patch: { label: '' } });
    expect(s.days[DAY]).toBeUndefined();
  });
});

describe('places and stays', () => {
  it('clears coordinates that are out of range, and marks set ones as located', () => {
    let s = applyOp(emptyState(), { t: 'place.put', place: place('p', 95, 10) });
    expect(s.places.p).toMatchObject({ lat: null, lng: null, located: 'none' });
    s = applyOp(s, { t: 'place.patch', id: 'p', patch: { lat: 35.6, lng: 139.7 } });
    expect(s.places.p).toMatchObject({ lat: 35.6, lng: 139.7, located: 'manual' });
  });

  it('removes a place from the events and stays that used it, and nothing else', () => {
    const p = place('p', 35, 139);
    const q = place('q', 35.1, 139.1);
    const onward = transport({ route: route(p, q), start: 595, end: 630 });
    let s = stateWith([ev('a', { pos: 'c', placeId: 'p', onward }), ev('b', { pos: 'd', placeId: 'q' })], [p, q]);
    s = applyOp(s, { t: 'stay.put', stay: stay('s', { placeId: 'p' }) });
    s = applyOp(s, { t: 'place.delete', id: 'p' });
    expect(s.places.p).toBeUndefined();
    // The transport onward, route and all, stays with the event: it says how the day leaves this slot.
    expect(s.events.a).toEqual(ev('a', { pos: 'c', placeId: null, onward }));
    expect(s.events.b?.placeId).toBe('q');
    expect(s.stays.s?.placeId).toBeNull();
    expect(validateState(s)).toEqual([]);
  });

  it('keeps a stay at one night or more', () => {
    const s = applyOp(emptyState(), { t: 'stay.put', stay: stay('s', { nights: 0 }) });
    expect(s.stays.s?.nights).toBe(1);
  });
});

describe('transport onward from an event', () => {
  const taxi = (over: Partial<Transport> = {}) => transport({ title: 'Taxi', start: 600, end: 630, ...over });

  it('is saved by a patch, tidied, kept through other edits and removed with null', () => {
    let s = applyOp(stateWith([ev('a')]), { t: 'event.patch', id: 'a', patch: { onward: { ...taxi({ end: 590 }), extra: 1 } as Transport } });
    expect(s.events.a?.onward).toEqual(taxi({ end: null }));
    expect(Object.keys(s.events.a!.onward!)).not.toContain('extra');
    s = applyOp(s, { t: 'event.patch', id: 'a', patch: { title: 'Museum', start: 540 } });
    expect(s.events.a?.onward).toEqual(taxi({ end: null }));
    expect(validateState(s)).toEqual([]);
    s = applyOp(s, { t: 'event.patch', id: 'a', patch: { onward: null } });
    // None is the field left out, not null.
    expect('onward' in s.events.a!).toBe(false);
    expect(s.events.a).toEqual(ev('a', { title: 'Museum', start: 540 }));
    expect(validateState(s)).toEqual([]);
  });

  it('replaces what was saved before', () => {
    let s = stateWith([ev('a', { onward: taxi() })]);
    s = applyOp(s, { t: 'event.patch', id: 'a', patch: { onward: transport({ title: 'Bus', estMin: 20 }) } });
    expect(s.events.a?.onward).toEqual(transport({ title: 'Bus', estMin: 20 }));
  });

  it('is saved by a put, tidied, and left out when the put has none', () => {
    let s = applyOp(emptyState(), { t: 'event.put', event: ev('a', { onward: { ...taxi(), start: 1440 } }) });
    expect(s.events.a?.onward).toEqual(taxi({ start: null, end: null }));
    s = applyOp(s, { t: 'event.put', event: ev('a') });
    expect('onward' in s.events.a!).toBe(false);
    s = applyOp(s, { t: 'event.put', event: ev('a', { onward: undefined }) });
    expect('onward' in s.events.a!).toBe(false);
    s = applyOp(s, { t: 'event.put', event: ev('a', { onward: null as never }) });
    expect('onward' in s.events.a!).toBe(false);
  });

  it('saves nothing the checker would turn down', () => {
    const put = applyOp(emptyState(), { t: 'event.put', event: ev('a', { onward: taxi({ estMin: 0.4 }) }) });
    expect(validateState(put)).toEqual([]);
    const onDay = applyOp(emptyState(), { t: 'day.patch', date: DAY, patch: { onward: taxi({ estMin: 0.4 }) } });
    expect(validateState(onDay)).toEqual([]);
  });

  it('is not saved when it is not one', () => {
    const s = stateWith([ev('a')]);
    for (const onward of [{ ...taxi(), kind: 'bus' }, { ...taxi(), kind: 'route' }, 'Taxi', 42, {}]) {
      expect(applyOp(s, { t: 'event.patch', id: 'a', patch: { onward: onward as never } })).toBe(s);
      const put = applyOp(emptyState(), { t: 'event.put', event: ev('a', { onward: onward as never }) });
      expect('onward' in put.events.a!).toBe(false);
    }
  });

  it('changes nothing when asked to remove none, or to save the same again', () => {
    const none = stateWith([ev('a')]);
    expect(applyOp(none, { t: 'event.patch', id: 'a', patch: { onward: null } })).toBe(none);
    const saved = applyOp(none, { t: 'event.patch', id: 'a', patch: { onward: taxi() } });
    expect(saved).not.toBe(none);
    expect(applyOp(saved, { t: 'event.patch', id: 'a', patch: { onward: structuredClone(taxi()) } })).toBe(saved);
    // The same transport written in another order is the same transport.
    const { kind, ...rest } = taxi();
    expect(applyOp(saved, { t: 'event.patch', id: 'a', patch: { onward: { ...rest, kind } } })).toBe(saved);
    // An edit that leaves it out keeps it.
    expect(applyOp(saved, { t: 'event.patch', id: 'a', patch: { title: 'a' } })).toBe(saved);
  });

  it('is never kept on a backup', () => {
    const base = () => stateWith([ev('main', { pos: 'c', onward: taxi() }), ev('alt', { pos: 'd', backupOf: 'main' })]);
    const put = applyOp(base(), { t: 'event.put', event: ev('alt2', { pos: 'e', backupOf: 'main', onward: taxi() }) });
    expect(put.events.alt2?.backupOf).toBe('main');
    expect('onward' in put.events.alt2!).toBe(false);
    const s = base();
    expect(applyOp(s, { t: 'event.patch', id: 'alt', patch: { onward: taxi() } })).toBe(s);
    // A main event that becomes a backup leaves its transport behind.
    const demoted = applyOp(base(), { t: 'event.patch', id: 'main', patch: { backupOf: 'other' } });
    expect('onward' in demoted.events.main!).toBe(true);
    const withOther = applyOp(base(), { t: 'event.put', event: ev('other', { pos: 'f' }) });
    const backedUp = applyOp(withOther, { t: 'event.patch', id: 'main', patch: { backupOf: 'other' } });
    expect(backedUp.events.main?.backupOf).toBe('other');
    expect('onward' in backedUp.events.main!).toBe(false);
    expect(validateState(backedUp)).toEqual([]);
  });

  it('is kept by an event whose backup link points at nothing, which is then no backup', () => {
    const s = applyOp(emptyState(), { t: 'event.put', event: ev('a', { backupOf: 'gone', onward: taxi() }) });
    expect(s.events.a).toMatchObject({ backupOf: null, onward: taxi() });
  });

  it('goes with the slot when a backup is promoted', () => {
    let s = stateWith([
      ev('main', { pos: 'c', start: 1020, end: 1170, onward: taxi() }),
      ev('alt', { pos: 'd', backupOf: 'main' }),
      ev('alt2', { pos: 'e', backupOf: 'main' }),
    ]);
    s = applyOp(s, { t: 'event.promote', id: 'alt' });
    expect(s.events.alt).toMatchObject({ backupOf: null, onward: taxi() });
    expect(s.events.main?.backupOf).toBe('alt');
    expect('onward' in s.events.main!).toBe(false);
    expect('onward' in s.events.alt2!).toBe(false);
    expect(validateState(s)).toEqual([]);
    // And back again.
    s = applyOp(s, { t: 'event.promote', id: 'main' });
    expect(s.events.main).toMatchObject({ backupOf: null, onward: taxi() });
    expect('onward' in s.events.alt!).toBe(false);
  });

  it('is not made up when a backup takes a slot that had none', () => {
    let s = stateWith([ev('main', { pos: 'c' }), ev('alt', { pos: 'd', backupOf: 'main' })]);
    s = applyOp(s, { t: 'event.promote', id: 'alt' });
    expect('onward' in s.events.alt!).toBe(false);
    expect('onward' in s.events.main!).toBe(false);
    s = applyOp(s, { t: 'event.delete', id: 'alt' });
    expect('onward' in s.events.main!).toBe(false);
  });

  it('goes to the backup that takes the slot when its event is deleted', () => {
    let s = stateWith([
      ev('main', { pos: 'c', onward: taxi() }),
      ev('alt', { pos: 'd', backupOf: 'main' }),
      ev('alt2', { pos: 'e', backupOf: 'main' }),
    ]);
    s = applyOp(s, { t: 'event.delete', id: 'main' });
    expect(s.events.alt).toMatchObject({ backupOf: null, pos: 'c', onward: taxi() });
    expect(s.events.alt2?.backupOf).toBe('alt');
    expect('onward' in s.events.alt2!).toBe(false);
    expect(validateState(s)).toEqual([]);
    // With no backup to take the slot, it goes with its event.
    s = applyOp(s, { t: 'event.delete', id: 'alt2' });
    s = applyOp(s, { t: 'event.delete', id: 'alt' });
    expect(s.events).toEqual({});
  });

  it('never changes the state it was given', () => {
    const before = stateWith([ev('main', { pos: 'c', onward: taxi() }), ev('alt', { pos: 'd', backupOf: 'main' })]);
    before.days[DAY] = day({ onward: taxi() });
    const copy = structuredClone(before);
    applyOps(before, [
      { t: 'event.patch', id: 'main', patch: { onward: null } },
      { t: 'event.promote', id: 'alt' },
      { t: 'event.delete', id: 'alt' },
      { t: 'day.patch', date: DAY, patch: { onward: null } },
    ]);
    applyOp(before, { t: 'event.promote', id: 'alt' });
    applyOp(before, { t: 'event.delete', id: 'main' });
    expect(before).toEqual(copy);
  });
});

describe('transport onward from a day', () => {
  const taxi = () => transport({ title: 'Taxi', estMin: 20 });

  it('is saved on a day, tidied, and keeps the day entry by itself', () => {
    let s = applyOp(emptyState(), { t: 'day.patch', date: DAY, patch: { onward: { ...taxi(), extra: true } as Transport } });
    expect(s.days[DAY]).toEqual(day({ onward: taxi() }));
    expect(Object.keys(s.days[DAY]!.onward!)).not.toContain('extra');
    s = applyOp(s, { t: 'day.patch', date: DAY, patch: { label: 'Kyoto' } });
    expect(s.days[DAY]).toEqual(day({ label: 'Kyoto', onward: taxi() }));
    s = applyOp(s, { t: 'day.patch', date: DAY, patch: { label: '' } });
    expect(s.days[DAY]).toEqual(day({ onward: taxi() }));
    expect(validateState(s)).toEqual([]);
    // Taking it away leaves a day with nothing to say, which needs no entry.
    s = applyOp(s, { t: 'day.patch', date: DAY, patch: { onward: null } });
    expect(s.days[DAY]).toBeUndefined();
  });

  it('takes only the transport away from a day that says something else', () => {
    let s = applyOp(emptyState(), { t: 'day.patch', date: DAY, patch: { notes: 'Rain', onward: taxi() } });
    s = applyOp(s, { t: 'day.patch', date: DAY, patch: { onward: null } });
    expect(s.days[DAY]).toEqual({ date: DAY, label: '', notes: 'Rain' });
    expect('onward' in s.days[DAY]!).toBe(false);
  });

  it('is not saved when it is not one', () => {
    const s = emptyState();
    expect(applyOp(s, { t: 'day.patch', date: DAY, patch: { onward: { kind: 'route', route: null } as never } })).toBe(s);
    const labelled = applyOp(s, { t: 'day.patch', date: DAY, patch: { label: 'Kyoto', onward: 'Taxi' as never } });
    expect(labelled.days[DAY]).toEqual(day({ label: 'Kyoto' }));
    expect('onward' in labelled.days[DAY]!).toBe(false);
  });

  it('changes nothing when asked to remove none, or to save the same again', () => {
    const s: TripState = emptyState();
    expect(applyOp(s, { t: 'day.patch', date: DAY, patch: { onward: null } })).toBe(s);
    expect(applyOp(s, { t: 'day.patch', date: DAY, patch: {} })).toBe(s);
    const saved = applyOp(s, { t: 'day.patch', date: DAY, patch: { onward: taxi() } });
    expect(applyOp(saved, { t: 'day.patch', date: DAY, patch: { onward: structuredClone(taxi()) } })).toBe(saved);
    expect(applyOp(saved, { t: 'day.patch', date: DAY, patch: { label: '' } })).toBe(saved);
    expect(applyOp(saved, { t: 'day.patch', date: DAY, patch: { onward: undefined } })).toBe(saved);
    const labelled = applyOp(s, { t: 'day.patch', date: DAY, patch: { label: 'Kyoto' } });
    expect(applyOp(labelled, { t: 'day.patch', date: DAY, patch: { onward: null } })).toBe(labelled);
  });

  it("is the day's own, not another day's", () => {
    let s = applyOp(emptyState(), { t: 'day.patch', date: DAY, patch: { onward: taxi() } });
    s = applyOp(s, { t: 'day.patch', date: '2030-05-03', patch: { label: 'Next' } });
    expect(s.days['2030-05-03']).toEqual(day({ label: 'Next' }, '2030-05-03'));
    expect(s.days[DAY]?.onward).toEqual(taxi());
  });
});

describe('order of arrival', () => {
  it('gives the same result for the same ops, whatever state they were made against', () => {
    const ops: Op[] = [
      { t: 'event.put', event: ev('a', { pos: 'c' }) },
      { t: 'event.put', event: ev('b', { pos: 'd', backupOf: 'a' }) },
      { t: 'event.patch', id: 'a', patch: { date: '2030-05-03', start: 540 } },
      { t: 'event.delete', id: 'a' },
      { t: 'event.patch', id: 'a', patch: { title: 'late edit' } },
    ];
    const once = applyOps(emptyState(), ops);
    expect(applyOps(emptyState(), ops)).toEqual(once);
    expect(Object.keys(once.events)).toEqual(['b']);
    expect(once.events.b).toMatchObject({ date: '2030-05-03', backupOf: null });
  });
});
