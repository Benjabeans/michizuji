/**
 * The open trip. Every change goes through `dispatch`, which runs the shared reducer. A trip of
 * this browser's own lives in its localStorage. A shared trip is kept by the server: `link`
 * (live.ts) sends each change there and lays the others' changes in (docs/plan.md §6), and the
 * screens work the same either way.
 */
import { create } from 'zustand';
import { applyOp, arrivalMoves, leftBehind, misfits, opAllowed, readTripFile, revertOps } from '@shared';
import type { HopOwner, Op, Role, TripFile, TripState, UpgradeNote, UpgradeReport } from '@shared';
import { notify } from './notify.ts';
import { useUi } from './ui.ts';

const KEY = 'trip-planner:trip';
/** What was changed in trips saved before transport became its own thing, until the person has read it. */
const UPGRADE_KEY = 'trip-planner:upgraded';
/** The saved trip as it was before that change, kept once in case the change got something wrong. */
const BEFORE_KEY = 'trip-planner:before-transport';
/**
 * The saved trip as it was before transport moved to the stop it arrives at (file version 3),
 * kept once. That change shows nothing new, so there is nothing for the person to read and put
 * away; the copy is only there in case the change got something wrong.
 */
const BEFORE_ARRIVE_KEY = 'trip-planner:before-arrive';
/** The trip that was open before the last close or replace, so neither is the end of it. */
const CLOSED_KEY = 'trip-planner:closed';
/**
 * Which trip was open when the page was last left: the one of this browser ('local'), a shared
 * one ('shared:<id>'), or none ('none'). Missing means 'local', as before trips were shared.
 */
const OPEN_KEY = 'trip-planner:open';
const MAX_STEPS = 200;
/** Edits with the same merge key closer together than this count as one undo step. */
const MERGE_MS = 2500;

interface Step {
  /** The trip just before the change. */
  state: TripState;
  /**
   * The same trip with only this change made, others' changes left out. On a shared trip, Undo
   * takes back what differs between the two and leaves what others have done since.
   */
  after: TripState;
  /** What the change was, for "Undid: …". */
  label: string;
}

/** Where a shared trip's changes go (live.ts). */
export interface TripLink {
  /** Sends the ops of one change, already shown here, to the server. */
  send: (ops: Op[]) => void;
  /** Stops following the trip. */
  close: () => void;
}

export interface DispatchOptions {
  label?: string;
  /** Edits sharing a key in quick succession (typing in one field) become one undo step. */
  merge?: string;
  /** The change finishes the step before it: one undo takes both back. A step of its own when there is none. */
  fold?: boolean;
}

interface TripStore {
  state: TripState | null;
  /**
   * What the person may do on the open trip: null for a trip of this browser's own (anything),
   * else their role on the shared trip (sync.ts in shared). The server checks it again.
   */
  role: Role | null;
  past: Step[];
  future: Step[];
  mergeKey: string | null;
  mergeAt: number;
  /** True when something changed. */
  dispatch: (ops: Op | readonly Op[], options?: DispatchOptions) => boolean;
  /** Returns the label of what was undone, or null when there was nothing. */
  undo: () => string | null;
  redo: () => string | null;
  /**
   * Lays something found in the background (a place's name, looked up for it) into the trip as
   * if it had been there all along: `edit` is applied to the trip as it is now and to every step
   * of the history, and gives back what it is given where it does not apply. It is no step of
   * its own, so Undo and Redo, and typing that is going on, carry on as they were. True when
   * the trip changed.
   */
  backfill: (edit: (state: TripState) => TripState) => boolean;
  /** Opens a trip of this browser's own, from a file or new. A shared trip that was open is left. */
  open: (file: TripFile) => void;
  /** Closes the open trip, of this browser or shared. */
  close: () => void;
  /** Shows a shared trip, kept in step through `link`. The trip of this browser's own stays saved as it is. */
  openShared: (state: TripState, role: Role, link: TripLink) => void;
  /** Goes back to the trip saved in this browser, or to the start when there is none. */
  openLocal: () => void;
}

/**
 * What bringing older trips up to date changed, by trip, for telling the person once. A trip
 * saved before transport became its own thing has its transit events turned into transport
 * when it is read (upgrade.ts in shared), and one saved before blocks were called by their
 * place has its titles turned into the words under the place (rename.ts).
 */
