import { describe, expect, it } from 'vitest';
import { DEFAULT_CATEGORIES, DEFAULT_PARTS, NO_BOOKING, buildDay, ownTransport } from '@shared';
import type { Place, Transport, TripEvent, TripState } from '@shared';
import { EVENT_LEAST, EVENT_LINE, EVENT_OPEN, FLOAT_LINE, TRANSPORT_LEAST, TRANSPORT_LINE, boxOf, dragEdge, edgesOf, fitFor, gridRange, layoutDay, startAt, yOf } from './timeline.ts';
import type { DayLayout, GridItem, Span } from './timeline.ts';

const DAY = '2030-05-02';

function trip(events: TripEvent[], over: Partial<Omit<TripState, 'trip'>> & { trip?: Partial<TripState['trip']> } = {}): TripState {
  const { trip: tripOver, ...rest } = over;
  return {
    trip: { id: 't', name: 'Test', tz: 'Asia/Tokyo', startDate: '2030-05-01', endDate: '2030-05-05', currency: 'USD', usesParts: true, parts: DEFAULT_PARTS, categories: DEFAULT_CATEGORIES, ...tripOver },
    days: {},
    events: Object.fromEntries(events.map((e) => [e.id, e])),
    places: {},
    stays: {},
    ...rest,
  };
}

let nextPos = 0;
function ev(id: string, over: Partial<TripEvent> = {}): TripEvent {
  // Each event after the last, so the order they are written in is the day's order.
  const pos = `p${String(++nextPos).padStart(4, '0')}`;
  return { id, date: DAY, pos, partId: null, start: null, end: null, estMin: null, title: id, categoryId: 'activity', placeId: null, backupOf: null, cost: null, booking: NO_BOOKING, url: '', notes: '', ...over };
}

function spot(id: string, lat: number, lng: number): Place {
  return { id, name: id, nameLocal: '', lat, lng, address: '', url: '', notes: '', located: 'manual' };
}
/** Three places a few kilometres apart, so every stretch between them has room for transport. */
const PLACES = { a: spot('a', 35.0, 135.7), b: spot('b', 35.03, 135.75), c: spot('c', 35.06, 135.8) };

const timed = (t: Partial<Transport>): Transport => ({ ...ownTransport('Taxi'), ...t });

/** A grid from 06:00, the first part of the day, so a minute past six is a pixel down. */
const RANGE = { from: 360, to: 1440 };

function lay(state: TripState, spans: (Span | null)[] = []): DayLayout {
  return layoutDay(buildDay(state, DAY), RANGE, spans);
}
const item = (layout: DayLayout, key: string): GridItem => {
  const found = layout.items.find((i) => i.key === key);
  if (!found) throw new Error(`nothing on the grid called ${key}: ${layout.items.map((i) => i.key).join(', ')}`);
  return found;
};
const box = (layout: DayLayout, key: string): [number, number] => [item(layout, key).top, item(layout, key).height];
const share = (layout: DayLayout, key: string): [number, number] => [item(layout, key).left, item(layout, key).width];

describe('gridRange', () => {
  it('starts where the first part of the day does, and ends at midnight', () => {
    expect(gridRange(trip([]))).toEqual({ from: 360, to: 1440 });
  });

  it('starts at seven for a trip with no parts of the day and nothing early', () => {
    expect(gridRange(trip([ev('late', { start: 600 })], { trip: { usesParts: false } }))).toEqual({ from: 420, to: 1440 });
  });

  it('leaves an hour above the earliest clock time, on the hour', () => {
    expect(gridRange(trip([ev('early', { start: 370 })])).from).toBe(300);
    expect(gridRange(trip([ev('dawn', { start: 45 })])).from).toBe(0);
  });

  it('counts saved transport, on an event or on a day', () => {
    const state = trip([ev('a', { start: 600, onward: timed({ start: 250, end: 300 }) })]);
    expect(gridRange(state).from).toBe(180);
    const day = trip([], { days: { [DAY]: { date: DAY, label: '', notes: '', onward: timed({ start: 1400, end: 1500 }) } } });
    expect(gridRange(day).to).toBe(1500);
  });

  it('runs on past midnight to the end of what does, to the hour, and no further than six', () => {
    expect(gridRange(trip([ev('bar', { start: 1380, end: 1530 })])).to).toBe(1560);
    expect(gridRange(trip([ev('long', { start: 1380, end: 2400 })])).to).toBe(1800);
  });

  it('is the same whatever day is asked about: it is the whole trip\'s', () => {
    expect(gridRange(trip([ev('other', { date: '2030-05-04', start: 200 })])).from).toBe(120);
  });
});

