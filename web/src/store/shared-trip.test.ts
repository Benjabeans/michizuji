import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Op, Role, TripState } from '@shared';
import { FakeBrowser, OTHER, opsFrom, settle, smallTrip } from './fakeBrowser.ts';
import type { Page, Reply } from './fakeBrowser.ts';

const ID = 'sh1';
const LOCAL_KEY = 'trip-planner:trip';
const CLOSED_KEY = 'trip-planner:closed';
const OPEN_KEY = 'trip-planner:open';
const MOVED_KEY = 'trip-planner:moved';
const CACHE_KEY = `trip-planner:shared:${ID}`;

let browser: FakeBrowser;
let page: Page;

const store = () => page.trip.useTrip.getState();
const shown = () => store().state!;
const title = (id: string, text: string): Op => ({ t: 'event.patch', id, patch: { title: text } });
const fileOf = (state: TripState) => JSON.stringify({ version: 4, state });

const LOCAL = smallTrip('loc', 'Home trip');
const LOCAL_RAW = fileOf(LOCAL);

function keepShared(state: TripState = smallTrip(ID), role: Role = 'owner'): void {
  browser.storage.setItem(`trip-planner:shared:${state.trip.id}`, JSON.stringify({ v: 1, rev: 0, base: state, role, pending: [], syncedAt: null, you: null, members: [] }));
}

/** The trip of this browser is saved and open; the shared one has a copy kept here. */
async function localThenShared(): Promise<void> {
  browser.storage.setItem(LOCAL_KEY, LOCAL_RAW);
  keepShared();
  page = await browser.visit();
  expect(shown().trip.id).toBe('loc');
  expect(await page.live.openSharedTrip(ID)).toBe(true);
  browser.hello(smallTrip(ID));
}

