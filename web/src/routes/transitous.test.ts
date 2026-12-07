import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodePath, distanceKm, pathKm, tidyRoute } from '@shared';
import { cautionFor, earlierQuery, laterQuery, rankOptions } from './rank.ts';
import { createTransitous, parseTransitous, tidyName, transitousUrl } from './transitous.ts';
import type { FetchLike } from './transitous.ts';
import { RIDE_KINDS, RouteError } from './types.ts';
import type { RouteOption, RouteQuery } from './types.ts';

// Real answers from the service for trips between public stations, cut down to the fields read here.
// tokyo-harajuku-via: Tokyo Station to Harajuku at 09:30 on 2026-12-28, asked to pass through
// Shinagawa (via=jp-tokyo-rail_Shinagawa); three of its options, without their line shapes.
// ueno-sensoji-foot: Ueno Station to Senso-ji at 10:00 on 2026-12-28, on foot only (no kinds of ride).
const fixture = (name: string): unknown => JSON.parse(readFileSync(new URL(`./fixtures/transitous-${name}.json`, import.meta.url), 'utf8'));

const TOKYO = { lat: 35.6812, lng: 139.7671 };
const YOKOHAMA = { lat: 35.466, lng: 139.6223 };
const GOTANDA = { lat: 35.6262, lng: 139.7236 };
const NIHOMBASHI = { lat: 35.6823, lng: 139.7739 };

function query(over: Partial<RouteQuery> = {}): RouteQuery {
  return { from: TOKYO, to: YOKOHAMA, date: '2026-12-28', time: 9 * 60 + 30, arriveBy: false, tz: 'Asia/Tokyo', ...over };
}

const read = (name: string, q: RouteQuery): RouteOption[] => {
  const found = parseTransitous(fixture(name), q);
  if (!found) throw new Error('fixture did not parse');
  return found;
};

describe('transitousUrl', () => {
  it('sends the two positions, the instant in UTC and the direction of the search', () => {
    const url = new URL(transitousUrl(query()));
    expect(url.origin + url.pathname).toBe('https://api.transitous.org/api/v6/plan');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      fromPlace: '35.6812,139.7671',
      toPlace: '35.466,139.6223',
      time: '2026-12-28T00:30:00Z',
      arriveBy: 'false',
      numItineraries: '5',
      maxPreTransitTime: '1800',
      maxPostTransitTime: '1800',
      maxDirectTime: '3600',
      language: 'en',
    });
    expect(new URL(transitousUrl(query({ arriveBy: true, time: 12 * 60 }))).searchParams.get('arriveBy')).toBe('true');
  });

  it('reads the time in the trip\'s zone, and rounds positions to about a metre', () => {
    const url = new URL(transitousUrl(query({ tz: 'Europe/Paris', date: '2026-07-01', time: 8 * 60, from: { lat: 48.85837009, lng: 2.29448123 } })));
    expect(url.searchParams.get('time')).toBe('2026-07-01T06:00:00Z');
    expect(url.searchParams.get('fromPlace')).toBe('48.85837,2.29448');
  });
});

