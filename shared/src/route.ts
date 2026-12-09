/**
 * Saved public-transport routes: the compact form their paths are stored in, and the checks
 * that keep a route inside the model's rules.
 *
 * A path is an "encoded polyline": each point is stored as the difference from the one before,
 * as text. A Shinkansen ride of a few thousand points comes to a few kilobytes.
 */
import { distanceKm } from './geo.ts';
import { ROUTE_MODES } from './types.ts';
import type { EventRoute, Minutes, Place, RouteLeg, RouteMode } from './types.ts';
import { isRealDate } from './validate.ts';

/** [lat, lng] */
export type PathPoint = [number, number];

const PATH_PRECISION = 5;
/** A place that has moved further than this from where a route was found no longer fits it. */
export const ROUTE_MOVED_KM = 0.05;
const MAX_LEGS = 24;
const MAX_PATH_CHARS = 60_000;
const MAX_TEXT = 120;
/** Three days: a route may run past midnight, but not for ever. */
const MAX_MINUTES = 3 * 1440;

function encodeNumber(value: number): string {
  let v = value < 0 ? ~(value << 1) : value << 1;
  let out = '';
  while (v >= 0x20) {
    out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
    v >>>= 5;
  }
  return out + String.fromCharCode(v + 63);
}

/** Packs [lat, lng] points into text. Points are rounded to five decimals (about a metre). */
export function encodePath(points: readonly (readonly [number, number])[]): string {
  const factor = 10 ** PATH_PRECISION;
  let out = '';
  let prevLat = 0;
  let prevLng = 0;
  for (const [lat, lng] of points) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const la = Math.round(lat * factor);
    const ln = Math.round(lng * factor);
    out += encodeNumber(la - prevLat) + encodeNumber(ln - prevLng);
    prevLat = la;
    prevLng = ln;
  }
  return out;
}

/**
 * Unpacks a path into [lat, lng] points. `precision` is the number of decimals it was packed
 * with: five for paths saved here, six for some services. Text that breaks off mid-point or
 * leaves the globe ends the path there instead of throwing.
 */
export function decodePath(text: string, precision: number = PATH_PRECISION): PathPoint[] {
  const factor = 10 ** precision;
  const points: PathPoint[] = [];
  let i = 0;
  let lat = 0;
  let lng = 0;
  const next = (): number | null => {
    let result = 0;
    let shift = 0;
    for (;;) {
      if (i >= text.length || shift > 30) return null;
      const b = text.charCodeAt(i++) - 63;
      if (b < 0 || b > 63) return null;
      result |= (b & 0x1f) << shift;
      shift += 5;
      if (b < 0x20) break;
    }
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < text.length) {
    const dLat = next();
    const dLng = dLat === null ? null : next();
    if (dLat === null || dLng === null) break;
    lat += dLat;
    lng += dLng;
    const point: PathPoint = [lat / factor, lng / factor];
    if (Math.abs(point[0]) > 90 || Math.abs(point[1]) > 180) break;
    points.push(point);
  }
  return points;
}

/**
 * Drops points that sit within `toleranceM` metres of the line through their neighbours
 * (Douglas-Peucker), so a path keeps its shape with far fewer points. The ends always stay.
 */
export function simplifyPath(points: readonly PathPoint[], toleranceM: number): PathPoint[] {
  if (points.length <= 2 || !(toleranceM > 0)) return points.map((p) => [p[0], p[1]]);
  // Flat-earth metres around the path's own latitude: fine at these distances.
  const lat0 = (points[0]![0] * Math.PI) / 180;
  const kx = 111_320 * Math.cos(lat0);
  const ky = 110_540;
  const xy = points.map(([lat, lng]) => [lng * kx, lat * ky] as const);
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  const tol2 = toleranceM * toleranceM;
  while (stack.length > 0) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = xy[a]!;
    const [bx, by] = xy[b]!;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let worst = -1;
    let worstD = tol2;
    for (let k = a + 1; k < b; k++) {
      const [px, py] = xy[k]!;
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
      const ex = px - (ax + t * dx);
      const ey = py - (ay + t * dy);
      const d = ex * ex + ey * ey;
      if (d > worstD) {
        worstD = d;
        worst = k;
      }
    }
    if (worst > 0) {
      keep[worst] = 1;
      stack.push([a, worst], [worst, b]);
    }
  }
  return points.filter((_, k) => keep[k] === 1).map((p) => [p[0], p[1]]);
}

