/**
 * Public-transport routes from NAVITIME's "Route (totalnavi)" API as sold on RapidAPI, with a
 * key the person types into Settings. Spec (in Japanese):
 * https://api-sdk.navitime.co.jp/api/specs/api_guide/route_transit.html
 *
 * NAVITIME's RapidAPI terms (article 5) forbid storing what it sends, coordinates included, in a
 * cache or the like. So each search is one request, nothing is retried or remembered, and the
 * browser is told not to keep a copy either. The key travels only in the request header: it is
 * never put in the address, an error message or a log.
 *
 * Through RapidAPI only NAVITIME's average travel times are offered (the spec marks its timetable
 * data as not available on API markets), so times are estimates, not a particular train's
 * departure.
 *
 * Nobody here had a key when this was written, so it was built from the spec and tested against
 * answers hand-made to match it. Guesses the spec doesn't settle are marked "Unverified".
 */
import { distanceKm, encodePath, epochMsToZoned, isDateStr, simplifyPath, zonedToEpochMs } from '@shared';
import type { Money, PathPoint, RouteLeg, RouteMode } from '@shared';
import { RouteError, minutesOnDay, queryInstant } from './types.ts';
import type { RouteOption, RouteProvider, RouteQuery } from './types.ts';

const HOST = 'navitime-route-totalnavi.p.rapidapi.com';
/** NAVITIME reads and writes times as Japan's wall clock. */
const JAPAN = 'Asia/Tokyo';
const TIMEOUT_MS = 20_000;
/** A shape piece whose ends are further than this from its leg's stops doesn't belong to that leg. */
const FIT_KM = 0.5;
/** The ends of two shape pieces this close are taken to meet. */
const TOUCH_KM = 0.05;

// ---------------------------------------------------------------------------------------------
// Small readers for untrusted JSON
// ---------------------------------------------------------------------------------------------

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : {});
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function spot(lat: unknown, lng: unknown): PathPoint | null {
  const a = num(lat);
  const b = num(lng);
  return a !== null && b !== null && Math.abs(a) <= 90 && Math.abs(b) <= 180 ? [a, b] : null;
}

const gap = (a: PathPoint, b: PathPoint): number => distanceKm({ lat: a[0], lng: a[1] }, { lat: b[0], lng: b[1] });

// ---------------------------------------------------------------------------------------------
// Request
// ---------------------------------------------------------------------------------------------

/** Six decimals (about 10 cm): the most the API reads. */
const degrees = (n: number): string => String(Number(n.toFixed(6)));
const two = (n: number): string => String(n).padStart(2, '0');

/**
 * The request for one search. The query's time is in the trip's zone; NAVITIME wants Japan's
 * wall clock with no offset ("2027-04-12T08:00:00"), so the instant is turned into Japan time
 * first. `datum` and `coord_unit` are sent although they are the defaults (WGS84, decimal
 * degrees), because the spec warns the defaults may change.
 */
export function navitimeUrl(query: RouteQuery): string {
  const at = epochMsToZoned(queryInstant(query), JAPAN);
  const params = new URLSearchParams();
  params.set('start', `${degrees(query.from.lat)},${degrees(query.from.lng)}`);
  params.set('goal', `${degrees(query.to.lat)},${degrees(query.to.lng)}`);
  params.set(query.arriveBy ? 'goal_time' : 'start_time', `${at.date}T${two(Math.floor(at.minutes / 60))}:${two(at.minutes % 60)}:00`);
  params.set('limit', '5');
  // Each route then carries its shape, a GeoJSON FeatureCollection.
  params.set('shape', 'true');
  params.set('datum', 'wgs84');
  params.set('coord_unit', 'degree');
  return `https://${HOST}/route_transit?${params}`;
}

// ---------------------------------------------------------------------------------------------
// Times
// ---------------------------------------------------------------------------------------------

const TIME = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;

/**
 * A NAVITIME time as epoch ms. The spec's examples carry Japan's offset
 * ("2019-10-01T08:01:00+09:00"); one without an offset is read as Japan time.
 */