interface UpgradeStore {
  notes: Record<string, UpgradeNote[]>;
  /** The trip whose saved copy from before the change is still kept in this browser, if one is. */
  beforeId: string | null;
}

function beforeIdOf(raw: string | null): string | null {
  try {
    const id = raw ? (JSON.parse(raw) as { state?: { trip?: { id?: unknown } } } | null)?.state?.trip?.id : null;
    return typeof id === 'string' ? id : null;
  } catch {
    return null;
  }
}

function readUpgrades(): UpgradeStore {
  try {
    const saved = JSON.parse(localStorage.getItem(UPGRADE_KEY) ?? '{}') as unknown;
    const notes: Record<string, UpgradeNote[]> = {};
    if (saved && typeof saved === 'object') {
      for (const [id, list] of Object.entries(saved)) {
        if (Array.isArray(list)) notes[id] = list.filter((n): n is UpgradeNote => !!n && typeof n === 'object' && typeof (n as UpgradeNote).text === 'string');
      }
    }
    return { notes, beforeId: beforeIdOf(localStorage.getItem(BEFORE_KEY)) };
  } catch {
    return { notes: {}, beforeId: null };
  }
}

export const useUpgrade = create<UpgradeStore>(() => readUpgrades());

function writeUpgrades(notes: Record<string, UpgradeNote[]>): void {
  try {
    if (Object.keys(notes).length > 0) localStorage.setItem(UPGRADE_KEY, JSON.stringify(notes));
    else localStorage.removeItem(UPGRADE_KEY);
  } catch {
    // Private mode: the note lasts for this visit only.
  }
}

/** The person has read what changed in this trip. The copy of the trip as it was goes too. */
export function dismissUpgrade(tripId: string): void {
  const { notes: all, beforeId } = useUpgrade.getState();
  const { [tripId]: _read, ...notes } = all;
  if (beforeId === tripId) {
    try {
      localStorage.removeItem(BEFORE_KEY);
    } catch {
      // Nothing to do.
    }
  }
  useUpgrade.setState({ notes, beforeId: beforeId === tripId ? null : beforeId });
  writeUpgrades(notes);
}

/** The saved trip as it was before the change, as the text of a trip file. Null when it is no longer kept. */
export function readBeforeUpgrade(): string | null {
  try {
    return localStorage.getItem(BEFORE_KEY);
  } catch {
    return null;
  }
}

/**
 * Reads a trip file's text, bringing an older one up to date, and says what that changed.
 * Null when it isn't one. Nothing is noted yet: see `noteUpgrade`.
 */
export function readTripFileText(text: string): { file: TripFile; report: UpgradeReport | null } | null {
  try {
    return readTripFile(JSON.parse(text) as unknown);
  } catch {
    return null;
  }
}

/** Notes what bringing a trip up to date changed, for the person to read when the trip is open. */
export function noteUpgrade(file: TripFile, report: UpgradeReport | null): void {
  if (!report || report.notes.length === 0) return;
  const id = file.state.trip.id;
  const kept = useUpgrade.getState().notes[id] ?? [];
  // Notes from an earlier change that have not been put away stay; the same note is not listed twice.
  const fresh = report.notes.filter((n) => !kept.some((k) => k.text === n.text && k.date === n.date));
  // One list by day (the sort keeps each day's own order).
  const all = [...kept, ...fresh].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const notes = { ...useUpgrade.getState().notes, [id]: all };
  useUpgrade.setState({ notes });
  writeUpgrades(notes);
}

/**
 * Reads a trip file's text, bringing an older one up to date. Null when it isn't one. What
 * was changed in an older file is noted for the person to read when the trip is open.
 */
export function parseTripFile(text: string): TripFile | null {
  const read = readTripFileText(text);
  if (!read) return null;
  noteUpgrade(read.file, read.report);
  return read.file;
}

/** What `OPEN_KEY` says, with a `?trip=` in the address taking the place of what it says. */
export type OpenPointer = { kind: 'local' } | { kind: 'none' } | { kind: 'shared'; id: string };

