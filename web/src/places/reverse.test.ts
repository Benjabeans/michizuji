import { afterEach, describe, expect, it } from 'vitest';
import { isAbortError } from './gate.ts';
import { configureSpot, createPhotonReverse, nameAt, type SpotLookup } from './reverse.ts';
import type { FetchLike } from './search.ts';

const TOWER = { lat: 35.6586, lng: 139.7454 };

/** [lng, lat], as GeoJSON writes it, of a spot `north` and `east` metres from the tower's point. */
function off(north: number, east: number): [number, number] {
  const m = 1 / 111_195;
  return [TOWER.lng + (east * m) / Math.cos((TOWER.lat * Math.PI) / 180), TOWER.lat + north * m];
}

interface Thing {
  ref: string;
  tag: string;
  /** Photon's grade: 'house' unless said. */
  type?: string;
  en?: string;
  /** The local-script name, when it differs. */
  ja?: string;
  housenumber?: string;
  at: [number, number];
}

/** Photon's reverse answer for `things`, in English or in local script (`lang=default`), shaped as the real one. */
function answer(things: Thing[], lang: string) {
  const en = lang === 'en';
  return {
    type: 'FeatureCollection',
    features: things.map((t) => {
      const [key, value] = t.tag.split('=');
      const name = en ? t.en : (t.ja ?? t.en);
      return {
        type: 'Feature',
        properties: {
          osm_type: t.ref[0],
          osm_id: Number(t.ref.slice(1)),
          osm_key: key,
          osm_value: value,
          type: t.type ?? 'house',
          ...(name ? { name } : {}),
          ...(t.housenumber ? { housenumber: t.housenumber } : {}),
          street: en ? 'Tokyo Tower Street' : '東京タワー通り',
          locality: en ? 'Shibakōen 4' : '芝公園四丁目',
          district: en ? 'Minato' : '港区',
          city: en ? 'Tokyo' : '東京都',
          country: en ? 'Japan' : '日本',
          postcode: '105-0011',
          countrycode: 'JP',
        },
        geometry: { type: 'Point', coordinates: t.at },
      };
    }),
  };
}

const tower: Thing = { ref: 'R4247312', tag: 'man_made=tower', en: 'Tokyo Tower', ja: '東京タワー', at: off(-17, 12) };
const burger: Thing = { ref: 'N3684003814', tag: 'amenity=fast_food', en: 'MOS Burger', ja: 'モスバーガー', at: off(3, -31) };
/** Named, nearer than the tower, and none of them a place. */
const notPlaces: Thing[] = [
  { ref: 'N2', tag: 'place=house', housenumber: '8', at: off(1, 0) },
  { ref: 'W1', tag: 'highway=service', type: 'street', en: 'Tokyo Tower Street', ja: '東京タワー通り', at: off(2, 2) },
  { ref: 'W3', tag: 'building=yes', en: '2', at: off(0, 3) },
  { ref: 'R4', tag: 'boundary=administrative', type: 'city', en: 'Minato', ja: '港区', at: off(4, 4) },
  { ref: 'N5', tag: 'place=quarter', type: 'district', en: 'Shibakōen', ja: '芝公園', at: off(-5, 5) },
  { ref: 'N6', tag: 'highway=bus_stop', en: 'Tokyo Tower', ja: '東京タワー', at: off(6, 0) },
  { ref: 'W7', tag: 'railway=subway', type: 'other', en: 'Oedo Line', ja: '大江戸線', at: off(-7, 0) },
  { ref: 'N8', tag: 'railway=subway_entrance', en: 'Exit A1', at: off(0, -8) },
];

/**
 * A stand-in for fetch: answers from `answer(url)` (an Error becomes a 500), or never answers
 * when `hold` is set, until its signal aborts it.
 */
function fakeFetch(reply: (url: URL) => unknown, opts: { hold?: boolean } = {}) {
  const calls: URL[] = [];
  const fetch: FetchLike = (url, init) =>
    new Promise((resolve, reject) => {
      calls.push(new URL(url));
      const { signal } = init;
      if (signal?.aborted) return reject(signal.reason);
      signal?.addEventListener('abort', () => reject(signal.reason));
      if (opts.hold) return;
      const body = reply(new URL(url));
      queueMicrotask(() =>
        body instanceof Error ? resolve({ ok: false, status: 500, json: async () => ({}) }) : resolve({ ok: true, status: 200, json: async () => body }),
      );
    });
  return { fetch, calls };
}

