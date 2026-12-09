/**
 * Routes from Transitous (https://transitous.org): a community-run route finder built on open
 * timetables, called straight from the browser. It runs the MOTIS engine; this speaks its
 * "plan" API.
 *
 * Its usage policy (https://transitous.org/api/) asks for light, non-commercial use and a
 * visible link to its sources. So the finder shows the credit below its results, and the
 * travel looked up on its own (travel.ts) asks one stretch at a time and keeps the answers.
 * The browser sends the page origin as the Referer, which the policy accepts as identification.
 *
 * A search sends the two positions (to about a metre) and the time, and whatever the person
 * asked of the route (stations to pass, kinds of ride, changes, walk, or on foot only).
 * Nothing else.
 *
 * The timetables have no fares, so every option's fare is null.
 */
import { decodePath, distanceKm, encodePath, simplifyPath } from '@shared';
import type { PathPoint, RouteLeg, RouteMode } from '@shared';
import { RIDE_KINDS, RouteError, minutesOnDay, queryInstant } from './types.ts';
import type { LegDetail, RideKind, RouteOption, RouteProvider, RouteQuery, RouteWishes, StopTime } from './types.ts';

export const TRANSITOUS_BASE = 'https://api.transitous.org';
export const TRANSITOUS_URL = `${TRANSITOUS_BASE}/api/v6/plan`;
/** Give up on an answer after this long. */
const TIMEOUT_MS = 20_000;
/** Points closer than this to the line through their neighbours are dropped from a saved path. */
const PATH_TOLERANCE_M = 4;

/**
 * How long a walk to or from a station may be, in seconds. The service's own limit (15 minutes)
 * leaves sights that sit a little way from a station with no answer at all.
 */
const WALK_S = 1800;
/**
 * A second try for places further apart than FAR_KM when the first finds nothing. Some towns'
 * trams and buses are in the timetables but not joined up with the trains (Hakodate's trams),
 * so a place a tram ride from the station can't be reached from another city at all. With an
 * hour's walk allowed the train is found, and the last stretch comes back on foot.
 */
const LONG_WALK_S = 3600;
const FAR_KM = 5;
/**
 * The longest walk an on-foot search asks for: three hours. The service goes past its own
 * half-hour default when asked (Ueno to Shinagawa, two and a half hours, came back).
 */
const ON_FOOT_S = 10_800;

