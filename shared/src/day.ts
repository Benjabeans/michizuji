/**
 * How one day reads (docs/plan.md §8): an ordered list, grouped by part of the day, where time
 * is optional on every event. Everything here is derived from trip state, so the order is the
 * same for everyone looking at the same trip and never needs storing.
 */
import { nameOf } from './face.ts';
import { distanceKm } from './geo.ts';
import { compareKeys, keyBetween } from './order.ts';
import { routeFits } from './route.ts';
import { addDays, daysBetween } from './time.ts';
import { transportEnd } from './transport.ts';
import type { DateStr, DayPart, Id, Minutes, Place, Stay, Transport, TripEvent, TripState } from './types.ts';

export interface DayItem {
  event: TripEvent;
  /** Alternatives for this event, in their own order. */
  backups: TripEvent[];
}

export interface DayGroup {
  /** Null is "any time": events with neither a fixed start nor a part. Also the single group of a trip without parts. */
  part: DayPart | null;
  items: DayItem[];
}

const byPos = (a: TripEvent, b: TripEvent) => compareKeys(a.pos, b.pos) || compareKeys(a.id, b.id);

export function eventsOn(state: TripState, date: DateStr): TripEvent[] {
  return Object.values(state.events).filter((e) => e.date === date);
}

/** A backup counts as one only while its main exists on the same day and is not itself a backup. */
export function isBackup(state: TripState, ev: TripEvent): boolean {
  if (!ev.backupOf) return false;
  const main = state.events[ev.backupOf];
  return !!main && main.id !== ev.id && main.date === ev.date && !main.backupOf;
}

/** When the event stops, from its end or else its rough length. Null when neither is known. */
export function endOf(ev: TripEvent): Minutes | null {
  if (ev.start === null) return null;
  if (ev.end !== null) return ev.end;
  return ev.estMin !== null ? ev.start + ev.estMin : null;
}

/** Minutes the event takes, from its times or else its rough length. */
export function lengthOf(ev: TripEvent): number | null {
  if (ev.start !== null && ev.end !== null) return ev.end - ev.start;
  return ev.estMin;
}

/** The part an event shows under. A fixed start decides it; otherwise the event's own `partId`. */
export function partOf(state: TripState, ev: TripEvent): DayPart | null {
  const { parts, usesParts } = state.trip;
  if (!usesParts || parts.length === 0) return null;
  if (ev.start !== null) {
    let found = parts[0]!;
    for (const p of parts) if (p.from <= ev.start) found = p;
    return found;
  }
  return parts.find((p) => p.id === ev.partId) ?? null;
}

/**
 * Sorts a group by order key, then puts the events with a clock time (fixed or flexible) into
 * clock order among themselves without moving anything else: the slots that held timed events
 * still hold timed events, and open events stay exactly where they were dragged.
 */
function settle(items: DayItem[]): DayItem[] {
  const sorted = [...items].sort((a, b) => byPos(a.event, b.event));
  const slots: number[] = [];
  sorted.forEach((it, i) => {
    if (it.event.start !== null) slots.push(i);
  });
  const timed = slots
    .map((i) => sorted[i]!)
    .sort((a, b) => a.event.start! - b.event.start! || (endOf(a.event) ?? 0) - (endOf(b.event) ?? 0) || byPos(a.event, b.event));
  slots.forEach((slot, k) => {
    sorted[slot] = timed[k]!;
  });
  return sorted;
}

/** The day's groups in display order: the trip's parts by start time, then "any time". Empty groups are included. */
export function orderDay(state: TripState, date: DateStr): DayGroup[] {
  const all = eventsOn(state, date);
  const backupsOf = new Map<string, TripEvent[]>();
  const mains: TripEvent[] = [];
  for (const ev of all) {
    if (isBackup(state, ev)) {
      const list = backupsOf.get(ev.backupOf!) ?? [];
      list.push(ev);
      backupsOf.set(ev.backupOf!, list);
    } else {
      mains.push(ev);
    }
  }
  const { parts, usesParts } = state.trip;
  const groups: DayGroup[] = usesParts ? parts.map((part) => ({ part, items: [] })) : [];
  const anyTime: DayGroup = { part: null, items: [] };
  for (const ev of mains) {
    const part = partOf(state, ev);
    const group = (part && groups.find((g) => g.part!.id === part.id)) || anyTime;
    group.items.push({ event: ev, backups: (backupsOf.get(ev.id) ?? []).sort(byPos) });
  }
  return [...groups, anyTime].map((g) => ({ part: g.part, items: settle(g.items) }));
}

