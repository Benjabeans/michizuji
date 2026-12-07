/**
 * A made-up Transitous for the transport specs. It answers the four things the app asks of
 * https://api.transitous.org, in the shapes the real service uses (web/src/routes/fixtures, read
 * by transitous.ts and timetable.ts):
 *
 *  - `/api/v6/plan`: routes between two spots. Every answer is the same three routes, set off
 *    from the time asked (SUBWAY, BUS and SUBWAY again LATER minutes on), and the walk the whole
 *    way. It honours `transitModes` (an empty one is a walk-only search, answered in `direct`)
 *    and `maxTransfers`, so a narrowed search finds less.
 *  - `/api/v6/plan` with `maxTransfers=0` and a `radius`: the trains between two stations, one
 *    every EVERY minutes, on the same beat as the rides the last answer handed out, so the
 *    route's own train is among them.
 *  - `/api/v1/geocode`: stations whose name holds the text typed.
 *  - `/api/v6/trip`: one train's whole run, from the run's id in a ride.
 *
 * The lines and stations are real Kyoto names at about their real spots, joined up however the
 * stub likes: every stretch is answered with the same rides. Every request is recorded.
 */
import type { Page, Route } from '@playwright/test';

export const TRANSITOUS = 'https://api.transitous.org';

const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString().replace('.000Z', 'Z');

interface Stop {
  id: string;
  name: string;
  lat: number;
  lng: number;
  /** The ward, for the station search's hint. */
  ward: string;
}

interface Line {
  /** The service's mode for it. */
  mode: 'SUBWAY' | 'BUS';
  code: string;
  name: string;
  /** '#'-less hex, as the service sends it; null for none. */
  color: string | null;
  toward: string;
  agency: string;
  stops: Stop[];
  /** Minutes from one stop to the next. */
  hop: number;
}

const stop = (id: string, name: string, lat: number, lng: number, ward: string): Stop => ({ id: `jp-test_${id}`, name, lat, lng, ward });

export const KARASUMA: Line = {
  mode: 'SUBWAY',
  code: 'K',
  name: 'Karasuma Line',
  color: '3cb371',
  toward: 'Kokusaikaikan',
  agency: 'Kyoto Municipal Subway',
  hop: 2,
  stops: [
    stop('K-takeda', 'Takeda', 34.9517, 135.7547, 'Fushimi'),
    stop('K-kujo', 'Kujo', 34.98012, 135.75925, 'Minami'),
    stop('K-kyoto', 'Kyoto', 34.98576, 135.75863, 'Shimogyo'),
    stop('K-gojo', 'Gojo', 34.99626, 135.75967, 'Shimogyo'),
    stop('K-shijo', 'Shijo', 35.00365, 135.75976, 'Shimogyo'),
    stop('K-oike', 'Karasuma Oike', 35.01061, 135.75935, 'Nakagyo'),
    stop('K-maruta', 'Marutamachi', 35.01694, 135.75938, 'Nakagyo'),
    stop('K-imade', 'Imadegawa', 35.02922, 135.7591, 'Kamigyo'),
    stop('K-kokusai', 'Kokusaikaikan', 35.06213, 135.78518, 'Sakyo'),
  ],
};

export const TOZAI: Line = {
  mode: 'SUBWAY',
  code: 'T',
  name: 'Tozai Line',
  color: 'e9546b',
  toward: 'Uzumasa Tenjingawa',
  agency: 'Kyoto Municipal Subway',
  hop: 2,
  stops: [
    stop('T-shiyakusho', 'Kyoto Shiyakusho-mae', 35.0104, 135.768, 'Nakagyo'),
    // The same station as the Karasuma Line's, a few metres off: one name, two platforms.
    stop('T-oike', 'Karasuma Oike', 35.01055, 135.7597, 'Nakagyo'),
    stop('T-nijojo', 'Nijojo-mae', 35.0108, 135.7488, 'Nakagyo'),
    stop('T-nishioji', 'Nishioji Oike', 35.0111, 135.7325, 'Nakagyo'),
  ],
};

