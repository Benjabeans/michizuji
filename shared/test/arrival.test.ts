import { describe, expect, it } from 'vitest';
import { arrivalMoves } from '../src/arrival.ts';
import { buildDay } from '../src/day.ts';
import { leftBehind } from '../src/kept.ts';
import { applyOp } from '../src/ops.ts';
import type { Op } from '../src/ops.ts';
import type { Place, TripState } from '../src/types.ts';
import { validateState } from '../src/validate.ts';
import { DAY, day, ev, place, route, stateWith, stay, transport } from './helpers.ts';

// DAY is the first night of the trip's only stay: no stay holds the night before, so the day
// is reached from outside the plan (the flight in). p1 and p2 are about 1.1 km apart; the
// hotel is another 1.1 km south of p1; `lost` is not on the map.
const P = { hotel: place('hotel', 35, 139), p1: place('p1', 35.01, 139), p2: place('p2', 35.02, 139), lost: place('lost') };
const TOMORROW = '2030-05-03';
const FLIGHT = transport({ title: 'Flight in', start: 540, end: 660 });
const TAXI = transport({ title: 'Taxi' });

/** The arrival day with the given events, and `outbound` saved on the day. */
function arrival(events: Parameters<typeof stateWith>[0], outbound?: typeof FLIGHT): TripState {
  const s = stateWith(events, Object.values(P));
  s.stays.h = stay('h', { placeId: 'hotel', checkIn: DAY, nights: 2 });
  if (outbound) s.days[DAY] = day({ outbound });
  return s;
}

/** The change as dispatch makes it: the ops, the kept routes they leave behind, then the moves. */
function run(s: TripState, ...ops: Op[]): TripState {
  const changed = ops.reduce(applyOp, s);
  const next = leftBehind(s, changed)
    .map(({ owner }): Op => (owner.kind === 'event' ? { t: 'event.patch', id: owner.id, patch: { inbound: null } } : { t: 'day.patch', date: owner.date, patch: { outbound: null } }))
    .reduce(applyOp, changed);
  return arrivalMoves(s, next).reduce(applyOp, next);
}

/** The way in to the day as the plan shows it, by its title. */
const wayIn = (s: TripState): string | undefined => {
  const end = buildDay(s, DAY).ends.arrive!;
  return (end.owner.kind === 'event' ? s.events[end.owner.id]!.inbound : s.days[DAY]?.outbound)?.title;
};

const put = (id: string, placeId: string | null, over: Parameters<typeof ev>[1] = {}): Op => ({ t: 'event.put', event: ev(id, { pos: 'b', start: 720, end: 780, placeId, ...over }) });

