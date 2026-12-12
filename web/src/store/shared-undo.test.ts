import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyOps } from '@shared';
import type { Op, Role, TripState } from '@shared';
import { FakeBrowser, ME, OTHER, opsFrom, routedTrip, smallTrip } from './fakeBrowser.ts';
import type { FakeSocket, Page } from './fakeBrowser.ts';

const ID = 'sh1';

let browser: FakeBrowser;
let page: Page;

const store = () => page.trip.useTrip.getState();
const shown = () => store().state!;
const title = (id: string, text: string): Op => ({ t: 'event.patch', id, patch: { title: text } });
const notes = (id: string, text: string): Op => ({ t: 'event.patch', id, patch: { notes: text } });
const tripPatch = (patch: Extract<Op, { t: 'trip.patch' }>['patch']): Op => ({ t: 'trip.patch', patch });
/** The ops of the batches sent, oldest first. */
const sentOps = (ws: FakeSocket) => ws.batches.map((b) => b.ops);

/** Opens the shared trip from a copy kept here, and the server says hello. */
async function openLive(state: TripState = smallTrip(ID), role: Role = 'editor'): Promise<FakeSocket> {
  browser.storage.setItem(`trip-planner:shared:${ID}`, JSON.stringify({ v: 1, rev: 0, base: state, role, pending: [], syncedAt: null, you: null, members: [] }));
  page = await browser.visit();
  await page.live.openSharedTrip(ID);
  return browser.hello(state, { role });
}

/** Lets the batch gathered go, and has the server take it. Returns its ops. */
let rev = 0;
function sendAndTake(ws: FakeSocket): Op[] {
  vi.advanceTimersByTime(60);
  const batch = ws.batches.at(-1)!;
  ws.say(opsFrom(ME.id, batch.client, batch.batch, ++rev, batch.ops));
  return batch.ops;
}

/** Someone else's change, as the server sends it on. */
function theirs(ws: FakeSocket, ops: Op[]): void {
  ws.say(opsFrom(OTHER.id, 'cl-other', rev + 1, ++rev, ops));
}

