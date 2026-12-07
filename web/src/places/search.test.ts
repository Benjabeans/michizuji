import { afterEach, describe, expect, it, vi } from 'vitest';
import gsiHakodate from './fixtures/gsi-hakodate-wakamatsucho.json';
import gsiMarunouchi from './fixtures/gsi-marunouchi-1-chome.json';
import nomSapporo from './fixtures/nominatim-sapporo-clock-tower.json';
import nomTokyo from './fixtures/nominatim-tokyo-station.json';
import phGoryokakuEn from './fixtures/photon-goryokaku-tower.en.json';
import phGoryokakuLocal from './fixtures/photon-goryokaku-tower.local.json';
import phSapporoEn from './fixtures/photon-sapporo-clock-tower.en.json';
import phSapporoLocal from './fixtures/photon-sapporo-clock-tower.local.json';
import { createGate, isAbortError } from './gate.ts';
import {
  createGsiAddress,
  createNominatim,
  createPhoton,
  hitFromText,
  mergeHits,
  nameFromMapsLink,
  parseGsi,
  parseNominatim,
  parsePhoton,
  type FetchLike,
  type PlaceHit,
} from './search.ts';
import { looksLikeJapaneseAddress, similarNames } from './text.ts';

const TOKYO = { lat: 35.6812, lng: 139.7671 };
const SAPPORO = { lat: 43.0621, lng: 141.3544 };

/**
 * A stand-in for fetch: answers from `answer(url)` (an Error becomes a 500), or never answers
 * when `hold` is set, until its signal aborts it.
 */
function fakeFetch(answer: (url: URL) => unknown, opts: { hold?: boolean } = {}) {
  const calls: { url: URL; at: number }[] = [];
  const fetch: FetchLike = (url, init) =>
    new Promise((resolve, reject) => {
      calls.push({ url: new URL(url), at: Date.now() });
      const { signal } = init;
      if (signal?.aborted) return reject(signal.reason);
      signal?.addEventListener('abort', () => reject(signal.reason));
      if (opts.hold) return;
      const body = answer(new URL(url));
      queueMicrotask(() =>
        body instanceof Error ? resolve({ ok: false, status: 500, json: async () => ({}) }) : resolve({ ok: true, status: 200, json: async () => body }),
      );
    });
  return { fetch, calls };
}

const hit = (over: Partial<PlaceHit>): PlaceHit => ({
  id: 'photon:N1',
  name: 'Somewhere',
  nameLocal: '',
  detail: '',
  lat: 35,
  lng: 139,
  source: 'photon',
  km: null,
  ...over,
});

afterEach(() => {
  vi.useRealTimers();
});

describe('parsePhoton', () => {
  it('reads names, a detail line and coordinates, with local names matched by object', () => {
    const hits = parsePhoton(phSapporoEn, phSapporoLocal);
    expect(hits).toHaveLength(3);
    expect(hits[0]).toEqual({
      id: 'photon:W64747104',
      name: 'Sapporo Clock Tower',
      nameLocal: '札幌市時計台',
      detail: 'Museum, Chuo Ward, Sapporo',
      lat: 43.0625537,
      lng: 141.3536448,
      source: 'photon',
      km: null,
    });
    // The Nikko artwork isn't in the local answer: no local name rather than a wrong one.
    expect(hits[1]).toMatchObject({ name: 'Sapporo Clock Tower', nameLocal: '', detail: 'Artwork, 鬼怒川温泉大原, Nikko' });
    expect(hits[2]).toMatchObject({ name: 'Clock Mechanism of Sapporo Clock Tower', nameLocal: '札幌市時計台の時計装置' });
  });

  it('lists an object once even when Photon returns it for two tags', () => {
    const hits = parsePhoton(phGoryokakuEn, phGoryokakuLocal);
    expect(hits).toEqual([expect.objectContaining({ id: 'photon:W585398984', name: 'Goryokaku Tower', nameLocal: '五稜郭タワー', detail: 'Tower, Goryokakucho, Hakodate' })]);
  });

  it('works without the local answer and ignores malformed features', () => {
    expect(parsePhoton(phGoryokakuEn)[0]?.nameLocal).toBe('');
    expect(parsePhoton({ features: [{}, { geometry: { coordinates: ['x', 1] }, properties: { name: 'A' } }] })).toEqual([]);
    expect(parsePhoton(null)).toEqual([]);
  });
});