function readPointer(): OpenPointer {
  try {
    const fromUrl = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('trip');
    if (fromUrl) return { kind: 'shared', id: fromUrl };
    const raw = localStorage.getItem(OPEN_KEY);
    if (raw === 'none') return { kind: 'none' };
    if (raw?.startsWith('shared:') && raw.length > 7) return { kind: 'shared', id: raw.slice(7) };
  } catch {
    // Storage blocked: the trip of this browser, as before.
  }
  return { kind: 'local' };
}

/** Which trip the page should open first (read once, when the page loads). */
export const firstOpen: OpenPointer = readPointer();

function writePointer(pointer: OpenPointer): void {
  try {
    if (pointer.kind === 'local') localStorage.removeItem(OPEN_KEY);
    else localStorage.setItem(OPEN_KEY, pointer.kind === 'none' ? 'none' : `shared:${pointer.id}`);
  } catch {
    // Storage blocked: the next visit opens the trip of this browser.
  }
  // The address says which shared trip is open, so it can be reloaded or passed on.
  if (typeof location === 'undefined' || typeof history === 'undefined') return;
  const url = new URL(location.href);
  const want = pointer.kind === 'shared' ? pointer.id : null;
  if (url.searchParams.get('trip') === want) return;
  if (want) url.searchParams.set('trip', want);
  else url.searchParams.delete('trip');
  history.replaceState(history.state, '', url);
}

/** Forgets which shared trip was asked for (it could not be opened), so the next visit starts at the start. */
export function clearPointer(): void {
  if (!localAway || link) return;
  writePointer({ kind: 'none' });
}

/**
 * True while the trip of this browser's own is not the one shown (a shared trip is, or none
 * is after a shared one closed). It stays saved as it was: nothing here writes over it.
 */
let localAway = firstOpen.kind !== 'local';

/** The open shared trip's link, or null when the trip of this browser is open. */
let link: TripLink | null = null;

/** True when the trip saved in this browser was read from an older form, so it has to be written again. */
let savedWasOlder = false;

function readSaved(): TripState | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const file = parseTripFile(raw);
    if (!file) return null;
    const version = (JSON.parse(raw) as { version?: unknown } | null)?.version;
    if (version !== 4) {
      savedWasOlder = true;
      // A copy of the trip as it was. From version 3 nothing changes that a person would
      // notice, so its copy is kept quietly; an older one is kept until the person has read
      // what changed, in case the change got something wrong.
      const key = version === 3 ? BEFORE_ARRIVE_KEY : BEFORE_KEY;
      try {
        if (localStorage.getItem(key) === null) localStorage.setItem(key, raw);
      } catch {
        // No room for the copy: the trip itself is still read.
      }
      if (version !== 3) useUpgrade.setState({ beforeId: beforeIdOf(localStorage.getItem(BEFORE_KEY)) });
    }
    return file.state;
  } catch {
    return null;
  }
}

function setAside(state: TripState): void {
  try {
    localStorage.setItem(CLOSED_KEY, JSON.stringify({ version: 4, state } satisfies TripFile));
  } catch {
    // Storage full or blocked: closing still works, there is just nothing to reopen.
  }
}

/** The trip set aside by the last close or replace, if there is one. */
export function readClosed(): TripFile | null {
  try {
    const raw = localStorage.getItem(CLOSED_KEY);
    return raw ? parseTripFile(raw) : null;
  } catch {
    return null;
  }
}

/** The name and dates of the trip saved in this browser, without opening it. Null when there is none. */
export function peekLocal(): { name: string; startDate: string; endDate: string } | null {
  try {
    const raw = localStorage.getItem(KEY);
    const trip = raw ? (JSON.parse(raw) as { state?: { trip?: { name?: unknown; startDate?: unknown; endDate?: unknown } } } | null)?.state?.trip : null;
    if (!trip || typeof trip.name !== 'string' || typeof trip.startDate !== 'string' || typeof trip.endDate !== 'string') return null;
    return { name: trip.name, startDate: trip.startDate, endDate: trip.endDate };
  } catch {
    return null;
  }
}

/** True while a shared trip, or none after one, is open: the trip of this browser is not the one shown. */
export function isLocalAway(): boolean {
  return localAway;
}

export function forgetClosed(): void {
  try {
    localStorage.removeItem(CLOSED_KEY);
  } catch {
    // Nothing to do.
  }
}