const at = (things: Thing[]) => (url: URL) => answer(things, url.searchParams.get('lang') ?? '');

afterEach(() => {
  configureSpot({ lookup: createPhotonReverse() });
});

describe('photon reverse', () => {
  it('sends only the point rounded to 5 decimals, the language, a limit and a radius', async () => {
    const { fetch, calls } = fakeFetch(at([tower]));
    await createPhotonReverse({ fetch }).nameAt({ lat: 35.658612345, lng: 139.745398765 });
    expect(calls.map((u) => u.origin + u.pathname)).toEqual(['https://photon.komoot.io/reverse', 'https://photon.komoot.io/reverse']);
    expect(calls.map((u) => Object.fromEntries(u.searchParams))).toEqual([
      { lat: '35.65861', lon: '139.7454', lang: 'en', limit: '10', radius: '0.06' },
      { lat: '35.65861', lon: '139.7454', lang: 'default', limit: '10', radius: '0.06' },
    ]);
  });

  it('names the nearest place, with its local name and a detail line', async () => {
    // Listed farther first: the distance is worked out here, not taken from the order.
    const { fetch } = fakeFetch(at([burger, tower]));
    expect(await createPhotonReverse({ fetch }).nameAt(TOWER)).toEqual({ name: 'Tokyo Tower', nameLocal: '東京タワー', detail: 'Tower, Minato, Tokyo' });
  });

  it('skips roads, house numbers, areas, lines, stops and entrances for a place behind them', async () => {
    const { fetch } = fakeFetch(at([...notPlaces, tower, burger]));
    expect(await createPhotonReverse({ fetch }).nameAt(TOWER)).toMatchObject({ name: 'Tokyo Tower' });
  });

  it('is null when the nearest things are all roads, numbers and areas', async () => {
    const { fetch } = fakeFetch(at(notPlaces));
    expect(await createPhotonReverse({ fetch }).nameAt(TOWER)).toBe(null);
  });

  it('counts a place within about 60 m and not one beyond', async () => {
    const shop = (north: number): Thing => ({ ref: 'N9', tag: 'shop=gift', en: 'Tower Gifts', at: off(north, 0) });
    const near = fakeFetch(at([shop(55)]));
    expect(await createPhotonReverse({ fetch: near.fetch }).nameAt(TOWER)).toEqual({ name: 'Tower Gifts', nameLocal: '', detail: 'Gift shop, Minato, Tokyo' });
    const far = fakeFetch(at([shop(66)]));
    expect(await createPhotonReverse({ fetch: far.fetch }).nameAt(TOWER)).toBe(null);
  });

  it('names a building by its name, and calls it one', async () => {
    const { fetch } = fakeFetch(at([{ ref: 'W313815246', tag: 'building=yes', en: 'Main Observatory', ja: '大展望台', at: off(0, 4) }, tower]));
    expect(await createPhotonReverse({ fetch }).nameAt(TOWER)).toEqual({ name: 'Main Observatory', nameLocal: '大展望台', detail: 'Building, Minato, Tokyo' });
  });

  it('keeps the English name when the local-name request fails', async () => {
    const { fetch } = fakeFetch((url) => (url.searchParams.get('lang') === 'default' ? new Error('down') : answer([tower], 'en')));
    expect(await createPhotonReverse({ fetch }).nameAt(TOWER)).toEqual({ name: 'Tokyo Tower', nameLocal: '', detail: 'Tower, Minato, Tokyo' });
  });

  it('does not remember an answer without the local names, and asks again for them next time', async () => {
    let down = true;
    const { fetch, calls } = fakeFetch((url) => (url.searchParams.get('lang') === 'default' && down ? new Error('down') : answer([tower], url.searchParams.get('lang') ?? '')));
    const spot = createPhotonReverse({ fetch });
    expect(await spot.nameAt(TOWER)).toMatchObject({ nameLocal: '' });
    down = false;
    expect(await spot.nameAt(TOWER)).toMatchObject({ name: 'Tokyo Tower', nameLocal: '東京タワー' });
    expect(calls).toHaveLength(4);
    // That one, whole, is remembered.
    await spot.nameAt(TOWER);
    expect(calls).toHaveLength(4);
  });

  it('answers a repeated point from memory, keyed by the rounded point, nothing-here included', async () => {
    const { fetch, calls } = fakeFetch(at([tower]));
    const spot = createPhotonReverse({ fetch });
    await spot.nameAt(TOWER);
    expect(await spot.nameAt({ lat: 35.658601, lng: 139.745404 })).toMatchObject({ name: 'Tokyo Tower' });
    expect(calls).toHaveLength(2);
    await spot.nameAt({ lat: 35.65866, lng: 139.7454 });
    expect(calls).toHaveLength(4);

    const empty = fakeFetch(() => ({ type: 'FeatureCollection', features: [] }));
    const nowhere = createPhotonReverse({ fetch: empty.fetch });
    expect(await nowhere.nameAt(TOWER)).toBe(null);
    expect(await nowhere.nameAt(TOWER)).toBe(null);
    expect(empty.calls).toHaveLength(2);
  });

  it('sends nothing for a point that is not one', async () => {
    const { fetch, calls } = fakeFetch(at([tower]));
    expect(await createPhotonReverse({ fetch }).nameAt({ lat: Number.NaN, lng: 139 })).toBe(null);
    expect(calls).toHaveLength(0);
  });
});