describe('transitousUrl with wishes', () => {
  const params = (q: RouteQuery, walk?: number) => Object.fromEntries(new URL(transitousUrl(q, undefined, walk)).searchParams);

  it.each([
    ['no wishes', {}],
    ['empty lists', { via: [], rides: [] }],
    ['every kind of ride', { rides: [...RIDE_KINDS] }],
    ['blank station ids', { via: ['', '  '] }],
    ['a negative or unreadable count', { maxChanges: -1, walkMin: Number.NaN }],
    ['not only on foot', { onFoot: false }],
  ])('sends exactly what it always did for %s', (_label, wishes) => {
    expect(transitousUrl(query({ wishes }))).toBe(transitousUrl(query()));
    expect(transitousUrl(query({ wishes }), undefined, 3600)).toBe(transitousUrl(query(), undefined, 3600));
  });

  it('asks to pass through at most two stations, in order', () => {
    expect(params(query({ wishes: { via: [' jp-tokyo-rail_Shinagawa ', 'jp-japan-rail_1753', 'jp-tokyo-rail_Shibuya'] } })).via).toBe('jp-tokyo-rail_Shinagawa,jp-japan-rail_1753');
    // An id with a comma in it would read as two ids, so it isn't sent.
    expect(params(query({ wishes: { via: ['a,b', 'jp-tokyo-rail_Ueno'] } })).via).toBe('jp-tokyo-rail_Ueno');
  });

  it('names each kind of ride in the service\'s own words', () => {
    const modes = (rides: RouteQuery['wishes'] & {}) => params(query({ wishes: rides })).transitModes;
    expect(modes({ rides: ['subway'] })).toBe('SUBWAY');
    // The service's "RAIL" takes in subways too, so trains are named one by one.
    expect(modes({ rides: ['rail'] })).toBe('HIGHSPEED_RAIL,LONG_DISTANCE,NIGHT_RAIL,REGIONAL_RAIL,SUBURBAN');
    expect(modes({ rides: ['bus', 'tram', 'bus'] })).toBe('TRAM,FUNICULAR,AERIAL_LIFT,BUS,COACH');
    expect(modes({ rides: ['ferry', 'rail', 'subway', 'tram'] })).toBe('HIGHSPEED_RAIL,LONG_DISTANCE,NIGHT_RAIL,REGIONAL_RAIL,SUBURBAN,SUBWAY,TRAM,FUNICULAR,AERIAL_LIFT,FERRY');
  });

  it('caps the changes, and the walk to and from stations in place of the usual one', () => {
    expect(params(query({ wishes: { maxChanges: 0 } })).maxTransfers).toBe('0');
    expect(params(query({ wishes: { maxChanges: 2.7 } })).maxTransfers).toBe('2');
    const walked = params(query({ wishes: { walkMin: 10 } }), 3600);
    expect([walked.maxPreTransitTime, walked.maxPostTransitTime, walked.maxDirectTime]).toEqual(['600', '600', '3600']);
  });

  it('on foot, asks for the walk alone, up to three hours, whatever else was wished', () => {
    const q = query({ from: { lat: 35.7138, lng: 139.7773 }, to: { lat: 35.7148, lng: 139.7967 }, time: 10 * 60, wishes: { onFoot: true } });
    // As the service was asked in testing: an empty list of kinds of ride means no timetable search at all.
    expect(transitousUrl(q).split('?')[1]).toBe(
      'fromPlace=35.7138%2C139.7773&toPlace=35.7148%2C139.7967&time=2026-12-28T01%3A00%3A00Z&arriveBy=false&numItineraries=5&language=en&maxPreTransitTime=1800&maxPostTransitTime=1800&maxDirectTime=10800&transitModes=',
    );
    const everything = { ...q, wishes: { onFoot: true, via: ['jp-tokyo-rail_Ueno'], rides: ['subway' as const], maxChanges: 0, walkMin: 5 } };
    expect(transitousUrl(everything)).toBe(transitousUrl(q));
  });

  it('adds wishes after the usual keys, as the service was asked in testing', () => {
    // Ueno to Asakusa on the subway only, with no change and a ten-minute walk at most.
    const q = query({ from: { lat: 35.7138, lng: 139.7773 }, to: { lat: 35.7101, lng: 139.7983 }, wishes: { rides: ['subway'], maxChanges: 0, walkMin: 10 } });
    expect(transitousUrl(q).split('?')[1]).toBe(
      'fromPlace=35.7138%2C139.7773&toPlace=35.7101%2C139.7983&time=2026-12-28T00%3A30%3A00Z&arriveBy=false&numItineraries=5&language=en&maxPreTransitTime=600&maxPostTransitTime=600&maxDirectTime=3600&transitModes=SUBWAY&maxTransfers=0',
    );
  });
});