/** The kept routes the latest change took away, and the state it left. */
let lastGone: { after: TripState; names: string[] } | null = null;

/** The op that takes away a stretch's transport, so it follows the plan again. */
const clearTransport = (owner: HopOwner): Op => (owner.kind === 'event' ? { t: 'event.patch', id: owner.id, patch: { inbound: null } } : { t: 'day.patch', date: owner.date, patch: { outbound: null } });

/** What is to be done while the open trip is still open, just before it is closed or another takes its place. */
const leaving = new Set<() => void>();

/** Has `fn` run just before the open trip is closed or another is opened over it. Returns what calls it off. */
export function beforeLeaving(fn: () => void): () => void {
  leaving.add(fn);
  return () => leaving.delete(fn);
}

function leave(): void {
  for (const fn of [...leaving]) fn();
}

/**
 * The stops whose kept routes were taken away by the change that left `after` (kept.ts in
 * shared). For a message about that change: it covers the store's own, so it has to say it.
 */
export function routesTakenBy(after: TripState): string[] {
  return lastGone?.after === after ? lastGone.names : [];
}

export const useTrip = create<TripStore>((set, get) => ({
  state: localAway ? null : readSaved(),
  role: null,
  past: [],
  future: [],
  mergeKey: null,
  mergeAt: 0,

  dispatch(ops, options = {}) {
    const { state, past, mergeKey, mergeAt, role } = get();
    if (!state) return false;
    const list = Array.isArray(ops) ? (ops as readonly Op[]) : [ops as Op];
    if (role !== null && !list.every((op) => opAllowed(role, op))) {
      refuse(role);
      return false;
    }
    const changed = list.reduce(applyOp, state);
    if (changed === state) return false;
    // Kept routes the change has left behind (kept.ts in shared) go in the same step, so the
    // stretches they were for follow the plan again and one undo brings everything back.
    const gone = leftBehind(state, changed);
    const clears = gone.map(({ owner }) => clearTransport(owner));
    let next = clears.reduce(applyOp, changed);
    // So does the way in to a day that gains its first stop or loses its last (arrival.ts).
    const moves = arrivalMoves(state, next);
    next = moves.reduce(applyOp, next);
    const sent = [...list, ...clears, ...moves];
    const now = Date.now();
    const merges = past.length > 0 && (options.fold === true || (!!options.merge && options.merge === mergeKey && now - mergeAt < MERGE_MS));
    const last = past.at(-1);
    set({
      state: next,
      past:
        merges && last
          ? // The step now holds this change too. Its `after` gets only this change, not what
            // others did on a shared trip in the meantime, so Undo leaves theirs alone.
            [...past.slice(0, -1), { ...last, after: link ? sent.reduce(applyOp, last.after) : next }]
          : [...past, { state, after: next, label: options.label ?? 'Edit' }].slice(-MAX_STEPS),
      future: [],
      mergeKey: options.merge ?? null,
      mergeAt: now,
    });
    link?.send(sent);
    lastGone = gone.length > 0 ? { after: next, names: gone.map((g) => g.name) } : null;
    if (gone.length > 0) {
      const after = next;
      notify({
        text:
          gone.length === 1
            ? `The kept route to ${gone[0]!.name} no longer fits the plan, so it was taken away. The way there is found again.`
            : `${gone.length} kept routes no longer fit the plan, so they were taken away. Those stretches are found again.`,
        // The whole change, with the routes it took.
        action: { label: 'Undo', run: () => takeBack(state, after, 'Put the route back') },
      });
    }
    return true;
  },

  undo() {
    const { state, past, future, role } = get();
    const step = past.at(-1);
    if (!state || !step) return null;
    if (link) {
      // Others may have changed the trip since: take back only what this step did.
      if (!step.after || !shiftShared(revertOps(step.state, step.after), role)) return null;
      set({ past: past.slice(0, -1), future: [...future, step], mergeKey: null });
      return step.label;
    }
    set({ state: step.state, past: past.slice(0, -1), future: [...future, { state, after: step.state, label: step.label }], mergeKey: null });
    return step.label;
  },

  redo() {
    const { state, past, future, role } = get();
    const step = future.at(-1);
    if (!state || !step) return null;
    if (link) {
      // The step again, on the trip as it is now.
      if (!shiftShared(revertOps(step.after, step.state), role)) return null;
      set({ past: [...past, step], future: future.slice(0, -1), mergeKey: null });
      return step.label;
    }
    set({ state: step.state, past: [...past, { state, after: step.state, label: step.label }], future: future.slice(0, -1), mergeKey: null });
    return step.label;
  },

  backfill(edit) {
    const { state, past, future, role } = get();
    if (!state) return false;
    // Someone who can't change a shared trip leaves it as the server has it.
    if (role !== null && role !== 'owner' && role !== 'editor') return false;
    const next = edit(state);
    if (next === state) return false;
    const fill = (step: Step): Step => {
      const filled = edit(step.state);
      const after = edit(step.after);
      return filled === step.state && after === step.after ? step : { ...step, state: filled, after };
    };
    set({ state: next, past: past.map(fill), future: future.map(fill) });
    // No step of its own, but the server still has to hear of it: the ops that make the trip
    // as it was into the trip as it is now.
    link?.send(revertOps(next, state));
    return true;
  },

  open(file) {
    const was = get().state;
    if (link) {
      leave();
      link.close();
      link = null;
    } else if (was && was.trip.id !== file.state.trip.id) {
      leave();
      setAside(get().state ?? was);
    } else if (readClosed()?.state.trip.id === file.state.trip.id) forgetClosed();
    if (localAway) {
      // The trip of this browser was kept while a shared one was open. It is set aside like
      // any trip another takes the place of, so opening this one loses nothing.
      const kept = readSaved();
      if (kept && kept.trip.id !== file.state.trip.id) setAside(kept);
      localAway = false;
      lastSaved = undefined;
    }
    writePointer({ kind: 'local' });
    // Another trip starts on its own first day, with nothing selected.
    useUi.getState().reset();
    set({ state: file.state, role: null, past: [], future: [], mergeKey: null });
  },

  close() {
    if (get().state) leave();
    if (link) {
      link.close();
      link = null;
      writePointer({ kind: 'none' });
      useUi.getState().reset();
      set({ state: null, role: null, past: [], future: [], mergeKey: null });
      return;
    }
    const { state } = get();
    if (state) setAside(state);
    writePointer({ kind: 'local' });
    useUi.getState().reset();
    set({ state: null, past: [], future: [], mergeKey: null });
  },

  openShared(state, role, next) {
    if (get().state) leave();
    if (link) link.close();
    else if (!localAway) {
      // The trip of this browser is written as it is now, then left alone while this one is open.
      saveNow();
      localAway = true;
    }
    link = next;
    writePointer({ kind: 'shared', id: state.trip.id });
    useUi.getState().reset();
    set({ state, role, past: [], future: [], mergeKey: null });
  },

  openLocal() {
    // Already open: nothing to do (reading it again would lose the last moment's change and the history).
    if (!link && !localAway && get().state) return;
    if (get().state) leave();
    if (link) {
      link.close();
      link = null;
    }
    localAway = false;
    const state = readSaved();
    lastSaved = state;
    writePointer({ kind: 'local' });
    useUi.getState().reset();
    set({ state, role: null, past: [], future: [], mergeKey: null });
  },
}));

