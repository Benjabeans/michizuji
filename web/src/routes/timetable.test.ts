import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodePath, distanceKm } from '@shared';
import { MAX_STATIONS, createTimetable, parseRun, parseStations, parseTrains, runUrl, stationsUrl, trainsUrl } from './timetable.ts';
import type { TrainQuery } from './timetable.ts';
import type { FetchLike } from './transitous.ts';
import { RouteError } from './types.ts';

/*
 * Real answers from the service about public stations on Monday 2026-12-28, cut down to the
 * fields read here:
 * - stations-asakusa, -tokyo, -kyoto: the station search for "Asakusa", "Tokyo" and "Kyoto"
 *   (type=STOP, ranked near each station).
 * - trains-tokyo-kyoto: direct trains from Tokyo Station to Kyoto Station leaving from 09:00,
 *   with overtaken trains asked for (slowDirect), without line shapes. Every train comes twice.
 * - trains-ueno-asakusa: direct rides from Ueno to Asakusa leaving from 09:30, as trainsUrl asks,
 *   line shapes kept: Ginza Line trains and one bus.
 * - trains-tokyo-ueno-arrive: direct trains from Tokyo Station to Ueno arriving by 09:30, asked
 *   with slowDirect: the service sent trains going the other way too.
 * - run-ginza: one Ginza Line train's whole run, Shibuya to Asakusa, line shape kept.
 * - run-hikari: Hikari 705's whole run, Tokyo to Okayama, without its line shape.
 */
const fixture = (name: string): unknown => JSON.parse(readFileSync(new URL(`./fixtures/timetable-${name}.json`, import.meta.url), 'utf8'));

const TOKYO = { lat: 35.6812, lng: 139.7671 };
const UENO = { lat: 35.7138, lng: 139.7773 };
const ASAKUSA = { lat: 35.7101, lng: 139.7983 };
const KYOTO = { lat: 34.9858, lng: 135.7588 };
const DAY = { date: '2026-12-28', tz: 'Asia/Tokyo' };

function trains(over: Partial<TrainQuery> = {}): TrainQuery {
  return { from: { ...TOKYO }, to: { ...KYOTO }, date: '2026-12-28', time: 9 * 60, arriveBy: false, tz: 'Asia/Tokyo', ...over };
}

const params = (url: string) => Object.fromEntries(new URL(url).searchParams);

describe('stationsUrl', () => {
  it('asks for stops matching the text, ranked near a place when given', () => {
    const url = stationsUrl('  Asakusa ', ASAKUSA);
    expect(url.split('?')[0]).toBe('https://api.transitous.org/api/v1/geocode');
    expect(params(url)).toEqual({ text: 'Asakusa', language: 'en', type: 'STOP', numResults: '20', place: '35.7101,139.7983' });
    expect(params(stationsUrl('Kyoto', null))).not.toHaveProperty('place');
    expect(stationsUrl('Kyoto', null, 'http://localhost:9')).toMatch(/^http:\/\/localhost:9\/api\/v1\/geocode\?/);
  });
});

