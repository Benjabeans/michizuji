/**
 * The trip data model (docs/plan.md §5). Everything here is plain JSON, so a whole trip can be
 * saved to a file, kept in localStorage, and later sent over the wire unchanged.
 */

/** A calendar date in the trip's time zone, 'YYYY-MM-DD'. */
export type DateStr = string;

/**
 * Minutes after local midnight on the event's day. A start is 0–1439. An end may run past 1440
 * when the event crosses midnight (01:30 the next morning is 1530).
 */
export type Minutes = number;

export type Id = string;

/** The categorical paints of the style guide (§2), in its order. */
export const PAINTS = [
  'blue',
  'green',
  'magenta',
  'ochre',
  'teal',
  'rust',
  'violet',
  'olive',
  'cerulean',
  'rose',
] as const;
export type Paint = (typeof PAINTS)[number];

/** A heading inside a day ("Morning", "Sunset"). Parts are set per trip and sorted by `from`. */
export interface DayPart {
  id: Id;
  name: string;
  /** When the part starts. An event with a fixed start falls under the last part that has begun. */
  from: Minutes;
}

export interface Category {
  id: Id;
  name: string;
  paint: Paint;
}

export interface Trip {
  id: Id;
  name: string;
  /** IANA zone the trip's wall times are in, e.g. 'Asia/Tokyo'. */
  tz: string;
  startDate: DateStr;
  endDate: DateStr;
  /** ISO 4217 code used when an amount has no currency of its own. */
  currency: string;
  /** False shows each day as one plain list, without part headings. */
  usesParts: boolean;
  parts: DayPart[];
  categories: Category[];
}

export interface Day {
  date: DateStr;
  /** Route or city for the day ("Kyoto → Osaka"). */
  label: string;
  notes: string;
  /**
   * How the day gets from its last stop to the stay it ends in, once decided: the one stretch
   * with no stop to arrive at (see Transport). With no stay to end in, it is how the day
   * leaves the plan (the flight home).
   */
  outbound?: Transport;
}

export interface Place {
  id: Id;
  name: string;
  /** The name in local script, when it differs ("函館朝市"). Empty when there is none. */
  nameLocal: string;
  /** Null until the place has been found or pinned. */
  lat: number | null;
  lng: number | null;
  address: string;
  url: string;
  notes: string;
  /** How the coordinates were set. 'none' while lat/lng are null. */
  located: 'none' | 'search' | 'link' | 'manual';
}

export interface Money {
  amount: number;
  currency: string;
  /** True when the amount is for each traveller. */
  perPerson: boolean;
}

export type BookingStatus = 'none' | 'needed' | 'opens' | 'booked';

export interface Booking {
  status: BookingStatus;
  /** ISO instant: when booking opens (status 'opens') or must be done by (status 'needed'). */
  dueAt: string | null;
  /** Confirmation number or code. */
  ref: string;
  party: number | null;
  note: string;
}

/** How one leg of a public-transport route is travelled. */
export const ROUTE_MODES = ['walk', 'rail', 'fast-rail', 'subway', 'tram', 'bus', 'ferry', 'air', 'other'] as const;
export type RouteMode = (typeof ROUTE_MODES)[number];

/** One ride or walk of a route. */
export interface RouteLeg {
  mode: RouteMode;
  /** The line or train ("JR Yamanote Line", "つばさ133号"). Empty for a walk, and when the timetable names none. */
  line: string;
  /** The line's short code, when it has one ("JY"). */
  code: string;
  /** Where the train is headed, as its sign says. */
  toward: string;
  operator: string;
  /** The stop it leaves from and the stop it reaches. Empty where the leg ends at the place itself. */
  from: string;
  to: string;
  /** Minutes after midnight on the route's day, like an event's times. Both may pass 1440. */
  start: Minutes;
  end: Minutes;
  /** Stops passed on the way, the two ends not counted. */
  stops: number;
  /** The line's own colour as '#rrggbb', when the timetable gives one. */
  color: string | null;
  /** The way it goes: [lat, lng] points as an encoded polyline at five decimals (see route.ts). */
  path: string;
}

/** Who a saved route came from, for the credit shown with it. */
export type RouteSource = 'transitous';

/** A public-transport route picked for a stretch, kept with its path so the map can draw it. */
export interface EventRoute {
  source: RouteSource;
  /** The day it was found for. */
  date: DateStr;
  /** The two spots it was found between, to tell when a place has moved since. */
  from: { lat: number; lng: number };
  to: { lat: number; lng: number };
  legs: RouteLeg[];
}

/**
 * Transport: how the plan gets from one stop to the next (docs/plan.md §9). A day is a line of
 * stops, from the stay it wakes up in to the stay it ends in, and each stretch between two of
 * them has at most one of these. It belongs to the stop it arrives at (`TripEvent.inbound`):
 * it is how the day gets there, and it goes where that stop goes. The last stretch, to the
 * night's stay, has no stop to arrive at and belongs to the day (`Day.outbound`). Where a
 * stretch comes from is never stored, it is whatever stop comes before.
 *
 * A stretch with none is filled in on screen with the fastest route found, which is not part
 * of the trip.
 */