describe('parseTransitous', () => {
  it('reads walks and rides in order, with times on the trip\'s own clock', () => {
    const [first] = read('gotanda-nihombashi', query({ from: GOTANDA, to: NIHOMBASHI }));
    expect(first).toMatchObject({ start: 9 * 60 + 31, end: 10 * 60 + 4, transfers: 0, fare: null });
    expect(first!.legs.map((l) => l.mode)).toEqual(['walk', 'rail', 'walk']);
    const ride = first!.legs[1]!;
    expect(ride).toMatchObject({ line: 'JR Yamanote Line', code: 'JY', toward: 'Inner Loop', operator: 'JR East', from: 'Gotanda', to: 'Tōkyō', stops: 7, color: '#80c747' });
    // The ends of the trip itself are not stops, so they carry no name.
    expect(first!.legs[0]).toMatchObject({ from: '', to: 'Gotanda', line: '', color: null });
    expect(first!.legs[2]!.to).toBe('');
    // Legs run on from one another.
    expect(first!.legs[0]!.end).toBeLessThanOrEqual(ride.start);
  });

  it('keeps each leg\'s path between its own two stops', () => {
    const options = read('gotanda-nihombashi', query({ from: GOTANDA, to: NIHOMBASHI }));
    for (const option of options) {
      for (const leg of option.legs) {
        const points = decodePath(leg.path);
        expect(points.length).toBeGreaterThanOrEqual(1);
        for (const [lat, lng] of points) {
          expect(distanceKm({ lat, lng }, GOTANDA)).toBeLessThan(12);
        }
      }
      const first = decodePath(option.legs[0]!.path)[0]!;
      const last = decodePath(option.legs.at(-1)!.path).at(-1)!;
      expect(distanceKm({ lat: first[0], lng: first[1] }, GOTANDA)).toBeLessThan(0.2);
      expect(distanceKm({ lat: last[0], lng: last[1] }, NIHOMBASHI)).toBeLessThan(0.2);
    }
  });

  it('tells a subway and a Shinkansen from an ordinary train', () => {
    const options = read('gotanda-nihombashi', query({ from: GOTANDA, to: NIHOMBASHI }));
    const rides = options.flatMap((o) => o.legs).filter((l) => l.mode !== 'walk');
    expect(rides.find((l) => l.line === 'Asakusa Line')).toMatchObject({ mode: 'subway', code: '', operator: 'Tokyo Metropolitan Bureau of Transportation' });
    expect(rides.find((l) => l.line.startsWith('のぞみ'))).toMatchObject({ mode: 'fast-rail', from: 'Shinagawa', to: 'Tokyo', toward: 'Tokyo' });
    expect(rides.some((l) => l.mode === 'bus')).toBe(true);
  });

  it('drops a trip number standing in for a line name, and sets shouted names in ordinary case', () => {
    const [first] = read('sapporo-susukino', query({ from: { lat: 43.0687, lng: 141.3508 }, to: { lat: 43.0553, lng: 141.353 }, time: 10 * 60 }));
    const ride = first!.legs.find((l) => l.mode !== 'walk')!;
    expect(ride).toMatchObject({ line: '', code: '', from: 'Sapporo', to: 'Susukino', toward: 'Makomanai', color: null });
    expect(ride.operator).not.toBe('');
  });

  it('offers the way on foot when the service gives one', () => {
    const options = read('sapporo-susukino', query({ from: { lat: 43.0687, lng: 141.3508 }, to: { lat: 43.0553, lng: 141.353 }, time: 10 * 60 }));
    const walk = options.find((o) => o.legs.every((l) => l.mode === 'walk'));
    expect(walk).toMatchObject({ start: 10 * 60, end: 10 * 60 + 22, transfers: 0 });
    expect(pathKm(decodePath(walk!.legs[0]!.path))).toBeGreaterThan(1);
  });

  it('thins a long path to a size worth saving without moving it', () => {
    const [first] = read('tokyo-nagano', query({ to: { lat: 36.6431, lng: 138.1887 } }));
    const fast = first!.legs.find((l) => l.mode === 'fast-rail')!;
    const points = decodePath(fast.path);
    expect(fast.path.length).toBeLessThan(12_000);
    expect(points.length).toBeGreaterThan(100);
    expect(pathKm(points)).toBeGreaterThan(190);
    expect(pathKm(points)).toBeLessThan(260);
  });

  it('gives options a saved route accepts', () => {
    const q = query({ from: GOTANDA, to: NIHOMBASHI });
    for (const option of read('gotanda-nihombashi', q)) {
      expect(tidyRoute({ source: 'transitous', date: q.date, from: q.from, to: q.to, legs: option.legs })).not.toBeNull();
    }
  });

  it('counts minutes past midnight as the next day', () => {
    const options = read('tokyo-yokohama-late', query({ time: 23 * 60 + 50 }));
    expect(options[0]).toMatchObject({ start: 23 * 60 + 53, end: 24 * 60 + 22 });
    expect(options.some((o) => o.start >= 1440)).toBe(true);
  });

  it('answers null for what is not a plan, and skips options it cannot read', () => {
    expect(parseTransitous(null, query())).toBeNull();
    expect(parseTransitous({ error: 'nope' }, query())).toBeNull();
    expect(parseTransitous({ itineraries: [] }, query())).toEqual([]);
    const good = (fixture('tokyo-yokohama-arrive') as { itineraries: unknown[] }).itineraries[0];
    expect(parseTransitous({ itineraries: [{ legs: [{ mode: 'RAIL' }] }, 7, { legs: [] }, good] }, query())).toHaveLength(1);
  });
});

