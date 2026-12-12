import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Account, Op, TripState, TripSummary } from '@shared';
import { CLOSE_SIGNED_OUT } from '@shared';
import { FakeBrowser, settle, smallTrip } from './fakeBrowser.ts';
import type { Page } from './fakeBrowser.ts';

const ID = 'sh1';
const LOCAL_KEY = 'trip-planner:trip';
const ACCOUNT_KEY = 'trip-planner:account';

const ROBIN: Account = { id: 'ac-robin', name: 'Robin Vale', email: 'robin@example.test' };
const JO: Account = { id: 'ac-jo', name: 'Jo Park', email: 'jo@example.test' };
const SIGN_IN = { google: true, dev: false };

const summary = (id: string, name: string): TripSummary => ({ id, name, startDate: '2030-05-01', endDate: '2030-05-04', role: 'editor', owner: 'Kit Marsh', members: 3, updatedAt: 1_900_000_000_000 });
const ROBINS_TRIPS = [summary(ID, 'Lakes weekend'), summary('sh2', 'Coast week')];

const LOCAL = smallTrip('loc', 'Home trip');
const LOCAL_RAW = JSON.stringify({ version: 4, state: LOCAL });

let browser: FakeBrowser;
let page: Page;

const store = () => page.trip.useTrip.getState();
const account = () => page.account.useAccount.getState();
const title = (id: string, text: string): Op => ({ t: 'event.patch', id, patch: { title: text } });

function keepShared(state: TripState): void {
  browser.storage.setItem(`trip-planner:shared:${state.trip.id}`, JSON.stringify({ v: 1, rev: 0, base: state, role: 'editor', pending: [], syncedAt: null, you: null, members: [] }));
}

