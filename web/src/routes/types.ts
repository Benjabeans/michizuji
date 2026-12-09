/**
 * Finding a public-transport route between two places. Each source of routes is a
 * `RouteProvider`; the finder in the event panel talks to whichever one is chosen and never
 * to a service directly.
 */
import { daysBetween, epochMsToZoned, zonedToEpochMs } from '@shared';
import type { DateStr, Minutes, Money, RouteLeg } from '@shared';

/** The kinds of ride a search may use. 'rail' covers ordinary and high-speed trains. */
export type RideKind = 'rail' | 'subway' | 'tram' | 'bus' | 'ferry';

/** Every kind of ride, in the order they are listed. */
export const RIDE_KINDS: readonly RideKind[] = ['rail', 'subway', 'tram', 'bus', 'ferry'];

/** What the person wants of a route beyond its two ends and its time. Everything left out means "as the service likes". */
export interface RouteWishes {
  /** Stations it must pass through, in order, at most two: ids from the station search. */
  via?: string[];
  /** Kinds of ride allowed. Left out, or all five, means any. */
  rides?: RideKind[];
  /** The most changes from one vehicle to another. */
  maxChanges?: number;
  /** The longest walk to or from a station, in minutes. */
  walkMin?: number;
  /** Only on foot: the walk the whole way, however long (up to three hours). */
  onFoot?: boolean;
}

export interface RouteQuery {
  from: { lat: number; lng: number };
  to: { lat: number; lng: number };
  /** The event's day, and the time on it, in the trip's zone. */
  date: DateStr;
  time: Minutes;
  /** True to arrive by `time`, false to leave at it. */
  arriveBy: boolean;
  /** IANA zone of the trip. */
  tz: string;
  /** How the search should be steered, if at all. */
  wishes?: RouteWishes;
}

/** A stop on a ride, with when the vehicle is there. Minutes count from midnight of the query's day, like a leg's. */
export interface StopTime {
  name: string;
  stopId: string;
  lat: number;
  lng: number;
  arrive: Minutes | null;
  depart: Minutes | null;
}

/** What the timetable says about one leg beyond what is saved with a route. Not part of a trip. */
export interface LegDetail {
  /** The vehicle's run, for asking about the whole train. Empty for a walk, or when the source names none. */
  tripId: string;
  from: StopTime;
  to: StopTime;
  /** Stops passed between the two, in order. */
  between: StopTime[];
  /** Length on foot in metres, for a walk; null otherwise or when unknown. */
  meters: number | null;
}

/** One way of getting there. */
export interface RouteOption {
  id: string;
  /** Minutes after midnight on the query's day. A start of 1440 or more leaves the next day. */
  start: Minutes;
  end: Minutes;
  /** Changes from one vehicle to another. */
  transfers: number;
  /** Walks and rides in order, each with its path (see RouteLeg). */
  legs: RouteLeg[];
  /** The whole fare for one adult, when the source knows it. */
  fare: Money | null;
  /** The timetable behind each leg, same length and order as `legs`, when the source gives it. */
  detail?: LegDetail[];
}

export type RouteProviderId = 'transitous' | 'navitime';

export interface RouteProvider {
  id: RouteProviderId;
  /** As shown in the finder. */
  name: string;
  /** The credit line under the results. */
  credit: { text: string; href: string };
  /**
   * False when the source's terms don't allow keeping what it returns. Choosing an option
   * then fills in the event's times and fare, and the path shows only while the list is open.
   */
  keepsRoute: boolean;
  /** Options in no particular order; the finder sorts them. Throws a RouteError when it can't answer. */
  find(query: RouteQuery, signal?: AbortSignal): Promise<RouteOption[]>;
}

/** Why a search failed, so the finder can say what to do about it. */
export type RouteFailure =
  /** The request never got an answer (offline, blocked, timed out). */
  | 'network'
  /** The key was refused. */
  | 'key'
  /** Too many requests, or the plan's allowance is used up. */
  | 'limit'
  /** The service answered with an error, or with something that can't be read. */
  | 'service';

export class RouteError extends Error {
  readonly kind: RouteFailure;
  constructor(kind: RouteFailure, message: string) {
    super(message);
    this.name = 'RouteError';
    this.kind = kind;
  }
}

/** How late a day's travel is looked for: 06:00 the morning after (transport.ts in shared, which keeps saved transport to it). */
export { NIGHT_END } from '@shared';

/** The instant a query asks about, as epoch milliseconds. */
export function queryInstant(query: Pick<RouteQuery, 'date' | 'time' | 'tz'>): number {
  return zonedToEpochMs(query.date, query.time, query.tz);
}

/** An instant as minutes after midnight on `date` in `tz`; past 1440 on later days, below 0 on earlier ones. */
export function minutesOnDay(ms: number, date: DateStr, tz: string): number {
  const at = epochMsToZoned(ms, tz);
  return at.minutes + 1440 * daysBetween(date, at.date);
}
