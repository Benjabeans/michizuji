/**
 * A trip saved as a file opens again as it was. Each trip here is made with the planner's own
 * actions, saved the way "Save a copy as a file" writes it, and read back the way "Open a trip
 * file" reads it.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CATEGORIES, DEFAULT_PARTS, NO_BOOKING, encodePath, ownTransport } from '@shared';
import type { RouteLeg, Transport, TripState } from '@shared';
import { addBackup, addEvent, addStay, patchDay, patchTrip, setParts, setTransport } from '../store/actions.ts';
import { setNotifySink } from '../store/notify.ts';
import { tripFileOf, useTrip, useUpgrade } from '../store/trip.ts';
import { readTripText } from './files.ts';

const DAY = '2030-05-02';
const LAST = '2030-05-05';

function blank(): TripState {
  return {
    trip: { id: 't', name: 'Test', tz: 'Asia/Tokyo', startDate: '2030-05-01', endDate: LAST, currency: 'USD', usesParts: true, parts: DEFAULT_PARTS, categories: DEFAULT_CATEGORIES },
    days: {},
    events: {},
    places: {},
    stays: {},
  };
}

const state = () => useTrip.getState().state!;

/** Saved as "Save a copy as a file" writes it, then read as "Open a trip file" reads it. */
function saveAndOpen(): TripState {
  const text = JSON.stringify(tripFileOf(state()), null, 2);
  return readTripText(text).state;
}

/** The order keys of the day's events that more than one event has. */
function sharedKeys(date: string): string[] {
  const count = new Map<string, number>();
  for (const e of Object.values(state().events)) if (e.date === date) count.set(e.pos, (count.get(e.pos) ?? 0) + 1);
  return [...count].filter(([, n]) => n > 1).map(([pos]) => pos);
}

/**
 * A day planned across its parts, as a person does: something in the morning, a flexible
 * time in the evening with a taxi to it, a backup for that, and something at any time.
 */
function planADay(): void {
  addEvent({ date: DAY, partId: 'morning', title: 'Market' }, { select: false });
  const dinner = addEvent({ date: DAY, start: 1110, end: 1200, flexible: true, title: 'Dinner' }, { select: false });
  setTransport({ kind: 'event', id: dinner }, { ...ownTransport('Taxi'), estMin: 20 });
  addBackup(dinner);
  addEvent({ date: DAY, title: 'Postcards' }, { select: false });
  patchDay(DAY, { notes: 'Rain likely' });
}

beforeEach(() => {
  useTrip.getState().open({ version: 4, state: blank() });
  setNotifySink(() => {});
});

describe('a trip saved as a file', () => {
  it('opens again unchanged when events in different parts of a day share an order key', () => {
    planADay();
    // Each part makes its own keys, so the first event in each part gets the same one.
    expect(sharedKeys(DAY)).not.toEqual([]);
    expect(saveAndOpen()).toEqual(state());
  });

  it('opens again unchanged after the parts of the day are turned off or changed', () => {
    planADay();
    patchTrip({ usesParts: false });
    expect(saveAndOpen()).toEqual(state());
    patchTrip({ usesParts: true });
    // The evening now starts later, so the dinner moves into the afternoon beside what is there.
    addEvent({ date: DAY, partId: 'afternoon', title: 'Garden' }, { select: false });
    setParts(DEFAULT_PARTS.map((p) => (p.id === 'evening' ? { ...p, from: 19 * 60 } : p)), 'Change when a part starts');
    expect(saveAndOpen()).toEqual(state());
  });

  it('opens again unchanged with events, stays and day notes left outside narrowed dates', () => {
    addEvent({ date: LAST, partId: 'midday', title: 'Last lunch' }, { select: false });
    addStay('2030-05-04');
    patchDay(LAST, { notes: 'Check out early' });
    expect(patchTrip({ endDate: '2030-05-03' })).toBe(true);
    expect(state().trip.endDate).toBe('2030-05-03');
    expect(saveAndOpen()).toEqual(state());
  });

  it('opens again unchanged with a found route whose long stop name was cut short', () => {
    const dinner = addEvent({ date: DAY, start: 1110, title: 'Dinner' }, { select: false });
    // 119 letters, then a space where a name is cut to the 120 kept.
    const long = `${'Harbour'.repeat(17)} Gate`;
    const legs: RouteLeg[] = [{ mode: 'rail', line: 'Loop Line', code: 'L', toward: long, operator: 'City Rail', from: 'Station', to: long, start: 1080, end: 1100, stops: 3, color: '#80c747', path: encodePath([[35, 139], [35.01, 139]]) }];
    const ride: Transport = { kind: 'route', title: '', start: null, end: null, estMin: null, route: { source: 'transitous', date: DAY, from: { lat: 35, lng: 139 }, to: { lat: 35.01, lng: 139 }, legs }, cost: null, booking: NO_BOOKING, notes: '' };
    setTransport({ kind: 'event', id: dinner }, ride);
    // The way back to the night's stay.
    setTransport({ kind: 'day', date: DAY }, ride);
    expect(state().days[DAY]!.outbound?.route?.legs[0]?.to).toBe('Harbour'.repeat(17));
    expect(saveAndOpen()).toEqual(state());
  });
});

describe('a trip file edited by hand', () => {
  it('is refused with what is wrong and what to do', () => {
    addEvent({ date: DAY, partId: 'morning', title: 'Market' }, { select: false });
    const file = tripFileOf(state());
    const id = Object.keys(file.state.events)[0]!;
    file.state.events[id]!.placeId = 'pl-gone';
    expect(() => readTripText(JSON.stringify(file))).toThrow(
      `That trip file has a problem: event "Market" (${id}) points at place "pl-gone", which does not exist. Fix it in the file, then open the file again.`,
    );
    file.state.events[id]!.start = 2000;
    expect(() => readTripText(JSON.stringify(file))).toThrow(/^That trip file has 2 problems\. The first: event "Market" .*\. Fix them in the file, then open the file again\.$/);
  });

  it('from before blocks were called by their place notes what bringing it up to date changed only once it is taken', () => {
    const place = { id: 'kajo', name: 'Kajo Park', nameLocal: '', lat: 35, lng: 139, address: '', url: '', notes: '', located: 'search' };
    const block = { id: 'a', date: DAY, pos: 'i', partId: null, start: null, end: null, estMin: null, title: 'Kajo', titleLocal: '', categoryId: 'activity', placeId: 'kajo', backupOf: null, cost: null, booking: NO_BOOKING, url: '', notes: '' };
    const file = { version: 2, state: { ...blank(), trip: { ...blank().trip, id: 'old' }, places: { kajo: place }, events: { a: block, b: { ...block, id: 'b', pos: 'j', placeId: 'pl-gone' } } } };
    expect(() => readTripText(JSON.stringify(file))).toThrow(/^That trip file has a problem: /);
    expect(useUpgrade.getState().notes.old).toBeUndefined();
    // Put right, it opens, and what changed is told.
    delete (file.state.events as Record<string, unknown>).b;
    expect(readTripText(JSON.stringify(file)).state.events.a).toMatchObject({ title: '', placeId: 'kajo' });
    expect(useUpgrade.getState().notes.old).toEqual([{ date: DAY, title: 'Kajo', what: 'named', text: '"Kajo" is now called by its place, Kajo Park.' }]);
  });

  it('is refused when it is not a trip at all', () => {
    expect(() => readTripText('{ "these are": "notes" }')).toThrow('That file is not a trip saved from this app');
    expect(() => readTripText('not json')).toThrow('That file is not a trip saved from this app');
  });
});
