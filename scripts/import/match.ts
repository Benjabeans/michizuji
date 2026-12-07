/**
 * Deciding whether a search result is the place we asked for. A result is accepted only when
 * it is near the place's expected area and its name plausibly matches; a wrong pin is worse
 * than no pin, so anything ambiguous is turned down.
 */
import type { Hit, Lookup, Provider } from './geocode.ts';

export type QueryKind = 'name' | 'local' | 'name+city' | 'local+city' | 'hand';

export interface Query {
  q: string;
  kind: QueryKind;
}

export interface PlaceSpec {
  id: string;
  label: string;
  /** Names a result may carry to count as this place. */
  match: string[];
  center: { lat: number; lng: number };
  radiusKm: number;
  /** Where the center comes from, for the report (a city, a district). */
  areaLabel: string;
  queries: Query[];
  /** A Japanese street address, searched with GSI. */
  address: string;
  /** True for stations: transport results are then the right kind, not a near miss. */
  station: boolean;
  /** True for restaurants, cafés and shops for food: other kinds of result are turned down. */
  food: boolean;
  /** Words too common in this area to tell two places apart ("hakodate"). */
  generic: string[];
  /** Result ids a person checked and found to be a different place, with the reason. */
  reject: Record<string, string>;
}

export interface Candidate {
  hit: Hit;
  query: string;
  queryKind: QueryKind;
  distKm: number;
  score: number;
  /** Empty when the candidate passes on its own. */
  problem: string;
}

export interface Outcome {
  provider: Provider;
  queries: number;
  failed: number;
  candidates: Candidate[];
  best: Candidate | null;
  accepted: boolean;
  /** Why nothing was accepted. Empty when accepted. */
  reason: string;
}

/** Lowercase, width-folded, accents dropped, letters and digits only. */
export function normalizeName(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}]/gu, '');
}

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

const GENERIC_WORDS = new Set([
  'the', 'and', 'of', 'hotel', 'park', 'museum', 'station', 'restaurant', 'cafe', 'coffee', 'shop',
  'store', 'tower', 'church', 'hall', 'slope', 'beach', 'sushi', 'ramen', 'soba', 'onsen', 'art',
  'old', 'public', 'ward', 'city', 'square', 'market', 'morning', 'bay', 'area', 'specialty', 'house',
  'japan', 'japanese', 'curry', 'soup', 'yakiniku', 'branch', 'main',
]);

/** Words that only say which branch or which town: a name missing them is still the same place. */
const BRANCH_WORDS = ['本店', '支店', '店', '市', '区', 'honten', 'branch', 'the'];

function tokens(s: string, generic: Set<string>): Set<string> {
  const words = s
    .normalize('NFKC')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !GENERIC_WORDS.has(w) && !generic.has(w));
  return new Set(words);
}

function longEnough(s: string): boolean {
  return s.length >= (CJK.test(s) ? 2 : 4);
}

/** True when nothing but area and branch words is left. */
function onlyIgnorable(rest: string, ignorable: string[]): boolean {
  let r = rest;
  for (const w of ignorable) r = r.split(w).join('');
  return r === '';
}

/**
 * How well a result's name agrees with one of the place's names:
 * 3 equal; 2 the result drops only area or branch words ("Kato" for "Kato Honten");
 * 1.5 the result adds words ("X Park Office", "North X Station"), so it may be part of the place
 * or another place; 1 the result is a less specific name ("Riverside" for "Hotel Riverside") or
 * they share a distinctive word; 0 unrelated. Very short names only count when equal.
 */
export function pairScore(hitName: string, placeName: string, generic: Set<string>, ignorable: string[]): number {
  const x = normalizeName(hitName);
  const y = normalizeName(placeName);
  if (!x || !y) return 0;
  if (x === y) return 3;
  if (longEnough(x) && y.includes(x)) return onlyIgnorable(y.replace(x, ''), ignorable) ? 2 : 1;
  if (longEnough(y) && x.includes(y)) return 1.5;
  const ta = tokens(hitName, generic);
  const tb = tokens(placeName, generic);
  if (ta.size && tb.size) {
    let shared = 0;
    for (const t of ta) if (tb.has(t)) shared++;
    if (shared > 0 && shared / Math.min(ta.size, tb.size) >= 1) return 1;
  }
  return 0;
}

