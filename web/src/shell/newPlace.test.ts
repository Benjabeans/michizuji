import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CATEGORIES, DEFAULT_PARTS } from '@shared';
import type { TripState } from '@shared';
import { configureSpot } from '../places/reverse.ts';
import type { SpotLookup, SpotName } from '../places/reverse.ts';
import { addBlock, addPlace, patchPlace, schedulePlace } from '../store/actions.ts';
import { setNotifySink } from '../store/notify.ts';
import type { Note } from '../store/notify.ts';
import { readClosed, useTrip } from '../store/trip.ts';
import { useUi } from '../store/ui.ts';
import { keepIfNamed, nameFromSpot } from './newPlace.ts';

const DAY = '2030-05-02';
const AT = { lat: 35.0123, lng: 135.7789 };

function blank(): TripState {
  return {
    trip: { id: 't', name: 'Test', tz: 'Asia/Tokyo', startDate: '2030-05-01', endDate: '2030-05-05', currency: 'USD', usesParts: true, parts: DEFAULT_PARTS, categories: DEFAULT_CATEGORIES },
    days: {},
    events: {},
    places: {},
    stays: {},
  };
}

/** A lookup that answers when told to, and gives up when its signal says so, as the real one does. */
function slowLookup() {
  const asked: { at: { lat: number; lng: number }; signal: AbortSignal | undefined }[] = [];
  let answer: (found: SpotName | null) => void = () => {};
  let fail: (why: unknown) => void = () => {};
  const lookup: SpotLookup = {
    id: 'slow',
    nameAt(at, options = {}) {
      asked.push({ at, signal: options.signal });
      return new Promise((resolve, reject) => {
        answer = resolve;
        fail = reject;
        options.signal?.addEventListener('abort', () => reject(options.signal!.reason));
      });
    },
  };
  configureSpot({ lookup });
  return { asked, answer: (found: SpotName | null) => answer(found), fail: (why: unknown) => fail(why) };
}

