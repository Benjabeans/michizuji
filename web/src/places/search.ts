/**
 * Place search behind one small interface. Three public services are called straight from the
 * browser (there is no server yet); each takes an injectable `fetch` so tests never touch the
 * network.
 *
 * - Photon (komoot's public server): made for search-as-you-type. Asked twice in parallel, once
 *   in English and once in local script, to fill `nameLocal`. Its reverse endpoint names a point
 *   on the map (reverse.ts).
 * - Nominatim (OpenStreetMap Foundation): its usage policy
 *   (https://operations.osmfoundation.org/policies/nominatim/) forbids autocomplete and allows at
 *   most one request per second for the whole app. Call it only on an explicit action; requests
 *   go through one queue, started at least 1.1 s apart. The browser sends the page origin as the
 *   Referer, which the policy asks for.
 * - GSI address search (Geospatial Information Authority of Japan): Japanese street addresses
 *   only. Not a documented public API; GSI may change it without notice.
 *
 * Only the query text and the bias point (rounded to 0.01°) are sent; the reverse lookup sends
 * only the point (rounded to 5 decimals, about a metre). Answers are kept in memory per provider,
 * query, limit and rounded bias (per rounded point for the reverse lookup). Distances are worked
 * out locally.
 */
import { distanceKm } from '@shared';
import { isShortMapsLink, looksLikeUrl, parseLatLng } from '../panels/settings/parse.ts';
import { createGate, isAbortError, type Gate } from './gate.ts';
import { cleanName, detailLine, fold, isMinorKind, kindLabel, looksLikeJapaneseAddress, nameKey, similarNames } from './text.ts';

export { isAbortError, isShortMapsLink, looksLikeJapaneseAddress };

export interface PlaceHit {
  /** Stable within a result list. */
  id: string;
  name: string;
  /** Name in local script when it differs from `name`, else ''. */
  nameLocal: string;
  /** One line that tells results apart: "Station, Chiyoda, Tokyo". */
  detail: string;
  lat: number;
  lng: number;
  source: 'photon' | 'nominatim' | 'gsi' | 'coords' | 'link';
  /** Straight-line distance from the bias point, when there is one. */
  km: number | null;
  /** The pasted Google Maps address, for `source: 'link'` (worth keeping as the place's link). */
  url?: string;
}

export interface SearchOptions {
  near?: { lat: number; lng: number } | null;
  signal?: AbortSignal;
  limit?: number;
}

export interface PlaceSearch {
  readonly id: string;
  search(query: string, options?: SearchOptions): Promise<PlaceHit[]>;
}

