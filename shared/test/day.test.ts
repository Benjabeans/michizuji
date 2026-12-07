import { describe, expect, it } from 'vitest';
import {
  TRAVEL_MIN_KM,
  buildDay,
  candidatePlaces,
  groupItems,
  hopIssue,
  hopOf,
  keyAtEnd,
  keyAtIndex,
  keyForStart,
  orderDay,
  openEnd,
  ownerKey,
  partOf,
  sameOwner,
  stayOn,
  transportOf,
} from '../src/day.ts';
import type { DayHop, DayRow, DayView, HopOwner } from '../src/day.ts';
import { applyOp } from '../src/ops.ts';
import { DAY, day, ev, place, route, stateWith, stay, transport } from './helpers.ts';

const titles = (rows: DayRow[]): string[] =>
  rows.map((r) => {
    switch (r.kind) {
      case 'part':
        return `# ${r.part?.name ?? 'Any time'}`;
      case 'event':
        return `${r.main ? 'or ' : ''}${r.event.id}`;
      case 'free':
        return `free ${r.minutes}`;
      case 'transport':
        return `transport ${r.hop}`;
      case 'loose':
        return `loose ${r.loose}`;
      case 'over':
        return `over ${r.plannedMin}/${r.gapMin}`;
    }
  });

describe('orderDay', () => {
  it('groups by part: a fixed start decides, otherwise the event\'s own part, otherwise any time', () => {
    const s = stateWith([
      ev('nine', { start: 540, partId: 'night' }),
      ev('later', { partId: 'evening' }),
      ev('whenever'),
      ev('dawn', { start: 300 }),
    ]);
    expect(partOf(s, s.events.nine!)?.id).toBe('morning');
    // Before the first part starts still counts as the first part.
    expect(partOf(s, s.events.dawn!)?.id).toBe('morning');
    const groups = orderDay(s, DAY);
    expect(groups.map((g) => [g.part?.id ?? null, g.items.map((i) => i.event.id)])).toEqual([
      ['morning', ['dawn', 'nine']],
      ['midday', []],
      ['afternoon', []],
      ['evening', ['later']],
      ['night', []],
      [null, ['whenever']],
    ]);
  });

  it('keeps fixed-time events in clock order without moving the open ones', () => {
    const s = stateWith([
      ev('open1', { pos: 'b', partId: 'morning' }),
      ev('ten', { pos: 'c', start: 600 }),
      ev('open2', { pos: 'd', partId: 'morning' }),
      ev('eight', { pos: 'e', start: 480 }),
      ev('open3', { pos: 'f', partId: 'morning' }),
    ]);
    const morning = orderDay(s, DAY)[0]!;
    expect(morning.items.map((i) => i.event.id)).toEqual(['open1', 'eight', 'open2', 'ten', 'open3']);
  });

  it('lists everything in one group when the trip does not use parts', () => {
    const s = stateWith([ev('b', { pos: 'c', partId: 'evening' }), ev('a', { pos: 'b' })], [], { usesParts: false });
    const groups = orderDay(s, DAY);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.items.map((i) => i.event.id)).toEqual(['a', 'b']);
  });

  it('puts backups under their main event, and treats an orphan as an ordinary event', () => {
    const s = stateWith([
      ev('main', { partId: 'evening', pos: 'c' }),
      ev('alt2', { backupOf: 'main', pos: 'e' }),
      ev('alt1', { backupOf: 'main', pos: 'd' }),
      ev('orphan', { backupOf: 'gone', partId: 'evening', pos: 'f' }),
    ]);
    const evening = orderDay(s, DAY).find((g) => g.part?.id === 'evening')!;
    expect(evening.items.map((i) => [i.event.id, i.backups.map((b) => b.id)])).toEqual([
      ['main', ['alt1', 'alt2']],
      ['orphan', []],
    ]);
  });

  it('only looks at one day', () => {
    const s = stateWith([ev('a'), ev('b', { date: '2030-05-03' })]);
    expect(orderDay(s, DAY).flatMap((g) => g.items).map((i) => i.event.id)).toEqual(['a']);
  });
});

