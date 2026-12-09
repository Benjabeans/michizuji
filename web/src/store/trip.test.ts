import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CATEGORIES, DEFAULT_PARTS, NO_BOOKING, encodePath, hopIssue, hopOf, leftBehind } from '@shared';
import type { EventRoute, Place, RouteLeg, Transport, TripEvent, TripState } from '@shared';
import { clearTransport, deleteEvent, keepRoute, moveOffClock, moveToDay, patchEvent, redo, setTimes, undo } from './actions.ts';
import type { PickedRoute } from './actions.ts';
import { setNotifySink } from './notify.ts';
import type { Note } from './notify.ts';
import { tripFileOf, useTrip } from './trip.ts';

const DAY = '2030-05-02';
const YESTERDAY = '2030-05-01';
const NEXT = '2030-05-03';

// p1 to p2 is about 1.1 km; the hotel is another 1.1 km south of p1; `corner` is about 220 m north of p1.
type Spot = { lat: number; lng: number };
const spot = (id: string, lat: number, lng: number): Place & Spot => ({ id, name: id, nameLocal: '', lat, lng, address: '', url: '', notes: '', located: 'search' });
const P = { hotel: spot('hotel', 35, 139), p1: spot('p1', 35.01, 139), p2: spot('p2', 35.02, 139), corner: spot('corner', 35.012, 139) };
const at = (p: Spot): Spot => ({ lat: p.lat, lng: p.lng });

/** A walk to the station, then one train, as a route found for the stretch from one spot to another. */
function legs(from: Spot, to: Spot): RouteLeg[] {
  return [
    { mode: 'walk', line: '', code: '', toward: '', operator: '', from: '', to: 'Station', start: 595, end: 600, stops: 0, color: null, path: encodePath([[from.lat, from.lng], [from.lat, from.lng]]) },
    { mode: 'rail', line: 'Loop Line', code: 'L', toward: 'Harbour', operator: 'City Rail', from: 'Station', to: '', start: 600, end: 630, stops: 3, color: '#80c747', path: encodePath([[from.lat, from.lng], [to.lat, to.lng]]) },
  ];
}
const route = (from: Spot, to: Spot): EventRoute => ({ source: 'transitous', date: DAY, from: at(from), to: at(to), legs: legs(from, to) });
/** A route found and kept, with nothing else said about it. */
const kept = (from: Spot, to: Spot): Transport => ({ kind: 'route', title: '', start: null, end: null, estMin: null, route: route(from, to), cost: null, booking: NO_BOOKING, notes: '' });

function event(id: string, over: Partial<TripEvent>): TripEvent {
  return { id, date: DAY, pos: 'i', partId: null, start: null, end: null, estMin: null, title: '', categoryId: null, placeId: null, backupOf: null, cost: null, booking: NO_BOOKING, url: '', notes: '', ...over };
}

/**
 * The hotel both nights; a at p1 10:00–11:00, then b at p2 13:00–14:00. Every stretch has a
 * kept route: the hotel to a (on a), a to b (on b), and b back to the hotel (on the day).
 */
function plan(): TripState {
  return {
    trip: { id: 't', name: 'Test', tz: 'Asia/Tokyo', startDate: '2030-05-01', endDate: '2030-05-05', currency: 'USD', usesParts: true, parts: DEFAULT_PARTS, categories: DEFAULT_CATEGORIES },
    days: { [DAY]: { date: DAY, label: '', notes: '', outbound: kept(P.p2, P.hotel) } },
    events: {
      a: event('a', { pos: 'b', start: 600, end: 660, placeId: 'p1', inbound: kept(P.hotel, P.p1) }),
      b: event('b', { pos: 'c', start: 780, end: 840, placeId: 'p2', inbound: kept(P.p1, P.p2) }),
    },
    places: { ...P },
    stays: { h: { id: 'h', name: 'h', placeId: 'hotel', checkIn: YESTERDAY, nights: 2, cost: null, url: '', notes: '' } },
  };
}

const state = () => useTrip.getState().state!;
const open = (s: TripState) => useTrip.getState().open(tripFileOf(s));

