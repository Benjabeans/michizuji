import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CATEGORIES, DEFAULT_PARTS, NO_BOOKING, groupItems, ownTransport } from '@shared';
import type { TripState } from '@shared';
import {
  addBackup,
  addBlock,
  addEvent,
  addStay,
  deleteEvent,
  dropBlankPlace,
  duplicateEvent,
  moveEvent,
  moveOffClock,
  moveToDay,
  moveToTime,
  nameNewPlace,
  nudgeTime,
  patchBooking,
  patchEvent,
  patchPlace,
  placeEvent,
  placeStay,
  schedulePlace,
  setFlexible,
  setTimes,
  setTransport,
  setWhen,
  useBackup,
  addPlace,
} from './actions.ts';
import { setNotifySink } from './notify.ts';
import type { Note } from './notify.ts';
import { useTrip } from './trip.ts';
import { useUi } from './ui.ts';

const DAY = '2030-05-02';
const NEXT = '2030-05-03';

function blank(): TripState {
  return {
    trip: {
      id: 't',
      name: 'Test',
      tz: 'Asia/Tokyo',
      startDate: '2030-05-01',
      endDate: '2030-05-05',
      currency: 'USD',
      usesParts: true,
      parts: DEFAULT_PARTS,
      categories: DEFAULT_CATEGORIES,
    },
    days: {},
    events: {},
    places: {},
    stays: {},
  };
}

const state = () => useTrip.getState().state!;
const ids = (date: string, part: string | null) => groupItems(state(), date, part).map((i) => i.event.id);
const titles = (date: string, part: string | null) => groupItems(state(), date, part).map((i) => i.event.title);

/** What the actions have said to the person, oldest first. */
let said: Note[] = [];

beforeEach(() => {
  useTrip.getState().open({ version: 4, state: blank() });
  said = [];
  setNotifySink((note) => said.push(note));
});

describe('adding', () => {
  it('puts new events at the end of their part, selected with the panel open', () => {
    const a = addEvent({ date: DAY, partId: 'morning', title: 'a' });
    const b = addEvent({ date: DAY, partId: 'morning', title: 'b' });
    expect(ids(DAY, 'morning')).toEqual([a, b]);
    expect(useUi.getState().panel).toEqual({ kind: 'event', id: b });
    expect(useUi.getState().selectedId).toBe(b);
  });

  it('files an event with a time by the clock', () => {
    addEvent({ date: DAY, start: 600, title: 'ten' });
    addEvent({ date: DAY, partId: 'morning', title: 'open' });
    addEvent({ date: DAY, start: 480, title: 'eight' });
    addEvent({ date: DAY, start: 540, title: 'nine' });
    expect(titles(DAY, 'morning')).toEqual(['eight', 'nine', 'ten', 'open']);
  });
});

describe('adding a block typed into a day', () => {
  it('adds it without opening the panel, with the category it was given or none', () => {
    const a = addBlock({ date: DAY, partId: 'evening', title: 'Dinner', categoryId: 'meal' });
    const b = addBlock({ date: DAY, partId: 'evening', title: 'Walk', categoryId: null });
    expect(ids(DAY, 'evening')).toEqual([a, b]);
    expect(state().events[a]).toMatchObject({ title: 'Dinner', categoryId: 'meal', placeId: null });
    expect(state().events[b]!.categoryId).toBeNull();
    expect(useUi.getState().panel).toBeNull();
  });

  it('adds a place found on the map and the block at it as one step', () => {
    const id = addBlock({ date: DAY, start: 720, categoryId: 'meal' }, { name: 'Nishiki Market', nameLocal: '錦市場', lat: 35.005, lng: 135.7649, located: 'search' });
    const ev = state().events[id]!;
    expect(ev).toMatchObject({ title: '', start: 720, categoryId: 'meal' });
    expect(state().places[ev.placeId!]).toMatchObject({ name: 'Nishiki Market', nameLocal: '錦市場', lat: 35.005, located: 'search' });
    useTrip.getState().undo();
    expect(state().events[id]).toBeUndefined();
    expect(Object.keys(state().places)).toEqual([]);
  });

  it('puts an event at a new place as one step', () => {
    const id = addBlock({ date: DAY, title: 'Lunch' });
    const placeId = placeEvent(id, { name: 'Somewhere new' });
    expect(state().events[id]!.placeId).toBe(placeId);
    expect(state().places[placeId]).toMatchObject({ name: 'Somewhere new', lat: null, located: 'none' });
    useTrip.getState().undo();
    expect(state().events[id]!.placeId).toBeNull();
    expect(state().places[placeId]).toBeUndefined();
  });

  it('adds a block with no category to a trip that has none', () => {
    useTrip.getState().open({ version: 4, state: { ...blank(), trip: { ...blank().trip, categories: [] } } });
    const id = addEvent({ date: DAY });
    expect(state().events[id]!.categoryId).toBeNull();
  });
});