export const BUS_205: Line = {
  mode: 'BUS',
  code: '205',
  name: '',
  color: null,
  toward: 'Kitaoji Bus Terminal',
  agency: 'Kyoto City Bus',
  hop: 3,
  stops: [
    stop('B-kyoto', 'Kyoto Station-mae', 34.9869, 135.7589, 'Shimogyo'),
    stop('B-shichijo', 'Shichijo Karasuma', 34.9897, 135.7593, 'Shimogyo'),
    stop('B-shijo', 'Shijo Karasuma', 35.0037, 135.7601, 'Shimogyo'),
    stop('B-kawaramachi', 'Shijo Kawaramachi', 35.0037, 135.7688, 'Shimogyo'),
    stop('B-sanjo', 'Kawaramachi Sanjo', 35.0087, 135.7695, 'Nakagyo'),
    stop('B-shiyakusho', 'Kyoto Shiyakusho-mae', 35.0113, 135.7688, 'Nakagyo'),
    stop('B-maruta', 'Kawaramachi Marutamachi', 35.0167, 135.7693, 'Kamigyo'),
  ],
};

const LINES = [KARASUMA, TOZAI, BUS_205];

/** A walk or a ride of a made-up route, in minutes after the route sets off. A ride runs from stop `board` to stop `alight` of its line. */
type Piece = { walk: true; from: number; to: number } | { walk: false; line: Line; board: number; alight: number; from: number };

interface MadeUpRoute {
  lead: number;
  /** Minutes from setting off to getting there. */
  length: number;
  /** As the plan and the panel write the route's chain of rides. */
  chain: string;
  pieces: readonly Piece[];
}

/**
 * The best route: a walk to Kyoto, the Karasuma Line to Karasuma Oike (Gojo and Shijo between),
 * a change, one stop of the Tozai Line to Nijojo-mae, and a walk to the place. Leaving at a time
 * it sets off `lead` minutes later; arriving by one it gets in `lead` minutes early.
 */
export const SUBWAY: MadeUpRoute = {
  lead: 5,
  length: 20,
  chain: 'Walk → K → T → Walk',
  pieces: [
    { walk: true, from: 0, to: 3 },
    { walk: false, line: KARASUMA, board: 2, alight: 5, from: 4 },
    { walk: true, from: 10, to: 12 },
    { walk: false, line: TOZAI, board: 1, alight: 2, from: 14 },
    { walk: true, from: 16, to: 20 },
  ],
};

/** The same route on a later (or, arriving by a time, an earlier) train. */
export const LATER = 10;

/** No changes, but slower: a walk, the 205 bus five stops on, and a walk. */
export const BUS: MadeUpRoute & { late: number } = {
  /** Leaving at a time it sets off `lead` minutes later; arriving by one it gets in `late` minutes early. */
  lead: 2,
  late: 3,
  length: 26,
  chain: 'Walk → 205 → Walk',
  pieces: [
    { walk: true, from: 0, to: 3 },
    { walk: false, line: BUS_205, board: 0, alight: 6, from: 4 },
    { walk: true, from: 22, to: 26 },
  ],
};

/** The walk the whole way. Slower than the bus and no fewer changes, so a route search drops it. */
export const ON_FOOT = { length: 45 } as const;

/** Trains between two stations come this many minutes apart. */
export const EVERY = 5;
/** How many trains one search for them answers with, as the app asks. */
const TRAINS = 8;

/** The service's mode names for each kind of ride the stub runs, for reading `transitModes`. */
const MODE_OF: Record<Line['mode'], string> = { SUBWAY: 'SUBWAY', BUS: 'BUS' };

export interface TransitStub {
  /** Every request the app made of the service, in order. */
  asked: URL[];
  /** What to answer with: 200 answers; anything else is that error, with an empty body. */
  status: number;
}

/** What a request to the service is for. */
export function kindOf(url: URL): 'plan' | 'walk' | 'trains' | 'stations' | 'run' {
  if (url.pathname.endsWith('/geocode')) return 'stations';
  if (url.pathname.endsWith('/trip')) return 'run';
  if (url.searchParams.get('maxTransfers') === '0' && url.searchParams.has('radius')) return 'trains';
  if (url.searchParams.has('transitModes') && url.searchParams.get('transitModes') === '') return 'walk';
  return 'plan';
}

/** The requests of one kind, in order. */
export function askedFor(stub: TransitStub, kind: ReturnType<typeof kindOf>): URL[] {
  return stub.asked.filter((url) => kindOf(url) === kind);
}

/** A spot as the app sends it: "lat,lng". */
export const spotParam = (at: { lat: number | null; lng: number | null }): string => `${at.lat},${at.lng}`;

