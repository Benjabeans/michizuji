/**
 * The live session's edges: whose changes a copy holds when someone else signs in, the server
 * too busy for a long queue, a trip this person leaves or deletes themselves, the server no
 * longer knowing who this is, and the last change before a shared trip closes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLOSE_NOT_FOUND, CLOSE_SIGNED_OUT, applyOps } from '@shared';
import type { Account, Batch, Member, Op, Role, ServerMessage, TripState } from '@shared';
import { FakeBrowser, ME, OTHER, settle, smallTrip } from './fakeBrowser.ts';
import type { FakeSocket, Page } from './fakeBrowser.ts';

const ID = 'sh1';
const LOCAL_KEY = 'trip-planner:trip';
const ACCOUNT_KEY = 'trip-planner:account';
const cacheKey = (id: string) => `trip-planner:shared:${id}`;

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

// The accounts behind the members the fake server speaks as.
const MINE: Account = { id: ME.id, name: ME.name, email: 'robin@example.test' };
const THEIRS: Account = { id: OTHER.id, name: OTHER.name, email: 'kit@example.test' };
const SIGN_IN = { google: true, dev: false };

const LOCAL = smallTrip('loc', 'Home trip');
const LOCAL_RAW = JSON.stringify({ version: 4, state: LOCAL });

let browser: FakeBrowser;
let page: Page;

const store = () => page.trip.useTrip.getState();
const shown = () => store().state!;
const live = () => page.live.useLive.getState();
const account = () => page.account.useAccount.getState();
const cache = (id = ID) => browser.storage.json<Cached>(cacheKey(id))!;
const title = (id: string, text: string): Op => ({ t: 'event.patch', id, patch: { title: text } });
const notes = (id: string, text: string): Op => ({ t: 'event.patch', id, patch: { notes: text } });

/** Keeps a copy of a shared trip in this browser, as an earlier visit would have. */
function keep(state: TripState, over: Partial<Cached> = {}): void {
  const cached: Cached = { v: 1, rev: 0, base: state, role: 'owner', pending: [], syncedAt: null, you: null, members: [], ...over };
  browser.storage.setItem(cacheKey(state.trip.id), JSON.stringify(cached));
}

/** Opens the shared trip from its copy and lets the server say hello (as ME). */
async function openLive(state: TripState = smallTrip(ID), options: { role?: Role } = {}): Promise<FakeSocket> {
  keep(state, { role: options.role ?? 'owner' });
  page = await browser.visit();
  expect(await page.live.openSharedTrip(state.trip.id)).toBe(true);
  return browser.hello(state, { role: options.role ?? 'owner' });
}

