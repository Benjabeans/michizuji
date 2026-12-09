/**
 * Every change to a trip is an op, and `applyOp` is the only code that changes trip state
 * (docs/plan.md §6). The browser runs it to show an edit at once; later the server runs the same
 * function to decide what really happened.
 *
 * `applyOp` never throws on a stale op: an op about something that no longer exists returns the
 * state it was given (the same object), so "a delete beats an edit" falls out for free.
 */
import { isOrderKey, keyBetween } from './order.ts';
import { tidyTransport } from './transport.ts';
import type { Category, DateStr, Day, DayPart, Id, Place, Stay, Transport, Trip, TripEvent, TripState } from './types.ts';

export type TripPatch = Partial<Pick<Trip, 'name' | 'tz' | 'startDate' | 'endDate' | 'currency' | 'usesParts'>>;
/** `outbound: null` takes the transport away. */
export type DayPatch = Partial<Pick<Day, 'label' | 'notes'>> & { outbound?: Transport | null };
/** `flexible: false` makes the start a fixed one again. */
export type EventPatch = Partial<Omit<TripEvent, 'id' | 'inbound' | 'flexible'>> & { inbound?: Transport | null; flexible?: boolean };
export type PlacePatch = Partial<Omit<Place, 'id'>>;
export type StayPatch = Partial<Omit<Stay, 'id'>>;

export type Op =
  | { t: 'trip.patch'; patch: TripPatch }
  | { t: 'parts.set'; parts: DayPart[] }
  | { t: 'categories.set'; categories: Category[] }
  | { t: 'day.patch'; date: DateStr; patch: DayPatch }
  | { t: 'event.put'; event: TripEvent }
  | { t: 'event.patch'; id: Id; patch: EventPatch }
  | { t: 'event.delete'; id: Id }
  /** Use a backup in place of its main event: the two swap roles. */
  | { t: 'event.promote'; id: Id }
  | { t: 'place.put'; place: Place }
  | { t: 'place.patch'; id: Id; patch: PlacePatch }
  | { t: 'place.delete'; id: Id }
  | { t: 'stay.put'; stay: Stay }
  | { t: 'stay.patch'; id: Id; patch: StayPatch }
  | { t: 'stay.delete'; id: Id };

function without<T>(record: Record<string, T>, id: string): Record<string, T> {
  const { [id]: _gone, ...rest } = record;
  return rest;
}

/** The main event a backup hangs off, following at most one hop so chains can't form. */
function mainOf(events: Record<Id, TripEvent>, id: Id | null, self: Id): Id | null {
  if (!id || id === self) return null;
  const target = events[id];
  if (!target) return null;
  if (target.backupOf && target.backupOf !== self && events[target.backupOf]) return target.backupOf;
  return target.backupOf === self ? null : id;
}

/** Brings one event back inside the model's rules after a put or patch. */
function tidyEvent(state: TripState, ev: TripEvent): TripEvent {
  let out = ev;
  const set = (patch: Partial<TripEvent>) => {
    out = { ...out, ...patch };
  };
  if (out.start !== null && (!Number.isFinite(out.start) || out.start < 0 || out.start >= 1440)) set({ start: null });
  if (out.start === null && out.end !== null) set({ end: null });
  if (out.start !== null && out.end !== null && !(out.end > out.start)) set({ end: null });
  if (out.estMin !== null && !(out.estMin > 0)) set({ estMin: null });
  // "Fixed" is the field left out. Only a start can be flexible.
  if ('flexible' in out && !(out.flexible === true && out.start !== null)) {
    const { flexible: _fixed, ...rest } = out;
    out = rest;
  }
  if (!isOrderKey(out.pos)) set({ pos: keyBetween(null, null) });
  if (out.partId !== null && !state.trip.parts.some((p) => p.id === out.partId)) set({ partId: null });
  // A category that is gone leaves the block with none.
  if (out.categoryId !== null && !state.trip.categories.some((c) => c.id === out.categoryId)) set({ categoryId: null });
  if (out.placeId !== null && !state.places[out.placeId]) set({ placeId: null });
  const main = mainOf(state.events, out.backupOf, out.id);
  if (main !== out.backupOf) set({ backupOf: main });
  // A backup lives on its main's day.
  if (main && state.events[main]!.date !== out.date) set({ date: state.events[main]!.date });
  // "No transport" is the field left out, so asking to remove one that isn't there changes
  // nothing. A backup is not on the day's line, so it has none.
  if ('inbound' in out) {
    const inbound = out.inbound == null || main ? null : tidyTransport(out.inbound);
    if (inbound) set({ inbound });
    else {
      const { inbound: _none, ...rest } = out;
      out = rest;
    }
  }
  return out;
}

/**
 * An event with the patch laid over it. A patch's `inbound: null` means "none", which the
 * event writes by leaving the field out. Transport that is not well-formed is not taken, so
 * a bad patch can't wipe out what is saved.
 */
