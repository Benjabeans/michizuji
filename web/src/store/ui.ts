/**
 * How this device shows the trip: layout, clock, theme, and what is selected. None of it is
 * part of the trip, so none of it is shared.
 */
import { create } from 'zustand';
import { sameOwner } from '@shared';
import type { Clock, DateStr, HopOwner, Id, RouteLeg } from '@shared';
import { HOUR_PX, hourPxOf } from '../plan/timeline.ts';

export type Layout = 'plan' | 'split' | 'map';
export type { Clock } from '@shared';
export type Theme = 'system' | 'light' | 'dark';
export type MapScope = 'day' | 'trip';
/** How the calendar shows a day: as an ordered list, or against the clock (docs/plan.md §8). */
export type CalView = 'list' | 'time';

export type Panel =
  | { kind: 'event'; id: Id }
  | { kind: 'place'; id: Id }
  | { kind: 'day'; date: DateStr }
  | { kind: 'stay'; id: Id }
  /** The transport of one stretch of a day, named by who holds it (see HopOwner). */
  | { kind: 'transport'; owner: HopOwner }
  /** What bringing an older trip up to date changed in it. */
  | { kind: 'changes' }
  | { kind: 'settings' }
  /** Who is on the trip and who is invited; how to share a trip of this browser's own. */
  | { kind: 'share' }
  | null;

/** A route being looked at in the transport panel: drawn on the map in place of the stretch's own, before it is chosen. */
export interface RoutePreview {
  owner: HopOwner;
  /** Names this route among the ones looked at, so the map moves once for each. */
  key: string;
  legs: RouteLeg[];
}

interface Prefs {
  layout: Layout;
  /** Share of the width the plan takes in the split layout. */
  split: number;
  clock: Clock;
  /** Days side by side. 0 fits as many as the width allows. */
  daysShown: number;
  theme: Theme;
  mapScope: MapScope;
  calView: CalView;
  /** How tall an hour is on the timeline, in px: its zoom (see plan/timeline.ts). */
  hourPx: number;
  /** Look up the way between one stop and the next without being asked, and show it in the plan and on the map. */
  autoTravel: boolean;
  /** The sub-blocks left open in the event menu ("when", "booking", ...), so the next event opens the same way. */
  menuOpen: string[];
}

/** Somewhere for the map to move to: `key` names the request, so asking again for the same spot moves it again. */
export interface MapFocus {
  key: string;
  /** [[west, south], [east, north]] */
  bounds: [[number, number], [number, number]];
}

export const SPLIT_DEFAULT = 0.62;
export const SPLIT_MIN = 0.25;
export const SPLIT_MAX = 0.8;

/** Below this width the plan and the map don't fit side by side, and Split shows the plan alone. */
export const SPLIT_MIN_WIDTH = 760;

const DEFAULTS: Prefs = { layout: 'split', split: SPLIT_DEFAULT, clock: '24', daysShown: 0, theme: 'system', mapScope: 'day', calView: 'list', hourPx: HOUR_PX, autoTravel: true, menuOpen: [] };

const PREFS_KEY = 'trip-planner:prefs';
const THEME_KEY = 'trip-planner:theme';
/** Keys for services the person has their own account with. Kept apart from the preferences, and never in a trip. */
const KEYS_KEY = 'trip-planner:keys';

function readKeys(): { navitime: string } {
  try {
    const saved = JSON.parse(localStorage.getItem(KEYS_KEY) ?? '{}') as { navitime?: unknown };
    return { navitime: typeof saved.navitime === 'string' ? saved.navitime : '' };
  } catch {
    return { navitime: '' };
  }
}

function readPrefs(): Prefs {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<Prefs>;
    const out = { ...DEFAULTS };
    if (saved.layout === 'plan' || saved.layout === 'split' || saved.layout === 'map') out.layout = saved.layout;
    if (typeof saved.split === 'number') out.split = Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, saved.split));
    if (saved.clock === '12' || saved.clock === '24') out.clock = saved.clock;
    if (typeof saved.daysShown === 'number' && saved.daysShown >= 0 && saved.daysShown <= 7) out.daysShown = Math.round(saved.daysShown);
    if (saved.theme === 'light' || saved.theme === 'dark' || saved.theme === 'system') out.theme = saved.theme;
    if (saved.mapScope === 'day' || saved.mapScope === 'trip') out.mapScope = saved.mapScope;
    if (saved.calView === 'list' || saved.calView === 'time') out.calView = saved.calView;
    if (typeof saved.hourPx === 'number') out.hourPx = hourPxOf(saved.hourPx);
    if (typeof saved.autoTravel === 'boolean') out.autoTravel = saved.autoTravel;
    if (Array.isArray(saved.menuOpen)) out.menuOpen = saved.menuOpen.filter((s): s is string => typeof s === 'string').slice(0, 12);
    return out;
  } catch {
    return { ...DEFAULTS };
  }
}