describe('photon reverse: failure and abort', () => {
  it('rejects when the main request fails, and does not remember it', async () => {
    let down = true;
    const { fetch, calls } = fakeFetch((url) => (down ? new Error('down') : answer([tower], url.searchParams.get('lang') ?? '')));
    const spot = createPhotonReverse({ fetch });
    await expect(spot.nameAt(TOWER)).rejects.toThrow('Search answered 500');
    down = false;
    expect(await spot.nameAt(TOWER)).toMatchObject({ name: 'Tokyo Tower' });
    expect(calls).toHaveLength(4);
  });

  it('rejects with an AbortError when aborted mid-request', async () => {
    const held = fakeFetch(at([tower]), { hold: true });
    const ctl = new AbortController();
    const pending = createPhotonReverse({ fetch: held.fetch }).nameAt(TOWER, { signal: ctl.signal });
    ctl.abort();
    expect(isAbortError(await pending.catch((e: unknown) => e))).toBe(true);
    expect(held.calls).toHaveLength(2);
  });

  it('rejects at once for a signal that is already aborted, without a request', async () => {
    const { fetch, calls } = fakeFetch(at([tower]));
    const err = await createPhotonReverse({ fetch })
      .nameAt(TOWER, { signal: AbortSignal.abort() })
      .catch((e: unknown) => e);
    expect(isAbortError(err)).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('does not remember an answer that arrived after the abort', async () => {
    const waiting: (() => void)[] = [];
    const calls: string[] = [];
    const fetch: FetchLike = (url) => {
      calls.push(url);
      return new Promise((resolve) => {
        waiting.push(() => resolve({ ok: true, status: 200, json: async () => answer([tower], new URL(url).searchParams.get('lang') ?? '') }));
      });
    };
    const spot = createPhotonReverse({ fetch });
    const ctl = new AbortController();
    const pending = spot.nameAt(TOWER, { signal: ctl.signal });
    ctl.abort();
    waiting.splice(0).forEach((release) => release());
    expect(isAbortError(await pending.catch((e: unknown) => e))).toBe(true);
    const next = spot.nameAt(TOWER);
    waiting.splice(0).forEach((release) => release());
    expect(await next).toMatchObject({ name: 'Tokyo Tower' });
    expect(calls).toHaveLength(4);
  });
});

describe('nameAt', () => {
  it('asks the lookup configureSpot gave it, passing the signal on', async () => {
    const asked: unknown[] = [];
    const fake: SpotLookup = {
      id: 'fake',
      nameAt: async (point, options) => {
        asked.push([point, options?.signal]);
        return { name: 'Tokyo Tower', nameLocal: '東京タワー', detail: 'Tower' };
      },
    };
    configureSpot({ lookup: fake });
    const { signal } = new AbortController();
    expect(await nameAt(TOWER, { signal })).toEqual({ name: 'Tokyo Tower', nameLocal: '東京タワー', detail: 'Tower' });
    expect(asked).toEqual([[TOWER, signal]]);
  });
});