/** What the server says when asked who is signed in, and their (empty) list of trips. */
function serverKnows(who: Account | null): void {
  browser.server.on('GET /api/me', { json: { account: who, signIn: SIGN_IN } });
  browser.server.on('GET /api/trips', { json: { trips: [] } });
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

describe('joining as someone other than the copy was kept for', () => {
  const b1: Batch = { client: 'cl-earlier', batch: 1, ops: [title('a', 'Boat at dawn')] };
  const b2: Batch = { client: 'cl-earlier', batch: 2, ops: [notes('b', 'Closed Mondays')] };

  it('drops the changes the last person left waiting: none are sent, and the copy no longer holds them', async () => {
    const base = smallTrip(ID);
    keep(base, { rev: 3, role: 'editor', pending: [b1, b2], you: 'ac-someone-else' });
    page = await browser.visit();
    await page.live.openSharedTrip(ID);
    // Until the server says who this is, the copy shows as it was kept.
    expect(shown().events.a!.title).toBe('Boat at dawn');
    expect(live().waiting).toBe(2);
    // A change made before the server answers is only gathered so far; it goes with the rest.
    store().dispatch(title('b', 'Made while joining'));
    expect(live().waiting).toBe(3);

    const server = applyOps(base, [notes('a', 'Bring a jacket')]);
    const ws = browser.hello(server, { rev: 7, role: 'editor', you: ME.id });
    expect(ws.batches).toEqual([]);
    expect(live()).toMatchObject({ status: 'live', you: ME.id, waiting: 0 });
    expect(shown()).toEqual(server);
    // The gathering time ends with nothing left to send.
    vi.advanceTimersByTime(500);
    expect(ws.batches).toEqual([]);
    expect(cache()).toMatchObject({ rev: 7, role: 'editor', pending: [], you: ME.id });
    expect(cache().base).toEqual(server);
  });

  it.each([
    ['the same person', ME.id],
    ['no one known yet (a trip just fetched, or moved to the account)', null],
  ])('sends the changes waiting again when the copy was kept for %s', async (_case, you) => {
    keep(smallTrip(ID), { pending: [b1, b2], you });
    page = await browser.visit();
    await page.live.openSharedTrip(ID);
    const ws = browser.hello(smallTrip(ID), { you: ME.id });
    expect(ws.batches).toEqual([
      { type: 'ops', ...b1 },
      { type: 'ops', ...b2 },
    ]);
    expect(live().waiting).toBe(2);
    expect(shown().events.a!.title).toBe('Boat at dawn');
    vi.advanceTimersByTime(500);
    expect(cache()).toMatchObject({ pending: [b1, b2], you: ME.id });
  });

  // Another tab signed in as someone else while this one was offline.
  it('drops them too when the same page joins again as someone else', async () => {
    const ws = await openLive();
    ws.hangUp(1006);
    store().dispatch(title('a', 'Made offline'));
    vi.advanceTimersByTime(1000);
    expect(browser.sockets).toHaveLength(2);
    const fresh = browser.hello(smallTrip(ID), { role: 'editor', you: OTHER.id });
    expect(fresh.batches).toEqual([]);
    expect(live()).toMatchObject({ you: OTHER.id, waiting: 0 });
    expect(shown().events.a!.title).toBe('Boat');
  });
});

describe('someone else signing in on this browser', () => {
  /** Copies kept for the person signed in before, for no one known yet, and for the person now. */
  function keepCopiesOfEach(): void {
    keep(smallTrip('sh-old', 'Old trip'), { you: THEIRS.id, pending: [{ client: 'cl-earlier', batch: 1, ops: [title('a', 'Theirs')] }] });
    keep(smallTrip('sh-new', 'Not joined yet'), { you: null });
    keep(smallTrip('sh-mine', 'Mine'), { you: MINE.id });
  }

  it('forgets every copy when the account known here was someone else, closing the open one even before it has joined', async () => {
    browser.storage.setItem(ACCOUNT_KEY, JSON.stringify({ account: THEIRS, trips: [] }));
    browser.storage.setItem(LOCAL_KEY, LOCAL_RAW);
    keepCopiesOfEach();
    page = await browser.visit();
    // The trip open has not joined yet (no hello), and has a change waiting.
    await page.live.openSharedTrip('sh-new');
    const ws = browser.socket;
    store().dispatch(title('a', 'Not sent'));
    serverKnows(MINE);
    await page.account.refreshAccount();
    expect(store().state).toEqual(LOCAL);
    expect(store().role).toBeNull();
    expect(live()).toMatchObject({ tripId: null, status: 'idle' });
    expect(ws.closedWith).toBe(1000);
    expect(page.live.cachedTripIds()).toEqual([]);
    vi.advanceTimersByTime(60_000);
    expect(page.live.cachedTripIds()).toEqual([]);
    expect(browser.sockets).toHaveLength(1);
    expect(account()).toMatchObject({ status: 'signed-in', account: MINE });
  });

  describe('with no account known here (the server ended the last session)', () => {
    it('forgets the copies of other accounts, and closes the open one that is theirs for good', async () => {
      browser.storage.setItem(LOCAL_KEY, LOCAL_RAW);
      keepCopiesOfEach();
      page = await browser.visit();
      await page.live.openSharedTrip('sh-old');
      const ws = browser.socket;
      serverKnows(MINE);
      await page.account.refreshAccount();
      expect(store().state).toEqual(LOCAL);
      expect(store().role).toBeNull();
      expect(ws.closedWith).toBe(1000);
      expect(page.live.cachedTripIds().sort()).toEqual(['sh-mine', 'sh-new']);
      // Closing wrote nothing back.
      vi.advanceTimersByTime(60_000);
      expect(page.live.cachedTripIds().sort()).toEqual(['sh-mine', 'sh-new']);
      expect(account()).toMatchObject({ status: 'signed-in', account: MINE });
    });

    it.each([
      ['no one known yet (not joined)', 'sh-new'],
      ['the person now signed in', 'sh-mine'],
    ])('keeps open a shared trip kept for %s, and the copies that are not someone else’s', async (_case, open) => {
      keepCopiesOfEach();
      keep(smallTrip(open, 'Open one'), { you: open === 'sh-mine' ? MINE.id : null, pending: [{ client: 'cl-earlier', batch: 1, ops: [title('a', 'Waiting')] }] });
      page = await browser.visit();
      await page.live.openSharedTrip(open);
      const ws = browser.socket;
      serverKnows(MINE);
      await page.account.refreshAccount();
      expect(shown().trip.id).toBe(open);
      expect(live()).toMatchObject({ tripId: open, waiting: 1 });
      expect(ws.closedWith).toBeNull();
      expect(page.live.cachedTripIds().sort()).toEqual(['sh-mine', 'sh-new']);
      // The server then says it is theirs: what was waiting goes.
      browser.hello(smallTrip(open, 'Open one'), { you: MINE.id });
      expect(ws.batches.map((b) => b.ops)).toEqual([[title('a', 'Waiting')]]);
    });
  });

  it.each([
    ['the server says no one is signed in', () => page.account.refreshAccount()],
    ['the list of trips says no one is signed in', () => page.account.refreshTrips()],
  ])('keeps every copy, whoever it was kept for, and the open trip, when %s', async (_case, ask) => {
    browser.storage.setItem(ACCOUNT_KEY, JSON.stringify({ account: MINE, trips: [] }));
    keepCopiesOfEach();
    const ws = await openLive();
    store().dispatch(title('a', 'Sent, not taken'));
    vi.advanceTimersByTime(60);
    expect(ws.batches).toHaveLength(1);
    browser.server.on('GET /api/me', { json: { account: null, signIn: SIGN_IN } });
    browser.server.on('GET /api/trips', { status: 401, json: { error: 'signed-out', message: 'Not signed in.' } });
    await ask();
    vi.advanceTimersByTime(5000);
    expect(account()).toMatchObject({ status: 'signed-out', account: null, trips: null });
    expect(page.live.cachedTripIds().sort()).toEqual(['sh-mine', 'sh-new', 'sh-old', ID]);
    expect(shown().trip.id).toBe(ID);
    expect(live()).toMatchObject({ tripId: ID, waiting: 1 });
    expect(cache().pending.map((b) => b.ops)).toEqual([[title('a', 'Sent, not taken')]]);
    expect(ws.open).toBe(true);
  });
});

describe('the server too busy for the changes sent', () => {
  const busy = (b: Batch): ServerMessage => ({ type: 'reject', client: b.client, batch: b.batch, reason: 'busy', message: 'Too much at once.' });

  /** Opens the trip live and sends three changes, a batch each. */
  async function sendThree(): Promise<FakeSocket> {
    const ws = await openLive();
    for (const text of ['One', 'Two', 'Three']) {
      store().dispatch(notes('a', text));
      vi.advanceTimersByTime(60);
    }
    expect(ws.batches).toHaveLength(3);
    return ws;
  }

  it('drops nothing, hangs up, and joins again after 2 s, sending everything waiting once, in order', async () => {
    const ws = await sendThree();
    const before = store().state;
    ws.say(busy(ws.batches[1]!));
    expect(live().waiting).toBe(3);
    expect(store().state).toBe(before);
    expect(page.said).toEqual([]);
    // The page closed it (a hang-up from the far end leaves no code here).
    expect(ws.readyState).toBe(3);
    expect(ws.closedWith).not.toBeNull();
    // While it waits out the pause it says so, rather than "live" with no connection.
    expect(live().status).toBe('connecting');
    vi.advanceTimersByTime(1999);
    expect(browser.sockets).toHaveLength(1);
    expect(live().status).toBe('connecting');
    vi.advanceTimersByTime(1);
    expect(browser.sockets).toHaveLength(2);
    expect(live().status).toBe('connecting');
    const fresh = browser.hello(smallTrip(ID));
    expect(fresh.batches).toEqual(ws.batches);
    expect(fresh.batches.map((b) => b.ops)).toEqual([[notes('a', 'One')], [notes('a', 'Two')], [notes('a', 'Three')]]);
    expect(ws.batches).toHaveLength(3);
    expect(live()).toMatchObject({ status: 'live', waiting: 3 });
    expect(shown().events.a!.notes).toBe('Three');
    expect(page.said).toEqual([]);
  });

  // The page stops listening to a connection it closed, so the rest of the burst is not heard.
  it('makes one pause of a run of refusals', async () => {
    const ws = await sendThree();
    for (const b of ws.batches) ws.say(busy(b));
    vi.advanceTimersByTime(2000);
    expect(browser.sockets).toHaveLength(2);
    vi.advanceTimersByTime(20_000);
    expect(browser.sockets).toHaveLength(2);
    expect(live().waiting).toBe(3);
    expect(page.said).toEqual([]);
  });

  it('keeps a change made during the pause, and sends it after the older ones once joined again', async () => {
    const ws = await sendThree();
    ws.say(busy(ws.batches[2]!));
    vi.advanceTimersByTime(500);
    store().dispatch(title('b', 'During the pause'));
    vi.advanceTimersByTime(60);
    expect(live().waiting).toBe(4);
    expect(ws.batches).toHaveLength(3);
    vi.advanceTimersByTime(1440);
    expect(browser.sockets).toHaveLength(2);
    expect(cache().pending).toHaveLength(4);
    const fresh = browser.hello(smallTrip(ID));
    expect(fresh.batches.slice(0, 3)).toEqual(ws.batches);
    expect(fresh.batches.map((b) => b.ops)).toEqual([[notes('a', 'One')], [notes('a', 'Two')], [notes('a', 'Three')], [title('b', 'During the pause')]]);
  });

  it('does not join again when the trip is closed during the pause', async () => {
    const ws = await sendThree();
    ws.say(busy(ws.batches[0]!));
    store().close();
    vi.advanceTimersByTime(60_000);
    expect(browser.sockets).toHaveLength(1);
    expect(cache().pending).toHaveLength(3);
  });
});

describe('leaving or deleting a trip oneself', () => {
  const ways = [
    ['leaving', 'leave', 'removed', 'editor'],
    ['deleting', 'delete', 'deleted', 'owner'],
  ] as const;
  type Way = (typeof ways)[number][1];
  const route = (way: Way) => (way === 'leave' ? `DELETE /api/trips/${ID}/members/${ME.id}` : `DELETE /api/trips/${ID}`);
  const run = (way: Way) => (way === 'leave' ? page.account.leaveSharedTrip(ID) : page.account.deleteSharedTrip(ID));

  /** Leaves or deletes, with the server's answer; afterwards the list of trips is empty. */
  async function goAway(way: Way, answer: () => { json: unknown }): Promise<void> {
    browser.server.on(route(way), answer);
    browser.server.on('GET /api/trips', { json: { trips: [] } });
    await run(way);
  }

  it.each(ways)('says nothing on %s when the server says it is gone, and closes as not found, before it answers', async (_case, way, reason, role) => {
    const ws = await openLive(smallTrip(ID), { role });
    await goAway(way, () => {
      browser.socket.say({ type: 'gone', reason });
      browser.socket.hangUp(CLOSE_NOT_FOUND);
      return { json: { ok: true } };
    });
    vi.advanceTimersByTime(5000);
    expect(page.said).toEqual([]);
    expect(store().state).toBeNull();
    expect(live()).toMatchObject({ tripId: null, status: 'idle' });
    expect(browser.storage.getItem(cacheKey(ID))).toBeNull();
    expect(ws.readyState).toBe(3);
    expect(browser.sockets).toHaveLength(1);
  });

  it.each(ways)('says nothing on %s when only the "not found" close comes before the answer', async (_case, way, _reason, role) => {
    await openLive(smallTrip(ID), { role });
    await goAway(way, () => {
      browser.socket.hangUp(CLOSE_NOT_FOUND);
      return { json: { ok: true } };
    });
    vi.advanceTimersByTime(5000);
    expect(page.said).toEqual([]);
    expect(store().state).toBeNull();
    expect(browser.storage.getItem(cacheKey(ID))).toBeNull();
    expect(browser.sockets).toHaveLength(1);
  });

  it.each([
    [4999, []],
    [5000, [{ text: 'You are no longer on Lakes weekend.', tone: 'error' }]],
  ])('takes the trip going as this person’s own doing for 5 s: opened again and removed %i ms after leaving', async (after, said) => {
    await openLive(smallTrip(ID), { role: 'editor' });
    await goAway('leave', () => ({ json: { ok: true } }));
    vi.advanceTimersByTime(after);
    // Invited again, and opened again from the server.
    browser.server.on(`GET /api/trips/${ID}`, { json: { state: smallTrip(ID), rev: 0, role: 'editor' } });
    expect(await page.live.openSharedTrip(ID)).toBe(true);
    const ws = browser.hello(smallTrip(ID), { role: 'editor' });
    ws.say({ type: 'gone', reason: 'removed' });
    expect(page.said).toEqual(said);
    expect(store().state).toBeNull();
  });

  it.each([
    ['delete', { status: 403, json: { error: 'forbidden', message: 'Only the owner can delete this trip.' } }, 'forbidden'],
    ['leave', { status: 500, json: { error: 'server', message: 'Something went wrong on the server.' } }, 'error'],
  ] as const)('stops expecting the trip to go 5 s after the server refuses to %s it', async (way, reply, code) => {
    const ws = await openLive(smallTrip(ID), { role: 'editor' });
    browser.server.on(route(way), reply);
    await expect(run(way)).rejects.toMatchObject({ code });
    expect(shown().trip.id).toBe(ID);
    vi.advanceTimersByTime(5000);
    ws.say({ type: 'gone', reason: 'deleted' });
    expect(page.said).toEqual([{ text: 'Lakes weekend was deleted by its owner.', tone: 'error' }]);
    expect(store().state).toBeNull();
  });

  it('still says so when the open trip goes while another one is being left', async () => {
    const ws = await openLive(smallTrip(ID), { role: 'editor' });
    browser.server.on(`DELETE /api/trips/sh2/members/${ME.id}`, () => {
      ws.say({ type: 'gone', reason: 'removed' });
      return { json: { ok: true } };
    });
    browser.server.on('GET /api/trips', { json: { trips: [] } });
    await page.account.leaveSharedTrip('sh2');
    expect(page.said).toEqual([{ text: 'You are no longer on Lakes weekend.', tone: 'error' }]);
    expect(store().state).toBeNull();
  });
});

describe('the server no longer knowing who this is', () => {
  /** Signed in as MINE, with the shared trip open and live, and a change sent but not yet taken. */
  async function signedInAndLive(): Promise<FakeSocket> {
    browser.storage.setItem(ACCOUNT_KEY, JSON.stringify({ account: MINE, trips: [] }));
    browser.storage.setItem(LOCAL_KEY, LOCAL_RAW);
    serverKnows(MINE);
    const ws = await openLive();
    await page.account.refreshAccount();
    expect(account()).toMatchObject({ status: 'signed-in', account: MINE });
    store().dispatch(title('a', 'Not taken yet'));
    vi.advanceTimersByTime(60);
    expect(live().waiting).toBe(1);
    return ws;
  }

  it('asks again who is signed in, and shows signed out, keeping the trip open and its copy with the change waiting', async () => {
    const ws = await signedInAndLive();
    serverKnows(null);
    ws.hangUp(CLOSE_SIGNED_OUT);
    expect(live().status).toBe('signed-out');
    await settle();
    expect(browser.server.callsTo('GET /api/me')).toHaveLength(2);
    expect(account()).toMatchObject({ status: 'signed-out', account: null, trips: null });
    expect(browser.storage.getItem(ACCOUNT_KEY)).toBeNull();
    vi.advanceTimersByTime(60_000);
    expect(live()).toMatchObject({ tripId: ID, status: 'signed-out', waiting: 1 });
    expect(shown().events.a!.title).toBe('Not taken yet');
    expect(cache()).toMatchObject({ you: ME.id });
    expect(cache().pending.map((b) => b.ops)).toEqual([[title('a', 'Not taken yet')]]);
    expect(browser.sockets).toHaveLength(1);
  });

  it('closes the trip and forgets its copy when the server now knows someone else', async () => {
    const ws = await signedInAndLive();
    serverKnows(THEIRS);
    ws.hangUp(CLOSE_SIGNED_OUT);
    await settle();
    expect(account()).toMatchObject({ status: 'signed-in', account: THEIRS });
    expect(store().state).toEqual(LOCAL);
    expect(live()).toMatchObject({ tripId: null, status: 'idle' });
    vi.advanceTimersByTime(60_000);
    expect(page.live.cachedTripIds()).toEqual([]);
  });
});

describe('closing a shared trip right after a change', () => {
  it.each([
    ['closing it', () => store().close(), null],
    ['going back to the trip of this browser', () => store().openLocal(), 'loc'],
    ['opening another shared trip', () => page.live.openSharedTrip('sh2'), 'sh2'],
  ])('sends the change of the last 60 ms before the connection closes (%s), keeping it until taken', async (_case, leave, then) => {
    browser.storage.setItem(LOCAL_KEY, LOCAL_RAW);
    keep(smallTrip('sh2', 'Coast week'));
    const ws = await openLive();
    store().dispatch(title('a', 'Last word'));
    expect(ws.batches).toEqual([]);
    await leave();
    expect(store().state?.trip.id ?? null).toBe(then);
    // The fake connection refuses anything sent once closed, so this went first.
    expect(ws.closedWith).toBe(1000);
    expect(ws.batches.map((b) => b.ops)).toEqual([[title('a', 'Last word')]]);
    const { client, batch, ops } = ws.batches[0]!;
    const sent: Batch = { client, batch, ops };
    expect(cache().pending).toEqual([sent]);
    vi.advanceTimersByTime(60_000);
    expect(ws.batches).toHaveLength(1);
    expect(cache().pending).toEqual([sent]);
  });

  it('sends nothing when the server had not said hello yet, and sends the change on the next open', async () => {
    keep(smallTrip(ID));
    page = await browser.visit();
    await page.live.openSharedTrip(ID);
    const ws = browser.socket.accept();
    store().dispatch(title('a', 'Before hello'));
    store().close();
    expect(ws.sent).toEqual([]);
    expect(ws.closedWith).toBe(1000);
    expect(cache().pending.map((b) => b.ops)).toEqual([[title('a', 'Before hello')]]);
    vi.advanceTimersByTime(60_000);
    expect(ws.sent).toEqual([]);
    expect(await page.live.openSharedTrip(ID)).toBe(true);
    expect(shown().events.a!.title).toBe('Before hello');
    const fresh = browser.hello(smallTrip(ID));
    expect(fresh.batches.map((b) => b.ops)).toEqual([[title('a', 'Before hello')]]);
  });
});
