import { describe, expect, it } from 'vitest';
import { buildDay, ownerKey } from '../src/day.ts';
import { leftBehind, misfits } from '../src/kept.ts';
import type { LeftBehind } from '../src/kept.ts';
import { applyOp } from '../src/ops.ts';
import type { Op } from '../src/ops.ts';
import { NO_BOOKING } from '../src/types.ts';
import type { Place, Transport, TripState } from '../src/types.ts';
import { validateState } from '../src/validate.ts';
import { DAY, day, ev, place, route, stateWith, stay, transport } from './helpers.ts';

// p1 to p2 is about 1.1 km; the hotel is another 1.1 km south of p1; `corner` is about 220 m
// north of p1; `far` and `inn` are a city away; `lost` is not on the map.
const P = {
  hotel: place('hotel', 35, 139),
  p1: place('p1', 35.01, 139),
  p2: place('p2', 35.02, 139),
  corner: place('corner', 35.012, 139),
  far: place('far', 36, 140),
  inn: place('inn', 36.001, 140),
  lost: place('lost'),
};
const YESTERDAY = '2030-05-01';
const TOMORROW = '2030-05-03';

/** A route found for the stretch from one place to another, and kept. */
const kept = (from: Place, to: Place, date = DAY): Transport => transport({ route: route(from, to, date) });

/**
 * The hotel both nights; a at p1 10:00–11:00, then b at p2 13:00–14:00. Every stretch has a
 * kept route: the hotel to a (on a), a to b (on b), and b back to the hotel (on the day).
 */
function plan(): TripState {
  const s = stateWith(
    [
      ev('a', { pos: 'b', start: 600, end: 660, placeId: 'p1', inbound: kept(P.hotel, P.p1) }),
      ev('b', { pos: 'c', start: 780, end: 840, placeId: 'p2', inbound: kept(P.p1, P.p2) }),
    ],
    Object.values(P),
  );
  s.stays.h = stay('h', { placeId: 'hotel', checkIn: YESTERDAY, nights: 2 });
  s.days[DAY] = day({ outbound: kept(P.p2, P.hotel) });
  return s;
}

/**
 * No stays and no times: a at p1, b at p2, c at far, in that order. The stretches a to b and
 * b to c have kept routes; a, the first stop, has no stretch to it.
 */
function line(): TripState {
  return stateWith(
    [
      ev('a', { pos: 'b', placeId: 'p1' }),
      ev('b', { pos: 'c', placeId: 'p2', inbound: kept(P.p1, P.p2) }),
      ev('c', { pos: 'd', placeId: 'far', inbound: kept(P.p2, P.far) }),
    ],
    Object.values(P),
  );
}

const after = (s: TripState, ops: Op[]): TripState => ops.reduce(applyOp, s);
/** Who loses a kept route to the change, and the name of the stop (or stay) it led to. */
const said = (list: LeftBehind[]): string[] => list.map((l) => `${ownerKey(l.owner)} → ${l.name}`);
const gone = (s: TripState, ...ops: Op[]): string[] => said(leftBehind(s, after(s, ops)));

const toA = 'event:a → p1';
const toB = 'event:b → p2';
const home = `day:${DAY} → h`;

describe('the plans these tests start from', () => {
  it('are sound, and every kept route fits', () => {
    for (const s of [plan(), line()]) {
      expect(validateState(s)).toEqual([]);
      expect(buildDay(s, DAY).hops.every((h) => h.transport !== null && h.fits)).toBe(true);
    }
    expect(buildDay(plan(), DAY).hops.map((h) => ownerKey(h.owner))).toEqual(['event:a', 'event:b', `day:${DAY}`]);
  });
});