describe('buildDay', () => {
  it('shows free time after a fixed event when nothing is planned in it', () => {
    const s = stateWith([ev('a', { start: 420, end: 900 }), ev('b', { start: 1020, end: 1170 })]);
    expect(titles(buildDay(s, DAY).rows)).toEqual([
      '# Morning',
      'a',
      'free 120',
      '# Midday',
      '# Afternoon',
      '# Evening',
      'b',
      '# Night',
    ]);
  });

  it('uses the rough length when there is no end, and skips gaps too short to matter', () => {
    const s = stateWith([
      ev('a', { start: 540, estMin: 50 }),
      ev('b', { start: 600 }),
      ev('c', { start: 700 }),
    ]);
    // 10 minutes between a and b is not worth a row; b has no end, so nothing is known after it.
    expect(titles(buildDay(s, DAY).rows).filter((t) => t.startsWith('free'))).toEqual([]);
  });

  it('warns when more is planned between two fixed events than fits', () => {
    const s = stateWith([
      ev('a', { pos: 'b', start: 540, end: 600 }),
      ev('x', { pos: 'c', partId: 'morning', estMin: 90 }),
      ev('y', { pos: 'd', partId: 'morning', estMin: 120 }),
      ev('b', { pos: 'e', start: 705 }),
    ]);
    expect(titles(buildDay(s, DAY).rows).slice(0, 7)).toEqual(['# Morning', 'a', 'x', 'y', '# Midday', 'over 210/105', 'b']);
  });

  it('says nothing when the open events fit, or have no length', () => {
    const s = stateWith([
      ev('a', { pos: 'b', start: 540, end: 600 }),
      ev('x', { pos: 'c', partId: 'morning', estMin: 60 }),
      ev('y', { pos: 'd', partId: 'morning' }),
      ev('b', { pos: 'e', start: 720 }),
    ]);
    const rows = titles(buildDay(s, DAY).rows);
    expect(rows.some((t) => t.startsWith('over') || t.startsWith('free'))).toBe(false);
  });

  it('marks fixed events that overlap, including one that sits inside a longer one', () => {
    const s = stateWith([
      ev('long', { start: 540, end: 900 }),
      ev('inside', { start: 600, end: 660 }),
      ev('after', { start: 700, end: 760 }),
      ev('clear', { start: 900, end: 960 }),
      ev('noend', { start: 1000 }),
      ev('alsoThen', { start: 1000 }),
    ]);
    const view = buildDay(s, DAY);
    expect([...view.clashes].sort()).toEqual(['after', 'inside', 'long']);
    const row = view.rows.find((r) => r.kind === 'event' && r.event.id === 'inside');
    expect(row).toMatchObject({ clash: true });
  });

  it('counts an event that runs past midnight', () => {
    const s = stateWith([ev('late', { start: 1380, end: 1500 }), ev('other', { start: 1410 })]);
    expect(buildDay(s, DAY).clashes.size).toBe(2);
  });

  it('numbers the stops that are on the map, in day order, and measures between them', () => {
    const s = stateWith(
      [
        ev('a', { pos: 'b', partId: 'morning', placeId: 'p1' }),
        ev('nowhere', { pos: 'c', partId: 'morning' }),
        ev('unpinned', { pos: 'd', partId: 'morning', placeId: 'p0' }),
        ev('b', { pos: 'e', partId: 'morning', placeId: 'p2' }),
        ev('alt', { pos: 'f', backupOf: 'b', placeId: 'p3' }),
        ev('c', { pos: 'h', partId: 'night', placeId: 'p4' }),
      ],
      [place('p0'), place('p1', 35, 139), place('p2', 35, 139.1), place('p3', 35.2, 139), place('p4', 36, 140)],
    );
    const view = buildDay(s, DAY);
    expect(view.stops.map((st) => [st.event.id, st.n, st.backup])).toEqual([
      ['a', 1, false],
      ['b', 2, false],
      ['alt', null, true],
      ['c', 3, false],
    ]);
    // The line runs through the numbered stops; backups are off it.
    expect(view.hops.map((h) => [h.from, h.to])).toEqual([
      [
        [139, 35],
        [139.1, 35],
      ],
      [
        [139.1, 35],
        [140, 36],
      ],
    ]);
    const km = Object.fromEntries(
      view.rows.flatMap((r) => (r.kind === 'event' ? [[r.event.id, r.kmFromPrev]] : [])),
    ) as Record<string, number | null>;
    expect(km.a).toBeNull();
    expect(km.b).toBeCloseTo(9.1, 0);
    expect(km.c).toBeGreaterThan(100);
    expect(km.nowhere).toBeNull();
    expect(km.alt).toBeNull();
  });

  it('groups the same rows by part and by event, for drawing and for dropping', () => {
    const s = stateWith([
      ev('a', { pos: 'b', start: 420, end: 480 }),
      ev('alt', { backupOf: 'a' }),
      ev('b', { pos: 'c', partId: 'evening' }),
    ]);
    const view = buildDay(s, DAY);
    expect(view.count).toBe(2);
    expect(view.sections.map((sec) => [sec.part?.id ?? null, sec.entries.map((e) => e.id)])).toEqual([
      ['morning', ['a']],
      ['midday', []],
      ['afternoon', []],
      ['evening', ['b']],
      ['night', []],
      [null, []],
    ]);
    expect(titles(view.sections[0]!.entries[0]!.rows)).toEqual(['a', 'or alt']);
  });

  it('shows no part headings when the trip does not use parts', () => {
    const s = stateWith([ev('a')], [], { usesParts: false });
    expect(titles(buildDay(s, DAY).rows)).toEqual(['a']);
  });

  it('shows the any-time heading only when something is under it', () => {
    expect(titles(buildDay(stateWith([]), DAY).rows)).not.toContain('# Any time');
    expect(titles(buildDay(stateWith([ev('a')]), DAY).rows).slice(-2)).toEqual(['# Any time', 'a']);
  });

  it('has nothing to show on an empty day', () => {
    const view = buildDay(stateWith([]), DAY);
    expect([view.stops, view.hops, view.loose, view.tail, view.wake, view.sleep, view.count]).toEqual([[], [], [], [], null, null, 0]);
  });
});

// p1 to p2 is about 1.1 km; the hotel is another 1.1 km south of p1; `corner` is about 220 m
// north of p1; `far` and `inn` are a city away and about 110 m apart; `lost` is not on the map.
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
const DAY_OWNER: HopOwner = { kind: 'day', date: DAY };
const withStays = (events: Parameters<typeof stateWith>[0], ...stays: ReturnType<typeof stay>[]) => {
  const s = stateWith(events, Object.values(P));
  for (const st of stays) s.stays[st.id] = st;
  return s;
};
/** The rows of each entry, in day order. */
const entries = (view: DayView) => view.sections.flatMap((sec) => sec.entries.map((e) => titles(e.rows)));
const owners = (view: DayView) => view.hops.map((h) => ownerKey(h.owner));
/** A stay at the hotel for the night before and the night of DAY. */
const hotelBothNights = () => stay('h', { placeId: 'hotel', checkIn: YESTERDAY, nights: 2 });

