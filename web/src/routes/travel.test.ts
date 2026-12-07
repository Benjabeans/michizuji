import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CATEGORIES, DEFAULT_PARTS, NO_BOOKING, encodePath, ownTransport } from '@shared';
import type { DayHop, Place, RouteLeg, Stay, TripEvent, TripState } from '@shared';
import { configureTravel, flushTravel, hopNeed, pickFastest, resetTravel, restoreTravel, travelNeed, travelView, tripNeeds, useTravel, wantTravel } from './travel.ts';
import type { TravelNeed } from './travel.ts';
import { RouteError } from './types.ts';
import type { RouteOption, RouteProvider, RouteQuery } from './types.ts';

const DAY = '2030-05-02';
const TZ = 'Asia/Tokyo';

function hop(over: Partial<DayHop> = {}): DayHop {
  return {
    from: [139.7, 35.6],
    to: [139.75, 35.65],
    fromPlace: 'a',
    toPlace: 'b',
    fromName: 'A',
    toName: 'B',
    km: 7,
    owner: { kind: 'event', id: 'a' },
    transport: null,
    fits: true,
    leaveAt: 600,
    arriveBy: 720,
    around: 660,
    stay: null,
    ...over,
  };
}

const leg = (over: Partial<RouteLeg> = {}): RouteLeg => ({
  mode: 'rail',
  line: 'Loop Line',
  code: '',
  toward: '',
  operator: '',
  from: 'A',
  to: 'B',
  start: 605,
  end: 625,
  stops: 2,
  color: null,
  path: encodePath([
    [35.6, 139.7],
    [35.65, 139.75],
  ]),
  ...over,
});

const option = (id: string, start: number, end: number, over: Partial<RouteOption> = {}): RouteOption => ({ id, start, end, transfers: 0, legs: [leg({ start, end })], fare: null, ...over });

describe('travelNeed', () => {
  it('leaves when the stop before ends', () => {
    const need = travelNeed(hop(), DAY, TZ)!;
    expect(need.query).toEqual({ from: { lat: 35.6, lng: 139.7 }, to: { lat: 35.65, lng: 139.75 }, date: DAY, time: 600, arriveBy: false, tz: TZ });
    expect(need.rough).toBe(false);
  });

  it('arrives by the start of the next stop when nothing says when to leave', () => {
    const need = travelNeed(hop({ leaveAt: null }), DAY, TZ)!;
    expect([need.query.time, need.query.arriveBy, need.rough]).toEqual([720, true, false]);
  });

  it('assumes a time of day when the plan has none, and says the times are only an example', () => {
    const need = travelNeed(hop({ leaveAt: null, arriveBy: null }), DAY, TZ)!;
    expect([need.query.time, need.query.arriveBy, need.rough]).toEqual([660, false, true]);
  });

  it('passes over a time that is not on the day', () => {
    // The stop before runs past midnight: go by when the next one starts instead.
    expect(travelNeed(hop({ leaveAt: 1500 }), DAY, TZ)!.query).toMatchObject({ time: 720, arriveBy: true });
    expect(travelNeed(hop({ leaveAt: 1500, arriveBy: null, around: 2000 }), DAY, TZ)!.query).toMatchObject({ time: 1439, arriveBy: false });
  });

  it('asks nothing for two points that are one spot', () => {
    expect(travelNeed(hop({ km: 0.14 }), DAY, TZ)).toBeNull();
    expect(travelNeed(hop({ km: 0.15 }), DAY, TZ)).not.toBeNull();
  });

  it('names the same question the same way, and a different one differently', () => {
    const key = travelNeed(hop(), DAY, TZ)!.key;
    // Positions are compared to about a metre.
    expect(travelNeed(hop({ from: [139.700001, 35.600001] }), DAY, TZ)!.key).toBe(key);
    expect(travelNeed(hop({ fromName: 'Elsewhere', arriveBy: 800, around: 1 }), DAY, TZ)!.key).toBe(key);
    const others = [hop({ leaveAt: 601 }), hop({ leaveAt: null, arriveBy: 600 }), hop({ to: [139.76, 35.65] }), hop({ from: [139.71, 35.6] })].map((h) => travelNeed(h, DAY, TZ)!.key);
    expect(new Set([key, ...others]).size).toBe(5);
    expect(travelNeed(hop(), '2030-05-03', TZ)!.key).not.toBe(key);
    expect(travelNeed(hop(), DAY, 'Europe/Paris')!.key).not.toBe(key);
  });
});