describe('setWhen', () => {
  it('moves an event to the part its new time falls in, and back to a part keeping its length', () => {
    const id = addEvent({ date: DAY, partId: 'morning', title: 'x' });
    setWhen(id, { kind: 'fixed', start: 1080, end: 1170 });
    expect(ids(DAY, 'evening')).toEqual([id]);
    setWhen(id, { kind: 'part', partId: 'night' });
    expect(state().events[id]).toMatchObject({ start: null, end: null, partId: 'night', estMin: 90 });
    setWhen(id, { kind: 'open' });
    expect(ids(DAY, null)).toEqual([id]);
    expect(state().events[id]?.estMin).toBe(90);
  });

  it('sits a newly timed event among the times already there', () => {
    addEvent({ date: DAY, start: 480, title: 'eight' });
    addEvent({ date: DAY, partId: 'morning', title: 'open' });
    addEvent({ date: DAY, start: 600, title: 'ten' });
    const id = addEvent({ date: DAY, partId: 'evening', title: 'nine' });
    setWhen(id, { kind: 'fixed', start: 540, end: null });
    // 'ten' was filed straight after 'eight' when it was added, so 'open' is last.
    expect(titles(DAY, 'morning')).toEqual(['eight', 'nine', 'ten', 'open']);
  });

  it('makes a first time a flexible one, and leaves a time that is changed as it was', () => {
    const open = addEvent({ date: DAY, partId: 'morning', title: 'open' });
    setWhen(open, { kind: 'fixed', start: 600, end: 660 });
    expect(state().events[open]).toMatchObject({ start: 600, end: 660, flexible: true });
    // A flexible time that is changed stays flexible...
    setWhen(open, { kind: 'fixed', start: 630, end: 690 });
    expect(state().events[open]).toMatchObject({ start: 630, flexible: true });
    // ...and a fixed one stays fixed.
    const fixed = addEvent({ date: DAY, start: 540, title: 'fixed' });
    setWhen(fixed, { kind: 'fixed', start: 570, end: null });
    expect(state().events[fixed]?.start).toBe(570);
    expect('flexible' in state().events[fixed]!).toBe(false);
    // With no time there is nothing to be flexible about, and the next time is a first one again.
    setWhen(open, { kind: 'part', partId: 'evening' });
    expect('flexible' in state().events[open]!).toBe(false);
    setWhen(open, { kind: 'fixed', start: 1080, end: null });
    expect(state().events[open]).toMatchObject({ start: 1080, flexible: true });
    setWhen(open, { kind: 'open' });
    expect('flexible' in state().events[open]!).toBe(false);
  });
});

