import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLOSE_NOT_FOUND, CLOSE_SIGNED_OUT, MAX_BATCH_OPS, applyOps } from '@shared';
import type { Batch, Member, Op, Role, TripState } from '@shared';
import { FakeBrowser, ME, OTHER, opsFrom, place, routedTrip, settle, smallTrip } from './fakeBrowser.ts';
import type { FakeSocket, Page, Reply } from './fakeBrowser.ts';

const ID = 'sh1';
const LOCAL_KEY = 'trip-planner:trip';
const CACHE_KEY = `trip-planner:shared:${ID}`;

interface Cached {
  v: 1;
  rev: number;
  base: TripState;
  role: Role;
  pending: Batch[];
  syncedAt: number | null;
  you: string | null;
  members: Member[];
}

let browser: FakeBrowser;
let page: Page;

const store = () => page.trip.useTrip.getState();
const shown = () => store().state!;
const live = () => page.live.useLive.getState();
const cache = () => browser.storage.json<Cached>(CACHE_KEY)!;
const title = (id: string, text: string): Op => ({ t: 'event.patch', id, patch: { title: text } });
const notes = (id: string, text: string): Op => ({ t: 'event.patch', id, patch: { notes: text } });

/** Keeps a copy of a shared trip in this browser, as an earlier visit would have. */
function keep(state: TripState, over: Partial<Cached> = {}): void {
  const cached: Cached = { v: 1, rev: 0, base: state, role: 'owner', pending: [], syncedAt: null, you: null, members: [], ...over };
  browser.storage.setItem(`trip-planner:shared:${state.trip.id}`, JSON.stringify(cached));
}

/** Opens the shared trip from its copy and lets the server say hello. */
async function openLive(state: TripState = smallTrip(ID), options: { rev?: number; role?: Role } = {}): Promise<FakeSocket> {
  keep(state, { rev: options.rev ?? 0, role: options.role ?? 'owner' });
  page = await browser.visit();
  expect(await page.live.openSharedTrip(state.trip.id)).toBe(true);
  return browser.hello(state, { rev: options.rev ?? 0, role: options.role ?? 'owner' });
}