describe('parseStations', () => {
  it('folds each operator\'s entry for one station into one, keeping every id', () => {
    const found = parseStations(fixture('stations-asakusa'), ASAKUSA)!;
    // "Asakusa", "ASAKUSA" and the Tokyo operators' "Asakusa" a few metres off are one station.
    expect(found[0]).toEqual({
      id: 'jp-tokyo-rail_Asakusa',
      ids: ['jp-tokyo-rail_Asakusa', 'jp-japan-rail_5561', 'jp-japan-rail_8170'],
      name: 'Asakusa',
      lat: 35.710530000000006,
      lng: 139.79755999999998,
      rides: ['rail', 'subway'],
      hint: 'Kaminarimon, Taito, Tokyo',
    });
    // The Tsukuba Express's Asakusa is half a kilometre away: another station, told apart by its area.
    expect(found[1]).toMatchObject({ name: 'Asakusa', ids: ['jp-tokyo-rail_MIR.TsukubaExpress.Asakusa'], hint: 'Nishi Asakusa, Taito, Tokyo' });
    expect(found.filter((s) => s.name === 'Asakusa')).toHaveLength(3);
  });

  it('takes names that differ only in capitals or accents as one', () => {
    const [tokyo] = parseStations(fixture('stations-tokyo'), TOKYO)!;
    expect(tokyo).toMatchObject({ name: 'Tōkyō', ids: ['jp-tokyo-rail_Tokyo', 'jp-japan-rail_1748'], rides: ['rail', 'subway'] });
    // A hint does not repeat the station's own name.
    expect(tokyo!.hint).toBe('Marunouchi, Chiyoda');
  });

  it('puts the nearest first, and shows at most a few', () => {
    const found = parseStations(fixture('stations-tokyo'), TOKYO)!;
    expect(found).toHaveLength(MAX_STATIONS);
    const away = found.map((s) => distanceKm(s, TOKYO));
    expect(away).toEqual([...away].sort((a, b) => a - b));
    const kyoto = parseStations(fixture('stations-kyoto'), KYOTO)!;
    expect(kyoto[0]).toMatchObject({ name: 'Kyoto', id: 'jp-japan-rail_2784', rides: ['rail'], hint: 'Shimogyo Ward, Kyoto Prefecture' });
    expect(kyoto.slice(-2).every((s) => distanceKm(s, KYOTO) > 5000)).toBe(true);
  });

  it('keeps the service\'s order with no place to go by, and never folds namesakes far apart', () => {
    const found = parseStations(fixture('stations-kyoto'), null)!;
    expect(found.map((s) => s.name).slice(0, 3)).toEqual(['Kyoto', 'Kyoto Sta.', 'Kyoto']);
    expect(found[2]).toMatchObject({ ids: [expect.stringMatching(/^fr-/)], rides: ['bus'] });
  });

  it('answers null for what is not a list, and skips entries it cannot read', () => {
    expect(parseStations({ error: 'nope' }, null)).toBeNull();
    expect(parseStations([], null)).toEqual([]);
    const good = (fixture('stations-kyoto') as unknown[])[0];
    expect(parseStations([7, { name: 'x' }, { type: 'ADDRESS', name: 'Kyoto', id: 'a', lat: 35, lon: 135 }, good], null)).toHaveLength(1);
  });
});

describe('trainsUrl', () => {
  it('asks for direct rides only, from every operator\'s stops around each position', () => {
    const url = trainsUrl(trains());
    expect(url.split('?')[0]).toBe('https://api.transitous.org/api/v6/plan');
    expect(params(url)).toEqual({
      fromPlace: '35.6812,139.7671',
      toPlace: '34.9858,135.7588',
      time: '2026-12-28T00:00:00Z',
      arriveBy: 'false',
      maxTransfers: '0',
      directModes: '',
      radius: '300',
      numItineraries: '8',
      slowDirect: 'true',
      language: 'en',
    });
  });

  it('names a stop by its id when given one', () => {
    const url = params(trainsUrl(trains({ from: { ...TOKYO, stopId: ' jp-japan-rail_1748 ' }, to: { ...KYOTO, stopId: '' } })));
    expect([url.fromPlace, url.toPlace]).toEqual(['jp-japan-rail_1748', '34.9858,135.7588']);
  });

  it('arriving by a time, does not ask for overtaken trains (the service turns those round)', () => {
    const url = params(trainsUrl(trains({ arriveBy: true, time: 12 * 60 })));
    expect(url).toMatchObject({ arriveBy: 'true', time: '2026-12-28T03:00:00Z' });
    expect(url).not.toHaveProperty('slowDirect');
  });
});