describe('a walk the whole way', () => {
  const SENSOJI = { lat: 35.7148, lng: 139.7967 };
  const q = query({ from: { lat: 35.7138, lng: 139.7773 }, to: SENSOJI, time: 10 * 60, wishes: { onFoot: true } });

  it('comes back as one walking leg with its path and length', () => {
    const options = read('ueno-sensoji-foot', q);
    expect(options).toHaveLength(1);
    const [walk] = options;
    expect(walk).toMatchObject({ start: 10 * 60, end: 10 * 60 + 33, transfers: 0 });
    expect(walk!.legs).toHaveLength(1);
    expect(walk!.legs[0]).toMatchObject({ mode: 'walk', from: '', to: '', line: '' });
    const points = decodePath(walk!.legs[0]!.path);
    expect(points.length).toBeGreaterThan(20);
    expect(pathKm(points)).toBeGreaterThan(2);
    expect(pathKm(points)).toBeLessThan(2.8);
    expect(distanceKm({ lat: points.at(-1)![0], lng: points.at(-1)![1] }, SENSOJI)).toBeLessThan(0.05);
    expect(walk!.detail![0]).toMatchObject({ tripId: '', meters: 2396, between: [] });
  });
});

describe('the timetable behind each leg', () => {
  const HARAJUKU = { lat: 35.6702, lng: 139.7027 };
  const q = query({ to: HARAJUKU, time: 9 * 60 + 30 });
  const options = () => read('tokyo-harajuku-via', q);

  it('gives every leg its two ends and the stops between, with times on the trip\'s own clock', () => {
    const [first] = options();
    const detail = first!.detail!;
    expect(detail).toHaveLength(first!.legs.length);
    const [walkIn, ride, walkOut] = detail;
    // The ends of the trip itself are not stops: no name, no id.
    expect(walkIn).toMatchObject({ tripId: '', meters: 9, from: { name: '', stopId: '', depart: 9 * 60 + 30 }, to: { name: 'Tōkyō', stopId: 'jp-tokyo-rail_JR-East.Yamanote.Tokyo', arrive: 9 * 60 + 31 } });
    expect(walkOut).toMatchObject({ meters: 339, from: { name: 'Harajuku' }, to: { name: '', stopId: '', arrive: 10 * 60 + 6 } });
    expect(ride).toMatchObject({
      tripId: '20261228_08:40_jp-tokyo-rail_JR-East.Yamanote.805G.Weekday',
      meters: null,
      from: { name: 'Tōkyō', depart: 9 * 60 + 31 },
      to: { name: 'Harajuku', stopId: 'jp-tokyo-rail_JR-East.Yamanote.Harajuku', arrive: 10 * 60 + 1 },
    });
    expect(ride!.between).toHaveLength(first!.legs[1]!.stops);
    expect(ride!.between.map((s) => s.name)).toContain('Shinagawa');
    // Each stop between has its own id and place, and the times run on.
    let last = ride!.from.depart!;
    for (const stop of ride!.between) {
      expect(stop.stopId).toMatch(/^jp-tokyo-rail_JR-East\.Yamanote\./);
      expect(distanceKm(stop, TOKYO)).toBeLessThan(12);
      expect(stop.arrive!).toBeGreaterThanOrEqual(last);
      expect(stop.depart!).toBeGreaterThanOrEqual(stop.arrive!);
      last = stop.depart!;
    }
    expect(ride!.to.arrive!).toBeGreaterThanOrEqual(last);
  });

  it('shows a change between two operators\' stops as a short walk with its length', () => {
    const shinkansen = options()[1]!;
    expect(shinkansen.legs.map((l) => l.mode)).toEqual(['walk', 'fast-rail', 'walk', 'rail', 'walk']);
    const [, fast, change] = shinkansen.detail!;
    expect(fast).toMatchObject({ tripId: '20261228_09:33_jp-japan-rail_2345530', between: [], from: { name: 'Tokyo', stopId: 'jp-japan-rail_1748' }, to: { name: 'Shinagawa', arrive: 9 * 60 + 39 } });
    expect(change).toMatchObject({ meters: 368, from: { stopId: 'jp-japan-rail_1753' }, to: { stopId: 'jp-tokyo-rail_JR-East.Yamanote.Shinagawa' } });
  });

  it('keeps the legs themselves as they were', () => {
    const keys = ['mode', 'line', 'code', 'toward', 'operator', 'from', 'to', 'start', 'end', 'stops', 'color', 'path'];
    for (const option of [...options(), ...read('gotanda-nihombashi', query({ from: GOTANDA, to: NIHOMBASHI }))]) {
      for (const leg of option.legs) expect(Object.keys(leg)).toEqual(keys);
    }
  });

  it('leaves out stops it cannot place, and the whole schedule when a leg\'s end is one', () => {
    // This older fixture kept only the names of the stops passed.
    const [first] = read('gotanda-nihombashi', query({ from: GOTANDA, to: NIHOMBASHI }));
    expect(first!.detail).toHaveLength(3);
    expect(first!.detail![1]!.between).toEqual([]);
    const good = (fixture('tokyo-harajuku-via') as { itineraries: { legs: Record<string, unknown>[] }[] }).itineraries[0]!;
    const lost = { ...good, legs: good.legs.map((leg, i) => (i === 1 ? { ...leg, to: { name: 'Harajuku' } } : leg)) };
    const [option] = parseTransitous({ itineraries: [lost] }, q)!;
    expect(option!.legs).toHaveLength(3);
    expect(option!.detail).toBeUndefined();
  });
});

