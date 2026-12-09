import { describe, expect, it } from 'vitest';
import { arriveTransport } from '../src/arrive.ts';
import { buildDay, ownerKey } from '../src/day.ts';
import { NO_BOOKING } from '../src/types.ts';
import type { DateStr, DayPart, DayV3, Place, Stay, Transport, TripEventV3, TripStateV3 } from '../src/types.ts';
import { validateState } from '../src/validate.ts';
import { DAY, emptyState, ev, place, route, stay, transport } from './helpers.ts';

// The shared helpers build the current model; a version-3 event or day is one of those with
// `onward` in place of `inbound` or `outbound`.

const TOMORROW = '2030-05-03';
const YESTERDAY = '2030-05-01';

/** A version-3 event. */
function ev3(id: string, over: Partial<TripEventV3> = {}): TripEventV3 {
  return { ...ev(id), ...over };
}

/** A version-3 day entry, with nothing said unless `over` says it. */
function day3(over: Partial<DayV3> = {}, date: DateStr = DAY): DayV3 {
  return { date, label: '', notes: '', ...over };
}

// p1 to p5 are on the map, a little apart; `hotel` too; `lost` is not on the map yet.
const P = {
  hotel: place('hotel', 35, 139),
  p1: place('p1', 35.01, 139),
  p2: place('p2', 35.02, 139),
  p3: place('p3', 35.03, 139),
  p4: place('p4', 35.04, 139),
  p5: place('p5', 35.05, 139),
  lost: place('lost'),
};

function v3(events: TripEventV3[], days: DayV3[] = [], stays: Stay[] = [], places: Place[] = Object.values(P)): TripStateV3 {
  return {
    ...emptyState(),
    days: Object.fromEntries(days.map((d) => [d.date, d])),
    events: Object.fromEntries(events.map((e) => [e.id, e])),
    places: Object.fromEntries(places.map((p) => [p.id, p])),
    stays: Object.fromEntries(stays.map((s) => [s.id, s])),
  };
}

/** Transport with a title, as tidyTransport writes it. */
const by = (title: string, over: Partial<Transport> = {}): Transport => transport({ title, ...over });

/** The title of the transport each event now holds, for those that hold one. */
function inbound(state: ReturnType<typeof arriveTransport>): Record<string, string> {
  return Object.fromEntries(Object.values(state.events).flatMap((e) => (e.inbound ? [[e.id, e.inbound.title]] : [])));
}

