/**
 * Open-data place search, cached on disk: Photon, Nominatim and the GSI address search.
 * Every response is kept under the cache folder keyed by its URL, so a second run makes no
 * requests. Requests carry a generic User-Agent and nothing but the query text.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type Provider = 'photon' | 'nominatim' | 'gsi';

export const PROVIDERS: Provider[] = ['photon', 'nominatim', 'gsi'];

export interface Hit {
  provider: Provider;
  /** The name the provider shows first. */
  name: string;
  /** Every name the result carries (local, English, official…), for matching. */
  names: string[];
  lat: number;
  lng: number;
  /** "tourism=museum", "railway=station", "address"… */
  kind: string;
  /** Stable id of the underlying object, to spot duplicates across queries. */
  key: string;
  /** Short context for the report (district, city, prefecture). */
  context: string;
}

export interface Lookup {
  provider: Provider;
  query: string;
  url: string;
  /** False when the request failed; `error` says why. Failed lookups are not cached. */
  ok: boolean;
  error: string;
  fromCache: boolean;
  hits: Hit[];
}

export interface Bias {
  lat: number;
  lng: number;
}

const MIN_INTERVAL_MS: Record<Provider, number> = { photon: 600, nominatim: 1100, gsi: 600 };

export class GeoClient {
  readonly requests: Record<Provider, number> = { photon: 0, nominatim: 0, gsi: 0 };
  readonly cacheHits: Record<Provider, number> = { photon: 0, nominatim: 0, gsi: 0 };
  private lastAt: Record<Provider, number> = { photon: 0, nominatim: 0, gsi: 0 };

  private readonly cacheDir: string;
  private readonly userAgent: string;
  /** When true, a missing cache entry is an error instead of a request. */
  private readonly offline: boolean;

  constructor(cacheDir: string, userAgent: string, offline = false) {
    this.cacheDir = cacheDir;
    this.userAgent = userAgent;
    this.offline = offline;
  }

  photon(q: string, bias: Bias): Promise<Lookup> {
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=5&lang=en&lat=${bias.lat}&lon=${bias.lng}`;
    return this.lookup('photon', q, url, parsePhoton);
  }

  nominatim(q: string): Promise<Lookup> {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=jp&namedetails=1&q=${encodeURIComponent(q)}`;
    return this.lookup('nominatim', q, url, parseNominatim);
  }

  gsi(address: string): Promise<Lookup> {
    const url = `https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(address)}`;
    return this.lookup('gsi', address, url, parseGsi);
  }

  private async lookup(provider: Provider, query: string, url: string, parse: (body: unknown) => Hit[]): Promise<Lookup> {
    const base = { provider, query, url };
    const file = join(this.cacheDir, provider, `${createHash('sha256').update(url).digest('hex').slice(0, 32)}.json`);
    if (existsSync(file)) {
      this.cacheHits[provider]++;
      const cached = JSON.parse(readFileSync(file, 'utf8')) as { url: string; body: string };
      return { ...base, ok: true, error: '', fromCache: true, hits: parse(JSON.parse(cached.body)) };
    }
    if (this.offline) return { ...base, ok: false, error: 'not in cache (offline run)', fromCache: false, hits: [] };

    let error = '';
    for (let attempt = 0; attempt < 3; attempt++) {
      const wait = this.lastAt[provider] + MIN_INTERVAL_MS[provider] * (attempt + 1) - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      this.lastAt[provider] = Date.now();
      this.requests[provider]++;
      try {
        const res = await fetch(url, {
          headers: { 'User-Agent': this.userAgent, Accept: 'application/json' },
          signal: AbortSignal.timeout(20_000),
        });
        const body = await res.text();
        if (!res.ok) {
          error = `HTTP ${res.status}`;
          if (res.status === 429 || res.status >= 500) {
            await new Promise((r) => setTimeout(r, 5000));
            continue;
          }
          break;
        }
        const parsed: unknown = JSON.parse(body);
        mkdirSync(join(this.cacheDir, provider), { recursive: true });
        writeFileSync(file, JSON.stringify({ url, body }) + '\n');
        return { ...base, ok: true, error: '', fromCache: false, hits: parse(parsed) };
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
      }
    }
    return { ...base, ok: false, error, fromCache: false, hits: [] };
  }
}

type Json = Record<string, unknown>;

function str(v: unknown): string {
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
}

function uniq(xs: string[]): string[] {
  return [...new Set(xs.map((x) => x.trim()).filter(Boolean))];
}

function parsePhoton(body: unknown): Hit[] {
  const features = ((body as Json)?.features ?? []) as Json[];
  const hits: Hit[] = [];
  for (const f of features) {
    const p = (f.properties ?? {}) as Json;
    const coords = ((f.geometry as Json | undefined)?.coordinates ?? []) as number[];
    const [lng, lat] = coords;
    if (typeof lat !== 'number' || typeof lng !== 'number') continue;
    if (str(p.countrycode) && str(p.countrycode).toUpperCase() !== 'JP') continue;
    const name = str(p.name) || [str(p.street), str(p.housenumber)].filter(Boolean).join(' ');
    hits.push({
      provider: 'photon',
      name,
      names: uniq([name]),
      lat,
      lng,
      kind: `${str(p.osm_key)}=${str(p.osm_value)}`,
      key: `${str(p.osm_type)}${str(p.osm_id)}`,
      context: uniq([str(p.locality), str(p.district), str(p.city), str(p.state)]).join(', '),
    });
  }
  return hits;
}

function parseNominatim(body: unknown): Hit[] {
  const rows = (Array.isArray(body) ? body : []) as Json[];
  const hits: Hit[] = [];
  for (const r of rows) {
    const lat = Number(r.lat);
    const lng = Number(r.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const details = (r.namedetails ?? {}) as Json;
    const name = str(r.name) || str(r.display_name).split(',')[0] || '';
    const detailNames = Object.entries(details)
      .filter(([k]) => /^(name|official_name|alt_name|short_name|old_name|brand)(:(en|ja|ja-Latn|ja_rm|ja-Hira|ja_kana))?$/.test(k))
      .map(([, v]) => str(v));
    hits.push({
      provider: 'nominatim',
      name,
      names: uniq([name, ...detailNames]),
      lat,
      lng,
      kind: `${str(r.category)}=${str(r.type)}`,
      key: `${str(r.osm_type).charAt(0).toUpperCase()}${str(r.osm_id)}`,
      context: str(r.display_name).split(',').slice(1, 4).map((s) => s.trim()).join(', '),
    });
  }
  return hits;
}

function parseGsi(body: unknown): Hit[] {
  const rows = (Array.isArray(body) ? body : []) as Json[];
  const hits: Hit[] = [];
  for (const r of rows) {
    const coords = ((r.geometry as Json | undefined)?.coordinates ?? []) as number[];
    const [lng, lat] = coords;
    if (typeof lat !== 'number' || typeof lng !== 'number') continue;
    const title = str((r.properties as Json | undefined)?.title);
    hits.push({ provider: 'gsi', name: title, names: [title], lat, lng, kind: 'address', key: `gsi:${title}`, context: '' });
  }
  return hits;
}
