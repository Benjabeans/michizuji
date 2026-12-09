/**
 * Getting from one stop of a day to the next without being asked. Where a stretch between two
 * stops (or between a stop and the night's stay) has no transport saved, the fastest way
 * between them is looked up and shown: as a faint block in the plan, and as the real path on
 * the map.
 *
 * Lookups go to the open route service one at a time, with a pause between them, and every
 * answer is kept in this browser, so a stretch is asked about once and again only when its
 * places or times change (or the answer is a week old, since timetables do). Nothing here is
 * part of the trip: it is worked out again on each device.
 */
import { create } from 'zustand';
import { TRAVEL_MIN_KM, buildDay, datesInRange, ownerKey, tidyRoute } from '@shared';
import type { DateStr, DayHop, HopOwner, Minutes, RouteLeg, TripState } from '@shared';
import { rankOptions } from './rank.ts';
import { createTransitous } from './transitous.ts';
import { NIGHT_END, RouteError } from './types.ts';
import type { RouteOption, RouteProvider, RouteQuery } from './types.ts';

/** One stretch to look up. */
export interface TravelNeed {
  /** Names the question: the day, the two spots and the time. The same question has the same key. */
  key: string;
  query: RouteQuery;
  /** True when the plan gives no time at either end, so the clock times found are only an example of the day. */
  rough: boolean;
}

/** The way found for a stretch. */
export interface Travel {
  /** Minutes after midnight on the day. */
  start: Minutes;
  end: Minutes;
  transfers: number;
  legs: RouteLeg[];
}

const round5 = (n: number): number => Math.round(n * 1e5) / 1e5;
/** A time on the day itself: when a stop starts. */
export const onDay = (m: Minutes | null): m is Minutes => m !== null && Number.isInteger(m) && m >= 0 && m < 1440;
/**
 * A time a stretch can leave at: on the day, or in the night after it. A stop that runs to
 * midnight or past it (an end of 24:00, or 01:30 the next day) is left then, not at a time
 * made up for it.
 */
export const canLeave = (m: Minutes | null): m is Minutes => m !== null && Number.isInteger(m) && m >= 0 && m < NIGHT_END;
/** The time to ask about for a stretch the plan gives no time: the time of day assumed for it. */
export const assumedTime = (hop: Pick<DayHop, 'around'>): Minutes => Math.min(NIGHT_END - 1, Math.max(0, Math.round(hop.around)));

/**
 * What to ask for a stretch. It belongs to the stop it arrives at, so it is timed for that
 * stop: arrive by when it starts. With no time there (and for the stretch to the night's
 * stay), leave when the stop before is over, even after midnight; else at the time of day
 * assumed for it. Null for a stretch too short to need any travel.
 */
export function travelNeed(hop: DayHop, date: DateStr, tz: string): TravelNeed | null {
  if (hop.km < TRAVEL_MIN_KM) return null;
  const arrive = onDay(hop.arriveBy);
  const leave = !arrive && canLeave(hop.leaveAt);
  const time = leave ? hop.leaveAt! : arrive ? hop.arriveBy! : assumedTime(hop);
  const from = { lat: round5(hop.from[1]), lng: round5(hop.from[0]) };
  const to = { lat: round5(hop.to[1]), lng: round5(hop.to[0]) };
  const key = `${tz}|${date}|${from.lat},${from.lng}|${to.lat},${to.lng}|${arrive ? 'a' : 'd'}${time}`;
  return { key, query: { from, to, date, time, arriveBy: arrive, tz }, rough: !leave && !arrive };
}

/**
 * What to look up for a stretch of a day, or null when it needs nothing: it is too short, or
 * it has transport saved.
 */
export function hopNeed(state: TripState, hop: DayHop, date: DateStr): TravelNeed | null {
  return hop.transport ? null : travelNeed(hop, date, state.trip.tz);
}

/** The way found for a stretch, as it is handed over to be kept in the plan. */
export interface FoundRoute {
  owner: HopOwner;
  start: Minutes;
  end: Minutes;
  legs: RouteLeg[];
  date: DateStr;
  from: { lat: number; lng: number };
  to: { lat: number; lng: number };
}

/**
 * The way found for the stretch `owner` holds on `date`, among `entries`. Null when the
 * stretch has transport saved (there is nothing to keep), is not in the day, or has had no
 * way found for it.
 */