describe("the day's line", () => {
  it("starts at the stay of the night before and ends at the night's own", () => {
    const s = withStays(
      [ev('a', { pos: 'b', start: 600, end: 660, placeId: 'p1' }), ev('b', { pos: 'c', start: 780, end: 840, placeId: 'p2' })],
      hotelBothNights(),
    );
    const view = buildDay(s, DAY);
    expect(view.wake?.stay.id).toBe('h');
    expect(view.sleep?.stay.id).toBe('h');
    expect(view.hops.map((h) => [h.fromName, h.toName, h.stay, h.leaveAt, h.arriveBy, ownerKey(h.owner)])).toEqual([
      ['h', 'p1', 'from', null, 600, `day:${DAY}`],
      ['p1', 'p2', null, 660, 780, 'event:a'],
      ['p2', 'h', 'to', 840, null, 'event:b'],
    ]);
    expect(view.hops[0]).toMatchObject({ from: [139, 35], to: [139, 35.01], fromPlace: 'hotel', toPlace: 'p1' });
    expect(view.hops[0]!.km).toBeCloseTo(1.11, 1);
    // Nothing is saved: every stretch is open, and fits.
    expect(view.hops.map((h) => [h.transport, h.fits])).toEqual([
      [null, true],
      [null, true],
      [null, true],
    ]);
    // Leaving the stay sits above the first stop; every other stretch sits under the stop it leaves, ahead of its free time.
    expect(entries(view)).toEqual([
      ['transport 0', 'a', 'transport 1', 'free 120'],
      ['b', 'transport 2'],
    ]);
    expect([view.loose, view.tail]).toEqual([[], []]);
    // The stays are not stops: the numbers are the events' alone.
    expect(view.stops.map((st) => st.n)).toEqual([1, 2]);
  });

  it('wakes in one stay and sleeps in another on the day they change', () => {
    const s = withStays(
      [ev('a', { placeId: 'p1' })],
      stay('h1', { placeId: 'hotel', checkIn: YESTERDAY, nights: 1 }),
      stay('h2', { placeId: 'inn', checkIn: DAY, nights: 3 }),
    );
    const view = buildDay(s, DAY);
    expect([view.wake?.stay.id, view.sleep?.stay.id]).toEqual(['h1', 'h2']);
    expect(view.hops.map((h) => [h.fromName, h.toName])).toEqual([
      ['h1', 'p1'],
      ['p1', 'h2'],
    ]);
    // The first day of a stay has no morning in it, and the day after its last night no evening.
    expect(stayOn(s, '2030-05-04')?.stay.id).toBe('h2');
    expect(stayOn(s, '2030-05-05')).toBeNull();
    expect(stayOn(s, '2030-04-30')).toBeNull();
  });

  it('names a stay by its place when it has no name of its own', () => {
    const s = withStays([ev('a', { placeId: 'p1' })], stay('h', { name: '', placeId: 'hotel', checkIn: YESTERDAY, nights: 2 }));
    expect(buildDay(s, DAY).hops.map((h) => [h.fromName, h.toName])).toEqual([
      ['hotel', 'p1'],
      ['p1', 'hotel'],
    ]);
  });

  it('leaves out a stay with no place on the map, and takes the later check-in of two that overlap', () => {
    const s = withStays(
      [ev('a', { placeId: 'p1' })],
      stay('nowhere', { checkIn: YESTERDAY, nights: 2 }),
      stay('old', { placeId: 'hotel', checkIn: YESTERDAY, nights: 3 }),
      stay('new', { placeId: 'inn', checkIn: DAY, nights: 1 }),
    );
    expect(buildDay(s, DAY).wake?.stay.id).toBe('old');
    expect(buildDay(s, DAY).sleep?.stay.id).toBe('new');
    delete s.stays.old;
    delete s.stays.new;
    const view = buildDay(s, DAY);
    expect([view.wake, view.sleep, view.hops]).toEqual([null, null, []]);
  });

  it('starts at the first stop when there is no stay to wake up in', () => {
    const s = withStays([ev('a', { pos: 'b', placeId: 'p1' }), ev('b', { pos: 'c', placeId: 'p2' }), ev('c', { pos: 'd', placeId: 'far' })]);
    const view = buildDay(s, DAY);
    expect(owners(view)).toEqual(['event:a', 'event:b']);
    expect(view.hops.map((h) => h.stay)).toEqual([null, null]);
    expect(entries(view)).toEqual([['a', 'transport 0'], ['b', 'transport 1'], ['c']]);
  });

  it('runs past backups and events that are not on the map', () => {
    const s = withStays([
      ev('a', { pos: 'b', placeId: 'p1' }),
      ev('alt', { pos: 'c', backupOf: 'a', placeId: 'far' }),
      ev('nowhere', { pos: 'd' }),
      ev('unpinned', { pos: 'e', placeId: 'lost' }),
      ev('b', { pos: 'f', placeId: 'p2' }),
    ]);
    const view = buildDay(s, DAY);
    expect(view.hops.map((h) => [h.fromPlace, h.toPlace, ownerKey(h.owner)])).toEqual([['p1', 'p2', 'event:a']]);
    // With events that have no place on the way, the stretch sits above the stop it arrives at, after them.
    expect(entries(view)).toEqual([['a', 'or alt'], ['nowhere'], ['unpinned'], ['transport 0', 'b']]);
    expect(titles(view.rows).slice(-7)).toEqual(['# Any time', 'a', 'or alt', 'nowhere', 'unpinned', 'transport 0', 'b']);
    // And the plan no longer says when it starts: they come first and take their time.
    const timed = withStays([ev('a', { pos: 'b', start: 600, end: 660, placeId: 'p1' }), ev('nowhere', { pos: 'd', partId: 'afternoon' }), ev('b', { pos: 'f', partId: 'evening', placeId: 'p2' })]);
    expect(buildDay(timed, DAY).hops.map((h) => [h.leaveAt, h.arriveBy])).toEqual([[null, null]]);
    // Nothing between: it leaves when the stop before ends.
    const direct = withStays([ev('a', { pos: 'b', start: 600, end: 660, placeId: 'p1' }), ev('b', { pos: 'f', partId: 'evening', placeId: 'p2' })]);
    expect(buildDay(direct, DAY).hops.map((h) => [h.leaveAt, h.arriveBy])).toEqual([[660, null]]);
  });

  it('asks for no transport between two points that are one spot', () => {
    const s = withStays(
      [ev('breakfast', { pos: 'b', placeId: 'hotel' }), ev('a', { pos: 'c', placeId: 'p1' })],
      stay('h', { placeId: 'hotel', checkIn: YESTERDAY, nights: 1 }),
    );
    const view = buildDay(s, DAY);
    expect(view.hops.map((h) => h.km < TRAVEL_MIN_KM)).toEqual([true, false]);
    expect(entries(view)).toEqual([['breakfast', 'transport 1'], ['a']]);
  });

  it('draws the line at TRAVEL_MIN_KM', () => {
    const s = withStays([
      ev('a', { pos: 'b', placeId: 'p1' }),
      ev('b', { pos: 'c', placeId: 'corner' }),
      ev('c', { pos: 'd', placeId: 'far' }),
      ev('d', { pos: 'e', placeId: 'inn' }),
    ]);
    const view = buildDay(s, DAY);
    expect(view.hops[0]!.km).toBeGreaterThan(TRAVEL_MIN_KM);
    expect(view.hops[0]!.km).toBeLessThan(0.3);
    expect(view.hops[2]!.km).toBeLessThan(TRAVEL_MIN_KM);
    expect(view.hops[2]!.km).toBeGreaterThan(0.1);
    expect(entries(view)).toEqual([['a', 'transport 0'], ['b', 'transport 1'], ['c'], ['d']]);
  });

  it('gives a short stretch its row once transport is saved on it', () => {
    const walk = transport({ title: 'Walk' });
    const s = withStays(
      [ev('breakfast', { pos: 'b', placeId: 'hotel' }), ev('a', { pos: 'c', placeId: 'far', onward: walk }), ev('b', { pos: 'd', placeId: 'inn' })],
      stay('h', { placeId: 'hotel', checkIn: YESTERDAY, nights: 1 }),
    );
    s.days[DAY] = day({ onward: transport({ title: 'Lift' }) });
    const view = buildDay(s, DAY);
    expect(view.hops.map((h) => [ownerKey(h.owner), h.km < TRAVEL_MIN_KM, h.transport?.title ?? null])).toEqual([
      [`day:${DAY}`, true, 'Lift'],
      ['event:breakfast', false, null],
      ['event:a', true, 'Walk'],
    ]);
    expect(entries(view)).toEqual([['transport 0', 'breakfast', 'transport 1'], ['a', 'transport 2'], ['b']]);
    expect(view.loose).toEqual([]);
  });

  it("puts the stretch from the morning's stay at the very top of the first stop's entry", () => {
    // Too much is planned before b, so b has a warning; the way there still comes first.
    const s = withStays(
      [
        ev('x', { pos: 'b', start: 540, end: 600 }),
        ev('y', { pos: 'c', partId: 'morning', estMin: 120 }),
        ev('b', { pos: 'd', start: 660, placeId: 'p1' }),
      ],
      stay('h', { placeId: 'hotel', checkIn: YESTERDAY, nights: 1 }),
    );
    expect(entries(buildDay(s, DAY))).toEqual([['x'], ['y'], ['transport 0', 'over 120/60', 'b']]);
  });

  it('puts the way from one stay to the next in the tail on a day with no stops', () => {
    const s = withStays(
      [ev('x', { pos: 'b', partId: 'morning' }), ev('y', { pos: 'c', placeId: 'lost' })],
      stay('h1', { placeId: 'hotel', checkIn: YESTERDAY, nights: 1 }),
      stay('h2', { placeId: 'inn', checkIn: DAY, nights: 1 }),
    );
    const view = buildDay(s, DAY);
    expect(view.stops).toEqual([]);
    expect(view.hops.map((h) => [h.fromName, h.toName, h.stay, ownerKey(h.owner), h.leaveAt, h.arriveBy, h.around])).toEqual([
      // Assumed for the time of day of what is planned on the way: the middle of the morning.
      ['h1', 'h2', 'both', `day:${DAY}`, null, null, 510],
    ]);
    expect(view.tail).toEqual([{ kind: 'transport', hop: 0 }]);
    expect(entries(view)).toEqual([['x'], ['y']]);
    // The flat list ends with the tail.
    expect(titles(view.rows)).toEqual(['# Morning', 'x', '# Midday', '# Afternoon', '# Evening', '# Night', '# Any time', 'y', 'transport 0']);
    // The same without parts.
    const plain = withStays([], s.stays.h1!, s.stays.h2!);
    plain.trip.usesParts = false;
    expect(titles(buildDay(plain, DAY).rows)).toEqual(['transport 0']);
  });

  it('asks for nothing on a day that wakes and sleeps in the same stay with nothing planned, unless transport is saved', () => {
    const s = withStays([ev('x', { pos: 'b' })], hotelBothNights());
    const view = buildDay(s, DAY);
    expect(view.hops.map((h) => [h.stay, h.km, ownerKey(h.owner), h.transport])).toEqual([['both', 0, `day:${DAY}`, null]]);
    expect(view.tail).toEqual([]);
    expect(titles(view.rows).filter((t) => !t.startsWith('#'))).toEqual(['x']);

    const taxi = transport({ title: 'Taxi round the bay' });
    s.days[DAY] = day({ onward: taxi });
    const saved = buildDay(s, DAY);
    expect(saved.hops[0]!.transport).toBe(taxi);
    expect(saved.tail).toEqual([{ kind: 'transport', hop: 0 }]);
    expect(saved.loose).toEqual([]);
    expect(titles(saved.rows).at(-1)).toBe('transport 0');
  });
});