/** The title of the transport each day now holds, for those that hold one. */
function outbound(state: ReturnType<typeof arriveTransport>): Record<string, string> {
  return Object.fromEntries(Object.values(state.days).flatMap((d) => (d.outbound ? [[d.date, d.outbound.title]] : [])));
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

describe('arriveTransport: each transport moves one stop along', () => {
  it("gives the day's to the first stop, each stop's to the next, and the last stop's to the day", () => {
    const state = arriveTransport(
      v3(
        [
          ev3('a', { pos: 'b', placeId: 'p1', onward: by('Bus') }),
          ev3('b', { pos: 'c', placeId: 'p2', onward: by('Train') }),
          ev3('c', { pos: 'd', placeId: 'p3', onward: by('Taxi') }),
        ],
        [day3({ onward: by('Walk') })],
      ),
    );
    expect(inbound(state)).toEqual({ a: 'Walk', b: 'Bus', c: 'Train' });
    expect(outbound(state)).toEqual({ [DAY]: 'Taxi' });
    // A day entry made for it says nothing else.
    expect(state.days[DAY]).toEqual({ date: DAY, label: '', notes: '', outbound: by('Taxi') });
    expect(JSON.stringify(state)).not.toContain('onward');
  });

  it('skips events with no place on the map between two stops: the stretch runs past them', () => {
    const state = arriveTransport(
      v3([
        ev3('a', { pos: 'b', placeId: 'p1', onward: by('Bus') }),
        ev3('nowhere', { pos: 'c' }),
        ev3('unpinned', { pos: 'd', placeId: 'lost' }),
        ev3('gone', { pos: 'e', placeId: 'no-such-place' }),
        ev3('b', { pos: 'f', placeId: 'p2' }),
      ]),
    );
    expect(inbound(state)).toEqual({ b: 'Bus' });
    expect(outbound(state)).toEqual({});
  });

  it('leaves transport saved on an event with no place on the map with that event', () => {
    const state = arriveTransport(
      v3([
        ev3('bags', { pos: 'b', onward: by('Bags') }),
        ev3('a', { pos: 'c', placeId: 'p1', onward: by('Bus') }),
        ev3('unpinned', { pos: 'd', placeId: 'lost', onward: by('Ferry') }),
        ev3('b', { pos: 'e', placeId: 'p2' }),
      ]),
    );
    expect(inbound(state)).toEqual({ bags: 'Bags', unpinned: 'Ferry', b: 'Bus' });
    expect(outbound(state)).toEqual({});
  });

  it("keeps the day's with the day on a day with no stops", () => {
    const state = arriveTransport(
      v3(
        [ev3('x', { pos: 'b', onward: by('Bags') }), ev3('unpinned', { pos: 'c', placeId: 'lost' })],
        [day3({ label: 'Travel day', onward: by('Flight') })],
      ),
    );
    expect(state.days[DAY]).toEqual({ date: DAY, label: 'Travel day', notes: '', outbound: by('Flight') });
    expect(inbound(state)).toEqual({ x: 'Bags' });
  });

  it('does not count a backup as a stop, but counts an orphan as the day shows it', () => {
    const state = arriveTransport(
      v3([
        ev3('a', { pos: 'b', placeId: 'p1', onward: by('Bus') }),
        ev3('alt', { pos: 'c', backupOf: 'a', placeId: 'p3' }),
        // Its main is gone, so it is an ordinary event and a stop.
        ev3('orphan', { pos: 'd', backupOf: 'missing', placeId: 'p4', onward: by('Tram') }),
        ev3('b', { pos: 'e', placeId: 'p2' }),
      ]),
    );
    expect(inbound(state)).toEqual({ orphan: 'Bus', b: 'Tram' });
    expect(state.events.alt).not.toHaveProperty('inbound');
  });

  // A backup never holds transport (ops.ts takes it off, validate.ts refuses it), and a
  // well-formed version-3 trip never had any there. One that does lets it go.
  it("lets go of transport on a backup, which holds none in this model either", () => {
    const state = arriveTransport(
      v3([
        ev3('a', { pos: 'b', placeId: 'p1' }),
        ev3('alt', { pos: 'c', backupOf: 'a', placeId: 'p3', onward: by('Stray taxi') }),
        ev3('b', { pos: 'd', placeId: 'p2' }),
      ]),
    );
    expect(JSON.stringify(state)).not.toContain('Stray taxi');
    expect(state.events.alt).not.toHaveProperty('inbound');
    expect(state.events.alt).not.toHaveProperty('onward');
  });

  it('takes the stops in the order the day shows them: by part, fixed times by the clock', () => {
    const state = arriveTransport(
      v3(
        [
          // By order key 'ten' comes first; the clock puts 'nine' ahead of it.
          ev3('ten', { pos: 'b', start: 600, placeId: 'p1', onward: by('After ten') }),
          ev3('nine', { pos: 'c', start: 540, placeId: 'p2', onward: by('After nine') }),
          // First by order key, but in the evening.
          ev3('eve', { pos: 'a', partId: 'evening', placeId: 'p3', onward: by('After eve') }),
          // "Any time" comes last.
          ev3('any', { pos: 'd', placeId: 'p4', onward: by('After any') }),
        ],
        [day3({ onward: by('Morning') })],
      ),
    );
    expect(inbound(state)).toEqual({ nine: 'Morning', ten: 'After nine', eve: 'After ten', any: 'After eve' });
    expect(outbound(state)).toEqual({ [DAY]: 'After any' });
  });

  it("follows the trip's parts: without them, the order key decides", () => {
    const events = [ev3('x', { pos: 'b', partId: 'evening', placeId: 'p1', onward: by('After x') }), ev3('y', { pos: 'c', partId: 'morning', placeId: 'p2', onward: by('After y') })];
    const withParts = arriveTransport(v3(events));
    expect(inbound(withParts)).toEqual({ x: 'After y' });
    expect(outbound(withParts)).toEqual({ [DAY]: 'After x' });
    const plain = v3(events);
    plain.trip.usesParts = false;
    const withoutParts = arriveTransport(plain);
    expect(inbound(withoutParts)).toEqual({ y: 'After x' });
    expect(outbound(withoutParts)).toEqual({ [DAY]: 'After y' });
  });

  it('moves each day on its own', () => {
    const state = arriveTransport(
      v3(
        [
          ev3('a', { pos: 'b', placeId: 'p1', onward: by('Bus') }),
          ev3('b', { pos: 'c', placeId: 'p2', onward: by('Home tonight') }),
          ev3('c', { date: TOMORROW, pos: 'b', placeId: 'p3', onward: by('Tram') }),
          ev3('d', { date: TOMORROW, pos: 'c', placeId: 'p4' }),
          ev3('e', { date: '2030-05-04', pos: 'b', placeId: 'p5' }),
        ],
        [day3({ onward: by('Taxi today') }), day3({ onward: by('Taxi tomorrow') }, TOMORROW), day3({ onward: by('Ferry') }, '2030-05-05')],
      ),
    );
    // The last stop of one day does not hand its transport to the first of the next.
    expect(inbound(state)).toEqual({ a: 'Taxi today', b: 'Bus', c: 'Taxi tomorrow', d: 'Tram' });
    expect(outbound(state)).toEqual({ [DAY]: 'Home tonight', '2030-05-05': 'Ferry' });
    expect(state.events.e).not.toHaveProperty('inbound');
  });

  it('moves the transport itself, saved route and all, without changing it', () => {
    const kept = transport({ route: route(P.p1, P.p2), title: 'Loop Line', start: 600, end: 630, booking: { ...NO_BOOKING, status: 'booked', ref: 'ABC' } });
    const input = v3([ev3('a', { pos: 'b', placeId: 'p1', onward: kept }), ev3('b', { pos: 'c', placeId: 'p2' })]);
    const state = arriveTransport(input);
    expect(state.events.b!.inbound).toBe(kept);
    expect(state.events.a).not.toHaveProperty('inbound');
  });
});

describe('arriveTransport: every stretch shows what it showed', () => {
  it('between the morning stay and the night one', () => {
    const state = arriveTransport(
      v3(
        [
          ev3('a', { pos: 'b', placeId: 'p1', onward: by('a to b') }),
          ev3('nowhere', { pos: 'c' }),
          ev3('b', { pos: 'd', placeId: 'p2', onward: by('b to c') }),
          ev3('c', { pos: 'e', placeId: 'p3', onward: by('c to hotel') }),
        ],
        [day3({ onward: by('hotel to a') })],
        [stay('h', { placeId: 'hotel', checkIn: YESTERDAY, nights: 2 })],
      ),
    );
    const view = buildDay(state, DAY);
    expect(view.hops.map((h) => [h.fromName, h.toName, h.transport?.title ?? null])).toEqual([
      ['h', 'p1', 'hotel to a'],
      ['p1', 'p2', 'a to b'],
      ['p2', 'p3', 'b to c'],
      ['p3', 'h', 'c to hotel'],
    ]);
    expect(view.hops.map((h) => ownerKey(h.owner))).toEqual(['event:a', 'event:b', 'event:c', `day:${DAY}`]);
    expect(view.loose).toEqual([]);
  });

  it('into the plan and out of it, on a day with no stays', () => {
    const state = arriveTransport(
      v3(
        [ev3('a', { pos: 'b', placeId: 'p1', onward: by('Walk') }), ev3('b', { pos: 'c', placeId: 'p2', onward: by('Flight home') }), ev3('x', { pos: 'd', onward: by('Bags') })],
        [day3({ onward: by('Flight in') })],
      ),
    );
    const view = buildDay(state, DAY);
    expect(view.hops.map((h) => h.transport?.title ?? null)).toEqual(['Walk']);
    expect(view.loose.map((l) => [ownerKey(l.owner), l.transport.title, l.end, l.name])).toEqual([
      ['event:a', 'Flight in', 'arrive', 'p1'],
      ['event:x', 'Bags', 'none', ''],
      [`day:${DAY}`, 'Flight home', 'leave', 'p2'],
    ]);
  });

  it('from one stay to the next on a day with no stops', () => {
    const state = arriveTransport(
      v3([], [day3({ onward: by('Moving day') })], [stay('h1', { placeId: 'hotel', checkIn: YESTERDAY, nights: 1 }), stay('h2', { placeId: 'p5', checkIn: DAY, nights: 1 })]),
    );
    const view = buildDay(state, DAY);
    expect(view.hops.map((h) => [h.fromName, h.toName, h.transport?.title ?? null, ownerKey(h.owner)])).toEqual([['h1', 'h2', 'Moving day', `day:${DAY}`]]);
    expect(view.loose).toEqual([]);
  });
});

describe('arriveTransport: day entries', () => {
  it('keeps a day entry only while it says something', () => {
    const state = arriveTransport(
      v3(
        [ev3('a', { pos: 'b', placeId: 'p1' }), ev3('b', { date: '2030-05-05', pos: 'b', placeId: 'p2' })],
        [
          // Its transport goes to its first stop, and then it says nothing.
          day3({ onward: by('Taxi') }),
          // Already empty in the file.
          day3({}, TOMORROW),
          // Its transport goes to its first stop, and its label stays.
          day3({ label: 'Kyoto', onward: by('Bus') }, '2030-05-05'),
          day3({ notes: 'Pack the night before' }, '2030-05-04'),
        ],
      ),
    );
    expect(state.days).toEqual({
      '2030-05-04': { date: '2030-05-04', label: '', notes: 'Pack the night before' },
      '2030-05-05': { date: '2030-05-05', label: 'Kyoto', notes: '' },
    });
    expect(inbound(state)).toEqual({ a: 'Taxi', b: 'Bus' });
  });

  it('adds a day entry for the transport of a last stop', () => {
    const state = arriveTransport(v3([ev3('a', { date: TOMORROW, pos: 'b', placeId: 'p1', onward: by('Night bus') })]));
    expect(state.days).toEqual({ [TOMORROW]: { date: TOMORROW, label: '', notes: '', outbound: by('Night bus') } });
  });

  it('comes back as it was when nothing holds transport, less the day entries that say nothing', () => {
    const input = v3([ev3('a', { pos: 'b', placeId: 'p1' }), ev3('x', { pos: 'c' })], [day3({ label: 'Harbour' }), day3({}, TOMORROW)], [stay('h', { placeId: 'hotel' })]);
    const state = arriveTransport(input);
    expect(state).toEqual({ ...input, days: { [DAY]: day3({ label: 'Harbour' }) } });
  });
});

describe('arriveTransport: odd data', () => {
  it('lets go of an onward that is not transport, quietly', () => {
    const state = arriveTransport(
      v3(
        [
          { ...ev3('a', { pos: 'b', placeId: 'p1' }), onward: 'Taxi' } as unknown as TripEventV3,
          { ...ev3('b', { pos: 'c', placeId: 'p2' }), onward: null } as unknown as TripEventV3,
          ev3('c', { pos: 'd', placeId: 'p3', onward: by('Tram') }),
        ],
        [{ ...day3({ label: 'Kyoto' }), onward: 'Walk' } as unknown as DayV3, { ...day3({}, TOMORROW), onward: null } as unknown as DayV3],
      ),
    );
    for (const id of ['a', 'b', 'c']) expect(state.events[id]).not.toHaveProperty('onward');
    expect(inbound(state)).toEqual({});
    expect(state.days).toEqual({ [DAY]: { date: DAY, label: 'Kyoto', notes: '', outbound: by('Tram') } });
  });

  it('leaves out an event or a day entry that is not one', () => {
    const input = v3([ev3('a', { pos: 'b', placeId: 'p1' }), ev3('b', { pos: 'c', placeId: 'p2', onward: by('Bus') })], [day3({ label: 'Kyoto' })]);
    (input.events as Record<string, unknown>).broken = null;
    (input.days as Record<string, unknown>)[TOMORROW] = 'not a day';
    const state = arriveTransport(input);
    expect(Object.keys(state.events)).toEqual(['a', 'b']);
    expect(Object.keys(state.days)).toEqual([DAY]);
    expect(outbound(state)).toEqual({ [DAY]: 'Bus' });
  });

  it("keeps the transport of a day it cannot put in order where it was, under the new names", () => {
    const input = v3([ev3('a', { pos: 'b', placeId: 'p1', onward: by('Bus') }), ev3('b', { pos: 'c', placeId: 'p2', onward: by('Tram') })], [day3({ onward: by('Taxi') })]);
    input.trip.parts = [null as unknown as DayPart];
    expect(() => arriveTransport(input)).not.toThrow();
    const state = arriveTransport(input);
    expect(inbound(state)).toEqual({ a: 'Bus', b: 'Tram' });
    expect(outbound(state)).toEqual({ [DAY]: 'Taxi' });
  });
});

describe('arriveTransport: soundness', () => {
  /** A bit of everything over two days. */
  const busy = (): TripStateV3 =>
    v3(
      [
        ev3('a', { pos: 'b', start: 540, end: 600, placeId: 'p1', onward: transport({ route: route(P.p1, P.p2) }) }),
        ev3('alt', { pos: 'c', backupOf: 'a', placeId: 'p3' }),
        ev3('lunch', { pos: 'd', partId: 'midday', estMin: 60 }),
        ev3('b', { pos: 'e', start: 780, placeId: 'p2', flexible: true, onward: by('Taxi', { start: 900, end: 920, cost: { amount: 2000, currency: 'JPY', perPerson: false } }) }),
        ev3('bags', { pos: 'f', placeId: 'lost', onward: by('Lockers') }),
        ev3('c', { pos: 'g', partId: 'evening', placeId: 'p4' }),
        ev3('d', { date: TOMORROW, pos: 'b', placeId: 'p5', onward: by('Flight home', { start: 1100, end: 1300 }) }),
      ],
      [day3({ label: 'Harbour', onward: by('Walk') }), day3({}, TOMORROW)],
      [stay('h', { placeId: 'hotel', checkIn: YESTERDAY, nights: 2 })],
    );

  it('gives a state the checker finds sound', () => {
    const input = busy();
    // The same file as version 3 would have been sound too, but for the field's name.
    const state = arriveTransport(input);
    expect(validateState(state)).toEqual([]);
    expect(inbound(state)).toEqual({ a: 'Walk', b: '', bags: 'Lockers', c: 'Taxi' });
    expect(state.events.b!.inbound!.route).toEqual(route(P.p1, P.p2));
    expect(outbound(state)).toEqual({ [TOMORROW]: 'Flight home' });
    expect(state.days[DAY]).toEqual({ date: DAY, label: 'Harbour', notes: '' });
  });

  it('gives the same result for the same input', () => {
    expect(arriveTransport(busy())).toEqual(arriveTransport(busy()));
  });

  it('does not change its input', () => {
    const input = busy();
    const copy = structuredClone(input);
    expect(() => arriveTransport(deepFreeze(input))).not.toThrow();
    expect(input).toEqual(copy);
  });

  it('keeps everything but the transport as it was', () => {
    const input = busy();
    const state = arriveTransport(input);
    expect(state.trip).toBe(input.trip);
    expect(state.places).toBe(input.places);
    expect(state.stays).toBe(input.stays);
    for (const [id, was] of Object.entries(input.events)) {
      const { onward: _o, ...rest } = was;
      const { inbound: _i, ...now } = state.events[id]!;
      expect(now, id).toEqual(rest);
    }
  });
});