export type DayRow =
  /** A part heading. `part` null is the "any time" heading. */
  | { kind: 'part'; part: DayPart | null; count: number }
  | {
      kind: 'event';
      event: TripEvent;
      /** Set on a backup: the event it would replace. */
      main: TripEvent | null;
      /** Its number on the map, for events whose place has coordinates. Backups have none. */
      stop: number | null;
      /** True when this fixed-time event overlaps another. */
      clash: boolean;
      /** Straight-line distance from the previous numbered stop. */
      kmFromPrev: number | null;
    }
  /** Empty time after a fixed event, when nothing is planned in it. */
  | { kind: 'free'; afterId: string; minutes: number }
  /**
   * Getting from one stop to the next (or to or from the night's stay): the transport saved
   * for that stretch, or the room for one. `hop` is the stretch's index in the day's `hops`.
   * It sits above the stop it arrives at, which it belongs to. The stretch to the night's
   * stay has no stop to arrive at: it sits under the last stop, or after everything when
   * events with no place on the map come after that stop.
   */
  | { kind: 'transport'; hop: number }
  /** Saved transport that is not between two stops. `loose` is its index in the day's `loose`. */
  | { kind: 'loose'; loose: number }
  /** More is planned between two fixed events than fits. Shown just above the later one. */
  | { kind: 'over'; beforeId: string; plannedMin: number; gapMin: number };

export interface DayStop {
  event: TripEvent;
  place: Place;
  /** Null for a backup. */
  n: number | null;
  backup: boolean;
}

/** Two points closer than this are one spot as far as getting between them goes. */
export const TRAVEL_MIN_KM = 0.15;
/** A stretch at least this long is a journey, not a walk between sights. */
export const JOURNEY_MIN_KM = 10;

/** Who holds a stretch's transport: the stop it arrives at, or the day for the one that ends at the night's stay. */
export type HopOwner = { kind: 'event'; id: Id } | { kind: 'day'; date: DateStr };

export function sameOwner(a: HopOwner | null | undefined, b: HopOwner | null | undefined): boolean {
  if (!a || !b) return false;
  return a.kind === 'event' ? b.kind === 'event' && a.id === b.id : b.kind === 'day' && a.date === b.date;
}

/** One name for an owner, for keys and for telling two apart. */
export function ownerKey(owner: HopOwner): string {
  return owner.kind === 'event' ? `event:${owner.id}` : `day:${owner.date}`;
}

/** The transport an owner holds, if any. */
export function transportOf(state: TripState, owner: HopOwner): Transport | null {
  return (owner.kind === 'event' ? state.events[owner.id]?.inbound : state.days[owner.date]?.outbound) ?? null;
}

/**
 * One stretch of the day's line: from the stay the day wakes up in, stop to stop, to the stay
 * it ends in. Every stretch has room for one transport.
 */
export interface DayHop {
  owner: HopOwner;
  /** [lng, lat] */
  from: [number, number];
  to: [number, number];
  /** The places at the two ends. */
  fromPlace: Id;
  toPlace: Id;
  /** The event it leaves, which is not the one that holds its transport. Null when it leaves a stay. */
  fromEvent: Id | null;
  fromName: string;
  toName: string;
  /** Straight-line distance. */
  km: number;
  /**
   * What is saved for this stretch. Null when nothing is: it is then filled in on screen with
   * the fastest way found, which follows the plan as it changes.
   */
  transport: Transport | null;
  /**
   * False for a saved route that was found between other spots or for another day: a stop
   * was moved, added or taken away since. Always true for anything else.
   */
  fits: boolean;
  /**
   * When the plan says this stretch can start, and when it has to be over: the end of the
   * stop before and the start of the stop after. The transport's own times are its own.
   * With events that have no place between the two stops, the plan doesn't say when the
   * stretch starts (they come first and take their time), so `leaveAt` is null.
   */
  leaveAt: Minutes | null;
  arriveBy: Minutes | null;
  /**
   * A time of day to assume for it when the plan gives neither. With events that have no
   * place on the way, never before the stop it leaves is over, nor before they are.
   */
  around: Minutes;
  /** Which end is the night's stay rather than an event. */
  stay: 'from' | 'to' | 'both' | null;
}