/**
 * Applies ops that take back or bring again a change on a shared trip, without a step of their
 * own, and sends them. A kept route that would come back where it no longer fits stays away,
 * as with `takeBack`. False when the role does not allow them.
 */
function shiftShared(ops: Op[], role: Role | null): boolean {
  const { state } = useTrip.getState();
  if (!state || !link) return false;
  if (role !== null && !ops.every((op) => opAllowed(role, op))) {
    refuse(role);
    return false;
  }
  const back = ops.reduce(applyOp, state);
  const fixes = misfits(state, back).map(clearTransport);
  useTrip.setState({ state: fixes.reduce(applyOp, back) });
  if (ops.length + fixes.length > 0) link.send([...ops, ...fixes]);
  return true;
}

let refusedAt = 0;

/** Says why a change was not made: the role does not allow it. Once in a while, not on every keystroke. */
function refuse(role: Role): void {
  const now = Date.now();
  if (now - refusedAt < 4000) return;
  refusedAt = now;
  notify({
    text: role === 'editor' ? "Only the trip's owner can change its name, dates or time zone." : 'You can look at this trip but not change it.',
    tone: 'error',
  });
}

/**
 * Lays in the shared trip as it is now that the server has sent something (live.ts). When it
 * holds someone else's change (`others`), typing that was going on starts a new step.
 */
