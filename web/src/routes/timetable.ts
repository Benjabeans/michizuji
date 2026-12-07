/**
 * Looking things up in the timetables directly, rather than asking for a way from one place to
 * another: which stations go by a name, which trains run straight from one station to another,
 * and every stop of one train's run. It asks the same service as the route finder
 * (transitous.ts), on the same terms.
 *
 * A station search sends what was typed and, when given, a position to rank answers near.
 * A train search sends the two stations (as ids or positions) and the time. A run is asked
 * for by the service's own id for it. Nothing else.
 *
 * The service gathers many operators' timetables, and each lists its own stops: one station
 * comes back once per operator, a few metres apart, and an operator's stop id only reaches
 * that operator's trains. So the station search folds those into one Station, and a train
 * search given a position (rather than one id) takes in every operator's stops around it.
 */
import { distanceKm } from '@shared';
import type { DateStr, Minutes, RouteLeg } from '@shared';
import { TRANSITOUS_BASE, askTransitous, instantParam, parseLeg, parseLegDetail, placeParam, rideKindOf, tidyName } from './transitous.ts';
import type { AnswerDay, FetchLike } from './transitous.ts';
import { RIDE_KINDS, RouteError, queryInstant } from './types.ts';
import type { LegDetail, RideKind, StopTime } from './types.ts';

export interface Station {
  id: string;
  /** every id the service has for this station (one per operator's feed) */
  ids: string[];
  name: string;
  lat: number;
  lng: number;
  rides: RideKind[];
  /** a line to tell two of the same name apart, e.g. the area or the lines, '' if none */
  hint: string;
}

export interface Train {
  leg: RouteLeg;
  detail: LegDetail;
}

/**
 * One end of a train search. With `stopId`, that one operator's stop and its platforms: only
 * that operator's trains. Without, every operator's stops within a few minutes' walk of the
 * position.
 */
export interface StopRef {
  stopId?: string;
  lat: number;
  lng: number;
}

export interface TrainQuery {
  from: StopRef;
  to: StopRef;
  date: DateStr;
  time: Minutes;
  arriveBy: boolean;
  tz: string;
}

export interface Timetable {
  /** Stations matching what was typed, nearest `near` first. */
  stations(text: string, near: { lat: number; lng: number } | null, signal?: AbortSignal): Promise<Station[]>;
  /** Direct rides from one station to another around a time on a day: no changes, each one train. Sorted by departure. */
  trainsBetween(q: TrainQuery, signal?: AbortSignal): Promise<Train[]>;
  /** Every stop of one vehicle's run. Null when the service doesn't know the run any more. */
  trainRun(tripId: string, q: { date: DateStr; tz: string }, signal?: AbortSignal): Promise<{ leg: RouteLeg; stops: StopTime[] } | null>;
}

/** How many stations a search shows. */
export const MAX_STATIONS = 8;
/** The service names each station once per operator, so more are asked for than are shown. */
const STATIONS_ASKED = 20;
/** Entries of the same name closer than this are one station. Different stations of one name are kilometres apart. */
const SAME_STATION_KM = 0.3;
/**
 * A station given by its position is every stop within this many metres of it. The service
 * then takes each stop's walk as the straight line at walking pace; its street routing can't
 * reach many of Tokyo's underground platforms, so a walk limit would find nothing there.
 */
const STATION_RADIUS_M = 300;
/** Trains one search asks for. The service looks further ahead (or back) until it has this many. */
const TRAINS_ASKED = 8;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const str = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/**
 * A name as compared, not shown: "TOKYO", "Tokyo" and "Tōkyō" are one name, as are
 * "Keisei-Ueno" and "KEISEI UENO". Only Latin accents are dropped; kana keep their marks.
 */
function nameKey(name: string): string {
  return tidyName(name)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[\s\-\u2010\u2011\u2013\u2014\u30fb]+/g, ' ')
    .trim();
}

export function stationsUrl(text: string, near: { lat: number; lng: number } | null, base: string = TRANSITOUS_BASE): string {
  const params = new URLSearchParams({ text: text.trim(), language: 'en', type: 'STOP', numResults: String(STATIONS_ASKED) });
  // Ranks stops near the trip above namesakes elsewhere; the order shown is by distance anyway.
  if (near) params.set('place', placeParam(near));
  return `${base}/api/v1/geocode?${params.toString()}`;
}