describe('startAt', () => {
  it('snaps to the nearest step, or down to the slot under a pointer', () => {
    expect(yOf(600, RANGE)).toBe(240);
    expect(startAt(247, RANGE, 15)).toBe(600);
    expect(startAt(248, RANGE, 15)).toBe(615);
    expect(startAt(269, RANGE, 30, true)).toBe(600);
    expect(startAt(270, RANGE, 30, true)).toBe(630);
  });

  it('stays on the grid and on the day', () => {
    expect(startAt(-40, RANGE, 15)).toBe(360);
    expect(startAt(5000, RANGE, 15)).toBe(1425);
    // The hours after midnight are for what runs past it: nothing starts there.
    expect(startAt(1300, { from: 360, to: 1560 }, 30, true)).toBe(1410);
  });
});

describe('layoutDay: blocks with a clock time', () => {
  it('stand at their time, as tall as they are long', () => {
    const layout = lay(trip([ev('lunch', { start: 720, end: 810 })]));
    expect(box(layout, 'ev-lunch')).toEqual([360, 90]);
    expect(item(layout, 'ev-lunch')).toMatchObject({ timed: true, openEnd: false, left: 0, width: 1, indent: false });
  });

  it('take their rough length when they have no end', () => {
    expect(box(lay(trip([ev('walk', { start: 600, estMin: 50 })])), 'ev-walk')).toEqual([240, 50]);
  });

  it('with neither, stand a little tall with an open foot', () => {
    const layout = lay(trip([ev('checkout', { start: 615 })]));
    expect(box(layout, 'ev-checkout')).toEqual([255, EVENT_OPEN]);
    expect(item(layout, 'ev-checkout').openEnd).toBe(true);
  });

  it('with no known end, stop where the next fixed thing starts', () => {
    const layout = lay(trip([ev('checkout', { start: 615 }), ev('train', { start: 635, end: 700 })]));
    expect(box(layout, 'ev-checkout')).toEqual([255, 20]);
    expect(share(layout, 'ev-checkout')).toEqual([0, 1]);
    expect(share(layout, 'ev-train')).toEqual([0, 1]);
    // A backup beside it is cut to the same height.
    const pair = lay(trip([ev('checkout', { start: 615 }), ev('other', { backupOf: 'checkout' }), ev('train', { start: 635, end: 700 })]));
    expect(box(pair, 'ev-other')).toEqual([255, 20]);
    // Never to less than a block is drawn in.
    expect(box(lay(trip([ev('checkout', { start: 615 }), ev('train', { start: 620, end: 700 })])), 'ev-checkout')).toEqual([255, EVENT_LEAST]);
  });

  it('keep a line of words when they are short and nothing follows closely', () => {
    expect(box(lay(trip([ev('quick', { start: 600, end: 610 })])), 'ev-quick')).toEqual([240, EVENT_LINE]);
  });

  it('give up the line to what starts straight after, down to the least a block is drawn in', () => {
    const layout = lay(trip([ev('quick', { start: 600, end: 610 }), ev('next', { start: 612, end: 700 })]));
    expect(box(layout, 'ev-quick')).toEqual([240, EVENT_LEAST]);
    // Four pixels of overlap would be a clash; this is two blocks a minute apart, so they are not side by side.
    expect(share(layout, 'ev-quick')).toEqual([0, 0.5]);
    const loose = lay(trip([ev('quick', { start: 600, end: 610 }), ev('next', { start: 620, end: 700 })]));
    expect(box(loose, 'ev-quick')).toEqual([240, 20]);
    expect(share(loose, 'ev-quick')).toEqual([0, 1]);
    expect(share(loose, 'ev-next')).toEqual([0, 1]);
  });

  it('are kept on the grid at both ends', () => {
    const layout = layoutDay(buildDay(trip([ev('dawn', { start: 300, end: 400 }), ev('bar', { start: 1410, end: 1500 })]), DAY), RANGE, []);
    expect(box(layout, 'ev-dawn')).toEqual([0, 40]);
    expect(box(layout, 'ev-bar')).toEqual([1050, 30]);
  });
});