function patched(prev: TripEvent, patch: EventPatch): TripEvent {
  const { inbound: asked, flexible, ...rest } = patch;
  // Anything but true is "fixed", which tidyEvent writes by leaving the field out.
  const next = { ...prev, ...rest, ...(flexible === undefined ? null : { flexible }), id: prev.id } as TripEvent;
  if (asked === undefined) return next;
  const inbound = asked === null ? null : tidyTransport(asked);
  if (inbound) return { ...next, inbound };
  if (asked !== null) return next;
  const { inbound: _none, ...bare } = next;
  return bare;
}

function putEvent(state: TripState, incoming: TripEvent): TripState {
  const ev = tidyEvent(state, incoming);
  let events = { ...state.events, [ev.id]: ev };
  for (const other of Object.values(state.events)) {
    if (other.id === ev.id || other.backupOf !== ev.id) continue;
    // Backups follow their main to a new day, or to its own main when it has become a backup.
    const next: TripEvent = { ...other, date: ev.date, backupOf: ev.backupOf ?? ev.id };
    if (next.date !== other.date || next.backupOf !== other.backupOf) events = { ...events, [other.id]: next };
  }
  return { ...state, events };
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function applyOp(state: TripState, op: Op): TripState {
  switch (op.t) {
    case 'trip.patch': {
      const trip = { ...state.trip, ...op.patch };
      if (trip.startDate > trip.endDate) return state;
      if (!trip.name.trim() || !trip.tz || !trip.currency) return state;
      return sameJson(trip, state.trip) ? state : { ...state, trip };
    }

    case 'parts.set': {
      // A list with a blank name, a start outside the day or a repeated id is refused whole:
      // dropping the odd entry would move its events to "any time" behind the person's back.
      const ids = new Set(op.parts.map((p) => p.id));
      const ok = op.parts.every((p) => p.id && p.name.trim() && Number.isFinite(p.from) && p.from >= 0 && p.from < 1440);
      if (!ok || ids.size !== op.parts.length) return state;
      const parts = [...op.parts].sort((a, b) => a.from - b.from || (a.id < b.id ? -1 : 1));
      let events = state.events;
      for (const ev of Object.values(state.events)) {
        if (ev.partId !== null && !ids.has(ev.partId)) events = { ...events, [ev.id]: { ...ev, partId: null } };
      }
      if (events === state.events && sameJson(parts, state.trip.parts)) return state;
      return { ...state, trip: { ...state.trip, parts }, events };
    }

    case 'categories.set': {
      // Refused whole for the same reason. A trip may have no categories at all, and a block
      // whose category is taken away is left with none.
      const ids = new Set(op.categories.map((c) => c.id));
      const ok = op.categories.every((c) => c.id && c.name.trim());
      if (!ok || ids.size !== op.categories.length) return state;
      const categories = op.categories;
      let events = state.events;
      for (const ev of Object.values(state.events)) {
        if (ev.categoryId !== null && !ids.has(ev.categoryId)) events = { ...events, [ev.id]: { ...ev, categoryId: null } };
      }
      if (events === state.events && sameJson(categories, state.trip.categories)) return state;
      return { ...state, trip: { ...state.trip, categories }, events };
    }

    case 'day.patch': {
      const prev = state.days[op.date] ?? { date: op.date, label: '', notes: '' };
      const { outbound: asked, ...text } = op.patch;
      // Transport that is not well-formed is not taken: what is saved stays.
      const outbound = asked === undefined ? prev.outbound : asked === null ? null : (tidyTransport(asked) ?? prev.outbound);
      const day: Day = { date: op.date, label: text.label ?? prev.label, notes: text.notes ?? prev.notes, ...(outbound ? { outbound } : null) };
      // A day with nothing to say needs no entry.
      if (!day.label && !day.notes && !day.outbound) {
        return state.days[op.date] ? { ...state, days: without(state.days, op.date) } : state;
      }
      return sameJson(day, state.days[op.date]) ? state : { ...state, days: { ...state.days, [op.date]: day } };
    }

    case 'event.put':
      return putEvent(state, op.event);

    case 'event.patch': {
      const prev = state.events[op.id];
      if (!prev) return state;
      const tidy = tidyEvent(state, patched(prev, op.patch));
      if (sameJson(tidy, prev)) return state;
      return putEvent(state, tidy);
    }

    case 'event.delete': {
      const gone = state.events[op.id];
      if (!gone) return state;
      let events = without(state.events, op.id);
      // Its first backup is the likely replacement. It takes the slot in the day (and the time,
      // when it has none of its own), and any other backups stay on as its backups. It also
      // takes the transport to it: that says how the day gets to this slot, whoever fills it.
      const backups = Object.values(events)
        .filter((ev) => ev.backupOf === op.id)
        .sort((a, b) => (a.pos < b.pos ? -1 : a.pos > b.pos ? 1 : a.id < b.id ? -1 : 1));
      const heir = backups[0];
      if (heir) {
        const takesTime = heir.start === null;
        events = {
          ...events,
          [heir.id]: {
            ...heir,
            backupOf: null,
            pos: gone.pos,
            partId: gone.partId,
            start: takesTime ? gone.start : heir.start,
            end: takesTime ? gone.end : heir.end,
            estMin: takesTime && heir.estMin === null ? gone.estMin : heir.estMin,
            // With the time comes whether it is a fixed one.
            ...(takesTime && gone.flexible ? { flexible: true as const } : null),
            ...(gone.inbound ? { inbound: gone.inbound } : null),
          },
        };
        for (const ev of backups.slice(1)) events = { ...events, [ev.id]: { ...ev, backupOf: heir.id } };
      }
      return { ...state, events };
    }

    case 'event.promote': {
      const backup = state.events[op.id];
      const main = backup?.backupOf ? state.events[backup.backupOf] : undefined;
      if (!backup || !main) return state;
      // The backup takes the main's slot in the day, and its time when it has none of its own.
      const takesTime = backup.start === null;
      const promoted: TripEvent = {
        ...backup,
        backupOf: null,
        pos: main.pos,
        partId: main.partId,
        start: takesTime ? main.start : backup.start,
        end: takesTime ? main.end : backup.end,
        estMin: takesTime && backup.estMin === null ? main.estMin : backup.estMin,
        // With the time comes whether it is a fixed one.
        ...(takesTime && main.flexible ? { flexible: true as const } : null),
        // The transport to it stays with the slot in the day, not with the event that held it.
        ...(main.inbound ? { inbound: main.inbound } : null),
      };
      const { inbound: _moved, ...rest } = main;
      const demoted: TripEvent = { ...rest, backupOf: backup.id, pos: backup.pos };
      let events = { ...state.events, [promoted.id]: promoted, [demoted.id]: demoted };
      for (const ev of Object.values(state.events)) {
        if (ev.backupOf === main.id && ev.id !== backup.id) events = { ...events, [ev.id]: { ...ev, backupOf: backup.id } };
      }
      return { ...state, events };
    }

    case 'place.put': {
      const place = tidyPlace(op.place);
      return sameJson(place, state.places[place.id]) ? state : { ...state, places: { ...state.places, [place.id]: place } };
    }

    case 'place.patch': {
      const prev = state.places[op.id];
      if (!prev) return state;
      const place = tidyPlace({ ...prev, ...op.patch, id: prev.id });
      return sameJson(place, prev) ? state : { ...state, places: { ...state.places, [place.id]: place } };
    }

    case 'place.delete': {
      if (!state.places[op.id]) return state;
      let events = state.events;
      for (const ev of Object.values(state.events)) {
        if (ev.placeId === op.id) events = { ...events, [ev.id]: { ...ev, placeId: null } };
      }
      let stays = state.stays;
      for (const stay of Object.values(state.stays)) {
        if (stay.placeId === op.id) stays = { ...stays, [stay.id]: { ...stay, placeId: null } };
      }
      return { ...state, places: without(state.places, op.id), events, stays };
    }

    case 'stay.put': {
      const stay = tidyStay(state, op.stay);
      return sameJson(stay, state.stays[stay.id]) ? state : { ...state, stays: { ...state.stays, [stay.id]: stay } };
    }

    case 'stay.patch': {
      const prev = state.stays[op.id];
      if (!prev) return state;
      const stay = tidyStay(state, { ...prev, ...op.patch, id: prev.id });
      return sameJson(stay, prev) ? state : { ...state, stays: { ...state.stays, [stay.id]: stay } };
    }

    case 'stay.delete':
      return state.stays[op.id] ? { ...state, stays: without(state.stays, op.id) } : state;
  }
}

function tidyPlace(place: Place): Place {
  const ok =
    typeof place.lat === 'number' &&
    typeof place.lng === 'number' &&
    Number.isFinite(place.lat) &&
    Number.isFinite(place.lng) &&
    Math.abs(place.lat) <= 90 &&
    Math.abs(place.lng) <= 180;
  if (!ok) return { ...place, lat: null, lng: null, located: 'none' };
  return place.located === 'none' ? { ...place, located: 'manual' } : place;
}

function tidyStay(state: TripState, stay: Stay): Stay {
  let out = stay;
  if (!(out.nights >= 1)) out = { ...out, nights: 1 };
  if (!Number.isInteger(out.nights)) out = { ...out, nights: Math.round(out.nights) };
  if (out.placeId !== null && !state.places[out.placeId]) out = { ...out, placeId: null };
  return out;
}

export function applyOps(state: TripState, ops: readonly Op[]): TripState {
  return ops.reduce(applyOp, state);
}
