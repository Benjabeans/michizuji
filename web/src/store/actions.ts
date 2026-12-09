/**
 * What the screens ask for, in the planner's own terms ("move this event there", "give it a
 * time"). Each one works out the ops and dispatches them; nothing else builds ops by hand.
 */
import { NO_BOOKING, applyOp, groupItems, isBackup, keyAtEnd, keyAtIndex, keyForStart, nameOf, newId, ownTransport, ownerKey, partOf, transportOf } from '@shared';
import type { Booking, Category, DateStr, DayPart, HopOwner, Id, Minutes, Money, Op, Place, RouteLeg, Stay, Transport, TripEvent, TripPatch, TripState } from '@shared';
import { chainText } from '../routes/names.ts';
import { notify } from './notify.ts';
import { routesTakenBy, takeBack, useTrip } from './trip.ts';
import type { DispatchOptions } from './trip.ts';
import { SPLIT_MIN_WIDTH, useUi } from './ui.ts';

function current(): TripState {
  const state = useTrip.getState().state;
  if (!state) throw new Error('No trip is open');
  return state;
}

function dispatch(ops: Op | Op[], options?: DispatchOptions): boolean {
  return useTrip.getState().dispatch(ops, options);
}

/**
 * A message with an Undo that takes back this one change. While the change is still the latest
 * it steps back through history (so Redo can bring it again); once other edits have followed,
 * it puts right only what this change did and leaves those edits alone.
 */
export function notifyUndoable(text: string, before: TripState, restoreLabel: string): void {
  const after = current();
  // Kept routes the change left behind went in the same step (the store says so, but this
  // message covers that one), and come back with the same Undo.
  const gone = routesTakenBy(after);
  const also = gone.length === 0 ? '' : gone.length === 1 ? `The kept route to ${gone[0]} no longer fits, so it went too.` : `${gone.length} kept routes no longer fit, so they went too.`;
  notify({
    text: also ? `${text}${/[.!?]$/.test(text) ? '' : '.'} ${also}` : text,
    action: { label: 'Undo', run: () => takeBack(before, after, restoreLabel) },
  });
}

/** How an event's time is set: a clock time ('fixed', whether that time is a fixed or a flexible one), a part of the day, or left open. */
export type When =
  | { kind: 'fixed'; start: Minutes; end: Minutes | null }
  | { kind: 'part'; partId: Id }
  | { kind: 'open' };

export function whenKind(ev: TripEvent): When['kind'] {
  return ev.start !== null ? 'fixed' : ev.partId !== null ? 'part' : 'open';
}

export function blankEvent(state: TripState, date: DateStr): TripEvent {
  return {
    id: newId('ev'),
    date,
    pos: 'i',
    partId: null,
    start: null,
    end: null,
    estMin: null,
    title: '',
    categoryId: state.trip.categories[0]?.id ?? null,
    placeId: null,
    backupOf: null,
    cost: null,
    booking: NO_BOOKING,
    url: '',
    notes: '',
  };
}

/** The key that puts `ev` where it belongs in its group on its day, when nothing says otherwise. */
function settledPos(state: TripState, ev: TripEvent): string {
  const group = groupItems(state, ev.date, partOf(state, ev)?.id ?? null);
  return ev.start !== null ? keyForStart(group, ev.start, ev.id) : keyAtEnd(group, ev.id);
}

/** Adds an event at the end of its group (or by its time) and returns its id. */
export function addEvent(init: Partial<TripEvent> & { date: DateStr }, options: { select?: boolean } = {}): Id {
  const state = current();
  const event: TripEvent = { ...blankEvent(state, init.date), ...init };
  if (init.pos === undefined) event.pos = settledPos(state, event);
  dispatch({ t: 'event.put', event }, { label: 'Add event' });
  if (options.select !== false) useUi.getState().openPanel({ kind: 'event', id: event.id });
  return event.id;
}