function instant(value: unknown): number | null {
  const m = TIME.exec(str(value));
  if (!m || !isDateStr(m[1]!)) return null;
  const hours = Number(m[2]);
  const mins = Number(m[3]);
  const secs = Number(m[4] ?? 0);
  if (hours > 23 || mins > 59 || secs > 59) return null;
  const zone = m[5];
  if (!zone) return zonedToEpochMs(m[1]!, hours * 60 + mins, JAPAN) + secs * 1000;
  const sign = zone.startsWith('-') ? -1 : 1;
  const offset = zone === 'Z' ? 0 : sign * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(-2)));
  return Date.parse(`${m[1]}T00:00:00Z`) + ((hours * 60 + mins - offset) * 60 + secs) * 1000;
}

// ---------------------------------------------------------------------------------------------
// Legs
// ---------------------------------------------------------------------------------------------

const RAIL_MOVES = new Set(['sleeper_ultraexpress', 'ultraexpress_train', 'express_train', 'rapid_train', 'semiexpress_train', 'local_train']);
const BUS_MOVES = new Set(['shuttle_bus', 'local_bus', 'highway_bus']);
// NAVITIME files subways and trams under the same train types as other lines ("local_train"),
// so they are told apart by name. Unverified: a guess from Japanese line and company names
// ("東京メトロ丸ノ内線", "都営大江戸線", "名古屋市営東山線"; "都電荒川線", "長崎電気軌道").
const SUBWAY = /地下鉄|メトロ|高速電気軌道|都営(浅草|三田|新宿|大江戸)線|市営|subway|metro/i;
const TRAM = /都電|市電|路面|電気軌道|市内線|ライトレール|LRT|トラム|tram|streetcar/i;

function modeOf(move: string, transport: Obj, line: string): RouteMode {
  if (move === 'walk') return 'walk';
  if (move === 'superexpress_train') return 'fast-rail';
  if (move === 'domestic_flight') return 'air';
  if (move === 'ferry') return 'ferry';
  if (BUS_MOVES.has(move)) return 'bus';
  // 'car', 'bicycle' and 'unknown' (cars and bikes only come back when asked for).
  if (!RAIL_MOVES.has(move)) return 'other';
  const name = `${line} ${str(transport.name)}`;
  if (SUBWAY.test(`${name} ${str(obj(transport.company).name)}`)) return 'subway';
  return TRAM.test(name) ? 'tram' : 'rail';
}

/**
 * The line's short code ("M", "JC") from the station numbering: the symbol the train leaves
 * its first stop under, preferring one it also arrives under at the last.
 */
function lineCode(from: Obj | null, to: Obj | null): string {
  const symbols = (p: Obj | null, side: string) => list(obj(p?.numbering)[side]).map((n) => str(n.symbol)).filter(Boolean);
  const leaving = symbols(from, 'departure');
  const reaching = symbols(to, 'arrival');
  return leaving.find((s) => reaching.includes(s)) ?? leaving[0] ?? reaching[0] ?? '';
}

/** A stop's name; '' for the route's own two ends, which the API calls "start" and "goal". */
function stopName(p: Obj | null): string {
  const name = str(p?.name);
  return !str(p?.node_id) && (name === 'start' || name === 'goal') ? '' : name;
}

/**
 * Stations passed between the two ends. The API lists them only when asked with
 * options=railway_calling_at, which isn't sent (the spec doesn't say RapidAPI keys may use it),
 * so this is usually 0. Unverified: whether the list includes the two ends, so they are left out
 * by id or name.
 */
function stopsPassed(transport: Obj, from: Obj | null, to: Obj | null): number {
  const raw = transport.calling_at;
  const calls = Array.isArray(raw) ? list(raw) : raw ? [obj(raw)] : [];
  const ends = new Set([str(from?.node_id), str(to?.node_id), str(from?.name), str(to?.name)].filter(Boolean));
  return calls.filter((c) => !ends.has(str(c.node_id)) && !ends.has(str(c.name))).length;
}

function colour(value: unknown): string | null {
  const s = str(value);
  return /^#[0-9a-f]{6}$/i.test(s) ? s.toLowerCase() : null;
}

/** A leg before its path is known, with the two stops it runs between. */
interface Draft {
  leg: Omit<RouteLeg, 'path'>;
  from: PathPoint | null;
  to: PathPoint | null;
}

