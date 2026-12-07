import { describe, expect, it } from 'vitest';
import type { RouteLeg, RouteMode } from '@shared';
import { CHANGE_MIN, swapTrain } from './swap.ts';
import type { Stepped, SwapArgs, Swapped } from './swap.ts';
import type { Train } from './timetable.ts';
import type { LegDetail, RouteOption, RouteQuery, StopTime } from './types.ts';

// Made-up routes and trains around public stations in Tokyo; the search for the rest of a
// route is a fake that records what it was asked and answers from a list.

const POS: Record<string, { lat: number; lng: number }> = {
  Hotel: { lat: 35.7101, lng: 139.79 },
  Ueno: { lat: 35.7138, lng: 139.7773 },
  Akihabara: { lat: 35.6984, lng: 139.7731 },
  Tokyo: { lat: 35.6812, lng: 139.7671 },
  Shinagawa: { lat: 35.6285, lng: 139.7387 },
  Sight: { lat: 35.6256, lng: 139.7405 },
};
const QUERY = { from: POS.Hotel!, to: POS.Sight!, date: '2026-12-28', tz: 'Asia/Tokyo' };
const at = (h: number, m: number) => h * 60 + m;

function leg(mode: RouteMode, from: string, to: string, start: number, end: number, line = ''): RouteLeg {
  return { mode, line, code: '', toward: '', operator: '', from, to, start, end, stops: 0, color: null, path: '' };
}
const walk = (from: string, to: string, start: number, end: number) => leg('walk', from, to, start, end);
const ride = (from: string, to: string, start: number, end: number, line = 'Yamanote Line') => leg('rail', from, to, start, end, line);

/** A stop as a search names it; '' is one of the search's own ends, at `place`. */
function stop(name: string, arrive: number | null, depart: number | null, place = name): StopTime {
  return { name, stopId: name === '' ? '' : `stop-${name}`, ...POS[place]!, arrive, depart };
}

function detailOf(l: RouteLeg, between: StopTime[] = [], ends: [string, string] = [l.from, l.to]): LegDetail {
  const isWalk = l.mode === 'walk';
  return {
    tripId: isWalk ? '' : `${l.line}@${l.start}`,
    from: stop(l.from, isWalk ? null : null, l.start, ends[0]),
    to: stop(l.to, l.end, null, ends[1]),
    between,
    meters: isWalk ? 250 : null,
  };
}

function train(from: string, to: string, start: number, end: number, line = 'Yamanote Line'): Train {
  const l = ride(from, to, start, end, line);
  return { leg: { ...l, stops: 1 }, detail: detailOf(l, [stop('Akihabara', start + 2, start + 3)]) };
}

function option(legs: RouteLeg[], detail?: LegDetail[]): RouteOption {
  return { id: `opt:${legs[0]!.start}-${legs.at(-1)!.end}`, start: legs[0]!.start, end: legs.at(-1)!.end, transfers: Math.max(0, legs.filter((l) => l.mode !== 'walk').length - 1), legs, fare: null, ...(detail ? { detail } : {}) };
}

/** A search that answers each ask from the list in turn, and keeps what it was asked. */
function fakeFind(...answers: RouteOption[][]) {
  const asked: { query: RouteQuery; signal: AbortSignal | undefined }[] = [];
  const find: SwapArgs['find'] = async (query, signal) => {
    asked.push({ query, signal });
    return answers[asked.length - 1] ?? [];
  };
  return { asked, find };
}

/** Hotel, walk to Ueno, train to Tokyo, change, train to Shinagawa, walk to the sight. */
function route(): Stepped {
  const legs = [
    walk('Hotel', 'Ueno', at(9, 0), at(9, 5)),
    ride('Ueno', 'Tokyo', at(9, 8), at(9, 15), 'Keihin-Tohoku Line'),
    walk('Tokyo', 'Tokyo', at(9, 15), at(9, 18)),
    ride('Tokyo', 'Shinagawa', at(9, 22), at(9, 35)),
    walk('Shinagawa', 'Sight', at(9, 35), at(9, 40)),
  ];
  // The change at Tokyo has no timetable behind it; the last walk has a made-up stop on the way.
  const detail = legs.map((l, i): LegDetail | null => (i === 2 ? null : detailOf(l, i === 4 ? [stop('Shinagawa', at(9, 37), at(9, 37))] : [])));
  return { legs, detail };
}