/**
 * Adds a block typed into a day, at a place found on the map when one was picked: the place
 * and the block go in as one step, so one undo takes both back. Returns the block's id.
 */
export function addBlock(init: Partial<TripEvent> & { date: DateStr }, newPlace?: Partial<Place> & { name: string }): Id {
  const state = current();
  const place = newPlace ? { ...blankPlace(newPlace.name), ...newPlace } : null;
  const event: TripEvent = { ...blankEvent(state, init.date), ...init, ...(place ? { placeId: place.id } : {}) };
  if (init.pos === undefined) event.pos = settledPos(state, event);
  dispatch(place ? [{ t: 'place.put', place }, { t: 'event.put', event }] : { t: 'event.put', event }, { label: 'Add event' });
  return event.id;
}

/** Puts an event at a place the trip doesn't have yet: the place and the change go in as one step. */
export function placeEvent(id: Id, newPlace: Partial<Place> & { name: string }): Id {
  const place = { ...blankPlace(newPlace.name), ...newPlace };
  dispatch([{ t: 'place.put', place }, { t: 'event.patch', id, patch: { placeId: place.id } }], { label: 'Edit event' });
  return place.id;
}

/** A field edit from the panel. Typing in one field merges into a single undo step. */
export function patchEvent(id: Id, patch: Partial<Omit<TripEvent, 'id' | 'inbound'>>, field?: string): void {
  dispatch({ t: 'event.patch', id, patch }, { label: 'Edit event', merge: field ? `event:${id}:${field}` : undefined });
}

export function setWhen(id: Id, when: When): void {
  const state = current();
  const ev = state.events[id];
  if (!ev) return;
  // Losing the times keeps how long it takes.
  const length = ev.start !== null && ev.end !== null ? ev.end - ev.start : ev.estMin;
  let next: TripEvent;
  if (when.kind === 'fixed') {
    next = { ...ev, start: when.start, end: when.end };
    // A first time is a flexible one, until the person says it is fixed.
    if (ev.start === null) next.flexible = true;
  } else if (when.kind === 'part') {
    next = { ...ev, start: null, end: null, partId: when.partId, estMin: length };
  } else {
    next = { ...ev, start: null, end: null, partId: null, estMin: length };
  }
  const before = partOf(state, ev)?.id ?? null;
  const after = partOf(state, next)?.id ?? null;
  const timeMoved = next.start !== null && next.start !== ev.start;
  if (!isBackup(state, ev) && (before !== after || timeMoved)) next.pos = settledPos(state, next);
  const { id: _id, ...patch } = next;
  dispatch({ t: 'event.patch', id, patch }, { label: 'Change time' });
}

/** Saves the transport of a stretch, or with null takes it away. True when something changed. */
export function setTransport(owner: HopOwner, transport: Transport | null, options?: DispatchOptions): boolean {
  return dispatch(
    owner.kind === 'event' ? { t: 'event.patch', id: owner.id, patch: { inbound: transport } } : { t: 'day.patch', date: owner.date, patch: { outbound: transport } },
    options,
  );
}

/** Changes fields of a stretch's transport. With none saved yet, it starts one typed by hand. */
export function patchTransport(owner: HopOwner, patch: Partial<Transport>, field?: string): void {
  const prev = transportOf(current(), owner) ?? ownTransport('');
  setTransport(owner, { ...prev, ...patch }, { label: 'Edit transport', merge: field ? `transport:${ownerKey(owner)}:${field}` : undefined });
}

/** A route picked for a stretch: what was found, between which spots, for which day. */
export interface PickedRoute {
  start: Minutes;
  end: Minutes;
  legs: RouteLeg[];
  fare?: Money | null;
  date: DateStr;
  from: { lat: number; lng: number };
  to: { lat: number; lng: number };
  /** False when the source's terms don't allow keeping the route itself: only its times and the names of its lines are saved. */
  keep: boolean;
}