/**
 * What is wrong with a stretch's saved transport as the plan stands now.
 * 'moved': its route no longer runs between the two stops. 'early': it leaves before the
 * stop before it is over. 'late': it arrives after the next stop has started.
 */
export type HopIssue = { kind: 'moved' } | { kind: 'early' | 'late'; minutes: number };

export function hopIssue(hop: Pick<DayHop, 'transport' | 'fits' | 'leaveAt' | 'arriveBy'>): HopIssue | null {
  const t = hop.transport;
  if (!t) return null;
  if (!hop.fits) return { kind: 'moved' };
  if (t.start !== null && hop.leaveAt !== null && t.start < hop.leaveAt) return { kind: 'early', minutes: hop.leaveAt - t.start };
  const end = transportEnd(t);
  if (end !== null && hop.arriveBy !== null && end > hop.arriveBy) return { kind: 'late', minutes: end - hop.arriveBy };
  return null;
}

/**
 * Saved transport with no stretch to be the transport of. It still shows, so nothing saved is
 * ever out of sight.
 */
export interface DayLoose {
  owner: HopOwner;
  transport: Transport;
  /**
   * 'arrive': the day has no stay to wake up in, so this is how it gets to its first stop
   * (or, with no stops, to the stay it ends in) from outside the plan: the flight in.
   * 'leave': the day has no stay to end in, so this is how it leaves its last stop (or, with
   * no stops, the stay it woke up in): the flight home. 'none': there is nowhere for it to
   * arrive (its event has no place on the map, or the day has neither stops nor stays).
   */
  end: 'arrive' | 'leave' | 'none';
  /** The stop it arrives at or leaves from; '' when there is none. */
  name: string;
}

/** An end of the day's line that lies outside the plan (see DayView.ends). */
export interface DayEnd {
  /** Where transport for it is saved: the first stop for arriving (the day, with no stops), the day for leaving. */
  owner: HopOwner;
  /** The stop or stay it arrives at or leaves from. */
  name: string;
}

/** A night's stay and where it is. */
export interface DayStay {
  stay: Stay;
  place: Place;
}

/** One event with what belongs to it: a warning above, its backups and any free time below. */
export interface DayEntry {
  /** The main event's id. */
  id: string;
  rows: DayRow[];
}

export interface DaySection {
  /** Null is "any time". Also the only section of a trip without parts. */
  part: DayPart | null;
  entries: DayEntry[];
}

export interface DayView {
  date: DateStr;
  /** Every part of the day in order, empty ones included, then "any time". */
  sections: DaySection[];
  /** The same content as one flat list with part headings, empty parts included. */
  rows: DayRow[];
  /**
   * Rows that belong under no event: the way from the morning's stay to the night's on a day
   * with no stops, and transport saved on such a day. Shown after the sections.
   */
  tail: DayRow[];
  /** Events with a located place, in day order, for the map. */
  stops: DayStop[];
  /** The day's line stretch by stretch, from the morning's stay to the night's (see DayHop). */
  hops: DayHop[];
  /** Saved transport that is not between two stops (see DayLoose). */
  loose: DayLoose[];
  /**
   * Where the day's line meets the outside of the plan, whether or not transport is saved
   * there. `arrive`: no stay holds the night before, so the day gets to its first stop (or
   * the stay it ends in) from somewhere else: the flight in. `leave`: no stay holds the
   * night, so the day leaves its last stop (or the stay it woke up in) for somewhere else:
   * the flight home.
   */
  ends: { arrive: DayEnd | null; leave: DayEnd | null };
  /** Where the day wakes up (the stay of the night before) and where it ends, when they are on the map. */
  wake: DayStay | null;
  sleep: DayStay | null;
  /** Ids of fixed-time events that overlap another. */
  clashes: Set<string>;
  /** Main events on the day (backups not counted). */
  count: number;
}