describe('leftBehind', () => {
  it('finds nothing when nothing changed', () => {
    const s = plan();
    expect(leftBehind(s, s)).toEqual([]);
    expect(leftBehind(s, plan())).toEqual([]);
  });

  it('says who held the route and the name of the stop it led to', () => {
    const s = plan();
    expect(leftBehind(s, after(s, [{ t: 'event.patch', id: 'b', patch: { start: 800 } }]))).toEqual([{ owner: { kind: 'event', id: 'b' }, name: 'p2' }]);
    // The stretch to the night's stay leads to the stay, by its name.
    expect(leftBehind(s, after(s, [{ t: 'event.patch', id: 'b', patch: { end: 900 } }]))).toEqual([{ owner: { kind: 'day', date: DAY }, name: 'h' }]);
  });

  describe('the stop a route is for', () => {
    it('takes the route to a stop whose start changes', () => {
      expect(gone(plan(), { t: 'event.patch', id: 'b', patch: { start: 800 } })).toEqual([toB]);
      expect(gone(plan(), { t: 'event.patch', id: 'a', patch: { start: 590 } })).toEqual([toA]);
    });

    it('takes the route to a stop that is given a time, or loses the one it had', () => {
      // In one list with no parts, so the time does not move it to another part of the day.
      const untimed = line();
      untimed.trip.usesParts = false;
      expect(gone(untimed, { t: 'event.patch', id: 'b', patch: { start: 720 } })).toEqual(['event:b → p2']);
      // With parts, a time can move it in the day's order too: b now comes first, at midday.
      expect(gone(line(), { t: 'event.patch', id: 'b', patch: { start: 720 } })).toEqual(['event:b → p2', 'event:c → far']);
      expect(gone(plan(), { t: 'event.patch', id: 'b', patch: { start: null, end: null, partId: 'afternoon' } })).toEqual([toB, home]);
    });

    it('keeps it when only the end, the length, the notes, the cost or the title change', () => {
      const s = plan();
      for (const patch of [
        { end: 700 },
        { notes: 'Bring cash' },
        { cost: { amount: 1200, currency: 'JPY', perPerson: true } },
        { title: 'Garden' },
        { url: 'https://example.com' },
        { flexible: true },
      ]) {
        expect(gone(s, { t: 'event.patch', id: 'a', patch })).toEqual([]);
      }
      // The last stop's end is when the way back to the stay leaves, so that one goes; the
      // route to the last stop itself stays.
      expect(gone(s, { t: 'event.patch', id: 'b', patch: { end: 900 } })).toEqual([home]);
    });

    it('takes the route to a stop moved to another place', () => {
      // The way back to the stay now leaves from somewhere else too.
      expect(gone(plan(), { t: 'event.patch', id: 'b', patch: { placeId: 'corner' } })).toEqual([toB, home]);
      expect(gone(plan(), { t: 'event.patch', id: 'a', patch: { placeId: 'corner' } })).toEqual([toA, toB]);
    });

    it('takes the route to a stop moved off the map, where no stretch leads to it', () => {
      expect(gone(plan(), { t: 'event.patch', id: 'b', patch: { placeId: 'lost' } })).toEqual([toB, home]);
      expect(gone(plan(), { t: 'event.patch', id: 'b', patch: { placeId: null } })).toEqual([toB, home]);
    });

    it('takes the route to a stop moved to another day', () => {
      const s = plan();
      const moved = after(s, [{ t: 'event.patch', id: 'b', patch: { date: TOMORROW } }]);
      // It is still held, by an event on another day, but it is not the way there.
      expect(moved.events.b?.inbound).toEqual(s.events.b?.inbound);
      expect(said(leftBehind(s, moved))).toEqual([toB, home]);
    });

    it('takes the routes that a new order in the day breaks', () => {
      // c before b: the line is now a, c, b.
      expect(gone(line(), { t: 'event.patch', id: 'c', patch: { pos: 'bm' } })).toEqual(['event:b → p2', 'event:c → far']);
      // a to the end: b is now the first stop, with no stretch to it; b to c is as it was.
      expect(gone(line(), { t: 'event.patch', id: 'a', patch: { pos: 'e' } })).toEqual(['event:b → p2']);
    });
  });

  describe('the stop before', () => {
    it('takes the route to a stop when a stop is put in before it', () => {
      expect(gone(plan(), { t: 'event.put', event: ev('x', { pos: 'bm', start: 690, end: 720, placeId: 'corner' }) })).toEqual([toB]);
    });

    it('keeps it when the stop before only ends at another time', () => {
      // The route was found to get there for the start, whenever the stop before is over.
      expect(gone(plan(), { t: 'event.patch', id: 'a', patch: { end: 720 } })).toEqual([]);
    });

    it('keeps it when an event with no place on the map comes in between', () => {
      expect(gone(plan(), { t: 'event.put', event: ev('x', { pos: 'bm', start: 690, end: 720 }) })).toEqual([]);
      expect(gone(plan(), { t: 'event.put', event: ev('x', { pos: 'bm', partId: 'midday', placeId: 'lost' }) })).toEqual([]);
    });

    it('takes the route to a stop when the stop before is deleted', () => {
      // It now comes from the morning's stay.
      expect(gone(plan(), { t: 'event.delete', id: 'a' })).toEqual([toB]);
      // With no stay to wake up in, the next stop is the first and has no stretch to it.
      expect(gone(line(), { t: 'event.delete', id: 'a' })).toEqual(['event:b → p2']);
      // The way back to the stay, when the last stop goes.
      expect(gone(plan(), { t: 'event.delete', id: 'b' })).toEqual([home]);
    });

    it('lets the route of a deleted stop go with it, without listing it', () => {
      const s = plan();
      const without = after(s, [{ t: 'event.delete', id: 'a' }]);
      expect(without.events.a).toBeUndefined();
      expect(said(leftBehind(s, without))).not.toContain(toA);
    });
  });

  describe('places and stays', () => {
    it('takes the routes to and from a place whose pin moves', () => {
      expect(gone(plan(), { t: 'place.patch', id: 'p2', patch: { lat: 35.03 } })).toEqual([toB, home]);
      expect(gone(plan(), { t: 'place.patch', id: 'p1', patch: { lng: 139.01 } })).toEqual([toA, toB]);
      expect(gone(plan(), { t: 'place.patch', id: 'hotel', patch: { lat: 34.99 } })).toEqual([toA, home]);
    });

    it('keeps them when a pin moves by a few metres, or only its name or notes change', () => {
      expect(gone(plan(), { t: 'place.patch', id: 'p2', patch: { lat: 35.0202 } })).toEqual([]);
      expect(gone(plan(), { t: 'place.patch', id: 'p2', patch: { name: 'Garden', notes: 'Free on Sundays' } })).toEqual([]);
    });

    it('takes the routes at a place taken off the map', () => {
      expect(gone(plan(), { t: 'place.delete', id: 'p2' })).toEqual([toB, home]);
    });

    it("takes the route to the night's stay when the stay moves", () => {
      // One stay the night before and another the night of the day, at the same hotel.
      const s = plan();
      delete s.stays.h;
      s.stays.h1 = stay('h1', { placeId: 'hotel', checkIn: YESTERDAY, nights: 1 });
      s.stays.h2 = stay('h2', { placeId: 'hotel', checkIn: DAY, nights: 1 });
      expect(gone(s, { t: 'stay.patch', id: 'h2', patch: { placeId: 'inn' } })).toEqual([`day:${DAY} → h2`]);
      // No stay that night any more: the stretch is gone.
      expect(gone(s, { t: 'stay.patch', id: 'h2', patch: { checkIn: TOMORROW } })).toEqual([`day:${DAY} → h2`]);
      expect(gone(s, { t: 'stay.delete', id: 'h2' })).toEqual([`day:${DAY} → h2`]);
      // The morning's stay is where the first stretch leaves from.
      expect(gone(s, { t: 'stay.patch', id: 'h1', patch: { placeId: 'inn' } })).toEqual([toA]);
      // Its name is only a name.
      expect(gone(s, { t: 'stay.patch', id: 'h2', patch: { name: 'Hotel Bay' } })).toEqual([]);
    });

    it("takes the route to the night's stay when an event with no place comes after the last stop", () => {
      // The route home was picked to leave when the last stop is over. With something to do
      // after it, the plan no longer says when the way home starts (its leaveAt is null), so
      // the route is found again for the plan as it stands.
      expect(gone(plan(), { t: 'event.put', event: ev('dinner', { pos: 'd', start: 1080, end: 1170 }) })).toEqual([home]);
    });
  });

  describe('what is never taken', () => {
    it('keeps transport typed by hand', () => {
      const s = plan();
      s.events.b = { ...s.events.b!, inbound: transport({ title: 'Taxi', start: 760, end: 775 }) };
      s.days[DAY] = day({ outbound: transport({ title: 'Walk' }) });
      expect(gone(s, { t: 'event.patch', id: 'b', patch: { start: 800, placeId: 'corner' } })).toEqual([]);
      expect(gone(s, { t: 'event.patch', id: 'b', patch: { date: TOMORROW } })).toEqual([]);
    });

    it('keeps a route with a booking, whatever its state', () => {
      const s = plan();
      s.events.a = { ...s.events.a!, inbound: { ...s.events.a!.inbound!, booking: { ...NO_BOOKING, status: 'opens', dueAt: '2030-04-01T00:00:00Z' } } };
      s.events.b = { ...s.events.b!, inbound: { ...s.events.b!.inbound!, booking: { ...NO_BOOKING, status: 'booked', ref: 'X1' } } };
      s.days[DAY] = { ...s.days[DAY]!, outbound: { ...s.days[DAY]!.outbound!, booking: { ...NO_BOOKING, status: 'needed', dueAt: '2030-04-20T00:00:00Z' } } };
      expect(gone(s, { t: 'event.patch', id: 'b', patch: { start: 800, end: 900, placeId: 'corner' } })).toEqual([]);
      expect(gone(s, { t: 'place.patch', id: 'hotel', patch: { lat: 34.99 } })).toEqual([]);
    });

    it('keeps a route with a cost or notes typed on it', () => {
      const s = plan();
      s.events.b = { ...s.events.b!, inbound: { ...s.events.b!.inbound!, notes: 'Exit B3, front car' } };
      s.days[DAY] = { ...s.days[DAY]!, outbound: { ...s.days[DAY]!.outbound!, cost: { amount: 1200, currency: 'JPY', perPerson: true } } };
      expect(gone(s, { t: 'event.patch', id: 'b', patch: { start: 800, end: 900 } })).toEqual([]);
      // Notes of nothing but spaces are no notes.
      s.events.b = { ...s.events.b!, inbound: { ...s.events.b!.inbound!, notes: ' \n ' } };
      expect(gone(s, { t: 'event.patch', id: 'b', patch: { start: 800 } })).toEqual([toB]);
    });

    it('keeps a route that the same change saves or edits', () => {
      const s = plan();
      const fresh = kept(P.p1, P.corner);
      // Moved, with a new route found for it in the same step.
      expect(gone(s, { t: 'event.patch', id: 'b', patch: { placeId: 'corner' } }, { t: 'event.patch', id: 'b', patch: { inbound: fresh } })).toEqual([home]);
      // Its time changed and its route edited in the same step.
      expect(gone(s, { t: 'event.patch', id: 'b', patch: { start: 800, inbound: { ...s.events.b!.inbound!, notes: 'Front car' } } })).toEqual([]);
      // A route kept by this change for a stretch that does not fit it is the person's choice.
      expect(gone(s, { t: 'event.patch', id: 'b', patch: { inbound: kept(P.far, P.inn) } })).toEqual([]);
      expect(gone(s, { t: 'day.patch', date: DAY, patch: { outbound: kept(P.far, P.inn) } })).toEqual([]);
    });

    it('leaves alone a route that already did not fit', () => {
      const s = plan();
      // Found between other spots, and for another day.
      s.events.b = { ...s.events.b!, inbound: kept(P.p1, P.far) };
      s.days[DAY] = day({ outbound: kept(P.p2, P.hotel, TOMORROW) });
      expect(buildDay(s, DAY).hops.map((h) => h.fits)).toEqual([true, false, false]);
      expect(gone(s, { t: 'event.patch', id: 'b', patch: { start: 800, end: 900 } })).toEqual([]);
      // Nor one with no stretch to be for: the first stop of a day that wakes up nowhere.
      const loose = line();
      loose.events.a = { ...loose.events.a!, inbound: kept(P.hotel, P.p1) };
      expect(gone(loose, { t: 'event.patch', id: 'a', patch: { start: 600 } })).toEqual([]);
    });

    it('only looks at the routes the change touched, on any day', () => {
      const s = plan();
      // Tomorrow wakes up at the hotel too.
      s.events.t = ev('t', { date: TOMORROW, pos: 'b', start: 600, placeId: 'far', inbound: kept(P.hotel, P.far, TOMORROW) });
      expect(gone(s, { t: 'event.patch', id: 'b', patch: { start: 800 } })).toEqual([toB]);
      expect(gone(s, { t: 'event.patch', id: 't', patch: { start: 660 } })).toEqual(['event:t → far']);
      expect(gone(s, { t: 'event.put', event: ev('x', { date: TOMORROW, pos: 'c', placeId: 'inn' }) })).toEqual([]);
    });
  });

  it('knows a route saved with its fields in another order, as in a file tidied outside the app', () => {
    const s = plan();
    const reversed = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).reverse()) as T;
    s.events.b = { ...s.events.b!, inbound: reversed({ ...s.events.b!.inbound!, route: reversed(s.events.b!.inbound!.route!) }) };
    // The change writes the route out again in the app's own order.
    const moved = after(s, [{ t: 'event.patch', id: 'b', patch: { start: 800 } }]);
    expect(JSON.stringify(moved.events.b!.inbound)).not.toBe(JSON.stringify(s.events.b!.inbound));
    expect(said(leftBehind(s, moved))).toEqual([toB]);
  });

  it('names a stop whose place has no name as the plan does: by its words, else its category, else "Untitled"', () => {
    const s = plan();
    s.places.p2 = { ...P.p2, name: '' };
    s.events.b = { ...s.events.b!, title: '' };
    expect(gone(s, { t: 'event.patch', id: 'b', patch: { start: 800 } })).toEqual(['event:b → Activity']);
    s.events.b = { ...s.events.b!, categoryId: null };
    expect(gone(s, { t: 'event.patch', id: 'b', patch: { start: 800 } })).toEqual(['event:b → Untitled']);
    s.events.b = { ...s.events.b!, title: 'Lunch' };
    expect(gone(s, { t: 'event.patch', id: 'b', patch: { start: 800 } })).toEqual(['event:b → Lunch']);
    // A stay with no name, at a place with none, as its panel calls it.
    s.stays.h = { ...s.stays.h!, name: '' };
    s.places.hotel = { ...P.hotel, name: '' };
    expect(gone(s, { t: 'event.patch', id: 'b', patch: { end: 900 } })).toEqual([`day:${DAY} → Untitled stay`]);
  });

  describe('backups', () => {
    /** The plan, with a backup for b that has no time of its own. */
    const withBackup = (over: Parameters<typeof ev>[1] = {}): TripState => {
      const s = plan();
      s.events.bb = ev('bb', { pos: 'd', backupOf: 'b', placeId: 'p2', ...over });
      return s;
    };

    it('follows the route when a backup at the same place is used instead', () => {
      const s = withBackup();
      const swapped = after(s, [{ t: 'event.promote', id: 'bb' }]);
      // The route goes with the slot, and the backup takes the slot's time.
      expect(swapped.events.bb).toMatchObject({ backupOf: null, start: 780, end: 840, inbound: s.events.b!.inbound });
      expect(swapped.events.b!.inbound).toBeUndefined();
      expect(said(leftBehind(s, swapped))).toEqual([]);
    });

    it('takes the route when the backup used instead is somewhere else, or has a time of its own', () => {
      expect(gone(withBackup({ placeId: 'corner' }), { t: 'event.promote', id: 'bb' })).toEqual(['event:bb → p2', home]);
      expect(gone(withBackup({ start: 800, end: 860 }), { t: 'event.promote', id: 'bb' })).toEqual(['event:bb → p2', home]);
    });

    it("follows the route when a deleted stop's backup takes its place", () => {
      const s = withBackup();
      const replaced = after(s, [{ t: 'event.delete', id: 'b' }]);
      expect(replaced.events.bb).toMatchObject({ backupOf: null, start: 780, inbound: s.events.b!.inbound });
      expect(said(leftBehind(s, replaced))).toEqual([]);
      expect(gone(withBackup({ placeId: 'corner' }), { t: 'event.delete', id: 'b' })).toEqual(['event:bb → p2', home]);
    });

    it('lets the route go, unlisted, when its stop is made a backup', () => {
      // A backup is off the line and holds no transport; the line now ends at a.
      expect(gone(plan(), { t: 'event.patch', id: 'b', patch: { backupOf: 'a' } })).toEqual([home]);
    });
  });
});