/**
 * Keeps a route as the stretch's transport. It holds its times until the stop it is for is
 * moved, or the stop before is no longer where it leaves from: then it is taken away and the
 * stretch follows the plan again (kept.ts in shared; one with a booking stays, and says what
 * is wrong). What was typed for the stretch before (cost, booking, notes) stays.
 */
export function keepRoute(owner: HopOwner, picked: PickedRoute, options: { quiet?: boolean } = {}): boolean {
  const before = current();
  const prev = transportOf(before, owner);
  const transport: Transport = {
    kind: picked.keep ? 'route' : 'own',
    // A route is named by its lines. One that can't be kept is saved as words, so its lines go in its title.
    title: picked.keep ? (prev?.kind === 'route' ? prev.title : '') : chainText(picked.legs),
    start: picked.start,
    end: picked.end,
    estMin: null,
    route: picked.keep ? { source: 'transitous', date: picked.date, from: picked.from, to: picked.to, legs: picked.legs } : null,
    cost: prev?.cost ?? picked.fare ?? null,
    booking: prev?.booking ?? NO_BOOKING,
    notes: prev?.notes ?? '',
  };
  if (!setTransport(owner, transport, { label: 'Keep route' })) return false;
  if (!options.quiet) notifyUndoable(picked.keep ? 'Route kept. It stays until its stop is moved.' : 'Kept with the route\'s times.', before, 'Take back the route');
  return true;
}

/** Takes a stretch's saved transport away, so it goes back to the fastest way found. */
export function clearTransport(owner: HopOwner): void {
  const before = current();
  if (!setTransport(owner, null, { label: 'Remove transport' })) return;
  notifyUndoable('Removed. This stretch follows the plan again.', before, 'Restore transport');
}

export type MoveResult = 'moved' | 'kept-part' | 'untimed' | 'none';

/**
 * Drops an event into a group at a place in its list. A fixed-time event keeps its time, so
 * within a day it can only change places inside the part its time puts it in: asking for
 * another part answers 'kept-part' and nothing moves.
 *
 * An event whose time is flexible goes where it is put, like one with no time. It keeps its
 * time when the clock agrees with the new place. When it doesn't (another part of the day, or
 * the wrong side of something timed), the event lets its time go and keeps how long it takes:
 * that answers 'untimed', and says so with a way back.
 */
export function moveEvent(id: Id, to: { date: DateStr; partId: Id | null; index: number }): MoveResult {
  const state = current();
  const ev = state.events[id];
  if (!ev) return 'none';
  if (ev.start !== null && !ev.flexible) {
    const own = partOf(state, ev)?.id ?? null;
    if (own !== to.partId && ev.date === to.date && !ev.backupOf) return 'kept-part';
    const group = groupItems(state, to.date, own);
    const pos = own === to.partId ? keyAtIndex(group, to.index, id) : keyForStart(group, ev.start, id);
    return dispatch({ t: 'event.patch', id, patch: { date: to.date, pos, backupOf: null } }, { label: 'Move event' }) ? 'moved' : 'none';
  }
  const group = groupItems(state, to.date, to.partId);
  const patch: Partial<TripEvent> = { date: to.date, partId: to.partId, pos: keyAtIndex(group, to.index, id), backupOf: null };
  let result: MoveResult = 'moved';
  if (ev.start !== null) {
    // Where the day's order would show it with its time kept: there, or it is not kept.
    const others = group.filter((it) => it.event.id !== id).length;
    const asked = Math.max(0, Math.min(others, to.index));
    const tried: TripState = { ...state, events: { ...state.events, [id]: { ...ev, ...patch } } };
    if (groupItems(tried, to.date, to.partId).findIndex((it) => it.event.id === id) !== asked) {
      Object.assign(patch, { start: null, end: null, estMin: ev.end !== null ? ev.end - ev.start : ev.estMin });
      result = 'untimed';
    }
  }
  if (!dispatch({ t: 'event.patch', id, patch }, { label: 'Move event' })) return 'none';
  if (result === 'untimed') notifyUndoable(`${nameOf(state, ev)} has no set time now`, state, 'Put the time back');
  return result;
}