// A small trip: a hotel for two nights, two stops on the second day, and a train on the third.
function trip(): TripState {
  const place = (id: string, lat: number, lng: number): Place => ({ id, name: id, nameLocal: '', lat, lng, address: '', url: '', notes: '', located: 'search' });
  const ev = (id: string, over: Partial<TripEvent>): TripEvent => ({
    id,
    date: DAY,
    pos: 'i',
    partId: null,
    start: null,
    end: null,
    estMin: null,
    title: id,
    categoryId: 'activity',
    placeId: null,
    backupOf: null,
    cost: null,
    booking: NO_BOOKING,
    url: '',
    notes: '',
    ...over,
  });
  const stay: Stay = { id: 'h', name: 'Hotel', placeId: 'hotel', checkIn: '2030-05-01', nights: 4, cost: null, url: '', notes: '' };
  const events = [
    ev('a', { pos: 'b', start: 600, end: 660, placeId: 'p1' }),
    ev('b', { pos: 'c', start: 780, end: 840, placeId: 'p2' }),
    // The 3rd goes somewhere far with nothing saved for the way there or back.
    ev('away', { date: '2030-05-03', pos: 'b', start: 600, end: 700, placeId: 'far' }),
    // The 4th has its way there typed by hand, and the way back kept as a route.
    ev('kept', { date: '2030-05-04', pos: 'b', start: 600, end: 700, placeId: 'p1', onward: { ...ownTransport('Taxi'), start: 700, end: 720 } }),
  ];
  return {
    trip: { id: 't', name: 'T', tz: TZ, startDate: '2030-05-01', endDate: '2030-05-05', currency: 'JPY', usesParts: true, parts: DEFAULT_PARTS, categories: DEFAULT_CATEGORIES },
    days: { '2030-05-04': { date: '2030-05-04', label: '', notes: '', onward: ownTransport('Shuttle') } },
    events: Object.fromEntries(events.map((e) => [e.id, e])),
    places: Object.fromEntries([place('hotel', 35, 139), place('p1', 35.01, 139), place('p2', 35.02, 139), place('far', 36, 140)].map((p) => [p.id, p])),
    stays: { h: stay },
  };
}

describe('tripNeeds', () => {
  it('asks about every stretch that has no transport saved', () => {
    const needs = tripNeeds(trip(), DAY);
    const said = needs.map((n) => `${n.query.date.slice(8)} ${n.query.from.lat}>${n.query.to.lat} ${n.query.arriveBy ? 'by' : 'at'} ${n.query.time}`);
    expect(said).toEqual([
      // The day asked about first: hotel to the first stop (arriving for its start), stop to stop, and back to the hotel.
      '02 35>35.01 by 600',
      '02 35.01>35.02 at 660',
      '02 35.02>35 at 840',
      // Then the days either side. The 3rd wakes in the hotel, goes far, and comes back.
      '03 35>36 by 600',
      '03 36>35 at 700',
    ]);
    // Both stretches of the 4th have transport saved, so neither is looked up.
    expect(said.some((s) => s.startsWith('04'))).toBe(false);
  });

  it('starts with the days nearest the one on screen', () => {
    expect(tripNeeds(trip(), '2030-05-03').map((n) => n.query.date)[0]).toBe('2030-05-03');
    expect(tripNeeds(trip(), null).map((n) => n.query.date)[0]).toBe('2030-05-02');
  });

  it('leaves out a stretch that has transport saved, whatever kind', () => {
    const state = trip();
    expect(hopNeed(state, hop({ transport: ownTransport('Taxi') }), DAY)).toBeNull();
    expect(hopNeed(state, hop({ transport: { ...ownTransport(''), kind: 'route' }, fits: false }), DAY)).toBeNull();
    expect(hopNeed(state, hop(), DAY)).not.toBeNull();
  });
});