/** Robin was signed in on the last visit, with two shared trips kept here and the first one open. */
async function robinWithSharedOpen(): Promise<void> {
  browser.storage.setItem(ACCOUNT_KEY, JSON.stringify({ account: ROBIN, trips: ROBINS_TRIPS }));
  browser.storage.setItem(LOCAL_KEY, LOCAL_RAW);
  keepShared(smallTrip(ID));
  keepShared(smallTrip('sh2', 'Coast week'));
  page = await browser.visit();
  await page.live.openSharedTrip(ID);
  browser.hello(smallTrip(ID), { role: 'editor', you: ROBIN.id });
  expect(store().state?.trip.id).toBe(ID);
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

describe('asking the server who is signed in', () => {
  it('is checking at first, then signed in with the trips shared with them, kept for next time', async () => {
    browser.server.on('GET /api/me', { json: { account: ROBIN, signIn: SIGN_IN } });
    browser.server.on('GET /api/trips', { json: { trips: ROBINS_TRIPS } });
    page = await browser.visit();
    expect(account()).toMatchObject({ status: 'checking', account: null, trips: null, signIn: { google: false, dev: false } });
    await page.account.refreshAccount();
    expect(account()).toEqual({ status: 'signed-in', account: ROBIN, signIn: SIGN_IN, trips: ROBINS_TRIPS });
    expect(browser.storage.json(ACCOUNT_KEY)).toEqual({ account: ROBIN, trips: ROBINS_TRIPS });
    // The next visit shows them before the server has answered.
    page = await browser.visit();
    expect(account()).toMatchObject({ status: 'checking', account: ROBIN, trips: ROBINS_TRIPS });
  });

  it('is signed out when no one is, with the ways to sign in the server offers', async () => {
    browser.server.on('GET /api/me', { json: { account: null, signIn: { google: true, dev: true } } });
    page = await browser.visit();
    await page.account.refreshAccount();
    expect(account()).toEqual({ status: 'signed-out', account: null, signIn: { google: true, dev: true }, trips: null });
    expect(browser.storage.getItem(ACCOUNT_KEY)).toBeNull();
    expect(browser.server.callsTo('GET /api/trips')).toEqual([]);
  });

  it.each([
    ['no connection', 'network-down' as const],
    ['a gateway error', { status: 502, json: { message: 'Bad gateway' } }],
    ['a gateway error page', { status: 503, text: '<html>Service unavailable</html>' }],
    ['a server error', { status: 500, json: { error: 'server', message: 'Something went wrong on the server.' } }],
  ])('is offline on %s, showing what was known last', async (_case, reply) => {
    browser.storage.setItem(ACCOUNT_KEY, JSON.stringify({ account: ROBIN, trips: ROBINS_TRIPS }));
    keepShared(smallTrip(ID));
    browser.server.on('GET /api/me', reply);
    page = await browser.visit();
    await page.account.refreshAccount();
    expect(account()).toMatchObject({ status: 'offline', account: ROBIN, trips: ROBINS_TRIPS });
    expect(browser.storage.json(ACCOUNT_KEY)).toEqual({ account: ROBIN, trips: ROBINS_TRIPS });
    expect(page.live.cachedTripIds()).toEqual([ID]);
  });

  it.each([
    ['the page itself', { status: 200, text: '<!doctype html><div id="root"></div>' }],
    ['a plain 404 page', { status: 404, text: 'Not Found', type: 'text/plain' }],
  ])('is unavailable when the answer is %s, not JSON: there is no trip server here', async (_case, reply) => {
    browser.server.on('GET /api/me', reply);
    page = await browser.visit();
    await page.account.refreshAccount();
    expect(account().status).toBe('unavailable');
  });

  it('keeps the shared trips’ copies and the open one when the same person is signed in', async () => {
    await robinWithSharedOpen();
    browser.server.on('GET /api/me', { json: { account: ROBIN, signIn: SIGN_IN } });
    browser.server.on('GET /api/trips', { json: { trips: ROBINS_TRIPS } });
    await page.account.refreshAccount();
    expect(page.live.cachedTripIds().sort()).toEqual([ID, 'sh2']);
    expect(store().state?.trip.id).toBe(ID);
  });

  // BUG (fixed in account.ts): the copies were dropped before the open shared trip was closed,
  // and closing it wrote its copy back.
  it('forgets every shared trip’s copy, and closes the open one, when someone else signs in', async () => {
    await robinWithSharedOpen();
    browser.server.on('GET /api/me', { json: { account: JO, signIn: SIGN_IN } });
    browser.server.on('GET /api/trips', { json: { trips: [] } });
    await page.account.refreshAccount();
    expect(page.live.cachedTripIds()).toEqual([]);
    vi.advanceTimersByTime(5000);
    expect(page.live.cachedTripIds()).toEqual([]);
    expect(store().state).toEqual(LOCAL);
    expect(store().role).toBeNull();
    expect(browser.sockets[0]!.readyState).toBe(3);
    expect(account()).toMatchObject({ status: 'signed-in', account: JO, trips: [] });
    expect(browser.storage.json(ACCOUNT_KEY)).toEqual({ account: JO, trips: [] });
  });

  // BUG (fixed in account.ts): the last person's list of trips stayed, for the new person, until
  // theirs came in, and for good when it did not.
  it('does not show someone else the last person’s trips when theirs can’t be fetched', async () => {
    browser.storage.setItem(ACCOUNT_KEY, JSON.stringify({ account: ROBIN, trips: ROBINS_TRIPS }));
    browser.server.on('GET /api/me', { json: { account: JO, signIn: SIGN_IN } });
    browser.server.on('GET /api/trips', 'network-down');
    page = await browser.visit();
    await page.account.refreshAccount();
    expect(account()).toMatchObject({ status: 'signed-in', account: JO, trips: null });
    expect(browser.storage.json(ACCOUNT_KEY)).toEqual({ account: JO, trips: null });
  });

  it('keeps the copies, and the open trip, when the server says no one is signed in now', async () => {
    await robinWithSharedOpen();
    browser.server.on('GET /api/me', { json: { account: null, signIn: SIGN_IN } });
    await page.account.refreshAccount();
    vi.advanceTimersByTime(5000);
    expect(page.live.cachedTripIds()).toContain(ID);
    expect(store().state?.trip.id).toBe(ID);
    expect(account()).toMatchObject({ status: 'signed-out', account: null, trips: null });
  });

  // The session ended (not a sign-out here): changes not yet sent wait for the same person.
  it('keeps changes not yet sent when the session only ended, for the same person signing in again', async () => {
    await robinWithSharedOpen();
    browser.socket.hangUp(CLOSE_SIGNED_OUT);
    store().dispatch(title('a', 'Made while signed out'));
    // Reload; the server no longer knows this browser.
    browser.server.on('GET /api/me', { json: { account: null, signIn: SIGN_IN } });
    page = await browser.visit();
    page.boot.boot();
    await settle();
    expect(page.live.peekCached(ID)?.waiting).toBe(1);
  });

  it('is signed out when the list of trips says so, and keeps the copies', async () => {
    await robinWithSharedOpen();
    browser.server.on('GET /api/trips', { status: 401, json: { error: 'signed-out', message: 'Not signed in.' } });
    await page.account.refreshTrips();
    vi.advanceTimersByTime(5000);
    expect(account()).toMatchObject({ status: 'signed-out', account: null, trips: null });
    expect(page.live.cachedTripIds()).toContain(ID);
  });

  it('keeps the list it has when the trips can’t be fetched for another reason', async () => {
    browser.storage.setItem(ACCOUNT_KEY, JSON.stringify({ account: ROBIN, trips: ROBINS_TRIPS }));
    browser.server.on('GET /api/trips', 'network-down');
    page = await browser.visit();
    await page.account.refreshTrips();
    expect(account()).toMatchObject({ account: ROBIN, trips: ROBINS_TRIPS });
  });
});

describe('signing in and out', () => {
  it('signs out: the shared trip closes back to the trip of this browser, and no copies are left', async () => {
    await robinWithSharedOpen();
    browser.server.on('POST /api/auth/logout', { json: { ok: true } });
    await page.account.signOut();
    vi.advanceTimersByTime(5000);
    expect(browser.server.callsTo('POST /api/auth/logout')).toHaveLength(1);
    expect(store().state).toEqual(LOCAL);
    expect(store().role).toBeNull();
    expect(page.live.cachedTripIds()).toEqual([]);
    expect(account()).toMatchObject({ status: 'signed-out', account: null, trips: null });
    expect(browser.storage.getItem(ACCOUNT_KEY)).toBeNull();
    expect(browser.storage.getItem(LOCAL_KEY)).toBe(LOCAL_RAW);
    expect(browser.tripInAddress).toBeNull();
  });

  it('signs out here even when the server can’t be reached', async () => {
    await robinWithSharedOpen();
    browser.server.on('POST /api/auth/logout', 'network-down');
    await page.account.signOut();
    vi.advanceTimersByTime(5000);
    expect(page.live.cachedTripIds()).toEqual([]);
    expect(account().status).toBe('signed-out');
    expect(store().state).toEqual(LOCAL);
  });

  it('leaves the trip of this browser open when signing out with it open', async () => {
    browser.storage.setItem(ACCOUNT_KEY, JSON.stringify({ account: ROBIN, trips: ROBINS_TRIPS }));
    browser.storage.setItem(LOCAL_KEY, LOCAL_RAW);
    keepShared(smallTrip(ID));
    browser.server.on('POST /api/auth/logout', { json: { ok: true } });
    page = await browser.visit();
    store().dispatch(title('a', 'Unsaved yet'));
    const before = store().state;
    await page.account.signOut();
    expect(store().state).toBe(before);
    expect(page.live.cachedTripIds()).toEqual([]);
  });

  it('goes to Google to sign in, coming back to this page', async () => {
    browser = new FakeBrowser(`https://trips.example.test/?trip=${ID}`);
    page = await browser.visit();
    page.account.signInWithGoogle();
    expect(browser.address.assign).toHaveBeenCalledWith(`/api/auth/google?return=${encodeURIComponent(`/?trip=${ID}`)}`);
    page.account.signInWithGoogle('/elsewhere');
    expect(browser.address.assign).toHaveBeenLastCalledWith('/api/auth/google?return=%2Felsewhere');
  });

  it('signs in for local testing, then asks again who it is and wakes the live connection', async () => {
    keepShared(smallTrip(ID));
    page = await browser.visit();
    await page.live.openSharedTrip(ID);
    browser.socket.hangUp(CLOSE_SIGNED_OUT);
    expect(page.live.useLive.getState().status).toBe('signed-out');
    browser.server.on('POST /api/auth/dev', { json: { account: ROBIN } });
    browser.server.on('GET /api/me', { json: { account: ROBIN, signIn: { google: false, dev: true } } });
    browser.server.on('GET /api/trips', { json: { trips: ROBINS_TRIPS } });
    await page.account.devSignIn(ROBIN.email, ROBIN.name);
    expect(browser.server.callsTo('POST /api/auth/dev').map((c) => c.body)).toEqual([{ email: ROBIN.email, name: ROBIN.name }]);
    expect(account()).toMatchObject({ status: 'signed-in', account: ROBIN, trips: ROBINS_TRIPS });
    expect(browser.sockets).toHaveLength(2);
    expect(page.live.useLive.getState().status).toBe('connecting');
  });

  it.each([
    ['failed', { text: 'Signing in with Google did not work. Try again.', tone: 'error' }],
    ['cancelled', { text: 'Signing in was cancelled.' }],
  ])('says how signing in went (%s) and takes it out of the address', async (result, note) => {
    browser = new FakeBrowser(`https://trips.example.test/?trip=${ID}&signin=${result}`);
    page = await browser.visit();
    page.account.readSignInResult();
    expect(page.said).toEqual([note]);
    expect(browser.address.href).toBe(`https://trips.example.test/?trip=${ID}`);
  });

  it('says nothing when signing in went well, and leaves an address with nothing to tidy alone', async () => {
    browser = new FakeBrowser('https://trips.example.test/?signin=ok');
    page = await browser.visit();
    page.account.readSignInResult();
    expect(page.said).toEqual([]);
    expect(browser.address.href).toBe('https://trips.example.test/');
    browser.history.replaceState.mockClear();
    page.account.readSignInResult();
    expect(browser.history.replaceState).not.toHaveBeenCalled();
  });
});

describe('deleting and leaving a shared trip', () => {
  it('deletes a trip: it closes if open, its copy goes, and the list is fetched again', async () => {
    await robinWithSharedOpen();
    browser.server.on(`DELETE /api/trips/${ID}`, { json: { ok: true } });
    browser.server.on('GET /api/trips', { json: { trips: [summary('sh2', 'Coast week')] } });
    await page.account.deleteSharedTrip(ID);
    vi.advanceTimersByTime(5000);
    expect(store().state).toBeNull();
    expect(page.live.cachedTripIds()).toEqual(['sh2']);
    expect(account().trips).toEqual([summary('sh2', 'Coast week')]);
    expect(browser.storage.getItem(LOCAL_KEY)).toBe(LOCAL_RAW);
  });

  it('deletes a trip that is not open, leaving the open one as it is', async () => {
    await robinWithSharedOpen();
    browser.server.on('DELETE /api/trips/sh2', { json: { ok: true } });
    browser.server.on('GET /api/trips', { json: { trips: [summary(ID, 'Lakes weekend')] } });
    await page.account.deleteSharedTrip('sh2');
    expect(store().state?.trip.id).toBe(ID);
    expect(page.live.cachedTripIds()).toEqual([ID]);
  });

  it('keeps everything when the server refuses to delete', async () => {
    await robinWithSharedOpen();
    browser.server.on(`DELETE /api/trips/${ID}`, { status: 403, json: { error: 'forbidden', message: 'Only the owner can delete this trip.' } });
    await expect(page.account.deleteSharedTrip(ID)).rejects.toMatchObject({ code: 'forbidden' });
    expect(store().state?.trip.id).toBe(ID);
    expect(page.live.cachedTripIds().sort()).toEqual([ID, 'sh2']);
  });

  it('leaves a trip as the signed-in person: it closes, and its copy goes', async () => {
    await robinWithSharedOpen();
    browser.server.on('GET /api/me', { json: { account: ROBIN, signIn: SIGN_IN } });
    browser.server.on('GET /api/trips', { json: { trips: ROBINS_TRIPS } });
    await page.account.refreshAccount();
    browser.server.on(`DELETE /api/trips/${ID}/members/${ROBIN.id}`, { json: { ok: true } });
    browser.server.on('GET /api/trips', { json: { trips: [summary('sh2', 'Coast week')] } });
    await page.account.leaveSharedTrip(ID);
    vi.advanceTimersByTime(5000);
    expect(browser.server.callsTo(`DELETE /api/trips/${ID}/members/${ROBIN.id}`)).toHaveLength(1);
    expect(store().state).toBeNull();
    expect(page.live.cachedTripIds()).toEqual(['sh2']);
  });

  it('leaves as the account the live connection named when the account is not known yet', async () => {
    keepShared(smallTrip(ID));
    page = await browser.visit();
    await page.live.openSharedTrip(ID);
    browser.hello(smallTrip(ID), { role: 'editor', you: 'ac-from-live' });
    browser.server.on(`DELETE /api/trips/${ID}/members/ac-from-live`, { json: { ok: true } });
    await page.account.leaveSharedTrip(ID);
    expect(browser.server.callsTo(`DELETE /api/trips/${ID}/members/ac-from-live`)).toHaveLength(1);
  });

  it('can’t leave with no one signed in', async () => {
    page = await browser.visit();
    await expect(page.account.leaveSharedTrip(ID)).rejects.toThrow('Not signed in.');
  });
});

describe('boot', () => {
  it('reads how signing in went, opens the shared trip the address names, and asks who is signed in', async () => {
    browser = new FakeBrowser(`https://trips.example.test/?trip=${ID}&signin=cancelled`);
    browser.storage.setItem(ACCOUNT_KEY, JSON.stringify({ account: ROBIN, trips: ROBINS_TRIPS }));
    keepShared(smallTrip(ID));
    browser.server.on('GET /api/me', { json: { account: ROBIN, signIn: SIGN_IN } });
    browser.server.on('GET /api/trips', { json: { trips: ROBINS_TRIPS } });
    page = await browser.visit();
    page.boot.boot();
    await settle();
    expect(page.said).toEqual([{ text: 'Signing in was cancelled.' }]);
    expect(store().state?.trip.id).toBe(ID);
    expect(account().status).toBe('signed-in');
    expect(browser.address.href).toBe(`https://trips.example.test/?trip=${ID}`);
  });

  it('opens nothing shared when the trip of this browser was open', async () => {
    browser.storage.setItem(LOCAL_KEY, LOCAL_RAW);
    browser.server.on('GET /api/me', { json: { account: null, signIn: SIGN_IN } });
    page = await browser.visit();
    page.boot.boot();
    await settle();
    expect(store().state).toEqual(LOCAL);
    expect(browser.sockets).toEqual([]);
    expect(account().status).toBe('signed-out');
  });
});