describe('parseNominatim', () => {
  it('reads the English name, the local name and the address', () => {
    const hits = parseNominatim(nomSapporo);
    expect(hits[0]).toEqual({
      id: 'nominatim:W64747104',
      name: 'Sapporo Clock Tower',
      nameLocal: '札幌市時計台',
      detail: 'Museum, Chuo Ward, Sapporo',
      lat: 43.0625537,
      lng: 141.3536448,
      source: 'nominatim',
      km: null,
    });
    expect(hits[1]).toMatchObject({ id: 'nominatim:N8701517119', detail: 'Artwork, 鬼怒川温泉大原, Nikkō' });
  });

  it('writes joined OpenStreetMap values with a comma', () => {
    const hits = parseNominatim(nomTokyo);
    expect(hits.map((h) => h.name)).toEqual(['Tokyo Station', 'Tokyo Station', 'Tokyo Station, Exit M12']);
    expect(hits[0]).toMatchObject({ nameLocal: '東京駅(改札外)', detail: 'Footpath, Marunouchi, Chiyoda' });
  });

  it('moves paths and stops below real places, otherwise keeping the order', () => {
    const footway = nomTokyo[0]!;
    const museum = nomSapporo[0]!;
    expect(parseNominatim([footway, museum]).map((h) => h.id)).toEqual(['nominatim:W64747104', 'nominatim:W671176174']);
  });

  it('returns nothing for an answer that is not a list', () => {
    expect(parseNominatim({ error: 'x' })).toEqual([]);
  });
});

describe('parseGsi', () => {
  it('reads the title as the name and [lng, lat] coordinates', () => {
    expect(parseGsi(gsiMarunouchi)).toEqual([
      { id: 'gsi:東京都千代田区丸の内一丁目', name: '東京都千代田区丸の内一丁目', nameLocal: '', detail: 'Address', lat: 35.681561, lng: 139.767197, source: 'gsi', km: null },
    ]);
  });

  it('folds full-width digits', () => {
    expect(parseGsi(gsiHakodate)[0]?.name).toBe('北海道函館市若松町12番13号');
  });
});

