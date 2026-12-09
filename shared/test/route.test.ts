import { describe, expect, it } from 'vitest';
import { buildDay } from '../src/day.ts';
import { applyOp } from '../src/ops.ts';
import { revertOps } from '../src/revert.ts';
import { decodePath, encodePath, pathKm, routeFits, routeRides, routeSpan, simplifyPath, tidyRoute } from '../src/route.ts';
import type { PathPoint } from '../src/route.ts';
import type { EventRoute, RouteLeg } from '../src/types.ts';
import { validateState } from '../src/validate.ts';
import { DAY, ev, place, route as routeBetween, stateWith, stay, transport } from './helpers.ts';

function leg(over: Partial<RouteLeg> = {}): RouteLeg {
  return { mode: 'rail', line: 'Loop Line', code: 'L', toward: 'Harbour', operator: 'City Rail', from: 'North', to: 'South', start: 600, end: 630, stops: 3, color: '#80c747', path: encodePath([[35, 139], [35.1, 139.1]]), ...over };
}

function route(over: Partial<EventRoute> = {}): EventRoute {
  return {
    source: 'transitous',
    date: DAY,
    from: { lat: 35, lng: 139 },
    to: { lat: 35.1, lng: 139.1 },
    legs: [leg({ mode: 'walk', line: '', code: '', toward: '', operator: '', from: '', to: 'North', start: 595, end: 600, stops: 0, color: null }), leg()],
    ...over,
  };
}