/** What has been said to the person, oldest first. */
let said: Note[] = [];

beforeEach(() => {
  open(plan());
  said = [];
  setNotifySink((note) => said.push(note));
});

describe('a change that leaves a kept route behind', () => {
  it('takes the route away in the same step, so one undo brings both back', () => {
    const before = state();
    expect(setTimes('b', { start: 800 })).toBe(true);
    expect(state().events.b).toMatchObject({ start: 800, end: 840 });
    expect(state().events.b!.inbound).toBeUndefined();
    // The others still fit and stay.
    expect(state().events.a!.inbound).toEqual(before.events.a!.inbound);
    expect(state().days[DAY]!.outbound).toEqual(before.days[DAY]!.outbound);
    expect(useTrip.getState().past).toHaveLength(1);
    expect(useTrip.getState().undo()).toBe('Change time');
    expect(state()).toBe(before);
    expect(useTrip.getState().redo()).toBe('Change time');
    expect(state().events.b).toMatchObject({ start: 800 });
    expect(state().events.b!.inbound).toBeUndefined();
  });

  it('says which route went, with an Undo that brings back the whole change', () => {
    const before = state();
    setTimes('b', { start: 800 });
    expect(said).toHaveLength(1);
    expect(said[0]!.text).toBe('The kept route to p2 no longer fits the plan, so it was taken away. The way there is found again.');
    expect(said[0]!.action?.label).toBe('Undo');
    said[0]!.action!.run();
    expect(state()).toBe(before);
    expect(useTrip.getState().past).toHaveLength(0);
    // Redo brings the change back, routes and all, as one step.
    expect(useTrip.getState().redo()).toBe('Change time');
    expect(state().events.b!.inbound).toBeUndefined();
  });

  it('counts the routes when more than one goes', () => {
    patchEvent('b', { placeId: 'corner' });
    expect(state().events.b!.inbound).toBeUndefined();
    expect(state().days[DAY]).toBeUndefined();
    expect(said.map((n) => n.text)).toEqual(['2 kept routes no longer fit the plan, so they were taken away. Those stretches are found again.']);
    said[0]!.action!.run();
    expect(state()).toEqual(plan());
  });

  it('names the stay for the way back to it', () => {
    setTimes('b', { end: 900 });
    expect(state().events.b!.inbound).toBeDefined();
    expect(state().days[DAY]).toBeUndefined();
    expect(said.map((n) => n.text)).toEqual(['The kept route to h no longer fits the plan, so it was taken away. The way there is found again.']);
  });

  it('after later edits, its Undo takes back only that change and leaves the later ones', () => {
    const before = state();
    moveToDay('b', NEXT);
    expect(state().events.b).toMatchObject({ date: NEXT });
    expect(state().events.b!.inbound).toBeUndefined();
    patchEvent('a', { notes: 'Bring cash' });
    said[0]!.action!.run();
    expect(state().events.b).toEqual(before.events.b);
    expect(state().days[DAY]).toEqual(before.days[DAY]);
    expect(state().events.a).toEqual({ ...before.events.a!, notes: 'Bring cash' });
    // As a step of its own, with nothing more said.
    expect(useTrip.getState().past.map((s) => s.label)).toEqual(['Move to another day', 'Edit event', 'Put the route back']);
    expect(said).toHaveLength(1);
  });

  it('its Undo, after later edits, leaves away a route it would bring back that no longer fits', () => {
    const before = state();
    setTimes('b', { start: 800 });
    // b is then moved to another place: the route found to p2 is not the way there any more.
    patchEvent('b', { placeId: 'corner' });
    said[0]!.action!.run();
    expect(state().events.b).toMatchObject({ start: 780, placeId: 'corner' });
    expect(state().events.b!.inbound).toBeUndefined();
    // What it brings back that fits comes back.
    expect(state().events.a!.inbound).toEqual(before.events.a!.inbound);
    // And so does a route that still fits.
    open(plan());
    said = [];
    setTimes('b', { start: 800 });
    patchEvent('a', { notes: 'Bring cash' });
    said[0]!.action!.run();
    expect(state().events.b!.inbound).toEqual(before.events.b!.inbound);
  });

  it('its Undo does nothing once another trip is open', () => {
    setTimes('b', { start: 800 });
    // Another trip, with an event of the same id at another time.
    const other = plan();
    other.trip = { ...other.trip, id: 'u', name: 'Another' };
    other.events.b = { ...other.events.b!, start: 720, end: 760 };
    open(other);
    const opened = useTrip.getState();
    said[0]!.action!.run();
    expect(useTrip.getState()).toBe(opened);
    // Nor with no trip open.
    useTrip.getState().close();
    said[0]!.action!.run();
    expect(useTrip.getState().state).toBeNull();
  });

  // One message shows at a time, so a change with a message of its own covers the store's:
  // it has to say the route went too, and its Undo is for both.
  it('a change with its own message says there that the route went too', () => {
    const before = state();
    deleteEvent('a');
    expect(state().events.b!.inbound).toBeUndefined();
    expect(said.at(-1)!.text).toBe('Deleted p1. The kept route to p2 no longer fits, so it went too.');
    said.at(-1)!.action!.run();
    expect(state()).toEqual(before);
  });

  it("a change's own message has an Undo that does nothing once another trip is open", () => {
    deleteEvent('a');
    const other = plan();
    other.trip = { ...other.trip, id: 'u', name: 'Another' };
    delete other.events.a;
    open(other);
    const opened = useTrip.getState();
    said.at(-1)!.action!.run();
    expect(useTrip.getState()).toBe(opened);
  });

  it('and counts them when several went', () => {
    // Off the clock, b has no start for the way there and no end for the way back.
    moveOffClock('b', { date: DAY, index: 0 });
    expect(state().events.b!.inbound).toBeUndefined();
    expect(state().days[DAY]).toBeUndefined();
    expect(said.at(-1)!.text).toBe('p2 has no set time now. 2 kept routes no longer fit, so they went too.');
  });

  it('a later message about a change that took no route says nothing of it', () => {
    // The first change takes the route to b; the next one, with a message of its own, takes none.
    setTimes('b', { start: 790 });
    expect(state().events.b!.inbound).toBeUndefined();
    clearTransport({ kind: 'event', id: 'a' });
    expect(said.at(-1)!.text).toBe('Removed. This stretch follows the plan again.');
  });

  it('says nothing, and takes nothing, when every kept route still fits', () => {
    const before = state();
    patchEvent('a', { notes: 'Bring cash' });
    setTimes('a', { end: 700 });
    expect(said).toEqual([]);
    for (const id of ['a', 'b']) expect(state().events[id]!.inbound).toEqual(before.events[id]!.inbound);
    expect(state().days[DAY]).toEqual(before.days[DAY]);
  });

  it('leaves a booked route, and transport typed by hand, for the person to see', () => {
    const s = plan();
    s.events.b = { ...s.events.b!, inbound: { ...s.events.b!.inbound!, booking: { ...NO_BOOKING, status: 'booked', ref: 'X1' } } };
    s.days[DAY] = { ...s.days[DAY]!, outbound: { ...kept(P.p2, P.hotel), kind: 'own', title: 'Taxi', route: null } };
    open(s);
    patchEvent('b', { placeId: 'corner' });
    expect(state().events.b!.inbound).toEqual(s.events.b!.inbound);
    expect(state().days[DAY]).toEqual(s.days[DAY]);
    expect(said).toEqual([]);
  });

  it('does not happen on undo or redo, which put back exactly what was', () => {
    // b holds a route found for where its place is about to be pinned: it does not fit yet.
    const s = plan();
    s.days = {};
    s.events.b = { ...s.events.b!, inbound: kept(P.p1, { lat: 35.03, lng: 139 }) };
    open(s);
    const before = state();
    patchEvent('a', { title: 'Garden' });
    useTrip.getState().dispatch({ t: 'place.patch', id: 'p2', patch: { lat: 35.03 } });
    const moved = state();
    // The pin moved to where the route goes: it fits now, and nothing was taken.
    expect(moved.events.b!.inbound).toEqual(s.events.b!.inbound);
    expect(said).toEqual([]);
    // Stepping back would leave it behind if anything but the person's own change ran it...
    expect(leftBehind(moved, useTrip.getState().past.at(-1)!.state)).toHaveLength(1);
    // ...but undo puts back exactly what was, and says nothing of routes.
    undo();
    expect(state().events.b!.inbound).toEqual(s.events.b!.inbound);
    undo();
    expect(state()).toBe(before);
    redo();
    redo();
    expect(state()).toBe(moved);
    expect(said.map((n) => n.text)).toEqual(['Undid: edit', 'Undid: edit event', 'Redid: edit event', 'Redid: edit']);
  });
});