describe('photon provider', () => {
  const answer = (url: URL) => (url.searchParams.get('lang') === 'default' ? phSapporoLocal : phSapporoEn);

  it('sends only the query, the limit, the language and the rounded bias point', async () => {
    const { fetch, calls } = fakeFetch(answer);
    const photon = createPhoton({ fetch });
    const hits = await photon.search('  Sapporo   Clock Tower ', { near: SAPPORO, limit: 3 });
    expect(calls.map((c) => c.url.origin + c.url.pathname)).toEqual(['https://photon.komoot.io/api/', 'https://photon.komoot.io/api/']);
    expect(calls.map((c) => Object.fromEntries(c.url.searchParams))).toEqual([
      { q: 'Sapporo Clock Tower', limit: '3', lang: 'en', lat: '43.06', lon: '141.35' },
      { q: 'Sapporo Clock Tower', limit: '3', lang: 'default', lat: '43.06', lon: '141.35' },
    ]);
    expect(hits[0]?.nameLocal).toBe('札幌市時計台');
    // Distance from the exact point, not the rounded one.
    expect(hits[0]?.km).toBeCloseTo(0.079, 3);
  });

  it('answers a repeat from memory, keyed by query and rounded bias', async () => {
    const { fetch, calls } = fakeFetch(answer);
    const photon = createPhoton({ fetch });
    await photon.search('Sapporo Clock Tower', { near: SAPPORO });
    const again = await photon.search('sapporo clock tower', { near: { lat: 43.0601, lng: 141.3502 } });
    expect(calls).toHaveLength(2);
    expect(again[0]?.km).not.toBe(null);
    await photon.search('Sapporo Clock Tower', { near: TOKYO });
    expect(calls).toHaveLength(4);
    await photon.search('Sapporo Clock Tower');
    expect(calls.at(-1)?.url.searchParams.has('lat')).toBe(false);
    expect((await photon.search('Sapporo Clock Tower'))[0]?.km).toBe(null);
  });

  it('keeps English results when the local-name request fails', async () => {
    const { fetch } = fakeFetch((url) => (url.searchParams.get('lang') === 'default' ? new Error('down') : phSapporoEn));
    const hits = await createPhoton({ fetch }).search('Sapporo Clock Tower');
    expect(hits[0]).toMatchObject({ name: 'Sapporo Clock Tower', nameLocal: '' });
  });

  it('fails when the main request fails', async () => {
    const { fetch } = fakeFetch(() => new Error('down'));
    await expect(createPhoton({ fetch }).search('x y')).rejects.toThrow('Search answered 500');
  });

  it('can skip the local-name request', async () => {
    const { fetch, calls } = fakeFetch(answer);
    await createPhoton({ fetch, localNames: false }).search('Sapporo Clock Tower');
    expect(calls).toHaveLength(1);
  });

  it('sends nothing for an empty query', async () => {
    const { fetch, calls } = fakeFetch(answer);
    expect(await createPhoton({ fetch }).search('   ')).toEqual([]);
    expect(calls).toHaveLength(0);
  });
});

describe('abort', () => {
  it('rejects with an AbortError and caches nothing', async () => {
    const held = fakeFetch(() => phSapporoEn, { hold: true });
    const photon = createPhoton({ fetch: held.fetch, localNames: false });
    const ctl = new AbortController();
    const pending = photon.search('Sapporo Clock Tower', { signal: ctl.signal });
    ctl.abort();
    const err = await pending.catch((e: unknown) => e);
    expect(isAbortError(err)).toBe(true);
    expect(held.calls).toHaveLength(1);
  });

  it('rejects at once for a signal that is already aborted, without a request', async () => {
    const { fetch, calls } = fakeFetch(() => phSapporoEn);
    const err = await createPhoton({ fetch }).search('Sapporo', { signal: AbortSignal.abort() }).catch((e: unknown) => e);
    expect(isAbortError(err)).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('does not cache an answer that arrived after the abort', async () => {
    let release = () => {};
    const calls: string[] = [];
    const fetch: FetchLike = (url) => {
      calls.push(url);
      return new Promise((resolve) => {
        release = () => resolve({ ok: true, status: 200, json: async () => phSapporoEn });
      });
    };
    const photon = createPhoton({ fetch, localNames: false });
    const ctl = new AbortController();
    const pending = photon.search('Sapporo Clock Tower', { signal: ctl.signal });
    ctl.abort();
    release();
    expect(isAbortError(await pending.catch((e: unknown) => e))).toBe(true);
    release = () => {};
    const next = photon.search('Sapporo Clock Tower');
    release();
    await next;
    expect(calls).toHaveLength(2);
  });
});

describe('nominatim provider', () => {
  it('asks for English names, name details and the address, preferring a box around the bias point', async () => {
    vi.useFakeTimers();
    const { fetch, calls } = fakeFetch(() => nomSapporo);
    const pending = createNominatim({ fetch }).search('Sapporo Clock Tower', { near: SAPPORO, limit: 5 });
    await vi.advanceTimersByTimeAsync(0);
    const hits = await pending;
    expect(Object.fromEntries(calls[0]!.url.searchParams)).toEqual({
      format: 'jsonv2',
      limit: '5',
      q: 'Sapporo Clock Tower',
      'accept-language': 'en',
      namedetails: '1',
      addressdetails: '1',
      viewbox: '141.008,43.31,141.692,42.81',
    });
    expect(hits[0]).toMatchObject({ name: 'Sapporo Clock Tower', nameLocal: '札幌市時計台' });
  });

  it('starts requests one at a time, at least 1.1 s apart', async () => {
    vi.useFakeTimers();
    const { fetch, calls } = fakeFetch(() => nomSapporo);
    const nominatim = createNominatim({ fetch });
    const t0 = Date.now();
    const all = Promise.all(['a b', 'c d', 'e f'].map((q) => nominatim.search(q)));
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1099);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1100);
    await all;
    expect(calls.map((c) => c.at - t0)).toEqual([0, 1100, 2200]);
  });

  it('answers a repeat from memory without waiting for a turn', async () => {
    vi.useFakeTimers();
    const { fetch, calls } = fakeFetch(() => nomSapporo);
    const nominatim = createNominatim({ fetch });
    const first = nominatim.search('Sapporo Clock Tower');
    await vi.advanceTimersByTimeAsync(0);
    await first;
    expect(await nominatim.search('Sapporo Clock Tower')).toHaveLength(2);
    expect(calls).toHaveLength(1);
  });

  it('drops a queued search that is aborted, without using its turn', async () => {
    vi.useFakeTimers();
    const { fetch, calls } = fakeFetch(() => nomSapporo);
    const nominatim = createNominatim({ fetch });
    const t0 = Date.now();
    const first = nominatim.search('first one');
    const ctl = new AbortController();
    const second = nominatim.search('second one', { signal: ctl.signal }).catch((e: unknown) => e);
    const third = nominatim.search('third one');
    await vi.advanceTimersByTimeAsync(500);
    ctl.abort();
    expect(isAbortError(await second)).toBe(true);
    await vi.advanceTimersByTimeAsync(600);
    await Promise.all([first, third]);
    expect(calls.map((c) => [c.url.searchParams.get('q'), c.at - t0])).toEqual([
      ['first one', 0],
      ['third one', 1100],
    ]);
  });
});