describe('transport on the line', () => {
  it("takes each stretch's transport from the stop it leaves, and the first stretch's from the day", () => {
    const taxi = transport({ title: 'Taxi' });
    const bus = transport({ title: 'Bus', start: 670, end: 690 });
    const s = withStays(
      [ev('a', { pos: 'b', start: 600, end: 660, placeId: 'p1', onward: bus }), ev('b', { pos: 'c', start: 780, placeId: 'p2' })],
      hotelBothNights(),
    );
    s.days[DAY] = day({ label: 'Harbour', onward: taxi });
    const view = buildDay(s, DAY);
    expect(owners(view)).toEqual([`day:${DAY}`, 'event:a', 'event:b']);
    expect(view.hops[0]!.transport).toBe(taxi);
    expect(view.hops[1]!.transport).toBe(bus);
    expect(view.hops[2]!.transport).toBeNull();
    expect(view.loose).toEqual([]);
    expect(entries(view)).toEqual([
      ['transport 0', 'a', 'transport 1', 'free 120'],
      ['b', 'transport 2'],
    ]);
  });

  it("leaves another day's transport alone", () => {
    const s = withStays([ev('a', { pos: 'b', placeId: 'p1' })], hotelBothNights());
    s.days[TOMORROW] = day({ onward: transport({ title: 'Tomorrow' }) }, TOMORROW);
    s.events.other = ev('other', { date: TOMORROW, placeId: 'p2', onward: transport({ title: 'Also tomorrow' }) });
    const view = buildDay(s, DAY);
    expect(view.hops.map((h) => h.transport)).toEqual([null, null]);
    expect(view.loose).toEqual([]);
  });

  it("says whether a saved route still runs between its stretch's two ends", () => {
    const s = withStays(
      [
        ev('a', { pos: 'b', placeId: 'p1', onward: transport({ route: route(P.p1, P.p2) }) }),
        // Found between other spots.
        ev('b', { pos: 'c', placeId: 'p2', onward: transport({ route: route(P.p1, P.far) }) }),
        // Found for another day.
        ev('c', { pos: 'd', placeId: 'far', onward: transport({ route: route(P.far, P.hotel, TOMORROW) }) }),
      ],
      stay('h', { placeId: 'hotel', checkIn: DAY, nights: 1 }),
    );
    expect(buildDay(s, DAY).hops.map((h) => [h.transport?.kind, h.fits])).toEqual([
      ['route', true],
      ['route', false],
      ['route', false],
    ]);
    // The same route on the right day fits.
    s.events.c = { ...s.events.c!, onward: transport({ route: route(P.far, P.hotel) }) };
    expect(buildDay(s, DAY).hops[2]!.fits).toBe(true);
  });

  it('counts transport typed by hand, and no transport, as fitting', () => {
    const s = withStays([ev('a', { pos: 'b', placeId: 'p1', onward: transport({ title: 'Taxi' }) }), ev('b', { pos: 'c', placeId: 'p2' }), ev('c', { pos: 'd', placeId: 'far' })]);
    expect(buildDay(s, DAY).hops.map((h) => [h.transport?.kind ?? null, h.fits])).toEqual([
      ['own', true],
      [null, true],
    ]);
  });

  it('stops fitting when a stop is added or taken away in between, or moves', () => {
    const s = withStays([
      ev('a', { pos: 'b', placeId: 'p1', onward: transport({ route: route(P.p1, P.p2) }) }),
      ev('b', { pos: 'd', placeId: 'p2' }),
      ev('c', { pos: 'e', placeId: 'far' }),
    ]);
    const first = (state: typeof s): DayHop => buildDay(state, DAY).hops[0]!;
    expect(first(s)).toMatchObject({ toPlace: 'p2', fits: true });
    const added = applyOp(s, { t: 'event.put', event: ev('x', { pos: 'c', placeId: 'corner' }) });
    expect(first(added)).toMatchObject({ toPlace: 'corner', fits: false });
    const gone = applyOp(s, { t: 'event.delete', id: 'b' });
    expect(first(gone)).toMatchObject({ toPlace: 'far', fits: false });
    const moved = applyOp(s, { t: 'place.patch', id: 'p2', patch: { lat: 35.03 } });
    expect(first(moved)).toMatchObject({ toPlace: 'p2', fits: false });
    // Something in between that is not on the map changes nothing.
    const unplaced = applyOp(s, { t: 'event.put', event: ev('y', { pos: 'c' }) });
    expect(first(unplaced)).toMatchObject({ toPlace: 'p2', fits: true });
    // The route stays saved through all of it.
    for (const state of [added, gone, moved, unplaced]) expect(state.events.a?.onward?.route).toEqual(route(P.p1, P.p2));
  });
});

