/**
 * The open trip. Every change goes through `dispatch`, which runs the shared reducer, so this
 * store can later send the same ops to a server without the screens changing (docs/plan.md §6).
 * For now the trip lives in this browser's localStorage.
 */
import { create } from 'zustand';
import { applyOp, arrivalMoves, leftBehind, misfits, readTripFile, revertOps } from '@shared';
import type { HopOwner, Op, TripFile, TripState, UpgradeNote, UpgradeReport } from '@shared';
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
const MAX_STEPS = 200;
/** Edits with the same merge key closer together than this count as one undo step. */
const MERGE_MS = 2500;

interface Step {
  state: TripState;
  /** What the change was, for "Undid: …". */
  label: string;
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
  open: (file: TripFile) => void;
  close: () => void;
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
  state: readSaved(),
  past: [],
  future: [],
  mergeKey: null,
  mergeAt: 0,

  dispatch(ops, options = {}) {
    const { state, past, mergeKey, mergeAt } = get();
    if (!state) return false;
    const list = Array.isArray(ops) ? (ops as readonly Op[]) : [ops as Op];
    const changed = list.reduce(applyOp, state);
    if (changed === state) return false;
    // Kept routes the change has left behind (kept.ts in shared) go in the same step, so the
    // stretches they were for follow the plan again and one undo brings everything back.
    const gone = leftBehind(state, changed);
    let next = gone.map(({ owner }) => clearTransport(owner)).reduce(applyOp, changed);
    // So does the way in to a day that gains its first stop or loses its last (arrival.ts).
    next = arrivalMoves(state, next).reduce(applyOp, next);
    const now = Date.now();
    const merges = past.length > 0 && (options.fold === true || (!!options.merge && options.merge === mergeKey && now - mergeAt < MERGE_MS));
    set({
      state: next,
      past: merges ? past : [...past, { state, label: options.label ?? 'Edit' }].slice(-MAX_STEPS),
      future: [],
      mergeKey: options.merge ?? null,
      mergeAt: now,
    });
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
    const { state, past, future } = get();
    const step = past.at(-1);
    if (!state || !step) return null;
    set({ state: step.state, past: past.slice(0, -1), future: [...future, { state, label: step.label }], mergeKey: null });
    return step.label;
  },

  redo() {
    const { state, past, future } = get();
    const step = future.at(-1);
    if (!state || !step) return null;
    set({ state: step.state, past: [...past, { state, label: step.label }], future: future.slice(0, -1), mergeKey: null });
    return step.label;
  },

  backfill(edit) {
    const { state, past, future } = get();
    if (!state) return false;
    const next = edit(state);
    if (next === state) return false;
    const fill = (step: Step): Step => {
      const filled = edit(step.state);
      return filled === step.state ? step : { ...step, state: filled };
    };
    set({ state: next, past: past.map(fill), future: future.map(fill) });
    return true;
  },

  open(file) {
    const was = get().state;
    if (was && was.trip.id !== file.state.trip.id) {
      leave();
      setAside(get().state ?? was);
    } else if (readClosed()?.state.trip.id === file.state.trip.id) forgetClosed();
    // Another trip starts on its own first day, with nothing selected.
    useUi.getState().reset();
    set({ state: file.state, past: [], future: [], mergeKey: null });
  },

  close() {
    if (get().state) leave();
    const { state } = get();
    if (state) setAside(state);
    useUi.getState().reset();
    set({ state: null, past: [], future: [], mergeKey: null });
  },
}));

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
let lastSaved: TripState | null = savedWasOlder ? null : useTrip.getState().state;

function saveNow(): void {
  clearTimeout(saveTimer);
  saveTimer = undefined;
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
  if (s.state === lastSaved || saveTimer) return;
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
    if (e.key !== KEY) return;
    const state = e.newValue ? (parseTripFile(e.newValue)?.state ?? null) : null;
    lastSaved = state;
    if (state?.trip.id !== useTrip.getState().state?.trip.id) useUi.getState().reset();
    useTrip.setState({ state, past: [], future: [], mergeKey: null });
  });
}
