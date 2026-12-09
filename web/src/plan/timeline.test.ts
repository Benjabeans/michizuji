import { describe, expect, it } from 'vitest';
import { DEFAULT_CATEGORIES, DEFAULT_PARTS, NO_BOOKING, buildDay, ownTransport } from '@shared';
import type { Place, Transport, TripEvent, TripState } from '@shared';
import { EVENT_LEAST, EVENT_LINE, EVENT_OPEN, FLOAT_LINE, HOUR_PX, HOUR_PX_MAX, HOUR_PX_MIN, MAX_END, TRANSPORT_LEAST, TRANSPORT_LINE, boxOf, dragEdge, edgesOf, fitFor, gridRange, hourPxOf, layoutDay, openingHour, slotMin, startAt, yOf, zoomBy } from './timeline.ts';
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
const RANGE = { from: 360, to: 1440, px: 1 };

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
  it('runs on to the end of the hour that a way found for the night is over in', () => {
    const empty = trip([]);
    expect(gridRange(empty, HOUR_PX, 1530)).toEqual({ from: 0, to: 1560, px: 1 });
    expect(gridRange(empty, HOUR_PX, 1500).to).toBe(1500);
    expect(gridRange(empty, HOUR_PX, 1501).to).toBe(1560);
    expect(gridRange(empty, 120, 1530)).toEqual({ from: 0, to: 1560, px: 2 });
    // No further than the grid ever goes, and never short of the whole day.
    expect(gridRange(empty, HOUR_PX, MAX_END + 200).to).toBe(MAX_END);
    expect(gridRange(empty, HOUR_PX, 600).to).toBe(1440);
    expect(gridRange(empty, HOUR_PX, 0).to).toBe(1440);
  });

  it('changes nothing for a way found that is over before what is planned', () => {
    const late = trip([ev('bar', { start: 1380, end: 1530 })]);
    expect(gridRange(late, HOUR_PX, 1450)).toEqual(gridRange(late));
    expect(gridRange(late, HOUR_PX, 1560)).toEqual(gridRange(late));
    expect(gridRange(late, HOUR_PX, 1561).to).toBe(1620);
  });

  it('is the whole day, midnight to midnight, whatever is planned', () => {
    expect(gridRange(trip([]))).toEqual({ from: 0, to: 1440, px: 1 });
    expect(gridRange(trip([ev('late', { start: 600 })], { trip: { usesParts: false } }))).toEqual({ from: 0, to: 1440, px: 1 });
    expect(gridRange(trip([ev('dawn', { start: 45 })]))).toEqual({ from: 0, to: 1440, px: 1 });
  });

  it('runs on past midnight to the end of what does, to the hour, and no further than six', () => {
    expect(gridRange(trip([ev('bar', { start: 1380, end: 1530 })])).to).toBe(1560);
    expect(gridRange(trip([ev('long', { start: 1380, end: 2400 })])).to).toBe(1800);
  });

  it('ends on the hour that what runs latest ends in, and not an hour later when that is on the hour', () => {
    expect(gridRange(trip([ev('bar', { start: 1380, end: 1500 })])).to).toBe(1500);
    expect(gridRange(trip([ev('bar', { start: 1380, end: 1501 })])).to).toBe(1560);
    // By its rough length when it has no end; half an hour when it has neither.
    expect(gridRange(trip([ev('bar', { start: 1400, estMin: 90 })])).to).toBe(1500);
    expect(gridRange(trip([ev('late', { start: 1430 })])).to).toBe(1500);
    expect(gridRange(trip([ev('late', { start: 1410 })])).to).toBe(1440);
  });

  it('shows the same hours at every zoom, and takes the height of an hour as the grid can use it', () => {
    const state = trip([ev('bar', { start: 1380, end: 1530 })]);
    for (const hourPx of [HOUR_PX_MIN, 61, HOUR_PX, HOUR_PX_MAX]) expect(gridRange(state, hourPx)).toMatchObject({ from: 0, to: 1560 });
    expect(gridRange(state, 61).px).toBe(62 / 60);
    expect(gridRange(state, Number.NaN).px).toBe(1);
  });

  it('counts saved transport that runs past midnight, on an event or on a day', () => {
    expect(gridRange(trip([ev('a', { start: 600, inbound: timed({ start: 1400, end: 1470 }) })])).to).toBe(1500);
    const day = trip([], { days: { [DAY]: { date: DAY, label: '', notes: '', outbound: timed({ start: 1400, end: 1500 }) } } });
    expect(gridRange(day).to).toBe(1500);
  });
});