describe('times of a stretch', () => {
  it('runs from the end of the stop before to the start of the stop after', () => {
    const s = withStays(
      [
        ev('a', { pos: 'b', start: 600, estMin: 45, placeId: 'p1' }),
        ev('b', { pos: 'c', partId: 'afternoon', placeId: 'p2' }),
        ev('c', { pos: 'd', start: 1080, end: 1140, placeId: 'far' }),
        ev('d', { pos: 'e', start: 1200, placeId: 'p1' }),
      ],
      hotelBothNights(),
    );
    expect(buildDay(s, DAY).hops.map((h) => [h.fromName, h.toName, h.leaveAt, h.arriveBy, h.around])).toEqual([
      // From the stay: no time to leave by, but the first stop's start to be there for.
      ['h', 'p1', null, 600, 600],
      // An end from the rough length; the stop after has no time, so the one before is assumed.
      ['p1', 'p2', 645, null, 600],
      // The middle of the afternoon is assumed for a stop with only a part.
      ['p2', 'far', null, 1080, 15 * 60 + 30],
      ['far', 'p1', 1140, 1200, 1080],
      // A stop with a start and no length is never over as far as the plan says.
      ['p1', 'h', null, null, 1200],
    ]);
  });

  it("assumes the transport's own start when it has one, but keeps the plan's times as they are", () => {
    const s = withStays([
      ev('a', { pos: 'b', start: 600, end: 660, placeId: 'p1', onward: transport({ start: 700, end: 730 }) }),
      ev('b', { pos: 'c', start: 900, placeId: 'p2', onward: transport({ start: 0, estMin: 20 }) }),
      ev('c', { pos: 'd', start: 1000, placeId: 'far', onward: transport({ estMin: 20 }) }),
      ev('d', { pos: 'e', placeId: 'p1' }),
    ]);
    expect(buildDay(s, DAY).hops.map((h) => [h.leaveAt, h.arriveBy, h.around])).toEqual([
      [660, 900, 700],
      // Midnight is a time like any other.
      [null, 1000, 0],
      // No start of its own: the stop before's.
      [null, null, 1000],
    ]);
  });

  it('gives each open stretch a time of day to assume when the plan has none', () => {
    const s = withStays(
      [ev('a', { pos: 'b', partId: 'afternoon', placeId: 'p1' }), ev('b', { pos: 'c', placeId: 'p2' }), ev('c', { pos: 'd', partId: 'night', placeId: 'far' })],
      hotelBothNights(),
    );
    expect(buildDay(s, DAY).hops.map((h) => [h.toName, h.leaveAt, h.arriveBy, h.around])).toEqual([
      // Leaving the stay for something in the afternoon; then on from it; on from something at night;
      // then from an event with no part at all ("any time" comes last), with nothing to go on.
      ['p1', null, null, 15 * 60 + 30],
      ['far', null, null, 15 * 60 + 30],
      ['p2', null, null, 22 * 60 + 30],
      ['h', null, null, 12 * 60],
    ]);
    // An event with no part and no time either side, and nothing else to go on: midday.
    const lone = withStays([ev('b', { pos: 'c', placeId: 'p2' })], hotelBothNights());
    expect(buildDay(lone, DAY).hops.map((h) => h.around)).toEqual([12 * 60, 12 * 60]);
  });

  it('assumes midday for open stretches of a trip that does not use parts', () => {
    const s = withStays([ev('a', { pos: 'b', partId: 'evening', placeId: 'p1' }), ev('b', { pos: 'c', partId: 'morning', placeId: 'p2' })]);
    // With parts, the morning comes first and its middle is assumed.
    expect(buildDay(s, DAY).hops.map((h) => [h.fromName, h.around])).toEqual([['p2', 510]]);
    s.trip.usesParts = false;
    expect(buildDay(s, DAY).hops.map((h) => [h.fromName, h.around])).toEqual([['p1', 12 * 60]]);
  });
});