function located(state: TripState, id: string | null): Place | null {
  const place = id ? state.places[id] : undefined;
  return place && place.lat !== null && place.lng !== null ? place : null;
}

/** Free time shorter than this isn't worth a row. */
export const MIN_FREE = 15;

/** The time of day assumed for a stretch when nothing around it has a time. */
const MIDDAY = 12 * 60;
/** What a stay with no name, at a place with none, is called, as in its panel. */
const UNTITLED_STAY = 'Untitled stay';

/** The later of two times, either of which may be unknown. */
const later = (a: Minutes | null, b: Minutes | null): Minutes | null => (a === null ? b : b === null ? a : Math.max(a, b));

/**
 * The stay whose nights include `date`, when its place is on the map. Of two that overlap, the
 * one checked into last.
 */
export function stayOn(state: TripState, date: DateStr): DayStay | null {
  let found: DayStay | null = null;
  for (const stay of Object.values(state.stays)) {
    const night = daysBetween(stay.checkIn, date);
    if (!(night >= 0 && night < stay.nights)) continue;
    const place = located(state, stay.placeId);
    if (!place) continue;
    if (!found || stay.checkIn > found.stay.checkIn || (stay.checkIn === found.stay.checkIn && compareKeys(stay.id, found.stay.id) < 0)) found = { stay, place };
  }
  return found;
}