describe('layoutDay: blocks with no clock time', () => {
  it('sit under their part of the day, in the day\'s order', () => {
    const layout = lay(trip([ev('a', { partId: 'midday' }), ev('b', { partId: 'midday' }), ev('c', { partId: 'evening' })]));
    expect(box(layout, 'ev-a')).toEqual([300, FLOAT_LINE]);
    expect(box(layout, 'ev-b')).toEqual([300 + FLOAT_LINE, FLOAT_LINE]);
    expect(box(layout, 'ev-c')).toEqual([660, FLOAT_LINE]);
    expect(item(layout, 'ev-a').timed).toBe(false);
    expect(layout.shelf).toEqual([]);
  });

  it('are as tall as they are said to take', () => {
    const layout = lay(trip([ev('temple', { partId: 'morning', estMin: 90 }), ev('stroll', { partId: 'morning' })]));
    expect(box(layout, 'ev-temple')).toEqual([0, 90]);
    expect(box(layout, 'ev-stroll')).toEqual([90, FLOAT_LINE]);
  });

  it('come after whatever is fixed before them in the day\'s order', () => {
    // Listed after the 08:00 event, so under it, not back at six.
    const layout = lay(trip([ev('eight', { start: 480, end: 540 }), ev('after', { partId: 'morning' })]));
    expect(box(layout, 'ev-after')).toEqual([180, FLOAT_LINE]);
  });

  it('run on into the next part when theirs is full, and its own follow them', () => {
    const many = Array.from({ length: 13 }, (_, i) => ev(`m${i}`, { partId: 'morning' }));
    const layout = lay(trip([...many, ev('noon', { partId: 'midday' })]));
    expect(item(layout, 'ev-m12').top).toBe(12 * FLOAT_LINE);
    expect(13 * FLOAT_LINE).toBeGreaterThan(300);
    expect(item(layout, 'ev-noon').top).toBe(13 * FLOAT_LINE);
  });

  it('stand beside a fixed block they have run into', () => {
    const many = Array.from({ length: 5 }, (_, i) => ev(`m${i}`, { partId: 'morning' }));
    const layout = lay(trip([...many, ev('seven', { start: 420, end: 480 })]));
    // The first two are clear of 07:00; the third reaches past it.
    expect(share(layout, 'ev-m1')).toEqual([0, 1]);
    expect(item(layout, 'ev-m2').top).toBe(52);
    expect(item(layout, 'ev-m2').width).toBe(0.5);
    expect(item(layout, 'ev-seven').width).toBe(0.5);
  });

  it('with no part of the day either, go above the grid', () => {
    const layout = lay(trip([ev('whenever'), ev('ten', { start: 600, end: 660 }), ev('someday', { estMin: 60 })]));
    expect(layout.items.map((i) => i.key)).toEqual(['ev-ten']);
    expect(layout.shelf.map((s) => s.id)).toEqual(['whenever', 'someday']);
    expect(layout.shelf[0]!.rows.map((r) => r.kind)).toEqual(['event']);
    expect(layout.shelf[1]).toMatchObject({ index: 1, section: { part: null } });
  });

  it('all go above the grid in a trip with no parts of the day, and what has a time stays on it', () => {
    const state = trip([ev('first'), ev('ten', { start: 600, end: 660 }), ev('last')], { trip: { usesParts: false } });
    const layout = lay(state);
    expect(layout.items.map((i) => i.key)).toEqual(['ev-ten']);
    // Their places in the day's one list, the fixed block between them counted.
    expect(layout.shelf.map((s) => [s.id, s.index])).toEqual([
      ['first', 0],
      ['last', 2],
    ]);
  });

  it('do not move down for a part of the day with nothing in it', () => {
    const layout = lay(trip([ev('a', { partId: 'morning' })]));
    expect(layout.items).toHaveLength(1);
    expect(item(layout, 'ev-a').top).toBe(0);
  });
});