describe('saved transport with no stretch', () => {
  it('is how the day arrives when there is no stay to wake up in, at the top of the first stop', () => {
    const flight = transport({ title: 'Flight in', start: 540, end: 600 });
    const s = withStays([ev('nowhere', { pos: 'a' }), ev('a', { pos: 'b', placeId: 'p1' }), ev('b', { pos: 'c', placeId: 'p2' })]);
    s.days[DAY] = day({ onward: flight });
    const view = buildDay(s, DAY);
    expect(view.loose).toEqual([{ owner: DAY_OWNER, transport: flight, end: 'arrive', name: 'p1' }]);
    expect(view.loose[0]!.transport).toBe(flight);
    expect(owners(view)).toEqual(['event:a']);
    expect(entries(view)).toEqual([['nowhere'], ['loose 0', 'a', 'transport 0'], ['b']]);
    expect(view.tail).toEqual([]);
  });

  it('arrives above a warning too, and names a stop by its event when its place has no name', () => {
    const s = withStays([
      ev('x', { pos: 'b', start: 540, end: 600 }),
      ev('y', { pos: 'c', partId: 'morning', estMin: 120 }),
      ev('market', { pos: 'd', start: 660, placeId: 'nameless', title: 'Morning market' }),
    ]);
    s.places.nameless = { ...place('nameless', 35.01, 139), name: '' };
    s.days[DAY] = day({ onward: transport({ title: 'Flight in' }) });
    const view = buildDay(s, DAY);
    expect(view.loose.map((l) => [l.end, l.name])).toEqual([['arrive', 'Morning market']]);
    expect(entries(view)).toEqual([['x'], ['y'], ['loose 0', 'over 120/60', 'market']]);
  });

  it('goes in the tail when the day has no stop for it', () => {
    const flight = transport({ title: 'Flight' });
    // No stay either side and nothing on the map.
    const s = withStays([ev('x', { pos: 'b' })]);
    s.days[DAY] = day({ onward: flight });
    const view = buildDay(s, DAY);
    expect(view.loose).toEqual([{ owner: DAY_OWNER, transport: flight, end: 'none', name: '' }]);
    expect(view.tail).toEqual([{ kind: 'loose', loose: 0 }]);
    expect(titles(view.rows)).toEqual(['# Morning', '# Midday', '# Afternoon', '# Evening', '# Night', '# Any time', 'x', 'loose 0']);
    // A stay to wake up in, but nowhere to go and no stay to end in.
    const wakeOnly = withStays([], stay('h', { placeId: 'hotel', checkIn: YESTERDAY, nights: 1 }));
    wakeOnly.days[DAY] = day({ onward: flight });
    const view2 = buildDay(wakeOnly, DAY);
    expect(view2.hops).toEqual([]);
    // It is how the day leaves that stay: the flight home.
    expect(view2.loose.map((l) => [l.end, l.name])).toEqual([['leave', 'h']]);
    expect(view2.ends).toEqual({ arrive: null, leave: { owner: DAY_OWNER, name: 'h' } });
    expect(view2.tail).toEqual([{ kind: 'loose', loose: 0 }]);
    // Only a stay to end in: it is how the day gets there (fly in, go to the hotel).
    const sleepOnly = withStays([], stay('h', { placeId: 'hotel', checkIn: DAY, nights: 1 }));
    sleepOnly.days[DAY] = day({ onward: flight });
    const view3 = buildDay(sleepOnly, DAY);
    expect(view3.loose.map((l) => [l.end, l.name])).toEqual([['arrive', 'h']]);
    expect(view3.tail).toEqual([{ kind: 'loose', loose: 0 }]);
  });

  it('is how the day leaves its last stop when there is no stay to end in, ahead of its free time', () => {
    const home = transport({ title: 'Flight home', start: 900, end: 1000 });
    const s = withStays(
      [
        ev('a', { pos: 'b', start: 600, end: 660, placeId: 'p1' }),
        ev('b', { pos: 'c', start: 780, end: 840, placeId: 'p2', onward: home }),
        ev('z', { pos: 'd', start: 1000 }),
      ],
      stay('h', { placeId: 'hotel', checkIn: YESTERDAY, nights: 1 }),
    );
    const view = buildDay(s, DAY);
    expect(owners(view)).toEqual([`day:${DAY}`, 'event:a']);
    expect(view.loose).toEqual([{ owner: { kind: 'event', id: 'b' }, transport: home, end: 'leave', name: 'p2' }]);
    expect(entries(view)).toEqual([['transport 0', 'a', 'transport 1', 'free 120'], ['b', 'loose 0', 'free 160'], ['z']]);
  });

  it('stays under its event when the event is not on the map', () => {
    const s = withStays([
      ev('a', { pos: 'b', onward: transport({ title: 'Bus' }) }),
      ev('b', { pos: 'c', placeId: 'lost', onward: transport({ title: 'Ferry' }) }),
      ev('c', { pos: 'd', placeId: 'p1' }),
      ev('d', { pos: 'e', placeId: 'p2' }),
    ]);
    const view = buildDay(s, DAY);
    expect(view.loose.map((l) => [ownerKey(l.owner), l.transport.title, l.end, l.name])).toEqual([
      ['event:a', 'Bus', 'none', ''],
      ['event:b', 'Ferry', 'none', ''],
    ]);
    expect(entries(view)).toEqual([['a', 'loose 0'], ['b', 'loose 1'], ['c', 'transport 0'], ['d']]);
  });

  it("lists the day's first, then the events' in day order", () => {
    const s = withStays([
      ev('y', { pos: 'b', partId: 'evening', placeId: 'nameless', title: 'Night market', onward: transport({ title: 'Last train' }) }),
      ev('x', { pos: 'c', partId: 'morning', onward: transport({ title: 'Bags' }) }),
      ev('a', { pos: 'd', partId: 'midday', placeId: 'p1' }),
    ]);
    s.places.nameless = { ...place('nameless', 35.02, 139), name: '' };
    s.days[DAY] = day({ onward: transport({ title: 'Flight in' }) });
    const view = buildDay(s, DAY);
    expect(view.loose.map((l) => [ownerKey(l.owner), l.transport.title, l.end, l.name])).toEqual([
      [`day:${DAY}`, 'Flight in', 'arrive', 'p1'],
      ['event:x', 'Bags', 'none', ''],
      ['event:y', 'Last train', 'leave', 'Night market'],
    ]);
    expect(entries(view)).toEqual([['x', 'loose 1'], ['loose 0', 'a', 'transport 0'], ['y', 'loose 2']]);
  });
});

describe("the day's ends outside the plan", () => {
  it('offers an arrival on a day with no stay the night before, and a departure on a day with no stay that night', () => {
    // No stays at all: the day arrives at its first stop and leaves its last.
    const s = withStays([ev('a', { pos: 'b', placeId: 'p1' }), ev('nowhere', { pos: 'c' }), ev('b', { pos: 'd', placeId: 'p2' })]);
    const view = buildDay(s, DAY);
    expect(view.ends).toEqual({ arrive: { owner: DAY_OWNER, name: 'p1' }, leave: { owner: { kind: 'event', id: 'b' }, name: 'p2' } });
    expect(openEnd(s, DAY_OWNER)).toEqual({ end: 'arrive', name: 'p1' });
    expect(openEnd(s, { kind: 'event', id: 'b' })).toEqual({ end: 'leave', name: 'p2' });
    // A stop in the middle, an event with no place and an event that is gone are no end.
    expect(openEnd(s, { kind: 'event', id: 'a' })).toBeNull();
    expect(openEnd(s, { kind: 'event', id: 'nowhere' })).toBeNull();
    expect(openEnd(s, { kind: 'event', id: 'gone' })).toBeNull();
  });

  it('offers neither between two nights that have a stay', () => {
    const s = withStays([ev('a', { pos: 'b', placeId: 'p1' })], hotelBothNights());
    expect(buildDay(s, DAY).ends).toEqual({ arrive: null, leave: null });
    expect(openEnd(s, DAY_OWNER)).toBeNull();
    expect(openEnd(s, { kind: 'event', id: 'a' })).toBeNull();
  });

  it('arrives at the stay on a first day with no stops, and leaves the stay on a last day with none', () => {
    const first = withStays([ev('x', { pos: 'b' })], stay('h', { placeId: 'hotel', checkIn: DAY, nights: 1 }));
    expect(buildDay(first, DAY).ends).toEqual({ arrive: { owner: DAY_OWNER, name: 'h' }, leave: null });
    const last = withStays([], stay('h', { placeId: 'hotel', checkIn: YESTERDAY, nights: 1 }));
    expect(buildDay(last, DAY).ends).toEqual({ arrive: null, leave: { owner: DAY_OWNER, name: 'h' } });
    // Nothing on the map at all: there is nowhere to arrive or to leave.
    expect(buildDay(withStays([ev('x', { pos: 'b' })]), DAY).ends).toEqual({ arrive: null, leave: null });
  });

  it('counts a stay with no place on the map as holding its night', () => {
    // The night before is spoken for, so the day does not arrive from outside the plan, even
    // though the line cannot start at a stay that is nowhere.
    const s = withStays([ev('a', { pos: 'b', placeId: 'p1' })], stay('h', { placeId: 'lost', checkIn: YESTERDAY, nights: 2 }));
    const view = buildDay(s, DAY);
    expect(view.wake).toBeNull();
    expect(view.ends).toEqual({ arrive: null, leave: null });
  });

  it('is the same end whether or not transport is saved there', () => {
    const s = withStays([ev('a', { pos: 'b', placeId: 'p1' })]);
    s.days[DAY] = day({ onward: transport({ title: 'Flight in' }) });
    s.events.a = { ...s.events.a!, onward: transport({ title: 'Flight home' }) };
    const view = buildDay(s, DAY);
    expect(view.loose.map((l) => [l.end, l.name, l.transport.title])).toEqual([
      ['arrive', 'p1', 'Flight in'],
      ['leave', 'p1', 'Flight home'],
    ]);
    expect(view.ends).toEqual({ arrive: { owner: DAY_OWNER, name: 'p1' }, leave: { owner: { kind: 'event', id: 'a' }, name: 'p1' } });
  });
});