export function buildDay(state: TripState, date: DateStr): DayView {
  const groups = orderDay(state, date);
  const flat = groups.flatMap((g) => g.items);

  // Clashes: walk the fixed-time events in clock order, remembering which one runs latest so far.
  const clashes = new Set<string>();
  const timed = flat.filter((it) => it.event.start !== null).map((it) => it.event);
  const clock = [...timed].sort((a, b) => a.start! - b.start! || byPos(a, b));
  let latest: TripEvent | null = null;
  for (const ev of clock) {
    const latestEnd: Minutes | null = latest ? endOf(latest) : null;
    if (latest && latestEnd !== null && ev.start! < latestEnd) {
      clashes.add(ev.id);
      clashes.add(latest.id);
    }
    const end = endOf(ev);
    if (end !== null && (latestEnd === null || end > latestEnd)) latest = ev;
  }

  // Gaps: between each fixed event that has an end and the next fixed event in the list.
  const freeAfter = new Map<string, number>();
  const overBefore = new Map<string, { plannedMin: number; gapMin: number }>();
  let open: { ev: TripEvent; end: Minutes; planned: number; between: number } | null = null;
  for (const it of flat) {
    const ev = it.event;
    if (ev.start === null) {
      if (open) {
        open.planned += ev.estMin ?? 0;
        open.between += 1;
      }
      continue;
    }
    if (open) {
      const gap = ev.start - open.end;
      if (gap >= 0) {
        if (open.between === 0 && gap >= MIN_FREE) freeAfter.set(open.ev.id, gap);
        else if (open.planned > gap) overBefore.set(ev.id, { plannedMin: open.planned, gapMin: gap });
      }
    }
    const end = endOf(ev);
    open = end !== null ? { ev, end, planned: 0, between: 0 } : null;
  }

  const sections: DaySection[] = [];
  const tail: DayRow[] = [];
  const stops: DayStop[] = [];
  const hops: DayHop[] = [];
  const loose: DayLoose[] = [];
  const showParts = state.trip.usesParts && state.trip.parts.length > 0;
  // A time of day for an event: its own, or the middle of its part of the day.
  const rough = (ev: TripEvent): Minutes | null => {
    if (ev.start !== null) return ev.start;
    const part = partOf(state, ev);
    if (!part) return null;
    const { parts } = state.trip;
    const until = parts[parts.indexOf(part) + 1]?.from ?? 24 * 60;
    return Math.round((part.from + Math.max(part.from, until)) / 2);
  };

  // The line through the day. `last` is where it has got to.
  interface Point {
    place: Place;
    name: string;
    /** When the plan says this point is left. */
    leaveAt: Minutes | null;
    around: Minutes | null;
    /** The entry of the event at this point; null for a stay. */
    entry: DayEntry | null;
  }
  const wake = stayOn(state, addDays(date, -1));
  const sleep = stayOn(state, date);
  const dayOwner: HopOwner = { kind: 'day', date };
  let last: Point | null = wake ? { place: wake.place, name: wake.stay.name || wake.place.name || UNTITLED_STAY, leaveAt: null, around: null, entry: null } : null;
  /** Owners whose transport has a stretch, so the rest can be listed as loose. */
  const placed = new Set<string>();
  /**
   * Main events with no place met since `last`: a time of day for the latest of them, and
   * the latest that any of them is known to go on to.
   */
  let between = 0;
  let betweenAround: Minutes | null = null;
  let betweenEnd: Minutes | null = null;

  /**
   * Carries the line on to `to`, which holds the stretch's transport (`owner`). The stretch
   * gets a row when it has transport saved or is far enough to need some: in `above`, the
   * entry of the event it arrives at. The one to the night's stay has no such entry: it goes
   * under the event it leaves, or in the day's tail when that is a stay or placeless events
   * come after it.
   */
  const reach = (to: { place: Place; name: string; owner: HopOwner; arriveBy: Minutes | null; around: Minutes | null; stay: boolean }, above: DayEntry | null): void => {
    if (!last) return;
    const km = distanceKm(last.place, to.place);
    const fromStay = last.entry === null;
    const detour = between > 0;
    // The time of day assumed for it. With placeless events on the way the plan gives no
    // time to leave, but it still says what comes first: the stop before runs to its end,
    // and so do they. The stretch is not taken to start before that.
    const guess = detour ? (to.around ?? betweenAround ?? last.around) : (last.around ?? to.around);
    const assumed = detour ? later(guess, later(last.leaveAt, betweenEnd)) : guess;
    const transport = transportOf(state, to.owner);
    if (transport) placed.add(ownerKey(to.owner));
    hops.push({
      owner: to.owner,
      from: [last.place.lng!, last.place.lat!],
      to: [to.place.lng!, to.place.lat!],
      fromPlace: last.place.id,
      toPlace: to.place.id,
      fromEvent: last.entry?.id ?? null,
      fromName: last.name,
      toName: to.name,
      km,
      transport,
      fits: !transport?.route || (transport.route.date === date && routeFits(transport.route, last.place, to.place)),
      leaveAt: detour ? null : last.leaveAt,
      arriveBy: to.arriveBy,
      around: transport?.start ?? assumed ?? MIDDAY,
      stay: fromStay && to.stay ? 'both' : fromStay ? 'from' : to.stay ? 'to' : null,
    });
    if (!transport && km < TRAVEL_MIN_KM) return;
    const row: DayRow = { kind: 'transport', hop: hops.length - 1 };
    if (above) {
      above.rows.push(row);
      return;
    }
    const under = detour ? null : last.entry;
    if (!under) tail.push(row);
    // Free time comes after the transport that eats into it.
    else if (under.rows.at(-1)?.kind === 'free') under.rows.splice(under.rows.length - 1, 0, row);
    else under.rows.push(row);
  };

  let n = 0;
  let prev: Place | null = null;
  /** The first stop of the day, for transport that arrives from somewhere outside the plan. */
  let first: { owner: HopOwner; name: string } | null = null;
  const entryOf = new Map<string, DayEntry>();
  for (const group of groups) {
    const section: DaySection = { part: group.part, entries: [] };
    sections.push(section);
    for (const it of group.items) {
      const ev = it.event;
      const entry: DayEntry = { id: ev.id, rows: [] };
      section.entries.push(entry);
      entryOf.set(ev.id, entry);

      const place = located(state, ev.placeId);
      let stop: number | null = null;
      let km: number | null = null;
      if (place) {
        const name = nameOf(state, ev);
        stop = ++n;
        if (prev) km = distanceKm(prev, place);
        stops.push({ event: ev, place, n: stop, backup: false });
        const owner: HopOwner = { kind: 'event', id: ev.id };
        reach({ place, name, owner, arriveBy: ev.start, around: rough(ev), stay: false }, entry);
        last = { place, name, leaveAt: endOf(ev), around: rough(ev), entry };
        first ??= { owner, name };
        prev = place;
        between = 0;
        betweenAround = null;
        betweenEnd = null;
      } else {
        between += 1;
        betweenAround = rough(ev) ?? betweenAround;
        betweenEnd = later(betweenEnd, endOf(ev));
      }
      const over = overBefore.get(ev.id);
      if (over) entry.rows.push({ kind: 'over', beforeId: ev.id, ...over });
      entry.rows.push({ kind: 'event', event: ev, main: null, stop, clash: clashes.has(ev.id), kmFromPrev: km });

      for (const backup of it.backups) {
        const bp = located(state, backup.placeId);
        if (bp) stops.push({ event: backup, place: bp, n: null, backup: true });
        entry.rows.push({ kind: 'event', event: backup, main: ev, stop: null, clash: false, kmFromPrev: null });
      }
      const free = freeAfter.get(ev.id);
      if (free !== undefined) entry.rows.push({ kind: 'free', afterId: ev.id, minutes: free });
    }
  }
  const sleepName = sleep ? sleep.stay.name || sleep.place.name || UNTITLED_STAY : '';
  if (sleep) reach({ place: sleep.place, name: sleepName, owner: dayOwner, arriveBy: null, around: null, stay: true }, null);

  // Transport saved where no stretch runs still shows, where it was put.
  for (const it of flat) {
    const ev = it.event;
    if (!ev.inbound || placed.has(ownerKey({ kind: 'event', id: ev.id }))) continue;
    // Only the first stop of a day with no stay to wake up in can be left over with a place:
    // it is how the day gets there from outside the plan.
    const place = located(state, ev.placeId);
    loose.push({ owner: { kind: 'event', id: ev.id }, transport: ev.inbound, end: place ? 'arrive' : 'none', name: place ? nameOf(state, ev) : '' });
    entryOf.get(ev.id)!.rows.unshift({ kind: 'loose', loose: loose.length - 1 });
  }
  const dayTransport = state.days[date]?.outbound;
  if (dayTransport && !placed.has(ownerKey(dayOwner))) {
    // A stay to end in and nothing before it: it is how the day gets to that stay from
    // outside the plan (fly in, go to the hotel). No stay to end in: it is how the day leaves
    // its last stop, or the stay it woke up in.
    const lineEnd = last as Point | null;
    loose.push({ owner: dayOwner, transport: dayTransport, end: sleep ? 'arrive' : lineEnd ? 'leave' : 'none', name: sleep ? sleepName : (lineEnd?.name ?? '') });
    const row: DayRow = { kind: 'loose', loose: loose.length - 1 };
    const under = sleep ? null : (lineEnd?.entry ?? null);
    if (!under) tail.push(row);
    else if (under.rows.at(-1)?.kind === 'free') under.rows.splice(under.rows.length - 1, 0, row);
    else under.rows.push(row);
  }

  // The same content as one flat list. Transport rows are added to earlier entries as the
  // line moves on, so this is built last.
  const rows: DayRow[] = [];
  sections.forEach((section, i) => {
    const group = groups[i]!;
    if (showParts && (group.part !== null || group.items.length > 0)) rows.push({ kind: 'part', part: group.part, count: group.items.length });
    for (const entry of section.entries) rows.push(...entry.rows);
  });
  rows.push(...tail);

  // The ends that lie outside the plan. A stay with no place on the map still holds its night.
  const ends: DayView['ends'] = { arrive: null, leave: null };
  const lineEnd = last as Point | null;
  if (!holdsNight(state, addDays(date, -1))) {
    if (first) ends.arrive = first;
    else if (sleep) ends.arrive = { owner: dayOwner, name: sleepName };
  }
  if (!holdsNight(state, date) && lineEnd) ends.leave = { owner: dayOwner, name: lineEnd.name };
  return { date, sections, tail, rows, stops, hops, loose, ends, wake, sleep, clashes, count: flat.length };
}