export function showRemote(state: TripState, role: Role, others: boolean): void {
  const was = useTrip.getState();
  if (!link || !was.state || was.state.trip.id !== state.trip.id) return;
  if (was.state === state && was.role === role) return;
  useTrip.setState(others ? { state, role, mergeKey: null } : { state, role });
}

/** Where the trip of this browser goes once it has been moved to an account, kept once in case. */
const MOVED_KEY = 'trip-planner:moved';

/**
 * Takes the trip of this browser out of its slot once it has been put on the server (live.ts,
 * `moveToAccount`), keeping it once, quietly, in case. Only while a shared trip is open.
 */
export function forgetLocal(state: TripState): void {
  if (!localAway) return;
  try {
    localStorage.setItem(MOVED_KEY, JSON.stringify(tripFileOf(state)));
  } catch {
    // No room for the spare copy: the trip is on the server and in its copy there.
  }
  try {
    if (readSaved()?.trip.id === state.trip.id) localStorage.removeItem(KEY);
  } catch {
    // Nothing to do.
  }
  lastSaved = null;
}

/** True when `candidate` is the link of the trip open now. */
export function isOpenLink(candidate: TripLink): boolean {
  return link === candidate;
}

/**
 * Takes back the change from `before` to `after`, for the Undo on a message about it: one step
 * back while it is still the latest, and otherwise only what it did, leaving later edits alone.
 * A kept route it would bring back that no longer fits the plan (its stop has been moved again
 * since) stays away (kept.ts in shared). Nothing happens once another trip is open.
 */
export function takeBack(before: TripState, after: TripState, label: string): void {
  const store = useTrip.getState();
  const now = store.state;
  if (!now || now.trip.id !== before.trip.id) return;
  if (now === after && store.past.at(-1)?.state === before) {
    store.undo();
    return;
  }
  const ops = revertOps(before, after);
  const back = ops.reduce(applyOp, now);
  store.dispatch([...ops, ...misfits(now, back).map(clearTransport)], { label });
}

/** The open trip's state. Only for screens that render with a trip open. */
export function useTripState(): TripState {
  const state = useTrip((s) => s.state);
  if (!state) throw new Error('No trip is open');
  return state;
}

export function tripFileOf(state: TripState): TripFile {
  return { version: 4, state };
}

// Saving: shortly after the last change, and at once when the page is being left.
let saveTimer: ReturnType<typeof setTimeout> | undefined;
// A trip read from an older form counts as not saved yet, so it is written in the new one.
// Undefined: not known, so whatever is open is written next.
let lastSaved: TripState | null | undefined = savedWasOlder ? undefined : useTrip.getState().state;

function saveNow(): void {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  // A shared trip is kept by the server (and its copy by live.ts), never in this browser's own slot.
  if (localAway) return;
  const { state } = useTrip.getState();
  if (state === lastSaved) return;
  try {
    if (state) localStorage.setItem(KEY, JSON.stringify(tripFileOf(state)));
    else localStorage.removeItem(KEY);
    lastSaved = state;
  } catch (err) {
    // Storage full or blocked. The trip stays in memory; "Save a copy" still works.
    console.warn('Could not save the trip in this browser', err);
  }
}

useTrip.subscribe((s) => {
  if (localAway || s.state === lastSaved || saveTimer) return;
  saveTimer = setTimeout(saveNow, 400);
});
if (savedWasOlder) saveNow();

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', saveNow);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saveNow();
  });
  // Another tab of this browser saved the trip: follow it, so two tabs never overwrite each other blindly.
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY || localAway) return;
    const state = e.newValue ? (parseTripFile(e.newValue)?.state ?? null) : null;
    lastSaved = state;
    if (state?.trip.id !== useTrip.getState().state?.trip.id) useUi.getState().reset();
    useTrip.setState({ state, past: [], future: [], mergeKey: null });
  });
}