describe('keeping a route', () => {
  const picked = (from: Spot, to: Spot, keep = true): PickedRoute => ({ start: 595, end: 630, legs: legs(from, to), date: DAY, from: at(from), to: at(to), keep });

  it('keeps it on the stop it arrives at until that stop is moved', () => {
    const s = plan();
    delete s.events.b!.inbound;
    open(s);
    expect(keepRoute({ kind: 'event', id: 'b' }, picked(P.p1, P.p2))).toBe(true);
    expect(state().events.b!.inbound).toMatchObject({ kind: 'route', start: 595, end: 630, route: { date: DAY, from: at(P.p1), to: at(P.p2) } });
    expect(said.map((n) => n.text)).toEqual(['Route kept. It stays until its stop is moved.']);
    // Moving the stop takes it away again.
    setTimes('b', { start: 810 });
    expect(state().events.b!.inbound).toBeUndefined();
    expect(said.at(-1)!.text).toBe('The kept route to p2 no longer fits the plan, so it was taken away. The way there is found again.');
  });

  it("keeps the way to the night's stay on the day", () => {
    const s = plan();
    s.days = {};
    open(s);
    expect(keepRoute({ kind: 'day', date: DAY }, picked(P.p2, P.hotel), { quiet: true })).toBe(true);
    expect(state().days[DAY]!.outbound).toMatchObject({ kind: 'route', route: { from: at(P.p2), to: at(P.hotel) } });
    expect(said).toEqual([]);
  });

  it('keeps the times of the way back after a stop that runs past midnight, and checks them against the stop', () => {
    const s = plan();
    s.days = {};
    s.events.b = { ...s.events.b!, start: 1380, end: 1440 };
    open(s);
    const day = { kind: 'day', date: DAY } as const;
    // 00:05 to 00:25 the night after.
    expect(keepRoute(day, { ...picked(P.p2, P.hotel), start: 1445, end: 1465 })).toBe(true);
    expect(state().days[DAY]!.outbound).toMatchObject({ kind: 'route', start: 1445, end: 1465 });
    expect(hopIssue(hopOf(state(), day)!.hop)).toBeNull();
    // One that only keeps its times says so when the stop runs on past them.
    expect(keepRoute(day, { ...picked(P.p2, P.hotel, false), start: 1445, end: 1465 })).toBe(true);
    setTimes('b', { end: 1460 });
    expect(state().days[DAY]!.outbound).toMatchObject({ kind: 'own', start: 1445, end: 1465 });
    expect(hopIssue(hopOf(state(), day)!.hop)).toEqual({ kind: 'early', minutes: 15 });
  });

  it("keeps only the times of a route whose source can't be kept, and lets the plan move around them", () => {
    const s = plan();
    delete s.events.b!.inbound;
    open(s);
    keepRoute({ kind: 'event', id: 'b' }, picked(P.p1, P.p2, false));
    expect(state().events.b!.inbound).toMatchObject({ kind: 'own', title: 'Walk → L', route: null, start: 595, end: 630 });
    setTimes('b', { start: 810 });
    expect(state().events.b!.inbound).toMatchObject({ kind: 'own', start: 595 });
  });
});