describe('parseTrains', () => {
  it('gives each train once, overtaken ones too, in order of departure', () => {
    const found = parseTrains(fixture('trains-tokyo-kyoto'), trains())!;
    expect(found).toHaveLength(9);
    expect(new Set(found.map((t) => t.detail.tripId)).size).toBe(9);
    const starts = found.map((t) => t.leg.start);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
    expect(starts[0]).toBe(9 * 60);
    // A Hikari leaving at 09:03 that a Nozomi overtakes.
    expect(found[1]!.leg).toMatchObject({ mode: 'fast-rail', line: 'ひかり705号', from: 'Tokyo', to: 'Kyoto', start: 9 * 60 + 3, end: 11 * 60 + 37 });
    expect(found.every((t) => t.leg.mode === 'fast-rail' && t.leg.end > t.leg.start)).toBe(true);
  });

  it('gives each train\'s stops between, with times and ids', () => {
    const hikari = parseTrains(fixture('trains-tokyo-kyoto'), trains())![1]!;
    expect(hikari.detail).toMatchObject({ tripId: '20261228_09:03_jp-japan-rail_9892300', meters: null, from: { stopId: 'jp-japan-rail_1748', depart: 9 * 60 + 3 }, to: { stopId: 'jp-japan-rail_2784', arrive: 11 * 60 + 37 } });
    expect(hikari.detail.between).toHaveLength(hikari.leg.stops);
    expect(hikari.detail.between.map((s) => s.name)).toEqual(['Shinagawa', 'Shin-Yokohama', 'Mishima', 'Shizuoka', 'Hamamatsu', 'Nagoya']);
    expect(hikari.detail.between[3]).toMatchObject({ arrive: 10 * 60 + 2, depart: 10 * 60 + 7, stopId: 'jp-japan-rail_2207' });
  });

  it('drops the walks to and from the train, and keeps the line\'s own shape', () => {
    const found = parseTrains(fixture('trains-ueno-asakusa'), trains({ from: UENO, to: ASAKUSA, time: 9 * 60 + 30 }))!;
    expect(found.length).toBeGreaterThan(5);
    const ginza = found.filter((t) => t.leg.line === 'Tokyo Metro Ginza Line');
    expect(ginza.length).toBeGreaterThan(5);
    expect(ginza[0]!.leg).toMatchObject({ mode: 'subway', code: 'G', from: 'Ueno', to: 'Asakusa', start: 9 * 60 + 32, stops: 2 });
    expect(ginza[0]!.detail.from.stopId).toBe('jp-tokyo-rail_TokyoMetro.Ginza.Ueno');
    expect(decodePath(ginza[0]!.leg.path).length).toBeGreaterThan(2);
    // A bus that goes straight there counts as a direct ride.
    expect(found.some((t) => t.leg.mode === 'bus')).toBe(true);
  });

  it('drops rides the wrong way round', () => {
    const q = trains({ from: TOKYO, to: UENO, arriveBy: true, time: 9 * 60 + 30 });
    const answer = fixture('trains-tokyo-ueno-arrive') as { itineraries: unknown[] };
    expect(answer.itineraries).toHaveLength(32);
    const found = parseTrains(answer, q)!;
    expect(found.length).toBeGreaterThanOrEqual(8);
    for (const t of found) {
      expect(distanceKm(t.detail.from, TOKYO)).toBeLessThan(0.5);
      expect(distanceKm(t.detail.to, UENO)).toBeLessThan(0.5);
      expect(t.leg.end).toBeLessThanOrEqual(9 * 60 + 30);
    }
  });

  it('sorts whatever order the answer comes in, and skips options with more than one ride', () => {
    const answer = fixture('trains-tokyo-kyoto') as { itineraries: { legs: unknown[] }[] };
    const shuffled = { itineraries: [...answer.itineraries].reverse() };
    expect(parseTrains(shuffled, trains())!.map((t) => t.leg.start)).toEqual(parseTrains(answer, trains())!.map((t) => t.leg.start));
    const [a, b] = answer.itineraries;
    const twoRides = { legs: [...a!.legs.slice(0, 1), ...b!.legs] };
    expect(parseTrains({ itineraries: [twoRides, { legs: [] }, 'x'] }, trains())).toEqual([]);
    expect(parseTrains({ error: 'nope' }, trains())).toBeNull();
  });
});