/** True when some stay covers the night of `date`, on the map or not. */
function holdsNight(state: TripState, date: DateStr): boolean {
  return Object.values(state.stays).some((stay) => {
    const night = daysBetween(stay.checkIn, date);
    return night >= 0 && night < stay.nights;
  });
}

/**
 * The end of the day's line that transport saved on `owner` would be for, when that end lies
 * outside the plan (see DayView.ends). Null when the owner is no such end.
 */
export function openEnd(state: TripState, owner: HopOwner): { end: 'arrive' | 'leave'; name: string } | null {
  const date = owner.kind === 'day' ? owner.date : state.events[owner.id]?.date;
  if (!date) return null;
  const { ends } = buildDay(state, date);
  if (ends.arrive && sameOwner(ends.arrive.owner, owner)) return { end: 'arrive', name: ends.arrive.name };
  if (ends.leave && sameOwner(ends.leave.owner, owner)) return { end: 'leave', name: ends.leave.name };
  return null;
}

/** The stretch an owner's transport belongs to, on the owner's day. Null when there is none. */
export function hopOf(state: TripState, owner: HopOwner): { view: DayView; hop: DayHop; index: number } | null {
  const date = owner.kind === 'day' ? owner.date : state.events[owner.id]?.date;
  if (!date) return null;
  const view = buildDay(state, date);
  const index = view.hops.findIndex((h) => sameOwner(h.owner, owner));
  return index < 0 ? null : { view, hop: view.hops[index]!, index };
}