interface Area {
  name: string;
  level: number;
  home: boolean;
}

/**
 * Where a stop is, in a few words: its neighbourhood or ward, its town, its prefecture
 * ("Kaminarimon, Taito, Tokyo"), leaving out any that merely repeat the stop's own name.
 * The finest levels (city blocks) say nothing to a visitor and are skipped.
 */
function hintOf(areas: unknown, own: string): string {
  if (!Array.isArray(areas)) return '';
  const list: Area[] = areas
    .filter(isRecord)
    .map((a) => ({ name: tidyName(str(a.name)), level: num(a.adminLevel) ?? 0, home: a.default === true }))
    .filter((a) => a.name !== '');
  const local = list.filter((a) => a.level >= 8 && a.level <= 9).sort((a, b) => b.level - a.level)[0];
  const town = list.find((a) => a.home) ?? [...list].sort((a, b) => Math.abs(a.level - 7) - Math.abs(b.level - 7))[0];
  const region = list.find((a) => a.level === 4);
  const keys = new Set([nameKey(own)]);
  const words: string[] = [];
  for (const area of [local, town, region]) {
    if (!area || keys.has(nameKey(area.name))) continue;
    keys.add(nameKey(area.name));
    words.push(area.name);
  }
  return words.join(', ');
}

interface Match {
  id: string;
  name: string;
  key: string;
  lat: number;
  lng: number;
  rides: RideKind[];
  hint: string;
  importance: number;
}