describe('moving', () => {
  it('reorders inside a part and moves between parts and days', () => {
    const a = addEvent({ date: DAY, partId: 'morning', title: 'a' });
    const b = addEvent({ date: DAY, partId: 'morning', title: 'b' });
    const c = addEvent({ date: DAY, partId: 'morning', title: 'c' });
    expect(moveEvent(c, { date: DAY, partId: 'morning', index: 0 })).toBe('moved');
    expect(ids(DAY, 'morning')).toEqual([c, a, b]);
    expect(moveEvent(a, { date: NEXT, partId: 'evening', index: 0 })).toBe('moved');
    expect(ids(DAY, 'morning')).toEqual([c, b]);
    expect(ids(NEXT, 'evening')).toEqual([a]);
    expect(state().events[a]).toMatchObject({ date: NEXT, partId: 'evening' });
  });

  it('keeps a fixed-time event in its own part within the day, but lets it change day', () => {
    const id = addEvent({ date: DAY, start: 540, title: 'nine' });
    expect(moveEvent(id, { date: DAY, partId: 'evening', index: 0 })).toBe('kept-part');
    expect(ids(DAY, 'morning')).toEqual([id]);
    expect(moveEvent(id, { date: NEXT, partId: 'evening', index: 0 })).toBe('moved');
    expect(ids(NEXT, 'morning')).toEqual([id]);
    expect(state().events[id]?.start).toBe(540);
  });

  it('puts an event with a flexible time where it is dropped, and keeps the time while the clock agrees', () => {
    const nine = addEvent({ date: DAY, start: 540, title: 'nine' });
    const open = addEvent({ date: DAY, partId: 'morning', title: 'open' });
    const ten = addEvent({ date: DAY, start: 600, estMin: 30, flexible: true, title: 'ten' });
    expect(ids(DAY, 'morning')).toEqual([nine, ten, open]);
    // Past an event with no time: the clock has nothing to say.
    expect(moveEvent(ten, { date: DAY, partId: 'morning', index: 2 })).toBe('moved');
    expect(ids(DAY, 'morning')).toEqual([nine, open, ten]);
    expect(state().events[ten]).toMatchObject({ start: 600, estMin: 30, flexible: true });
    expect(moveEvent(ten, { date: DAY, partId: 'morning', index: 1 })).toBe('moved');
    expect(ids(DAY, 'morning')).toEqual([nine, ten, open]);
    expect(state().events[ten]?.start).toBe(600);
    // To another day, into the part its time is in, at a place the clock agrees with.
    const eleven = addEvent({ date: NEXT, start: 650, title: 'eleven' });
    expect(moveEvent(ten, { date: NEXT, partId: 'morning', index: 0 })).toBe('moved');
    expect(ids(NEXT, 'morning')).toEqual([ten, eleven]);
    expect(state().events[ten]).toMatchObject({ date: NEXT, start: 600, flexible: true });
  });

  it('lets a flexible time go, and keeps the length, where the clock does not agree', () => {
    const nine = addEvent({ date: DAY, start: 540, title: 'nine' });
    const ten = addEvent({ date: DAY, start: 600, end: 690, flexible: true, title: 'ten' });
    // Ahead of something earlier.
    expect(moveEvent(ten, { date: DAY, partId: 'morning', index: 0 })).toBe('untimed');
    expect(ids(DAY, 'morning')).toEqual([ten, nine]);
    expect(state().events[ten]).toMatchObject({ start: null, end: null, estMin: 90, partId: 'morning' });
    expect('flexible' in state().events[ten]!).toBe(false);
    expect(said.map((n) => n.text)).toEqual(['ten has no set time now']);
    // The message's way back gives it all back.
    said[0]!.action!.run();
    expect(state().events[ten]).toMatchObject({ start: 600, end: 690, flexible: true });
    expect(ids(DAY, 'morning')).toEqual([nine, ten]);
    // Into another part of the day.
    expect(moveEvent(ten, { date: DAY, partId: 'evening', index: 0 })).toBe('untimed');
    expect(ids(DAY, 'evening')).toEqual([ten]);
    expect(state().events[ten]).toMatchObject({ start: null, estMin: 90, partId: 'evening' });
  });

  it('lets a flexible time with a rough length go the same way, and one with no length keeps none', () => {
    const nine = addEvent({ date: DAY, start: 540, title: 'nine' });
    const rough = addEvent({ date: DAY, start: 600, estMin: 30, flexible: true, title: 'rough' });
    const bare = addEvent({ date: DAY, start: 630, flexible: true, title: 'bare' });
    expect(moveEvent(rough, { date: DAY, partId: 'morning', index: 0 })).toBe('untimed');
    expect(moveEvent(bare, { date: DAY, partId: 'morning', index: 0 })).toBe('untimed');
    expect(ids(DAY, 'morning')).toEqual([bare, rough, nine]);
    expect(state().events[rough]).toMatchObject({ start: null, estMin: 30 });
    expect(state().events[bare]).toMatchObject({ start: null, estMin: null });
  });

  it('a time made fixed again stays in the order of the clock', () => {
    const nine = addEvent({ date: DAY, start: 540, title: 'nine' });
    const ten = addEvent({ date: DAY, start: 600, flexible: true, title: 'ten' });
    expect(setFlexible(ten, false)).toBe(true);
    expect('flexible' in state().events[ten]!).toBe(false);
    expect(setFlexible(ten, false)).toBe(false);
    expect(moveEvent(ten, { date: DAY, partId: 'morning', index: 0 })).toBe('moved');
    expect(ids(DAY, 'morning')).toEqual([nine, ten]);
    expect(moveEvent(ten, { date: DAY, partId: 'evening', index: 0 })).toBe('kept-part');
    expect(state().events[ten]?.start).toBe(600);
    expect(setFlexible(ten, true)).toBe(true);
    expect(state().events[ten]?.flexible).toBe(true);
    // Nothing to make flexible with no time.
    const open = addEvent({ date: DAY, partId: 'morning', title: 'open' });
    expect(setFlexible(open, true)).toBe(false);
  });

  it('turns a dragged backup into an event of its own', () => {
    const main = addEvent({ date: DAY, partId: 'evening', title: 'main' });
    const alt = addBackup(main)!;
    expect(state().events[alt]?.backupOf).toBe(main);
    moveEvent(alt, { date: DAY, partId: 'midday', index: 0 });
    expect(state().events[alt]).toMatchObject({ backupOf: null, partId: 'midday' });
  });

  it('moves to another day and shows that day', () => {
    const id = addEvent({ date: DAY, partId: 'morning', title: 'a' });
    moveToDay(id, NEXT);
    expect(ids(NEXT, 'morning')).toEqual([id]);
    expect(useUi.getState().day).toBe(NEXT);
  });
});