describe('tidyName', () => {
  it.each([
    ['SHIN-HAKODATE-HOKUTO', 'Shin-Hakodate-Hokuto'],
    ['TOKYO', 'Tokyo'],
    ['MEIJI-JINGUMAE (HARAJUKU)', 'Meiji-Jingumae (Harajuku)'],
    ['Tōkyō', 'Tōkyō'],
    ['(Local) Atami', '(Local) Atami'],
    ['JR', 'JR'],
    ['東京', '東京'],
    ['  two   spaces ', 'two spaces'],
    ['Ｅ快速２０７号', 'E快速207号'],
  ])('%s → %s', (from, to) => {
    expect(tidyName(from)).toBe(to);
  });
});

describe('rankOptions', () => {
  const q = query({ from: GOTANDA, to: NIHOMBASHI });

  it('puts the earliest arrival first and a one-stop Shinkansen hop last, with a word of caution', () => {
    const ranked = rankOptions(read('gotanda-nihombashi', q), q);
    const plain = ranked.filter((o) => o.caution === null);
    expect(plain.length).toBeGreaterThan(0);
    expect(plain.map((o) => o.end)).toEqual([...plain.map((o) => o.end)].sort((a, b) => a - b));
    // Every option that hops on a Shinkansen comes after every one that doesn't.
    const firstOdd = ranked.findIndex((o) => o.caution !== null);
    expect(firstOdd).toBeGreaterThan(0);
    expect(ranked.slice(firstOdd).every((o) => o.caution !== null)).toBe(true);
    expect(ranked[firstOdd]!.caution).toMatch(/high-speed train/);
    expect(ranked[0]!.legs.some((l) => l.mode === 'fast-rail')).toBe(false);
  });

  it('does not caution about a Shinkansen that goes somewhere', () => {
    const nagano = query({ to: { lat: 36.6431, lng: 138.1887 } });
    for (const option of read('tokyo-nagano', nagano)) expect(cautionFor(option)).toBeNull();
  });

  it('leaves out options that start the next day', () => {
    const late = query({ time: 23 * 60 + 50 });
    const ranked = rankOptions(read('tokyo-yokohama-late', late), late);
    expect(ranked.length).toBeGreaterThan(0);
    expect(ranked.every((o) => o.start < 1440)).toBe(true);
  });

  it('arriving by a time, puts the latest departure first', () => {
    const by = query({ arriveBy: true, time: 12 * 60 });
    const ranked = rankOptions(read('tokyo-yokohama-arrive', by), by).filter((o) => o.caution === null);
    expect(ranked.map((o) => o.start)).toEqual([...ranked.map((o) => o.start)].sort((a, b) => b - a));
    expect(ranked.every((o) => o.end <= 12 * 60)).toBe(true);
  });

  it('drops repeats and options another one beats outright', () => {
    const base = read('tokyo-yokohama-arrive', query())[0]!;
    const slower: RouteOption = { ...base, id: 'slower', end: base.end + 10 };
    const fewerChanges: RouteOption = { ...base, id: 'calm', start: base.start - 5, end: base.end + 10, transfers: 0, legs: base.legs.map((l) => ({ ...l, line: `${l.line} x` })) };
    const ranked = rankOptions([base, { ...base, id: 'twin' }, slower, { ...fewerChanges, transfers: base.transfers + 1 }], query());
    expect(ranked.map((o) => o.id)).toEqual([base.id]);
  });

  it('asks for later and earlier options from the edges of what is showing', () => {
    const shown = rankOptions(read('gotanda-nihombashi', q), q);
    const later = laterQuery(q, shown)!;
    expect(later).toMatchObject({ arriveBy: false, time: Math.max(...shown.map((o) => o.start)) + 1 });
    const earlier = earlierQuery(q, shown)!;
    expect(earlier).toMatchObject({ arriveBy: true, time: Math.min(...shown.map((o) => o.end)) - 1 });
    expect(laterQuery(q, [])).toBeNull();
    expect(earlierQuery(q, [])).toBeNull();
    expect(laterQuery(q, [{ ...shown[0]!, start: 1439 }])).toBeNull();
  });
});