const swap = (over: Partial<SwapArgs> & Pick<SwapArgs, 'index' | 'train'>) => swapTrain({ route: route(), query: QUERY, find: fakeFind().find, ...over });

function expectWhole(result: Swapped | null): Swapped {
  expect(result).not.toBeNull();
  const r = result!;
  expect(r.detail).toHaveLength(r.legs.length);
  r.legs.forEach((l, i) => {
    expect(l.end).toBeGreaterThanOrEqual(l.start);
    if (i > 0) expect(l.start).toBeGreaterThanOrEqual(r.legs[i - 1]!.end);
  });
  expect(r.start).toBe(r.legs[0]!.start);
  expect(r.end).toBe(r.legs.at(-1)!.end);
  expect(r.transfers).toBe(Math.max(0, r.legs.filter((l) => l.mode !== 'walk').length - 1));
  return r;
}

const times = (r: Stepped) => r.legs.map((l) => [l.start, l.end]);

describe('swapTrain: the way to the train', () => {
  it('slides walks before it with a later train, times in their detail too', async () => {
    const { asked, find } = fakeFind();
    const later = train('Ueno', 'Tokyo', at(9, 12), at(9, 19), 'Ueno-Tokyo Line');
    const r = expectWhole(await swap({ index: 1, train: later, find }));
    expect(asked).toEqual([]);
    expect(times(r)).toEqual([
      [at(9, 4), at(9, 9)],
      [at(9, 12), at(9, 19)],
      [at(9, 19), at(9, 22)],
      [at(9, 22), at(9, 35)],
      [at(9, 35), at(9, 40)],
    ]);
    expect(r.legs[1]).toBe(later.leg);
    expect(r.detail[1]).toBe(later.detail);
    expect(r.detail[0]).toMatchObject({ from: { depart: at(9, 4), arrive: null }, to: { arrive: at(9, 9), depart: null } });
    // A walk with no timetable behind it stays without one.
    expect(r.detail[2]).toBeNull();
    expect(r).toMatchObject({ start: at(9, 4), end: at(9, 40), transfers: 1 });
  });

  it('slides them back with an earlier train', async () => {
    const r = expectWhole(await swap({ index: 1, train: train('Ueno', 'Tokyo', at(9, 2), at(9, 9)) }));
    expect(times(r).slice(0, 3)).toEqual([
      [at(8, 54), at(8, 59)],
      [at(9, 2), at(9, 9)],
      [at(9, 9), at(9, 12)],
    ]);
    // The ride after still leaves when it did, with a longer wait for it.
    expect(r.legs.slice(3)).toEqual(route().legs.slice(3));
    expect(r.start).toBe(at(8, 54));
  });

  it('keeps a ride before it that still arrives in time, later train or earlier', async () => {
    const { asked, find } = fakeFind();
    const original = route();
    for (const t of [train('Tokyo', 'Shinagawa', at(9, 26), at(9, 39)), train('Tokyo', 'Shinagawa', at(9, 18), at(9, 30))]) {
      const r = expectWhole(await swapTrain({ route: original, index: 3, train: t, query: QUERY, find }));
      expect(r.legs.slice(0, 3)).toEqual(original.legs.slice(0, 3));
      expect(r.detail.slice(0, 3)).toEqual(original.detail.slice(0, 3));
      // The walk after the last ride follows the train, the stop on its way too.
      expect(times(r)[4]).toEqual([t.leg.end, t.leg.end + 5]);
      expect(r.detail[4]!.between[0]).toMatchObject({ arrive: t.leg.end + 2, depart: t.leg.end + 2 });
    }
    expect(asked).toEqual([]);
  });

  it('finds the way to the boarding stop again when the ride before no longer makes it', async () => {
    const early = train('Tokyo', 'Shinagawa', at(9, 16), at(9, 28));
    const late = option([walk('Hotel', 'Ueno', at(9, 1), at(9, 6)), ride('Ueno', 'Tokyo', at(9, 7), at(9, 14)), walk('Tokyo', '', at(9, 14), at(9, 17))]);
    const fits = (() => {
      const legs = [walk('', 'Ueno', at(8, 55), at(9, 0)), ride('Ueno', 'Tokyo', at(9, 3), at(9, 10)), walk('Tokyo', '', at(9, 10), at(9, 13))];
      return option(legs, legs.map((l, i) => detailOf(l, [], [i === 0 ? 'Hotel' : l.from, i === 2 ? 'Tokyo' : l.to])));
    })();
    const older = option([walk('', 'Ueno', at(8, 45), at(8, 50)), ride('Ueno', 'Tokyo', at(8, 52), at(8, 59)), walk('Tokyo', '', at(8, 59), at(9, 2))]);
    const signal = new AbortController().signal;
    const { asked, find } = fakeFind([older, late, fits]);
    const r = expectWhole(await swap({ index: 3, train: early, find, signal }));
    expect(asked).toHaveLength(1);
    expect(asked[0]!.query).toEqual({ from: QUERY.from, to: { lat: early.detail.from.lat, lng: early.detail.from.lng }, date: QUERY.date, time: at(9, 16) - CHANGE_MIN, arriveBy: true, tz: QUERY.tz });
    expect(asked[0]!.signal).toBe(signal);
    // The latest that still gets there in time, then the train, then the walk sliding after it.
    expect(times(r)).toEqual([
      [at(8, 55), at(9, 0)],
      [at(9, 3), at(9, 10)],
      [at(9, 10), at(9, 13)],
      [at(9, 16), at(9, 28)],
      [at(9, 28), at(9, 33)],
    ]);
    // Where the found way meets the train, its end is the train's stop, not the search's blank one.
    expect(r.legs[2]!.to).toBe('Tokyo');
    expect(r.detail[2]!.to).toMatchObject({ name: 'Tokyo', stopId: 'stop-Tokyo' });
    // The start of the whole route stays the search's own, unnamed.
    expect(r.legs[0]!.from).toBe('');
    expect(r).toMatchObject({ start: at(8, 55), end: at(9, 33), transfers: 1 });
  });

  it('leaves the detail unknown for a found way that has none', async () => {
    const early = train('Tokyo', 'Shinagawa', at(9, 16), at(9, 28));
    const bare = option([walk('', 'Tokyo', at(8, 40), at(9, 10))]);
    const r = expectWhole(await swap({ index: 3, train: early, find: fakeFind([bare]).find }));
    expect(r.detail.slice(0, 1)).toEqual([null]);
    expect(r.legs[0]).toMatchObject({ from: '', to: 'Tokyo' });
  });
});