describe('on the timeline', () => {
  it('a drop at a time fixes the event there and keeps how long it is', () => {
    const id = addEvent({ date: DAY, start: 600, end: 690, title: 'ten' });
    expect(moveToTime(id, { date: NEXT, start: 840 })).toBe(true);
    expect(state().events[id]).toMatchObject({ date: NEXT, start: 840, end: 930 });
    expect(ids(NEXT, 'afternoon')).toEqual([id]);
  });

  it('a block with no time gets one, files by the clock, and keeps its rough length', () => {
    addEvent({ date: DAY, start: 480, title: 'eight' });
    addEvent({ date: DAY, start: 600, title: 'ten' });
    const id = addEvent({ date: DAY, partId: 'evening', estMin: 45, title: 'loose' });
    moveToTime(id, { date: DAY, start: 540 });
    expect(state().events[id]).toMatchObject({ start: 540, end: null, estMin: 45 });
    expect(titles(DAY, 'morning')).toEqual(['eight', 'loose', 'ten']);
  });

  it('a backup dropped at a time becomes an event of its own', () => {
    const main = addEvent({ date: DAY, start: 720, end: 780, title: 'main' });
    const alt = addBackup(main)!;
    moveToTime(alt, { date: DAY, start: 900 });
    expect(state().events[alt]).toMatchObject({ backupOf: null, start: 900 });
    expect(ids(DAY, 'afternoon')).toEqual([alt]);
  });

  it('a drop on the same time changes nothing', () => {
    const id = addEvent({ date: DAY, start: 600, end: 660, title: 'ten' });
    const before = state();
    expect(moveToTime(id, { date: DAY, start: 600 })).toBe(false);
    expect(state()).toBe(before);
  });

  it('the keyboard moves a fixed event along the clock, its end with it, and stops at the ends of the day', () => {
    const id = addEvent({ date: DAY, start: 600, end: 660, title: 'ten' });
    nudgeTime(id, 15);
    expect(state().events[id]).toMatchObject({ start: 615, end: 675 });
    nudgeTime(id, -15);
    nudgeTime(id, -15);
    expect(state().events[id]).toMatchObject({ start: 585, end: 645 });
    const early = addEvent({ date: DAY, start: 5, title: 'early' });
    nudgeTime(early, -15);
    expect(state().events[early]?.start).toBe(0);
    const open = addEvent({ date: DAY, partId: 'morning', title: 'open' });
    nudgeTime(open, 15);
    expect(state().events[open]?.start).toBeNull();
  });

  it('a drop on the row above the grid takes an event off the clock, where it was dropped', () => {
    const a = addEvent({ date: DAY, title: 'a' });
    const b = addEvent({ date: DAY, title: 'b' });
    const id = addEvent({ date: DAY, start: 600, end: 690, title: 'ten' });
    expect(moveOffClock(id, { date: DAY, index: 1 })).toBe(true);
    expect(state().events[id]).toMatchObject({ start: null, end: null, partId: null, estMin: 90 });
    expect(ids(DAY, null)).toEqual([a, id, b]);
    useTrip.getState().undo();
    expect(state().events[id]).toMatchObject({ start: 600, end: 690 });
  });

  it('a dragged foot changes the end, or the rough length, and nothing else', () => {
    const id = addEvent({ date: DAY, start: 600, end: 660, title: 'ten' });
    const before = state().events[id]!;
    expect(setTimes(id, { end: 705 })).toBe(true);
    expect(state().events[id]).toEqual({ ...before, end: 705 });
    const loose = addEvent({ date: DAY, partId: 'evening', title: 'loose' });
    expect(setTimes(loose, { estMin: 45 })).toBe(true);
    expect(state().events[loose]).toMatchObject({ start: null, partId: 'evening', estMin: 45 });
    expect(setTimes(loose, { estMin: 45 })).toBe(false);
  });

  it('a dragged top changes the start, files the event by the clock again, and is one step to undo', () => {
    addEvent({ date: DAY, start: 480, title: 'eight' });
    const id = addEvent({ date: DAY, start: 600, end: 690, title: 'ten' });
    addEvent({ date: DAY, start: 630, title: 'half past' });
    expect(titles(DAY, 'morning')).toEqual(['eight', 'ten', 'half past']);
    setTimes(id, { start: 645 });
    expect(state().events[id]).toMatchObject({ start: 645, end: 690 });
    expect(titles(DAY, 'morning')).toEqual(['eight', 'half past', 'ten']);
    // Past the start of the next part of the day, it is under that part.
    const late = addEvent({ date: DAY, start: 640, end: 760, title: 'long' });
    setTimes(late, { start: 670 });
    expect(titles(DAY, 'midday')).toEqual(['long']);
    useTrip.getState().undo();
    expect(state().events[late]).toMatchObject({ start: 640, end: 760 });
    expect(titles(DAY, 'midday')).toEqual([]);
  });

  it('a candidate place dropped at a time is planned at it, with a flexible time', () => {
    const place = addPlace({ name: 'Tower' });
    const id = schedulePlace(place, { date: DAY, partId: null, start: 915, estMin: 30 })!;
    expect(state().events[id]).toMatchObject({ placeId: place, start: 915, end: null, estMin: 30, flexible: true });
    expect(ids(DAY, 'afternoon')).toEqual([id]);
  });

  it('a first time given by a drop is a flexible one; a time it had stays as it was', () => {
    const open = addEvent({ date: DAY, partId: 'morning', estMin: 45, title: 'open' });
    expect(moveToTime(open, { date: DAY, start: 840 })).toBe(true);
    expect(state().events[open]).toMatchObject({ start: 840, end: null, estMin: 45, flexible: true });
    expect(moveToTime(open, { date: DAY, start: 900 })).toBe(true);
    expect(state().events[open]).toMatchObject({ start: 900, flexible: true });
    const fixed = addEvent({ date: DAY, start: 600, end: 660, title: 'fixed' });
    expect(moveToTime(fixed, { date: DAY, start: 720 })).toBe(true);
    expect(state().events[fixed]).toMatchObject({ start: 720, end: 780 });
    expect('flexible' in state().events[fixed]!).toBe(false);
    // Along the clock by the keys, and by its edges, it stays what it was.
    nudgeTime(open, 15);
    setTimes(open, { start: 930 });
    expect(state().events[open]).toMatchObject({ start: 930, flexible: true });
    // Off the clock there is nothing left to be flexible about.
    expect(moveOffClock(open, { date: DAY, index: 0 })).toBe(true);
    expect('flexible' in state().events[open]!).toBe(false);
  });
});