function readMatch(value: unknown): Match | null {
  if (!isRecord(value) || (value.type !== undefined && value.type !== 'STOP')) return null;
  const id = str(value.id);
  const name = tidyName(str(value.name));
  const lat = num(value.lat);
  const lng = num(value.lon);
  if (!id || !name || lat === null || lng === null || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  const modes = Array.isArray(value.modes) ? value.modes.map(str) : [];
  const rides = RIDE_KINDS.filter((kind) => modes.some((mode) => rideKindOf(mode) === kind));
  return { id, name, key: nameKey(name), lat, lng, rides, hint: hintOf(value.areas, name), importance: num(value.importance) ?? 0 };
}

/** One station from its operators' entries. The busiest entry (the service's "importance") gives the id, name and place. */
function stationOf(members: readonly Match[]): Station {
  const main = members.reduce((best, m) => (m.importance > best.importance ? m : best));
  return {
    id: main.id,
    ids: [main.id, ...members.map((m) => m.id).filter((id) => id !== main.id)],
    name: main.name,
    lat: main.lat,
    lng: main.lng,
    rides: RIDE_KINDS.filter((kind) => members.some((m) => m.rides.includes(kind))),
    hint: main.hint || (members.find((m) => m.hint !== '')?.hint ?? ''),
  };
}

/**
 * Reads a station search. Entries of one name within a few hundred metres are folded into one
 * station; the rest keep the service's order, or go nearest `near` first when given. At most
 * MAX_STATIONS. Null for an answer that isn't a list of matches.
 */
export function parseStations(json: unknown, near: { lat: number; lng: number } | null): Station[] | null {
  if (!Array.isArray(json)) return null;
  const groups: Match[][] = [];
  for (const value of json) {
    const match = readMatch(value);
    if (!match) continue;
    const group = groups.find((g) => g[0]!.key === match.key && g.some((m) => distanceKm(m, match) <= SAME_STATION_KM));
    if (group) group.push(match);
    else groups.push([match]);
  }
  const stations = groups.map(stationOf);
  if (near) {
    const away = new Map(stations.map((s) => [s, distanceKm(near, s)]));
    stations.sort((a, b) => away.get(a)! - away.get(b)!);
  }
  return stations.slice(0, MAX_STATIONS);
}

/** One end of a train search as the service takes it: a stop id, or a position. */
function stopParam(ref: StopRef): string {
  const id = ref.stopId?.trim() ?? '';
  return id !== '' ? id : placeParam(ref);
}

export function trainsUrl(q: TrainQuery, base: string = TRANSITOUS_BASE): string {
  const params = new URLSearchParams({
    fromPlace: stopParam(q.from),
    toPlace: stopParam(q.to),
    time: instantParam(queryInstant(q)),
    arriveBy: String(q.arriveBy),
    // One train the whole way, and no answers on foot.
    maxTransfers: '0',
    directModes: '',
    radius: String(STATION_RADIUS_M),
    numItineraries: String(TRAINS_ASKED),
    language: 'en',
  });
  // A plan leaves out a train that another one overtakes (a Hikari behind a Nozomi); this puts
  // them back, and sends every other train twice, which parseTrains drops. Only when leaving at
  // a time: arriving by one, the service sends trains the other way instead.
  if (!q.arriveBy) params.set('slowDirect', 'true');
  return `${base}/api/v6/plan?${params.toString()}`;
}

/** The one ride of an itinerary, or null when it has none or more than one. */
function onlyRide(itinerary: unknown): unknown {
  if (!isRecord(itinerary) || !Array.isArray(itinerary.legs)) return null;
  const rides = itinerary.legs.filter((leg) => isRecord(leg) && leg.mode !== 'WALK');
  return rides.length === 1 ? rides[0] : null;
}

/** True when a ride runs from the `from` end of the search towards its `to` end, not back. */
function headsRightWay(detail: LegDetail, q: Pick<TrainQuery, 'from' | 'to'>): boolean {
  return distanceKm(detail.from, q.from) <= distanceKm(detail.from, q.to) && distanceKm(detail.to, q.to) <= distanceKm(detail.to, q.from);
}

/**
 * Reads a train search: each itinerary with exactly one ride gives that ride (the short walks
 * to and from it are dropped). Repeats, and rides the wrong way round, are dropped; the rest
 * are sorted by departure. Null for an answer that isn't a plan.
 */
export function parseTrains(json: unknown, q: Pick<TrainQuery, 'from' | 'to' | 'date' | 'tz'>): Train[] | null {
  if (!isRecord(json) || !Array.isArray(json.itineraries)) return null;
  const trains: Train[] = [];
  const seen = new Set<string>();
  for (const itinerary of json.itineraries) {
    const ride = onlyRide(itinerary);
    const leg = parseLeg(ride, q);
    const detail = parseLegDetail(ride, q);
    if (!leg || !detail || leg.mode === 'walk' || !headsRightWay(detail, q)) continue;
    const key = [detail.tripId || leg.line, detail.from.stopId, leg.start, detail.to.stopId].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    trains.push({ leg, detail });
  }
  return trains.sort((a, b) => a.leg.start - b.leg.start || a.leg.end - b.leg.end);
}

export function runUrl(tripId: string, base: string = TRANSITOUS_BASE): string {
  const params = new URLSearchParams({ tripId: tripId.trim(), language: 'en' });
  return `${base}/api/v6/trip?${params.toString()}`;
}

/**
 * Reads a run: the whole of one vehicle's trip as a leg, and its stops in order from the first
 * to the last. The service gives a run as one leg even where the train changes its name on the
 * way. Null for an answer that holds no ride.
 */
export function parseRun(json: unknown, day: AnswerDay): { leg: RouteLeg; stops: StopTime[] } | null {
  if (!isRecord(json) || !Array.isArray(json.legs)) return null;
  const ride: unknown = json.legs.find((leg) => isRecord(leg) && leg.mode !== 'WALK');
  const leg = parseLeg(ride, day);
  const detail = parseLegDetail(ride, day);
  if (!leg || !detail || leg.mode === 'walk') return null;
  return { leg, stops: [detail.from, ...detail.between, detail.to] };
}

const unreadable = () => new RouteError('service', 'The route service sent an answer that could not be read.');

export function createTimetable(options: { fetch?: FetchLike; base?: string } = {}): Timetable {
  const f: FetchLike = options.fetch ?? ((url, init) => fetch(url, init));
  const base = options.base ?? TRANSITOUS_BASE;
  return {
    async stations(text, near, signal) {
      if (text.trim() === '') return [];
      const found = parseStations(await askTransitous(f, stationsUrl(text, near, base), signal), near);
      if (!found) throw unreadable();
      return found;
    },
    async trainsBetween(q, signal) {
      const found = parseTrains(await askTransitous(f, trainsUrl(q, base), signal), q);
      if (!found) throw unreadable();
      return found;
    },
    async trainRun(tripId, q, signal) {
      if (tripId.trim() === '') return null;
      // A run the service no longer knows (a timetable since replaced) is a 404.
      const json = await askTransitous(f, runUrl(tripId, base), signal, true);
      if (json === null) return null;
      const run = parseRun(json, q);
      if (!run) throw unreadable();
      return run;
    },
  };
}