describe('createTransitous', () => {
  const answer = (status: number, body: unknown): FetchLike => async () => ({ ok: status >= 200 && status < 300, status, json: async () => body });

  it('asks once and returns what it read', async () => {
    const urls: string[] = [];
    const provider = createTransitous({
      fetch: async (url) => {
        urls.push(url);
        return { ok: true, status: 200, json: async () => fixture('tokyo-yokohama-arrive') };
      },
    });
    const found = await provider.find(query({ arriveBy: true, time: 12 * 60 }));
    expect(found).toHaveLength(3);
    expect(urls).toEqual([transitousUrl(query({ arriveBy: true, time: 12 * 60 }))]);
    expect(provider.keepsRoute).toBe(true);
    expect(provider.credit.href).toBe('https://transitous.org/sources/');
  });

  it('asks again with a longer walk allowed when places far apart get no answer at all', async () => {
    const urls: string[] = [];
    const empty = { itineraries: [], direct: [] };
    const provider = createTransitous({
      fetch: async (url) => {
        urls.push(url);
        return { ok: true, status: 200, json: async () => (url.includes('maxPostTransitTime=3600') ? fixture('tokyo-yokohama-arrive') : empty) };
      },
    });
    // Tokyo to Yokohama is far enough that a place off the main line may be what is in the way.
    expect(await provider.find(query({ arriveBy: true, time: 12 * 60 }))).toHaveLength(3);
    expect(urls.map((u) => [new URL(u).searchParams.get('maxPreTransitTime'), new URL(u).searchParams.get('maxPostTransitTime'), new URL(u).searchParams.get('maxDirectTime')])).toEqual([
      ['1800', '1800', '3600'],
      ['3600', '3600', '3600'],
    ]);
    expect(urls[1]).toBe(transitousUrl(query({ arriveBy: true, time: 12 * 60 }), undefined, 3600));

    // Two places a short way apart are asked about once: a longer walk to a station would find nothing new.
    urls.length = 0;
    expect(await provider.find(query({ from: TOKYO, to: NIHOMBASHI }))).toEqual([]);
    expect(urls).toHaveLength(1);

    // And nothing found twice is nothing found.
    urls.length = 0;
    const none = createTransitous({ fetch: async (url) => (urls.push(url), { ok: true, status: 200, json: async () => empty }) });
    expect(await none.find(query())).toEqual([]);
    expect(urls).toHaveLength(2);
  });

  it('keeps to a walk the person chose, even when nothing is found within it', async () => {
    const urls: string[] = [];
    const empty = { itineraries: [], direct: [] };
    const provider = createTransitous({ fetch: async (url) => (urls.push(url), { ok: true, status: 200, json: async () => empty }) });
    expect(await provider.find(query({ wishes: { walkMin: 20 } }))).toEqual([]);
    expect(urls).toHaveLength(1);
    expect(new URL(urls[0]!).searchParams.get('maxPostTransitTime')).toBe('1200');

    // Other wishes still get the second try, and keep their wishes in it.
    urls.length = 0;
    expect(await provider.find(query({ wishes: { rides: ['rail'], maxChanges: 1 } }))).toEqual([]);
    expect(urls).toHaveLength(2);
    expect(Object.fromEntries(new URL(urls[1]!).searchParams)).toMatchObject({ maxPreTransitTime: '3600', maxTransfers: '1', transitModes: 'HIGHSPEED_RAIL,LONG_DISTANCE,NIGHT_RAIL,REGIONAL_RAIL,SUBURBAN' });
  });

  it('on foot, gives only the ways that walk the whole way, and never asks again', async () => {
    const urls: string[] = [];
    const rides = (fixture('tokyo-yokohama-arrive') as { itineraries: unknown[] }).itineraries;
    const walks = (fixture('ueno-sensoji-foot') as { direct: unknown[] }).direct;
    const provider = createTransitous({ fetch: async (url) => (urls.push(url), { ok: true, status: 200, json: async () => ({ itineraries: rides, direct: walks }) }) });
    const found = await provider.find(query({ wishes: { onFoot: true } }));
    expect(found).toHaveLength(1);
    expect(found[0]!.legs.every((l) => l.mode === 'walk')).toBe(true);
    expect(urls).toEqual([transitousUrl(query({ wishes: { onFoot: true } }))]);

    // Nothing within three hours' walk is nothing: a longer walk to a station is beside the point.
    urls.length = 0;
    const empty = createTransitous({ fetch: async (url) => (urls.push(url), { ok: true, status: 200, json: async () => ({ itineraries: [], direct: [] }) }) });
    expect(await empty.find(query({ wishes: { onFoot: true } }))).toEqual([]);
    expect(urls).toHaveLength(1);
  });

  it.each([
    [429, 'limit'],
    [500, 'service'],
    [404, 'service'],
  ])('turns a %i into a "%s" failure', async (status, kind) => {
    const err = await createTransitous({ fetch: answer(status, {}) }).find(query()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RouteError);
    expect((err as RouteError).kind).toBe(kind);
  });

  it('says so when the answer cannot be read or never comes', async () => {
    const unreadable = await createTransitous({ fetch: answer(200, { hello: 1 }) }).find(query()).catch((e: unknown) => e);
    expect((unreadable as RouteError).kind).toBe('service');
    const offline = await createTransitous({ fetch: async () => Promise.reject(new TypeError('Failed to fetch')) }).find(query()).catch((e: unknown) => e);
    expect((offline as RouteError).kind).toBe('network');
  });

  it('passes on the caller\'s own cancel untouched', async () => {
    const stop = new AbortController();
    const provider = createTransitous({
      fetch: (_url, init) => new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(init.signal?.reason))),
    });
    const pending = provider.find(query(), stop.signal).catch((e: unknown) => e);
    stop.abort();
    const err = await pending;
    expect(err).not.toBeInstanceOf(RouteError);
    expect((err as Error).name).toBe('AbortError');
    await expect(provider.find(query(), stop.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });
});
