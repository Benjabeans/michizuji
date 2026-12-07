import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodePath, distanceKm } from '@shared';
import type { PathPoint } from '@shared';
import { createNavitime, navitimeUrl, parseNavitime } from './navitime.ts';
import { RouteError } from './types.ts';
import type { RouteOption, RouteQuery } from './types.ts';

// The fixtures are hand-built from NAVITIME's published spec (the route_transit and
// shape_transit pages, and the worked fare examples under Tips), field for field. They are NOT
// captured from the live API: nobody here has a key. Stations and their ids are real; times,
// fares and shape points are plausible values, not NAVITIME's.
const text = (name: string): string => readFileSync(new URL(`./fixtures/navitime-${name}.json`, import.meta.url), 'utf8');
// A fresh, editable copy each time.
const fixture = (name: string) => JSON.parse(text(name));

const KITTE = { lat: 35.679824, lng: 139.76487 };
const TOCHO = { lat: 35.689487, lng: 139.691706 };
const YAESU = { lat: 35.6804, lng: 139.7698 };
const HONGANJI = { lat: 34.991389, lng: 135.758611 };
// Where the fixtures put the stations.
const TOKYO_ST = { lat: 35.681391, lng: 139.766103 };
const YOTSUYA_ST = { lat: 35.686032, lng: 139.730781 };
const SHINJUKU_ST = { lat: 35.689729, lng: 139.700464 };
const SHINAGAWA_ST = { lat: 35.628062, lng: 139.7389 };
const KYOTO_ST = { lat: 34.985849, lng: 135.758767 };

const HOST = 'navitime-route-totalnavi.p.rapidapi.com';
const KEY = 'test-key-5f3a9c0e7b21d';

function query(over: Partial<RouteQuery> = {}): RouteQuery {
  return { from: KITTE, to: TOCHO, date: '2027-04-12', time: 8 * 60, arriveBy: false, tz: 'Asia/Tokyo', ...over };
}
const kyotoQuery = (over: Partial<RouteQuery> = {}) => query({ from: YAESU, to: HONGANJI, time: 9 * 60, ...over });

const shinjuku = (q: RouteQuery = query()) => parseNavitime(fixture('tokyo-shinjuku'), q);
const kyoto = (q: RouteQuery = kyotoQuery()) => parseNavitime(fixture('tokyo-kyoto'), q);

const near = (p: PathPoint | undefined, at: { lat: number; lng: number }) => (p ? distanceKm({ lat: p[0], lng: p[1] }, at) : Infinity);
const passesNear = (path: string, at: { lat: number; lng: number }) => Math.min(...decodePath(path).map((p) => near(p, at)));

/** An answer with one route of a single move between two places, for small cases. */
function single(move: Record<string, unknown>) {
  return {
    items: [
      {
        sections: [
          { type: 'point', coord: { lat: 35.68, lon: 139.76 }, name: 'start' },
          { type: 'move', from_time: '2027-04-12T08:00:00+09:00', to_time: '2027-04-12T08:10:00+09:00', ...move },
          { type: 'point', coord: { lat: 35.69, lon: 139.7 }, name: 'goal' },
        ],
      },
    ],
  };
}

describe('navitimeUrl', () => {
  it('asks route_transit for five routes with shapes, from and to the two positions, leaving at the time', () => {
    const url = new URL(navitimeUrl(query()));
    expect(url.origin + url.pathname).toBe(`https://${HOST}/route_transit`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      start: '35.679824,139.76487',
      goal: '35.689487,139.691706',
      start_time: '2027-04-12T08:00:00',
      limit: '5',
      shape: 'true',
      datum: 'wgs84',
      coord_unit: 'degree',
    });
  });

  it('sends goal_time instead of start_time to arrive by the time', () => {
    const params = new URL(navitimeUrl(query({ arriveBy: true, time: 18 * 60 + 5 }))).searchParams;
    expect(params.get('goal_time')).toBe('2027-04-12T18:05:00');
    expect(params.has('start_time')).toBe(false);
  });

  it('rounds positions to six decimals', () => {
    const params = new URL(navitimeUrl(query({ from: { lat: 35.123456789, lng: 139.1 } }))).searchParams;
    expect(params.get('start')).toBe('35.123457,139.1');
  });

  it("turns a time in another zone into Japan's wall clock", () => {
    const at = (over: Partial<RouteQuery>) => new URL(navitimeUrl(query(over))).searchParams.get('start_time');
    // 16:00 in Los Angeles (summer time, UTC-7) is 08:00 the next day in Tokyo.
    expect(at({ date: '2027-04-11', time: 16 * 60, tz: 'America/Los_Angeles' })).toBe('2027-04-12T08:00:00');
    expect(at({ date: '2027-04-11', time: 23 * 60 + 30, tz: 'UTC' })).toBe('2027-04-12T08:30:00');
    expect(at({ date: '2027-12-31', time: 10 * 60, tz: 'Pacific/Honolulu' })).toBe('2028-01-01T05:00:00');
  });
});