describe('runUrl and parseRun', () => {
  it('asks for one run by its id', () => {
    const url = runUrl('20261228_09:01_jp-tokyo-rail_TokyoMetro.Ginza.B969.Weekday');
    expect(url.split('?')[0]).toBe('https://api.transitous.org/api/v6/trip');
    expect(params(url)).toEqual({ tripId: '20261228_09:01_jp-tokyo-rail_TokyoMetro.Ginza.B969.Weekday', language: 'en' });
  });

  it('gives every stop of the run in order, first and last with one time each', () => {
    const run = parseRun(fixture('run-ginza'), DAY)!;
    expect(run.leg).toMatchObject({ mode: 'subway', line: 'Tokyo Metro Ginza Line', from: 'Shibuya', to: 'Asakusa', start: 9 * 60 + 1, end: 9 * 60 + 37, stops: 17 });
    expect(decodePath(run.leg.path).length).toBeGreaterThan(2);
    expect(run.stops).toHaveLength(19);
    expect(run.stops[0]).toMatchObject({ name: 'Shibuya', stopId: 'jp-tokyo-rail_TokyoMetro.Ginza.Shibuya', arrive: null, depart: 9 * 60 + 1 });
    expect(run.stops.at(-1)).toMatchObject({ name: 'Asakusa', arrive: 9 * 60 + 37, depart: null });
    const times = run.stops.flatMap((s) => [s.arrive, s.depart]).filter((t): t is number => t !== null);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it('sets shouted names in ordinary case, keeps how long a train stands, and counts from the asked day', () => {
    const run = parseRun(fixture('run-hikari'), DAY)!;
    expect(run.stops.map((s) => s.name).slice(0, 3)).toEqual(['Tokyo', 'Shinagawa', 'Shin-Yokohama']);
    expect(run.stops.find((s) => s.name === 'Kyoto')).toMatchObject({ arrive: 11 * 60 + 37, depart: 11 * 60 + 43 });
    const dayBefore = parseRun(fixture('run-hikari'), { ...DAY, date: '2026-12-27' })!;
    expect(dayBefore.leg.start).toBe(run.leg.start + 1440);
    expect(dayBefore.stops[1]!.arrive).toBe(run.stops[1]!.arrive! + 1440);
  });

  it('answers null for what holds no ride', () => {
    expect(parseRun({ legs: [] }, DAY)).toBeNull();
    expect(parseRun({ error: 'nope' }, DAY)).toBeNull();
  });
});

describe('createTimetable', () => {
  const answer = (status: number, body: unknown): FetchLike => async () => ({ ok: status >= 200 && status < 300, status, json: async () => body });
  const recording = (body: unknown, status = 200) => {
    const urls: string[] = [];
    const f: FetchLike = async (url) => (urls.push(url), { ok: status >= 200 && status < 300, status, json: async () => body });
    return { urls, f };
  };

  it('looks up stations, and asks nothing for empty text', async () => {
    const { urls, f } = recording(fixture('stations-asakusa'));
    const tt = createTimetable({ fetch: f });
    expect(await tt.stations(' ', ASAKUSA)).toEqual([]);
    expect(await tt.stations('', null)).toEqual([]);
    expect(urls).toEqual([]);
    const found = await tt.stations('Asakusa', ASAKUSA);
    expect(found[0]!.ids).toHaveLength(3);
    expect(urls).toEqual([stationsUrl('Asakusa', ASAKUSA)]);
  });

  it('looks up trains between two stations', async () => {
    const { urls, f } = recording(fixture('trains-tokyo-kyoto'));
    const found = await createTimetable({ fetch: f, base: 'http://localhost:9' }).trainsBetween(trains());
    expect(found).toHaveLength(9);
    expect(urls).toEqual([trainsUrl(trains(), 'http://localhost:9')]);
  });

  it('looks up a run, and says null for one the service no longer knows', async () => {
    const { urls, f } = recording(fixture('run-ginza'));
    const run = await createTimetable({ fetch: f }).trainRun('20261228_09:01_jp-tokyo-rail_TokyoMetro.Ginza.B969.Weekday', DAY);
    expect(run!.stops).toHaveLength(19);
    expect(urls).toEqual([runUrl('20261228_09:01_jp-tokyo-rail_TokyoMetro.Ginza.B969.Weekday')]);
    // As the service answered for a made-up id.
    const gone = answer(404, { error: 'trip not found: tripId=20261228_09:03_jp-japan-rail_0000000' });
    expect(await createTimetable({ fetch: gone }).trainRun('20261228_09:03_jp-japan-rail_0000000', DAY)).toBeNull();
    expect(await createTimetable({ fetch: gone }).trainRun('  ', DAY)).toBeNull();
  });

  type Ask = (tt: ReturnType<typeof createTimetable>, signal?: AbortSignal) => Promise<unknown>;
  const asks: [string, Ask][] = [
    ['stations', (tt, signal) => tt.stations('Ueno', UENO, signal)],
    ['trainsBetween', (tt, signal) => tt.trainsBetween(trains(), signal)],
    ['trainRun', (tt, signal) => tt.trainRun('some-trip', DAY, signal)],
  ];

  it.each(asks)('%s turns busy, failing, unreadable and unreachable into the right failure', async (_name, ask) => {
    const kind = async (f: FetchLike) => {
      const err = await ask(createTimetable({ fetch: f })).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(RouteError);
      return (err as RouteError).kind;
    };
    expect(await kind(answer(429, {}))).toBe('limit');
    expect(await kind(answer(500, {}))).toBe('service');
    expect(await kind(answer(200, { hello: 1 }))).toBe('service');
    expect(await kind(async () => Promise.reject(new TypeError('Failed to fetch')))).toBe('network');
  });

  it.each(asks)('%s passes on the caller\'s own cancel untouched', async (_name, ask) => {
    const stop = new AbortController();
    const tt = createTimetable({ fetch: (_url, init) => new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(init.signal?.reason))) });
    const pending = ask(tt, stop.signal).catch((e: unknown) => e);
    stop.abort();
    const err = await pending;
    expect(err).not.toBeInstanceOf(RouteError);
    expect((err as Error).name).toBe('AbortError');
    await expect(ask(tt, stop.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });
});
