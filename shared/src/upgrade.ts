/**
 * Reading saved trip files of any version, and the one-time conversion of a version-1 trip to
 * version 2. (Version 2 to 3 is in rename.ts, and 3 to the current model in arrive.ts.)
 *
 * In version 1, getting somewhere was an event in the 'transit' or 'flight' category, with a
 * From (`placeId`), an optional To (`toPlaceId`) and an optional saved route. From version 2 a
 * day is a line of stops, and each stretch of it has at most one Transport. This conversion
 * keeps it on the stop it leaves from, as versions 2 and 3 did; arrive.ts then moves it to the
 * stop it arrives at (see Transport in types.ts). The conversion walks each day's line in display order and turns
 * each such event into the transport of a stretch, into a stop, or (when no stretch can take it)
 * into a plain event, and says what it did in plain words.
 */
import { endOf, isBackup, JOURNEY_MIN_KM, orderDay, stayOn, TRAVEL_MIN_KM } from './day.ts';
import { distanceKm } from './geo.ts';
import { compareKeys, isOrderKey, keyBetween } from './order.ts';
import { routeFits, tidyRoute } from './route.ts';
import { addDays } from './time.ts';
import { NO_BOOKING } from './types.ts';
import { arriveTransport } from './arrive.ts';
import { renameByPlace } from './rename.ts';
import type { Booking, Category, DateStr, DayPart, DayV3, EventRoute, Id, Minutes, Money, Place, Stay, Transport, TripEventV1, TripEventV2, TripFile, TripStateV1, TripStateV2, TripStateV3 } from './types.ts';

/** One thing the conversion did, for telling the person afterwards. */
export interface UpgradeNote {
  date: DateStr;
  /** The title of the old event it is about. */
  title: string;
  /**
   * 'transport': became the transport of a stretch. 'stop': a transit event that is really
   * something done at a place, now an ordinary stop. 'waypoint': a stop added so a ride has
   * somewhere to leave from or arrive. 'kept': left as a plain event because no stretch could
   * take it. 'named': a block that had a title of its own and is now called by its place
   * (see rename.ts).
   */
  what: 'transport' | 'stop' | 'waypoint' | 'kept' | 'named';
  /** A full sentence in plain words, e.g. 'Yamagata Shinkansen is now the transport from Tokyo Station to Zao Onsen.' */
  text: string;
}

export interface UpgradeReport {
  notes: UpgradeNote[];
}

/** The version-1 categories whose events were a way of getting somewhere. */
const LEG_CATEGORIES: ReadonlySet<string> = new Set(['transit', 'flight']);
/** Used for what is left of those events when the trip has no other category. */
const FALLBACK_CATEGORY: Category = { id: 'activity', name: 'Activity', paint: 'blue' };

const EVENT_KEYS: ReadonlySet<string> = new Set<keyof TripEventV2>([
  'id',
  'date',
  'pos',
  'partId',
  'start',
  'end',
  'estMin',
  'title',
  'titleLocal',
  'categoryId',
  'placeId',
  'onward',
  'backupOf',
  'cost',
  'booking',
  'url',
  'notes',
]);
const DAY_KEYS: ReadonlySet<string> = new Set<keyof DayV3>(['date', 'label', 'notes', 'onward']);

/** An event while it is being converted: the old fields, and room for a transport. */
type WorkEvent = TripEventV1 & { onward?: Transport };

interface Work {
  trip: TripStateV2['trip'];
  days: Record<DateStr, DayV3>;
  events: Record<Id, WorkEvent>;
  places: Record<Id, Place>;
  stays: Record<Id, Stay>;
}

interface Ctx {
  work: Work;
  fallback: Id;
  /** Every event id in the file or added since, so a new one never repeats one. */
  ids: Set<Id>;
  /** Old transit events whose destination is on the day's line now (a stop added there, or the next one already is). */
  arrived: Set<Id>;
}

/** A point of a day's line. `owner` is the event that holds its onward transport, or null for the day (the morning's stay). */
interface Point {
  owner: Id | null;
  place: Place;
  name: string;
  /** The night's stay: the end of the line, which has no stretch of its own. */
  last?: boolean;
}