describe('layoutDay: backups', () => {
  it('with no time of its own, one stands beside the fixed event it is for', () => {
    const layout = lay(trip([ev('lunch', { start: 720, end: 780 }), ev('udon', { backupOf: 'lunch' })]));
    expect(box(layout, 'ev-udon')).toEqual(box(layout, 'ev-lunch'));
    expect(share(layout, 'ev-lunch')).toEqual([0, 0.5]);
    expect(share(layout, 'ev-udon')).toEqual([0.5, 0.5]);
    expect(item(layout, 'ev-udon')).toMatchObject({ timed: true, indent: false });
  });

  it('with a time of its own, it stands at it', () => {
    const layout = lay(trip([ev('lunch', { start: 720, end: 780 }), ev('late', { backupOf: 'lunch', start: 810, end: 870 })]));
    expect(box(layout, 'ev-late')).toEqual([450, 60]);
    expect(share(layout, 'ev-late')).toEqual([0, 1]);
  });

  it('under an event with no clock time, it follows it, stepped in', () => {
    const layout = lay(trip([ev('dinner', { partId: 'evening' }), ev('ramen', { backupOf: 'dinner' }), ev('bar', { partId: 'evening' })]));
    expect(box(layout, 'ev-ramen')).toEqual([660 + FLOAT_LINE, FLOAT_LINE]);
    expect(item(layout, 'ev-ramen').indent).toBe(true);
    expect(item(layout, 'ev-bar').top).toBe(660 + 2 * FLOAT_LINE);
  });

  it('goes above the grid with an event that is there', () => {
    const layout = lay(trip([ev('idea'), ev('other', { backupOf: 'idea' })]));
    expect(layout.shelf).toHaveLength(1);
    expect(layout.shelf[0]!.rows.map((r) => (r.kind === 'event' ? r.event.id : r.kind))).toEqual(['idea', 'other']);
  });
});

