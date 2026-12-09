import { describe, expect, it } from 'vitest';
import { encodePath, ownTransport, ownerKey } from '@shared';
import type { DayHop, DayView, RouteLeg, Transport, TripState } from '@shared';
import { FAR_KM, dayLines, isLocal, legLines, ownerOf } from './lines.ts';
import type { DayLinesOptions } from './lines.ts';
import { hopNeed } from './travel.ts';
import type { Travel } from './travel.ts';

const DAY = '2030-05-02';
const state = { trip: { tz: 'Asia/Tokyo' } } as TripState;

function hop(id: string, over: Partial<DayHop> = {}): DayHop {
  return {
    from: [139.7, 35.6],
    to: [139.75, 35.65],
    fromPlace: 'a',
    toPlace: 'b',
    fromEvent: null,
    fromName: 'A',
    toName: 'B',
    km: 7,
    owner: { kind: 'event', id },
    transport: null,
    fits: true,
    leaveAt: 600,
    arriveBy: 720,
    around: 660,
    stay: null,
    ...over,
  };
}

const path = encodePath([
  [35.6, 139.7],
  [35.65, 139.75],
]);
const ride = (over: Partial<RouteLeg> = {}): RouteLeg => ({ mode: 'rail', line: 'Loop Line', code: '', toward: '', operator: '', from: 'Aoba', to: 'Bando', start: 605, end: 625, stops: 2, color: '#80c747', path, ...over });
const walk = (): RouteLeg => ride({ mode: 'walk', line: '', from: '', to: '', color: null });
const kept = (legs: RouteLeg[]): Transport => ({ ...ownTransport(''), kind: 'route', route: { legs } as Transport['route'] });
const view = (...hops: DayHop[]) => ({ date: DAY, hops }) as DayView;
const none: DayLinesOptions = { found: null, paint: '#058f80' };
/** What was found for a stretch, as the travel store keeps it. */
const foundFor = (h: DayHop, legs: RouteLeg[]): DayLinesOptions['found'] => ({ [hopNeed(state, h, DAY)!.key]: { travel: { legs } as Travel } });

describe('legLines', () => {
  it('draws a ride in its line\'s colour with its two stations, and a walk with neither', () => {
    expect(legLines([walk(), ride(), ride({ color: null })], '#058f80')).toEqual([
      { kind: 'walk', color: null, coords: [[139.7, 35.6], [139.75, 35.65]] },
      { kind: 'ride', color: '#80c747', coords: [[139.7, 35.6], [139.75, 35.65]], from: 'Aoba', to: 'Bando', local: true },
      { kind: 'ride', color: '#058f80', coords: [[139.7, 35.6], [139.75, 35.65]], from: 'Aoba', to: 'Bando', local: true },
    ]);
  });

  it('says which rides stay within a city', () => {
    // Kyoto to Tokyo, and a few stops across Kyoto.
    const far = encodePath([[34.9858, 135.7586], [35.6812, 139.7671]]);
    const lines = legLines([ride({ mode: 'fast-rail' }), ride({ mode: 'rail', path: far }), ride({ mode: 'subway' }), ride({ mode: 'bus', path: far }), walk()]);
    expect(lines.map((l) => l.local)).toEqual([false, false, true, false, undefined]);
  });

  // The service draws a walk found by its arrival time from the end to the start; routes found
  // or kept before that was put right at the source still hold such paths.
  it('given where the route starts, draws each leg the way it is travelled', () => {
    const back = encodePath([[35.65, 139.75], [35.6, 139.7]]);
    const on = encodePath([[35.65, 139.75], [35.7, 139.8]]);
    const onBack = encodePath([[35.7, 139.8], [35.65, 139.75]]);
    // A walk drawn backwards is turned; with no start given it is left as saved.
    expect(legLines([ride({ mode: 'walk', path: back })], null, {}, [139.7, 35.6])[0]!.coords).toEqual([[139.7, 35.6], [139.75, 35.65]]);
    expect(legLines([ride({ mode: 'walk', path: back })])[0]!.coords).toEqual([[139.75, 35.65], [139.7, 35.6]]);
    // Each leg starts where the one before ended, whichever way round each was saved.
    for (const second of [on, onBack]) {
      expect(legLines([ride({ path: back }), ride({ path: second })], null, {}, [139.7, 35.6]).map((l) => l.coords)).toEqual([
        [[139.7, 35.6], [139.75, 35.65]],
        [[139.75, 35.65], [139.8, 35.7]],
      ]);
    }
    // One already the right way round is not touched.
    expect(legLines([walk()], null, {}, [139.7, 35.6])[0]!.coords).toEqual([[139.7, 35.6], [139.75, 35.65]]);
  });

  it('turns the whole of a path with bends, not only its ends', () => {
    const bends = encodePath([[35.65, 139.75], [35.64, 139.71], [35.61, 139.72], [35.6, 139.7]]);
    expect(legLines([ride({ mode: 'walk', path: bends })], null, {}, [139.7, 35.6])[0]!.coords).toEqual([
      [139.7, 35.6],
      [139.72, 35.61],
      [139.71, 35.64],
      [139.75, 35.65],
    ]);
  });

  it('goes on from the leg before one with no path, and leaves alone a loop that ends where it starts', () => {
    const back = encodePath([[35.65, 139.75], [35.6, 139.7]]);
    const onBack = encodePath([[35.7, 139.8], [35.65, 139.75]]);
    const lines = legLines([ride({ mode: 'walk', path: back }), ride({ path: '' }), ride({ path: onBack })], null, {}, [139.7, 35.6]);
    expect(lines.map((l) => l.coords)).toEqual([
      [[139.7, 35.6], [139.75, 35.65]],
      [],
      [[139.75, 35.65], [139.8, 35.7]],
    ]);
    // Round the block and back: neither way round is nearer, so it is drawn as saved.
    const loop = encodePath([[35.6, 139.7], [35.61, 139.71], [35.6, 139.72], [35.6, 139.7]]);
    expect(legLines([ride({ mode: 'walk', path: loop })], null, {}, [139.75, 35.65])[0]!.coords).toEqual([
      [139.7, 35.6],
      [139.71, 35.61],
      [139.72, 35.6],
      [139.7, 35.6],
    ]);
  });

  it('keeps the stations a ride runs between, and whether it is local, when its path is turned', () => {
    // Kyoto to Tokyo, saved from the Tokyo end.
    const far = encodePath([[35.6812, 139.7671], [34.9858, 135.7586]]);
    const [line] = legLines([ride({ mode: 'rail', path: far, from: 'Kyōto', to: 'Tōkyō' })], null, {}, [135.7586, 34.9858]);
    expect(line).toMatchObject({ coords: [[135.7586, 34.9858], [139.7671, 35.6812]], from: 'Kyōto', to: 'Tōkyō', local: false });
  });

  it('marks every line with what it is part of', () => {
    for (const line of legLines([walk(), ride()], null, { stretch: 'event:a', strength: 'faint' })) expect(line).toMatchObject({ stretch: 'event:a', strength: 'faint' });
  });
});