export function foundRoute(state: TripState, owner: HopOwner, date: DateStr, entries: Readonly<Record<string, { travel: Travel | null }>>): FoundRoute | null {
  const key = ownerKey(owner);
  const hop = buildDay(state, date).hops.find((h) => ownerKey(h.owner) === key);
  const need = hop ? hopNeed(state, hop, date) : null;
  const travel = need ? entries[need.key]?.travel : null;
  if (!hop || !travel) return null;
  return { owner, start: travel.start, end: travel.end, legs: travel.legs, date, from: { lat: hop.from[1], lng: hop.from[0] }, to: { lat: hop.to[1], lng: hop.to[0] } };
}

const timedKeys = new WeakMap<TripState, string[]>();

/**
 * When the last of the ways found for the trip's stretches is over, in minutes after its own
 * day's midnight: past 1440 for one that runs into the night after. Only the stretches the
 * plan gives a time count, since only their ways have a place on the clock. 0 with none found.
 */
export function lastFoundEnd(state: TripState, entries: Readonly<Record<string, { travel: Travel | null }>>): Minutes {
  let keys = timedKeys.get(state);
  if (!keys) {
    keys = tripNeeds(state, null)
      .filter((need) => !need.rough)
      .map((need) => need.key);
    timedKeys.set(state, keys);
  }
  return keys.reduce((last, key) => Math.max(last, entries[key]?.travel?.end ?? 0), 0);
}

/**
 * Every stretch of the trip that needs looking up, the days nearest `day` first so what is on
 * screen is answered before the rest.
 */
export function tripNeeds(state: TripState, day: DateStr | null): TravelNeed[] {
  const dates = datesInRange(state.trip.startDate, state.trip.endDate);
  const at = Math.max(0, day ? dates.indexOf(day) : 0);
  const order = dates.map((date, i) => ({ date, far: Math.abs(i - at), i })).sort((a, b) => a.far - b.far || a.i - b.i);
  const needs: TravelNeed[] = [];
  const seen = new Set<string>();
  for (const { date } of order) {
    for (const hop of buildDay(state, date).hops) {
      const need = hopNeed(state, hop, date);
      if (!need || seen.has(need.key)) continue;
      seen.add(need.key);
      needs.push(need);
    }
  }
  return needs;
}

/**
 * The fastest of the options found. Leaving at a time, that is the one that arrives first;
 * arriving by a time, the one that leaves last; with no time to go by, the shortest.
 */
export function pickFastest(options: readonly RouteOption[], need: Pick<TravelNeed, 'rough'> & { query: Pick<RouteQuery, 'arriveBy'> }): Travel | null {
  const ranked = rankOptions(options, need.query);
  const plain = ranked.filter((o) => o.caution === null);
  const pool = plain.length > 0 ? plain : ranked;
  const best = need.rough ? [...pool].sort((a, b) => a.end - a.start - (b.end - b.start) || a.end - b.end)[0] : pool[0];
  return best ? { start: best.start, end: best.end, transfers: best.transfers, legs: best.legs } : null;
}

// ---------------------------------------------------------------------------------------------
// What has been found, kept in this browser
// ---------------------------------------------------------------------------------------------

interface Entry {
  /** Null when the service found no way between the two. */
  travel: Travel | null;
  /** When it was found, epoch ms. */
  at: number;
}

interface TravelState {
  entries: Record<string, Entry>;
  /** Stretches asked for and not answered yet. */
  waiting: Record<string, true>;
  /** Stretches whose last lookup failed, and when each may be tried again. */
  failed: Record<string, number>;
  /** True from a lookup that failed until one works again: the service can't be reached, so what is waiting isn't being looked up. */
  stalled: boolean;
}

const STORE_KEY = 'trip-planner:travel';
/** The most answers kept. A trip of two weeks needs about a hundred. */
const MAX_ENTRIES = 400;
/** Timetables change, so an answer is asked for again after this long. It keeps showing meanwhile. */
const FOUND_FRESH_MS = 7 * 24 * 60 * 60 * 1000;
/** "No way found" is tried again sooner: a timetable for the day may not have been published yet. */
const NONE_FRESH_MS = 24 * 60 * 60 * 1000;
/** The pause between one lookup and the next. */
const SPACING_MS = 400;
/** How long everything waits after a lookup fails, by what went wrong. */
const PAUSE_MS = { network: 30_000, limit: 120_000, service: 10_000, key: 120_000 } as const;
/** How long before the stretch that failed is asked about again. */
const RETRY_MS = 5 * 60_000;