describe('layoutDay: transport', () => {
  const two = (a: Partial<TripEvent>, b: Partial<TripEvent>) => trip([ev('a', { placeId: 'a', ...a }), ev('b', { placeId: 'b', ...b })], { places: PLACES });

  it('with clock times stands at them, under the stop it leaves', () => {
    const state = two({ start: 600, end: 660 }, { start: 780, end: 840 });
    const view = buildDay(state, DAY);
    expect(view.hops).toHaveLength(1);
    const layout = layoutDay(view, RANGE, [{ start: 670, end: 710 }]);
    expect(layout.items.map((i) => i.key)).toEqual(['ev-a', 'tr-0', 'ev-b']);
    expect(box(layout, 'tr-0')).toEqual([310, 40]);
    expect(item(layout, 'tr-0')).toMatchObject({ timed: true, slim: false, left: 0, width: 1 });
  });

  it('that is short keeps a line of words where there is room for one', () => {
    const layout = layoutDay(buildDay(two({ start: 600, end: 660 }, { start: 780, end: 840 }), DAY), RANGE, [{ start: 660, end: 668 }]);
    expect(box(layout, 'tr-0')).toEqual([300, TRANSPORT_LINE]);
    expect(item(layout, 'tr-0').slim).toBe(false);
  });

  it('that is short is its strip alone when the next stop is close behind it', () => {
    const layout = layoutDay(buildDay(two({ start: 600, end: 660 }, { start: 670, end: 730 }), DAY), RANGE, [{ start: 660, end: 668 }]);
    expect(box(layout, 'tr-0')).toEqual([300, 10]);
    expect(item(layout, 'tr-0').slim).toBe(true);
    // Neither stop gives up any width for it.
    expect(share(layout, 'ev-b')).toEqual([0, 1]);
    const none = layoutDay(buildDay(two({ start: 600, end: 660 }, { start: 662, end: 730 }), DAY), RANGE, [{ start: 660, end: 661 }]);
    expect(item(none, 'tr-0').height).toBe(TRANSPORT_LEAST);
    expect(share(none, 'ev-b')).toEqual([0, 1]);
  });

  it('that would make the next stop late stands beside it', () => {
    const layout = layoutDay(buildDay(two({ start: 600, end: 660 }, { start: 690, end: 750 }), DAY), RANGE, [{ start: 660, end: 720 }]);
    expect(share(layout, 'tr-0')).toEqual([0, 0.5]);
    expect(share(layout, 'ev-b')).toEqual([0.5, 0.5]);
    expect(share(layout, 'ev-a')).toEqual([0, 1]);
  });

  it('with no clock times follows the block it is listed under', () => {
    const state = two({ partId: 'morning' }, { partId: 'morning' });
    const layout = layoutDay(buildDay(state, DAY), RANGE, [null]);
    expect(layout.items.map((i) => [i.key, i.top, i.height])).toEqual([
      ['ev-a', 0, FLOAT_LINE],
      ['tr-0', FLOAT_LINE, TRANSPORT_LINE],
      ['ev-b', FLOAT_LINE + TRANSPORT_LINE, FLOAT_LINE],
    ]);
    expect(item(layout, 'tr-0').timed).toBe(false);
  });

  it('with no clock times, listed above the fixed stop it arrives at, ends where that starts', () => {
    // A block with no place between the two stops: the stretch is listed above the stop it arrives at.
    const state = trip([ev('a', { placeId: 'a', start: 480, end: 540 }), ev('errand', { partId: 'morning' }), ev('b', { placeId: 'b', start: 600, end: 660 })], { places: PLACES });
    const view = buildDay(state, DAY);
    expect(view.sections[0]!.entries.at(-1)!.rows.map((r) => r.kind)).toEqual(['transport', 'event']);
    const layout = layoutDay(view, RANGE, [null]);
    expect(box(layout, 'ev-errand')).toEqual([180, FLOAT_LINE]);
    expect(box(layout, 'tr-0')).toEqual([240 - TRANSPORT_LINE, TRANSPORT_LINE]);
  });

  it('between two stops that are above the grid is above it with them, unless it has clock times', () => {
    const state = trip([ev('a', { placeId: 'a' }), ev('b', { placeId: 'b' })], { places: PLACES });
    const without = layoutDay(buildDay(state, DAY), RANGE, [null]);
    expect(without.items).toEqual([]);
    expect(without.shelf.map((entry) => entry.rows.map((r) => r.kind))).toEqual([['event', 'transport'], ['event']]);
    const layout = layoutDay(buildDay(state, DAY), RANGE, [{ start: 560, end: 600 }]);
    expect(layout.shelf.map((entry) => entry.rows.map((r) => r.kind))).toEqual([['event'], ['event']]);
    expect(box(layout, 'tr-0')).toEqual([200, 40]);
  });

  it('saved where no stretch runs still shows: at its times, or with its event', () => {
    const state = trip([ev('last', { placeId: 'a', start: 600, end: 660, onward: timed({ start: 700, end: 760 }) })], { places: PLACES });
    const view = buildDay(state, DAY);
    expect(view.loose).toHaveLength(1);
    expect(box(layoutDay(view, RANGE, []), 'loose-0')).toEqual([340, 60]);
    const open = trip([ev('last', { placeId: 'a', start: 600, end: 660, onward: ownTransport('Taxi') })], { places: PLACES });
    expect(box(layoutDay(buildDay(open, DAY), RANGE, []), 'loose-0')).toEqual([300, TRANSPORT_LINE]);
  });

  it('to the night\'s stay, with no clock times, comes after the day\'s last block', () => {
    const state = trip([ev('a', { placeId: 'a', start: 600, end: 660 }), ev('dinner', { partId: 'evening' })], {
      places: PLACES,
      stays: { s: { id: 's', name: 'Inn', placeId: 'c', checkIn: DAY, nights: 1, cost: null, url: '', notes: '' } },
    });
    const view = buildDay(state, DAY);
    expect(view.tail.map((r) => r.kind)).toEqual(['transport']);
    const layout = layoutDay(view, RANGE, [null]);
    expect(layout.tail).toEqual([]);
    expect(box(layout, 'tr-0')).toEqual([660 + FLOAT_LINE, TRANSPORT_LINE]);
  });

  it('between two stays on a day with nothing else goes above the grid', () => {
    const state = trip([], {
      places: PLACES,
      stays: {
        s1: { id: 's1', name: 'Inn', placeId: 'a', checkIn: '2030-05-01', nights: 1, cost: null, url: '', notes: '' },
        s2: { id: 's2', name: 'Lodge', placeId: 'c', checkIn: DAY, nights: 1, cost: null, url: '', notes: '' },
      },
    });
    const layout = layoutDay(buildDay(state, DAY), RANGE, [null]);
    expect(layout.items).toEqual([]);
    expect(layout.tail.map((r) => r.kind)).toEqual(['transport']);
    expect(layoutDay(buildDay(state, DAY), RANGE, [{ start: 540, end: 600 }]).items.map((i) => i.key)).toEqual(['tr-0']);
  });
});