describe('pickFastest', () => {
  const options = [option('slow', 600, 700), option('wait', 640, 690), option('quick', 610, 695, { transfers: 1 })];

  it('leaving at a time, takes what arrives first', () => {
    expect(pickFastest(options, { rough: false, query: { arriveBy: false } })).toMatchObject({ start: 640, end: 690, transfers: 0 });
  });

  it('arriving by a time, takes what leaves last', () => {
    expect(pickFastest(options, { rough: false, query: { arriveBy: true } })?.start).toBe(640);
    expect(pickFastest([option('early', 500, 560), option('late', 530, 600)], { rough: false, query: { arriveBy: true } })?.start).toBe(530);
  });

  it('with no time to go by, takes the shortest', () => {
    expect(pickFastest([option('long', 600, 660), option('short', 630, 665)], { rough: true, query: { arriveBy: false } })).toMatchObject({ start: 630, end: 665 });
  });

  it('finds nothing in no options, or in options that leave on another day', () => {
    expect(pickFastest([], { rough: false, query: { arriveBy: false } })).toBeNull();
    expect(pickFastest([option('tomorrow', 1500, 1600)], { rough: false, query: { arriveBy: false } })).toBeNull();
  });
});

describe('the queue', () => {
  let now = 0;
  let asked: RouteQuery[] = [];
  let answer: (query: RouteQuery) => Promise<RouteOption[]>;
  const provider: RouteProvider = {
    id: 'transitous',
    name: 'Test',
    credit: { text: '', href: '' },
    keepsRoute: true,
    find(query) {
      asked.push(query);
      return answer(query);
    },
  };
  const need = (time: number): TravelNeed => travelNeed(hop({ leaveAt: time }), DAY, TZ)!;
  const stateOf = (n: TravelNeed) => travelView(useTravel.getState(), n.key);
  /** Lets time pass for the queue's own clock and its timers together. */
  const pass = async (ms: number) => {
    now += ms;
    await vi.advanceTimersByTimeAsync(ms);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    resetTravel();
    now = 1_000_000;
    asked = [];
    answer = async (query) => [option('o', query.time + 5, query.time + 25)];
    configureTravel({ provider, now: () => now });
  });

  afterEach(() => {
    resetTravel();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('asks about one stretch at a time, in order, with a pause between', async () => {
    const needs = [need(600), need(700), need(800)];
    wantTravel(needs);
    expect(needs.map(stateOf)).toEqual(['waiting', 'waiting', 'waiting']);
    await pass(0);
    expect(asked.map((q) => q.time)).toEqual([600]);
    expect(needs.map(stateOf)).toEqual(['found', 'waiting', 'waiting']);
    await pass(399);
    expect(asked).toHaveLength(1);
    await pass(1);
    expect(asked.map((q) => q.time)).toEqual([600, 700]);
    await pass(400);
    expect(needs.map(stateOf)).toEqual(['found', 'found', 'found']);
    expect(useTravel.getState().entries[needs[0]!.key]?.travel).toMatchObject({ start: 605, end: 625, transfers: 0 });
    // Nothing more to ask, however long it waits.
    await pass(60_000);
    expect(asked).toHaveLength(3);
  });

  it('does not ask again for what it already knows, or twice for the same stretch', async () => {
    wantTravel([need(600), need(600)]);
    await pass(1000);
    wantTravel([need(600), need(700)]);
    await pass(1000);
    expect(asked.map((q) => q.time)).toEqual([600, 700]);
  });

  it('drops a stretch that is no longer wanted before its turn, and keeps what was found for the rest', async () => {
    wantTravel([need(600), need(700)]);
    await pass(0);
    wantTravel([need(800)]);
    await pass(2000);
    expect(asked.map((q) => q.time)).toEqual([600, 800]);
    expect(stateOf(need(600))).toBe('found');
    expect(stateOf(need(700))).toBe('idle');
  });

  it('remembers that no way was found', async () => {
    answer = async () => [];
    wantTravel([need(600)]);
    await pass(1000);
    expect(stateOf(need(600))).toBe('none');
    wantTravel([need(600)]);
    await pass(60_000);
    expect(asked).toHaveLength(1);
  });

  it('tries another hour of the day when the plan gave no time and nothing runs at the hour guessed', async () => {
    // Nothing leaves in the evening; the morning has a train.
    answer = async (query) => (query.time >= 17 * 60 ? [] : [option('o', query.time + 5, query.time + 25)]);
    const evening = travelNeed(hop({ leaveAt: null, arriveBy: null, around: 19 * 60 }), DAY, TZ)!;
    wantTravel([evening]);
    await pass(1000);
    expect(asked.map((q) => [q.time, q.arriveBy])).toEqual([
      [19 * 60, false],
      [8 * 60, false],
    ]);
    expect(stateOf(evening)).toBe('found');
    expect(useTravel.getState().entries[evening.key]?.travel).toMatchObject({ start: 485, end: 505 });

    // A guess in the morning that finds nothing is tried again at midday; with nothing then either, there is no way.
    answer = async () => [];
    const morning = travelNeed(hop({ leaveAt: null, arriveBy: null, around: 9 * 60 }), DAY, TZ)!;
    wantTravel([morning]);
    await pass(1000);
    expect(asked.slice(2).map((q) => q.time)).toEqual([9 * 60, 12 * 60]);
    expect(stateOf(morning)).toBe('none');

    // A stretch with a time of its own is asked about once: another hour would be another plan.
    wantTravel([need(600)]);
    await pass(1000);
    expect(asked.slice(4).map((q) => q.time)).toEqual([600]);
    expect(stateOf(need(600))).toBe('none');
  });

  it('waits after a failure, moves on, and comes back to the stretch that failed', async () => {
    let fail = true;
    answer = async (query) => {
      if (fail) throw new RouteError('network', 'offline');
      return [option('o', query.time + 5, query.time + 25)];
    };
    wantTravel([need(600), need(700)]);
    await pass(0);
    // While the service can't be reached, what is waiting isn't being looked up either, and says so.
    expect([stateOf(need(600)), stateOf(need(700))]).toEqual(['failed', 'failed']);
    expect(useTravel.getState().stalled).toBe(true);
    fail = false;
    // Half a minute of quiet after a request that got no answer, then the next stretch.
    await pass(29_000);
    expect(asked).toHaveLength(1);
    await pass(1_000);
    expect(asked.map((q) => q.time)).toEqual([600, 700]);
    expect([stateOf(need(600)), stateOf(need(700)), useTravel.getState().stalled]).toEqual(['failed', 'found', false]);
    // The one that failed is asked about again five minutes after it failed.
    await pass(4 * 60_000);
    expect(asked).toHaveLength(2);
    await pass(60_000);
    expect(asked.map((q) => q.time)).toEqual([600, 700, 600]);
    expect(stateOf(need(600))).toBe('found');
  });

  it('holds off for two minutes when the service says it has been asked too much', async () => {
    answer = async () => {
      throw new RouteError('limit', 'slow down');
    };
    wantTravel([need(600), need(700)]);
    await pass(0);
    await pass(119_000);
    expect(asked).toHaveLength(1);
    await pass(1_000);
    expect(asked).toHaveLength(2);
  });

  it('asks again for an answer a week old, and keeps showing it meanwhile', async () => {
    wantTravel([need(600)]);
    await pass(1000);
    answer = () => new Promise(() => {});
    now += 8 * 24 * 60 * 60 * 1000;
    wantTravel([need(600)]);
    await pass(0);
    expect(asked).toHaveLength(2);
    expect(stateOf(need(600))).toBe('found');
  });

  it('keeps what it found for the next visit, and throws out what it cannot read', async () => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
    answer = async (query) => (query.time === 700 ? [] : [option('o', query.time + 5, query.time + 25)]);
    wantTravel([need(600), need(700)]);
    await pass(2000);
    flushTravel();
    const saved = JSON.parse(kept.get('trip-planner:travel')!) as { v: number; entries: Record<string, unknown> };
    expect(saved.v).toBe(1);
    expect(Object.keys(saved.entries).sort()).toEqual([need(600).key, need(700).key].sort());

    // A later visit starts with both answers and asks nothing.
    useTravel.setState({ entries: {} });
    saved.entries.broken = { travel: { start: 'soon' }, at: 1 };
    saved.entries.pathless = { travel: { start: 600, end: 620, transfers: 0, legs: [{ ...leg(), mode: 'teleport' }] }, at: 1 };
    kept.set('trip-planner:travel', JSON.stringify(saved));
    restoreTravel();
    expect(Object.keys(useTravel.getState().entries).sort()).toEqual([need(600).key, need(700).key].sort());
    expect([stateOf(need(600)), stateOf(need(700))]).toEqual(['found', 'none']);
    wantTravel([need(600), need(700)]);
    await pass(5000);
    expect(asked).toHaveLength(2);
  });
});