/** The part of `fetch` the providers use. */
export type FetchLike = (url: string, init: { signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface ProviderOptions {
  fetch?: FetchLike;
  /** The endpoint, to switch to a proxy or another server without touching callers. */
  url?: string;
  /** Answers kept in memory. */
  cacheSize?: number;
}

export const browserFetch: FetchLike = (url, init) => globalThis.fetch(url, init);

// ---------------------------------------------------------------------------------------------
// Small readers for untrusted JSON
// ---------------------------------------------------------------------------------------------

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
const validLatLng = (lat: number | null, lng: number | null): lat is number => lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

/** `local` when it is a different name from `name`, else ''. */
function otherName(local: string, name: string): string {
  return local && nameKey(local) !== nameKey(name) ? local : '';
}

interface Ranked {
  hit: PlaceHit;
  minor: boolean;
}

/** Keeps the service's order, but moves paths, stops, entrances and car parks below the rest. */
function sinkMinor(items: Ranked[]): PlaceHit[] {
  return [...items.filter((r) => !r.minor), ...items.filter((r) => r.minor)].map((r) => r.hit);
}

const OSM_LETTER: Record<string, string> = { node: 'N', way: 'W', relation: 'R', n: 'N', w: 'W', r: 'R' };
function osmRef(type: unknown, id: unknown): string | null {
  const letter = OSM_LETTER[str(type).toLowerCase()];
  const n = str(id);
  return letter && /^\d+$/.test(n) ? `${letter}${n}` : null;
}

// ---------------------------------------------------------------------------------------------
// Parsers
// ---------------------------------------------------------------------------------------------

function photonFeatures(json: unknown): Obj[] {
  const list = obj(json).features;
  return Array.isArray(list) ? list.map(obj) : [];
}

/** What a Photon feature is: its OpenStreetMap tag, Photon's grade for it ("house", "street", "city", ...) and its own name ('' when it has none). */
export interface PhotonKind {
  key: string;
  value: string;
  type: string;
  name: string;
}

/**
 * Photon's GeoJSON answer as hits. `local` is the same search asked with `lang=default`, whose
 * names (matched by OpenStreetMap object) become `nameLocal`. `keep`, when given, drops the
 * features it says no to.
 */
export function parsePhoton(json: unknown, local?: unknown, keep?: (kind: PhotonKind) => boolean): PlaceHit[] {
  const localNames = new Map<string, string>();
  for (const f of photonFeatures(local)) {
    const p = obj(f.properties);
    const ref = osmRef(p.osm_type, p.osm_id);
    if (ref && str(p.name)) localNames.set(ref, str(p.name));
  }
  const seen = new Set<string>();
  const out: Ranked[] = [];
  for (const f of photonFeatures(json)) {
    const p = obj(f.properties);
    const c = obj(f.geometry).coordinates;
    const lng = num(Array.isArray(c) ? c[0] : null);
    const lat = num(Array.isArray(c) ? c[1] : null);
    if (!validLatLng(lat, lng)) continue;
    const key = str(p.osm_key);
    const value = str(p.osm_value);
    if (keep && !keep({ key, value, type: str(p.type), name: str(p.name) })) continue;
    const ref = osmRef(p.osm_type, p.osm_id) ?? `${lat},${lng}`;
    // Photon lists one object once per tag it matched (a tower that is also a viewpoint).
    if (seen.has(ref)) continue;
    const raw = str(p.name) || [str(p.street), str(p.housenumber)].filter(Boolean).join(' ') || str(p.city) || str(p.state);
    if (!raw) continue;
    seen.add(ref);
    const name = cleanName(raw);
    const town = str(p.city) || str(p.county) || str(p.state);
    out.push({
      hit: {
        id: `photon:${ref}`,
        name,
        nameLocal: otherName(cleanName(localNames.get(ref) ?? ''), name),
        detail: detailLine([key ? kindLabel(key, value) : '', str(p.district) || str(p.locality), town, town ? '' : str(p.country)], name),
        lat,
        lng: lng!,
        source: 'photon',
        km: null,
      },
      minor: isMinorKind(key, value),
    });
  }
  return sinkMinor(out);
}

/** Nominatim's jsonv2 answer (with namedetails and addressdetails) as hits. */
export function parseNominatim(json: unknown): PlaceHit[] {
  if (!Array.isArray(json)) return [];
  const seen = new Set<string>();
  const out: Ranked[] = [];
  for (const item of json) {
    const r = obj(item);
    const lat = num(r.lat);
    const lng = num(r.lon);
    if (!validLatLng(lat, lng)) continue;
    const ref = osmRef(r.osm_type, r.osm_id) ?? `${lat},${lng}`;
    if (seen.has(ref)) continue;
    const names = obj(r.namedetails);
    const a = obj(r.address);
    // `name` is already in the asked language when the place has one; namedetails.name is the local name.
    const local = str(names.name) || str(names['name:ja']);
    const raw = str(r.name) || str(names['name:en']) || local || str(r.display_name).split(',')[0]!.trim();
    if (!raw) continue;
    seen.add(ref);
    const name = cleanName(raw);
    const key = str(r.category);
    const value = str(r.type);
    const area = str(a.suburb) || str(a.quarter) || str(a.city_district) || str(a.neighbourhood);
    const town = str(a.city) || str(a.town) || str(a.village) || str(a.municipality) || str(a.county) || str(a.province) || str(a.state);
    out.push({
      hit: {
        id: `nominatim:${ref}`,
        name,
        nameLocal: otherName(cleanName(local), name),
        detail: detailLine([key ? kindLabel(key, value) : '', area, town, town ? '' : str(a.country)], name),
        lat,
        lng: lng!,
        source: 'nominatim',
        km: null,
      },
      minor: isMinorKind(key, value),
    });
  }
  return sinkMinor(out);
}

/** GSI address search's answer (GeoJSON features, `[lng, lat]`, `properties.title`) as hits. */
export function parseGsi(json: unknown): PlaceHit[] {
  if (!Array.isArray(json)) return [];
  const seen = new Set<string>();
  const out: PlaceHit[] = [];
  for (const item of json) {
    const f = obj(item);
    const c = obj(f.geometry).coordinates;
    const lng = num(Array.isArray(c) ? c[0] : null);
    const lat = num(Array.isArray(c) ? c[1] : null);
    const title = fold(str(obj(f.properties).title));
    if (!validLatLng(lat, lng) || !title || seen.has(title)) continue;
    seen.add(title);
    out.push({ id: `gsi:${title}`, name: title, nameLocal: '', detail: 'Address', lat, lng: lng!, source: 'gsi', km: null });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Providers
// ---------------------------------------------------------------------------------------------

/** The bias point as sent and as part of the cache key: 0.01° (about 1 km). */
function roundBias(near: SearchOptions['near']): { lat: number; lng: number } | null {
  if (!near || !Number.isFinite(near.lat) || !Number.isFinite(near.lng)) return null;
  return { lat: Math.round(near.lat * 100) / 100, lng: Math.round(near.lng * 100) / 100 };
}

function withKm(hits: readonly PlaceHit[], near: SearchOptions['near']): PlaceHit[] {
  return hits.map((h) => ({ ...h, km: near ? distanceKm(near, h) : null }));
}

function clampLimit(limit: number | undefined, fallback: number, max: number): number {
  return Math.min(max, Math.max(1, Math.round(limit ?? fallback)));
}

/** The last `size` answers, least recently used dropped first. `get` is undefined for a miss, so `null` can be kept. */
export function memo<T>(size: number) {
  const m = new Map<string, T>();
  return {
    get(key: string): T | undefined {
      if (!m.has(key)) return undefined;
      const v = m.get(key)!;
      m.delete(key);
      m.set(key, v);
      return v;
    },
    set(key: string, v: T) {
      m.set(key, v);
      if (m.size > size) m.delete(m.keys().next().value!);
    },
  };
}

function cacheKey(q: string, limit: number, bias: { lat: number; lng: number } | null): string {
  return `${q.toLowerCase()}|${limit}|${bias ? `${bias.lat},${bias.lng}` : '-'}`;
}

async function getJson(f: FetchLike, url: string, signal: AbortSignal | undefined): Promise<unknown> {
  const res = await f(url, signal ? { signal } : {});
  if (!res.ok) throw new Error(`Search answered ${res.status}`);
  return res.json();
}

export function query(params: Record<string, string | number | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) p.set(k, String(v));
  return p.toString();
}

/**
 * Wraps a request so that an empty query costs nothing, a repeated one is answered from memory,
 * and an aborted one never fills the cache.
 */
function provider(
  id: string,
  cacheSize: number,
  fallbackLimit: number,
  maxLimit: number,
  /** False for a service that takes no bias point: the cache then ignores it too. */
  biased: boolean,
  request: (q: string, limit: number, bias: { lat: number; lng: number } | null, signal: AbortSignal | undefined) => Promise<PlaceHit[]>,
): PlaceSearch {
  const cache = memo<PlaceHit[]>(cacheSize);
  return {
    id,
    async search(text, options = {}) {
      const { signal, near } = options;
      signal?.throwIfAborted();
      const q = fold(text);
      if (!q) return [];
      const limit = clampLimit(options.limit, fallbackLimit, maxLimit);
      const bias = biased ? roundBias(near) : null;
      const key = cacheKey(q, limit, bias);
      let hits = cache.get(key);
      if (!hits) {
        hits = await request(q, limit, bias, signal);
        signal?.throwIfAborted();
        cache.set(key, hits);
      }
      return withKm(hits, near);
    },
  };
}

/**
 * One Photon question asked in parallel in English and, unless `localNames` is false, in local
 * script (`lang=default`): the two answers for `parsePhoton`. Local names are a bonus: their
 * failure (other than an abort) gives `undefined` instead of failing the question.
 */
export function askPhoton(f: FetchLike, url: (lang: 'en' | 'default') => string, signal: AbortSignal | undefined, localNames = true): Promise<[unknown, unknown]> {
  return Promise.all([
    getJson(f, url('en'), signal),
    localNames
      ? getJson(f, url('default'), signal).catch((e: unknown) => {
          if (isAbortError(e)) throw e;
          return undefined;
        })
      : undefined,
  ]);
}

/** Photon. `localNames: false` skips the second, local-script request. */
export function createPhoton(o: ProviderOptions & { localNames?: boolean } = {}): PlaceSearch {
  const f = o.fetch ?? browserFetch;
  const base = o.url ?? 'https://photon.komoot.io/api/';
  const localNames = o.localNames ?? true;
  return provider('photon', o.cacheSize ?? 100, 8, 20, true, async (q, limit, bias, signal) => {
    const url = (lang: string) => `${base}?${query({ q, limit, lang, lat: bias?.lat, lon: bias?.lng })}`;
    const [main, local] = await askPhoton(f, url, signal, localNames);
    return parsePhoton(main, local);
  });
}

/** Nominatim, behind a queue that starts requests at least `gapMs` (1100) apart. */
export function createNominatim(o: ProviderOptions & { gapMs?: number; gate?: Gate } = {}): PlaceSearch {
  const f = o.fetch ?? browserFetch;
  const base = o.url ?? 'https://nominatim.openstreetmap.org/search';
  const gate = o.gate ?? createGate(o.gapMs ?? 1100);
  return provider('nominatim', o.cacheSize ?? 100, 8, 40, true, async (q, limit, bias, signal) => {
    // A box about 50 km across around the bias point, preferred but not a limit.
    let viewbox: string | undefined;
    if (bias) {
      const dy = 0.25;
      const dx = dy / Math.max(0.2, Math.cos((bias.lat * Math.PI) / 180));
      const r = (n: number) => Math.round(n * 1000) / 1000;
      viewbox = [r(bias.lng - dx), r(bias.lat + dy), r(bias.lng + dx), r(bias.lat - dy)].join(',');
    }
    const url = `${base}?${query({ format: 'jsonv2', limit, q, 'accept-language': 'en', namedetails: 1, addressdetails: 1, viewbox })}`;
    return parseNominatim(await gate(() => getJson(f, url, signal), signal));
  });
}

/** GSI address search. Text that doesn't read as a Japanese street address is not sent. */
export function createGsiAddress(o: ProviderOptions = {}): PlaceSearch {
  const f = o.fetch ?? browserFetch;
  const base = o.url ?? 'https://msearch.gsi.go.jp/address-search/AddressSearch';
  const inner = provider('gsi', o.cacheSize ?? 50, 5, 20, false, async (q, limit, _bias, signal) =>
    parseGsi(await getJson(f, `${base}?${query({ q })}`, signal)).slice(0, limit),
  );
  return {
    id: inner.id,
    search: async (text, options) => (looksLikeJapaneseAddress(text) ? inner.search(text, options) : []),
  };
}

export const photon: PlaceSearch = createPhoton();
export const nominatim: PlaceSearch = createNominatim();
export const gsiAddress: PlaceSearch = createGsiAddress();

// ---------------------------------------------------------------------------------------------
// Pasted coordinates and links
// ---------------------------------------------------------------------------------------------

function decode(s: string): string {
  try {
    return decodeURIComponent(s.replace(/\+/g, ' '));
  } catch {
    return s.replace(/\+/g, ' ');
  }
}

/** "35.6812, 139.7671": at most five decimals (about a metre), as typed when shorter. */
export function coordsText(lat: number, lng: number): string {
  const f = (n: number) => String(Number(n.toFixed(5)));
  return `${f(lat)}, ${f(lng)}`;
}

function mapsPath(text: string): { kind: 'place' | 'search'; name: string } | null {
  const m = /\/maps\/(place|search)\/([^/?#@]+)/i.exec(text);
  if (!m) return null;
  const name = cleanName(decode(m[2]!));
  return { kind: m[1]!.toLowerCase() as 'place' | 'search', name: name && !parseLatLng(name) ? name : '' };
}

/**
 * The place name in a Google Maps link's `/place/<name>/` (or `/search/<name>/`) part, URL-decoded
 * with `+` as spaces. '' when there is none.
 */
export function nameFromMapsLink(text: string): string {
  const s = text.trim();
  return looksLikeUrl(s) ? (mapsPath(s)?.name ?? '') : '';
}

/** Coordinates or a Google Maps link typed or pasted as the query. Null when it is neither. */
export function hitFromText(text: string): PlaceHit | null {
  const s = text.trim();
  if (!s || isShortMapsLink(s)) return null;
  const at = parseLatLng(s);
  if (!at) return null;
  const link = looksLikeUrl(s);
  const path = link ? mapsPath(s) : null;
  // A search link's @lat,lng is where the map was looking, not a place: search its words instead.
  if (path?.kind === 'search' && path.name && !/!3d/.test(s) && !/[?&](?:q|query|ll)=/i.test(s)) return null;
  const pos = coordsText(at.lat, at.lng);
  const name = path?.name ?? '';
  return {
    id: `${link ? 'link' : 'coords'}:${at.lat},${at.lng}`,
    name: name || pos,
    nameLocal: '',
    detail: name ? `Pin at ${pos}` : link ? 'From the Google Maps link' : 'Coordinates',
    lat: at.lat,
    lng: at.lng,
    source: link ? 'link' : 'coords',
    km: null,
    ...(link ? { url: s } : {}),
  };
}

// ---------------------------------------------------------------------------------------------
// Merging
// ---------------------------------------------------------------------------------------------

const DUPLICATE_KM = 0.06;

/** The same OpenStreetMap object found by two services (Photon is built from Nominatim's data). */
function sameObject(a: PlaceHit, b: PlaceHit): boolean {
  const osm = (h: PlaceHit) => (h.source === 'photon' || h.source === 'nominatim' ? h.id.slice(h.id.indexOf(':') + 1) : null);
  const x = osm(a);
  return x !== null && x === osm(b);
}

function isDuplicate(a: PlaceHit, b: PlaceHit): boolean {
  if (sameObject(a, b)) return true;
  return distanceKm(a, b) <= DUPLICATE_KM && similarNames(a, b);
}

/** Higher is a more useful name: both scripts known, no bracketed notes, no joined values. */
function nameScore(h: PlaceHit): number {
  return (h.nameLocal ? 2 : 0) - (/[()（）]/.test(h.name) ? 1 : 0) - (h.name.includes(', ') ? 1 : 0) + (h.detail ? 0.5 : 0);
}

/** Merges lists from several providers: drops near-duplicates (same spot within ~60 m and similar name), keeps the better-named one, orders by relevance then distance. */
export function mergeHits(lists: PlaceHit[][]): PlaceHit[] {
  interface Entry {
    hit: PlaceHit;
    /** Position in its own provider's list: that provider's relevance. */
    rank: number;
    order: number;
  }
  const kept: Entry[] = [];
  let order = 0;
  for (const list of lists) {
    list.forEach((hit, rank) => {
      const entry: Entry = { hit, rank, order: order++ };
      const i = kept.findIndex((k) => isDuplicate(k.hit, hit));
      if (i < 0) {
        kept.push(entry);
        return;
      }
      const old = kept[i]!;
      const winner = nameScore(hit) > nameScore(old.hit) ? hit : old.hit;
      const loser = winner === hit ? old.hit : hit;
      const nameLocal = winner.nameLocal || otherName(loser.nameLocal, winner.name);
      kept[i] = { hit: nameLocal === winner.nameLocal ? winner : { ...winner, nameLocal }, rank: Math.min(old.rank, rank), order: old.order };
    });
  }
  // Pasted coordinates and links first; then each provider's best before its second best, and so
  // on; nearer first among equals.
  const tier = (h: PlaceHit) => (h.source === 'coords' || h.source === 'link' ? 0 : 1);
  const far = (h: PlaceHit) => (h.km === null || !Number.isFinite(h.km) ? Infinity : h.km);
  kept.sort((a, b) => tier(a.hit) - tier(b.hit) || a.rank - b.rank || far(a.hit) - far(b.hit) || a.order - b.order);
  // Ids stay unique even if two providers happened to produce the same one.
  const ids = new Set<string>();
  return kept.map(({ hit }) => {
    let id = hit.id;
    for (let n = 2; ids.has(id); n++) id = `${hit.id}#${n}`;
    ids.add(id);
    return id === hit.id ? hit : { ...hit, id };
  });
}