describe('openingHour', () => {
  it('is where the first part of the day starts, for a trip with nothing earlier', () => {
    expect(openingHour(trip([]))).toBe(360);
  });

  it('is seven for a trip with no parts of the day and nothing early', () => {
    expect(openingHour(trip([ev('late', { start: 600 })], { trip: { usesParts: false } }))).toBe(420);
  });

  it('leaves an hour above the earliest clock time, on the hour', () => {
    expect(openingHour(trip([ev('early', { start: 370 })]))).toBe(300);
    expect(openingHour(trip([ev('dawn', { start: 45 })]))).toBe(0);
    // Eight o'clock leaves seven above it; a minute earlier is in the hour before.
    const plain = { trip: { usesParts: false } };
    expect(openingHour(trip([ev('eight', { start: 480 })], plain))).toBe(420);
    expect(openingHour(trip([ev('early', { start: 479 })], plain))).toBe(360);
  });

  it('opens on the hour a first part of the day starts in, whatever order the parts are listed in', () => {
    const parts = [
      { id: 'late', name: 'Late', from: 15 * 60 },
      { id: 'early', name: 'Early', from: 6 * 60 + 30 },
    ];
    expect(openingHour(trip([], { trip: { parts } }))).toBe(360);
    // Parts that are switched on with none to show are no parts.
    expect(openingHour(trip([], { trip: { parts: [] } }))).toBe(420);
    expect(openingHour(trip([], { trip: { parts, usesParts: false } }))).toBe(420);
  });

  it('counts saved transport, on an event or on a day', () => {
    expect(openingHour(trip([ev('a', { start: 600, inbound: timed({ start: 250, end: 300 }) })]))).toBe(180);
    const day = trip([], { days: { [DAY]: { date: DAY, label: '', notes: '', outbound: timed({ start: 200, end: 260 }) } } });
    expect(openingHour(day)).toBe(120);
  });

  it('is the same whatever day is asked about: it is the whole trip\'s', () => {
    expect(openingHour(trip([ev('other', { date: '2030-05-04', start: 200 })]))).toBe(120);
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
    expect(startAt(1300, { from: 360, to: 1560, px: 1 }, 30, true)).toBe(1410);
  });
});