describe('layoutDay: side by side', () => {
  it('two that overlap share the width; one that only meets another does not', () => {
    const layout = lay(trip([ev('a', { start: 600, end: 690 }), ev('b', { start: 660, end: 720 }), ev('c', { start: 720, end: 780 })]));
    expect(share(layout, 'ev-a')).toEqual([0, 0.5]);
    expect(share(layout, 'ev-b')).toEqual([0.5, 0.5]);
    expect(share(layout, 'ev-c')).toEqual([0, 1]);
  });

  it('a block spreads over the columns nothing beside it uses', () => {
    // b and c both overlap a, and each other; d overlaps only a, so it has the two columns beside it.
    const layout = lay(trip([ev('a', { start: 600, end: 840 }), ev('b', { start: 600, end: 700 }), ev('c', { start: 630, end: 720 }), ev('d', { start: 750, end: 800 })]));
    expect(share(layout, 'ev-a')).toEqual([0, 1 / 3]);
    expect(share(layout, 'ev-b')).toEqual([1 / 3, 1 / 3]);
    expect(share(layout, 'ev-c')).toEqual([2 / 3, 1 / 3]);
    expect(share(layout, 'ev-d')).toEqual([1 / 3, 2 / 3]);
  });

  it('no two boxes in one column cover each other, whatever the day', () => {
    // A day made from a fixed seed: fixed blocks, blocks under parts, backups and short ones.
    let seed = 7;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const parts = ['morning', 'midday', 'afternoon', 'evening', 'night'];
    for (let round = 0; round < 40; round++) {
      const events: TripEvent[] = [];
      const count = 3 + rand(14);
      for (let i = 0; i < count; i++) {
        const kind = rand(4);
        if (kind === 0) events.push(ev(`e${i}`, { partId: parts[rand(5)]!, estMin: rand(3) === 0 ? 20 + rand(100) : null }));
        else {
          const start = 360 + rand(60) * 15;
          events.push(ev(`e${i}`, { start, end: kind === 1 ? null : start + 5 + rand(40) * 5 }));
        }
        if (rand(6) === 0) events.push(ev(`b${i}`, { backupOf: `e${i}` }));
      }
      const layout = lay(trip(events));
      for (const a of layout.items) {
        expect(a.left).toBeGreaterThanOrEqual(0);
        expect(a.left + a.width).toBeLessThanOrEqual(1 + 1e-9);
        expect(a.top).toBeGreaterThanOrEqual(0);
        expect(a.top + a.height).toBeLessThanOrEqual(1080);
        for (const b of layout.items) {
          if (a === b) continue;
          const across = a.left < b.left + b.width - 1e-9 && b.left < a.left + a.width - 1e-9;
          const down = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
          if (across) expect(down, `${a.key} over ${b.key} in round ${round}`).toBeLessThanOrEqual(2);
        }
      }
    }
  });
});