describe('swapTrain: the way on from it', () => {
  it('keeps a ride after it when the train, and the walk after, still make it', async () => {
    const { asked, find } = fakeFind();
    // Arrives 9:19, the three-minute change ends at 9:22 just as the next train leaves.
    const r = expectWhole(await swap({ index: 1, train: train('Ueno', 'Tokyo', at(9, 12), at(9, 19)), find }));
    expect(asked).toEqual([]);
    expect(times(r)[3]).toEqual([at(9, 22), at(9, 35)]);
  });

  it('finds the way on from the alighting stop again when the train misses the next ride', async () => {
    const later = train('Ueno', 'Tokyo', at(9, 14), at(9, 21));
    const tooSoon = option([walk('', 'Tokyo', at(9, 20), at(9, 22)), ride('Tokyo', 'Shinagawa', at(9, 23), at(9, 36)), walk('Shinagawa', '', at(9, 36), at(9, 41))]);
    const legs = [walk('', 'Tokyo', at(9, 23), at(9, 25)), ride('Tokyo', 'Shinagawa', at(9, 27), at(9, 40)), walk('Shinagawa', '', at(9, 40), at(9, 45))];
    const fits = option(legs, legs.map((l, i) => detailOf(l, [], [i === 0 ? 'Tokyo' : l.from, i === 2 ? 'Sight' : l.to])));
    const slower = option([walk('', 'Tokyo', at(9, 30), at(9, 32)), ride('Tokyo', 'Shinagawa', at(9, 33), at(9, 48)), walk('Shinagawa', '', at(9, 48), at(9, 53))]);
    const signal = new AbortController().signal;
    const { asked, find } = fakeFind([slower, fits, tooSoon]);
    const r = expectWhole(await swap({ index: 1, train: later, find, signal }));
    expect(asked).toHaveLength(1);
    expect(asked[0]!.query).toEqual({ from: { lat: later.detail.to.lat, lng: later.detail.to.lng }, to: QUERY.to, date: QUERY.date, time: at(9, 21) + CHANGE_MIN, arriveBy: false, tz: QUERY.tz });
    expect(asked[0]!.signal).toBe(signal);
    expect(times(r)).toEqual([
      [at(9, 6), at(9, 11)],
      [at(9, 14), at(9, 21)],
      [at(9, 23), at(9, 25)],
      [at(9, 27), at(9, 40)],
      [at(9, 40), at(9, 45)],
    ]);
    expect(r.legs[2]!.from).toBe('Tokyo');
    expect(r.detail[2]!.from).toMatchObject({ name: 'Tokyo', stopId: 'stop-Tokyo' });
    expect(r.legs.at(-1)!.to).toBe('');
    expect(r).toMatchObject({ start: at(9, 6), end: at(9, 45), transfers: 1 });
  });

  it('judges a walk after the train by where it ends once slid, waits included', async () => {
    // This change at Tokyo starts two minutes after the train gets in.
    const original = route();
    original.legs[2] = walk('Tokyo', 'Tokyo', at(9, 17), at(9, 20));
    const later = train('Ueno', 'Tokyo', at(9, 11), at(9, 18));
    const legs = [walk('', 'Tokyo', at(9, 20), at(9, 22)), ride('Tokyo', 'Shinagawa', at(9, 26), at(9, 39))];
    const { asked, find } = fakeFind([option(legs)]);
    // Slid three minutes, the change would end at 9:23, after the 9:22 train has gone.
    const r = expectWhole(await swapTrain({ route: original, index: 1, train: later, query: QUERY, find }));
    expect(asked).toHaveLength(1);
    expect(times(r).slice(2)).toEqual([
      [at(9, 20), at(9, 22)],
      [at(9, 26), at(9, 39)],
    ]);
  });
});