/** A transport made from a ride, finished once the day's line is whole. */
interface Attachment {
  owner: Id | null;
  /** Name of the point it leaves from, as it was when attached. */
  fromName: string;
  title: string;
  transport: Transport;
  /** The ride's saved route when it is well-formed and for this day: kept if it fits the stretch. */
  route: EventRoute | null;
  hadRoute: boolean;
  adrift: boolean;
  /** Titles of the ride's backups, now plain events. */
  freed: string[];
  note: UpgradeNote;
  /** Set when this ride was joined to the transport another ride made: that transport's title before. */
  joinedTo?: string;
  /** True once a later ride has been joined to this one's transport. */
  joined: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isLeg(ev: WorkEvent): boolean {
  return LEG_CATEGORIES.has(ev.categoryId);
}

function hasSpot(place: Place | undefined | null): place is Place {
  return !!place && typeof place.lat === 'number' && typeof place.lng === 'number' && Number.isFinite(place.lat) && Number.isFinite(place.lng);
}

function located(work: Work, id: Id | null | undefined): Place | null {
  const place = id ? work.places[id] : undefined;
  return hasSpot(place) ? place : null;
}

function near(a: Place, b: Place): boolean {
  return distanceKm(a, b) < TRAVEL_MIN_KM;
}

function placeName(place: Place): string {
  return place.name || place.nameLocal || '';
}

function stayName(found: { stay: Stay; place: Place }): string {
  return found.stay.name || placeName(found.place) || 'the stay';
}

function stopName(place: Place, ev: Pick<TripEventV2, 'title'>): string {
  return placeName(place) || ev.title || 'an unnamed stop';
}

/** The ride as the subject of a sentence, and as its object. */
function subject(title: string): string {
  return title.trim() || 'A ride with no title';
}
function object(title: string): string {
  return title.trim() || 'a ride with no title';
}

function list(titles: string[]): string {
  const names = titles.map(object);
  return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`;
}

/** `line` added to `text` on a line of its own. */
function addLine(text: string, line: string): string {
  if (!line) return text;
  if (!text) return line;
  return text.endsWith('\n') ? text + line : `${text}\n${line}`;
}

function stayAt(ctx: Ctx, date: DateStr | null): { stay: Stay; place: Place } | null {
  if (date === null) return null;
  try {
    return stayOn(ctx.work as unknown as TripStateV2, date);
  } catch {
    return null; // a stay with a date that isn't one
  }
}

function dayBefore(date: DateStr): DateStr | null {
  try {
    return addDays(date, -1);
  } catch {
    return null;
  }
}

/** The day's main events in display order, each with the part it shows under. */
function mainsInOrder(ctx: Ctx, date: DateStr): { ev: WorkEvent; part: DayPart | null }[] {
  return orderDay(ctx.work as unknown as TripStateV2, date).flatMap((group) => group.items.map((it) => ({ ev: it.event as WorkEvent, part: group.part })));
}

/** The day's line as it stands: the morning's stay, the located main events in order, the night's stay. */
function lineOf(ctx: Ctx, date: DateStr, wake: Point | null, sleep: { stay: Stay; place: Place } | null): Point[] {
  const line: Point[] = wake ? [wake] : [];
  for (const { ev } of mainsInOrder(ctx, date)) {
    const place = located(ctx.work, ev.placeId);
    if (place) line.push({ owner: ev.id, place, name: stopName(place, ev) });
  }
  if (sleep) line.push({ owner: null, place: sleep.place, name: stayName(sleep), last: true });
  return line;
}

/** A leg event that is really something done at a place: it has one, no destination and no known length. */
function isErrand(ctx: Ctx, ev: WorkEvent): boolean {
  return !!located(ctx.work, ev.placeId) && !located(ctx.work, ev.toPlaceId) && endOf(ev) === null;
}

/** True when `pos` is a valid order key that no other event on the day uses. */
function keyIsFree(ctx: Ctx, date: DateStr, pos: string, except: Id): boolean {
  if (typeof pos !== 'string' || !isOrderKey(pos)) return false;
  return !Object.values(ctx.work.events).some((e) => e.date === date && e.id !== except && e.pos === pos);
}

/** A new key straight after `after` on the day, ahead of the next key in use there (`except`'s aside). */
function keyAfter(ctx: Ctx, date: DateStr, after: string, except?: Id): string {
  const lo = typeof after === 'string' && isOrderKey(after) ? after : null;
  let hi: string | null = null;
  for (const e of Object.values(ctx.work.events)) {
    if (e.date !== date || e.id === except || typeof e.pos !== 'string' || !isOrderKey(e.pos)) continue;
    if ((lo === null || e.pos > lo) && (hi === null || e.pos < hi)) hi = e.pos;
  }
  return keyBetween(lo, hi);
}

function freshId(ctx: Ctx, base: Id): Id {
  let id = base;
  for (let n = 2; ctx.ids.has(id); n++) id = `${base}-${n}`;
  ctx.ids.add(id);
  return id;
}

/** Adds a stop at `place` for a ride to leave from or arrive at. */
function addStop(ctx: Ctx, id: Id, ride: WorkEvent, place: Place, at: { pos: string; partId: Id | null; start: Minutes | null }): WorkEvent {
  const stop: WorkEvent = {
    id,
    date: ride.date,
    pos: at.pos,
    partId: at.partId,
    start: at.start,
    end: null,
    estMin: null,
    title: placeName(place) || ride.title,
    titleLocal: '',
    categoryId: ctx.fallback,
    placeId: place.id,
    toPlaceId: null,
    backupOf: null,
    cost: null,
    booking: { ...NO_BOOKING },
    url: '',
    notes: '',
  };
  ctx.work.events[id] = stop;
  return stop;
}

/** `notes` with what the ride carried that a transport has no field for, each on a line of its own. */
function withExtras(ctx: Ctx, notes: string, ride: WorkEvent): string {
  if (ride.titleLocal && ride.titleLocal !== ride.title) notes = addLine(notes, ride.titleLocal);
  const from = ride.placeId ? ctx.work.places[ride.placeId] : undefined;
  if (from && !hasSpot(from) && placeName(from)) notes = addLine(notes, `From: ${placeName(from)}`);
  const to = ride.toPlaceId ? ctx.work.places[ride.toPlaceId] : undefined;
  if (to && !hasSpot(to) && placeName(to)) notes = addLine(notes, `To: ${placeName(to)}`);
  if (ride.url && !notes.includes(ride.url)) notes = addLine(notes, ride.url);
  return notes;
}

/** "¥1,200 each" */
function moneyText(money: Money): string {
  let text: string;
  try {
    text = new Intl.NumberFormat('en', { style: 'currency', currency: money.currency }).format(money.amount);
  } catch {
    text = `${money.amount} ${money.currency}`;
  }
  return money.perPerson ? `${text} each` : text;
}

/** What was typed in a booking, as short phrases ("booked", "ref ABC123"). Empty when nothing was. */
function bookingText(booking: Booking): string[] {
  const out: string[] = [];
  if (booking.status === 'booked') out.push('booked');
  else if (booking.status === 'needed') out.push(booking.dueAt ? `to book by ${booking.dueAt}` : 'to book');
  else if (booking.status === 'opens') out.push(booking.dueAt ? `booking opens ${booking.dueAt}` : 'booking opens later');
  if (booking.ref) out.push(`ref ${booking.ref}`);
  if (typeof booking.party === 'number') out.push(`for ${booking.party}`);
  if (booking.note) out.push(booking.note);
  return out;
}

/** When a transport arrives, from its end or else its rough length. */
function arrivalOf(t: Transport): Minutes | null {
  if (t.start === null) return null;
  if (t.end !== null) return t.end;
  return t.estMin !== null ? t.start + t.estMin : null;
}

/**
 * Adds a ride to the transport the ride before it made for the same stretch ("Taxi, then
 * Shinkansen"). The first ride's start, cost and booking hold; the second's end, and its cost
 * and booking where the first has none, fill in; the rest of it goes into the notes as text.
 */
function joinRide(ctx: Ctx, t: Transport, firstTitle: string, ride: WorkEvent): void {
  const lead = ride.title.trim() ? `${ride.title.trim()}: ` : '';
  t.title = [t.title, ride.title].filter((part) => part.trim() !== '').join(', then ');
  const end = endOf(ride);
  if (t.start !== null && end !== null && end > t.start) t.end = end;

  let notes = t.notes;
  const left: string[] = [];
  if (ride.cost) {
    if (!t.cost) t.cost = ride.cost;
    else left.push(moneyText(ride.cost));
  }
  if (ride.booking && ride.booking.status !== 'none' && t.booking.status === 'none') {
    // Anything typed beside the first's 'none' stays readable.
    const before = bookingText(t.booking);
    if (before.length > 0) notes = addLine(notes, `${firstTitle.trim() ? `${firstTitle.trim()}: ` : ''}${before.join(', ')}`);
    t.booking = ride.booking;
  } else if (ride.booking) {
    left.push(...bookingText(ride.booking));
  }
  const own = typeof ride.notes === 'string' ? ride.notes : '';
  if (own) notes = addLine(notes, lead + own);
  if (left.length > 0) notes = addLine(notes, lead + left.join(', '));
  t.notes = withExtras(ctx, notes, ride);
  t.kind = 'own';
  t.route = null;
}

/** Gives the stretch leaving `owner` the ride as its transport (kind 'own' until the day's line is whole). */
function attach(ctx: Ctx, date: DateStr, ride: WorkEvent, owner: Id | null): Transport {
  const transport: Transport = {
    kind: 'own',
    title: ride.title,
    start: ride.start,
    end: ride.end,
    estMin: ride.estMin ?? null,
    route: null,
    cost: ride.cost ?? null,
    booking: ride.booking ?? { ...NO_BOOKING },
    notes: withExtras(ctx, typeof ride.notes === 'string' ? ride.notes : '', ride),
  };
  if (owner === null) {
    const day = (ctx.work.days[date] ??= { date, label: '', notes: '' });
    day.onward = transport;
  } else {
    ctx.work.events[owner]!.onward = transport;
  }
  return transport;
}

/** Takes the ride out of the events. Its backups become plain events; returns their titles. */
function removeRide(ctx: Ctx, ride: WorkEvent): string[] {
  const view = ctx.work as unknown as TripStateV2;
  const freed: string[] = [];
  for (const ev of Object.values(ctx.work.events)) {
    if (ev.id === ride.id || ev.backupOf !== ride.id) continue;
    // Only a real backup (same day) is shown under the ride; another day's event that points
    // at it is a main of its own day and keeps its category for that day's walk.
    if (isBackup(view, ev)) {
      if (isLeg(ev)) ev.categoryId = ctx.fallback;
      freed.push(ev.title);
    }
    ev.backupOf = null;
  }
  delete ctx.work.events[ride.id];
  return freed;
}

function transportText(a: Attachment, from: Point | undefined, to: Point | undefined): string {
  const fromName = from?.name ?? a.fromName;
  const stretch = to ? `the transport from ${fromName} to ${to.name}` : `the transport leaving ${fromName}`;
  let text: string;
  if (a.joinedTo !== undefined) {
    text = `${subject(a.title)} was joined to ${object(a.joinedTo)}: together they are ${stretch}.`;
    if (a.hadRoute) text += ' A saved route could not be kept, since the rides are now one transport.';
  } else {
    text = `${subject(a.title)} is now ${stretch}.`;
    if (a.adrift) text += ' It had no time or place of its own, so it was given the longest stretch of the day.';
    // A route lost by joining is told in the note of the join.
    if (a.hadRoute && !a.joined && a.transport.kind !== 'route') text += ' Its saved route could not be kept for this stretch.';
  }
  if (a.freed.length === 1) text += ` Its backup ${list(a.freed)} is now a plain event.`;
  else if (a.freed.length > 1) text += ` Its backups ${list(a.freed)} are now plain events.`;
  return text;
}

/** Converts the leg events of one day. Returns the notes for it, in the order things were met. */
function convertDay(ctx: Ctx, date: DateStr): UpgradeNote[] {
  const { work } = ctx;
  const wakeStay = stayAt(ctx, dayBefore(date));
  const sleep = stayAt(ctx, date);
  const wake: Point | null = wakeStay ? { owner: null, place: wakeStay.place, name: stayName(wakeStay) } : null;
  const showParts = work.trip.usesParts && work.trip.parts.length > 0;
  const notes: UpgradeNote[] = [];
  const attachments: Attachment[] = [];
  /** Leg events already dealt with (adrift ones too, which keep their category until the end). */
  const done = new Set<Id>();
  const adrift: WorkEvent[] = [];
  /**
   * Owners whose stretch has a transport: the attachment of the ride that made it, or the title
   * of one that came with the file. Null is the day (the morning's stay).
   */
  const covered = new Map<Id | null, Attachment | string>();
  const dayOnward = work.days[date]?.onward;
  if (isRecord(dayOnward)) covered.set(null, String(dayOnward.title ?? ''));
  for (const ev of Object.values(work.events)) if (ev.date === date && isRecord(ev.onward)) covered.set(ev.id, String(ev.onward.title ?? ''));
  /** Errands under "any time" that may go to a stop the day passes through (see below), with their notes. */
  const errands: { ev: WorkEvent; note: UpgradeNote }[] = [];
  /** Stops a ride's To was matched to: the ride arrives at them, so they stay where they are. */
  const arrivals = new Set<Id>();

  const keep = (ride: WorkEvent, why: string): void => {
    ride.categoryId = ctx.fallback;
    const dropped = ride.route != null ? ' Its saved route was not kept.' : '';
    notes.push({ date, title: ride.title, what: 'kept', text: `${subject(ride.title)} is kept as a plain event: ${why}.${dropped}` });
  };
  const give = (ride: WorkEvent, point: Point, route: EventRoute | null, isAdrift: boolean): Transport => {
    const transport = attach(ctx, date, ride, point.owner);
    const note: UpgradeNote = { date, title: ride.title, what: 'transport', text: '' };
    notes.push(note);
    const freed = removeRide(ctx, ride);
    const made: Attachment = { owner: point.owner, fromName: point.name, title: ride.title, transport, route, hadRoute: ride.route != null, adrift: isAdrift, freed, note, joined: false };
    attachments.push(made);
    covered.set(point.owner, made);
    return transport;
  };
  const join = (ride: WorkEvent, point: Point, head: Attachment): Transport => {
    const transport = head.transport;
    const joinedTo = transport.title;
    // The first ride's own route is lost the first time another ride joins it.
    const hadRoute = (!head.joined && head.hadRoute) || ride.route != null;
    joinRide(ctx, transport, head.title, ride);
    head.joined = true;
    const note: UpgradeNote = { date, title: ride.title, what: 'transport', text: '' };
    notes.push(note);
    const freed = removeRide(ctx, ride);
    attachments.push({ owner: point.owner, fromName: point.name, title: ride.title, transport, route: null, hadRoute, adrift: false, freed, note, joinedTo, joined: false });
    return transport;
  };

  // The walk. The order is read again after each ride, so it always matches what has been
  // added and taken away so far.
  for (;;) {
    const mains = mainsInOrder(ctx, date);
    const i = mains.findIndex((m) => isLeg(m.ev) && !done.has(m.ev.id));
    if (i < 0) break;
    const { ev: ride, part } = mains[i]!;
    done.add(ride.id);
    const from = located(work, ride.placeId);
    const to = located(work, ride.toPlaceId);

    // 1. Something done at a place ("Store luggage at Tokyo Station"): a stop like any other.
    if (from && !to && endOf(ride) === null) {
      ride.categoryId = ctx.fallback;
      const note: UpgradeNote = {
        date,
        title: ride.title,
        what: 'stop',
        text: `${subject(ride.title)} is now an ordinary stop at ${stopName(from, ride)}: it is something done there, not a way of getting somewhere.`,
      };
      notes.push(note);
      if (showParts && part === null && ride.start === null && ride.partId === null) errands.push({ ev: ride, note });
      continue;
    }

    // 2a. A ride with no time, no part of the day and no places has no spot in the day's order.
    if (!from && !to && ride.start === null && part === null && showParts) {
      adrift.push(ride);
      continue;
    }

    let point = wake;
    for (const m of mains.slice(0, i)) {
      const place = located(work, m.ev.placeId);
      if (place) point = { owner: m.ev.id, place, name: stopName(place, m.ev) };
    }

    // 2b. A From that isn't where the day already is: a stop there, in the ride's slot.
    let slot = ride.pos;
    let fromStop = false;
    if (from && (!point || !near(point.place, from))) {
      const pos = keyIsFree(ctx, date, ride.pos, ride.id) ? ride.pos : keyAfter(ctx, date, ride.pos);
      const stop = addStop(ctx, freshId(ctx, `${ride.id}-from`), ride, from, { pos, partId: ride.partId, start: ride.start });
      slot = pos;
      fromStop = true;
      point = { owner: stop.id, place: from, name: stopName(from, stop) };
      notes.push({ date, title: ride.title, what: 'waypoint', text: `${stopName(from, stop)} was added as a stop so that ${object(ride.title)} has somewhere to leave from.` });
    }

    // 2c–2e. Attach to the point the day has got to. A ride that finds the stretch already given
    // a transport by another ride in this conversion is joined to it: nothing lies between the
    // two, or that would have been the point. One that finds a transport that came with the
    // file, or no point at all, is kept as a plain event.
    let carried: Transport | null = null;
    if (!point) {
      keep(ride, 'nothing on the map comes before it that day, so it has nowhere to leave from');
    } else {
      const cover = covered.get(point.owner);
      if (typeof cover === 'string') {
        const other = cover.trim();
        keep(ride, `the stretch leaving ${point.name} already has ${other ? `${other} as its transport` : 'a transport'}`);
      } else if (cover) {
        carried = join(ride, point, cover);
      } else {
        const route = tidyRoute(ride.route);
        carried = give(ride, point, route && route.date === date ? route : null, false);
      }
    }

    // 2f. A To that the next stop isn't at: a stop there, straight after the ride's slot.
    if (to) {
      let next: Place | null = null;
      let nextId: Id | null = null;
      for (const m of mains.slice(i + 1)) {
        if (isLeg(m.ev) && !done.has(m.ev.id) && !isErrand(ctx, m.ev)) continue; // a ride, about to go
        const place = located(work, m.ev.placeId);
        if (place) {
          next = place;
          nextId = m.ev.id;
          break;
        }
      }
      next ??= sleep?.place ?? null;
      ctx.arrived.add(ride.id);
      if (next && near(next, to)) {
        if (nextId !== null) arrivals.add(nextId);
      } else {
        const ownSlot = carried !== null && !fromStop && keyIsFree(ctx, date, ride.pos, ride.id);
        const arrive = carried ? arrivalOf(carried) : endOf(ride);
        const stop = addStop(ctx, freshId(ctx, `${ride.id}-to`), ride, to, {
          pos: ownSlot ? ride.pos : keyAfter(ctx, date, slot),
          start: arrive !== null && Number.isInteger(arrive) && arrive >= 0 && arrive < 1440 ? arrive : null,
          partId: part ? part.id : ride.partId,
        });
        notes.push({ date, title: ride.title, what: 'waypoint', text: `${stopName(to, stop)} was added as a stop so that ${object(ride.title)} has somewhere to arrive.` });
      }
    }
  }

  // An errand under "any time" at a place the day passes through anyway ("Store luggage at
  // Tokyo Station" on a day that changes trains there) is done there: it goes straight after
  // the first stop at that place, and takes over that stop's transport, so the day still
  // leaves from there after it. Errands at the same stop line up after it in their order.
  // An errand that a ride arrives at or leaves from stays where it is, with its stretch.
  const movable = new Set(errands.map((e) => e.ev.id));
  /** For a stop errands went after: the last of them. */
  const tail = new Map<Id, Id>();
  for (const { ev: errand, note } of errands) {
    const place = located(work, errand.placeId);
    if (!place || errand.onward || arrivals.has(errand.id)) continue;
    let firstName = '';
    const first = mainsInOrder(ctx, date).find((m) => {
      const at = movable.has(m.ev.id) ? null : located(work, m.ev.placeId);
      if (!at || !near(at, place)) return false;
      firstName = m.ev.title.trim() || stopName(at, m.ev);
      return true;
    });
    if (!first) continue;
    const anchorId = tail.get(first.ev.id) ?? first.ev.id;
    const anchor = work.events[anchorId]!;
    const group = orderDay(work as unknown as TripStateV2, date).find((g) => g.items.some((it) => it.event.id === anchorId));
    if (!group) continue;
    // The key that shows it right after the anchor, wherever the clock puts the timed events around it.
    const items = group.items.filter((it) => it.event.id !== errand.id);
    const keys = items.map((it) => it.event.pos).sort(compareKeys);
    const lo = keys[items.findIndex((it) => it.event.id === anchorId)];
    if (typeof lo !== 'string' || !isOrderKey(lo)) continue;
    errand.pos = keyAfter(ctx, date, lo, errand.id);
    errand.partId = group.part?.id ?? null;
    if (anchor.onward) {
      errand.onward = anchor.onward;
      delete anchor.onward;
      const cover = covered.get(anchorId);
      covered.delete(anchorId);
      if (cover !== undefined) covered.set(errand.id, cover);
      for (const a of attachments) if (a.owner === anchorId) a.owner = errand.id;
    }
    tail.set(first.ev.id, errand.id);
    note.text = `${subject(errand.title)} is now an ordinary stop at ${stopName(place, errand)}, placed after ${firstName} where the day passes through.`;
  }

  // 3. Rides with no spot in the order: each takes the longest free stretch that is a journey.
  for (const ride of adrift) {
    const line = lineOf(ctx, date, wake, sleep);
    let best = -1;
    let bestKm = 0;
    for (let k = 0; k + 1 < line.length; k++) {
      const here = line[k]!;
      if (here.last || covered.has(here.owner)) continue;
      const km = distanceKm(here.place, line[k + 1]!.place);
      if (km >= JOURNEY_MIN_KM && (best < 0 || km > bestKm)) {
        best = k;
        bestKm = km;
      }
    }
    if (best < 0) keep(ride, `it has no time or place, and no stretch of the day that is still free is ${JOURNEY_MIN_KM} km or longer`);
    else give(ride, line[best]!, null, true);
  }

  // The line is whole: a saved route is kept where it fits its stretch, and the notes can name both ends.
  const line = lineOf(ctx, date, wake, sleep);
  for (const a of attachments) {
    const k = line.findIndex((p) => !p.last && p.owner === a.owner);
    const here = k >= 0 ? line[k] : undefined;
    const next = k >= 0 ? line[k + 1] : undefined;
    if (a.joinedTo === undefined && !a.joined && a.route && here && next && routeFits(a.route, here.place, next.place)) {
      a.transport.kind = 'route';
      a.transport.route = a.route;
    }
    a.note.text = transportText(a, here, next);
  }
  return notes;
}

/** When a day can't be converted (data too odd to walk), its rides stay as plain events. */
function keepDay(ctx: Ctx, date: DateStr): UpgradeNote[] {
  const notes: UpgradeNote[] = [];
  const { events } = ctx.work;
  for (const ev of Object.values(events)) {
    if (ev.date !== date || !isLeg(ev)) continue;
    const main = ev.backupOf ? events[ev.backupOf] : undefined;
    if (main && main.id !== ev.id && main.date === ev.date && !main.backupOf) continue; // a backup
    ev.categoryId = ctx.fallback;
    notes.push({ date, title: ev.title, what: 'kept', text: `${subject(ev.title)} is kept as a plain event: this day could not be converted.` });
  }
  return notes;
}

/** Brings a version-1 trip to the current model. Never throws on odd data; never loses anything the person typed. */
export function upgradeState(old: TripStateV1): { state: TripStateV2; report: UpgradeReport } {
  const source = structuredClone(old) as unknown as Work;
  const work: Work = {
    trip: source.trip,
    days: isRecord(source.days) ? source.days : {},
    events: {},
    places: isRecord(source.places) ? source.places : {},
    stays: isRecord(source.stays) ? source.stays : {},
  };
  for (const [id, ev] of Object.entries(isRecord(source.events) ? source.events : {})) if (isRecord(ev)) work.events[id] = ev;

  const categories = (Array.isArray(work.trip.categories) ? work.trip.categories : []).filter((c) => isRecord(c) && !LEG_CATEGORIES.has(c.id));
  if (categories.length === 0) categories.push({ ...FALLBACK_CATEGORY });
  const ctx: Ctx = { work, fallback: categories[0]!.id, ids: new Set(Object.keys(work.events)), arrived: new Set() };
  const wasLeg = new Set(Object.values(work.events).filter(isLeg).map((ev) => ev.id));

  const notes: UpgradeNote[] = [];
  const dates = [...new Set(Object.values(work.events).map((ev) => ev.date))].sort();
  for (const date of dates) {
    if (!Object.values(work.events).some((ev) => ev.date === date && isLeg(ev))) continue;
    const before = { events: structuredClone(work.events), days: structuredClone(work.days), ids: new Set(ctx.ids), arrived: new Set(ctx.arrived) };
    try {
      notes.push(...convertDay(ctx, date));
    } catch {
      work.events = before.events;
      work.days = before.days;
      ctx.ids = before.ids;
      ctx.arrived = before.arrived;
      notes.push(...keepDay(ctx, date));
    }
  }

  // 4. What is left of the old categories, and the old fields.
  const events: Record<Id, TripEventV2> = {};
  for (const [id, ev] of Object.entries(work.events)) {
    if (isLeg(ev)) ev.categoryId = ctx.fallback;
    // A destination that didn't make it onto the line stays readable in the notes.
    const to = ev.toPlaceId ? work.places[ev.toPlaceId] : undefined;
    if (wasLeg.has(id) && !ctx.arrived.has(id) && to && placeName(to)) ev.notes = addLine(typeof ev.notes === 'string' ? ev.notes : '', `To: ${placeName(to)}`);
    const loose = ev as unknown as Record<string, unknown>;
    for (const key of Object.keys(loose)) if (!EVENT_KEYS.has(key)) delete loose[key];
    events[id] = ev as unknown as TripEventV2;
  }
  for (const day of Object.values(work.days)) {
    if (!isRecord(day)) continue;
    const loose = day as Record<string, unknown>;
    for (const key of Object.keys(loose)) if (!DAY_KEYS.has(key)) delete loose[key];
  }

  const state: TripStateV2 = { trip: { ...work.trip, categories }, days: work.days, events, places: work.places, stays: work.stays };
  return { state, report: { notes } };
}

/** The shape check for a saved trip of any version (the fields everything else relies on). */
function looksLikeTripFile(value: unknown): value is { version: 1 | 2 | 3 | 4; state: Record<string, unknown> } {
  if (!isRecord(value) || (value.version !== 1 && value.version !== 2 && value.version !== 3 && value.version !== 4) || !isRecord(value.state)) return false;
  const { trip, events, places, stays, days } = value.state;
  return (
    isRecord(trip) &&
    typeof trip.id === 'string' &&
    typeof trip.startDate === 'string' &&
    Array.isArray(trip.parts) &&
    Array.isArray(trip.categories) &&
    isRecord(events) &&
    isRecord(places) &&
    isRecord(stays) &&
    isRecord(days)
  );
}

/**
 * Reads a parsed trip file of any version and brings it to the current one. Null when it isn't
 * a trip file. `report` is null when nothing needed telling: the file was already current
 * (returned as it is), or bringing it up to date changed nothing a person would notice.
 */
export function readTripFile(value: unknown): { file: TripFile; report: UpgradeReport | null } | null {
  if (!looksLikeTripFile(value)) return null;
  if (value.version === 4) return { file: value as unknown as TripFile, report: null };
  try {
    const notes: UpgradeNote[] = [];
    let v3 = value.state as unknown as TripStateV3;
    if (value.version !== 3) {
      let v2 = value.state as unknown as TripStateV2;
      if (value.version === 1) {
        const first = upgradeState(value.state as unknown as TripStateV1);
        v2 = first.state;
        notes.push(...first.report.notes);
      }
      const second = renameByPlace(v2);
      v3 = second.state;
      notes.push(...second.notes);
    }
    // One list by day, whichever step a note came from (the sort keeps each day's own order).
    notes.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    // Moving each transport to the stop it arrives at changes nothing a person would notice.
    return { file: { version: 4, state: arriveTransport(v3) }, report: notes.length > 0 ? { notes } : null };
  } catch {
    return null;
  }
}