describe('misfits', () => {
  const b = { kind: 'event', id: 'b' } as const;
  /** The plan with b's route taken away, then `ops`, then b's route brought back as it was. */
  const broughtBack = (...ops: Op[]): [TripState, TripState] => {
    const s = plan();
    const now = after(s, [{ t: 'event.patch', id: 'b', patch: { inbound: null } }, ...ops]);
    return [now, after(now, [{ t: 'event.patch', id: 'b', patch: { inbound: s.events.b!.inbound } }])];
  };

  it('finds a kept route brought back where it no longer fits', () => {
    // b went to another day meanwhile: a route found for today does not run there.
    expect(misfits(...broughtBack({ t: 'event.patch', id: 'b', patch: { date: TOMORROW } }))).toEqual([b]);
    // Or to another place.
    expect(misfits(...broughtBack({ t: 'event.patch', id: 'b', patch: { placeId: 'far' } }))).toEqual([b]);
    // Or off the map, where no stretch leads to it.
    expect(misfits(...broughtBack({ t: 'event.patch', id: 'b', patch: { placeId: 'lost' } }))).toEqual([b]);
  });

  it('finds nothing when the route brought back fits', () => {
    expect(misfits(...broughtBack())).toEqual([]);
    expect(misfits(...broughtBack({ t: 'event.patch', id: 'b', patch: { notes: 'Bring cash' } }))).toEqual([]);
  });

  it('leaves alone what was there already, transport typed by hand, and a route with something typed on it', () => {
    const s = plan();
    const moved = after(s, [{ t: 'event.patch', id: 'b', patch: { date: TOMORROW } }]);
    expect(misfits(moved, moved)).toEqual([]);
    for (const inbound of [transport({ title: 'Taxi' }), { ...s.events.b!.inbound!, notes: 'Front car' }, { ...s.events.b!.inbound!, booking: { ...NO_BOOKING, status: 'booked' as const } }]) {
      const none = after(moved, [{ t: 'event.patch', id: 'b', patch: { inbound: null } }]);
      expect(misfits(none, after(none, [{ t: 'event.patch', id: 'b', patch: { inbound } }]))).toEqual([]);
    }
  });

  it("finds the way to the night's stay brought back after the last stop has moved", () => {
    const s = plan();
    const now = after(s, [{ t: 'day.patch', date: DAY, patch: { outbound: null } }, { t: 'event.patch', id: 'b', patch: { placeId: 'corner' } }]);
    expect(misfits(now, after(now, [{ t: 'day.patch', date: DAY, patch: { outbound: s.days[DAY]!.outbound } }]))).toEqual([{ kind: 'day', date: DAY }]);
  });
});