function readEntry(value: unknown): Entry | null {
  const v = value as { travel?: unknown; at?: unknown } | null;
  if (!v || typeof v !== 'object' || typeof v.at !== 'number' || !Number.isFinite(v.at)) return null;
  if (v.travel === null) return { travel: null, at: v.at };
  const t = v.travel as Partial<Travel> | undefined;
  if (!t || typeof t !== 'object' || !canLeave(t.start ?? null) || typeof t.end !== 'number' || !(t.end >= t.start!) || typeof t.transfers !== 'number') return null;
  // The legs are checked the way a saved route's are.
  const legs = tidyRoute({ source: 'transitous', date: '2000-01-01', from: { lat: 0, lng: 0 }, to: { lat: 0, lng: 0 }, legs: t.legs })?.legs;
  return legs ? { travel: { start: t.start!, end: t.end, transfers: t.transfers, legs }, at: v.at } : null;
}

function load(): Record<string, Entry> {
  const out: Record<string, Entry> = {};
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null') as { v?: unknown; entries?: unknown } | null;
    if (!saved || saved.v !== 1 || typeof saved.entries !== 'object' || saved.entries === null) return out;
    for (const [key, value] of Object.entries(saved.entries)) {
      const entry = readEntry(value);
      if (entry) out[key] = entry;
    }
  } catch {
    // Unreadable: start with nothing and look things up again.
  }
  return out;
}

export const useTravel = create<TravelState>(() => ({ entries: load(), waiting: {}, failed: {}, stalled: false }));

/** Reads what was kept again, as when the page loads. */
export function restoreTravel(): void {
  useTravel.setState({ entries: load() });
}

// ---------------------------------------------------------------------------------------------
// The queue
// ---------------------------------------------------------------------------------------------

let provider: RouteProvider = createTransitous();
let clock: () => number = () => Date.now();
let wanted: TravelNeed[] = [];
let running = false;
let pausedUntil = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

const fresh = (entry: Entry | undefined, now: number): boolean => !!entry && now - entry.at < (entry.travel ? FOUND_FRESH_MS : NONE_FRESH_MS);

/** Keeps the answers in use and the newest of the rest, and writes them down. */
function save(): void {
  saveTimer = null;
  const { entries } = useTravel.getState();
  const inUse = new Set(wanted.map((n) => n.key));
  const keys = Object.keys(entries).sort((a, b) => Number(inUse.has(b)) - Number(inUse.has(a)) || entries[b]!.at - entries[a]!.at);
  for (let keep = Math.min(keys.length, MAX_ENTRIES); keep >= 0; keep = Math.floor(keep / 2)) {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ v: 1, entries: Object.fromEntries(keys.slice(0, keep).map((k) => [k, entries[k]])) }));
      return;
    } catch {
      // Out of room (or private mode): keep fewer, down to none.
      if (keep === 0) return;
    }
  }
}

function saveSoon(): void {
  if (saveTimer === null) saveTimer = setTimeout(save, 1000);
}

function schedule(ms: number): void {
  if (timer !== null) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void pump();
  }, Math.max(0, ms));
}

/** A second hour to try for a stretch with no time of its own: the morning, or midday when the first try was the morning. */
const otherHour = (time: number): number => (time >= 11 * 60 ? 8 * 60 : 12 * 60);

/** The next stretch to ask about: one with no answer first, then one whose answer is old. */
function next(now: number): TravelNeed | undefined {
  const { entries, failed } = useTravel.getState();
  const ready = (n: TravelNeed) => !((failed[n.key] ?? 0) > now);
  return wanted.find((n) => !entries[n.key] && ready(n)) ?? wanted.find((n) => entries[n.key] && !fresh(entries[n.key], now) && ready(n));
}