/** The part of `fetch` this uses. */
export type FetchLike = (url: string, init: { signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const coord = (v: number) => String(Math.round(v * 1e5) / 1e5);

/** A position as the service takes it: "lat,lng" to about a metre. */
export const placeParam = (at: { lat: number; lng: number }): string => `${coord(at.lat)},${coord(at.lng)}`;

/** An instant as the service takes it, in UTC to the second. */
export const instantParam = (ms: number): string => new Date(ms).toISOString().replace('.000Z', 'Z');

/**
 * The service's own names for each kind of ride. Its "RAIL" also takes in subways, so the
 * train kinds are listed one by one. The Japanese timetables call most lines REGIONAL_RAIL
 * (private railways too), the Shinkansen HIGHSPEED_RAIL and sleepers NIGHT_RAIL; Sapporo's
 * subway is filed as REGIONAL_RAIL, so asking for subways only leaves it out there.
 * Funiculars and ropeways go with trams.
 */
export const RIDE_MODES: Readonly<Record<RideKind, readonly string[]>> = {
  rail: ['HIGHSPEED_RAIL', 'LONG_DISTANCE', 'NIGHT_RAIL', 'REGIONAL_RAIL', 'SUBURBAN'],
  subway: ['SUBWAY'],
  tram: ['TRAM', 'FUNICULAR', 'AERIAL_LIFT'],
  bus: ['BUS', 'COACH'],
  ferry: ['FERRY'],
};

/** Old names the service may still give for a mode, as in `modeOf`. */
const OLD_MODES: Readonly<Record<string, RideKind>> = { RAIL: 'rail', REGIONAL_FAST_RAIL: 'rail', METRO: 'subway', CABLE_CAR: 'tram', AREAL_LIFT: 'tram' };

/** The kind of ride a service mode is, or null for walking, flights and the like. */
export function rideKindOf(mode: string): RideKind | null {
  return RIDE_KINDS.find((kind) => RIDE_MODES[kind].includes(mode)) ?? OLD_MODES[mode] ?? null;
}

/** The walk to or from a station the person allowed, in seconds; null when they didn't say. */
function wishedWalk(wishes: RouteWishes | undefined): number | null {
  const min = wishes?.walkMin;
  return typeof min === 'number' && Number.isFinite(min) && min >= 0 ? Math.round(min * 60) : null;
}

/** The modes to allow, or null for any: no kinds or all of them leave the choice to the service. */
function transitModes(rides: readonly RideKind[] | undefined): string | null {
  const kinds = RIDE_KINDS.filter((kind) => rides?.includes(kind));
  if (kinds.length === 0 || kinds.length === RIDE_KINDS.length) return null;
  return kinds.flatMap((kind) => RIDE_MODES[kind]).join(',');
}

/**
 * What the person asked of the route, in the plan request's own words. Anything they left out
 * sends nothing, so the service's defaults stand. The walk is not here: it changes the walk
 * limits every search already sends.
 */
function wishParams(wishes: RouteWishes | undefined): [string, string][] {
  if (!wishes) return [];
  const out: [string, string][] = [];
  // The list goes as one comma-separated value, so an id with a comma in it can't be sent.
  const via = (wishes.via ?? []).map((id) => id.trim()).filter((id) => id !== '' && !id.includes(','));
  if (via.length > 0) out.push(['via', via.slice(0, 2).join(',')]);
  const modes = transitModes(wishes.rides);
  if (modes) out.push(['transitModes', modes]);
  const changes = wishes.maxChanges;
  if (typeof changes === 'number' && Number.isFinite(changes) && changes >= 0) out.push(['maxTransfers', String(Math.floor(changes))]);
  return out;
}

/** True when the person wants to walk the whole way. Their other wishes then don't apply. */
const onFoot = (query: RouteQuery): boolean => query.wishes?.onFoot === true;

export function transitousUrl(query: RouteQuery, base: string = TRANSITOUS_URL, walk: number = WALK_S): string {
  const walkS = (onFoot(query) ? null : wishedWalk(query.wishes)) ?? walk;
  const params = new URLSearchParams({
    fromPlace: placeParam(query.from),
    toPlace: placeParam(query.to),
    time: instantParam(queryInstant(query)),
    arriveBy: String(query.arriveBy),
    numItineraries: '5',
    // Stop and line names in English where the timetable has them, local script where it doesn't.
    language: 'en',
    maxPreTransitTime: String(walkS),
    maxPostTransitTime: String(walkS),
    // On foot all the way: up to an hour (the service's own limit is half that), or three
    // when that is all the person wants.
    maxDirectTime: String(onFoot(query) ? ON_FOOT_S : 3600),
  });
  // No kinds of ride at all: the service then searches no timetables, and answers with the walk alone.
  if (onFoot(query)) params.append('transitModes', '');
  else for (const [key, value] of wishParams(query.wishes)) params.append(key, value);
  return `${base}?${params.toString()}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const str = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/**
 * Some timetables write names in capitals ("SHIN-HAKODATE-HOKUTO"). Those are set in ordinary
 * case; anything already mixed, or not in Latin letters, is left alone. Full-width letters and
 * digits ("Ｅ快速２０７号") are set at ordinary width.
 */
export function tidyName(text: string): string {
  const name = text.normalize('NFKC').trim().replace(/\s+/g, ' ');
  if (!/[A-Z]{3}/.test(name) || /[a-z]/.test(name)) return name;
  return name.toLowerCase().replace(/(^|[\s\-(/'])([a-z])/g, (_m, lead: string, letter: string) => lead + letter.toUpperCase());
}

/** GTFS route types, basic and extended, for the timetables whose mode is too broad to tell a subway from a train. */
function modeOf(mode: string, routeType: number | null): RouteMode {
  if (mode === 'WALK') return 'walk';
  if (mode === 'HIGHSPEED_RAIL' || routeType === 101) return 'fast-rail';
  if (routeType !== null) {
    if (routeType === 1 || (routeType >= 400 && routeType < 500)) return 'subway';
    if (routeType === 0 || (routeType >= 900 && routeType < 1000)) return 'tram';
    if (routeType === 3 || (routeType >= 200 && routeType < 300) || (routeType >= 700 && routeType < 900)) return 'bus';
    if (routeType === 4 || (routeType >= 1000 && routeType < 1100) || routeType === 1200) return 'ferry';
    if (routeType >= 1100 && routeType < 1200) return 'air';
    if (routeType === 2 || (routeType >= 100 && routeType < 200)) return 'rail';
  }
  switch (mode) {
    case 'SUBWAY':
    case 'METRO':
      return 'subway';
    case 'TRAM':
    case 'CABLE_CAR':
    case 'FUNICULAR':
      return 'tram';
    case 'BUS':
    case 'COACH':
      return 'bus';
    case 'FERRY':
      return 'ferry';
    case 'AIRPLANE':
      return 'air';
    case 'RAIL':
    case 'LONG_DISTANCE':
    case 'NIGHT_RAIL':
    case 'REGIONAL_RAIL':
    case 'REGIONAL_FAST_RAIL':
    case 'SUBURBAN':
      return 'rail';
    default:
      return 'other';
  }
}

/**
 * The line's name and short code. A few timetables put a trip's internal number where the
 * line's name belongs ("4825311"); that says nothing to a traveller, so it is dropped and the
 * finder falls back to "Train towards …".
 */
function lineOf(leg: Record<string, unknown>): { line: string; code: string } {
  // Full-width letters and digits ("Ｄみやこ路快速６１０号") are set at ordinary width.
  const long = str(leg.routeLongName).normalize('NFKC');
  let short = str(leg.routeShortName).normalize('NFKC');
  if (/^\d{5,}$/.test(short)) short = '';
  if (long) return { line: long, code: short.length <= 6 ? short : '' };
  return { line: short, code: '' };
}

function spot(value: unknown): PathPoint | null {
  if (!isRecord(value)) return null;
  const lat = num(value.lat);
  const lng = num(value.lon);
  return lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? [lat, lng] : null;
}

/**
 * The leg's way as saved: the service's own line, thinned; or a straight line between its ends
 * when it gives none. It runs the way the leg is travelled: asked for a way that arrives by a
 * time, the service draws a walk backwards (from where it ends to where it starts), so a line
 * that starts nearer the leg's end than its start is turned round.
 */
function pathOf(leg: Record<string, unknown>): string {
  const geometry = isRecord(leg.legGeometry) ? leg.legGeometry : null;
  const precision = geometry ? (num(geometry.precision) ?? 5) : 5;
  let points: PathPoint[] = geometry && typeof geometry.points === 'string' ? decodePath(geometry.points, precision) : [];
  const from = spot(leg.from);
  const to = spot(leg.to);
  if (points.length < 2) {
    points = [from, to].filter((p): p is PathPoint => p !== null);
  } else if (from && to) {
    const km = (a: PathPoint, b: PathPoint) => distanceKm({ lat: a[0], lng: a[1] }, { lat: b[0], lng: b[1] });
    const first = points[0]!;
    const last = points[points.length - 1]!;
    if (km(first, to) + km(last, from) < km(first, from) + km(last, to)) points = [...points].reverse();
  }
  return encodePath(simplifyPath(points, PATH_TOLERANCE_M));
}

/** "START" and "END" are the engine's names for the two ends of the search, not stops. */
function stopName(place: unknown): string {
  const name = isRecord(place) ? str(place.name) : '';
  return name === 'START' || name === 'END' ? '' : tidyName(name);
}

/** The day an answer's times are counted from: the query's, in the trip's zone. */
export type AnswerDay = Pick<RouteQuery, 'date' | 'tz'>;

/** Reads one walk or ride of an answer, as a route keeps it. */
export function parseLeg(value: unknown, day: AnswerDay): RouteLeg | null {
  if (!isRecord(value)) return null;
  const startMs = Date.parse(str(value.startTime));
  const endMs = Date.parse(str(value.endTime));
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return null;
  const mode = modeOf(str(value.mode), num(value.routeType));
  const walk = mode === 'walk';
  const { line, code } = walk ? { line: '', code: '' } : lineOf(value);
  const color = str(value.routeColor);
  const start = minutesOnDay(startMs, day.date, day.tz);
  return {
    mode,
    line,
    code,
    toward: walk ? '' : tidyName(str(value.headsign)),
    operator: walk ? '' : str(value.agencyName),
    from: stopName(value.from),
    to: stopName(value.to),
    start,
    end: Math.max(start, minutesOnDay(endMs, day.date, day.tz)),
    stops: Array.isArray(value.intermediateStops) ? value.intermediateStops.length : 0,
    color: !walk && /^[0-9a-f]{6}$/i.test(color) ? `#${color.toLowerCase()}` : null,
    path: pathOf(value),
  };
}

/** A time the vehicle is at a stop, on the answer's day; null when the timetable gives none. */
function minutesAt(value: unknown, day: AnswerDay): number | null {
  const ms = Date.parse(str(value));
  return Number.isFinite(ms) ? minutesOnDay(ms, day.date, day.tz) : null;
}

/** A stop and when the vehicle is there, or null for a place the answer doesn't put on the map. */
function stopTimeOf(place: unknown, day: AnswerDay): StopTime | null {
  const at = spot(place);
  if (!isRecord(place) || !at) return null;
  return { name: stopName(place), stopId: str(place.stopId), lat: at[0], lng: at[1], arrive: minutesAt(place.arrival, day), depart: minutesAt(place.departure, day) };
}

/**
 * The timetable behind one leg: its two ends and every stop between, each with its times.
 * Null when either end can't be placed. A stop between that can't be placed is left out.
 */
export function parseLegDetail(value: unknown, day: AnswerDay): LegDetail | null {
  if (!isRecord(value)) return null;
  const from = stopTimeOf(value.from, day);
  const to = stopTimeOf(value.to, day);
  if (!from || !to) return null;
  const walk = str(value.mode) === 'WALK';
  const between = Array.isArray(value.intermediateStops)
    ? value.intermediateStops.map((stop) => stopTimeOf(stop, day)).filter((stop): stop is StopTime => stop !== null)
    : [];
  const meters = num(value.distance);
  return { tripId: walk ? '' : str(value.tripId), from, to, between, meters: walk && meters !== null && meters >= 0 ? Math.round(meters) : null };
}

function parseItinerary(value: unknown, day: AnswerDay, index: number, kind: 'ride' | 'walk'): RouteOption | null {
  if (!isRecord(value) || !Array.isArray(value.legs)) return null;
  const legs: RouteLeg[] = [];
  const detail: (LegDetail | null)[] = [];
  for (const raw of value.legs) {
    const leg = parseLeg(raw, day);
    if (!leg) return null;
    legs.push(leg);
    detail.push(parseLegDetail(raw, day));
  }
  const first = legs[0];
  const last = legs.at(-1);
  if (!first || !last) return null;
  const rides = legs.filter((l) => l.mode !== 'walk').length;
  const transfers = num(value.transfers) ?? Math.max(0, rides - 1);
  const option: RouteOption = { id: `transitous:${kind}:${index}:${first.start}-${last.end}`, start: first.start, end: last.end, transfers: Math.max(0, Math.round(transfers)), legs, fare: null };
  // The schedule goes with the option only when every leg has one, so it always lines up with the legs.
  if (detail.every((d): d is LegDetail => d !== null)) option.detail = detail;
  return option;
}

/** Reads a plan answer. Options that can't be read are skipped; an answer that isn't one gives null. */
export function parseTransitous(json: unknown, day: AnswerDay): RouteOption[] | null {
  if (!isRecord(json) || !Array.isArray(json.itineraries)) return null;
  const options: RouteOption[] = [];
  json.itineraries.forEach((it, i) => {
    const option = parseItinerary(it, day, i, 'ride');
    if (option) options.push(option);
  });
  // "Direct" answers go the whole way on foot.
  if (Array.isArray(json.direct)) {
    json.direct.forEach((it, i) => {
      const option = parseItinerary(it, day, i, 'walk');
      if (option && option.legs.every((l) => l.mode === 'walk')) options.push(option);
    });
  }
  return options;
}

/**
 * Asks the service once and gives its answer as read from JSON. Throws a RouteError when no
 * usable answer comes, and the caller's own cancel as it is. With `missingOk`, a 404 (the
 * service knows no such thing) gives null instead of an error.
 */
export async function askTransitous(f: FetchLike, url: string, signal?: AbortSignal, missingOk = false): Promise<unknown> {
  signal?.throwIfAborted();
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const both = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const res = await f(url, { signal: both });
    if (res.status === 429) throw new RouteError('limit', 'The route service is busy. Wait a minute and try again.');
    if (res.status === 404 && missingOk) return null;
    if (!res.ok) throw new RouteError('service', `The route service answered with an error (${res.status}). Try again in a while.`);
    return await res.json();
  } catch (err) {
    if (err instanceof RouteError) throw err;
    // The caller gave up: pass that on as it is. Anything else never reached an answer.
    if (signal?.aborted) throw err;
    throw new RouteError('network', timeout.aborted ? 'The route service took too long to answer. Try again.' : 'The route service could not be reached. Check the connection and try again.');
  }
}

export function createTransitous(options: { fetch?: FetchLike; url?: string } = {}): RouteProvider {
  const f: FetchLike = options.fetch ?? ((url, init) => fetch(url, init));
  return {
    id: 'transitous',
    name: 'Open timetables',
    credit: { text: 'Routes from Transitous, built on open timetables', href: 'https://transitous.org/sources/' },
    keepsRoute: true,
    async find(query, signal) {
      const ask = async (walk: number): Promise<RouteOption[]> => {
        const json = await askTransitous(f, transitousUrl(query, options.url, walk), signal);
        const found = parseTransitous(json, query);
        if (!found) throw new RouteError('service', 'The route service sent an answer that could not be read.');
        return onFoot(query) ? found.filter((option) => option.legs.every((leg) => leg.mode === 'walk')) : found;
      };
      const found = await ask(WALK_S);
      // A walk the person chose is kept to, even when nothing is found within it; and a longer
      // walk to a station means nothing to someone walking the whole way.
      if (found.length > 0 || onFoot(query) || wishedWalk(query.wishes) !== null || distanceKm(query.from, query.to) < FAR_KM) return found;
      return ask(LONG_WALK_S);
    },
  };
}