beforeEach(() => {
  vi.useFakeTimers();
  browser = new FakeBrowser();
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the trip of this browser is never lost to a shared one', () => {
  it('stays saved as it was through edits, others’ changes, closing and reloading, and comes back', async () => {
    await localThenShared();
    expect(shown().trip.id).toBe(ID);
    expect(page.trip.isLocalAway()).toBe(true);
    expect(page.trip.peekLocal()).toEqual({ name: 'Home trip', startDate: '2030-05-01', endDate: '2030-05-04' });

    store().dispatch(title('a', 'Shared edit'));
    browser.socket.say(opsFrom(OTHER.id, 'cl-other', 1, 1, [title('b', 'Their edit')]));
    vi.advanceTimersByTime(5000);
    expect(browser.storage.getItem(LOCAL_KEY)).toBe(LOCAL_RAW);

    store().close();
    vi.advanceTimersByTime(5000);
    expect(store().state).toBeNull();
    expect(browser.storage.getItem(LOCAL_KEY)).toBe(LOCAL_RAW);
    expect(page.trip.isLocalAway()).toBe(true);

    // Reload: nothing was open, so nothing opens, and the trip of this browser is still there.
    page = await browser.visit();
    page.boot.boot();
    await settle();
    expect(page.trip.firstOpen).toEqual({ kind: 'none' });
    expect(store().state).toBeNull();
    vi.advanceTimersByTime(5000);
    expect(browser.storage.getItem(LOCAL_KEY)).toBe(LOCAL_RAW);

    page.trip.useTrip.getState().openLocal();
    expect(shown()).toEqual(LOCAL);
    expect(store().role).toBeNull();
    expect(page.trip.isLocalAway()).toBe(false);
    // And it is saved as it changes again.
    store().dispatch(title('a', 'Home edit'));
    vi.advanceTimersByTime(400);
    expect(browser.storage.json<{ state: TripState }>(LOCAL_KEY)!.state.events.a!.title).toBe('Home edit');
  });

  it('is saved with its last edit before a shared trip takes its place', async () => {
    browser.storage.setItem(LOCAL_KEY, LOCAL_RAW);
    keepShared();
    page = await browser.visit();
    store().dispatch(title('a', 'Just typed'));
    await page.live.openSharedTrip(ID);
    expect(browser.storage.json<{ state: TripState }>(LOCAL_KEY)!.state.events.a!.title).toBe('Just typed');
    store().openLocal();
    expect(shown().events.a!.title).toBe('Just typed');
  });

  it('is set aside, not written over, when a trip is opened from a file while a shared one is open', async () => {
    await localThenShared();
    const file = smallTrip('file-trip', 'From a file');
    store().open({ version: 4, state: file });
    expect(shown()).toEqual(file);
    expect(store().role).toBeNull();
    expect(browser.storage.getItem(CLOSED_KEY)).toBe(LOCAL_RAW);
    expect(browser.socket.readyState).toBe(3);
    expect(page.live.useLive.getState().status).toBe('idle');
    vi.advanceTimersByTime(400);
    expect(browser.storage.json<{ state: TripState }>(LOCAL_KEY)!.state).toEqual(file);
    expect(page.trip.readClosed()?.state).toEqual(LOCAL);
    // The shared trip's copy stays for next time.
    expect(browser.storage.getItem(CACHE_KEY)).not.toBeNull();
  });

  it('is set aside too when a trip is opened from a file with nothing open after a shared one', async () => {
    await localThenShared();
    store().close();
    const file = smallTrip('file-trip', 'From a file');
    store().open({ version: 4, state: file });
    expect(browser.storage.getItem(CLOSED_KEY)).toBe(LOCAL_RAW);
    vi.advanceTimersByTime(400);
    expect(browser.storage.json<{ state: TripState }>(LOCAL_KEY)!.state).toEqual(file);
  });

  it('is set aside when a reload opened a shared trip first and then a file is opened', async () => {
    await localThenShared();
    page = await browser.visit();
    page.boot.boot();
    await settle();
    expect(shown().trip.id).toBe(ID);
    store().open({ version: 4, state: smallTrip('file-trip') });
    expect(browser.storage.getItem(CLOSED_KEY)).toBe(LOCAL_RAW);
  });

  it('is not replaced by what another tab saves while a shared trip is open', async () => {
    await localThenShared();
    const before = store().state;
    const elsewhere = fileOf(smallTrip('loc', 'Renamed in another tab'));
    browser.storage.setItem(LOCAL_KEY, elsewhere);
    page.window.fire('storage', { key: LOCAL_KEY, newValue: elsewhere });
    expect(store().state).toBe(before);
    // Nor with nothing open after it.
    store().close();
    page.window.fire('storage', { key: LOCAL_KEY, newValue: elsewhere });
    expect(store().state).toBeNull();
    // Going back to it takes what that tab saved.
    store().openLocal();
    expect(shown().trip.name).toBe('Renamed in another tab');
    // And from then on another tab's saves are followed again.
    const again = fileOf(smallTrip('loc', 'Renamed again'));
    page.window.fire('storage', { key: LOCAL_KEY, newValue: again });
    expect(shown().trip.name).toBe('Renamed again');
  });

  it('comes back after a shared trip closes because it is gone', async () => {
    await localThenShared();
    browser.socket.say({ type: 'gone', reason: 'removed' });
    expect(store().state).toBeNull();
    expect(browser.storage.getItem(LOCAL_KEY)).toBe(LOCAL_RAW);
    store().openLocal();
    expect(shown()).toEqual(LOCAL);
  });

  it('openLocal with no trip of this browser goes to the start', async () => {
    keepShared();
    page = await browser.visit();
    await page.live.openSharedTrip(ID);
    store().openLocal();
    expect(store().state).toBeNull();
    expect(store().role).toBeNull();
    expect(browser.sockets[0]!.readyState).toBe(3);
    expect(page.trip.peekLocal()).toBeNull();
  });
});

