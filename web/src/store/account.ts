/**
 * Who is signed in, and the trips shared with them (docs/plan.md §7). Signing in is with
 * Google, on the server; this only asks the server and keeps the answer, with a copy in this
 * browser so the list of trips still shows with no connection.
 *
 * A page served without the server (the plain files) is 'unavailable': there is no signing in,
 * and the planner works on the trip of this browser as it always has.
 */
import { create } from 'zustand';
import type { Account, Id, TripSummary } from '@shared';
import { ApiError, api, googleSignInUrl } from '../lib/api.ts';
import { notify } from './notify.ts';
import { useTrip } from './trip.ts';
import { expectGone, forgetAllShared, forgetShared, forgetSharedOf, onLiveSignedOut, useLive, wakeLive } from './live.ts';

/**
 * - checking: asking the server
 * - signed-out / signed-in: the server answered
 * - offline: the server could not be reached; what was known last is shown
 * - unavailable: there is no trip server at this address
 */
export type AccountStatus = 'checking' | 'signed-out' | 'signed-in' | 'offline' | 'unavailable';

interface AccountStore {
  status: AccountStatus;
  account: Account | null;
  /** The ways to sign in the server offers. */
  signIn: { google: boolean; dev: boolean };
  /** The trips shared with the signed-in person, newest first. Null until known. */
  trips: TripSummary[] | null;
}

const CACHE_KEY = 'trip-planner:account';

interface CachedAccount {
  account: Account;
  trips: TripSummary[] | null;
}

function readCached(): CachedAccount | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    const cached = raw ? (JSON.parse(raw) as CachedAccount) : null;
    return cached && typeof cached.account?.id === 'string' ? cached : null;
  } catch {
    return null;
  }
}

function writeCached(cached: CachedAccount | null): void {
  try {
    if (cached) localStorage.setItem(CACHE_KEY, JSON.stringify(cached));
    else localStorage.removeItem(CACHE_KEY);
  } catch {
    // Storage blocked: the list is fetched again next time.
  }
}

const cached = readCached();

export const useAccount = create<AccountStore>(() => ({
  status: 'checking',
  account: cached?.account ?? null,
  signIn: { google: false, dev: false },
  trips: cached?.trips ?? null,
}));

function keep(): void {
  const { account, trips } = useAccount.getState();
  writeCached(account ? { account, trips } : null);
}

/**
 * Who is signed in changed. Someone else: copies kept for the last person go, and a shared trip
 * of theirs that is open closes. No one (the session ended): the copies stay, with changes not
 * yet sent, until the same person signs in again; only signing out here clears them.
 */
function switchedFrom(previous: Account | null, now: Account | null): void {
  if (!now) return;
  if (previous && previous.id !== now.id) {
    if (useTrip.getState().role !== null) useTrip.getState().openLocal();
    forgetAllShared();
    return;
  }
  // Copies may be from someone who was signed in before the last sign-out by the server.
  forgetSharedOf((you) => you !== now.id);
}

/** Asks the server who is signed in, then for their trips. */
export async function refreshAccount(): Promise<void> {
  const previous = useAccount.getState().account;
  try {
    const me = await api.me();
    switchedFrom(previous, me.account);
    // The list known so far is kept for the same person only.
    const trips = me.account && me.account.id === previous?.id ? useAccount.getState().trips : null;
    useAccount.setState({ status: me.account ? 'signed-in' : 'signed-out', account: me.account, signIn: me.signIn, trips });
    keep();
    if (me.account) {
      // A live connection that found no one signed in tries again now that someone is.
      wakeLive();
      await refreshTrips();
    }
  } catch (err) {
    const code = err instanceof ApiError ? err.code : 'error';
    useAccount.setState({ status: code === 'unavailable' ? 'unavailable' : 'offline' });
  }
}

/** Fetches the list of trips shared with the signed-in person again. */
export async function refreshTrips(): Promise<void> {
  try {
    const { trips } = await api.trips();
    useAccount.setState({ trips });
    keep();
  } catch (err) {
    if (err instanceof ApiError && err.code === 'signed-out') {
      switchedFrom(useAccount.getState().account, null);
      useAccount.setState({ status: 'signed-out', account: null, trips: null });
      keep();
    }
  }
}

/** Goes to Google to sign in, and comes back to `returnTo` (this page as it is, by default). */
export function signInWithGoogle(returnTo = `${location.pathname}${location.search}`): void {
  location.assign(googleSignInUrl(returnTo));
}

/** Local testing only (the server started with AUTH_DEV=1): signs in as anyone, no Google. */
export async function devSignIn(email: string, name: string): Promise<void> {
  await api.devSignIn(email, name);
  await refreshAccount();
  wakeLive();
}

/**
 * Signs out. A shared trip that is open closes, back to the trip of this browser, and the
 * copies of shared trips kept here go, so the next person on this device sees none of them.
 */
export async function signOut(): Promise<void> {
  try {
    await api.signOut();
  } catch {
    // Signed out here whatever the server says; the cookie ends by itself.
  }
  signedOutHere();
  keep();
  // Tells this browser's other tabs (a session that only ended doesn't: its copies stay).
  try {
    localStorage.setItem(SIGNED_OUT_KEY, String(Date.now()));
  } catch {
    // Storage blocked: other tabs find out from the server.
  }
}

/** Written when someone signs out here, so this browser's other tabs do the same. */
const SIGNED_OUT_KEY = 'trip-planner:signed-out';

/** What signing out does in this browser once the server has been told (or couldn't be). */
function signedOutHere(): void {
  // Closing an open shared trip writes its copy, so the copies go after.
  if (useTrip.getState().role !== null) useTrip.getState().openLocal();
  forgetAllShared();
  useAccount.setState({ status: 'signed-out', account: null, trips: null });
}

// Signing out in another tab of this browser: this tab signs out too, so it can't write a
// shared trip's copy back after that tab cleared them.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === SIGNED_OUT_KEY && e.newValue !== null) signedOutHere();
  });
}

/** Deletes a trip from the server, for everyone on it (owner only). */
export async function deleteSharedTrip(id: Id): Promise<void> {
  // The server tells the open trip it is gone, maybe before it answers here: no message for that.
  const done = expectGone(id);
  try {
    await api.deleteTrip(id);
  } finally {
    setTimeout(done, 5000);
  }
  if (useTrip.getState().state?.trip.id === id && useTrip.getState().role !== null) useTrip.getState().close();
  forgetShared(id);
  await refreshTrips();
}

/** Leaves a trip someone else shared (not the owner). */
export async function leaveSharedTrip(id: Id): Promise<void> {
  const you = useAccount.getState().account?.id ?? useLive.getState().you;
  if (!you) throw new Error('Not signed in.');
  const done = expectGone(id);
  try {
    await api.removeMember(id, you);
  } finally {
    setTimeout(done, 5000);
  }
  if (useTrip.getState().state?.trip.id === id && useTrip.getState().role !== null) useTrip.getState().close();
  forgetShared(id);
  await refreshTrips();
}

// The live connection found no one signed in: ask again, so the screens say so.
onLiveSignedOut(() => void refreshAccount());

/** Says how signing in went, when Google has sent the person back here, and tidies the address. */
export function readSignInResult(): void {
  if (typeof location === 'undefined') return;
  const url = new URL(location.href);
  const result = url.searchParams.get('signin');
  if (!result) return;
  url.searchParams.delete('signin');
  history.replaceState(history.state, '', url);
  if (result === 'failed') notify({ text: 'Signing in with Google did not work. Try again.', tone: 'error' });
  else if (result === 'cancelled') notify({ text: 'Signing in was cancelled.' });
}