describe('backups, places and undo', () => {
  it('swaps a backup in', () => {
    const main = addEvent({ date: DAY, start: 1080, end: 1170, title: 'main' });
    const alt = addBackup(main)!;
    patchEvent(alt, { title: 'alt' });
    useBackup(alt);
    expect(state().events[alt]).toMatchObject({ backupOf: null, start: 1080, end: 1170 });
    expect(state().events[main]?.backupOf).toBe(alt);
    expect(useUi.getState().selectedId).toBe(alt);
  });

  it('plans a candidate place as an event', () => {
    const place = addPlace({ name: 'Tower' });
    const id = schedulePlace(place, { date: DAY, partId: 'afternoon' })!;
    // The block is called by its place, so it gets no words of its own.
    expect(state().events[id]).toMatchObject({ title: '', placeId: place, partId: 'afternoon' });
  });

  it('counts typing in one field as one undo step, and other edits as their own', () => {
    const id = addEvent({ date: DAY, title: '' });
    patchEvent(id, { title: 'D' }, 'title');
    patchEvent(id, { title: 'Di' }, 'title');
    patchEvent(id, { title: 'Din' }, 'title');
    patchEvent(id, { notes: 'n' }, 'notes');
    const { undo } = useTrip.getState();
    undo();
    expect(state().events[id]).toMatchObject({ title: 'Din', notes: '' });
    undo();
    expect(state().events[id]?.title).toBe('');
    undo();
    expect(state().events[id]).toBeUndefined();
    useTrip.getState().redo();
    expect(state().events[id]).toBeDefined();
  });

  it('duplicates an event straight after it, without its booking or the way there', () => {
    const a = addEvent({ date: DAY, partId: 'morning', title: 'a' });
    const b = addEvent({ date: DAY, partId: 'morning', title: 'b' });
    setTransport({ kind: 'event', id: a }, ownTransport('Taxi'));
    patchBooking(a, { status: 'booked', ref: 'X1' });
    const copy = duplicateEvent(a)!;
    expect(ids(DAY, 'morning')).toEqual([a, copy, b]);
    expect(state().events[copy]).toMatchObject({ title: 'a', partId: 'morning', booking: NO_BOOKING });
    // The way to the copy is from the original, at the same place: nothing to carry over.
    expect('inbound' in state().events[copy]!).toBe(false);
    expect(state().events[a]).toMatchObject({ inbound: { title: 'Taxi' }, booking: { status: 'booked', ref: 'X1' } });
    expect(useUi.getState().panel).toEqual({ kind: 'event', id: copy });
  });

  it('puts a stay at a new place as one step', () => {
    const id = addStay(DAY);
    const placeId = placeStay(id, { name: 'Harbour Inn', lat: 35.01, lng: 139.01, located: 'search' });
    expect(state().stays[id]!.placeId).toBe(placeId);
    expect(state().places[placeId]).toMatchObject({ name: 'Harbour Inn', lat: 35.01, lng: 139.01, located: 'search' });
    expect(useTrip.getState().past.at(-1)?.label).toBe('Edit stay');
    useTrip.getState().undo();
    expect(state().stays[id]!.placeId).toBeNull();
    expect(state().places[placeId]).toBeUndefined();
  });

  it('closes the panel of a deleted event and can bring the event back', () => {
    const id = addEvent({ date: DAY, title: 'gone' });
    deleteEvent(id);
    expect(state().events[id]).toBeUndefined();
    expect(useUi.getState().panel).toBeNull();
    expect(useUi.getState().selectedId).toBeNull();
    useTrip.getState().undo();
    expect(state().events[id]?.title).toBe('gone');
  });
});

