/**
 * What is at a point on the map, for naming a place added there: the nearest thing with a real
 * name, from Photon's reverse endpoint on the same public server the search uses (search.ts).
 * Asked twice in parallel, in English and in local script, to fill `nameLocal`.
 *
 * Only the point (rounded to 5 decimals, about a metre), the language, a small limit and a radius
 * are sent. Answers are kept in memory per rounded point. Distances are worked out locally.
 */
import { distanceKm } from '@shared';
import { askPhoton, browserFetch, memo, parsePhoton, query, type PhotonKind, type PlaceHit, type ProviderOptions } from './search.ts';
import { isMinorKind } from './text.ts';

/** What is at a point: the nearest thing with a name. */
export interface SpotName {
  name: string;
  /** Name in local script when it differs from `name`, else ''. */
  nameLocal: string;
  /** One line that tells places apart, as `PlaceHit.detail`: "Tower, Minato, Tokyo". */
  detail: string;
}

export interface SpotLookup {
  readonly id: string;
  /** The nearest named thing at the point, or null when nothing near it has a name. Rejects when the request fails or is aborted. */
  nameAt(at: { lat: number; lng: number }, options?: { signal?: AbortSignal }): Promise<SpotName | null>;
}

/** How far from the point a thing may be and still be what is there: about 60 m. */
const REACH_KM = 0.06;
/** Results asked for: the nearest few, enough that roads and areas among them leave a place. */
const LIMIT = 10;

/** Photon's grades for roads and areas. 'house' (shops, buildings, addresses) and 'other' (parks, peaks) can be places. */
const ROAD_OR_AREA_TYPES = new Set(['street', 'locality', 'district', 'city', 'county', 'state', 'country']);
/** OpenStreetMap keys of roads (and what stands on them), areas and bare addresses (`place=house`). */
const ROAD_OR_AREA_KEYS = new Set(['highway', 'place', 'boundary', 'landuse']);
/** The railway things that are places; the rest are lines, crossings and signals. */
const STATIONS = new Set(['station', 'halt', 'tram_stop']);
const WATER_LINES = new Set(['river', 'stream', 'canal', 'ditch', 'drain']);

/**
 * A thing a person would call a place: it has a name with a letter in it (not a bare number), and
 * it is not a road, a line, an area (city, ward, district, prefecture, country), an address, or a
 * minor spot such as an entrance, platform, stop or car park.
 */
function isSpot(k: PhotonKind): boolean {
  if (!/\p{L}/u.test(k.name)) return false;
  if (ROAD_OR_AREA_TYPES.has(k.type) || ROAD_OR_AREA_KEYS.has(k.key)) return false;
  if (k.key === 'railway' && !STATIONS.has(k.value)) return false;
  if (k.key === 'waterway' && WATER_LINES.has(k.value)) return false;
  return !isMinorKind(k.key, k.value);
}

/** The point as sent and as the cache key: 5 decimals, longitude brought into -180..180 (a map shows the world more than once). */
function roundPoint(at: { lat: number; lng: number }): { lat: number; lng: number } | null {
  if (!Number.isFinite(at.lat) || !Number.isFinite(at.lng) || Math.abs(at.lat) > 90) return null;
  const r = (n: number) => Math.round(n * 1e5) / 1e5;
  return { lat: r(at.lat), lng: r(((((at.lng + 180) % 360) + 360) % 360) - 180) };
}

function nearest(hits: readonly PlaceHit[], at: { lat: number; lng: number }): SpotName | null {
  let best: { hit: PlaceHit; km: number } | null = null;
  for (const hit of hits) {
    const km = distanceKm(at, hit);
    if (km <= REACH_KM && (!best || km < best.km)) best = { hit, km };
  }
  return best && { name: best.hit.name, nameLocal: best.hit.nameLocal, detail: best.hit.detail };
}

/**
 * Photon's reverse endpoint. A repeated point is answered from memory; an aborted or failed
 * request never fills it, and nor does an answer whose local-script names did not come, so the
 * next ask tries for them again.
 */
export function createPhotonReverse(o: ProviderOptions = {}): SpotLookup {
  const f = o.fetch ?? browserFetch;
  const base = o.url ?? 'https://photon.komoot.io/reverse';
  const cache = memo<SpotName | null>(o.cacheSize ?? 50);
  return {
    id: 'photon',
    async nameAt(at, options = {}) {
      const { signal } = options;
      signal?.throwIfAborted();
      const point = roundPoint(at);
      if (!point) return null;
      const key = `${point.lat},${point.lng}`;
      let spot = cache.get(key);
      if (spot === undefined) {
        const url = (lang: string) => `${base}?${query({ lat: point.lat, lon: point.lng, lang, limit: LIMIT, radius: REACH_KM })}`;
        const [main, local] = await askPhoton(f, url, signal);
        signal?.throwIfAborted();
        spot = nearest(parsePhoton(main, local, isSpot), point);
        if (local !== undefined) cache.set(key, spot);
      }
      return spot && { ...spot };
    },
  };
}

let lookup: SpotLookup = createPhotonReverse();

/** The nearest named thing at the point, from the lookup the app uses. */
export function nameAt(at: { lat: number; lng: number }, options?: { signal?: AbortSignal }): Promise<SpotName | null> {
  return lookup.nameAt(at, options);
}

/** For tests and another server: the lookup `nameAt` uses. */
export function configureSpot(options: { lookup?: SpotLookup }): void {
  if (options.lookup) lookup = options.lookup;
}