describe('paths', () => {
  it('packs points the way the polyline format says', () => {
    // The worked example from the format's own description.
    const points: PathPoint[] = [[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]];
    expect(encodePath(points)).toBe('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
    expect(decodePath('_p~iF~ps|U_ulLnnqC_mqNvxq`@')).toEqual(points);
  });

  it('comes back to within a metre after packing', () => {
    const points: PathPoint[] = [[35.681236, 139.767125], [35.681231, 139.767119], [-33.86882, 151.20929], [0, 0]];
    const back = decodePath(encodePath(points));
    expect(back).toHaveLength(points.length);
    // Five decimals: never further off than half a unit in the last place, about half a metre.
    back.forEach((p, i) => {
      expect(Math.abs(p[0] - points[i]![0])).toBeLessThan(0.0000051);
      expect(Math.abs(p[1] - points[i]![1])).toBeLessThan(0.0000051);
    });
  });

  it('reads paths packed at six decimals', () => {
    const six = decodePath('_izlhA~rlgdF_{geC~ywl@', 6);
    expect(six[0]![0]).toBeCloseTo(38.5, 6);
    expect(six[0]![1]).toBeCloseTo(-120.2, 6);
    expect(six[1]![0]).toBeCloseTo(40.7, 6);
  });

  it('stops quietly where the text breaks off or leaves the globe', () => {
    expect(decodePath('')).toEqual([]);
    expect(decodePath('_p~iF~ps|U_ulL')).toEqual([[38.5, -120.2]]);
    expect(decodePath('not a path \u0000')).toEqual([]);
    expect(decodePath('_p~iF~ps|U', 2).length).toBe(0);
  });

  it('thins a path without losing its corners or its ends', () => {
    const wobble: PathPoint[] = [];
    for (let i = 0; i <= 100; i++) wobble.push([35 + i * 0.0001, 139 + (i % 2) * 0.000005]);
    const corner: PathPoint[] = [...wobble, [35.01, 139.01]];
    const thin = simplifyPath(corner, 5);
    expect(thin.length).toBeLessThan(6);
    expect(thin[0]).toEqual(corner[0]);
    expect(thin.at(-1)).toEqual(corner.at(-1));
    // The bend at the top of the straight stretch survives.
    expect(thin.some((p) => Math.abs(p[0] - 35.01) < 0.0002 && Math.abs(p[1] - 139) < 0.0001)).toBe(true);
    expect(simplifyPath(corner, 0)).toEqual(corner);
    expect(simplifyPath([[1, 2]], 5)).toEqual([[1, 2]]);
  });

  it('measures a path', () => {
    expect(pathKm([[35, 139], [35, 139.1]])).toBeCloseTo(9.1, 0);
    expect(pathKm([[35, 139]])).toBe(0);
  });
});

describe('tidyRoute', () => {
  it('keeps a well-formed route, with only the fields the model knows', () => {
    const r = route();
    expect(tidyRoute(r)).toEqual(r);
    expect(tidyRoute({ ...r, extra: 1, legs: r.legs.map((l) => ({ ...l, extra: 2, color: l.color?.toUpperCase() ?? null })) })).toEqual(r);
  });

  it('cuts a long name where it gives back the same name when tidied again', () => {
    // 120 letters is the most kept; this one has a space at the cut.
    const long = `${'a'.repeat(119)} ${'b'.repeat(20)}`;
    const once = tidyRoute(route({ legs: [leg({ to: long, operator: `  ${long}  ` })] }))!;
    expect(once.legs[0]!.to).toBe('a'.repeat(119));
    expect(once.legs[0]!.operator).toBe('a'.repeat(119));
    expect(tidyRoute(JSON.parse(JSON.stringify(once)))).toEqual(once);
  });

  it.each([
    ['nothing', null],
    ['a string', 'route'],
    ['an unknown source', { ...route(), source: 'elsewhere' }],
    ['a date that is not one', { ...route(), date: '2030-02-30' }],
    ['an end off the globe', { ...route(), to: { lat: 95, lng: 139 } }],
    ['no legs', { ...route(), legs: [] }],
    ['a leg with an unknown mode', { ...route(), legs: [leg({ mode: 'rocket' as never })] }],
    ['a leg that ends before it starts', { ...route(), legs: [leg({ start: 700, end: 650 })] }],
    ['legs out of clock order', { ...route(), legs: [leg({ start: 600, end: 630 }), leg({ start: 620, end: 640 })] }],
    ['a colour that is not one', { ...route(), legs: [leg({ color: 'red' })] }],
    ['a leg without a path', { ...route(), legs: [{ ...leg(), path: undefined }] }],
    ['a time days away', { ...route(), legs: [leg({ start: 600, end: 99999 })] }],
  ])('refuses %s', (_name, value) => {
    expect(tidyRoute(value)).toBeNull();
  });
});

describe('a route saved as transport', () => {
  const places = [place('a', 35, 139), place('b', 35.1, 139.1)];
  // The route runs from a to b. It is kept on the stop it arrives at, the beach at b.
  const station = () => ev('station', { pos: 'c', placeId: 'a' });
  const beach = () => ev('beach', { pos: 'd', placeId: 'b' });
  const ride = () => transport({ route: route(), start: 595, end: 630 });

  it('is saved by a patch, kept through other edits and removed with null', () => {
    let s = applyOp(stateWith([beach()], places), { t: 'event.patch', id: 'beach', patch: { inbound: ride() } });
    expect(s.events.beach?.inbound).toEqual(ride());
    expect(s.events.beach?.inbound?.route).toEqual(route());
    s = applyOp(s, { t: 'event.patch', id: 'beach', patch: { title: 'To the coast' } });
    expect(s.events.beach?.inbound).toEqual(ride());
    expect(validateState(s)).toEqual([]);
    s = applyOp(s, { t: 'event.patch', id: 'beach', patch: { inbound: null } });
    expect('inbound' in s.events.beach!).toBe(false);
    expect(validateState(s)).toEqual([]);
  });

  it('changes nothing when asked to remove a route that is not there, or to save the same one again', () => {
    const none = stateWith([beach()], places);
    expect(applyOp(none, { t: 'event.patch', id: 'beach', patch: { inbound: null } })).toBe(none);
    const withRoute = applyOp(none, { t: 'event.patch', id: 'beach', patch: { inbound: ride() } });
    expect(applyOp(withRoute, { t: 'event.patch', id: 'beach', patch: { inbound: structuredClone(ride()) } })).toBe(withRoute);
  });

  it('is tidied on the way in', () => {
    const r = route();
    const messy = { ...r, extra: 1, legs: r.legs.map((l) => ({ ...l, color: l.color?.toUpperCase() ?? null })) };
    const s = applyOp(stateWith([beach()], places), { t: 'event.patch', id: 'beach', patch: { inbound: { ...ride(), route: messy } } });
    expect(s.events.beach?.inbound?.route).toEqual(r);
  });

  it('drops a route that is not well-formed instead of saving it', () => {
    const s = applyOp(stateWith([beach()], places), { t: 'event.patch', id: 'beach', patch: { inbound: { ...ride(), route: { ...route(), legs: [] } } } });
    expect(s.events.beach?.inbound).toBeUndefined();
    const put = applyOp(stateWith([], places), { t: 'event.put', event: { ...beach(), inbound: { ...ride(), route: 'nope' as never } } });
    expect('inbound' in put.events.beach!).toBe(false);
  });

  it('passes the checker after a save when a long name was cut', () => {
    const long = `${'a'.repeat(119)} ${'b'.repeat(20)}`;
    const cut = { ...ride(), route: route({ legs: [leg({ toward: long })] }) };
    // Transport to the night's stay and a put are each tidied once on the way in.
    const toStay = applyOp(stateWith([beach()], places), { t: 'day.patch', date: DAY, patch: { outbound: cut } });
    expect(toStay.days[DAY]?.outbound?.route?.legs[0]?.toward).toBe('a'.repeat(119));
    expect(validateState(JSON.parse(JSON.stringify(toStay)))).toEqual([]);
    const put = applyOp(stateWith([], places), { t: 'event.put', event: { ...beach(), inbound: cut } });
    expect(validateState(JSON.parse(JSON.stringify(put)))).toEqual([]);
  });

  it('is reported by the checker when a saved file holds a broken one', () => {
    const s = stateWith([{ ...beach(), inbound: { ...ride(), route: { ...route(), legs: [] } } }], places);
    expect(validateState(s).join('\n')).toMatch(/transport to it that is not well-formed/);
    const day = stateWith([], places);
    day.days[DAY] = { date: DAY, label: '', notes: '', outbound: { ...ride(), route: { ...route(), date: '2030-02-30' } } };
    expect(validateState(day).join('\n')).toMatch(/transport to its stay that is not well-formed/);
  });

  it('is taken back when the change that chose it is reverted, and restored when its removal is', () => {
    const start = stateWith([beach()], places);
    const chosen = applyOp(start, { t: 'event.patch', id: 'beach', patch: { inbound: ride(), end: 590 } });
    const later = applyOp(chosen, { t: 'event.patch', id: 'beach', patch: { title: 'Renamed' } });
    const back = revertOps(start, chosen).reduce(applyOp, later);
    expect('inbound' in back.events.beach!).toBe(false);
    expect(back.events.beach).toMatchObject({ end: null, title: 'Renamed' });

    const removed = applyOp(chosen, { t: 'event.patch', id: 'beach', patch: { inbound: null } });
    expect(revertOps(chosen, removed).reduce(applyOp, removed).events.beach?.inbound).toEqual(ride());
  });

  it('fits while both places stay where they were, and stops fitting when one moves', () => {
    const [a, b] = places;
    expect(routeFits(route(), a, b)).toBe(true);
    expect(routeFits(route(), { lat: 35.0003, lng: 139 }, b)).toBe(true); // a nudge of 30 m
    expect(routeFits(route(), { lat: 35.002, lng: 139 }, b)).toBe(false);
    expect(routeFits(route(), b, a)).toBe(false);
    expect(routeFits(route(), a, { lat: null, lng: null })).toBe(false);
    expect(routeFits(null, a, b)).toBe(false);
    expect(routeFits(undefined, a, null)).toBe(false);
  });

  it('marks its stretch of the day as fitting, and only while it does', () => {
    const museum = ev('museum', { pos: 'a', placeId: 'c' });
    const s = stateWith([museum, station(), { ...beach(), inbound: ride() }], [...places, place('c', 34.9, 139)]);
    // Each stretch is held by the stop it arrives at: the route from a to b by the beach.
    expect(buildDay(s, DAY).hops.map((h) => [h.from, h.to, h.owner, h.fromEvent, h.transport?.kind ?? null, h.fits])).toEqual([
      [[139, 34.9], [139, 35], { kind: 'event', id: 'station' }, 'museum', null, true],
      [[139, 35], [139.1, 35.1], { kind: 'event', id: 'beach' }, 'station', 'route', true],
    ]);
    const moved = applyOp(s, { t: 'place.patch', id: 'b', patch: { lat: 36 } });
    expect(buildDay(moved, DAY).hops.map((h) => [h.transport?.kind ?? null, h.fits])).toEqual([
      [null, true],
      ['route', false],
    ]);
    // The route is still saved, in case the place moves back.
    expect(moved.events.beach?.inbound?.route).toEqual(route());
    const back = applyOp(moved, { t: 'place.patch', id: 'b', patch: { lat: 35.1 } });
    expect(buildDay(back, DAY).hops[1]!.fits).toBe(true);
    // The stop it leaves from moving is just as much a change of stretch.
    const left = applyOp(s, { t: 'place.patch', id: 'a', patch: { lat: 35.05 } });
    expect(buildDay(left, DAY).hops[1]!.fits).toBe(false);
  });

  it("marks the stretch to the night's stay, held by the day, the same way", () => {
    const s = stateWith([station()], places);
    s.stays.inn = stay('inn', { placeId: 'b' });
    s.days[DAY] = { date: DAY, label: '', notes: '', outbound: ride() };
    expect(buildDay(s, DAY).hops.map((h) => [h.owner, h.fromEvent, h.stay, h.transport?.kind ?? null, h.fits])).toEqual([
      [{ kind: 'day', date: DAY }, 'station', 'to', 'route', true],
    ]);
    expect(validateState(s)).toEqual([]);
    const moved = applyOp(s, { t: 'place.patch', id: 'b', patch: { lat: 36 } });
    expect(buildDay(moved, DAY).hops[0]!.fits).toBe(false);
    expect(moved.days[DAY]?.outbound?.route).toEqual(route());
  });

  it('is built well-formed by the test helper', () => {
    for (const date of [DAY, '2030-05-03']) {
      const r = routeBetween(places[0]!, places[1]!, date);
      expect(JSON.stringify(tidyRoute(r))).toBe(JSON.stringify(r));
      expect(routeFits(r, places[0], places[1])).toBe(true);
      expect(r.date).toBe(date);
    }
  });

  it('says when it leaves and arrives, and which legs are rides', () => {
    expect(routeSpan(route())).toEqual({ start: 595, end: 630 });
    expect(routeRides(route()).map((l) => l.line)).toEqual(['Loop Line']);
  });
});