/**
 * Puts an event at a time on a day, as a drop on the timeline does. It keeps how long it
 * takes, and like any block that is dragged somewhere, a backup becomes an event of its own.
 */
export function moveToTime(id: Id, to: { date: DateStr; start: Minutes }): boolean {
  const state = current();
  const ev = state.events[id];
  if (!ev) return false;
  const length = ev.start !== null && ev.end !== null ? ev.end - ev.start : null;
  const next: TripEvent = { ...ev, date: to.date, start: to.start, end: length !== null ? to.start + length : null, backupOf: null };
  // Putting it on the clock by hand is not an appointment: its first time is a flexible one.
  if (ev.start === null) next.flexible = true;
  next.pos = settledPos(state, next);
  const { id: _id, ...patch } = next;
  return dispatch({ t: 'event.patch', id, patch }, { label: 'Change time' });
}

/**
 * Changes when an event starts or ends, or how long it takes, as dragging an edge of its block
 * on the timeline does. One step to undo. True when something changed.
 */
export function setTimes(id: Id, times: Partial<Pick<TripEvent, 'start' | 'end' | 'estMin'>>): boolean {
  const state = current();
  const ev = state.events[id];
  if (!ev) return false;
  const next: TripEvent = { ...ev, ...times };
  const patch: Partial<TripEvent> = { ...times };
  // A new start can put it past its neighbours, or under another part of the day.
  if (next.start !== ev.start && !isBackup(state, ev)) patch.pos = settledPos(state, next);
  return dispatch({ t: 'event.patch', id, patch }, { label: next.start !== ev.start ? 'Change time' : 'Change length' });
}

/**
 * Says whether an event's start is flexible (it can be put anywhere in the day's order, and
 * lets go of the time where that no longer fits) or fixed. Nothing to say with no start.
 */
export function setFlexible(id: Id, flexible: boolean): boolean {
  return dispatch({ t: 'event.patch', id, patch: { flexible } }, { label: flexible ? 'Make time flexible' : 'Fix time' });
}

/** Moves a timed event earlier or later by so many minutes, as far as the day goes. */
export function nudgeTime(id: Id, by: number): void {
  const ev = current().events[id];
  if (!ev || ev.start === null) return;
  const start = Math.max(0, Math.min(1439, ev.start + by));
  if (start === ev.start) return;
  setWhen(id, { kind: 'fixed', start, end: ev.end !== null ? ev.end + (start - ev.start) : null });
}

/**
 * Takes an event off the clock, as a drop on the timeline's "Any time" row does: it has no
 * time and no part of the day, and keeps how long it takes. `index` is its place among the
 * day's other events with neither.
 */
export function moveOffClock(id: Id, to: { date: DateStr; index: number }): boolean {
  const before = current();
  const ev = before.events[id];
  if (!ev) return false;
  const length = ev.start !== null && ev.end !== null ? ev.end - ev.start : ev.estMin;
  const pos = keyAtIndex(groupItems(before, to.date, null), to.index, id);
  if (!dispatch({ t: 'event.patch', id, patch: { date: to.date, start: null, end: null, estMin: length, partId: null, backupOf: null, pos } }, { label: 'Take off the clock' })) return false;
  if (ev.start !== null) notifyUndoable(`${nameOf(before, ev)} has no set time now`, before, 'Put the time back');
  return true;
}

/** Moves an event to another day, keeping its time or part. */
export function moveToDay(id: Id, date: DateStr): void {
  const state = current();
  const ev = state.events[id];
  if (!ev || ev.date === date) return;
  const moved = { ...ev, date, backupOf: null };
  dispatch({ t: 'event.patch', id, patch: { date, backupOf: null, pos: settledPos(state, moved) } }, { label: 'Move to another day' });
  useUi.getState().setDay(date);
}

export function undo(): void {
  const label = useTrip.getState().undo();
  if (label) notify({ text: `Undid: ${label.toLowerCase()}` });
}