describe('the way in to a day reached from outside the plan', () => {
  const flight: Transport = { ...kept(P.p1, P.p2), kind: 'own', title: 'Flight in', route: null, start: 540, end: 660 };
  /** The day is the first night at the hotel, with the flight in saved on it and no stops. */
  function arriving(): TripState {
    const s = plan();
    s.events = {};
    s.stays.h = { ...s.stays.h!, checkIn: DAY };
    s.days[DAY] = { date: DAY, label: '', notes: '', outbound: flight };
    return s;
  }

  it('moves to the first stop put in the day, and back when it goes, each time in the same step as the change', () => {
    open(arriving());
    const before = state();
    useTrip.getState().dispatch({ t: 'event.put', event: event('a', { start: 720, end: 780, placeId: 'p1' }) }, { label: 'Add event' });
    expect(state().events.a!.inbound).toEqual(flight);
    expect(state().days[DAY]).toBeUndefined();
    const added = state();
    deleteEvent('a');
    expect(state().days[DAY]!.outbound).toEqual(flight);
    expect(useTrip.getState().undo()).toBe('Delete event');
    expect(state()).toBe(added);
    expect(useTrip.getState().undo()).toBe('Add event');
    expect(state()).toBe(before);
  });
});

describe('a change that finishes the step before it (fold)', () => {
  const store = () => useTrip.getState();
  const labels = () => store().past.map((step) => step.label);
  const note = (id: string, notes: string) => ({ t: 'place.patch' as const, id, patch: { notes } });

  it('adds no step: one undo takes both back, under the label of the step it finished', () => {
    const before = state();
    store().dispatch(note('p1', 'one'), { label: 'Add place' });
    expect(store().dispatch({ t: 'place.patch', id: 'p1', patch: { address: 'two' } }, { label: 'Edit place', fold: true })).toBe(true);
    expect(state().places.p1).toMatchObject({ notes: 'one', address: 'two' });
    expect(labels()).toEqual(['Add place']);
    expect(store().undo()).toBe('Add place');
    expect(state()).toBe(before);
    expect(store().redo()).toBe('Add place');
    expect(state().places.p1).toMatchObject({ notes: 'one', address: 'two' });
  });

  it('is a step of its own, with its own label, when there is none before it', () => {
    const before = state();
    store().dispatch(note('p1', 'one'), { label: 'Edit place', fold: true });
    expect(labels()).toEqual(['Edit place']);
    expect(store().undo()).toBe('Edit place');
    expect(state()).toBe(before);
  });

  it('clears what could be redone, like any change', () => {
    const before = state();
    store().dispatch(note('p1', 'one'), { label: 'First' });
    store().dispatch(note('p2', 'two'), { label: 'Second' });
    store().undo();
    expect(store().future).toHaveLength(1);
    store().dispatch(note('p2', 'three'), { label: 'Folded', fold: true });
    expect(store().future).toEqual([]);
    expect(store().redo()).toBeNull();
    expect(labels()).toEqual(['First']);
    expect(store().undo()).toBe('First');
    expect(state()).toBe(before);
  });

  it('leaves no merge key behind but its own, so later typing is not folded in by accident', () => {
    patchEvent('a', { notes: 'x' }, 'notes');
    patchEvent('a', { notes: 'xy' }, 'notes');
    expect(labels()).toEqual(['Edit event']);
    store().dispatch(note('p1', 'found'), { label: 'Edit place', fold: true });
    // The same field typed in again, straight after: a step of its own now.
    patchEvent('a', { notes: 'xyz' }, 'notes');
    expect(labels()).toEqual(['Edit event', 'Edit event']);
    store().undo();
    expect(state().events.a!.notes).toBe('xy');
    expect(state().places.p1!.notes).toBe('found');

    // A fold that passes a merge key is followed by edits with that key, as any edit is.
    store().dispatch(note('p2', 'a'), { label: 'Edit place' });
    store().dispatch(note('p2', 'ab'), { label: 'Edit place', fold: true, merge: 'place:p2:notes' });
    store().dispatch(note('p2', 'abc'), { label: 'Edit place', merge: 'place:p2:notes' });
    expect(labels()).toEqual(['Edit event', 'Edit place']);
  });
});