describe('isLocal', () => {
  const short: [number, number][] = [[135.7586, 34.9858], [135.7682, 35.0037]];
  // 0.33 of a degree of latitude is about 36.7 km; 0.25 is about 27.8 km.
  const over: [number, number][] = [[135.7586, 34.9858], [135.7586, 34.9858 + 0.33]];
  const under: [number, number][] = [[135.7586, 34.9858], [135.7586, 34.9858 + 0.25]];

  it('is never true of a Shinkansen or a flight, however short the hop', () => {
    expect(isLocal({ mode: 'fast-rail' }, short)).toBe(false);
    expect(isLocal({ mode: 'air' }, short)).toBe(false);
  });

  it('goes by how far the ride ends from where it starts, for everything else', () => {
    expect(FAR_KM).toBe(30);
    for (const mode of ['rail', 'subway', 'tram', 'bus', 'ferry', 'other'] as const) {
      expect(isLocal({ mode }, short)).toBe(true);
      expect(isLocal({ mode }, under)).toBe(true);
      expect(isLocal({ mode }, over)).toBe(false);
    }
  });

  it('measures between the ends, not along the way: a loop back to where it started is local', () => {
    expect(isLocal({ mode: 'rail' }, [...over, short[0]!])).toBe(true);
  });

  it('takes a ride with no path as local', () => {
    expect(isLocal({ mode: 'rail' }, [])).toBe(true);
  });
});