export interface Transport {
  /**
   * 'route': picked from the timetable, with its legs kept in `route`.
   * 'own': typed by hand (a taxi, a flight, a train booked elsewhere); `route` is null.
   */
  kind: 'route' | 'own';
  /** What it is, in the person's words ("Taxi", "Yamagata Shinkansen"). May be empty for a route, which is named by its lines. */
  title: string;
  /**
   * When it leaves and arrives, on the day of the stop it arrives at. Null when it has no clock
   * times. Unlike an event's, a start may be in the small hours after the day (1440 or more, up
   * to `NIGHT_END` in transport.ts): the way back after a stop that runs past midnight.
   */
  start: Minutes | null;
  /** Only meaningful with a start. May exceed 1440 (see Minutes). */
  end: Minutes | null;
  /** Rough length in minutes, for one without an end. */
  estMin: number | null;
  route: EventRoute | null;
  cost: Money | null;
  booking: Booking;
  notes: string;
}

export interface TripEvent {
  id: Id;
  date: DateStr;
  /** Order key within the day. Compare as plain strings; see order.ts. */
  pos: string;
  /** The part an event without a fixed start sits under. Null means "any time". */
  partId: Id | null;
  /** Null when the event has no fixed time. */
  start: Minutes | null;
  /** Only meaningful with a start. May exceed 1440 (see Minutes). */
  end: Minutes | null;
  /** Rough length in minutes, for events without an end. */
  estMin: number | null;
  /**
   * Set on an event whose start is a guide and not an appointment: it is drawn at its time, but
   * it can still be put anywhere in the day's order, and it gives the time up (keeping how long
   * it takes) when it is put where the time no longer fits. Left out when the start is fixed,
   * and always when there is no start: an event with no clock time is flexible as it is.
   */
  flexible?: true;
  /**
   * A few words of the person's own ("Lunch", "Store luggage"). Often empty: a block is called
   * by its place, and these words are its title only while it has no place (see face.ts).
   */
  title: string;
  /** Null for a block with no category. */
  categoryId: Id | null;
  placeId: Id | null;
  /**
   * How the day gets to this stop from the one before (or from the stay it wakes up in), once
   * decided (see Transport). Left out when it isn't.
   */
  inbound?: Transport;
  /** Set on a backup: the event it would replace. */
  backupOf: Id | null;
  cost: Money | null;
  booking: Booking;
  url: string;
  notes: string;
}

/** Lodging. Drawn as a band across its nights, not as a block in a day. */
export interface Stay {
  id: Id;
  name: string;
  placeId: Id | null;
  /** The first night. */
  checkIn: DateStr;
  nights: number;
  /** Per night. */
  cost: Money | null;
  url: string;
  notes: string;
}

export interface TripState {
  trip: Trip;
  /** Only days that carry a label or notes need an entry; the trip's dates define which days exist. */
  days: Record<DateStr, Day>;
  events: Record<Id, TripEvent>;
  /** A place no event or stay points at is a candidate ("Not placed yet"). */
  places: Record<Id, Place>;
  stays: Record<Id, Stay>;
}

/** What a saved trip file holds. */
export interface TripFile {
  version: 4;
  state: TripState;
}

/**
 * The model before transport belonged to the stop it arrives at (file version 3). A stretch's
 * transport was kept on the stop it leaves from (`onward`), and the day held the one out of
 * the morning's stay. Files of this version are still read; see arrive.ts.
 */
export interface TripEventV3 extends Omit<TripEvent, 'inbound'> {
  /** How the day gets from this stop to the next. */
  onward?: Transport;
}

export interface DayV3 extends Omit<Day, 'outbound'> {
  /** How the day gets from the stay it wakes up in to its first stop. */
  onward?: Transport;
}

export interface TripStateV3 extends Omit<TripState, 'events' | 'days'> {
  days: Record<DateStr, DayV3>;
  events: Record<Id, TripEventV3>;
}

export interface TripFileV3 {
  version: 3;
  state: TripStateV3;
}

/**
 * The model before a block was called by its place (file version 2). Every event had a title
 * of its own, which most of the time repeated its place's name, a title in local script, and
 * always a category. Files of this version are still read; see rename.ts.
 */
export interface TripEventV2 extends Omit<TripEventV3, 'categoryId'> {
  /** Title in local script, when it differs. */
  titleLocal: string;
  categoryId: Id;
}

export interface TripStateV2 extends Omit<TripStateV3, 'events'> {
  events: Record<Id, TripEventV2>;
}

export interface TripFileV2 {
  version: 2;
  state: TripStateV2;
}

/**
 * The model before transport became its own thing (file version 1). Getting somewhere was an
 * event in the 'transit' or 'flight' category, with a From (`placeId`), an optional To and an
 * optional saved route. Files of this version are still read; see upgrade.ts.
 */
export interface TripEventV1 extends Omit<TripEventV2, 'onward'> {
  /** Destination of a transit leg. */
  toPlaceId: Id | null;
  /** The route picked for a transit leg. Left out when there is none. */
  route?: EventRoute | null;
}

export interface TripStateV1 extends Omit<TripStateV2, 'events' | 'days'> {
  days: Record<DateStr, Omit<DayV3, 'onward'>>;
  events: Record<Id, TripEventV1>;
}

export interface TripFileV1 {
  version: 1;
  state: TripStateV1;
}

export const NO_BOOKING: Booking = { status: 'none', dueAt: null, ref: '', party: null, note: '' };

export const DEFAULT_PARTS: DayPart[] = [
  { id: 'morning', name: 'Morning', from: 6 * 60 },
  { id: 'midday', name: 'Midday', from: 11 * 60 },
  { id: 'afternoon', name: 'Afternoon', from: 14 * 60 },
  { id: 'evening', name: 'Evening', from: 17 * 60 },
  { id: 'night', name: 'Night', from: 21 * 60 },
];

export const DEFAULT_CATEGORIES: Category[] = [
  { id: 'activity', name: 'Activity', paint: 'blue' },
  { id: 'meal', name: 'Meal', paint: 'rust' },
];