/** One `type: 'move'` section, between the point sections either side of it. */
function readMove(move: Obj, from: Obj | null, to: Obj | null, query: RouteQuery): Draft | null {
  const startMs = instant(move.from_time);
  const endMs = instant(move.to_time);
  if (startMs === null || endMs === null || endMs < startMs) return null;
  const t = obj(move.transport);
  const lineName = str(move.line_name);
  const mode = modeOf(str(move.move), t, lineName);
  const ride = mode !== 'walk';
  const links = list(t.links);
  return {
    leg: {
      mode,
      // The spec's order for showing a line: the train's own name when there is one, else the line's.
      line: ride ? str(t.self_name) || lineName : '',
      code: ride ? lineCode(from, to) : '',
      toward: ride ? str(obj(t.destination).name) || str(obj(links.at(-1)?.destination).name) : '',
      operator: ride ? str(obj(t.company).name) : '',
      from: stopName(from),
      to: stopName(to),
      start: minutesOnDay(startMs, query.date, query.tz),
      end: minutesOnDay(endMs, query.date, query.tz),
      stops: ride ? stopsPassed(t, from, to) : 0,
      color: ride ? colour(t.color) : null,
    },
    from: spot(obj(from?.coord).lat, obj(from?.coord).lon),
    to: spot(obj(to?.coord).lat, obj(to?.coord).lon),
  };
}

// ---------------------------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------------------------

/**
 * All of a route's shape pieces joined into one line of [lat, lng] points, in travel order, with
 * the places where a "walk" piece gives way to a "transport" piece or back (`joins`, as indexes
 * into `line`).
 */
function shapeLine(shapes: unknown): { line: PathPoint[]; joins: number[] } {
  const line: PathPoint[] = [];
  const joins: number[] = [];
  let ways = '';
  for (const f of list(obj(shapes).features)) {
    const g = obj(f.geometry);
    if (g.type !== 'LineString' || !Array.isArray(g.coordinates)) continue;
    // GeoJSON points are [lng, lat].
    const piece = g.coordinates.flatMap((c) => {
      const p = Array.isArray(c) ? spot(c[1], c[0]) : null;
      return p ? [p] : [];
    });
    if (piece.length === 0) continue;
    // Each piece should carry on from where the last one stopped. Turn round one that plainly
    // was drawn the other way: its far end touches the line so far and its near end doesn't.
    // Pieces that touch neither way (a ride left out between two walks) are kept as they come.
    const end = line.at(-1);
    if (end && gap(end, piece.at(-1)!) <= TOUCH_KM && gap(end, piece[0]!) > TOUCH_KM) piece.reverse();
    const kind = str(obj(f.properties).ways);
    if (end && kind && ways && kind !== ways) joins.push(line.length - 1);
    if (kind) ways = kind;
    for (const p of piece) {
      const last = line.at(-1);
      if (!last || last[0] !== p[0] || last[1] !== p[1]) line.push(p);
    }
  }
  return { line, joins };
}

/**
 * Where to cut `line` at each stop: the point nearest each stop, in order along the line. The
 * cuts are chosen together, smallest total distance overall, so a stop that happens to lie near
 * a later stretch can't pull its cut past the stops after it. A missing stop costs nothing
 * anywhere; the legs either side of it fall back below.
 */
function cutLine(line: PathPoint[], stops: (PathPoint | null)[]): number[] {
  let cost = new Float64Array(line.length);
  const back: Int32Array[] = [];
  for (const stop of stops) {
    const next = new Float64Array(line.length);
    const from = new Int32Array(line.length);
    let best = 0;
    for (let i = 0; i < line.length; i++) {
      if (cost[i]! < cost[best]!) best = i;
      next[i] = cost[best]! + (stop ? gap(stop, line[i]!) : 0);
      from[i] = best;
    }
    back.push(from);
    cost = next;
  }
  const cuts: number[] = new Array<number>(stops.length);
  let at = 0;
  for (let i = 1; i < line.length; i++) if (cost[i]! < cost[at]!) at = i;
  for (let k = stops.length - 1; k >= 0; k--) {
    cuts[k] = at;
    at = back[k]![at]!;
  }
  return cuts;
}

/**
 * One encoded path per leg, cut from the route's `shapes`.
 *
 * The shapes can't be matched to legs piece by piece: each piece is only marked "walk" or
 * "transport", its `section` field names the start/via/goal stretch (the same for every piece of
 * a plain A-to-B trip), the first and last pieces are short lead-in lines to the two places, and
 * a change of trains may add a walk piece the route's sections don't have. So all pieces are
 * joined into one line and cut where it passes nearest each stop between two legs (see cutLine).
 * Where a walk meets a ride, the join between a walk piece and a transport piece marks the spot
 * better than the stop's own position (a big station's middle can be 100 m from its platforms),
 * so a join near the stop is used instead.
 *
 * A leg whose cut piece doesn't start and end within FIT_KM of its own two stops, or has fewer
 * than two points, gets a straight line between its stops instead: the same as when the shapes
 * are missing. A leg is left without a path only when a stop of its has no position.
 */