/**
 * The best agreement over all names, plus a hair for each further name that also matches, so
 * of two equal results the one carrying more of the place's names wins (a branch also tagged "Kato Honten").
 */
export function nameScore(hitNames: string[], match: string[], generic: Set<string>, ignorable: string[]): number {
  const per = hitNames.map((h) => Math.max(0, ...match.map((m) => pairScore(h, m, generic, ignorable))));
  const best = Math.max(0, ...per);
  const support = per.filter((p) => p >= 1.5).length;
  return best + (best >= 1.5 ? 0.01 * Math.max(0, support - 1) : 0);
}

export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

const STATION = /^(railway=(station|halt)|public_transport=station|building=train_station)$/;
const TRANSPORT =
  /^(highway=bus_stop|public_transport=.*|railway=(station|halt|stop|tram_stop|subway_entrance|platform)|aerialway=station|amenity=(bus_station|parking.*|taxi|bicycle_rental|bicycle_parking))$/;
const FOOD = /^(amenity=(restaurant|fast_food|cafe|food_court|bar|pub|ice_cream|biergarten)|shop=(confectionery|pastry|bakery|deli|coffee|tea|chocolate|ice_cream))$/;

/**
 * Results that merely carry the place's name: a bus stop, a road, a map board, a bike dock, a
 * district. They lose points so the place itself wins, and alone they fall short.
 */
function kindPenalty(kind: string, station: boolean): number {
  if (station && STATION.test(kind)) return 0;
  if (TRANSPORT.test(kind)) return station ? 1 : 1.5;
  if (/^(highway|junction)=/.test(kind)) return 1;
  if (/^information=/.test(kind)) return 1;
  if (/^(place|landuse)=/.test(kind)) return 0.5;
  return 0;
}

/** Results this far apart are taken to be two different places. */
const SAME_SPOT_KM = 0.4;
/** Big stations sprawl: their entrances and concourses are one place. */
const SAME_STATION_KM = 0.8;
/** A partial name is accepted only when the expected area is this tight. */
const TIGHT_AREA_KM = 10;

/** Address results: the address with numbers folded, compared from the left. */
function addressScore(hitTitle: string, address: string): number {
  const fold = (s: string): string =>
    normalizeName(s)
      .replace(/丁目|番地?|号/g, '')
      .replace(/[一二三四五六七八九〇十]+/g, (k) => String(kanjiNumber(k)));
  const h = fold(hitTitle);
  const a = fold(address);
  if (!h || !a) return 0;
  if (h === a) return 3;
  // GSI returns the nearest known block; a prefix that reaches past the town name is a match.
  if (a.startsWith(h) && h.length >= a.length - 4) return 2.5;
  if (a.startsWith(h)) return 1;
  return 0;
}