export function redo(): void {
  const label = useTrip.getState().redo();
  if (label) notify({ text: `Redid: ${label.toLowerCase()}` });
}

export function deleteEvent(id: Id): void {
  const before = current();
  const ev = before.events[id];
  if (!ev) return;
  if (!dispatch({ t: 'event.delete', id }, { label: 'Delete event' })) return;
  const ui = useUi.getState();
  if (ui.selectedId === id) ui.select(null);
  if (ui.panel?.kind === 'event' && ui.panel.id === id) ui.openPanel(null);
  notifyUndoable(`Deleted ${nameOf(before, ev)}`, before, 'Restore event');
}

export function duplicateEvent(id: Id): Id | null {
  const state = current();
  const ev = state.events[id];
  if (!ev) return null;
  // A copy is never booked: the booking belongs to the original. So does the way there: the
  // copy comes right after the original, at the same place.
  const { inbound: _way, ...own } = ev;
  const copy: TripEvent = { ...own, id: newId('ev'), booking: NO_BOOKING };
  const group = groupItems(state, ev.date, partOf(state, ev)?.id ?? null);
  const at = group.findIndex((it) => it.event.id === (ev.backupOf ?? ev.id));
  if (!isBackup(state, ev)) copy.pos = keyAtIndex(group, at + 1);
  dispatch({ t: 'event.put', event: copy }, { label: 'Duplicate event' });
  useUi.getState().openPanel({ kind: 'event', id: copy.id });
  return copy.id;
}

/** Adds an empty backup under an event and opens it. */
export function addBackup(mainId: Id): Id | null {
  const state = current();
  const picked = state.events[mainId];
  // A backup's backup hangs off the same main event.
  const main = picked?.backupOf ? state.events[picked.backupOf] : picked;
  if (!main) return null;
  const siblings = Object.values(state.events)
    .filter((e) => e.backupOf === main.id)
    .map((e) => ({ event: e, backups: [] }));
  const event: TripEvent = {
    ...blankEvent(state, main.date),
    categoryId: main.categoryId,
    partId: main.partId,
    backupOf: main.id,
    pos: keyAtEnd(siblings),
  };
  dispatch({ t: 'event.put', event }, { label: 'Add backup' });
  useUi.getState().openPanel({ kind: 'event', id: event.id });
  return event.id;
}

/** Makes `id` a backup of `mainId`, or an ordinary event again with null. */
export function setBackupOf(id: Id, mainId: Id | null): void {
  const state = current();
  const ev = state.events[id];
  if (!ev) return;
  if (mainId === null) {
    const free = { ...ev, backupOf: null };
    dispatch({ t: 'event.patch', id, patch: { backupOf: null, pos: settledPos(state, free) } }, { label: 'Make it its own event' });
  } else {
    dispatch({ t: 'event.patch', id, patch: { backupOf: mainId } }, { label: 'Make it a backup' });
  }
}

/** "Use this one": the backup takes the main event's place. */
export function useBackup(id: Id): void {
  if (dispatch({ t: 'event.promote', id }, { label: 'Use the backup' })) useUi.getState().select(id);
}

/** Changes part of an event's booking, reading the booking as it is now. */
export function patchBooking(id: Id, patch: Partial<Booking>, field?: keyof Booking): void {
  const ev = current().events[id];
  if (!ev) return;
  patchEvent(id, { booking: { ...ev.booking, ...patch } }, field ? `booking.${field}` : undefined);
}

export function patchTrip(patch: TripPatch, field?: string): boolean {
  return dispatch({ t: 'trip.patch', patch }, { label: 'Edit trip', merge: field ? `trip:${field}` : undefined });
}

/** The whole list of parts of the day; `merge` folds typing in one name into one step. */
export function setParts(parts: DayPart[], label: string, merge?: string): boolean {
  return dispatch({ t: 'parts.set', parts }, { label, merge });
}