describe('the zoom', () => {
  it('opens at a pixel to the minute, and gives the range its scale', () => {
    expect(HOUR_PX).toBe(60);
    expect(gridRange(trip([])).px).toBe(1);
    expect(gridRange(trip([]), 120)).toEqual({ from: 0, to: 1440, px: 2 });
    expect(gridRange(trip([]), 30).px).toBe(0.5);
  });

  it('keeps an hour within its range and even, so hours and half hours are on whole pixels', () => {
    expect(hourPxOf(61)).toBe(62);
    expect(hourPxOf(60.9)).toBe(60);
    expect(hourPxOf(3)).toBe(HOUR_PX_MIN);
    expect(hourPxOf(9000)).toBe(HOUR_PX_MAX);
    expect(hourPxOf(Number.NaN)).toBe(HOUR_PX);
    expect(gridRange(trip([]), 9000).px).toBe(HOUR_PX_MAX / 60);
    for (const hourPx of [24, 26, 50, 62, 110, 240]) {
      const range = gridRange(trip([]), hourPx);
      expect(yOf(60, range)).toBe(hourPx);
      expect(yOf(30, range)).toBe(hourPx / 2);
      expect(yOf(1440, range)).toBe(24 * hourPx);
    }
  });

  it('zooms in as the wheel turns away, out as it turns back, and stops at each end', () => {
    expect(zoomBy(60, -100)).toBeGreaterThan(60);
    expect(zoomBy(60, 100)).toBeLessThan(60);
    // There and back again is where it started.
    expect(zoomBy(zoomBy(60, -100), 100)).toBeCloseTo(60, 6);
    expect(zoomBy(HOUR_PX_MAX, -100)).toBe(HOUR_PX_MAX);
    expect(zoomBy(HOUR_PX_MIN, 100)).toBe(HOUR_PX_MIN);
    // A wheel that counts in lines turns as far as one that counts in px.
    expect(zoomBy(60, -3, 1)).toBeCloseTo(zoomBy(60, -99), 6);
  });

  it('adds up the small steps of a pinch, which alone would each round away', () => {
    expect(hourPxOf(zoomBy(60, -1))).toBe(60);
    let exact = 60;
    for (let i = 0; i < 20; i++) exact = zoomBy(exact, -1);
    expect(hourPxOf(exact)).toBeGreaterThan(70);
  });

  it('puts every minute on a whole pixel and reads a pixel back as its time', () => {
    const range = { from: 0, to: 1440, px: 110 / 60 };
    expect(yOf(600, range)).toBe(1100);
    expect(yOf(605, range)).toBe(1109);
    expect(startAt(1100, range, 15)).toBe(600);
    expect(startAt(1100 + 20, range, 15)).toBe(615);
    expect(startAt(1100 + 50, range, 30, true)).toBe(600);
    expect(startAt(99999, range, 15)).toBe(1425);
  });

  it('draws a block as tall as it is long at the scale, from where its start is', () => {
    const state = trip([ev('walk', { start: 600, end: 690 }), ev('open', { start: 900 }), ev('rough', { partId: 'evening', estMin: 60 })]);
    const far = layoutDay(buildDay(state, DAY), { from: 0, to: 1440, px: 2 }, []);
    expect(box(far, 'ev-walk')).toEqual([1200, 180]);
    // No known end: half an hour at the scale.
    expect(box(far, 'ev-open')).toEqual([1800, 60]);
    expect(box(far, 'ev-rough')[1]).toBe(120);
    const near = layoutDay(buildDay(state, DAY), { from: 0, to: 1440, px: 0.5 }, []);
    expect(box(near, 'ev-walk')).toEqual([300, 45]);
    // Zoomed out, it is never shorter than it first was, and a short block keeps its line.
    expect(box(near, 'ev-open')).toEqual([450, EVENT_OPEN]);
    expect(box(near, 'ev-rough')[1]).toBe(30);
    expect(box(layoutDay(buildDay(trip([ev('quick', { start: 600, end: 615 })]), DAY), { from: 0, to: 1440, px: 0.5 }, []), 'ev-quick')).toEqual([300, EVENT_LINE]);
  });

  it('draws a block whose edge is dragged at the scale too', () => {
    const range = { from: 0, to: 1440, px: 2 };
    expect(boxOf({ start: 600, end: 690, estMin: null }, range, 0)).toEqual({ top: 1200, height: 180 });
    expect(boxOf({ start: 600, end: null, estMin: null }, range, 0)).toEqual({ top: 1200, height: 60 });
    expect(boxOf({ start: null, end: null, estMin: 45 }, range, 66)).toEqual({ top: 66, height: 90 });
  });

  it('offers a half-hour slot, or a whole hour where half would be too thin', () => {
    expect(slotMin({ from: 0, to: 1440, px: 1 })).toBe(30);
    expect(slotMin({ from: 0, to: 1440, px: 4 })).toBe(30);
    expect(slotMin({ from: 0, to: 1440, px: 40 / 60 })).toBe(30);
    expect(slotMin({ from: 0, to: 1440, px: 38 / 60 })).toBe(60);
    expect(slotMin({ from: 0, to: 1440, px: 0.4 })).toBe(60);
  });

  it('never offers a slot too thin to read, at any height the grid can give an hour', () => {
    for (let hourPx = HOUR_PX_MIN; hourPx <= HOUR_PX_MAX; hourPx += 2) {
      const range = gridRange(trip([]), hourPx);
      expect(yOf(slotMin(range), range), `${hourPx}px an hour`).toBeGreaterThanOrEqual(20);
    }
  });

  it('rounds a height to the nearest even one, at most a pixel away, inside the range', () => {
    for (let value = HOUR_PX_MIN; value <= HOUR_PX_MAX; value += 0.25) {
      const hourPx = hourPxOf(value);
      expect(hourPx % 2).toBe(0);
      expect(Math.abs(hourPx - value)).toBeLessThanOrEqual(1);
    }
    expect([23, 24, 25, 239, 241, -10].map(hourPxOf)).toEqual([24, 24, 26, 240, 240, 24]);
  });

  it('opens at the first height when what it is given is not a number it can use', () => {
    for (const value of [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN, '120' as never, null as never]) expect(hourPxOf(value)).toBe(HOUR_PX);
  });

  it('does not turn at all for no turn', () => {
    expect(zoomBy(73.5, 0)).toBe(73.5);
    expect(zoomBy(73.5, 0, 2)).toBe(73.5);
    // A height from outside the range comes back inside it.
    expect(zoomBy(500, 0)).toBe(HOUR_PX_MAX);
    expect(zoomBy(10, 0)).toBe(HOUR_PX_MIN);
  });

  // A rate that dropped for big steps once made a turn of 40px zoom less than one of 39px.
  it('zooms at least as far for a bigger turn as for a smaller one', () => {
    for (let dy = 1; dy <= 300; dy++) {
      expect(zoomBy(60, -dy), `in, ${dy}px`).toBeGreaterThanOrEqual(zoomBy(60, -(dy - 1)));
      expect(zoomBy(60, dy), `out, ${dy}px`).toBeLessThanOrEqual(zoomBy(60, dy - 1));
    }
  });

  it('counts each px of a step a hundredth, up to a fifth for a step of 20px or more', () => {
    expect(zoomBy(60, -1)).toBeCloseTo(60 * Math.exp(0.01), 10);
    expect(zoomBy(60, -10)).toBeCloseTo(60 * Math.exp(0.1), 10);
    expect(zoomBy(60, -20)).toBeCloseTo(60 * Math.exp(0.2), 10);
    // Past that a step goes no further: a notch of a wheel, a page, a line or two.
    const most = zoomBy(60, -20);
    for (const [dy, mode] of [[-21, 0], [-100, 0], [-300, 0], [-1, 1], [-3, 1], [-1, 2]] as const) expect(zoomBy(60, dy, mode), `${dy} in mode ${mode}`).toBe(most);
    for (let dy = 20; dy <= 300; dy++) expect(zoomBy(60, -dy), `${dy}px`).toBe(most);
    // So a notch of a wheel takes an hour from 60px to the next height but two: 73.3, read as 74.
    expect(hourPxOf(zoomBy(60, -100))).toBe(74);
  });

  it('zooms out as far as it zooms in for the same turn', () => {
    for (let dy = 0; dy <= 300; dy += 0.5) {
      expect(zoomBy(60, -dy) * zoomBy(60, dy), `${dy}px`).toBeCloseTo(3600, 8);
      expect(zoomBy(zoomBy(60, -dy), dy), `${dy}px`).toBeCloseTo(60, 8);
    }
    expect(zoomBy(60, 20)).toBeCloseTo(60 * Math.exp(-0.2), 10);
    expect(zoomBy(60, 300)).toBe(zoomBy(60, 20));
  });

  it('reads a drop on any quarter hour back as that quarter hour, at every height', () => {
    for (let hourPx = HOUR_PX_MIN; hourPx <= HOUR_PX_MAX; hourPx += 2) {
      const range = gridRange(trip([]), hourPx);
      for (let min = 0; min < 1440; min += 15) expect(startAt(yOf(min, range), range, 15), `${min} at ${hourPx}px an hour`).toBe(min);
    }
  });

  // At 46px an hour the line of 1:00 is drawn at y = 46, but 46 / (46 / 60) is 59.999…: a press
  // on a line once read as the slot before at 238 of the 5040 slot lines across the zoom range.
  it('offers the slot whose line is under the pointer, at every height', () => {
    for (let hourPx = HOUR_PX_MIN; hourPx <= HOUR_PX_MAX; hourPx += 2) {
      const range = gridRange(trip([]), hourPx);
      const step = slotMin(range);
      for (let min = 0; min < 1440; min += step) expect(startAt(yOf(min, range), range, step, true), `${min} at ${hourPx}px an hour`).toBe(min);
    }
  });

  it('offers the slot before to a press half a pixel above a line, at every height', () => {
    for (let hourPx = HOUR_PX_MIN; hourPx <= HOUR_PX_MAX; hourPx += 2) {
      const range = gridRange(trip([]), hourPx);
      const step = slotMin(range);
      for (let min = step; min < 1440; min += step) expect(startAt(yOf(min, range) - 0.5, range, step, true), `${min} at ${hourPx}px an hour`).toBe(min - step);
    }
  });

  it('offers the slot under the pointer just inside its line and just above the next', () => {
    const range = gridRange(trip([]), 46);
    // The 1:00 slot runs from y = 46 to 68.
    expect(startAt(46.5, range, 30, true)).toBe(60);
    expect(startAt(68.5, range, 30, true)).toBe(60);
    expect(startAt(69.5, range, 30, true)).toBe(90);
  });

  it('lays blocks with no clock time, and transport, at the scale', () => {
    const range = { from: 0, to: 1440, px: 2 };
    // Under the morning, which starts at six: 720px down.
    const floating = layoutDay(buildDay(trip([ev('stroll', { partId: 'morning', estMin: 45 }), ev('coffee', { partId: 'morning' })]), DAY), range, []);
    expect(box(floating, 'ev-stroll')).toEqual([720, 90]);
    expect(box(floating, 'ev-coffee')).toEqual([810, FLOAT_LINE]);
    // At a scale that splits a pixel, a rough length is rounded to a whole one.
    const odd = layoutDay(buildDay(trip([ev('stroll', { partId: 'morning', estMin: 45 })]), DAY), { from: 0, to: 1440, px: 110 / 60 }, []);
    expect(box(odd, 'ev-stroll')).toEqual([660, 83]);
    // Transport at its own times, and with none, ending where the stop it arrives at starts.
    const two = trip([ev('a', { placeId: 'a', start: 480, end: 540 }), ev('b', { placeId: 'b', start: 600, end: 660 })], { places: PLACES });
    expect(box(layoutDay(buildDay(two, DAY), range, [{ start: 550, end: 590 }]), 'tr-0')).toEqual([1100, 80]);
    expect(box(layoutDay(buildDay(two, DAY), range, [null]), 'tr-0')).toEqual([1200 - TRANSPORT_LINE, TRANSPORT_LINE]);
  });

  it('keeps blocks on the grid at the scale', () => {
    const range = { from: 0, to: 1440, px: 2 };
    expect(box(layoutDay(buildDay(trip([ev('bar', { start: 1410, end: 1500 })]), DAY), range, []), 'ev-bar')).toEqual([2820, 60]);
    expect(boxOf({ start: 1410, end: 1500, estMin: null }, range, 0)).toEqual({ top: 2820, height: 60 });
    expect(boxOf({ start: null, end: null, estMin: 120 }, range, 2800)).toEqual({ top: 2800, height: 80 });
  });

  it('draws a block whose edge is dragged where the grid draws it, at every height, so it does not jump', () => {
    const blocks = [
      { id: 'walk', times: { start: 600, end: 690, estMin: null } },
      { id: 'rough', times: { start: 605, end: null, estMin: 75 } },
      { id: 'open', times: { start: 900, end: null, estMin: null } },
    ];
    for (let hourPx = HOUR_PX_MIN; hourPx <= HOUR_PX_MAX; hourPx += 2) {
      const range = gridRange(trip([]), hourPx);
      for (const { id, times } of blocks) {
        const laid = layoutDay(buildDay(trip([ev(id, times)]), DAY), range, []);
        const [top, height] = box(laid, `ev-${id}`);
        expect(boxOf(times, range, 0), `${id} at ${hourPx}px an hour`).toEqual({ top, height });
      }
    }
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

  it('with clock times stands at them, above the stop it arrives at', () => {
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

  it('with no clock times follows the block before it, when that has none either', () => {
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
    // A block with no place between the two stops: it comes first.
    const state = trip([ev('a', { placeId: 'a', start: 480, end: 540 }), ev('errand', { partId: 'morning' }), ev('b', { placeId: 'b', start: 600, end: 660 })], { places: PLACES });
    const view = buildDay(state, DAY);
    expect(view.sections[0]!.entries.at(-1)!.rows.map((r) => r.kind)).toEqual(['transport', 'event']);
    const layout = layoutDay(view, RANGE, [null]);
    expect(box(layout, 'ev-errand')).toEqual([180, FLOAT_LINE]);
    expect(box(layout, 'tr-0')).toEqual([240 - TRANSPORT_LINE, TRANSPORT_LINE]);
    // Nothing between: the same, not straight after the stop before.
    const direct = buildDay(two({ start: 480, end: 540 }, { start: 600, end: 660 }), DAY);
    expect(direct.sections[0]!.entries.map((e) => e.rows.map((r) => r.kind))).toEqual([['event', 'free'], ['transport', 'event']]);
    expect(box(layoutDay(direct, RANGE, [null]), 'tr-0')).toEqual([240 - TRANSPORT_LINE, TRANSPORT_LINE]);
  });

  it('between two stops that are above the grid is above it with them, unless it has clock times', () => {
    const state = trip([ev('a', { placeId: 'a' }), ev('b', { placeId: 'b' })], { places: PLACES });
    const without = layoutDay(buildDay(state, DAY), RANGE, [null]);
    expect(without.items).toEqual([]);
    expect(without.shelf.map((entry) => entry.rows.map((r) => r.kind))).toEqual([['event'], ['transport', 'event']]);
    const layout = layoutDay(buildDay(state, DAY), RANGE, [{ start: 560, end: 600 }]);
    expect(layout.shelf.map((entry) => entry.rows.map((r) => r.kind))).toEqual([['event'], ['event']]);
    expect(box(layout, 'tr-0')).toEqual([200, 40]);
  });

  it('saved where no stretch runs still shows: at its times, or with its event', () => {
    // The way out of the plan after the last stop, held by the day.
    const day = (outbound: Transport) => ({ [DAY]: { date: DAY, label: '', notes: '', outbound } });
    const state = trip([ev('last', { placeId: 'a', start: 600, end: 660 })], { places: PLACES, days: day(timed({ start: 700, end: 760 })) });
    const view = buildDay(state, DAY);
    expect(view.loose.map((l) => l.end)).toEqual(['leave']);
    expect(box(layoutDay(view, RANGE, []), 'loose-0')).toEqual([340, 60]);
    const open = trip([ev('last', { placeId: 'a', start: 600, end: 660 })], { places: PLACES, days: day(ownTransport('Taxi')) });
    expect(box(layoutDay(buildDay(open, DAY), RANGE, []), 'loose-0')).toEqual([300, TRANSPORT_LINE]);
    // The way into the plan before the first stop, held by that stop: with no times it ends where the stop starts.
    const arrive = trip([ev('first', { placeId: 'a', start: 600, end: 660, inbound: timed({ start: 500, end: 560 }) })], { places: PLACES });
    const arriving = buildDay(arrive, DAY);
    expect(arriving.loose.map((l) => l.end)).toEqual(['arrive']);
    expect(box(layoutDay(arriving, RANGE, []), 'loose-0')).toEqual([140, 60]);
    const untimed = trip([ev('first', { placeId: 'a', start: 600, end: 660, inbound: ownTransport('Flight') })], { places: PLACES });
    expect(box(layoutDay(buildDay(untimed, DAY), RANGE, []), 'loose-0')).toEqual([240 - TRANSPORT_LINE, TRANSPORT_LINE]);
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
    expect(dragEdge(fixed, 'end', 1500, { from: 360, to: 1560, px: 1 })).toEqual({ end: 1500 });
    expect(dragEdge({ start: 1380, end: 1530, estMin: null }, 'start', 1500, { from: 360, to: 1560, px: 1 })).toEqual({ start: 1425 });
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