describe('layoutDay: what it gives back', () => {
  it('is in the day\'s order, with each event\'s place in its part of the day', () => {
    const layout = lay(trip([ev('nine', { start: 540, end: 600 }), ev('loose', { partId: 'morning' }), ev('noon', { start: 720, end: 780 })]));
    expect(layout.items.map((i) => [i.key, i.section?.part?.id, i.index])).toEqual([
      ['ev-nine', 'morning', 0],
      ['ev-loose', 'morning', 1],
      ['ev-noon', 'midday', 0],
    ]);
  });

  it('leaves out free time and warnings: they are the room between the blocks', () => {
    const view = buildDay(trip([ev('a', { start: 600, end: 660 }), ev('b', { start: 780, end: 840 })]), DAY);
    expect(view.rows.some((r) => r.kind === 'free')).toBe(true);
    expect(layoutDay(view, RANGE, []).items.map((i) => i.row.kind)).toEqual(['event', 'event']);
  });
});

describe('edgesOf: which edges of a block can be dragged', () => {
  const edges = (layout: DayLayout, key: string) => edgesOf(item(layout, key));

  it('a block with a clock time by both, one with none by its foot only', () => {
    const layout = lay(trip([ev('ten', { start: 600, end: 660 }), ev('open', { start: 720 }), ev('loose', { partId: 'evening' })]));
    expect(edges(layout, 'ev-ten')).toEqual(['start', 'end']);
    expect(edges(layout, 'ev-open')).toEqual(['start', 'end']);
    expect(edges(layout, 'ev-loose')).toEqual(['end']);
  });

  it('a backup standing in its event\'s box by neither; one with a time or a place of its own as any block', () => {
    const layout = lay(trip([ev('lunch', { start: 720, end: 780 }), ev('udon', { backupOf: 'lunch' }), ev('late', { backupOf: 'lunch', start: 810, end: 870 })]));
    expect(edges(layout, 'ev-udon')).toEqual([]);
    expect(edges(layout, 'ev-late')).toEqual(['start', 'end']);
    const loose = lay(trip([ev('dinner', { partId: 'evening' }), ev('ramen', { backupOf: 'dinner' })]));
    expect(edges(loose, 'ev-ramen')).toEqual(['end']);
  });

  it('transport by neither', () => {
    const state = trip([ev('a', { placeId: 'a', start: 600, end: 660 }), ev('b', { placeId: 'b', start: 780, end: 840 })], { places: PLACES });
    const layout = layoutDay(buildDay(state, DAY), RANGE, [{ start: 670, end: 710 }]);
    expect(edgesOf(item(layout, 'tr-0'))).toEqual([]);
  });
});