export function setCategories(categories: Category[], label: string, merge?: string): boolean {
  return dispatch({ t: 'categories.set', categories }, { label, merge });
}

/** Closes the open panel and hands focus back to the event's row, so the keyboard isn't left nowhere. */
export function closePanel(): void {
  const ui = useUi.getState();
  const panel = ui.panel;
  if (!panel) return;
  ui.openPanel(null);
  if (panel.kind !== 'event') return;
  requestAnimationFrame(() => {
    // Only when focus was left behind in the closed panel; never pull it from somewhere else.
    if (document.activeElement && document.activeElement !== document.body) return;
    // Its block in the list, or on the timeline's grid; never a copy of it somewhere else.
    document.querySelector<HTMLElement>(`:is([data-drop-item], .tg-item) [data-event-id="${CSS.escape(panel.id)}"]`)?.focus({ preventScroll: true });
  });
}

/** Brings the map into view if the layout is hiding it. */
function showMap(): void {
  const ui = useUi.getState();
  // On a narrow screen Split shows the plan alone, so the map needs the whole screen there.
  const narrow = window.innerWidth < SPLIT_MIN_WIDTH;
  if (ui.layout === 'plan' || (narrow && ui.layout === 'split')) ui.setPrefs({ layout: narrow ? 'map' : 'split' });
}

/** Puts a day on the map. */
export function showDayOnMap(date: DateStr): void {
  const ui = useUi.getState();
  ui.setDay(date);
  ui.setPrefs({ mapScope: 'day' });
  showMap();
}

/** Starts "click the map where this place is". */
export function pickOnMap(placeId: Id): void {
  if (!current().places[placeId]) return;
  showMap();
  useUi.getState().setPinFor(placeId);
}

export function patchDay(date: DateStr, patch: { label?: string; notes?: string }, field?: string): void {
  dispatch({ t: 'day.patch', date, patch }, { label: 'Edit day', merge: field ? `day:${date}:${field}` : undefined });
}

export function blankPlace(name: string): Place {
  return { id: newId('pl'), name, nameLocal: '', lat: null, lng: null, address: '', url: '', notes: '', located: 'none' };
}

export function addPlace(init: Partial<Place> & { name: string }): Id {
  const place: Place = { ...blankPlace(init.name), ...init };
  dispatch({ t: 'place.put', place }, { label: 'Add place' });
  return place.id;
}

export function patchPlace(id: Id, patch: Partial<Omit<Place, 'id'>>, field?: string): void {
  dispatch({ t: 'place.patch', id, patch }, { label: 'Edit place', merge: field ? `place:${id}:${field}` : undefined });
}

/**
 * Gives a place its first name, found for it after it was added (by what is at its spot), as
 * if it had come with the place: in the trip as it is now, and in every step of the history
 * that has the place still unnamed at the same spot. It is no step of its own, so one undo
 * takes back the place, and whatever was added with it, name and all; whatever can be redone
 * still can; and typing that is going on stays one step. A local name the place already has
 * is kept.
 */
export function nameNewPlace(id: Id, name: string, nameLocal: string): void {
  const spot = useTrip.getState().state?.places[id];
  if (!spot) return;
  useTrip.getState().backfill((s) => {
    const place = s.places[id];
    if (!place || place.name.trim() !== '' || place.lat !== spot.lat || place.lng !== spot.lng) return s;
    return applyOp(s, { t: 'place.patch', id, patch: { name, nameLocal: place.nameLocal || nameLocal } });
  });
}

export function deletePlace(id: Id): void {
  const before = current();
  const place = before.places[id];
  if (!place) return;
  if (!dispatch({ t: 'place.delete', id }, { label: 'Delete place' })) return;
  const ui = useUi.getState();
  if (ui.panel?.kind === 'place' && ui.panel.id === id) ui.openPanel(null);
  if (ui.pinFor === id) ui.setPinFor(null);
  notifyUndoable(`Deleted ${place.name || 'the place'}`, before, 'Restore place');
}