function legPaths(shapes: unknown, drafts: Draft[]): string[] {
  const { line, joins } = shapeLine(shapes);
  const stops = drafts.slice(1).map((d, k) => d.from ?? drafts[k]!.to);
  const ends = [0, ...(line.length >= 2 ? cutLine(line, stops) : []), line.length - 1];
  if (line.length >= 2) {
    stops.forEach((stop, k) => {
      if (!stop || (drafts[k]!.leg.mode === 'walk') === (drafts[k + 1]!.leg.mode === 'walk')) return;
      let best: number | undefined;
      for (const j of joins) {
        if (j < ends[k]! || j > ends[k + 2]! || gap(line[j]!, stop) > FIT_KM) continue;
        if (best === undefined || gap(line[j]!, stop) < gap(line[best]!, stop)) best = j;
      }
      if (best !== undefined) ends[k + 1] = best;
    });
  }
  return drafts.map((d, k) => {
    if (!d.from || !d.to) return '';
    const piece = line.length >= 2 ? line.slice(ends[k], ends[k + 1]! + 1) : [];
    const fits = piece.length >= 2 && gap(piece[0]!, d.from) <= FIT_KM && gap(piece.at(-1)!, d.to) <= FIT_KM;
    return encodePath(simplifyPath(fits ? piece : [d.from, d.to], 5));
  });
}

// ---------------------------------------------------------------------------------------------
// Fares
// ---------------------------------------------------------------------------------------------

const yen = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && n >= 0 ? Math.round(n) : null;
};

/**
 * The seat charges the legs mark as the one to count (fare_detail with default_extra_fare): a
 * Shinkansen's non-reserved express fee, or the reserved one on a train that has no other kind.
 * Each counted once.
 */
function defaultSeatCharges(sections: Obj[]): number {
  const seen = new Set<string>();
  let sum = 0;
  for (const s of sections) {
    for (const d of list(obj(s.transport).fare_detail)) {
      const amount = yen(d.fare);
      const id = str(d.id);
      const key = `${id}|${str(obj(d.start).node_id)}|${str(obj(d.goal).node_id)}`;
      if (d.default_extra_fare !== true || amount === null || id === '0' || id === '48' || seen.has(key)) continue;
      seen.add(key);
      sum += amount;
    }
  }
  return sum;
}

/**
 * The whole fare for one adult. NAVITIME's fares are plain yen (the answer's unit.currency is
 * "JPY", amounts like 170.0), so they are only rounded, never scaled. In order of preference:
 *
 * 1. summary.move.reference_fare.lowest_total_ic: IC-card fares where a leg has one, ticket fares
 *    where it doesn't, plus each leg's default seat charge (a Shinkansen's non-reserved express
 *    fee). What someone tapping a Suica pays.
 * 2. reference_fare.lowest_total_ticket: the same with paper-ticket fares.
 * 3. When reference_fare is missing: summary.move.fare's IC total (unit_48) or else its ticket
 *    total (unit_0), plus the default seat charges from the legs' fare_detail, which is how the
 *    spec says reference_fare is made. Unverified: whether unit_48 in the summary already falls
 *    back to ticket fares for legs without an IC fare, as reference_fare does.
 */
function fareOf(move: Obj, sections: Obj[]): Money | null {
  const reference = obj(move.reference_fare);
  const fare = obj(move.fare);
  const base = yen(fare.unit_48) ?? yen(fare.unit_0);
  const amount = yen(reference.lowest_total_ic) ?? yen(reference.lowest_total_ticket) ?? (base === null ? null : base + defaultSeatCharges(sections));
  return amount === null ? null : { amount, currency: 'JPY', perPerson: true };
}

// ---------------------------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------------------------

/**
 * One route item. Its sections alternate point, move, point, ...; each move runs from the point
 * just before it to the point just after. An item with a move that can't be read is dropped
 * whole rather than shown with a hole in it.
 */