describe('createGate', () => {
  it('drops a job aborted while it waits for its turn, and lets the next one take it', async () => {
    vi.useFakeTimers();
    const gate = createGate(1000);
    const started: [string, number][] = [];
    const t0 = Date.now();
    const job = (name: string) => async () => {
      started.push([name, Date.now() - t0]);
      return name;
    };
    const a = gate(job('a'));
    await vi.advanceTimersByTimeAsync(0);
    expect(await a).toBe('a');
    const ctl = new AbortController();
    const b = gate(job('b'), ctl.signal).catch((e: unknown) => e);
    const c = gate(job('c'));
    await vi.advanceTimersByTimeAsync(200);
    ctl.abort();
    expect(isAbortError(await b)).toBe(true);
    await vi.advanceTimersByTimeAsync(800);
    expect(await c).toBe('c');
    expect(started).toEqual([
      ['a', 0],
      ['c', 1000],
    ]);
  });

  it('passes a failing job on and keeps going', async () => {
    vi.useFakeTimers();
    const gate = createGate(10);
    const bad = gate(async () => {
      throw new Error('no');
    }).catch((e: unknown) => (e as Error).message);
    const good = gate(async () => 'yes');
    await vi.advanceTimersByTimeAsync(20);
    expect(await bad).toBe('no');
    expect(await good).toBe('yes');
  });
});

describe('gsi provider', () => {
  it('sends only the query, and only for a Japanese street address', async () => {
    const { fetch, calls } = fakeFetch(() => gsiMarunouchi);
    const gsi = createGsiAddress({ fetch });
    expect(await gsi.search('函館朝市')).toEqual([]);
    expect(await gsi.search('Tokyo Station')).toEqual([]);
    expect(calls).toHaveLength(0);
    const hits = await gsi.search('東京都千代田区丸の内1-9-1', { near: TOKYO });
    expect(calls.map((c) => Object.fromEntries(c.url.searchParams))).toEqual([{ q: '東京都千代田区丸の内1-9-1' }]);
    expect(hits[0]?.km).toBeCloseTo(0.07, 1);
    // No bias is sent, so a different one is still a repeat.
    await gsi.search('東京都千代田区丸の内1-9-1', { near: SAPPORO });
    expect(calls).toHaveLength(1);
  });
});