describe('arrivalMoves', () => {
  it('starts from sound plans', () => {
    expect(validateState(arrival([], FLIGHT))).toEqual([]);
    expect(validateState(arrival([ev('a', { placeId: 'p1', inbound: FLIGHT })], TAXI))).toEqual([]);
    expect(buildDay(arrival([], FLIGHT), DAY).ends.arrive).toEqual({ owner: { kind: 'day', date: DAY }, name: 'h' });
  });

  describe('when the day gains its first stop', () => {
    it("moves the way in from the day to that stop, so it is not taken for the way from the stop to the night's stay", () => {
      const s = run(arrival([], FLIGHT), put('a', 'p1'));
      expect(s.events.a!.inbound).toEqual(FLIGHT);
      expect(s.days[DAY]).toBeUndefined();
      expect(wayIn(s)).toBe('Flight in');
    });

    it('also when an event already there is put on the map', () => {
      const s = run(arrival([ev('a', { pos: 'b', placeId: 'lost' })], FLIGHT), { t: 'event.patch', id: 'a', patch: { placeId: 'p1' } });
      expect(s.events.a!.inbound).toEqual(FLIGHT);
      expect(s.days[DAY]).toBeUndefined();
    });

    it('moves nothing when the stop has transport of its own, or the change saves transport on the day', () => {
      const own = run(arrival([], FLIGHT), put('a', 'p1', { inbound: TAXI }));
      expect(own.events.a!.inbound).toEqual(TAXI);
      expect(own.days[DAY]!.outbound).toEqual(FLIGHT);
      const saved = run(arrival([], FLIGHT), put('a', 'p1'), { t: 'day.patch', date: DAY, patch: { outbound: TAXI } });
      expect(saved.events.a!.inbound).toBeUndefined();
      expect(saved.days[DAY]!.outbound).toEqual(TAXI);
    });

    it('moves nothing on a day that is not reached from outside the plan, or with nothing saved', () => {
      const s = arrival([], TAXI);
      s.stays.h = { ...s.stays.h!, checkIn: '2030-05-01', nights: 3 };
      expect(arrivalMoves(s, [put('a', 'p1')].reduce(applyOp, s))).toEqual([]);
      expect(arrivalMoves(arrival([]), [put('a', 'p1')].reduce(applyOp, arrival([])))).toEqual([]);
    });
  });

  describe('when the day loses its last stop', () => {
    const one = () => arrival([ev('a', { pos: 'b', start: 720, end: 780, placeId: 'p1', inbound: FLIGHT })], TAXI);

    it("brings the way in back to the day; the way from that stop to the night's stay goes with the stop", () => {
      const s = run(one(), { t: 'event.delete', id: 'a' });
      expect(s.days[DAY]!.outbound).toEqual(FLIGHT);
      expect(wayIn(s)).toBe('Flight in');
    });

    it('takes it off the stop when the stop is moved to another day, or off the map', () => {
      const moved = run(one(), { t: 'event.patch', id: 'a', patch: { date: TOMORROW } });
      expect(moved.events.a!.inbound).toBeUndefined();
      expect(moved.days[DAY]!.outbound).toEqual(FLIGHT);
      const lost = run(one(), { t: 'event.patch', id: 'a', patch: { placeId: 'lost' } });
      expect(lost.events.a!.inbound).toBeUndefined();
      expect(lost.days[DAY]!.outbound).toEqual(FLIGHT);
    });

    it("and off a backup that took a deleted stop's place without being on the map", () => {
      const s = one();
      s.events.ab = ev('ab', { pos: 'c', backupOf: 'a', placeId: 'lost' });
      const after = run(s, { t: 'event.delete', id: 'a' });
      expect(after.events.ab).toMatchObject({ backupOf: null });
      expect(after.events.ab!.inbound).toBeUndefined();
      expect(after.days[DAY]!.outbound).toEqual(FLIGHT);
    });

    it("with no way in saved, the way from the stop to the night's stay still goes, and a kept route there is listed as taken", () => {
      const typed = run(arrival([ev('a', { pos: 'b', placeId: 'p1' })], TAXI), { t: 'event.delete', id: 'a' });
      expect(typed.days[DAY]).toBeUndefined();
      const found = arrival([ev('a', { pos: 'b', start: 720, end: 780, placeId: 'p1', inbound: FLIGHT })], transport({ route: route(P.p1 as Place, P.hotel as Place) }));
      expect(buildDay(found, DAY).hops.map((h) => h.fits)).toEqual([true]);
      const changed = applyOp(found, { t: 'event.delete', id: 'a' });
      expect(leftBehind(found, changed).map((l) => l.name)).toEqual(['h']);
      expect(run(found, { t: 'event.delete', id: 'a' }).days[DAY]!.outbound).toEqual(FLIGHT);
    });

    it('leaves transport the change itself saves on the day', () => {
      const s = run(one(), { t: 'event.delete', id: 'a' }, { t: 'day.patch', date: DAY, patch: { outbound: transport({ title: 'Bus' }) } });
      expect(s.days[DAY]!.outbound!.title).toBe('Bus');
    });

    it('moves nothing while another stop is still first', () => {
      const s = one();
      s.events.b = ev('b', { pos: 'c', placeId: 'p2' });
      const after = run(s, { t: 'event.delete', id: 'b' });
      expect(after.events.a!.inbound).toEqual(FLIGHT);
      expect(after.days[DAY]!.outbound).toEqual(TAXI);
    });
  });

  it('moves nothing when no event or place changed', () => {
    const s = arrival([ev('a', { placeId: 'p1', inbound: FLIGHT })], TAXI);
    expect(arrivalMoves(s, applyOp(s, { t: 'day.patch', date: DAY, patch: { notes: 'Early start' } }))).toEqual([]);
    expect(arrivalMoves(s, s)).toEqual([]);
  });
});