describe('hopIssue', () => {
  const hop = (over: Partial<Pick<DayHop, 'transport' | 'fits' | 'leaveAt' | 'arriveBy'>> = {}) => ({
    transport: transport({ start: 700, end: 760 }),
    fits: true,
    leaveAt: 660,
    arriveBy: 780,
    ...over,
  });

  it('finds nothing wrong with transport that fits between the two stops', () => {
    expect(hopIssue(hop())).toBeNull();
    // Leaving the moment the stop is over and arriving the moment the next starts is fine.
    expect(hopIssue(hop({ transport: transport({ start: 660, end: 780 }) }))).toBeNull();
  });

  it('has nothing to say about a stretch with nothing saved', () => {
    expect(hopIssue(hop({ transport: null, fits: false, leaveAt: 900 }))).toBeNull();
  });

  it('says a route has moved when it no longer runs between the stops, before anything about times', () => {
    expect(hopIssue(hop({ fits: false }))).toEqual({ kind: 'moved' });
    expect(hopIssue(hop({ fits: false, leaveAt: 720, arriveBy: 700 }))).toEqual({ kind: 'moved' });
  });

  it('says how much too early it leaves, before how late it arrives', () => {
    expect(hopIssue(hop({ leaveAt: 720 }))).toEqual({ kind: 'early', minutes: 20 });
    expect(hopIssue(hop({ leaveAt: 720, arriveBy: 750 }))).toEqual({ kind: 'early', minutes: 20 });
  });

  it('says how late it arrives, from its end or else its rough length', () => {
    expect(hopIssue(hop({ arriveBy: 750 }))).toEqual({ kind: 'late', minutes: 10 });
    expect(hopIssue(hop({ transport: transport({ start: 700, estMin: 90 }) }))).toEqual({ kind: 'late', minutes: 10 });
    expect(hopIssue(hop({ transport: transport({ start: 700, end: 1500 }), arriveBy: 1440 }))).toEqual({ kind: 'late', minutes: 60 });
  });

  it('cannot judge what it has no times for', () => {
    expect(hopIssue(hop({ transport: transport() }))).toBeNull();
    expect(hopIssue(hop({ transport: transport({ estMin: 600 }) }))).toBeNull();
    // A start but no end or length: it cannot be late.
    expect(hopIssue(hop({ transport: transport({ start: 700 }), arriveBy: 701 }))).toBeNull();
    expect(hopIssue(hop({ leaveAt: null, arriveBy: null }))).toBeNull();
  });

  it("reads a day's stretches as the plan stands", () => {
    const s = withStays([
      ev('a', { pos: 'b', start: 600, end: 660, placeId: 'p1', onward: transport({ start: 640, end: 650 }) }),
      ev('b', { pos: 'c', start: 700, end: 760, placeId: 'p2', onward: transport({ start: 770, end: 830 }) }),
      ev('c', { pos: 'd', start: 800, end: 900, placeId: 'far', onward: transport({ route: route(P.p1, P.p2) }) }),
      ev('d', { pos: 'e', start: 1000, end: 1060, placeId: 'p1', onward: transport({ start: 1010, end: 1040 }) }),
      ev('e', { pos: 'f', start: 1200, placeId: 'p2' }),
    ]);
    expect(buildDay(s, DAY).hops.map(hopIssue)).toEqual([{ kind: 'early', minutes: 20 }, { kind: 'late', minutes: 30 }, { kind: 'moved' }, { kind: 'early', minutes: 50 }]);
  });
});

describe('hopOf', () => {
  const s = () => {
    const state = withStays(
      [
        ev('a', { pos: 'b', placeId: 'p1', onward: transport({ title: 'Bus' }) }),
        ev('alt', { pos: 'c', backupOf: 'a', placeId: 'far' }),
        ev('nowhere', { pos: 'd' }),
        ev('b', { pos: 'e', placeId: 'p2' }),
        ev('t', { date: TOMORROW, pos: 'b', placeId: 'far' }),
      ],
      stay('h', { placeId: 'hotel', checkIn: YESTERDAY, nights: 1 }),
      stay('h2', { placeId: 'inn', checkIn: TOMORROW, nights: 1 }),
    );
    state.days[DAY] = day({ onward: transport({ title: 'Taxi' }) });
    return state;
  };

  it("finds an event's stretch and the day's, in the view of the owner's day", () => {
    const found = hopOf(s(), { kind: 'event', id: 'a' });
    expect(found?.index).toBe(1);
    expect(found?.view.date).toBe(DAY);
    expect(found?.hop).toBe(found?.view.hops[1]);
    expect(found?.hop).toMatchObject({ fromPlace: 'p1', toPlace: 'p2', transport: { title: 'Bus' } });
    const morning = hopOf(s(), DAY_OWNER);
    expect(morning?.index).toBe(0);
    expect(morning?.hop).toMatchObject({ fromPlace: 'hotel', toPlace: 'p1', stay: 'from', transport: { title: 'Taxi' } });
  });

  it("looks on the event's own day", () => {
    const found = hopOf(s(), { kind: 'event', id: 't' });
    expect(found?.view.date).toBe(TOMORROW);
    expect(found?.hop).toMatchObject({ fromPlace: 'far', toPlace: 'inn', stay: 'to' });
  });

  it('finds nothing for an owner with no stretch', () => {
    // The last stop of a day with no stay to end in; a backup; an event not on the map; one that does not exist.
    for (const id of ['b', 'alt', 'nowhere', 'gone']) expect(hopOf(s(), { kind: 'event', id })).toBeNull();
    // A day with no stay to wake up in.
    expect(hopOf(s(), { kind: 'day', date: '2030-05-05' })).toBeNull();
    expect(hopOf(s(), { kind: 'day', date: YESTERDAY })).toBeNull();
  });
});