async function pump(): Promise<void> {
  if (running) return;
  const now = clock();
  if (now < pausedUntil) return schedule(pausedUntil - now);
  const need = next(now);
  if (!need) {
    // Nothing to ask now. Wake when the first stretch that failed may be tried again.
    const { entries, failed } = useTravel.getState();
    const retry = wanted.filter((n) => !fresh(entries[n.key], now) && (failed[n.key] ?? 0) > now).map((n) => failed[n.key]!);
    if (retry.length > 0) schedule(Math.min(...retry) - now + 50);
    return;
  }
  running = true;
  let wait = SPACING_MS;
  try {
    let travel = pickFastest(await provider.find(need.query), need);
    // The plan gave no time, so the hour asked about was a guess. When nothing runs then (a
    // long ride guessed for the evening, after the last train), any other hour of the day will do.
    if (!travel && need.rough) travel = pickFastest(await provider.find({ ...need.query, time: otherHour(need.query.time), arriveBy: false }), need);
    useTravel.setState((s) => {
      const { [need.key]: _w, ...waiting } = s.waiting;
      const { [need.key]: _f, ...failed } = s.failed;
      return { entries: { ...s.entries, [need.key]: { travel, at: clock() } }, waiting, failed, stalled: false };
    });
    saveSoon();
  } catch (err) {
    const kind = err instanceof RouteError ? err.kind : 'service';
    const at = clock();
    pausedUntil = at + PAUSE_MS[kind];
    wait = PAUSE_MS[kind];
    useTravel.setState((s) => {
      const { [need.key]: _w, ...waiting } = s.waiting;
      return { waiting, failed: { ...s.failed, [need.key]: at + RETRY_MS }, stalled: true };
    });
  } finally {
    running = false;
    schedule(wait);
  }
}

/**
 * Says which stretches are wanted now, in the order to ask about them. Anything wanted before
 * and not in the list is dropped from the queue; its answer, if it has one, is kept.
 */
export function wantTravel(needs: readonly TravelNeed[]): void {
  const seen = new Set<string>();
  wanted = needs.filter((n) => !seen.has(n.key) && seen.add(n.key));
  const now = clock();
  useTravel.setState((s) => {
    const waiting: Record<string, true> = {};
    for (const n of wanted) if (!s.entries[n.key] && !((s.failed[n.key] ?? 0) > now)) waiting[n.key] = true;
    const same = Object.keys(waiting).length === Object.keys(s.waiting).length && Object.keys(waiting).every((k) => s.waiting[k]);
    return same ? s : { waiting };
  });
  if (wanted.length > 0 && !running && timer === null) schedule(0);
}

/**
 * How one stretch stands, for showing it. 'failed' covers both a lookup that failed and one
 * still waiting while the service can't be reached: either way there is no answer yet and
 * none on its way.
 */
export type TravelView = { state: 'found'; travel: Travel } | { state: 'none' } | { state: 'waiting' } | { state: 'failed' } | { state: 'idle' };

export function travelView(s: TravelState, key: string | null): TravelView['state'] {
  if (!key) return 'idle';
  const entry = s.entries[key];
  if (entry) return entry.travel ? 'found' : 'none';
  if (s.waiting[key]) return s.stalled ? 'failed' : 'waiting';
  return s.failed[key] !== undefined ? 'failed' : 'idle';
}

/** How the stretch named `key` stands, kept up to date. */
export function useTravelFor(key: string | null): TravelView {
  const state = useTravel((s) => travelView(s, key));
  const travel = useTravel((s) => (key ? (s.entries[key]?.travel ?? null) : null));
  return state === 'found' && travel ? { state, travel } : state === 'found' ? { state: 'none' } : { state };
}

/** For tests: another source of routes or clock, and a clean slate. */
export function configureTravel(options: { provider?: RouteProvider; now?: () => number }): void {
  if (options.provider) provider = options.provider;
  if (options.now) clock = options.now;
}

export function resetTravel(): void {
  if (timer !== null) clearTimeout(timer);
  if (saveTimer !== null) clearTimeout(saveTimer);
  timer = null;
  saveTimer = null;
  wanted = [];
  running = false;
  pausedUntil = 0;
  provider = createTransitous();
  clock = () => Date.now();
  useTravel.setState({ entries: {}, waiting: {}, failed: {}, stalled: false });
}

/** Writes what is kept at once, for tests and for leaving the page. */
export function flushTravel(): void {
  if (saveTimer !== null) clearTimeout(saveTimer);
  save();
}

// Answers found in the last second are not written down yet: write them before the page goes.
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    if (saveTimer !== null) flushTravel();
  });
}