describe('dropBlankPlace: a place put on the map and left as it came', () => {
  const spot = { lat: 35.01, lng: 135.77, located: 'manual' as const };

  it('goes, with its menu and its pin-setting, and one message whose Undo brings it back', () => {
    const id = addPlace({ name: '', ...spot });
    useUi.getState().openPanel({ kind: 'place', id });
    useUi.getState().setPinFor(id);
    expect(dropBlankPlace(id)).toBe(true);
    expect(state().places[id]).toBeUndefined();
    expect(useUi.getState()).toMatchObject({ panel: null, pinFor: null });
    expect(said).toHaveLength(1);
    expect(said[0]).toMatchObject({ text: 'The new place had no name, so it was not kept.', action: { label: 'Undo' } });
    said[0]!.action!.run();
    expect(state().places[id]).toMatchObject({ name: '', ...spot });
  });

  it('counts a name of spaces as no name', () => {
    const id = addPlace({ name: '  \t ', ...spot });
    expect(dropBlankPlace(id)).toBe(true);
    expect(state().places[id]).toBeUndefined();
  });

  it('brings it back with Undo after other changes too, and keeps those', () => {
    const id = addPlace({ name: '', ...spot });
    dropBlankPlace(id);
    const later = addEvent({ date: DAY, title: 'later' });
    said[0]!.action!.run();
    expect(state().places[id]).toMatchObject({ name: '' });
    expect(state().events[later]?.title).toBe('later');
    expect(useTrip.getState().past.at(-1)?.label).toBe('Restore place');
  });

  it('keeps a place with a name, or one that an event, a backup or a stay uses, and says nothing', () => {
    const named = addPlace({ name: 'Sake Bar', ...spot });
    const byEvent = addPlace({ name: '', ...spot });
    addEvent({ date: DAY, title: '', placeId: byEvent });
    const byBackup = addPlace({ name: '', ...spot });
    const main = addEvent({ date: DAY, title: 'main' });
    patchEvent(addBackup(main)!, { placeId: byBackup });
    const byStay = addPlace({ name: '', ...spot });
    placeStayAt(byStay);
    for (const id of [named, byEvent, byBackup, byStay]) {
      useUi.getState().openPanel({ kind: 'place', id });
      expect(dropBlankPlace(id), id).toBe(false);
      expect(state().places[id], id).toBeDefined();
      expect(useUi.getState().panel, id).toEqual({ kind: 'place', id });
    }
    expect(dropBlankPlace('nowhere')).toBe(false);
    expect(said).toEqual([]);
  });

  it("leaves another place's menu open and another place waiting for its spot", () => {
    const id = addPlace({ name: '', ...spot });
    const other = addPlace({ name: 'Other', lat: null, lng: null });
    useUi.getState().openPanel({ kind: 'place', id: other });
    useUi.getState().setPinFor(other);
    expect(dropBlankPlace(id)).toBe(true);
    expect(useUi.getState()).toMatchObject({ panel: { kind: 'place', id: other }, pinFor: other });
  });
});