describe('dayLines', () => {
  it('draws a kept route solid, along its legs', () => {
    const lines = dayLines(state, view(hop('a', { transport: kept([walk(), ride()]) })), none);
    expect(lines.map((l) => [l.kind, l.strength, l.stretch, l.back, l.front])).toEqual([
      ['walk', 'solid', 'event:a', false, false],
      ['ride', 'solid', 'event:a', false, false],
    ]);
  });

  // What the hotel-to-first-stop walk looked like: found by its arrival time, so drawn backwards.
  it('draws a walk that was saved or found back to front the way it is travelled', () => {
    const back = ride({ mode: 'walk', line: '', from: '', to: '', color: null, path: encodePath([[35.65, 139.75], [35.6, 139.7]]) });
    const forward = [[139.7, 35.6], [139.75, 35.65]];
    expect(dayLines(state, view(hop('a', { transport: kept([back]) })), none)[0]!.coords).toEqual(forward);
    const h = hop('b');
    expect(dayLines(state, view(h), { ...none, found: foundFor(h, [back]) })[0]!.coords).toEqual(forward);
  });

  it('draws a kept route the plan has moved away from as a straight link', () => {
    const lines = dayLines(state, view(hop('a', { transport: kept([ride()]), fits: false })), none);
    expect(lines).toEqual([{ kind: 'link', coords: [[139.7, 35.6], [139.75, 35.65]], stretch: 'event:a', back: false, front: false }]);
  });

  it('draws transport typed by hand, and a stretch nothing is known about, as a link', () => {
    const lines = dayLines(state, view(hop('a', { transport: ownTransport('Taxi') }), hop('b')), none);
    expect(lines.map((l) => [l.kind, l.stretch, l.strength])).toEqual([
      ['link', 'event:a', undefined],
      ['link', 'event:b', undefined],
    ]);
  });

  it('draws a suggested route faint', () => {
    const h = hop('a');
    const lines = dayLines(state, view(h), { ...none, found: foundFor(h, [walk(), ride()]) });
    expect(lines.map((l) => [l.kind, l.strength])).toEqual([
      ['walk', 'faint'],
      ['ride', 'faint'],
    ]);
  });

  it('does not suggest a route where transport is saved, or when suggesting is switched off', () => {
    const h = hop('a');
    const found = foundFor(h, [ride()]);
    expect(dayLines(state, view({ ...h, transport: ownTransport('Taxi') }), { ...none, found }).map((l) => l.kind)).toEqual(['link']);
    expect(dayLines(state, view(h), none).map((l) => l.kind)).toEqual(['link']);
  });

  it('puts the stretch being chosen in front and solid, and steps the rest back', () => {
    const a = hop('a');
    const b = hop('b', { transport: kept([ride()]) });
    const c = hop('c', { owner: { kind: 'day', date: DAY }, transport: ownTransport('Taxi') });
    const lines = dayLines(state, view(a, b, c), { ...none, found: foundFor(a, [ride()]), choosing: a.owner });
    expect(lines.map((l) => [l.stretch, l.kind, l.strength, l.back, l.front])).toEqual([
      ['event:a', 'ride', 'solid', false, true],
      ['event:b', 'ride', 'solid', true, false],
      [`day:${DAY}`, 'link', undefined, true, false],
    ]);
  });

  it('draws the route open in the panel in place of the stretch\'s own, and the one pointed at beside it', () => {
    const a = hop('a', { transport: kept([ride({ line: 'Kept' })]) });
    const open = [walk(), ride({ line: 'Open', color: '#ff0000' })];
    const pointed = [ride({ line: 'Pointed', color: '#0000ff' })];
    const lines = dayLines(state, view(a, hop('b')), { ...none, choosing: a.owner, open: { owner: a.owner, legs: open }, pointed: { owner: a.owner, legs: pointed } });
    expect(lines.map((l) => [l.stretch, l.kind, l.color ?? null, l.strength, l.back, l.front])).toEqual([
      ['event:a', 'walk', null, 'solid', false, true],
      ['event:a', 'ride', '#ff0000', 'solid', false, true],
      ['event:a', 'ride', '#0000ff', 'preview', undefined, undefined],
      ['event:b', 'link', null, undefined, true, false],
    ]);
  });

  it('draws the route open in the panel, and the one pointed at, from where the stretch starts', () => {
    const back = ride({ mode: 'walk', line: '', from: '', to: '', color: null, path: encodePath([[35.65, 139.75], [35.6, 139.7]]) });
    const a = hop('a');
    const lines = dayLines(state, view(a), { ...none, choosing: a.owner, open: { owner: a.owner, legs: [back] }, pointed: { owner: a.owner, legs: [back] } });
    expect(lines.map((l) => [l.strength, l.coords])).toEqual([
      ['solid', [[139.7, 35.6], [139.75, 35.65]]],
      ['preview', [[139.7, 35.6], [139.75, 35.65]]],
    ]);
    // Each stretch from its own start: the same walk on a stretch from its other end stays as saved.
    const fromEnd = hop('b', { from: [139.75, 35.65], to: [139.7, 35.6], transport: kept([back]) });
    expect(dayLines(state, view(fromEnd), none)[0]!.coords).toEqual([[139.75, 35.65], [139.7, 35.6]]);
  });

  it('ignores a route looked at for a stretch that is not in this day', () => {
    const other = { kind: 'event' as const, id: 'zz' };
    const lines = dayLines(state, view(hop('a')), { ...none, open: { owner: other, legs: [ride()] }, pointed: { owner: other, legs: [ride()] } });
    expect(lines.map((l) => l.kind)).toEqual(['link']);
  });
});

describe('ownerOf', () => {
  it('reads back what ownerKey wrote', () => {
    for (const owner of [{ kind: 'event' as const, id: 'ev:1' }, { kind: 'day' as const, date: DAY }]) expect(ownerOf(ownerKey(owner))).toEqual(owner);
  });

  it('is null for anything else', () => {
    for (const text of ['', 'event:', 'stay:x', 'event', ':x']) expect(ownerOf(text)).toBeNull();
  });
});