/**
 * Lets go of a place that was put on the map and then left as it came: with no name, and
 * nothing using it. True when it went. The message has an Undo, as for any place taken away;
 * `quiet` says nothing, for a trip that is being closed. False with no trip open.
 */
export function dropBlankPlace(id: Id, options: { quiet?: boolean } = {}): boolean {
  const before = useTrip.getState().state;
  const place = before?.places[id];
  if (!before || !place || place.name.trim() !== '') return false;
  const used = Object.values(before.events).some((e) => e.placeId === id) || Object.values(before.stays).some((s) => s.placeId === id);
  if (used || !dispatch({ t: 'place.delete', id }, { label: 'Delete place' })) return false;
  const ui = useUi.getState();
  if (ui.panel?.kind === 'place' && ui.panel.id === id) ui.openPanel(null);
  if (ui.pinFor === id) ui.setPinFor(null);
  if (!options.quiet) notifyUndoable('The new place had no name, so it was not kept.', before, 'Restore place');
  return true;
}

/** Turns a candidate place into an event on a day. */
export function schedulePlace(placeId: Id, to: { date: DateStr; partId: Id | null; index?: number; start?: Minutes; estMin?: number }): Id | null {
  const state = current();
  const place = state.places[placeId];
  if (!place) return null;
  // At a time, the clock says where it goes in the day. Like any event made on the timeline, its time is flexible.
  if (to.start !== undefined) return addEvent({ date: to.date, placeId, start: to.start, estMin: to.estMin ?? null, flexible: true }, { select: true });
  const group = groupItems(state, to.date, to.partId);
  return addEvent(
    {
      date: to.date,
      partId: to.partId,
      placeId,
      pos: to.index === undefined ? keyAtEnd(group) : keyAtIndex(group, to.index),
    },
    { select: true },
  );
}

export function putStay(stay: Stay): void {
  dispatch({ t: 'stay.put', stay }, { label: 'Edit stay' });
}

/** A one-night stay from this day, opened for editing. */
export function addStay(checkIn: DateStr): Id {
  const stay: Stay = { id: newId('stay'), name: 'New stay', placeId: null, checkIn, nights: 1, cost: null, url: '', notes: '' };
  dispatch({ t: 'stay.put', stay }, { label: 'Add stay' });
  useUi.getState().openPanel({ kind: 'stay', id: stay.id });
  return stay.id;
}

/** Makes a place named after the stay and ties the stay to it, as one step to undo. */
export function addPlaceForStay(stayId: Id): Id | null {
  const stay = current().stays[stayId];
  if (!stay) return null;
  const place = blankPlace(stay.name.trim() || 'New place');
  dispatch(
    [
      { t: 'place.put', place },
      { t: 'stay.patch', id: stayId, patch: { placeId: place.id } },
    ],
    { label: 'Add place' },
  );
  return place.id;
}

/** Puts a stay at a place the trip doesn't have yet: the place and the change go in as one step. */
export function placeStay(id: Id, newPlace: Partial<Place> & { name: string }): Id {
  const place = { ...blankPlace(newPlace.name), ...newPlace };
  dispatch([{ t: 'place.put', place }, { t: 'stay.patch', id, patch: { placeId: place.id } }], { label: 'Edit stay' });
  return place.id;
}

export function patchStay(id: Id, patch: Partial<Omit<Stay, 'id'>>, field?: string): void {
  dispatch({ t: 'stay.patch', id, patch }, { label: 'Edit stay', merge: field ? `stay:${id}:${field}` : undefined });
}

export function deleteStay(id: Id): void {
  const before = current();
  const stay = before.stays[id];
  if (!stay) return;
  if (!dispatch({ t: 'stay.delete', id }, { label: 'Delete stay' })) return;
  const ui = useUi.getState();
  if (ui.panel?.kind === 'stay' && ui.panel.id === id) ui.openPanel(null);
  notifyUndoable(`Deleted ${stay.name || 'the stay'}`, before, 'Restore stay');
}