beforeEach(() => {
  vi.useFakeTimers();
  browser = new FakeBrowser();
  rev = 0;
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('undo and redo on a shared trip', () => {
  it('takes back only this page’s change, keeping what someone else changed since, and sends it', async () => {
    const ws = await openLive();
    store().dispatch(title('a', 'Mine'), { label: 'Edit event' });
    sendAndTake(ws);
    theirs(ws, [notes('a', 'From Kit'), title('b', 'Gallery')]);

    expect(store().undo()).toBe('Edit event');
    expect(shown().events.a).toMatchObject({ title: 'Boat', notes: 'From Kit' });
    expect(shown().events.b!.title).toBe('Gallery');
    expect(store().past).toHaveLength(0);
    expect(store().future).toHaveLength(1);
    vi.advanceTimersByTime(60);
    expect(sentOps(ws).at(-1)).toEqual([title('a', 'Boat')]);

    // Someone else again, then redo: the change comes back, theirs stays.
    theirs(ws, [notes('b', 'Closed Mondays')]);
    expect(store().redo()).toBe('Edit event');
    expect(shown().events.a).toMatchObject({ title: 'Mine', notes: 'From Kit' });
    expect(shown().events.b).toMatchObject({ title: 'Gallery', notes: 'Closed Mondays' });
    vi.advanceTimersByTime(60);
    expect(sentOps(ws).at(-1)).toEqual([title('a', 'Mine')]);
    expect(store().past).toHaveLength(1);
    expect(store().future).toHaveLength(0);
  });

  it('keeps in a step only this page’s ops, also when it grows after someone else’s change', async () => {
    const base = smallTrip(ID);
    const ws = await openLive(base);
    store().dispatch(notes('a', 'N'), { label: 'Edit event', merge: 'event:a:notes' });
    store().dispatch(notes('a', 'No'), { label: 'Edit event', merge: 'event:a:notes' });
    expect(store().past).toHaveLength(1);
    expect(store().past[0]!.after).toEqual(applyOps(base, [notes('a', 'No')]));
    sendAndTake(ws);
    theirs(ws, [title('b', 'Gallery')]);
    // A change that finishes the step goes into it, however long ago it began.
    store().dispatch(title('a', 'Boat trip'), { label: 'Edit event', fold: true });
    expect(store().past).toHaveLength(1);
    const step = store().past[0]!;
    expect(step.state).toEqual(base);
    expect(step.after).toEqual(applyOps(base, [notes('a', 'No'), title('a', 'Boat trip')]));

    expect(store().undo()).toBe('Edit event');
    expect(shown().events.a).toMatchObject({ notes: '', title: 'Boat' });
    expect(shown().events.b!.title).toBe('Gallery');
  });

  it('ends a run of typing: the next keystroke is a step of its own', async () => {
    const ws = await openLive();
    store().dispatch(notes('a', 'N'), { label: 'Edit event', merge: 'event:a:notes' });
    store().dispatch(title('b', 'Gallery'), { label: 'Edit event' });
    sendAndTake(ws);
    store().undo();
    expect(store().mergeKey).toBeNull();
    store().dispatch(notes('a', 'No'), { label: 'Edit event', merge: 'event:a:notes' });
    expect(store().past).toHaveLength(2);
  });

  it('puts back a kept route that its change took, in the same batch', async () => {
    const base = routedTrip(ID);
    const ws = await openLive(base);
    store().dispatch({ t: 'event.patch', id: 'b', patch: { start: 800 } }, { label: 'Change time' });
    sendAndTake(ws);
    expect(shown().events.b!.inbound).toBeUndefined();
    expect(store().undo()).toBe('Change time');
    expect(shown().events.b).toEqual(base.events.b);
    vi.advanceTimersByTime(60);
    expect(sentOps(ws).at(-1)).toEqual([{ t: 'event.patch', id: 'b', patch: { start: 780, inbound: base.events.b!.inbound } }]);
  });

  it('runs the Undo on a message about the change the same way', async () => {
    const base = routedTrip(ID);
    const ws = await openLive(base);
    store().dispatch({ t: 'event.patch', id: 'b', patch: { start: 800 } }, { label: 'Change time' });
    sendAndTake(ws);
    const note = page.said.at(-1)!;
    expect(note.action?.label).toBe('Undo');
    theirs(ws, [notes('a', 'From Kit')]);
    note.action!.run();
    expect(shown().events.b).toEqual(base.events.b);
    expect(shown().events.a!.notes).toBe('From Kit');
    vi.advanceTimersByTime(60);
    expect(sentOps(ws).at(-1)).toEqual([{ t: 'event.patch', id: 'b', patch: { start: 780, inbound: base.events.b!.inbound } }]);
  });

  it('does nothing for a viewer, even with steps from before the role changed', async () => {
    const ws = await openLive();
    store().dispatch(title('a', 'Mine'), { label: 'Edit event' });
    sendAndTake(ws);
    ws.say({ type: 'role', role: 'viewer' });
    const before = store().state;
    expect(store().undo()).toBeNull();
    expect(store().state).toBe(before);
    expect(store().past).toHaveLength(1);
    expect(page.said.at(-1)).toEqual({ text: 'You can look at this trip but not change it.', tone: 'error' });
    vi.advanceTimersByTime(60);
    expect(ws.batches).toHaveLength(1);
  });

  it('does not take back a change to the trip’s name once the person is an editor', async () => {
    const ws = await openLive(smallTrip(ID), 'owner');
    expect(store().dispatch(tripPatch({ name: 'Lakes long weekend' }), { label: 'Rename trip' })).toBe(true);
    sendAndTake(ws);
    ws.say({ type: 'role', role: 'editor' });
    expect(store().undo()).toBeNull();
    expect(shown().trip.name).toBe('Lakes long weekend');
    expect(page.said.at(-1)).toEqual({ text: "Only the trip's owner can change its name, dates or time zone.", tone: 'error' });
  });

  it('returns null with nothing to take back or bring again', async () => {
    await openLive();
    expect(store().undo()).toBeNull();
    expect(store().redo()).toBeNull();
  });
});

describe('what each role may change', () => {
  it('refuses an editor’s change to the trip’s name, dates or time zone, saying so once in a while', async () => {
    const ws = await openLive(smallTrip(ID), 'editor');
    const before = store().state;
    for (const patch of [{ name: 'Renamed' }, { startDate: '2030-04-30' }, { endDate: '2030-05-06' }, { tz: 'Asia/Tokyo' }]) {
      expect(store().dispatch(tripPatch(patch)), JSON.stringify(patch)).toBe(false);
    }
    // One op not allowed refuses the whole change.
    expect(store().dispatch([title('a', 'Mine'), tripPatch({ name: 'Renamed' })])).toBe(false);
    expect(store().state).toBe(before);
    expect(page.said).toEqual([{ text: "Only the trip's owner can change its name, dates or time zone.", tone: 'error' }]);
    vi.advanceTimersByTime(4000);
    expect(store().dispatch(tripPatch({ name: 'Renamed' }))).toBe(false);
    expect(page.said).toHaveLength(2);
    expect(ws.batches).toEqual([]);
  });

  it('lets an editor change the currency, parts of the day and the plan', async () => {
    const ws = await openLive(smallTrip(ID), 'editor');
    expect(store().dispatch(tripPatch({ currency: 'CHF' }))).toBe(true);
    expect(store().dispatch(tripPatch({ usesParts: false }))).toBe(true);
    expect(store().dispatch(title('a', 'Mine'))).toBe(true);
    vi.advanceTimersByTime(60);
    expect(sentOps(ws)).toEqual([[tripPatch({ currency: 'CHF' }), tripPatch({ usesParts: false }), title('a', 'Mine')]]);
    expect(page.said).toEqual([]);
  });

  it('lets the owner change anything', async () => {
    const ws = await openLive(smallTrip(ID), 'owner');
    expect(store().dispatch(tripPatch({ name: 'Renamed', startDate: '2030-04-30', tz: 'Asia/Tokyo' }))).toBe(true);
    vi.advanceTimersByTime(60);
    expect(ws.batches).toHaveLength(1);
  });

  it('refuses every change from a viewer', async () => {
    const ws = await openLive(smallTrip(ID), 'viewer');
    expect(store().dispatch(title('a', 'Mine'))).toBe(false);
    expect(store().dispatch(tripPatch({ currency: 'CHF' }))).toBe(false);
    expect(page.said).toEqual([{ text: 'You can look at this trip but not change it.', tone: 'error' }]);
    vi.advanceTimersByTime(60);
    expect(ws.batches).toEqual([]);
  });
});

describe('backfill on a shared trip', () => {
  /** A place's local name, found in the background. */
  const found = (s: TripState): TripState => (s.places.p1 && s.places.p1.nameLocal === '' ? { ...s, places: { ...s.places, p1: { ...s.places.p1, nameLocal: 'Found name' } } } : s);

  it('sends the ops that make the change, with no step of its own, and fills the steps', async () => {
    const ws = await openLive();
    store().dispatch(title('a', 'Mine'), { label: 'Edit event' });
    sendAndTake(ws);
    expect(store().backfill(found)).toBe(true);
    expect(shown().places.p1!.nameLocal).toBe('Found name');
    expect(store().past).toHaveLength(1);
    expect(store().past[0]!.state.places.p1!.nameLocal).toBe('Found name');
    expect(store().past[0]!.after.places.p1!.nameLocal).toBe('Found name');
    vi.advanceTimersByTime(60);
    expect(sentOps(ws).at(-1)).toEqual([{ t: 'place.patch', id: 'p1', patch: { nameLocal: 'Found name' } }]);
    // Undo takes back the edit and leaves what was found.
    store().undo();
    expect(shown().events.a!.title).toBe('Boat');
    expect(shown().places.p1!.nameLocal).toBe('Found name');
    // Nothing to fill: nothing happens.
    vi.advanceTimersByTime(60);
    const count = ws.batches.length;
    expect(store().backfill(found)).toBe(false);
    vi.advanceTimersByTime(60);
    expect(ws.batches).toHaveLength(count);
  });

  it('does nothing for a viewer', async () => {
    const ws = await openLive(smallTrip(ID), 'viewer');
    const before = store().state;
    expect(store().backfill(found)).toBe(false);
    expect(store().state).toBe(before);
    vi.advanceTimersByTime(60);
    expect(ws.batches).toEqual([]);
  });
});
