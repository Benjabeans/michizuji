/**
 * The open trip. Every change goes through `dispatch`, which runs the shared reducer, so this
 * store can later send the same ops to a server without the screens changing (docs/plan.md §6).
 * For now the trip lives in this browser's localStorage.
 */
import { create } from 'zustand';
import { applyOp, readTripFile } from '@shared';
import type { Op, TripFile, TripState, UpgradeNote } from '@shared';
import { useUi } from './ui.ts';

const KEY = 'trip-planner:trip';
/** What was changed in trips saved before transport became its own thing, until the person has read it. */
const UPGRADE_KEY = 'trip-planner:upgraded';
/** The saved trip as it was before that change, kept once in case the change got something wrong. */
const BEFORE_KEY = 'trip-planner:before-transport';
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
 * Reads a trip file's text, bringing an older one up to date. Null when it isn't one. What
 * was changed in an older file is noted for the person to read when the trip is open.
 */
export function parseTripFile(text: string): TripFile | null {
  try {
    const read = readTripFile(JSON.parse(text) as unknown);
    if (!read) return null;
    if (read.report && read.report.notes.length > 0) {
      const id = read.file.state.trip.id;
      const kept = useUpgrade.getState().notes[id] ?? [];
      // Notes from an earlier change that have not been put away stay; the same note is not listed twice.
      const fresh = read.report.notes.filter((n) => !kept.some((k) => k.text === n.text && k.date === n.date));
      // One list by day (the sort keeps each day's own order).
      const all = [...kept, ...fresh].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
      const notes = { ...useUpgrade.getState().notes, [id]: all };
      useUpgrade.setState({ notes });
      writeUpgrades(notes);
    }
    return read.file;
  } catch {
    return null;
  }
}

/** True when the trip saved in this browser was read from an older form, so it has to be written again. */
let savedWasOlder = false;

function readSaved(): TripState | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const file = parseTripFile(raw);
    if (!file) return null;
    if ((JSON.parse(raw) as { version?: unknown } | null)?.version !== 3) {
      savedWasOlder = true;
      // Kept until the person has read what changed, in case the change got something wrong.
      if (localStorage.getItem(BEFORE_KEY) === null) localStorage.setItem(BEFORE_KEY, raw);
      useUpgrade.setState({ beforeId: beforeIdOf(localStorage.getItem(BEFORE_KEY)) });
    }
    return file.state;
  } catch {
    return null;
  }
}

function setAside(state: TripState): void {
  try {
    localStorage.setItem(CLOSED_KEY, JSON.stringify({ version: 3, state } satisfies TripFile));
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
    const next = list.reduce(applyOp, state);
    if (next === state) return false;
    const now = Date.now();
    const merges = !!options.merge && options.merge === mergeKey && now - mergeAt < MERGE_MS && past.length > 0;
    set({
      state: next,
      past: merges ? past : [...past, { state, label: options.label ?? 'Edit' }].slice(-MAX_STEPS),
      future: [],
      mergeKey: options.merge ?? null,
      mergeAt: now,
    });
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

  open(file) {
    const { state } = get();
    if (state && state.trip.id !== file.state.trip.id) setAside(state);
    else if (readClosed()?.state.trip.id === file.state.trip.id) forgetClosed();
    // Another trip starts on its own first day, with nothing selected.
    useUi.getState().reset();
    set({ state: file.state, past: [], future: [], mergeKey: null });
  },

  close() {
    const { state } = get();
    if (state) setAside(state);
    useUi.getState().reset();
    set({ state: null, past: [], future: [], mergeKey: null });
  },
}));

/** The open trip's state. Only for screens that render with a trip open. */
export function useTripState(): TripState {
  const state = useTrip((s) => s.state);
  if (!state) throw new Error('No trip is open');
  return state;
}

export function tripFileOf(state: TripState): TripFile {
  return { version: 3, state };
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