beforeEach(() => {
  vi.useFakeTimers();
  // Waits before trying again without their spread, so they can be counted to the millisecond.
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  browser = new FakeBrowser();
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('joining', () => {
  it('opens from the copy at once, then takes the server’s copy and sends again what it has not taken, in order', async () => {
    const base = smallTrip(ID);
    const b1: Batch = { client: 'cl-earlier', batch: 1, ops: [title('a', 'Boat at dawn')] };
    const b2: Batch = { client: 'cl-earlier', batch: 2, ops: [notes('b', 'Closed Mondays')] };
    keep(base, { rev: 3, role: 'editor', pending: [b1, b2] });
    page = await browser.visit();
    expect(await page.live.openSharedTrip(ID)).toBe(true);
    // Shown with the changes not yet taken on top, before anything is heard.
    expect(shown().events.a!.title).toBe('Boat at dawn');
    expect(shown().events.b!.notes).toBe('Closed Mondays');
    expect(store().role).toBe('editor');
    expect(live()).toMatchObject({ tripId: ID, status: 'connecting', waiting: 2 });

    const ws = browser.socket.accept();
    expect(ws.url).toBe(`wss://trips.example.test/api/live?trip=${ID}`);
    // Nothing goes before the server has said hello.
    expect(ws.sent).toEqual([]);
    // Someone else added a note to a meanwhile.
    const server = applyOps(base, [notes('a', 'Bring a jacket')]);
    ws.say({ type: 'hello', rev: 7, state: server, role: 'editor', you: ME.id, members: [ME, OTHER], here: [ME.id, OTHER.id] });
    expect(ws.batches).toEqual([
      { type: 'ops', ...b1 },
      { type: 'ops', ...b2 },
    ]);
    expect(shown().events.a).toMatchObject({ title: 'Boat at dawn', notes: 'Bring a jacket' });
    expect(live()).toMatchObject({ status: 'live', you: ME.id, members: [ME, OTHER], here: [ME.id, OTHER.id], waiting: 2 });

    // The server takes them.
    ws.say(opsFrom(ME.id, b1.client, b1.batch, 8, b1.ops));
    ws.say(opsFrom(ME.id, b2.client, b2.batch, 9, b2.ops));
    expect(live().waiting).toBe(0);
    vi.advanceTimersByTime(500);
    expect(cache()).toMatchObject({ rev: 9, role: 'editor', pending: [], you: ME.id });
    expect(cache().base.events.a).toMatchObject({ title: 'Boat at dawn', notes: 'Bring a jacket' });
  });

  it('fetches a trip it has no copy of, then joins it (ws: on plain http)', async () => {
    const base = smallTrip(ID);
    browser = new FakeBrowser('http://planner.local:5173/');
    browser.server.on(`GET /api/trips/${ID}`, { json: { state: base, rev: 12, role: 'viewer' } });
    page = await browser.visit();
    const opening = page.live.openSharedTrip(ID);
    expect(live()).toMatchObject({ tripId: ID, status: 'opening', error: null });
    expect(await opening).toBe(true);
    expect(shown()).toEqual(base);
    expect(store().role).toBe('viewer');
    expect(live().status).toBe('connecting');
    expect(browser.socket.url).toBe(`ws://planner.local:5173/api/live?trip=${ID}`);
    // A copy is kept by the time the page is left.
    browser.leave();
    expect(cache()).toMatchObject({ rev: 12, role: 'viewer', pending: [] });
  });

  it('does nothing more when the trip asked for is the one open', async () => {
    await openLive();
    const before = store();
    expect(await page.live.openSharedTrip(ID)).toBe(true);
    expect(browser.sockets).toHaveLength(1);
    expect(store()).toBe(before);
  });

  const failures: [string, Reply, string, string][] = [
    ['not shared with this account', { status: 404, json: { error: 'not-found', message: 'Not found.' } }, 'not-found', 'That trip is not shared with this account.'],
    ['signed out', { status: 401, json: { error: 'signed-out', message: 'Not signed in.' } }, 'signed-out', 'Sign in to open this trip.'],
    ['no connection', 'network-down', 'offline', 'No connection to the trip server.'],
    ['no trip server at this address', { status: 200, text: '<!doctype html><title>Trips</title>' }, 'unavailable', 'The trip server is not reachable from this address.'],
    ['a server error', { status: 500, json: { error: 'server', message: 'Something went wrong on the server.' } }, 'error', 'Something went wrong on the server.'],
  ];

  it.each(failures)('says why a trip could not be opened (%s) and leaves the open trip as it was', async (_case, reply, code, message) => {
    const local = smallTrip('loc', 'Home trip');
    browser.storage.setItem(LOCAL_KEY, JSON.stringify({ version: 4, state: local }));
    browser.server.on(`GET /api/trips/${ID}`, reply);
    page = await browser.visit();
    const before = store();
    expect(await page.live.openSharedTrip(ID)).toBe(false);
    expect(live()).toMatchObject({ tripId: null, status: 'idle', error: { tripId: ID, code, message } });
    expect(store()).toBe(before);
    expect(browser.sockets).toEqual([]);
    expect(browser.tripInAddress).toBeNull();
    page.live.clearOpenError();
    expect(live().error).toBeNull();
  });

  it('moves from one shared trip to another, keeping the first one’s copy and changes', async () => {
    const ws = await openLive();
    browser.socket.hangUp(1006);
    store().dispatch(title('a', 'Kept for later'));
    const other = smallTrip('sh2', 'Coast week');
    keep(other);
    expect(await page.live.openSharedTrip('sh2')).toBe(true);
    expect(shown().trip.id).toBe('sh2');
    expect(live()).toMatchObject({ tripId: 'sh2', status: 'connecting' });
    expect(ws.readyState).toBe(3);
    expect(cache().pending.map((b) => b.ops)).toEqual([[title('a', 'Kept for later')]]);
    expect(page.live.peekCached(ID)).toEqual({ name: 'Lakes weekend', startDate: '2030-05-01', endDate: '2030-05-04', waiting: 1 });
    expect(page.live.cachedTripIds().sort()).toEqual([ID, 'sh2']);
  });

  it('a failed try at opening another shared trip leaves the open one’s status alone', async () => {
    await openLive();
    browser.socket.hangUp(1006);
    store().dispatch(title('a', 'Waiting'));
    expect(live()).toMatchObject({ tripId: ID, status: 'offline', waiting: 1 });
    browser.server.on('GET /api/trips/sh9', { status: 404, json: { error: 'not-found', message: 'Not found.' } });
    expect(await page.live.openSharedTrip('sh9')).toBe(false);
    expect(shown().trip.id).toBe(ID);
    expect(live()).toMatchObject({ tripId: ID, status: 'offline', waiting: 1 });
  });
});

describe('sending changes', () => {
  it('gathers the ops of about 60 ms into one batch, sent once', async () => {
    const ws = await openLive();
    store().dispatch(notes('a', 'B'), { label: 'Edit event', merge: 'event:a:notes' });
    store().dispatch(notes('a', 'Br'), { label: 'Edit event', merge: 'event:a:notes' });
    vi.advanceTimersByTime(59);
    expect(ws.batches).toEqual([]);
    // Waiting already: the change shows, and has not gone yet.
    expect(live().waiting).toBe(1);
    store().dispatch(notes('a', 'Bri'), { label: 'Edit event', merge: 'event:a:notes' });
    vi.advanceTimersByTime(1);
    expect(ws.batches).toHaveLength(1);
    expect(ws.batches[0]!.ops).toEqual([notes('a', 'B'), notes('a', 'Br'), notes('a', 'Bri')]);
    vi.advanceTimersByTime(1000);
    expect(ws.batches).toHaveLength(1);
    expect(live().waiting).toBe(1);

    // The next change is a batch of its own, numbered on from this page's last.
    store().dispatch(title('b', 'Gallery'));
    vi.advanceTimersByTime(60);
    expect(ws.batches.map((b) => b.batch)).toEqual([1, 2]);
    expect(ws.batches[1]!.client).toBe(ws.batches[0]!.client);
    expect(live().waiting).toBe(2);
  });

  it('sends the follow-up ops of a change in its batch: a kept route it leaves behind is taken away there too', async () => {
    const ws = await openLive(routedTrip(ID));
    expect(store().dispatch({ t: 'event.patch', id: 'b', patch: { start: 800 } }, { label: 'Change time' })).toBe(true);
    expect(shown().events.b!.inbound).toBeUndefined();
    vi.advanceTimersByTime(60);
    expect(ws.batches).toHaveLength(1);
    expect(ws.batches[0]!.ops).toEqual([
      { t: 'event.patch', id: 'b', patch: { start: 800 } },
      { t: 'event.patch', id: 'b', patch: { inbound: null } },
    ]);
  });

  it('takes its own change back from the server without showing it again, and typing still merges', async () => {
    const ws = await openLive();
    store().dispatch(notes('a', 'N'), { label: 'Edit event', merge: 'event:a:notes' });
    vi.advanceTimersByTime(60);
    const mine = ws.batches[0]!;
    const before = store().state;
    ws.say(opsFrom(ME.id, mine.client, mine.batch, 1, mine.ops));
    expect(store().state).toBe(before);
    expect(store().mergeKey).toBe('event:a:notes');
    expect(live().waiting).toBe(0);
    // More typing in the same field within the merge time is the same undo step.
    store().dispatch(notes('a', 'No'), { label: 'Edit event', merge: 'event:a:notes' });
    expect(store().past).toHaveLength(1);
    expect(shown().events.a!.notes).toBe('No');
  });

  it('lays someone else’s change under this page’s changes not yet taken, and starts a new undo step', async () => {
    const base = smallTrip(ID);
    const ws = await openLive(base);
    store().dispatch(title('a', 'Mine'), { label: 'Edit event', merge: 'event:a:title' });
    vi.advanceTimersByTime(60);
    const mine = ws.batches[0]!;
    // The server applied theirs first: the same title, and a note.
    ws.say(opsFrom(OTHER.id, 'cl-other', 1, 1, [{ t: 'event.patch', id: 'a', patch: { title: 'Theirs', notes: 'From Kit' } }]));
    expect(shown().events.a).toMatchObject({ title: 'Mine', notes: 'From Kit' });
    expect(store().mergeKey).toBeNull();
    expect(live().waiting).toBe(1);
    // Then this page's: what shows is already right.
    const showing = store().state;
    ws.say(opsFrom(ME.id, mine.client, mine.batch, 2, mine.ops));
    expect(store().state).toBe(showing);
    expect(live().waiting).toBe(0);
    // Typing in the same field again is a new step.
    store().dispatch(title('a', 'Mine!'), { label: 'Edit event', merge: 'event:a:title' });
    expect(store().past).toHaveLength(2);
    // Their change alone, when none of this page's is waiting.
    vi.advanceTimersByTime(60);
    const next = ws.batches[1]!;
    ws.say(opsFrom(ME.id, next.client, next.batch, 3, next.ops));
    ws.say(opsFrom(OTHER.id, 'cl-other', 2, 4, [notes('b', 'Free on Sundays')]));
    expect(shown()).toEqual(applyOps(base, [title('a', 'Theirs'), notes('a', 'From Kit'), title('a', 'Mine'), title('a', 'Mine!'), notes('b', 'Free on Sundays')]));
  });

  it('ignores an ops message it has already had', async () => {
    const ws = await openLive(smallTrip(ID), { rev: 5 });
    const before = store().state;
    ws.say(opsFrom(OTHER.id, 'cl-other', 1, 5, [notes('a', 'Old news')]));
    ws.say(opsFrom(OTHER.id, 'cl-other', 1, 4, [notes('a', 'Older news')]));
    expect(store().state).toBe(before);
    expect(browser.sockets).toHaveLength(1);
  });

  it('drops a batch the server says it already has (ack)', async () => {
    const base = smallTrip(ID);
    const b1: Batch = { client: 'cl-earlier', batch: 4, ops: [title('a', 'Sent before')] };
    keep(base, { rev: 1, pending: [b1] });
    page = await browser.visit();
    await page.live.openSharedTrip(ID);
    const taken = applyOps(base, b1.ops);
    const ws = browser.hello(taken, { rev: 2 });
    expect(ws.batches).toEqual([{ type: 'ops', ...b1 }]);
    expect(live().waiting).toBe(1);
    ws.say({ type: 'ack', client: b1.client, batch: b1.batch });
    expect(live().waiting).toBe(0);
    expect(shown()).toEqual(taken);
    vi.advanceTimersByTime(500);
    expect(cache()).toMatchObject({ rev: 2, pending: [] });
  });

  it('takes back a change the server refused, and says so', async () => {
    const ws = await openLive();
    store().dispatch(title('a', 'Mine'));
    vi.advanceTimersByTime(60);
    const mine = ws.batches[0]!;
    ws.say({ type: 'reject', client: mine.client, batch: mine.batch, reason: 'invalid', message: 'That change is not allowed.' });
    expect(shown().events.a!.title).toBe('Boat');
    expect(live().waiting).toBe(0);
    expect(page.said.at(-1)).toEqual({ text: 'A change could not be saved: That change is not allowed.', tone: 'error' });
  });

  it('starts again from the server’s copy when a change was missed, sending again what is waiting', async () => {
    const base = smallTrip(ID);
    const ws = await openLive(base);
    store().dispatch(title('a', 'Mine'));
    vi.advanceTimersByTime(60);
    const mine = ws.batches[0]!;
    // rev 1 never came.
    ws.say(opsFrom(OTHER.id, 'cl-other', 2, 2, [notes('b', 'Second')]));
    expect(ws.readyState).toBe(3);
    expect(browser.sockets).toHaveLength(2);
    expect(shown().events.b!.notes).toBe('');
    // A late message on the old connection changes nothing.
    ws.say(opsFrom(OTHER.id, 'cl-other', 1, 1, [notes('b', 'First')]));
    expect(shown().events.b!.notes).toBe('');
    const server = applyOps(base, [notes('b', 'First'), notes('b', 'Second')]);
    const fresh = browser.hello(server, { rev: 2 });
    expect(fresh.batches).toEqual([mine]);
    expect(shown().events.b!.notes).toBe('Second');
    expect(shown().events.a!.title).toBe('Mine');
  });

  it('splits a change of more ops than a batch may hold', async () => {
    const ws = await openLive();
    const ops: Op[] = Array.from({ length: MAX_BATCH_OPS + 5 }, (_, i) => ({ t: 'place.put', place: place(`pl${i}`, 46, 8 + i / 10_000) }));
    expect(store().dispatch(ops, { label: 'Add places' })).toBe(true);
    vi.advanceTimersByTime(60);
    expect(ws.batches.map((b) => b.ops.length)).toEqual([MAX_BATCH_OPS, 5]);
  });

  it('keeps who is on the trip and who has it open', async () => {
    const ws = await openLive();
    ws.say({ type: 'members', members: [ME, OTHER] });
    ws.say({ type: 'here', here: [ME.id, OTHER.id] });
    expect(live()).toMatchObject({ members: [ME, OTHER], here: [ME.id, OTHER.id] });
    vi.advanceTimersByTime(500);
    expect(cache().members).toEqual([ME, OTHER]);
  });

  // BUG (fixed in live.ts): leaving the tab for a moment, right after an edit, wrote the copy
  // and moved the edit to "waiting" without sending it, and nothing sent it until the
  // connection started again.
  it('sends a change made just before the page was hidden', async () => {
    const ws = await openLive();
    store().dispatch(title('a', 'Quick'));
    page.document.visibilityState = 'hidden';
    page.document.fire('visibilitychange');
    expect(cache().pending).toHaveLength(1);
    page.document.visibilityState = 'visible';
    page.document.fire('visibilitychange');
    vi.advanceTimersByTime(1000);
    expect(ws.batches.map((b) => b.ops)).toEqual([[title('a', 'Quick')]]);
  });
});

describe('roles and leaving', () => {
  it('stops changes here once the role becomes viewer, and allows them again as editor', async () => {
    const ws = await openLive(smallTrip(ID), { role: 'editor' });
    ws.say({ type: 'role', role: 'viewer' });
    expect(store().role).toBe('viewer');
    const before = store().state;
    expect(store().dispatch(title('a', 'Nope'))).toBe(false);
    expect(store().state).toBe(before);
    expect(page.said.at(-1)).toEqual({ text: 'You can look at this trip but not change it.', tone: 'error' });
    vi.advanceTimersByTime(500);
    expect(ws.batches).toEqual([]);
    expect(cache().role).toBe('viewer');
    ws.say({ type: 'role', role: 'editor' });
    expect(store().dispatch(title('a', 'Yes'))).toBe(true);
    vi.advanceTimersByTime(60);
    expect(ws.batches).toHaveLength(1);
  });

  it.each([
    ['deleted', 'Lakes weekend was deleted.'],
    ['removed', 'You are no longer on Lakes weekend.'],
  ] as const)('closes a trip that is gone (%s), forgets its copy and says so; the trip of this browser stays', async (reason, text) => {
    const localRaw = JSON.stringify({ version: 4, state: smallTrip('loc', 'Home trip') });
    browser.storage.setItem(LOCAL_KEY, localRaw);
    const ws = await openLive();
    store().dispatch(title('a', 'Never sent'));
    ws.say({ type: 'gone', reason });
    expect(store().state).toBeNull();
    expect(store().role).toBeNull();
    // The trip here was opened as its owner: deleting it was their own doing.
    expect(page.said.at(-1)).toEqual(reason === 'deleted' ? { text } : { text, tone: 'error' });
    expect(live()).toMatchObject({ tripId: null, status: 'idle', waiting: 0 });
    expect(ws.readyState).toBe(3);
    vi.advanceTimersByTime(60_000);
    expect(browser.storage.getItem(CACHE_KEY)).toBeNull();
    expect(browser.sockets).toHaveLength(1);
    expect(browser.storage.getItem(LOCAL_KEY)).toBe(localRaw);
    expect(browser.storage.getItem('trip-planner:open')).toBe('none');
    expect(browser.tripInAddress).toBeNull();
    // The server then closes the connection: nothing more happens.
    ws.hangUp(CLOSE_NOT_FOUND);
    expect(page.said).toHaveLength(1);
  });

  it('treats a connection closed as "not found" as being removed', async () => {
    const ws = await openLive();
    ws.hangUp(CLOSE_NOT_FOUND);
    expect(store().state).toBeNull();
    expect(page.said.at(-1)).toEqual({ text: 'You are no longer on Lakes weekend.', tone: 'error' });
    vi.advanceTimersByTime(60_000);
    expect(browser.storage.getItem(CACHE_KEY)).toBeNull();
    expect(browser.sockets).toHaveLength(1);
  });
});

describe('the connection', () => {
  it('waits for the person to sign in when the server no longer knows them, keeping changes', async () => {
    const base = smallTrip(ID);
    const ws = await openLive(base);
    ws.hangUp(CLOSE_SIGNED_OUT);
    expect(live().status).toBe('signed-out');
    // No retrying on its own.
    vi.advanceTimersByTime(300_000);
    expect(browser.sockets).toHaveLength(1);
    store().dispatch(title('a', 'While signed out'));
    vi.advanceTimersByTime(600);
    expect(live().waiting).toBe(1);
    expect(cache().pending).toHaveLength(1);
    // Signing in wakes it.
    page.live.wakeLive();
    expect(browser.sockets).toHaveLength(2);
    expect(live().status).toBe('connecting');
    const fresh = browser.hello(base);
    expect(fresh.batches.map((b) => b.ops)).toEqual([[title('a', 'While signed out')]]);
    expect(live().status).toBe('live');
  });

  it('goes offline when the connection drops and tries again after 1, 2, 5, 10, 20 and then every 30 s', async () => {
    const base = smallTrip(ID);
    await openLive(base);
    browser.socket.hangUp(1006);
    expect(live().status).toBe('offline');
    for (const wait of [1000, 2000, 5000, 10_000, 20_000, 30_000, 30_000]) {
      const count = browser.sockets.length;
      vi.advanceTimersByTime(wait - 1);
      expect(browser.sockets).toHaveLength(count);
      vi.advanceTimersByTime(1);
      expect(browser.sockets).toHaveLength(count + 1);
      expect(live().status).toBe('connecting');
      browser.socket.hangUp(1006);
      expect(live().status).toBe('offline');
    }
    // Once in, the count starts again.
    vi.advanceTimersByTime(30_000);
    browser.hello(base);
    browser.socket.hangUp(1011);
    const count = browser.sockets.length;
    vi.advanceTimersByTime(1000);
    expect(browser.sockets).toHaveLength(count + 1);
  });

  it('tries again at once when the network comes back or the page is looked at again', async () => {
    await openLive();
    browser.socket.hangUp(1006);
    page.window.fire('online');
    expect(browser.sockets).toHaveLength(2);
    // The try it was waiting for is off.
    vi.advanceTimersByTime(5000);
    expect(browser.sockets).toHaveLength(2);
    browser.socket.hangUp(1006);
    page.document.visibilityState = 'visible';
    page.document.fire('visibilitychange');
    expect(browser.sockets).toHaveLength(3);
    // While a connection is there, waking does nothing.
    page.window.fire('online');
    page.live.wakeLive();
    expect(browser.sockets).toHaveLength(3);
  });

  it('pings, and starts over when nothing has been heard for over 65 s', async () => {
    const ws = await openLive();
    vi.advanceTimersByTime(25_000);
    expect(ws.sent).toEqual([{ type: 'ping' }]);
    vi.advanceTimersByTime(25_000);
    expect(ws.sent).toEqual([{ type: 'ping' }, { type: 'ping' }]);
    vi.advanceTimersByTime(25_000);
    expect(ws.readyState).toBe(3);
    expect(live().status).toBe('offline');
    vi.advanceTimersByTime(1000);
    expect(browser.sockets).toHaveLength(2);
  });

  it('stays when the server answers the pings', async () => {
    const ws = await openLive();
    for (let i = 0; i < 8; i++) {
      vi.advanceTimersByTime(25_000);
      ws.say({ type: 'pong' });
    }
    expect(browser.sockets).toHaveLength(1);
    expect(live().status).toBe('live');
  });

  it('gives up on a connection that opens but never says hello', async () => {
    keep(smallTrip(ID));
    page = await browser.visit();
    await page.live.openSharedTrip(ID);
    browser.socket.accept();
    vi.advanceTimersByTime(75_000);
    expect(browser.sockets[0]!.readyState).toBe(3);
    expect(live().status).toBe('offline');
  });
});

describe('the copy kept in this browser', () => {
  it('keeps the server’s copy, its revision, the role and the changes waiting, and a reload shows and sends them', async () => {
    const base = smallTrip(ID);
    await openLive(base, { rev: 4, role: 'editor' });
    browser.socket.hangUp(1006);
    store().dispatch(title('a', 'Offline edit'));
    vi.advanceTimersByTime(60);
    store().dispatch(notes('b', 'Second offline edit'));
    vi.advanceTimersByTime(500);
    const kept = cache();
    expect(kept).toMatchObject({ v: 1, rev: 4, role: 'editor', you: ME.id });
    expect(kept.base).toEqual(base);
    expect(kept.pending.map((b) => b.ops)).toEqual([[title('a', 'Offline edit')], [notes('b', 'Second offline edit')]]);

    // Reload: the address and the pointer say which trip.
    page = await browser.visit();
    expect(page.trip.firstOpen).toEqual({ kind: 'shared', id: ID });
    expect(store().state).toBeNull();
    page.boot.boot();
    await settle();
    expect(shown().events.a!.title).toBe('Offline edit');
    expect(shown().events.b!.notes).toBe('Second offline edit');
    expect(store().role).toBe('editor');
    expect(live()).toMatchObject({ tripId: ID, waiting: 2 });
    const ws = browser.hello(base, { rev: 4, role: 'editor' });
    expect(ws.batches).toEqual(kept.pending.map((b) => ({ type: 'ops', ...b })));
    // Their echo, under the earlier page's id, is known as this page's own.
    const showing = store().state;
    for (const [i, b] of kept.pending.entries()) ws.say(opsFrom(ME.id, b.client, b.batch, 5 + i, b.ops));
    expect(store().state).toBe(showing);
    expect(live().waiting).toBe(0);
  });

  it('keeps a change made just before the page is left', async () => {
    await openLive();
    store().dispatch(title('a', 'Last moment'));
    page = await browser.visit();
    page.boot.boot();
    await settle();
    expect(shown().events.a!.title).toBe('Last moment');
    expect(live().waiting).toBe(1);
  });

  it('keeps changes made on a trip that is then closed, for when it is opened again', async () => {
    const base = smallTrip(ID);
    await openLive(base);
    browser.socket.hangUp(1006);
    store().dispatch(title('a', 'Before closing'));
    store().close();
    expect(cache().pending.map((b) => b.ops)).toEqual([[title('a', 'Before closing')]]);
    expect(page.live.peekCached(ID)?.waiting).toBe(1);
    await page.live.openSharedTrip(ID);
    expect(shown().events.a!.title).toBe('Before closing');
    const ws = browser.hello(base);
    expect(ws.batches.map((b) => b.ops)).toEqual([[title('a', 'Before closing')]]);
  });

  it('opens from the copy on boot without waiting, so the first screen is the trip', async () => {
    keep(smallTrip(ID));
    browser.storage.setItem('trip-planner:open', `shared:${ID}`);
    page = await browser.visit();
    page.boot.boot();
    expect(shown().trip.id).toBe(ID);
  });

  it('carries on when the copy can’t be written (storage full)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ws = await openLive();
    const setItem = browser.storage.setItem.bind(browser.storage);
    vi.spyOn(browser.storage, 'setItem').mockImplementation((k: string, v: string) => {
      if (k.startsWith('trip-planner:shared:')) throw new DOMException('Quota exceeded', 'QuotaExceededError');
      setItem(k, v);
    });
    expect(store().dispatch(title('a', 'Still works'))).toBe(true);
    vi.advanceTimersByTime(600);
    expect(warn).toHaveBeenCalled();
    expect(ws.batches).toHaveLength(1);
    expect(shown().events.a!.title).toBe('Still works');
  });

  it('reads no copy that is not one', async () => {
    browser.storage.setItem(CACHE_KEY, '{not json');
    browser.storage.setItem('trip-planner:shared:sh2', JSON.stringify({ v: 1, rev: 0, base: smallTrip('other-id'), role: 'owner', pending: [] }));
    browser.server.on(`GET /api/trips/${ID}`, { status: 404, json: { error: 'not-found', message: 'Not found.' } });
    page = await browser.visit();
    expect(page.live.peekCached(ID)).toBeNull();
    expect(page.live.peekCached('sh2')).toBeNull();
    expect(await page.live.openSharedTrip(ID)).toBe(false);
  });
});