/**
 * The order key that puts an event at `index` in a group, counting the group's other items as
 * they are listed (0 is first). `group` is one DayGroup's items; `movingId` is the event being
 * moved when it is already in the group.
 *
 * An open event lands exactly at `index`. A fixed-time event gets the slot, and the clock still
 * decides which fixed-time event shows in it.
 */
export function keyAtIndex(group: readonly DayItem[], index: number, movingId?: string): string {
  const keys = group
    .filter((it) => it.event.id !== movingId)
    .map((it) => it.event.pos)
    .sort(compareKeys);
  const i = Math.max(0, Math.min(keys.length, index));
  return keyBetween(keys[i - 1] ?? null, keys[i] ?? null);
}

/** The order key for adding to the end of a group. */
export function keyAtEnd(group: readonly DayItem[], movingId?: string): string {
  return keyAtIndex(group, group.length, movingId);
}

/**
 * The order key for a fixed-time event joining a group: straight after the last fixed event
 * that starts no later, else just ahead of the first one that starts later, else at the end.
 * Keeps a newly timed event near the times around it instead of wherever its old key falls.
 */
export function keyForStart(group: readonly DayItem[], start: Minutes, movingId?: string): string {
  const others = group.filter((it) => it.event.id !== movingId);
  let lastEarlier = -1;
  let firstLater = -1;
  others.forEach((it, i) => {
    if (it.event.start === null) return;
    if (it.event.start <= start) lastEarlier = i;
    else if (firstLater < 0) firstLater = i;
  });
  const index = lastEarlier >= 0 ? lastEarlier + 1 : firstLater >= 0 ? firstLater : others.length;
  return keyAtIndex(group, index, movingId);
}

/** The items of one group of a day. `partId` null is the "any time" group. */
export function groupItems(state: TripState, date: DateStr, partId: string | null): DayItem[] {
  const groups = orderDay(state, date);
  const group = groups.find((g) => (g.part?.id ?? null) === partId) ?? groups[groups.length - 1]!;
  return group.items;
}

/** Places that no event or stay uses yet: the candidates. Sorted by name. */
export function candidatePlaces(state: TripState): Place[] {
  const used = new Set<string>();
  for (const ev of Object.values(state.events)) if (ev.placeId) used.add(ev.placeId);
  for (const stay of Object.values(state.stays)) if (stay.placeId) used.add(stay.placeId);
  return Object.values(state.places)
    .filter((p) => !used.has(p.id))
    .sort((a, b) => a.name.localeCompare(b.name, 'en') || compareKeys(a.id, b.id));
}
