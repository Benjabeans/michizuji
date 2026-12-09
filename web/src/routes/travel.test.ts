import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CATEGORIES, DEFAULT_PARTS, NO_BOOKING, buildDay, encodePath, ownTransport } from '@shared';
import type { DayHop, Place, RouteLeg, Stay, TripEvent, TripState } from '@shared';
import { assumedTime, canLeave, configureTravel, flushTravel, foundRoute, hopNeed, lastFoundEnd, onDay, pickFastest, resetTravel, restoreTravel, travelNeed, travelView, tripNeeds, useTravel, wantTravel } from './travel.ts';
import type { Travel, TravelNeed } from './travel.ts';
import { NIGHT_END, RouteError } from './types.ts';
import type { RouteOption, RouteProvider, RouteQuery } from './types.ts';

const DAY = '2030-05-02';
const TZ = 'Asia/Tokyo';

function hop(over: Partial<DayHop> = {}): DayHop {
  return {
    from: [139.7, 35.6],
    to: [139.75, 35.65],
    fromPlace: 'a',
    toPlace: 'b',
    fromEvent: 'a',
    fromName: 'A',
    toName: 'B',
    km: 7,
    owner: { kind: 'event', id: 'b' },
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
  it('arrives by the start of the stop it is for, even when the plan says when the stop before ends', () => {
    const need = travelNeed(hop(), DAY, TZ)!;
    expect(need.query).toEqual({ from: { lat: 35.6, lng: 139.7 }, to: { lat: 35.65, lng: 139.75 }, date: DAY, time: 720, arriveBy: true, tz: TZ });
    expect(need.rough).toBe(false);
    expect(travelNeed(hop({ leaveAt: null }), DAY, TZ)!.query).toMatchObject({ time: 720, arriveBy: true });
  });

  it('leaves when the stop before ends when the stop it is for has no time, as on the way to the night\'s stay', () => {
    const need = travelNeed(hop({ arriveBy: null }), DAY, TZ)!;
    expect([need.query.time, need.query.arriveBy, need.rough]).toEqual([600, false, false]);
    const home = travelNeed(hop({ owner: { kind: 'day', date: DAY }, stay: 'to', leaveAt: 840, arriveBy: null }), DAY, TZ)!;
    expect([home.query.time, home.query.arriveBy, home.rough]).toEqual([840, false, false]);
  });

  it('assumes a time of day when the plan has none, and says the times are only an example', () => {
    const need = travelNeed(hop({ leaveAt: null, arriveBy: null }), DAY, TZ)!;
    expect([need.query.time, need.query.arriveBy, need.rough]).toEqual([660, false, true]);
  });

  it('leaves when the stop before is over even at midnight or after, as on the way back from a late show', () => {
    for (const leaveAt of [1440, 1530, NIGHT_END - 1]) {
      const need = travelNeed(hop({ leaveAt, arriveBy: null }), DAY, TZ)!;
      expect([need.query.time, need.query.arriveBy, need.query.date, need.rough], `${leaveAt}`).toEqual([leaveAt, false, DAY, false]);
    }
    // Each is its own question, apart from the same stretch at another time.
    const keys = [1439, 1440, 1530].map((leaveAt) => travelNeed(hop({ leaveAt, arriveBy: null }), DAY, TZ)!.key);
    expect(new Set(keys).size).toBe(3);
  });

  it('assumes a time for a stop that ends past the night, or at a time that is no minute', () => {
    for (const leaveAt of [NIGHT_END, NIGHT_END + 60, -1, 600.5]) {
      expect(travelNeed(hop({ leaveAt, arriveBy: null }), DAY, TZ)!, `${leaveAt}`).toMatchObject({ query: { time: 660, arriveBy: false }, rough: true });
    }
  });

  it('arrives by the start of a stop on the day before it leaves late, and only on the day', () => {
    expect(travelNeed(hop({ leaveAt: 1530, arriveBy: 720 }), DAY, TZ)!.query).toMatchObject({ time: 720, arriveBy: true });
    // A start that is not a minute of the day: leave when the stop before ends instead.
    expect(travelNeed(hop({ arriveBy: 1500 }), DAY, TZ)!.query).toMatchObject({ time: 600, arriveBy: false });
    expect(travelNeed(hop({ arriveBy: 720.5 }), DAY, TZ)!.query).toMatchObject({ time: 600, arriveBy: false });
    expect(travelNeed(hop({ arriveBy: 1500, leaveAt: 1530 }), DAY, TZ)!.query).toMatchObject({ time: 1530, arriveBy: false });
  });

  it('tells a time on the day from one a stretch can leave at', () => {
    expect([0, 1439, 1440, 1530, NIGHT_END - 1, NIGHT_END, -1, 600.5, null].map((m) => [onDay(m), canLeave(m)])).toEqual([
      [true, true],
      [true, true],
      [false, true],
      [false, true],
      [false, true],
      [false, false],
      [false, false],
      [false, false],
      [false, false],
    ]);
    expect(NIGHT_END).toBe(30 * 60);
  });

  it('assumes a whole minute between midnight and the end of the night after', () => {
    expect([-30, 0, 659.6, 1500, NIGHT_END - 1, NIGHT_END, 5000].map((around) => assumedTime({ around }))).toEqual([0, 0, 660, 1500, NIGHT_END - 1, NIGHT_END - 1, NIGHT_END - 1]);
    expect(travelNeed(hop({ leaveAt: null, arriveBy: null, around: 1500 }), DAY, TZ)!).toMatchObject({ query: { time: 1500, arriveBy: false }, rough: true });
    expect(travelNeed(hop({ leaveAt: null, arriveBy: null, around: 5000 }), DAY, TZ)!.query.time).toBe(NIGHT_END - 1);
  });

  it('asks nothing for two points that are one spot', () => {
    expect(travelNeed(hop({ km: 0.14 }), DAY, TZ)).toBeNull();
    expect(travelNeed(hop({ km: 0.15 }), DAY, TZ)).not.toBeNull();
  });

  it('names the same question the same way, and a different one differently', () => {
    const key = travelNeed(hop(), DAY, TZ)!.key;
    // Arriving by 12:00.
    expect(key.endsWith('|a720')).toBe(true);
    // Positions are compared to about a metre.
    expect(travelNeed(hop({ from: [139.700001, 35.600001] }), DAY, TZ)!.key).toBe(key);
    // When the stop before ends does not change the question while there is a time to arrive by.
    expect(travelNeed(hop({ fromName: 'Elsewhere', leaveAt: 500, around: 1 }), DAY, TZ)!.key).toBe(key);
    const others = [hop({ arriveBy: 721 }), hop({ arriveBy: null, leaveAt: 720 }), hop({ to: [139.76, 35.65] }), hop({ from: [139.71, 35.6] })].map((h) => travelNeed(h, DAY, TZ)!.key);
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
    // The 4th has its way there and the way back typed by hand.
    ev('kept', { date: '2030-05-04', pos: 'b', start: 600, end: 700, placeId: 'p1', inbound: ownTransport('Shuttle') }),
  ];
  return {
    trip: { id: 't', name: 'T', tz: TZ, startDate: '2030-05-01', endDate: '2030-05-05', currency: 'JPY', usesParts: true, parts: DEFAULT_PARTS, categories: DEFAULT_CATEGORIES },
    days: { '2030-05-04': { date: '2030-05-04', label: '', notes: '', outbound: { ...ownTransport('Taxi'), start: 700, end: 720 } } },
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
      // The day asked about first: hotel to the first stop and stop to stop, each arriving for
      // the stop's start; then back to the hotel, leaving when the last stop ends.
      '02 35>35.01 by 600',
      '02 35.01>35.02 by 780',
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

describe('foundRoute', () => {
  const B = { kind: 'event', id: 'b' } as const;
  const way = (start: number): Travel => ({ start, end: start + 25, transfers: 0, legs: [leg({ start, end: start + 25 })] });
  /** What the travel store holds once every stretch of the trip has been looked up: a way for each. */
  const lookedUp = (state: TripState) => Object.fromEntries(tripNeeds(state, DAY).map((n, i): [string, { travel: Travel | null }] => [n.key, { travel: way(600 + i) }]));

  it("hands over the way found for a stretch, with the stretch's two ends", () => {
    const state = trip();
    const entries = lookedUp(state);
    const need = hopNeed(state, buildDay(state, DAY).hops.find((h) => h.owner.kind === 'event' && h.owner.id === 'b')!, DAY)!;
    const { start, end, legs } = entries[need.key]!.travel!;
    expect(foundRoute(state, B, DAY, entries)).toStrictEqual({ owner: B, start, end, legs, date: DAY, from: { lat: 35.01, lng: 139 }, to: { lat: 35.02, lng: 139 } });
    // The day's own stretch, from its last stop back to the hotel.
    expect(foundRoute(state, { kind: 'day', date: DAY }, DAY, entries)).toMatchObject({ owner: { kind: 'day', date: DAY }, date: DAY, from: { lat: 35.02, lng: 139 }, to: { lat: 35, lng: 139 } });
  });

  it('hands over nothing for a stretch with transport saved, even with a way found for where it runs', () => {
    const state = trip();
    // What the 4th's stretches would be asked as with nothing saved.
    const bare = { ...state, events: { ...state.events, kept: { ...state.events.kept!, inbound: undefined } }, days: {} };
    const entries = lookedUp(bare);
    expect(foundRoute(bare, { kind: 'event', id: 'kept' }, '2030-05-04', entries)).not.toBeNull();
    expect(foundRoute(state, { kind: 'event', id: 'kept' }, '2030-05-04', entries)).toBeNull();
    expect(foundRoute(bare, { kind: 'day', date: '2030-05-04' }, '2030-05-04', entries)).not.toBeNull();
    expect(foundRoute(state, { kind: 'day', date: '2030-05-04' }, '2030-05-04', entries)).toBeNull();
  });

  it('hands over nothing for a stretch that is not in the day', () => {
    const state = trip();
    const entries = lookedUp(state);
    expect(foundRoute(state, B, '2030-05-03', entries)).toBeNull();
    expect(foundRoute(state, { kind: 'event', id: 'ghost' }, DAY, entries)).toBeNull();
    expect(foundRoute(state, { kind: 'day', date: '2030-05-02' }, '2030-05-03', entries)).toBeNull();
  });

  it('hands over nothing before a way is found, when none was, or when the stretch has changed since', () => {
    const state = trip();
    expect(foundRoute(state, B, DAY, {})).toBeNull();
    const none = Object.fromEntries(Object.keys(lookedUp(state)).map((key) => [key, { travel: null }]));
    expect(foundRoute(state, B, DAY, none)).toBeNull();
    // The stop now starts an hour later: what was found arrived for the old time.
    const later = { ...state, events: { ...state.events, b: { ...state.events.b!, start: 840, end: 900 } } };
    expect(foundRoute(later, B, DAY, lookedUp(state))).toBeNull();
    expect(foundRoute(later, B, DAY, lookedUp(later))).not.toBeNull();
  });
});

describe('lastFoundEnd', () => {
  const way = (start: number, end: number): { travel: Travel } => ({ travel: { start, end, transfers: 0, legs: [leg({ start, end })] } });
  /** An answer for each stretch looked up, ending as `end` says for its place in the list. */
  const answered = (state: TripState, end: (i: number) => number) => Object.fromEntries(tripNeeds(state, null).map((n, i) => [n.key, way(end(i) - 20, end(i))]));

  it('is when the last way found for a stretch with a time is over, past midnight too', () => {
    const state = trip();
    expect(lastFoundEnd(state, answered(state, (i) => 600 + i))).toBe(604);
    const late = answered(state, () => 700);
    late[tripNeeds(state, null)[2]!.key] = way(1490, 1530);
    expect(lastFoundEnd(state, late)).toBe(1530);
  });

  it('is 0 before anything is found, and counts nothing for a stretch where nothing was', () => {
    const state = trip();
    expect(lastFoundEnd(state, {})).toBe(0);
    const none = Object.fromEntries(tripNeeds(state, null).map((n): [string, { travel: Travel | null }] => [n.key, { travel: null }]));
    expect(lastFoundEnd(state, none)).toBe(0);
    none[tripNeeds(state, null)[1]!.key] = way(700, 730);
    expect(lastFoundEnd(state, none)).toBe(730);
  });

  it('leaves out a stretch the plan gives no time, and one with transport saved', () => {
    const state = trip();
    // The 3rd with no times: its two stretches are only an example of the day.
    const loose = { ...state, events: { ...state.events, away: { ...state.events.away!, start: null, end: null } } };
    const rough = tripNeeds(loose, null).filter((n) => n.rough);
    expect(rough.map((n) => n.query.date)).toEqual(['2030-05-03', '2030-05-03']);
    const entries = answered(loose, () => 700);
    for (const n of rough) entries[n.key] = way(1600, 1700);
    expect(lastFoundEnd(loose, entries)).toBe(700);
    // The 4th's stretches, as they would be asked with nothing saved, answered late.
    const bare = { ...state, events: { ...state.events, kept: { ...state.events.kept!, inbound: undefined } }, days: {} };
    const unsaved = tripNeeds(bare, null).filter((n) => n.query.date === '2030-05-04');
    expect(unsaved).toHaveLength(2);
    const withSaved = answered(state, () => 700);
    for (const n of unsaved) withSaved[n.key] = way(1600, 1700);
    expect(lastFoundEnd(bare, withSaved)).toBe(1700);
    expect(lastFoundEnd(state, withSaved)).toBe(700);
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
  /** A stretch leaving at a time: the stop it is for has none. */
  const need = (time: number): TravelNeed => travelNeed(hop({ leaveAt: time, arriveBy: null }), DAY, TZ)!;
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

  it('keeps for the next visit a way found for the night after the day, up to the end of the night', () => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
    const saved = (start: number, end: number) => ({ travel: { start, end, transfers: 0, legs: [leg({ start, end })] }, at: 1 });
    kept.set(
      'trip-planner:travel',
      JSON.stringify({
        v: 1,
        entries: { evening: saved(1430, 1450), midnight: saved(1440, 1460), small: saved(1530, 1555), last: saved(NIGHT_END - 1, NIGHT_END + 20), morning: saved(NIGHT_END, NIGHT_END + 20), back: saved(1530, 1500) },
      }),
    );
    restoreTravel();
    expect(Object.keys(useTravel.getState().entries).sort()).toEqual(['evening', 'last', 'midnight', 'small']);
    expect(useTravel.getState().entries.small!.travel).toMatchObject({ start: 1530, end: 1555, legs: [{ start: 1530, end: 1555 }] });
  });

  it('finds for a stop that ends late in the night only a way that leaves before the night is over, and keeps it for the next visit', async () => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
    // The first train of the morning would arrive first, but it leaves after the night.
    answer = async () => [option('morning', NIGHT_END + 5, NIGHT_END + 15), option('night', NIGHT_END - 40, NIGHT_END + 30)];
    const late = need(NIGHT_END - 50);
    wantTravel([late]);
    await pass(2000);
    expect(useTravel.getState().entries[late.key]?.travel).toMatchObject({ start: NIGHT_END - 40 });
    flushTravel();
    useTravel.setState({ entries: {} });
    restoreTravel();
    expect(useTravel.getState().entries[late.key]?.travel).toMatchObject({ start: NIGHT_END - 40, end: NIGHT_END + 30 });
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