describe('looksLikeJapaneseAddress', () => {
  it.each([
    '東京都千代田区丸の内1-9-1',
    '函館市若松町12-13',
    '札幌市中央区北1条西2丁目',
    '北海道函館市',
    '丸の内一丁目',
    '若松町１２－１３',
    '〒100-0005 千代田区丸の内',
    '中頭郡北谷町',
    '西新宿2-8-1',
    '若松町9番地',
  ])('%s is an address', (s) => {
    expect(looksLikeJapaneseAddress(s)).toBe(true);
  });

  it.each(['函館朝市', '東京駅', '札幌市時計台', '東京都庁', '京都府立植物園', '大阪市立美術館', 'Tokyo Station', '1-9-1', '国道5号', '東京駅1番出口'])('%s is not', (s) => {
    expect(looksLikeJapaneseAddress(s)).toBe(false);
  });
});

describe('hitFromText', () => {
  it('reads typed coordinates', () => {
    expect(hitFromText('35.6812, 139.7671')).toEqual({
      id: 'coords:35.6812,139.7671',
      name: '35.6812, 139.7671',
      nameLocal: '',
      detail: 'Coordinates',
      lat: 35.6812,
      lng: 139.7671,
      source: 'coords',
      km: null,
    });
    expect(hitFromText('３５.６８１２，１３９.７６７１')).toMatchObject({ lat: 35.6812, lng: 139.7671 });
  });

  it('reads a long Google Maps place link: the place itself and its name', () => {
    const url =
      'https://www.google.com/maps/place/Tokyo+Station/@35.6812362,139.7645445,17z/data=!3m1!4b1!4m6!3m5!1s0x60188bfbd89f700b:0x277c49ba34ed38!8m2!3d35.6812362!4d139.7671248!16zL20vMDFnMmR2';
    expect(hitFromText(url)).toEqual({
      id: 'link:35.6812362,139.7671248',
      name: 'Tokyo Station',
      nameLocal: '',
      detail: 'Pin at 35.68124, 139.76712',
      lat: 35.6812362,
      lng: 139.7671248,
      source: 'link',
      km: null,
      url,
    });
  });

  it('decodes a name in Japanese script', () => {
    const url = 'https://www.google.com/maps/place/%E5%87%BD%E9%A4%A8%E6%9C%9D%E5%B8%82/@41.7722,140.7248,17z';
    expect(hitFromText(url)).toMatchObject({ name: '函館朝市', lat: 41.7722, lng: 140.7248, source: 'link' });
    expect(nameFromMapsLink(url)).toBe('函館朝市');
  });

  it('reads a link without a place name', () => {
    expect(hitFromText('https://www.google.com/maps?q=41.7687,140.7288')).toMatchObject({ name: '41.7687, 140.7288', detail: 'From the Google Maps link', source: 'link' });
  });

  it('is null for names, short links and search links that only say where the map was', () => {
    expect(hitFromText('Tokyo Station')).toBe(null);
    expect(hitFromText('')).toBe(null);
    expect(hitFromText('https://maps.app.goo.gl/AbCdEf123')).toBe(null);
    expect(hitFromText('95, 200')).toBe(null);
    const search = 'https://www.google.com/maps/search/goryokaku+tower/@41.79,140.75,15z';
    expect(hitFromText(search)).toBe(null);
    expect(nameFromMapsLink(search)).toBe('goryokaku tower');
    expect(nameFromMapsLink('35.6812, 139.7671')).toBe('');
  });
});