describe('swapTrain: the swapped ride at either end', () => {
  const rides = (): Stepped => {
    const legs = [ride('Ueno', 'Tokyo', at(9, 8), at(9, 15)), ride('Tokyo', 'Shinagawa', at(9, 22), at(9, 35))];
    return { legs, detail: legs.map((l) => detailOf(l)) };
  };

  it('swaps the first leg', async () => {
    const { asked, find } = fakeFind();
    const r = expectWhole(await swapTrain({ route: rides(), index: 0, train: train('Ueno', 'Tokyo', at(9, 10), at(9, 17)), query: QUERY, find }));
    expect(asked).toEqual([]);
    expect(times(r)).toEqual([
      [at(9, 10), at(9, 17)],
      [at(9, 22), at(9, 35)],
    ]);
    expect(r).toMatchObject({ start: at(9, 10), end: at(9, 35), transfers: 1 });
  });

  it('swaps the first leg and finds the rest again when it no longer connects', async () => {
    const rest = option([walk('', 'Tokyo', at(9, 29), at(9, 30)), ride('Tokyo', 'Shinagawa', at(9, 31), at(9, 44))]);
    const { asked, find } = fakeFind([rest]);
    const r = expectWhole(await swapTrain({ route: rides(), index: 0, train: train('Ueno', 'Tokyo', at(9, 20), at(9, 27)), query: QUERY, find }));
    expect(asked).toHaveLength(1);
    expect(r.legs).toHaveLength(3);
    expect(r).toMatchObject({ start: at(9, 20), end: at(9, 44), transfers: 1 });
  });

  it('swaps the last leg', async () => {
    const { asked, find } = fakeFind();
    for (const [start, end] of [[at(9, 26), at(9, 39)], [at(9, 16), at(9, 29)]] as const) {
      const r = expectWhole(await swapTrain({ route: rides(), index: 1, train: train('Tokyo', 'Shinagawa', start, end), query: QUERY, find }));
      expect(times(r)).toEqual([
        [at(9, 8), at(9, 15)],
        [start, end],
      ]);
      expect(r).toMatchObject({ start: at(9, 8), end, transfers: 1 });
    }
    expect(asked).toEqual([]);
  });

  it('swaps the only leg', async () => {
    const only = ride('Ueno', 'Tokyo', at(9, 8), at(9, 15));
    const r = expectWhole(await swapTrain({ route: { legs: [only], detail: [null] }, index: 0, train: train('Ueno', 'Tokyo', at(9, 30), at(9, 37)), query: QUERY, find: fakeFind().find }));
    expect(r).toMatchObject({ start: at(9, 30), end: at(9, 37), transfers: 0 });
  });
});