function kanjiNumber(k: string): number {
  const digit: Record<string, number> = { 〇: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  if (!k.includes('十')) return Number([...k].map((c) => digit[c] ?? 0).join(''));
  const [tens = '', ones = ''] = k.split('十');
  return (tens ? (digit[tens] ?? 1) : 1) * 10 + (ones ? (digit[ones] ?? 0) : 0);
}

export function evaluate(spec: PlaceSpec, provider: Provider, lookups: Lookup[]): Outcome {
  const generic = new Set(spec.generic.map((g) => normalizeName(g)));
  const ignorable = [...new Set([...spec.generic, ...BRANCH_WORDS].map(normalizeName))].filter(Boolean).sort((a, b) => b.length - a.length);
  const kindOf = new Map(spec.queries.map((q) => [q.q, q.kind] as const));
  const tight = spec.radiusKm <= TIGHT_AREA_KM;
  const seen = new Map<string, Candidate>();
  for (const lk of lookups) {
    for (const hit of lk.hits) {
      if (seen.has(hit.key)) continue;
      const distKm = distanceKm(spec.center, hit);
      let score: number;
      if (provider === 'gsi') score = addressScore(hit.name, spec.address);
      else {
        // Japanese station nodes carry the bare name ("X"); compare them as "X駅" and "X Station".
        const names = spec.station && STATION.test(hit.kind) ? [...hit.names, ...hit.names.flatMap((n) => [`${n}駅`, `${n} Station`])] : hit.names;
        score = nameScore(names, spec.match, generic, ignorable) - kindPenalty(hit.kind, spec.station);
      }
      let problem = '';
      if (spec.reject[hit.key]) problem = spec.reject[hit.key]!;
      else if (distKm > spec.radiusKm) problem = `${fmtKm(distKm)} from the expected area (limit ${spec.radiusKm} km)`;
      else if (provider !== 'gsi' && spec.food && !FOOD.test(hit.kind)) problem = `not a place to eat (“${hit.name}”, ${hit.kind})`;
      else if (score < 1.5 || (score < 2 && !tight)) {
        problem = score <= 0 ? `name does not match (“${hit.name}”, ${hit.kind})` : `name only partly matches (“${hit.name}”, ${hit.kind})`;
      }
      seen.set(hit.key, { hit, query: lk.query, queryKind: kindOf.get(lk.query) ?? 'hand', distKm, score, problem });
    }
  }
  const candidates = [...seen.values()];
  const failed = lookups.filter((l) => !l.ok).length;
  const base = { provider, queries: lookups.length, failed, candidates };
  if (!lookups.length) return { ...base, best: null, accepted: false, reason: 'not tried' };
  if (!candidates.length) return { ...base, best: null, accepted: false, reason: failed ? 'requests failed' : 'no results' };

  const passing = candidates.filter((c) => !c.problem).sort((a, b) => b.score - a.score);
  if (!passing.length) {
    // Report the most telling near miss: the best name match, then the closest.
    const nearest = [...candidates].sort((a, b) => b.score - a.score || a.distKm - b.distKm)[0]!;
    return { ...base, best: nearest, accepted: false, reason: nearest.problem };
  }
  const top = passing[0]!;
  const sameSpot = spec.station ? SAME_STATION_KM : SAME_SPOT_KM;
  const rivals = passing.filter((c) => Math.abs(c.score - top.score) < 0.005 && distanceKm(c.hit, top.hit) > sameSpot);
  if (rivals.length) {
    const far = Math.max(...rivals.map((c) => distanceKm(c.hit, top.hit)));
    return {
      ...base,
      best: top,
      accepted: false,
      reason: `ambiguous: ${rivals.length + 1} equally good matches up to ${fmtKm(far)} apart`,
    };
  }
  return { ...base, best: top, accepted: true, reason: '' };
}

export interface Choice {
  chosen: Candidate | null;
  /** Why the place stays unlocated, or a remark on the choice. */
  reason: string;
  /** Distance between the Photon and Nominatim picks when both accepted. */
  agreeKm: number | null;
}


/** Picks one result across providers: the best name match; providers that disagree cancel out. */
export function choose(outcomes: Outcome[]): Choice {
  const ok = outcomes.filter((o) => o.accepted && o.best).map((o) => o.best!);
  const photon = outcomes.find((o) => o.provider === 'photon' && o.accepted)?.best;
  const nominatim = outcomes.find((o) => o.provider === 'nominatim' && o.accepted)?.best;
  const agreeKm = photon && nominatim ? distanceKm(photon.hit, nominatim.hit) : null;
  if (!ok.length) {
    const reasons = outcomes.filter((o) => o.queries > 0).map((o) => `${o.provider}: ${o.reason}`);
    return { chosen: null, reason: reasons.join('; '), agreeKm };
  }
  const order: Provider[] = ['nominatim', 'photon', 'gsi'];
  ok.sort((a, b) => b.score - a.score || order.indexOf(a.hit.provider) - order.indexOf(b.hit.provider));
  const first = ok[0]!;
  // Two providers accepting places more than 1 km apart: one of them is wrong, and we cannot tell which.
  const clash = ok.find((c) => c !== first && distanceKm(c.hit, first.hit) > 1);
  if (clash) {
    return {
      chosen: null,
      reason: `providers disagree: ${first.hit.provider} and ${clash.hit.provider} are ${fmtKm(distanceKm(first.hit, clash.hit))} apart`,
      agreeKm,
    };
  }
  return { chosen: first, reason: '', agreeKm };
}

export function fmtKm(km: number): string {
  return km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(km < 10 ? 1 : 0)} km`;
}