interface UiStore extends Prefs {
  /** The day shown on the map and marked in the plan. */
  day: DateStr | null;
  /** The first day column on screen. */
  windowStart: DateStr | null;
  selectedId: Id | null;
  panel: Panel;
  /** A place waiting for a click on the map to say where it is. */
  pinFor: Id | null;
  setPinFor: (placeId: Id | null) => void;
  routePreview: RoutePreview | null;
  setRoutePreview: (preview: RoutePreview | null) => void;
  /** The route under the pointer in the transport panel's list: drawn faintly beside the one that is open. */
  routeHover: RoutePreview | null;
  setRouteHover: (preview: RoutePreview | null) => void;
  /** The stretch pointed at, in the plan or on the map (an owner's key): its block and its route are lifted together. */
  liftStretch: string | null;
  setLiftStretch: (stretch: string | null) => void;
  mapFocus: MapFocus | null;
  setMapFocus: (focus: MapFocus | null) => void;
  /** The person's own RapidAPI key for NAVITIME's route search. Empty when they have none. */
  navitimeKey: string;
  setNavitimeKey: (key: string) => void;
  setPrefs: (patch: Partial<Prefs>) => void;
  setDay: (date: DateStr) => void;
  setWindowStart: (date: DateStr) => void;
  /** Selects an event (or nothing). The day follows the event. */
  select: (id: Id | null, date?: DateStr) => void;
  openPanel: (panel: Panel) => void;
  /** Forgets selection and position, for when another trip is opened. */
  reset: () => void;
}

export const useUi = create<UiStore>((set, get) => ({
  ...readPrefs(),
  day: null,
  windowStart: null,
  selectedId: null,
  panel: null,
  pinFor: null,
  routePreview: null,
  routeHover: null,
  liftStretch: null,
  mapFocus: null,
  navitimeKey: readKeys().navitime,

  setPinFor(placeId) {
    set({ pinFor: placeId });
  },

  setRoutePreview(preview) {
    if (get().routePreview !== preview) set({ routePreview: preview });
  },

  setRouteHover(preview) {
    const now = get().routeHover;
    if (now === preview || (now && preview && now.key === preview.key && sameOwner(now.owner, preview.owner))) return;
    set({ routeHover: preview });
  },

  setLiftStretch(stretch) {
    if (get().liftStretch !== stretch) set({ liftStretch: stretch });
  },

  setMapFocus(focus) {
    set({ mapFocus: focus });
  },

  setNavitimeKey(key) {
    const navitime = key.trim();
    set({ navitimeKey: navitime });
    try {
      if (navitime) localStorage.setItem(KEYS_KEY, JSON.stringify({ navitime }));
      else localStorage.removeItem(KEYS_KEY);
    } catch {
      // Private mode: the key lasts for this visit only.
    }
  },

  setPrefs(patch) {
    set(patch);
    const { layout, split, clock, daysShown, theme, mapScope, calView, hourPx, autoTravel, menuOpen } = get();
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ layout, split, clock, daysShown, theme, mapScope, calView, hourPx, autoTravel, menuOpen }));
      // index.html reads this before the app loads, so the page never flashes the wrong theme.
      if (theme === 'system') localStorage.removeItem(THEME_KEY);
      else localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Private mode: the choice lasts for this visit only.
    }
    if ('theme' in patch) applyTheme(theme);
  },

  setDay(date) {
    if (get().day !== date) set({ day: date });
  },

  setWindowStart(date) {
    set({ windowStart: date });
  },

  select(id, date) {
    const { panel } = get();
    set({
      selectedId: id,
      ...(date ? { day: date } : null),
      // An open event panel follows the selection, and so does a transport panel, which is
      // about the plan's blocks too; other panels stay.
      ...(panel?.kind === 'event' || (panel?.kind === 'transport' && id) ? { panel: id ? { kind: 'event', id } : null } : null),
    });
  },

  openPanel(panel) {
    const { routePreview, routeHover } = get();
    const stays = (looked: RoutePreview | null) => panel?.kind === 'transport' && sameOwner(panel.owner, looked?.owner);
    set({
      panel,
      ...(panel?.kind === 'event' ? { selectedId: panel.id } : panel?.kind === 'transport' ? { selectedId: null } : null),
      // A day's panel is about that day, so it becomes the day on the map and the plan keeps it in view.
      ...(panel?.kind === 'day' ? { day: panel.date } : null),
      // A route being looked at belongs to the panel it was looked at in.
      ...(routePreview && !stays(routePreview) ? { routePreview: null } : null),
      ...(routeHover && !stays(routeHover) ? { routeHover: null } : null),
    });
  },

  reset() {
    set({ day: null, windowStart: null, selectedId: null, panel: null, pinFor: null, routePreview: null, routeHover: null, liftStretch: null, mapFocus: null });
  },
}));

export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  if (theme === 'system') delete root.dataset.theme;
  else root.dataset.theme = theme;
}

/** The theme actually showing, following the system when set to. */
export function resolvedTheme(theme: Theme): 'light' | 'dark' {
  if (theme !== 'system') return theme;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