describe('owners', () => {
  const a: HopOwner = { kind: 'event', id: 'a' };

  it('tells two owners apart, and names each', () => {
    expect(sameOwner(a, { kind: 'event', id: 'a' })).toBe(true);
    expect(sameOwner(a, { kind: 'event', id: 'b' })).toBe(false);
    expect(sameOwner(DAY_OWNER, { kind: 'day', date: DAY })).toBe(true);
    expect(sameOwner(DAY_OWNER, { kind: 'day', date: TOMORROW })).toBe(false);
    expect(sameOwner(a, DAY_OWNER)).toBe(false);
    expect(sameOwner(DAY_OWNER, a)).toBe(false);
    // An event whose id looks like a date is still not the day.
    expect(sameOwner({ kind: 'event', id: DAY }, DAY_OWNER)).toBe(false);
    expect(sameOwner(a, null)).toBe(false);
    expect(sameOwner(undefined, a)).toBe(false);
    expect(sameOwner(null, undefined)).toBe(false);
    expect(ownerKey(a)).toBe('event:a');
    expect(ownerKey(DAY_OWNER)).toBe(`day:${DAY}`);
    expect(ownerKey({ kind: 'event', id: DAY })).not.toBe(ownerKey(DAY_OWNER));
  });

  it('finds the transport an owner holds', () => {
    const bus = transport({ title: 'Bus' });
    const taxi = transport({ title: 'Taxi' });
    const s = stateWith([ev('a', { onward: bus }), ev('b')]);
    s.days[DAY] = day({ onward: taxi });
    s.days[TOMORROW] = day({ label: 'Rest' }, TOMORROW);
    expect(transportOf(s, a)).toBe(bus);
    expect(transportOf(s, DAY_OWNER)).toBe(taxi);
    expect(transportOf(s, { kind: 'event', id: 'b' })).toBeNull();
    expect(transportOf(s, { kind: 'event', id: 'gone' })).toBeNull();
    expect(transportOf(s, { kind: 'day', date: TOMORROW })).toBeNull();
    expect(transportOf(s, { kind: 'day', date: '2030-05-05' })).toBeNull();
  });
});

describe('keyAtIndex', () => {
  const morning = (s: ReturnType<typeof stateWith>) => orderDay(s, DAY)[0]!.items;
  const order = (s: ReturnType<typeof stateWith>) => morning(s).map((i) => i.event.id);

  it('drops an open event exactly where asked, even around fixed-time events', () => {
    let s = stateWith([
      ev('open1', { pos: 'b', partId: 'morning' }),
      ev('ten', { pos: 'c', start: 600 }),
      ev('open2', { pos: 'd', partId: 'morning' }),
      ev('eight', { pos: 'e', start: 480 }),
      ev('new', { pos: 'z', partId: 'morning' }),
    ]);
    expect(order(s)).toEqual(['open1', 'eight', 'open2', 'ten', 'new']);
    for (let index = 0; index <= 4; index++) {
      const pos = keyAtIndex(morning(s), index, 'new');
      const moved = applyOp(s, { t: 'event.patch', id: 'new', patch: { pos } });
      const want = ['open1', 'eight', 'open2', 'ten'];
      want.splice(index, 0, 'new');
      expect(order(moved)).toEqual(want);
    }
    s = applyOp(s, { t: 'event.patch', id: 'new', patch: { pos: keyAtEnd(morning(s), 'new') } });
    expect(order(s).at(-1)).toBe('new');
  });

  it('works on an empty group and clamps the index', () => {
    expect(keyAtIndex([], 0)).toBe('i');
    const s = stateWith([ev('a', { pos: 'c', partId: 'morning' })]);
    expect(keyAtIndex(morning(s), 99) > 'c').toBe(true);
    expect(keyAtIndex(morning(s), -3) < 'c').toBe(true);
  });

  it('copes with events that share an order key', () => {
    const s = stateWith([
      ev('a', { pos: 'c', partId: 'morning' }),
      ev('b', { pos: 'c', partId: 'morning' }),
      ev('new', { pos: 'z', partId: 'morning' }),
    ]);
    const moved = applyOp(s, { t: 'event.patch', id: 'new', patch: { pos: keyAtIndex(morning(s), 1, 'new') } });
    // Between two equal keys there is no room, so it lands straight after them.
    expect(order(moved)).toEqual(['a', 'b', 'new']);
  });
});

describe('keyForStart', () => {
  const base = () =>
    stateWith([
      ev('open1', { pos: 'b', partId: 'morning' }),
      ev('nine', { pos: 'c', start: 540 }),
      ev('open2', { pos: 'd', partId: 'morning' }),
      ev('tenfifty', { pos: 'e', start: 650 }),
      ev('new', { pos: 'z', partId: 'evening' }),
    ]);
  const after = (start: number) => {
    const s = base();
    const pos = keyForStart(groupItems(s, DAY, 'morning'), start, 'new');
    const moved = applyOp(s, { t: 'event.patch', id: 'new', patch: { start, pos } });
    return groupItems(moved, DAY, 'morning').map((i) => i.event.id);
  };

  it('sits straight after the last fixed event that starts no later', () => {
    expect(after(600)).toEqual(['open1', 'nine', 'new', 'open2', 'tenfifty']);
    expect(after(655)).toEqual(['open1', 'nine', 'open2', 'tenfifty', 'new']);
  });

  it('sits just ahead of the first fixed event when it is the earliest', () => {
    expect(after(420)).toEqual(['open1', 'new', 'nine', 'open2', 'tenfifty']);
  });

  it('goes to the end of a group with no fixed events', () => {
    const s = stateWith([ev('a', { pos: 'c', partId: 'morning' })]);
    expect(keyForStart(groupItems(s, DAY, 'morning'), 500) > 'c').toBe(true);
  });
});

describe('candidatePlaces', () => {
  it('lists the places nothing uses yet', () => {
    const s = stateWith(
      [ev('a', { placeId: 'used' })],
      [place('used', 35, 139), place('dest', 35.1, 139.1), place('zoo'), place('aquarium'), place('hotel')],
    );
    s.stays.s = { id: 's', name: 's', placeId: 'hotel', checkIn: DAY, nights: 1, cost: null, url: '', notes: '' };
    // A route saved on the way to a place does not use it: a route holds spots, not places.
    s.events.a = { ...s.events.a!, onward: transport({ route: route(s.places.used!, s.places.dest!) }) };
    expect(candidatePlaces(s).map((p) => p.id)).toEqual(['aquarium', 'dest', 'zoo']);
  });
});