describe('nameNewPlace: the name found for a place just added', () => {
  const spot = { lat: 35.01, lng: 135.77, located: 'manual' as const };
  const history = () => useTrip.getState().past.map((step) => step.label);

  it('is part of adding the place while that is the last thing done', () => {
    const id = addPlace({ name: '', ...spot });
    nameNewPlace(id, 'Moss Garden', '苔庭');
    expect(state().places[id]).toMatchObject({ name: 'Moss Garden', nameLocal: '苔庭' });
    expect(history()).toEqual(['Add place']);
    expect(useTrip.getState().undo()).toBe('Add place');
    expect(state().places[id]).toBeUndefined();
    expect(useTrip.getState().redo()).toBe('Add place');
    expect(state().places[id]).toMatchObject({ name: 'Moss Garden', nameLocal: '苔庭' });
  });

  it('is part of adding the place with its event, so one undo takes back all three', () => {
    const ev = addBlock({ date: DAY, partId: null }, { name: '', ...spot });
    const id = state().events[ev]!.placeId!;
    nameNewPlace(id, 'Moss Garden', '');
    expect(history()).toEqual(['Add event']);
    expect(useTrip.getState().undo()).toBe('Add event');
    expect(state().places[id]).toBeUndefined();
    expect(state().events[ev]).toBeUndefined();
  });

  it('comes in under what has been done since, to the place or not, as if it had come with the place', () => {
    const id = addPlace({ name: '', ...spot });
    patchPlace(id, { address: '1-2 Moss Lane' }, 'address');
    nameNewPlace(id, 'Moss Garden', '');
    expect(history()).toEqual(['Add place', 'Edit place']);
    expect(state().places[id]).toMatchObject({ name: 'Moss Garden', address: '1-2 Moss Lane' });
    useTrip.getState().undo();
    expect(state().places[id]).toMatchObject({ name: 'Moss Garden', address: '' });

    const other = addEvent({ date: DAY, title: 'lunch' });
    const second = addPlace({ name: '', ...spot });
    patchEvent(other, { notes: 'book ahead' }, 'notes');
    nameNewPlace(second, 'Tea House', '');
    useTrip.getState().undo();
    expect(state().places[second]).toMatchObject({ name: 'Tea House' });
    expect(state().events[other]?.notes).toBe('');
  });

  it('adds no step for a place there from the start, with nothing to undo before it', () => {
    useTrip.getState().open({ version: 4, state: { ...blank(), places: { old: { id: 'old', name: '', nameLocal: '', address: '', url: '', notes: '', ...spot } } } });
    nameNewPlace('old', 'Moss Garden', '');
    expect(history()).toEqual([]);
    expect(state().places.old).toMatchObject({ name: 'Moss Garden' });
  });

  it('leaves what can be redone as it was, and names the place there too', () => {
    const id = addPlace({ name: '', ...spot });
    const ev = addEvent({ date: DAY, title: 'lunch' });
    expect(useTrip.getState().undo()).toBe('Add event');
    nameNewPlace(id, 'Moss Garden', '');
    expect(useTrip.getState().redo()).toBe('Add event');
    expect(state().events[ev]).toBeDefined();
    expect(state().places[id]).toMatchObject({ name: 'Moss Garden' });
  });

  it('does not break up typing that is going on when it comes', () => {
    const id = addPlace({ name: '', ...spot });
    patchPlace(id, { notes: 'Bring' }, 'notes');
    nameNewPlace(id, 'Moss Garden', '');
    patchPlace(id, { notes: 'Bring a mat' }, 'notes');
    expect(history()).toEqual(['Add place', 'Edit place']);
    useTrip.getState().undo();
    expect(state().places[id]).toMatchObject({ name: 'Moss Garden', notes: '' });
  });

  it('names the place only where it is unnamed at the spot it is at now, and keeps a local name it has', () => {
    const id = addPlace({ name: '', ...spot });
    patchPlace(id, { lat: 35.02 }, 'pin');
    patchPlace(id, { nameLocal: '庭園' }, 'local');
    nameNewPlace(id, 'Moss Garden', '苔庭');
    expect(state().places[id]).toMatchObject({ name: 'Moss Garden', nameLocal: '庭園', lat: 35.02 });
    useTrip.getState().undo();
    expect(state().places[id]).toMatchObject({ name: 'Moss Garden', nameLocal: '苔庭', lat: 35.02 });
    // Before the pin moved, the name found for the spot it is at now is not its name.
    useTrip.getState().undo();
    expect(state().places[id]).toMatchObject({ name: '', lat: spot.lat });
  });

  it('does nothing to a place that has a name, or is gone', () => {
    const id = addPlace({ name: 'Our picnic spot', ...spot });
    const before = useTrip.getState();
    nameNewPlace(id, 'Moss Garden', '');
    nameNewPlace('nowhere', 'Moss Garden', '');
    expect(useTrip.getState()).toBe(before);
  });

  it('leaves typing in the name afterwards as a step of its own', () => {
    const id = addPlace({ name: '', ...spot });
    nameNewPlace(id, 'Moss Garden', '');
    patchPlace(id, { name: 'Moss Garden (north gate)' }, 'name');
    expect(history()).toEqual(['Add place', 'Edit place']);
    useTrip.getState().undo();
    expect(state().places[id]!.name).toBe('Moss Garden');
    useTrip.getState().undo();
    expect(state().places[id]).toBeUndefined();
  });
});

/** A stay that uses the place. */
function placeStayAt(placeId: string): void {
  const stay = addStay(DAY);
  useTrip.getState().dispatch({ t: 'stay.patch', id: stay, patch: { placeId } }, { label: 'Edit stay' });
}