const FOUND: SpotName = { name: 'Moss Garden', nameLocal: '苔庭', detail: 'Garden, Sakyo, Kyoto' };
/** Lets an answer, and what it sets going, play out. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const places = () => useTrip.getState().state!.places;
const newPlace = () => addPlace({ name: '', lat: AT.lat, lng: AT.lng, located: 'manual' });

let said: Note[] = [];

beforeEach(() => {
  useTrip.getState().open({ version: 4, state: blank() });
  said = [];
  setNotifySink((note) => said.push(note));
});

describe('nameFromSpot', () => {
  it('asks what is at the spot, and names the place after it', async () => {
    const lookup = slowLookup();
    const id = newPlace();
    const ctl = nameFromSpot(id, AT);
    expect(lookup.asked).toEqual([{ at: AT, signal: ctl.signal }]);
    expect(places()[id]!.name).toBe('');
    lookup.answer(FOUND);
    await settle();
    expect(places()[id]).toMatchObject({ name: 'Moss Garden', nameLocal: '苔庭', lat: AT.lat, lng: AT.lng });
  });

  it('names it as part of adding it, so one undo takes back the place and its name', async () => {
    const lookup = slowLookup();
    const id = newPlace();
    nameFromSpot(id, AT);
    lookup.answer(FOUND);
    await settle();
    expect(useTrip.getState().past).toHaveLength(1);
    expect(useTrip.getState().undo()).toBe('Add place');
    expect(places()[id]).toBeUndefined();
    expect(useTrip.getState().past).toHaveLength(0);
    useTrip.getState().redo();
    expect(places()[id]).toMatchObject({ name: 'Moss Garden', nameLocal: '苔庭' });
  });

  it('added to a day with its event, one undo takes back the place, its name and the event', async () => {
    const lookup = slowLookup();
    const ev = addBlock({ date: DAY, partId: null }, { name: '', lat: AT.lat, lng: AT.lng, located: 'manual' });
    const id = useTrip.getState().state!.events[ev]!.placeId!;
    nameFromSpot(id, AT);
    lookup.answer(FOUND);
    await settle();
    expect(places()[id]!.name).toBe('Moss Garden');
    expect(useTrip.getState().undo()).toBe('Add event');
    expect(places()[id]).toBeUndefined();
    expect(useTrip.getState().state!.events[ev]).toBeUndefined();
  });

  it('names it as part of adding it even when something else was done before the name came, and adds no step', async () => {
    const lookup = slowLookup();
    const id = newPlace();
    nameFromSpot(id, AT);
    patchPlace(id, { notes: 'Bring a mat' }, 'notes');
    lookup.answer(FOUND);
    await settle();
    expect(places()[id]).toMatchObject({ name: 'Moss Garden', notes: 'Bring a mat' });
    expect(useTrip.getState().undo()).toBe('Edit place');
    expect(places()[id]).toMatchObject({ name: 'Moss Garden', notes: '' });
    expect(useTrip.getState().undo()).toBe('Add place');
    expect(places()[id]).toBeUndefined();
  });

  it('leaves alone a place whose pin was moved, or taken off the map, while it asked', async () => {
    const moved = slowLookup();
    const id = newPlace();
    nameFromSpot(id, AT);
    patchPlace(id, { lat: 35.1, lng: 135.8 });
    moved.answer(FOUND);
    await settle();
    expect(places()[id]).toMatchObject({ name: '', lat: 35.1, lng: 135.8 });

    const off = slowLookup();
    const lost = newPlace();
    nameFromSpot(lost, AT);
    patchPlace(lost, { lat: null, lng: null, located: 'none' });
    off.answer(FOUND);
    await settle();
    expect(places()[lost]).toMatchObject({ name: '', lat: null });
  });

  it('keeps a local name the place already has', async () => {
    const lookup = slowLookup();
    const id = newPlace();
    patchPlace(id, { nameLocal: '庭園' });
    nameFromSpot(id, AT);
    lookup.answer(FOUND);
    await settle();
    expect(places()[id]).toMatchObject({ name: 'Moss Garden', nameLocal: '庭園' });
  });

  it('leaves alone a place named while it asked', async () => {
    const lookup = slowLookup();
    const id = newPlace();
    nameFromSpot(id, AT);
    patchPlace(id, { name: 'Our picnic spot' }, 'name');
    lookup.answer(FOUND);
    await settle();
    expect(places()[id]).toMatchObject({ name: 'Our picnic spot', nameLocal: '' });
  });

  it('counts a name of only spaces as no name, as a place left so is let go', async () => {
    const lookup = slowLookup();
    const id = newPlace();
    nameFromSpot(id, AT);
    patchPlace(id, { name: '  \t ' }, 'name');
    lookup.answer(FOUND);
    await settle();
    expect(places()[id]).toMatchObject({ name: 'Moss Garden', nameLocal: '苔庭' });
  });

  it('does nothing when the place is gone, nothing has a name there, the lookup fails, or it is called off', async () => {
    const gone = slowLookup();
    const id = newPlace();
    nameFromSpot(id, AT);
    useTrip.getState().undo();
    gone.answer(FOUND);
    await settle();
    expect(places()[id]).toBeUndefined();

    const nothing = slowLookup();
    const quiet = newPlace();
    nameFromSpot(quiet, AT);
    nothing.answer(null);
    await settle();
    expect(places()[quiet]!.name).toBe('');

    const failing = slowLookup();
    const unlucky = newPlace();
    nameFromSpot(unlucky, AT);
    failing.fail(new Error('offline'));
    await settle();
    expect(places()[unlucky]!.name).toBe('');

    const called = slowLookup();
    const off = newPlace();
    nameFromSpot(off, AT).abort();
    called.answer(FOUND);
    await settle();
    expect(places()[off]!.name).toBe('');
    expect(said).toEqual([]);
  });
});

describe('keepIfNamed', () => {
  /** A place added on the map, its menu open, watched as MapPane watches it. */
  function opened() {
    const lookup = slowLookup();
    const id = newPlace();
    useUi.getState().openPanel({ kind: 'place', id });
    const ctl = nameFromSpot(id, AT);
    keepIfNamed(id, ctl);
    return { id, ctl, lookup };
  }

  it('lets the place go when its menu closes with it still unnamed and unused, and calls off the lookup', async () => {
    const { id, ctl, lookup } = opened();
    useUi.getState().openPanel(null);
    // Not in the middle of the change that closed the menu: just after it.
    expect(places()[id]).toBeDefined();
    await Promise.resolve();
    expect(places()[id]).toBeUndefined();
    expect(ctl.signal.aborted).toBe(true);
    expect(said.map((n) => n.text)).toEqual(['The new place had no name, so it was not kept.']);
    // An answer that comes anyway changes nothing.
    lookup.answer(FOUND);
    await settle();
    expect(places()[id]).toBeUndefined();
    // Undo brings it back as it was.
    said[0]!.action!.run();
    expect(places()[id]).toMatchObject({ name: '', lat: AT.lat, lng: AT.lng });
  });

  it('lets it go when another menu opens in its place', async () => {
    const { id } = opened();
    useUi.getState().openPanel({ kind: 'settings' });
    await settle();
    expect(places()[id]).toBeUndefined();
  });

  it('waits while the menu stays open, whatever else changes', async () => {
    const { id, ctl } = opened();
    useUi.getState().setDay(DAY);
    useUi.getState().select(null);
    useUi.getState().openPanel({ kind: 'place', id });
    await settle();
    expect(places()[id]).toBeDefined();
    expect(ctl.signal.aborted).toBe(false);
    useUi.getState().openPanel(null);
    await settle();
    expect(places()[id]).toBeUndefined();
  });

  it('keeps a place named by the lookup or by hand, and does not call off the lookup', async () => {
    const found = opened();
    found.lookup.answer(FOUND);
    await settle();
    useUi.getState().openPanel(null);
    await settle();
    expect(places()[found.id]!.name).toBe('Moss Garden');

    const typed = opened();
    patchPlace(typed.id, { name: 'Our picnic spot' }, 'name');
    useUi.getState().openPanel(null);
    await settle();
    expect(places()[typed.id]!.name).toBe('Our picnic spot');
    expect(typed.ctl.signal.aborted).toBe(false);
    expect(said).toEqual([]);
  });

  it('keeps a place planned from its menu, and its name can still come', async () => {
    const { id, ctl, lookup } = opened();
    // Planning it opens the new event's menu, which closes the place's.
    const ev = schedulePlace(id, { date: DAY, partId: null })!;
    expect(useUi.getState().panel).toEqual({ kind: 'event', id: ev });
    await settle();
    expect(places()[id]).toBeDefined();
    expect(ctl.signal.aborted).toBe(false);
    lookup.answer(FOUND);
    await settle();
    expect(places()[id]!.name).toBe('Moss Garden');
  });

  describe('when the trip goes with its menu open', () => {
    // The trip closed is set aside in the browser's storage, to be opened again.
    beforeEach(() => {
      const kept = new Map<string, string>();
      vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) });
    });
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('lets the place go quietly before the trip is closed, so it is not set aside with it', async () => {
      const { id, ctl, lookup } = opened();
      useTrip.getState().close();
      await settle();
      expect(useTrip.getState().state).toBeNull();
      expect(readClosed()!.state.places[id]).toBeUndefined();
      expect(ctl.signal.aborted).toBe(true);
      expect(said).toEqual([]);
      // An answer that comes anyway changes nothing.
      lookup.answer(FOUND);
      await settle();
      expect(useTrip.getState().state).toBeNull();
    });

    it('and before another trip is opened over it', async () => {
      const { id, ctl } = opened();
      useTrip.getState().open({ version: 4, state: { ...blank(), trip: { ...blank().trip, id: 'other' } } });
      await settle();
      expect(readClosed()!.state.places[id]).toBeUndefined();
      expect(ctl.signal.aborted).toBe(true);
      expect(said).toEqual([]);
    });

    it('keeps a place named by then', async () => {
      const { id } = opened();
      patchPlace(id, { name: 'Our picnic spot' }, 'name');
      useTrip.getState().close();
      await settle();
      expect(readClosed()!.state.places[id]).toMatchObject({ name: 'Our picnic spot' });
    });
  });

  it('watches only until the menu first closes', async () => {
    const { id } = opened();
    patchPlace(id, { name: 'Kept' }, 'name');
    useUi.getState().openPanel(null);
    await settle();
    // Emptied and closed again later, it is the person's own place to delete.
    useUi.getState().openPanel({ kind: 'place', id });
    patchPlace(id, { name: '' });
    useUi.getState().openPanel(null);
    await settle();
    expect(places()[id]).toBeDefined();
  });
});