describe('parseNavitime', () => {
  it('reads walk, subway, change of trains, rail and walk in order', () => {
    const [direct, viaYotsuya] = shinjuku();
    expect(direct?.id).toBe('navitime:0:480-515');
    expect(viaYotsuya).toMatchObject({ id: 'navitime:1:480-524', start: 480, end: 524, transfers: 1 });
    const legs = viaYotsuya!.legs.map(({ path, ...rest }) => rest);
    expect(legs).toEqual([
      { mode: 'walk', line: '', code: '', toward: '', operator: '', from: '', to: '東京', start: 480, end: 487, stops: 0, color: null },
      {
        mode: 'subway',
        line: '東京メトロ丸ノ内線',
        code: 'M',
        toward: '荻窪',
        operator: '東京地下鉄（メトロ）',
        from: '東京',
        to: '四ツ谷',
        start: 490,
        end: 502,
        stops: 0,
        color: '#f62e36',
      },
      {
        mode: 'rail',
        line: 'ＪＲ中央線快速',
        code: 'JC',
        toward: '高尾（東京都）',
        operator: 'ＪＲ東日本',
        from: '四ツ谷',
        to: '新宿',
        start: 507,
        end: 512,
        stops: 0,
        color: '#f15a22',
      },
      { mode: 'walk', line: '', code: '', toward: '', operator: '', from: '新宿', to: '', start: 512, end: 524, stops: 0, color: null },
    ]);
  });

  it('reads a Shinkansen ride, and a change of trains with no walk between', () => {
    const [direct, viaShinagawa] = kyoto();
    expect(direct).toMatchObject({ start: 540, end: 693, transfers: 0 });
    expect(direct!.legs.map((l) => l.mode)).toEqual(['walk', 'fast-rail', 'walk']);
    expect(direct!.legs[1]).toMatchObject({
      line: 'のぞみ（東海道）',
      code: '',
      toward: '新大阪',
      operator: 'ＪＲ東海',
      from: '東京',
      to: '京都',
      start: 552,
      end: 684,
      color: '#0072bc',
    });
    expect(viaShinagawa).toMatchObject({ start: 540, end: 700, transfers: 1 });
    expect(viaShinagawa!.legs.map((l) => [l.mode, l.from, l.to, l.start, l.end])).toEqual([
      ['walk', '', '東京', 540, 545],
      ['rail', '東京', '品川', 545, 556],
      ['fast-rail', '品川', '京都', 566, 691],
      ['walk', '京都', '', 691, 700],
    ]);
    expect(viaShinagawa!.legs[1]).toMatchObject({ line: 'ＪＲ山手線外回り', code: 'JY', operator: 'ＪＲ東日本', color: '#80c241' });
  });

  it('takes the IC-card total from reference_fare, then the ticket total', () => {
    expect(shinjuku()[1]!.fare).toEqual({ amount: 345, currency: 'JPY', perPerson: true });
    // Shinkansen: base fare plus the non-reserved express fee, no IC fare.
    expect(kyoto()[0]!.fare).toEqual({ amount: 13320, currency: 'JPY', perPerson: true });
    const raw = fixture('tokyo-shinjuku');
    delete raw.items[1].summary.move.reference_fare.lowest_total_ic;
    expect(parseNavitime(raw, query())[1]!.fare?.amount).toBe(350);
  });

  it('without reference_fare, adds the default seat charge to the IC or ticket total', () => {
    // unit_48 (IC) over unit_0 (ticket).
    expect(shinjuku()[0]!.fare?.amount).toBe(208);
    // unit_0 8360 plus the leg's default_extra_fare (non-reserved, 4960).
    expect(kyoto()[1]!.fare?.amount).toBe(13320);
  });

  it('gives no fare when the answer has none', () => {
    const raw = fixture('tokyo-shinjuku');
    delete raw.items[1].summary.move.fare;
    delete raw.items[1].summary.move.reference_fare;
    expect(parseNavitime(raw, query())[1]!.fare).toBeNull();
  });

  it('counts rides minus one when the summary has no transit_count', () => {
    const raw = fixture('tokyo-kyoto');
    for (const item of raw.items) delete item.summary.move.transit_count;
    expect(parseNavitime(raw, kyotoQuery()).map((o) => o.transfers)).toEqual([0, 1]);
  });

  it('counts stations passed when the ride lists them, leaving out its two ends', () => {
    const raw = fixture('tokyo-kyoto');
    const names = ['東京', '有楽町', '新橋', '浜松町', '田町', '高輪ゲートウェイ', '品川'];
    raw.items[1].sections[3].transport.calling_at = names.map((name, i) => ({
      node_id: i === 0 ? '00006668' : i === names.length - 1 ? '00007825' : `0000990${i}`,
      name,
    }));
    expect(parseNavitime(raw, kyotoQuery())[1]!.legs[1]!.stops).toBe(5);
  });

  it("counts minutes on the query's day in the query's zone", () => {
    // 08:00 in Tokyo is 16:00 the day before in Los Angeles.
    expect(shinjuku(query({ date: '2027-04-11', tz: 'America/Los_Angeles' }))[1]).toMatchObject({ start: 960, end: 1004 });
    // Asked about the day before: the route runs past midnight of that day.
    expect(shinjuku(query({ date: '2027-04-11' }))[1]!.legs[1]).toMatchObject({ start: 1440 + 490, end: 1440 + 502 });
  });

  it('reads times without an offset as Japan time, and times in UTC', () => {
    const bare = parseNavitime(JSON.parse(text('tokyo-shinjuku').replaceAll('+09:00', '')), query());
    expect(bare).toEqual(shinjuku());
    const utc = parseNavitime(single({ move: 'walk', from_time: '2027-04-11T23:00:00Z', to_time: '2027-04-11T23:10:00Z' }), query());
    expect(utc[0]).toMatchObject({ start: 480, end: 490, transfers: 0, fare: null });
  });

  it('maps NAVITIME transport types onto modes', () => {
    const mode = (move: string, line = '', company = '') =>
      parseNavitime(single({ move, line_name: line, transport: { name: line, company: { name: company } } }), query())[0]?.legs[0]?.mode;
    expect(mode('walk')).toBe('walk');
    expect(mode('superexpress_train', 'のぞみ')).toBe('fast-rail');
    expect(mode('domestic_flight')).toBe('air');
    expect(mode('ferry')).toBe('ferry');
    expect(mode('local_bus')).toBe('bus');
    expect(mode('highway_bus')).toBe('bus');
    expect(mode('shuttle_bus')).toBe('bus');
    expect(mode('car')).toBe('other');
    expect(mode('unknown')).toBe('other');
    expect(mode('local_train', 'ＪＲ山手線外回り', 'ＪＲ東日本')).toBe('rail');
    expect(mode('ultraexpress_train', 'スカイライナー', '京成電鉄')).toBe('rail');
    expect(mode('local_train', '東京メトロ銀座線', '東京地下鉄（メトロ）')).toBe('subway');
    expect(mode('local_train', '都営大江戸線', '東京都交通局')).toBe('subway');
    expect(mode('local_train', '名古屋市営東山線', '名古屋市交通局')).toBe('subway');
    expect(mode('local_train', '御堂筋線', '大阪市高速電気軌道')).toBe('subway');
    expect(mode('local_train', '都電荒川線', '東京都交通局')).toBe('tram');
    expect(mode('local_train', '長崎電気軌道１系統', '長崎電気軌道')).toBe('tram');
  });

  it("cuts each leg's path from the route's shapes", () => {
    for (const option of [...shinjuku(), ...kyoto()]) {
      for (const leg of option.legs) expect(decodePath(leg.path).length).toBeGreaterThanOrEqual(2);
      // Each leg's path starts where the one before it stopped.
      for (let k = 1; k < option.legs.length; k++) {
        expect(decodePath(option.legs[k]!.path)[0]).toEqual(decodePath(option.legs[k - 1]!.path).at(-1));
      }
    }
    const [direct, viaYotsuya] = shinjuku();
    expect(near(decodePath(viaYotsuya!.legs[0]!.path)[0], KITTE)).toBeLessThan(0.01);
    // The walk ends where the shapes' walk piece meets the subway, not at the point nearest the
    // station's own position (which is a few steps back along the walk).
    expect(near(decodePath(viaYotsuya!.legs[0]!.path).at(-1), { lat: 35.6817, lng: 139.7646 })).toBeLessThan(0.001);
    const marunouchi = decodePath(viaYotsuya!.legs[1]!.path);
    expect(near(marunouchi[0], TOKYO_ST)).toBeLessThan(0.2);
    expect(near(marunouchi.at(-1), YOTSUYA_ST)).toBeLessThan(0.05);
    // By Ginza: the line's own way, not a straight line.
    expect(passesNear(viaYotsuya!.legs[1]!.path, { lat: 35.6717, lng: 139.764 })).toBeLessThan(0.05);
    expect(near(decodePath(viaYotsuya!.legs[2]!.path).at(-1), SHINJUKU_ST)).toBeLessThan(0.05);
    expect(near(decodePath(viaYotsuya!.legs[3]!.path).at(-1), TOCHO)).toBeLessThan(0.01);
    // The Chuo Line from Tokyo runs north by Ochanomizu before turning west.
    expect(passesNear(direct!.legs[1]!.path, { lat: 35.6995, lng: 139.7653 })).toBeLessThan(0.05);

    const viaShinagawa = kyoto()[1]!;
    expect(near(decodePath(viaShinagawa.legs[1]!.path).at(-1), SHINAGAWA_ST)).toBeLessThan(0.05);
    const shinkansen = decodePath(viaShinagawa.legs[2]!.path);
    expect(near(shinkansen[0], SHINAGAWA_ST)).toBeLessThan(0.05);
    expect(near(shinkansen.at(-1), KYOTO_ST)).toBeLessThan(0.05);
    expect(passesNear(viaShinagawa.legs[2]!.path, { lat: 35.1709, lng: 136.8815 })).toBeLessThan(1);
  });

  /** Every leg's path is the straight line between its two stops. */
  function expectStraightLegs(options: RouteOption[], stops: { lat: number; lng: number }[]) {
    const legs = options[1]!.legs;
    expect(legs).toHaveLength(stops.length - 1);
    legs.forEach((leg, k) => {
      const points = decodePath(leg.path);
      expect(points).toHaveLength(2);
      expect(near(points[0], stops[k]!)).toBeLessThan(0.002);
      expect(near(points[1], stops[k + 1]!)).toBeLessThan(0.002);
    });
  }

  it('draws straight lines between stops when there are no shapes', () => {
    const raw = fixture('tokyo-shinjuku');
    for (const item of raw.items) delete item.shapes;
    expectStraightLegs(parseNavitime(raw, query()), [KITTE, TOKYO_ST, YOTSUYA_ST, SHINJUKU_ST, TOCHO]);
  });

  it("draws straight lines when the shapes don't fit the stops, or can't be read", () => {
    const raw = fixture('tokyo-shinjuku');
    // Moved 11 km north: no longer the route's way.
    for (const f of raw.items[1].shapes.features) f.geometry.coordinates = f.geometry.coordinates.map(([lng, lat]: number[]) => [lng, lat! + 0.1]);
    expectStraightLegs(parseNavitime(raw, query()), [KITTE, TOKYO_ST, YOTSUYA_ST, SHINJUKU_ST, TOCHO]);

    const junk = fixture('tokyo-shinjuku');
    junk.items[1].shapes = {
      type: 'FeatureCollection',
      features: [null, 7, { geometry: { type: 'LineString', coordinates: [[1], 'x', [200, 100], null] } }, { geometry: { type: 'Point', coordinates: [139.7, 35.6] } }],
    };
    expectStraightLegs(parseNavitime(junk, query()), [KITTE, TOKYO_ST, YOTSUYA_ST, SHINJUKU_ST, TOCHO]);
  });

  it('turns round a shape piece drawn against the direction of travel', () => {
    const raw = fixture('tokyo-shinjuku');
    for (const f of raw.items[1].shapes.features) if (f.properties.ways === 'transport') f.geometry.coordinates.reverse();
    expect(parseNavitime(raw, query())).toEqual(shinjuku());
  });

  it('keeps the walks when the shapes have no ride pieces, and draws the rides straight', () => {
    // shape_transit leaves ride lines out unless asked; route_transit may do the same.
    const raw = fixture('tokyo-shinjuku');
    const shapes = raw.items[1].shapes;
    shapes.features = shapes.features.filter((f: { properties: { ways: string } }) => f.properties.ways === 'walk');
    const legs = parseNavitime(raw, query())[1]!.legs;
    expect(decodePath(legs[0]!.path).length).toBeGreaterThan(2);
    expect(decodePath(legs[3]!.path).length).toBeGreaterThan(2);
    // Straight from Tokyo Station to Yotsuya Station: no point on the way, only around the two
    // (the end of the walk to the platform, and the walk piece inside Yotsuya station).
    const subway = decodePath(legs[1]!.path);
    expect(subway.every((p) => near(p, TOKYO_ST) < 0.2 || near(p, YOTSUYA_ST) < 0.2)).toBe(true);
    expect(near(subway.at(-1), YOTSUYA_ST)).toBeLessThan(0.05);
    const rail = decodePath(legs[2]!.path);
    expect(rail).toHaveLength(2);
    expect(near(rail[1], SHINJUKU_ST)).toBeLessThan(0.05);
  });

  it('leaves a path empty only where a stop has no position', () => {
    const raw = fixture('tokyo-shinjuku');
    delete raw.items[1].sections[4].coord; // Yotsuya
    const legs = parseNavitime(raw, query())[1]!.legs;
    expect(legs.map((l) => l.path === '')).toEqual([false, true, true, false]);
  });

  it('never throws on odd input, and skips routes it cannot read', () => {
    for (const json of [null, undefined, 7, 'x', [], {}, { items: null }, { items: {} }, { items: [null, 1, 'x', [], {}] }]) {
      expect(parseNavitime(json, query())).toEqual([]);
    }
    expect(parseNavitime({ items: [{ summary: {}, sections: [] }] }, query())).toEqual([]);
    expect(parseNavitime({ items: [{ sections: [{ type: 'point', name: 'start' }, { type: 'point', name: 'goal' }] }] }, query())).toEqual([]);
    expect(parseNavitime({ items: [{ sections: [{ type: 'move', from_time: 5 }, 'x', null] }] }, query())).toEqual([]);
    expect(parseNavitime(single({ move: 'walk', to_time: 'soon' }), query())).toEqual([]);
    // A route with one unreadable move is dropped whole; the others stay.
    const raw = fixture('tokyo-shinjuku');
    delete raw.items[0].sections[3].to_time;
    expect(parseNavitime(raw, query()).map((o) => o.id)).toEqual(['navitime:1:480-524']);
  });
});