describe('mergeHits', () => {
  it('drops the same OpenStreetMap object found by two services, keeping the better name', () => {
    const p = parsePhoton(phSapporoEn);
    const n = parseNominatim(nomSapporo);
    const merged = mergeHits([p, n]);
    expect(merged.filter((h) => h.name === 'Sapporo Clock Tower' && h.lat > 43)).toEqual([expect.objectContaining({ id: 'nominatim:W64747104', nameLocal: '札幌市時計台' })]);
    // The Nikko artwork appears once too, and the clock mechanism is a different thing.
    expect(merged.map((h) => h.id)).toEqual(['nominatim:W64747104', 'nominatim:N8701517119', 'photon:N14272694860']);
  });

  it('drops near-duplicates: within 60 m and the same name in either script', () => {
    const a = hit({ id: 'photon:N1', name: 'Hakodate Morning Market', lat: 41.7722, lng: 140.7248 });
    const b = hit({ id: 'nominatim:W2', name: 'Hakodate Morning Market', nameLocal: '函館朝市', lat: 41.7725, lng: 140.7249, source: 'nominatim' });
    const c = hit({ id: 'gsi:x', name: '函館朝市', lat: 41.7724, lng: 140.7247, source: 'gsi' });
    const far = hit({ id: 'nominatim:W3', name: 'Hakodate Morning Market', lat: 41.78, lng: 140.73, source: 'nominatim' });
    const merged = mergeHits([[a], [b, far], [c]]);
    expect(merged.map((h) => h.id)).toEqual(['nominatim:W2', 'nominatim:W3']);
  });

  it('keeps the local name of a dropped twin', () => {
    const a = hit({ id: 'photon:N1', name: 'Goryokaku Tower', detail: 'Tower, Hakodate', lat: 41.7946, lng: 140.754 });
    const b = hit({ id: 'nominatim:W9', name: 'Goryokaku  tower', nameLocal: '五稜郭タワー', lat: 41.7946, lng: 140.754, source: 'nominatim' });
    expect(mergeHits([[b], [a]])).toEqual([expect.objectContaining({ id: 'nominatim:W9', nameLocal: '五稜郭タワー' })]);
  });

  it('puts pasted positions first, then each list by rank, nearer first among equals', () => {
    const pin = hit({ id: 'coords:1,1', source: 'coords', name: '1, 1' });
    const p0 = hit({ id: 'photon:N10', name: 'Alpha', km: 5, lat: 1 });
    const p1 = hit({ id: 'photon:N11', name: 'Bravo', km: 0.5, lat: 2 });
    const n0 = hit({ id: 'nominatim:N20', name: 'Charlie', km: 1, lat: 3, source: 'nominatim' });
    const n1 = hit({ id: 'nominatim:N21', name: 'Delta', km: null, lat: 4, source: 'nominatim' });
    expect(mergeHits([[p0, p1], [n0, n1], [pin]]).map((h) => h.name)).toEqual(['1, 1', 'Charlie', 'Alpha', 'Bravo', 'Delta']);
  });

  it('keeps ids unique', () => {
    const a = hit({ id: 'gsi:x', name: 'One', lat: 1, source: 'gsi' });
    const b = hit({ id: 'gsi:x', name: 'Two', lat: 2, source: 'gsi' });
    expect(mergeHits([[a], [b]]).map((h) => h.id)).toEqual(['gsi:x', 'gsi:x#2']);
  });
});

describe('similarNames', () => {
  it('matches spelling variants but not a name inside a longer one', () => {
    const n = (name: string, nameLocal = '') => ({ name, nameLocal });
    expect(similarNames(n('Tokyo Station'), n('tokyo station'))).toBe(true);
    expect(similarNames(n('東京駅(改札外)'), n('東京駅'))).toBe(true);
    expect(similarNames(n('Goryokaku Tower', '五稜郭タワー'), n('五稜郭タワー'))).toBe(true);
    expect(similarNames(n('Clock Mechanism of Sapporo Clock Tower'), n('Sapporo Clock Tower'))).toBe(false);
    expect(similarNames(n('Tokyo Station'), n('Tokyo Station, Exit M12'))).toBe(false);
  });
});