describe('which trip is open, in storage and in the address', () => {
  it('follows what is open', async () => {
    browser = new FakeBrowser('https://trips.example.test/?view=map');
    browser.storage.setItem(LOCAL_KEY, LOCAL_RAW);
    keepShared();
    page = await browser.visit();
    expect(browser.storage.getItem(OPEN_KEY)).toBeNull();

    await page.live.openSharedTrip(ID);
    expect(browser.storage.getItem(OPEN_KEY)).toBe(`shared:${ID}`);
    expect(browser.tripInAddress).toBe(ID);
    // Whatever else the address says stays.
    expect(browser.address.url.searchParams.get('view')).toBe('map');

    store().close();
    expect(browser.storage.getItem(OPEN_KEY)).toBe('none');
    expect(browser.tripInAddress).toBeNull();

    store().openLocal();
    expect(browser.storage.getItem(OPEN_KEY)).toBeNull();
    expect(browser.tripInAddress).toBeNull();

    await page.live.openSharedTrip(ID);
    store().open({ version: 4, state: smallTrip('file-trip') });
    expect(browser.storage.getItem(OPEN_KEY)).toBeNull();
    expect(browser.tripInAddress).toBeNull();

    // Closing the trip of this browser leaves the pointer on it, as before trips were shared.
    store().close();
    expect(browser.storage.getItem(OPEN_KEY)).toBeNull();
    expect(browser.address.url.search).toBe('?view=map');
  });

  it.each([
    ['the address over storage', '/?trip=from-address', `shared:from-storage`, { kind: 'shared', id: 'from-address' }],
    ['the address over "none"', '/?trip=from-address', 'none', { kind: 'shared', id: 'from-address' }],
    ['a shared trip in storage', '/', 'shared:from-storage', { kind: 'shared', id: 'from-storage' }],
    ['none', '/', 'none', { kind: 'none' }],
    ['nothing said: the trip of this browser', '/', null, { kind: 'local' }],
    ['a pointer with no id: the trip of this browser', '/', 'shared:', { kind: 'local' }],
    ['an empty ?trip=: storage', '/?trip=', 'none', { kind: 'none' }],
  ] as const)('opens first: %s', async (_case, path, pointer, expected) => {
    browser = new FakeBrowser(`https://trips.example.test${path}`);
    browser.storage.setItem(LOCAL_KEY, LOCAL_RAW);
    if (pointer !== null) browser.storage.setItem(OPEN_KEY, pointer);
    page = await browser.visit();
    expect(page.trip.firstOpen).toEqual(expected);
    // The trip of this browser shows only when it is the one to open, and is kept either way.
    expect(store().state?.trip.id ?? null).toBe(expected.kind === 'local' ? 'loc' : null);
    expect(page.trip.isLocalAway()).toBe(expected.kind !== 'local');
    vi.advanceTimersByTime(1000);
    expect(browser.storage.getItem(LOCAL_KEY)).toBe(LOCAL_RAW);
  });

  it('opens the shared trip the address names on boot, from the server when there is no copy', async () => {
    browser = new FakeBrowser(`https://trips.example.test/?trip=${ID}`);
    browser.storage.setItem(LOCAL_KEY, LOCAL_RAW);
    browser.server.on(`GET /api/trips/${ID}`, { json: { state: smallTrip(ID), rev: 3, role: 'viewer' } });
    page = await browser.visit();
    page.boot.boot();
    await settle();
    expect(shown().trip.id).toBe(ID);
    expect(store().role).toBe('viewer');
    expect(browser.storage.getItem(OPEN_KEY)).toBe(`shared:${ID}`);
  });

  it('forgets a shared trip that could not be opened, so the next visit starts at the start', async () => {
    browser = new FakeBrowser(`https://trips.example.test/?trip=${ID}`);
    browser.storage.setItem(LOCAL_KEY, LOCAL_RAW);
    browser.server.on(`GET /api/trips/${ID}`, { status: 404, json: { error: 'not-found', message: 'Not found.' } });
    page = await browser.visit();
    page.boot.boot();
    await settle();
    expect(store().state).toBeNull();
    expect(page.live.useLive.getState().error?.code).toBe('not-found');
    page.trip.clearPointer();
    expect(browser.storage.getItem(OPEN_KEY)).toBe('none');
    expect(browser.tripInAddress).toBeNull();
    page = await browser.visit();
    expect(page.trip.firstOpen).toEqual({ kind: 'none' });
    expect(browser.storage.getItem(LOCAL_KEY)).toBe(LOCAL_RAW);
  });

  it('clearPointer does nothing while the trip of this browser, or a shared trip, is open', async () => {
    browser.storage.setItem(LOCAL_KEY, LOCAL_RAW);
    keepShared();
    page = await browser.visit();
    page.trip.clearPointer();
    expect(browser.storage.getItem(OPEN_KEY)).toBeNull();
    await page.live.openSharedTrip(ID);
    page.trip.clearPointer();
    expect(browser.storage.getItem(OPEN_KEY)).toBe(`shared:${ID}`);
    expect(browser.tripInAddress).toBe(ID);
  });
});