describe('dragEdge: what dragging an edge to a minute changes', () => {
  const fixed = { start: 600, end: 720, estMin: null };
  const rough = { start: 600, end: null, estMin: 90 };
  const open = { start: 600, end: null, estMin: null };
  const loose = { start: null, end: null, estMin: null };

  it('the foot of a block with an end: its end, to the quarter hour', () => {
    expect(dragEdge(fixed, 'end', 767, RANGE)).toEqual({ end: 765 });
    expect(dragEdge(fixed, 'end', 773, RANGE)).toEqual({ end: 780 });
    expect(dragEdge(fixed, 'end', 640, RANGE)).toEqual({ end: 645 });
  });

  it('the top: its start, and the end stays', () => {
    expect(dragEdge(fixed, 'start', 538, RANGE)).toEqual({ start: 540 });
    expect(dragEdge(fixed, 'start', 652, RANGE)).toEqual({ start: 645 });
  });

  it('never shorter than a step, whichever edge is pulled past the other', () => {
    expect(dragEdge(fixed, 'end', 300, RANGE)).toEqual({ end: 615 });
    expect(dragEdge(fixed, 'start', 1300, RANGE)).toEqual({ start: 705 });
  });

  it('never off the grid', () => {
    expect(dragEdge(fixed, 'start', 100, RANGE)).toEqual({ start: 360 });
    expect(dragEdge(fixed, 'end', 5000, RANGE)).toEqual({ end: 1440 });
    // A grid that runs on past midnight lets an end go there; a start stays on its day.
    expect(dragEdge(fixed, 'end', 1500, { from: 360, to: 1560 })).toEqual({ end: 1500 });
    expect(dragEdge({ start: 1380, end: 1530, estMin: null }, 'start', 1500, { from: 360, to: 1560 })).toEqual({ start: 1425 });
  });

  it('nothing, when the edge is where it was', () => {
    expect(dragEdge(fixed, 'end', 722, RANGE)).toBeNull();
    expect(dragEdge(fixed, 'start', 596, RANGE)).toBeNull();
    expect(dragEdge(rough, 'end', 688, RANGE)).toBeNull();
  });

  it('a rough length and no end: the foot changes the rough length, in whole steps', () => {
    expect(dragEdge(rough, 'end', 741, RANGE)).toEqual({ estMin: 135 });
    expect(dragEdge(rough, 'end', 600, RANGE)).toEqual({ estMin: 15 });
    // Whole steps of length, not of the clock, when it starts off the quarter hour.
    expect(dragEdge({ start: 610, end: null, estMin: 60 }, 'end', 700, RANGE)).toEqual({ estMin: 90 });
  });

  it('a rough length and no end: the top changes the start, and the length so the foot stays', () => {
    expect(dragEdge(rough, 'start', 630, RANGE)).toEqual({ start: 630, estMin: 60 });
    expect(dragEdge(rough, 'start', 900, RANGE)).toEqual({ start: 675, estMin: 15 });
  });

  it('a start and nothing else: the foot gives it an end, and the top moves it', () => {
    expect(dragEdge(open, 'end', 655, RANGE)).toEqual({ end: 660 });
    expect(dragEdge(open, 'start', 700, RANGE)).toEqual({ start: 705 });
    expect(dragEdge(open, 'start', 1439, RANGE)).toEqual({ start: 1425 });
  });

  it('no clock time: the foot changes the rough length from where the block stands, and there is no top', () => {
    expect(dragEdge(loose, 'end', 426 + 52, RANGE, 426)).toEqual({ estMin: 45 });
    expect(dragEdge({ ...loose, estMin: 90 }, 'end', 426 + 30, RANGE, 426)).toEqual({ estMin: 30 });
    expect(dragEdge(loose, 'end', 3000, RANGE, 1400)).toEqual({ estMin: 30 });
    expect(dragEdge(loose, 'start', 500, RANGE, 426)).toBeNull();
  });

  it('nothing, when there is no room for a step', () => {
    expect(dragEdge(loose, 'end', 3000, RANGE, 1430)).toBeNull();
    expect(dragEdge({ start: 1430, end: null, estMin: null }, 'end', 1500, RANGE)).toBeNull();
    expect(dragEdge({ start: 365, end: 370, estMin: null }, 'start', 100, RANGE)).toBeNull();
  });
});

describe('boxOf: the box of a block while an edge is dragged', () => {
  it('stands at its start, as tall as it is long', () => {
    expect(boxOf({ start: 600, end: 765, estMin: null }, RANGE, 0)).toEqual({ top: 240, height: 165 });
    expect(boxOf({ start: 600, end: null, estMin: 45 }, RANGE, 0)).toEqual({ top: 240, height: 45 });
    expect(boxOf({ start: 600, end: null, estMin: null }, RANGE, 0)).toEqual({ top: 240, height: EVENT_OPEN });
  });

  it('is never less than a block is drawn in, nor past the end of the grid', () => {
    expect(boxOf({ start: 600, end: 610, estMin: null }, RANGE, 0)).toEqual({ top: 240, height: EVENT_LEAST });
    expect(boxOf({ start: 1380, end: 1500, estMin: null }, RANGE, 0)).toEqual({ top: 1020, height: 60 });
  });

  it('with no clock time stays where it stood', () => {
    expect(boxOf({ start: null, end: null, estMin: 75 }, RANGE, 66)).toEqual({ top: 66, height: 75 });
    expect(boxOf({ start: null, end: null, estMin: null }, RANGE, 66)).toEqual({ top: 66, height: FLOAT_LINE });
  });
});

describe('fitFor', () => {
  it('says how much a block of a height can show', () => {
    expect([16, 21, 22, 41, 42, 63, 64, 200].map(fitFor)).toEqual(['tiny', 'tiny', 'line', 'line', 'two', 'two', 'full', 'full']);
  });
});