function readItem(item: Obj, index: number, query: RouteQuery): RouteOption | null {
  const sections = list(item.sections);
  const drafts: Draft[] = [];
  for (let i = 0; i < sections.length; i++) {
    if (sections[i]!.type !== 'move') continue;
    const before = sections[i - 1]?.type === 'point' ? sections[i - 1]! : null;
    const after = sections[i + 1]?.type === 'point' ? sections[i + 1]! : null;
    const draft = readMove(sections[i]!, before, after, query);
    if (!draft) return null;
    drafts.push(draft);
  }
  if (drafts.length === 0) return null;
  const paths = legPaths(item.shapes, drafts);
  const legs: RouteLeg[] = drafts.map((d, k) => ({ ...d.leg, path: paths[k]! }));
  const move = obj(obj(item.summary).move);
  const from = instant(move.from_time);
  const to = instant(move.to_time);
  const start = from === null ? legs[0]!.start : minutesOnDay(from, query.date, query.tz);
  const end = to === null ? legs.at(-1)!.end : minutesOnDay(to, query.date, query.tz);
  const count = num(move.transit_count);
  const rides = legs.filter((l) => l.mode !== 'walk').length;
  return {
    id: `navitime:${index}:${start}-${end}`,
    start,
    end,
    transfers: count !== null && count >= 0 ? Math.round(count) : Math.max(0, rides - 1),
    legs,
    fare: fareOf(move, sections),
  };
}

/** A route_transit answer as options. Items that can't be read are skipped; never throws. */
export function parseNavitime(json: unknown, query: RouteQuery): RouteOption[] {
  const out: RouteOption[] = [];
  list(obj(json).items).forEach((item, index) => {
    const option = readItem(item, index, query);
    if (option) out.push(option);
  });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Provider
// ---------------------------------------------------------------------------------------------

const NO_ROUTE = /specified route is not found/i;
// RapidAPI's plan limits ("You have exceeded the MONTHLY quota ...", "... rate limit per second
// ...") and NAVITIME's own trial limit (400 "access count exceeded error").
const LIMIT = /quota|access count exceeded|too many requests|rate limit/i;

const unreadable = () => new RouteError('service', 'NAVITIME sent an answer that could not be read. Try again in a while.');

/**
 * What an error answer means. Null for NAVITIME's "no route found", which it sends as a 500:
 * that is an answer (no options), not a failure.
 */
function failure(status: number, body: unknown): RouteError | null {
  const message = str(obj(body).message);
  if (NO_ROUTE.test(message)) return null;
  if (status === 429 || LIMIT.test(message)) return new RouteError('limit', 'This NAVITIME key has used up its requests for now. Wait a while, or check its plan on RapidAPI.');
  if (status === 401 || status === 403) return new RouteError('key', 'NAVITIME refused the key. Check it in Settings.');
  if (/distance limit/i.test(message)) return new RouteError('service', 'These places are too far apart for NAVITIME to find a route.');
  return new RouteError('service', `NAVITIME answered with an error (${status}). Try again in a while.`);
}

/** NAVITIME through RapidAPI, with the person's own key. */
export function createNavitime(key: string, fetchImpl: typeof fetch = fetch): RouteProvider {
  return {
    id: 'navitime',
    name: 'NAVITIME',
    credit: { text: 'Routes from NAVITIME', href: 'https://www.navitime.co.jp/' },
    keepsRoute: false,
    async find(query, signal) {
      signal?.throwIfAborted();
      const timeout = AbortSignal.timeout(TIMEOUT_MS);
      // What to throw when no answer came. The caller's own cancel goes back to it unchanged.
      const lost = (err: unknown): unknown =>
        signal?.aborted
          ? err
          : new RouteError(
              'network',
              timeout.aborted ? 'NAVITIME took too long to answer. Try again.' : 'NAVITIME could not be reached. Check the connection and try again.',
            );
      let res: Response;
      try {
        res = await fetchImpl(navitimeUrl(query), {
          method: 'GET',
          headers: { 'X-RapidAPI-Key': key, 'X-RapidAPI-Host': HOST },
          // The terms forbid keeping answers, so the browser mustn't keep one in its cache either.
          cache: 'no-store',
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
      } catch (err) {
        throw lost(err);
      }
      let body: unknown;
      let read = true;
      try {
        body = await res.json();
      } catch (err) {
        if (signal?.aborted || timeout.aborted) throw lost(err);
        read = false;
      }
      if (!res.ok) {
        const error = failure(res.status, body);
        if (error) throw error;
        return [];
      }
      if (!read || !Array.isArray(obj(body).items)) throw unreadable();
      return parseNavitime(body, query);
    },
  };
}