/** The length of a path in kilometres. */
export function pathKm(points: readonly PathPoint[]): number {
  let km = 0;
  for (let k = 1; k < points.length; k++) {
    const a = points[k - 1]!;
    const b = points[k]!;
    km += distanceKm({ lat: a[0], lng: a[1] }, { lat: b[0], lng: b[1] });
  }
  return km;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Trimmed again after the cut, so what comes out is something this would give back unchanged. */
function text(value: unknown): string | null {
  return typeof value === 'string' ? value.trim().slice(0, MAX_TEXT).trimEnd() : null;
}

function minutes(value: unknown): Minutes | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_MINUTES ? Math.round(value) : null;
}

function spot(value: unknown): { lat: number; lng: number } | null {
  if (!isRecord(value)) return null;
  const { lat, lng } = value;
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

function tidyLeg(value: unknown): RouteLeg | null {
  if (!isRecord(value)) return null;
  const mode = ROUTE_MODES.find((m) => m === value.mode) as RouteMode | undefined;
  const line = text(value.line);
  const code = text(value.code);
  const toward = text(value.toward);
  const operator = text(value.operator);
  const from = text(value.from);
  const to = text(value.to);
  const start = minutes(value.start);
  const end = minutes(value.end);
  const stops = typeof value.stops === 'number' && Number.isFinite(value.stops) && value.stops >= 0 ? Math.round(value.stops) : null;
  const color = value.color === null ? null : typeof value.color === 'string' && /^#[0-9a-f]{6}$/i.test(value.color) ? value.color.toLowerCase() : undefined;
  const path = typeof value.path === 'string' && value.path.length <= MAX_PATH_CHARS ? value.path : null;
  if (!mode || line === null || code === null || toward === null || operator === null || from === null || to === null) return null;
  if (start === null || end === null || end < start || stops === null || color === undefined || path === null) return null;
  return { mode, line, code, toward, operator, from, to, start, end, stops, color, path };
}

/**
 * A route as the model allows it, or null when it is not one: every leg well-formed and in
 * clock order. The result holds only the fields the model knows, in a fixed order.
 */
export function tidyRoute(value: unknown): EventRoute | null {
  if (!isRecord(value) || value.source !== 'transitous' || !isRealDate(value.date)) return null;
  const from = spot(value.from);
  const to = spot(value.to);
  if (!from || !to || !Array.isArray(value.legs) || value.legs.length === 0 || value.legs.length > MAX_LEGS) return null;
  const legs: RouteLeg[] = [];
  for (const raw of value.legs) {
    const leg = tidyLeg(raw);
    const prev = legs.at(-1);
    if (!leg || (prev && leg.start < prev.end)) return null;
    legs.push(leg);
  }
  return { source: 'transitous', date: value.date, from, to, legs };
}

type Spot = Pick<Place, 'lat' | 'lng'>;

/**
 * True when a saved route still runs between these two places: each is where it was (within
 * a few steps) when the route was found. A route that no longer fits is kept but not drawn.
 */
export function routeFits(route: EventRoute | null | undefined, from: Spot | null | undefined, to: Spot | null | undefined): route is EventRoute {
  if (!route || !from || !to) return false;
  const a = distanceKm(route.from, from);
  const b = distanceKm(route.to, to);
  return a <= ROUTE_MOVED_KM && b <= ROUTE_MOVED_KM;
}

/** When the route leaves and arrives, in the route day's minutes. */
export function routeSpan(route: EventRoute): { start: Minutes; end: Minutes } {
  return { start: route.legs[0]!.start, end: route.legs.at(-1)!.end };
}

/** Rides in the route, walks not counted. */
export function routeRides(route: Pick<EventRoute, 'legs'>): RouteLeg[] {
  return route.legs.filter((leg) => leg.mode !== 'walk');
}