describe('moving the trip of this browser to an account', () => {
  async function moveWith(reply: { id: string; rev: number }) {
    browser.storage.setItem(LOCAL_KEY, LOCAL_RAW);
    browser.storage.setItem(CLOSED_KEY, fileOf(smallTrip('older', 'Closed earlier')));
    browser.server.on('POST /api/trips', { status: 201, json: reply });
    page = await browser.visit();
    return page.live.moveToAccount();
  }

  it('uploads it, opens it shared as owner with a copy kept, and keeps a spare copy of the old one', async () => {
    expect(await moveWith({ id: 'loc', rev: 0 })).toBe('loc');
    expect(browser.server.callsTo('POST /api/trips').map((c) => c.body)).toEqual([{ state: LOCAL }]);
    expect(shown()).toEqual(LOCAL);
    expect(store().role).toBe('owner');
    expect(page.live.useLive.getState()).toMatchObject({ tripId: 'loc', status: 'connecting' });
    expect(browser.socket.url).toContain('trip=loc');
    expect(browser.storage.getItem(LOCAL_KEY)).toBeNull();
    expect(browser.storage.getItem(MOVED_KEY)).toBe(LOCAL_RAW);
    expect(browser.storage.json('trip-planner:shared:loc')).toMatchObject({ v: 1, rev: 0, role: 'owner', pending: [], base: LOCAL });
    // The trip closed earlier is not touched.
    expect(page.trip.readClosed()?.state.trip.id).toBe('older');
    expect(browser.storage.getItem(OPEN_KEY)).toBe('shared:loc');
    expect(browser.tripInAddress).toBe('loc');
    // There is no trip of this browser now.
    expect(page.trip.peekLocal()).toBeNull();
    store().openLocal();
    expect(store().state).toBeNull();
  });

  it('takes the id the server gives it', async () => {
    expect(await moveWith({ id: 'tr-new', rev: 0 })).toBe('tr-new');
    expect(shown().trip.id).toBe('tr-new');
    expect(shown().events).toEqual(LOCAL.events);
    expect(browser.storage.getItem(LOCAL_KEY)).toBeNull();
    expect(browser.storage.getItem(MOVED_KEY)).toBe(LOCAL_RAW);
    expect(browser.storage.json<{ base: TripState }>('trip-planner:shared:tr-new')!.base.trip.id).toBe('tr-new');
    expect(browser.tripInAddress).toBe('tr-new');
    // A reload opens it from its copy.
    page = await browser.visit();
    page.boot.boot();
    await settle();
    expect(shown().trip.id).toBe('tr-new');
    expect(store().role).toBe('owner');
  });

  it('changes nothing when the upload fails', async () => {
    browser.storage.setItem(LOCAL_KEY, LOCAL_RAW);
    browser.server.on('POST /api/trips', { status: 403, json: { error: 'limit', message: 'You can own at most 50 trips. Delete one first.' } });
    page = await browser.visit();
    await expect(page.live.moveToAccount()).rejects.toMatchObject({ code: 'forbidden', message: 'You can own at most 50 trips. Delete one first.' });
    expect(shown()).toEqual(LOCAL);
    expect(store().role).toBeNull();
    expect(browser.storage.getItem(LOCAL_KEY)).toBe(LOCAL_RAW);
    expect(browser.storage.getItem(MOVED_KEY)).toBeNull();
    expect(browser.sockets).toEqual([]);
  });

  it('keeps an edit made while the trip is being uploaded', async () => {
    browser.storage.setItem(LOCAL_KEY, LOCAL_RAW);
    let answer: (reply: Reply) => void = () => {};
    browser.server.on('POST /api/trips', () => new Promise<Reply>((resolve) => (answer = resolve)));
    page = await browser.visit();
    const moving = page.live.moveToAccount();
    await settle();
    store().dispatch(title('a', 'Typed while uploading'));
    answer({ status: 201, json: { id: 'loc', rev: 0 } });
    await moving;
    const spare = browser.storage.json<{ state: TripState }>(MOVED_KEY)!.state;
    expect([shown().events.a!.title, spare.events.a!.title]).toContain('Typed while uploading');
  });

  it('only moves a trip of this browser', async () => {
    keepShared();
    page = await browser.visit();
    await expect(page.live.moveToAccount()).rejects.toThrow('Only a trip of this browser');
    await page.live.openSharedTrip(ID);
    await expect(page.live.moveToAccount()).rejects.toThrow('Only a trip of this browser');
    expect(browser.server.callsTo('POST /api/trips')).toEqual([]);
  });
});