// ---------------------------------------------------------------------------------------------

/** A stand-in for fetch that records each call and answers with `answer`. */
function fakeFetch(answer: (init: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl: typeof fetch = async (input, init = {}) => {
    calls.push({ url: String(input), init });
    return answer(init);
  };
  return { fetchImpl, calls };
}

const reply = (status: number, body: unknown) => () =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function failureOf(answer: (init: RequestInit) => Response | Promise<Response>): Promise<RouteError> {
  const { fetchImpl } = fakeFetch(answer);
  const err = await createNavitime(KEY, fetchImpl)
    .find(query())
    .then(
      () => null,
      (e: unknown) => e,
    );
  if (!(err instanceof RouteError)) throw new Error(`expected a RouteError, got ${String(err)}`);
  return err;
}

const ERRORS: [string, () => Response | Promise<Response>, RouteError['kind']][] = [
  ['401 bad key', reply(401, { message: 'Invalid API key. Go to https://docs.rapidapi.com/docs/keys for more info.' }), 'key'],
  ['403 not subscribed', reply(403, { message: 'You are not subscribed to this API.' }), 'key'],
  [
    '429 monthly quota',
    reply(429, { message: 'You have exceeded the MONTHLY quota for Requests on your current plan, BASIC. Upgrade your plan at https://rapidapi.com/navitimejapan-navitimejapan/api/navitime-route-totalnavi' }),
    'limit',
  ],
  ['429 too many', reply(429, { message: 'Too many requests' }), 'limit'],
  ['403 rate limit message', reply(403, { message: 'You have exceeded the rate limit per second for your plan, BASIC, by the API provider' }), 'limit'],
  ['400 trial allowance', reply(400, { message: 'access count exceeded error' }), 'limit'],
  ['400 bad parameter', reply(400, { message: 'parameter error: start_time: required field' }), 'service'],
  ['500 too far', reply(500, { status_code: 500, message: 'This route does not observe the distance limit.' }), 'service'],
  ['500 internal', reply(500, { message: 'internal error' }), 'service'],
  ['503 not JSON', reply(503, 'Service Unavailable'), 'service'],
  ['504 timeout', reply(504, { message: 'Endpoint request timed out' }), 'service'],
  ['200 not JSON', reply(200, '<html>oops</html>'), 'service'],
  ['200 without items', reply(200, {}), 'service'],
  [
    'fetch rejected',
    () => {
      throw new TypeError('Failed to fetch');
    },
    'network',
  ],
  [
    'aborted, not by the caller',
    () => {
      throw new DOMException('The operation was aborted.', 'AbortError');
    },
    'network',
  ],
];

describe('createNavitime', () => {
  it('describes itself', () => {
    const p = createNavitime(KEY, fakeFetch(reply(200, { items: [] })).fetchImpl);
    expect({ id: p.id, name: p.name, credit: p.credit, keepsRoute: p.keepsRoute }).toEqual({
      id: 'navitime',
      name: 'NAVITIME',
      credit: { text: 'Routes from NAVITIME', href: 'https://www.navitime.co.jp/' },
      keepsRoute: false,
    });
  });

  it('makes one GET with the key in the header only, asks for no caching, and parses the answer', async () => {
    const { fetchImpl, calls } = fakeFetch(reply(200, fixture('tokyo-shinjuku')));
    const found = await createNavitime(KEY, fetchImpl).find(query());
    expect(found).toEqual(shinjuku());
    expect(calls).toHaveLength(1);
    const { url, init } = calls[0]!;
    expect(url).toBe(navitimeUrl(query()));
    expect(url).not.toContain(KEY);
    expect(init).toMatchObject({ method: 'GET', cache: 'no-store', headers: { 'X-RapidAPI-Key': KEY, 'X-RapidAPI-Host': HOST } });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('answers "no routes" for NAVITIME\'s route-not-found error, and for an empty list', async () => {
    const notFound = fakeFetch(reply(500, { status_code: 500, message: 'The specified route is not found.' }));
    await expect(createNavitime(KEY, notFound.fetchImpl).find(query())).resolves.toEqual([]);
    const empty = fakeFetch(reply(200, { items: [] }));
    await expect(createNavitime(KEY, empty.fetchImpl).find(query())).resolves.toEqual([]);
  });

  it.each(ERRORS)('%s → %s', async (_name, answer, kind) => {
    const err = await failureOf(answer);
    expect(err.kind).toBe(kind);
    expect(err.message).toMatch(/^[A-Z].*\.$/);
    expect(err.message).not.toContain(KEY);
  });

  it('says what to do about each failure', async () => {
    expect((await failureOf(ERRORS[0]![1])).message).toBe('NAVITIME refused the key. Check it in Settings.');
    expect((await failureOf(ERRORS[7]![1])).message).toBe('These places are too far apart for NAVITIME to find a route.');
  });

  it("hands the caller's own cancel back unchanged", async () => {
    const ctrl = new AbortController();
    const { fetchImpl } = fakeFetch(
      (init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        }),
    );
    const pending = createNavitime(KEY, fetchImpl).find(query(), ctrl.signal);
    ctrl.abort();
    await expect(pending).rejects.toBe(ctrl.signal.reason);
  });

  it('does not ask at all when already cancelled', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const { fetchImpl, calls } = fakeFetch(reply(200, { items: [] }));
    await expect(createNavitime(KEY, fetchImpl).find(query(), ctrl.signal)).rejects.toBe(ctrl.signal.reason);
    expect(calls).toHaveLength(0);
  });
});