describe('swapTrain: when there is nothing to swap or no way to fit it', () => {
  it.each([
    ['a walk', 0],
    ['another walk', 2],
    ['before the first leg', -1],
    ['past the last leg', 5],
    ['between two legs', 1.5],
  ])('gives null for %s, without searching', async (_label, index) => {
    const { asked, find } = fakeFind();
    expect(await swap({ index, train: train('Ueno', 'Tokyo', at(9, 12), at(9, 19)), find })).toBeNull();
    expect(asked).toEqual([]);
  });

  it('gives null when no way to the train is found, or none in time', async () => {
    const early = train('Tokyo', 'Shinagawa', at(9, 16), at(9, 28));
    expect(await swap({ index: 3, train: early, find: fakeFind([]).find })).toBeNull();
    const tooLate = option([walk('', 'Tokyo', at(9, 5), at(9, 17))]);
    expect(await swap({ index: 3, train: early, find: fakeFind([tooLate]).find })).toBeNull();
  });

  it('gives null when no way on from the train is found, or none after it', async () => {
    const later = train('Ueno', 'Tokyo', at(9, 14), at(9, 21));
    expect(await swap({ index: 1, train: later, find: fakeFind([]).find })).toBeNull();
    const tooSoon = option([walk('', 'Tokyo', at(9, 19), at(9, 22)), ride('Tokyo', 'Shinagawa', at(9, 23), at(9, 36))]);
    expect(await swap({ index: 1, train: later, find: fakeFind([tooSoon]).find })).toBeNull();
  });

  it('passes on a search that fails or is called off', async () => {
    const stop = new AbortController();
    stop.abort();
    const find: SwapArgs['find'] = async (_q, signal) => {
      signal?.throwIfAborted();
      return [];
    };
    await expect(swap({ index: 1, train: train('Ueno', 'Tokyo', at(9, 14), at(9, 21)), find, signal: stop.signal })).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('swapTrain: never joins legs out of time order', () => {
  it('passes over a found way whose legs overlap, or overlap the train, whatever it says of itself', async () => {
    const early = train('Tokyo', 'Shinagawa', at(9, 16), at(9, 28));
    // The ride leaves before the walk to it ends.
    const tangled = option([walk('', 'Ueno', at(9, 0), at(9, 6)), ride('Ueno', 'Tokyo', at(9, 4), at(9, 12)), walk('Tokyo', '', at(9, 12), at(9, 14))]);
    // Says it arrives at 9:12, but its last walk ends after the train has left.
    const fibbing = { ...option([walk('', 'Tokyo', at(8, 59), at(9, 18))]), end: at(9, 12) };
    const good = option([walk('', 'Tokyo', at(8, 50), at(9, 14))]);
    const r = expectWhole(await swap({ index: 3, train: early, find: fakeFind([tangled, fibbing, good]).find }));
    expect(times(r)[0]).toEqual([at(8, 50), at(9, 14)]);
    expect(await swap({ index: 3, train: early, find: fakeFind([tangled, fibbing]).find })).toBeNull();
  });

  it('does the same on the way on', async () => {
    const later = train('Ueno', 'Tokyo', at(9, 14), at(9, 21));
    // Says it leaves at 9:25, but its first walk starts before the train gets in.
    const fibbing = { ...option([walk('', 'Tokyo', at(9, 19), at(9, 22)), ride('Tokyo', 'Shinagawa', at(9, 25), at(9, 38))]), start: at(9, 25) };
    expect(await swap({ index: 1, train: later, find: fakeFind([fibbing]).find })).toBeNull();
  });

  it('gives null rather than a route whose kept part is already out of order', async () => {
    const broken = route();
    broken.legs[4] = walk('Shinagawa', 'Sight', at(9, 30), at(9, 40));
    expect(await swapTrain({ route: broken, index: 1, train: train('Ueno', 'Tokyo', at(9, 12), at(9, 19)), query: QUERY, find: fakeFind().find })).toBeNull();
  });
});