function parseSpot(value: string | null): { lat: number; lng: number } | null {
  const [lat, lng] = (value ?? '').split(',').map(Number);
  return lat !== undefined && lng !== undefined && Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

/** "Kyoto" in the station search's own words, with the ward and city it is in. */
function stationEntry(line: Line, s: Stop) {
  return {
    type: 'STOP',
    name: s.name,
    id: s.id,
    lat: s.lat,
    lon: s.lng,
    // The subway platforms are the busier entries, so they lead when one station has two.
    importance: line.mode === 'SUBWAY' ? 2 : 1,
    modes: [line.mode],
    areas: [
      { name: s.ward, adminLevel: 8 },
      { name: 'Kyoto', adminLevel: 7, default: true },
      { name: 'Kyoto', adminLevel: 4 },
    ],
  };
}

/** A stop as a leg's end or a stop between, with when the vehicle is there. */
function stopAt(s: Stop, ms: number) {
  return { name: s.name, stopId: s.id, lat: s.lat, lon: s.lng, arrival: iso(ms), departure: iso(ms) };
}

/** The id of the run a ride is on: the line and when the run leaves its first stop. */
const runId = (line: Line, startMs: number) => `jp-test_${line.code}_${startMs}`;

function readRun(id: string): { line: Line; startMs: number } | null {
  const m = /^jp-test_([^_]+)_(\d+)$/.exec(id);
  const line = m ? LINES.find((l) => l.code === m[1]) : undefined;
  return m && line ? { line, startMs: Number(m[2]) } : null;
}

export async function stubTransit(page: Page, init: Partial<Pick<TransitStub, 'status'>> = {}): Promise<TransitStub> {
  const stub: TransitStub = { asked: [], status: init.status ?? 200 };
  /** The last departure handed out for each line at each stop, so other trains keep its beat. */
  const beat = new Map<string, number>();

  const ride = (line: Line, board: number, alight: number, departMs: number) => {
    beat.set(`${line.code}|${board}`, departMs);
    const at = (i: number) => departMs + (i - board) * line.hop * MIN;
    const endMs = at(alight);
    return {
      mode: line.mode,
      routeShortName: line.code,
      routeLongName: line.name,
      routeColor: line.color ?? undefined,
      headsign: line.toward,
      agencyName: line.agency,
      tripId: runId(line, at(0)),
      startTime: iso(departMs),
      endTime: iso(endMs),
      duration: (endMs - departMs) / 1000,
      from: stopAt(line.stops[board]!, departMs),
      to: stopAt(line.stops[alight]!, endMs),
      intermediateStops: line.stops.slice(board + 1, alight).map((s, k) => stopAt(s, at(board + 1 + k))),
    };
  };

  type Spot = { name: string; lat: number; lon: number };
  const walk = (from: Spot, to: Spot, startMs: number, endMs: number) => ({
    mode: 'WALK',
    startTime: iso(startMs),
    endTime: iso(endMs),
    duration: (endMs - startMs) / 1000,
    distance: Math.round(((endMs - startMs) / MIN) * 80),
    from: { ...from, departure: iso(startMs) },
    to: { ...to, arrival: iso(endMs) },
  });

  /** A made-up route between the two spots asked about, setting off at `startMs`. */
  const route = (pieces: readonly Piece[], startMs: number, from: Spot, to: Spot) => {
    const legs: unknown[] = [];
    pieces.forEach((piece, i) => {
      if (!piece.walk) {
        legs.push(ride(piece.line, piece.board, piece.alight, startMs + piece.from * MIN));
        return;
      }
      const before = pieces[i - 1];
      const after = pieces[i + 1];
      const end = (p: Piece | undefined, which: 'board' | 'alight'): Spot | null => {
        if (!p || p.walk) return null;
        const s = p.line.stops[p[which]]!;
        return { name: s.name, lat: s.lat, lon: s.lng };
      };
      legs.push(walk(end(before, 'alight') ?? from, end(after, 'board') ?? to, startMs + piece.from * MIN, startMs + piece.to * MIN));
    });
    const last = pieces.at(-1)!;
    const length = last.walk ? last.to : last.from;
    const rides = pieces.filter((p) => !p.walk);
    return { duration: length * 60, startTime: iso(startMs), endTime: iso(startMs + length * MIN), transfers: Math.max(0, rides.length - 1), legs };
  };

  const modesOf = (it: { legs: unknown[] }) => (it.legs as { mode: string }[]).map((l) => l.mode).filter((m) => m !== 'WALK');

  const answer = (url: URL): unknown => {
    const kind = kindOf(url);
    if (kind === 'stations') {
      const text = (url.searchParams.get('text') ?? '').toLowerCase();
      return LINES.flatMap((line) => line.stops.filter((s) => s.name.toLowerCase().includes(text)).map((s) => stationEntry(line, s)));
    }

    if (kind === 'run') {
      const run = readRun(url.searchParams.get('tripId') ?? '');
      if (!run) return { legs: [] };
      const { line, startMs } = run;
      const last = line.stops.length - 1;
      return { legs: [{ ...ride(line, 0, last, startMs), tripId: runId(line, startMs) }] };
    }

    const at = Date.parse(url.searchParams.get('time') ?? '');
    const arriveBy = url.searchParams.get('arriveBy') === 'true';

    if (kind === 'trains') {
      // Each end is a station's spot (or its id); a train runs when one line serves both, in that order.
      const find = (param: string | null) => {
        const spot = parseSpot(param);
        for (const line of LINES) {
          const i = line.stops.findIndex((s) => s.id === param || (spot && Math.abs(s.lat - spot.lat) < 1e-4 && Math.abs(s.lng - spot.lng) < 1e-4));
          if (i >= 0) return { line, i };
        }
        return null;
      };
      const a = find(url.searchParams.get('fromPlace'));
      const b = find(url.searchParams.get('toPlace'));
      if (!a || !b || a.line !== b.line || b.i <= a.i) return { direct: [], itineraries: [] };
      const { line } = a;
      const length = (b.i - a.i) * line.hop * MIN;
      const step = EVERY * MIN;
      const phase = beat.get(`${line.code}|${a.i}`) ?? at + 4 * MIN;
      // The first train on the beat that leaves at or after the time asked (or, arriving by it, the last that gets in by then).
      const first = arriveBy ? phase + Math.floor((at - length - phase) / step) * step - (TRAINS - 1) * step : phase + Math.ceil((at - phase) / step) * step;
      const itineraries = Array.from({ length: TRAINS }, (_, k) => {
        const leg = ride(line, a.i, b.i, first + k * step);
        return { duration: length / 1000, startTime: leg.startTime, endTime: leg.endTime, transfers: 0, legs: [leg] };
      });
      return { direct: [], itineraries };
    }

    const fromSpot = parseSpot(url.searchParams.get('fromPlace'));
    const toSpot = parseSpot(url.searchParams.get('toPlace'));
    const from: Spot = { name: 'START', lat: fromSpot?.lat ?? 0, lon: fromSpot?.lng ?? 0 };
    const to: Spot = { name: 'END', lat: toSpot?.lat ?? 0, lon: toSpot?.lng ?? 0 };
    const sign = arriveBy ? -1 : 1;
    const footStart = arriveBy ? at - ON_FOOT.length * MIN : at;
    const direct = [{ duration: ON_FOOT.length * 60, startTime: iso(footStart), endTime: iso(footStart + ON_FOOT.length * MIN), transfers: 0, legs: [walk(from, to, footStart, footStart + ON_FOOT.length * MIN)] }];
    if (kind === 'walk') return { direct, itineraries: [] };

    const subwayAt = arriveBy ? at - (SUBWAY.lead + SUBWAY.length) * MIN : at + SUBWAY.lead * MIN;
    const busAt = arriveBy ? at - (BUS.late + BUS.length) * MIN : at + BUS.lead * MIN;
    let itineraries = [
      route(SUBWAY.pieces, subwayAt, from, to),
      route(BUS.pieces, busAt, from, to),
      route(SUBWAY.pieces, subwayAt + sign * LATER * MIN, from, to),
    ];
    const modes = url.searchParams.get('transitModes');
    if (modes) itineraries = itineraries.filter((it) => modesOf(it).every((m) => modes.split(',').includes(MODE_OF[m as Line['mode']])));
    const most = url.searchParams.get('maxTransfers');
    if (most !== null) itineraries = itineraries.filter((it) => it.transfers <= Number(most));
    return { direct, itineraries };
  };

  await page.route(`${TRANSITOUS}/**`, async (r: Route) => {
    const url = new URL(r.request().url());
    stub.asked.push(url);
    if (stub.status !== 200) return r.fulfill({ status: stub.status, json: {} });
    return r.fulfill({ json: answer(url) });
  });
  return stub;
}

/** "13:05" for minutes after midnight, as the planner writes times on a 24-hour clock. */
export function hm(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** The instant the app sends for a wall time on a day in Japan (UTC+9, no summer time). */
export function jstParam(date: string, minutes: number): string {
  return iso(Date.parse(`${date}T00:00:00Z`) + (minutes - 9 * 60) * MIN);
}
