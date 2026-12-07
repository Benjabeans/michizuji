import type { Locator, Page } from '@playwright/test';
import type { Place, TripEvent, TripFile } from '@shared';
import { DAY1, DAY2, DAY3, DAY4, EVENT, NAME, PLACE, STAY, tripFile } from './fixture.ts';
import { backupRow, bareMapPoint, dayColumn, eventRow, mapCanvas, mapPoint, openPlanner, panel, pin, savedTrip, showDay } from './helpers.ts';
import { expect, test } from './test.ts';

/**
 * Pins that would overlap on the map are joined into one mark (docs/plan.md §9; web/src/map/marks.ts
 * and pins.ts). Each mark is a `.trip-map__mark`: a pin on its own, or a block of tiles
 * (`.trip-map__block`, a group named "N stops close together"), one tile for each number shown.
 * What joins depends on the zoom only, so the tests zoom with the wheel or the map's own buttons
 * and wait for the marks to keep still.
 */

const h = (hours: number, minutes = 0) => hours * 60 + minutes;

function spot(id: string, name: string, lat: number, lng: number): Place {
  return { ...PLACE.nijo, id, name, nameLocal: '', lat, lng };
}

/**
 * Made-up places for the test trip. Around Nijo Castle, five stops of the first day lie within
 * about 130 m of each other and at least 64 m apart: one block when the day fills the map, five
 * pins a few steps closer in.
 */
const MORE = {
  moat: spot('pl-moat', 'Moat Walk', 35.0147, 135.7488),
  plum: spot('pl-plum', 'Plum Garden', 35.0136, 135.7478),
  teahouse: spot('pl-teahouse', 'Castle Tea House', 35.0137, 135.749),
  bakery: spot('pl-bakery', 'Gate Bakery', 35.0148, 135.7476),
  /** The second day's backup lunch, a few metres from Nishiki Market, where the lunch is. */
  udon: spot('pl-udon', 'Udon Counter', 35.00512, 135.76505),
  /** The third day's stop beside the bamboo grove. */
  gate: spot('pl-gate', 'Bamboo Grove North Gate', 35.0172, 135.6716),
  /** The last day's stop beside Kyoto Station, before the train. */
  bento: spot('pl-bento', 'Station Bento Shop', 34.986, 135.759),
  /** The third night's stay, next door to Lantern House. */
  willow: spot('pl-willow', 'Willow Machiya', 34.9877, 135.76),
  /** A second idea beside the Philosopher's Path. */
  stand: spot('pl-stand', 'Path Tea Stand', 35.02705, 135.79555),
};

/** The first day's stops by Nijo Castle, in the day's order: stops 2 to 6. */
const CLUSTER = [PLACE.nijo, MORE.moat, MORE.plum, MORE.teahouse, MORE.bakery];
const clusterPin = (i: number) => `Stop ${i + 2}: ${CLUSTER[i]!.name}`;
const CLUSTER_PINS = CLUSTER.map((_, i) => clusterPin(i));

/** The two ideas by the Philosopher's Path, one pin wherever they show. */
const IDEAS = `2 stops in one pin: Not placed yet: ${MORE.stand.name}; Not placed yet: ${PLACE.path.name}`;
const IDEAS_AT = { lat: (MORE.stand.lat! + PLACE.path.lat!) / 2, lng: (MORE.stand.lng! + PLACE.path.lng!) / 2 };

/**
 * The test trip with the made-up places in use: a cluster of stops on the first day, a backup
 * beside its stop on the second, two stops of the third day side by side, the last day's first
 * stop beside the station, and two stays next door to each other.
 */
function trip(): TripFile {
  const file = tripFile();
  const s = file.state;
  for (const p of Object.values(MORE)) s.places[p.id] = p;
  const at = (id: string, date: string, pos: string, placeId: string, more: Partial<TripEvent>): TripEvent => ({
    ...EVENT.nijo,
    id,
    date,
    pos,
    placeId,
    title: '',
    cost: null,
    start: null,
    end: null,
    partId: null,
    ...more,
  });
  const add = (ev: TripEvent) => {
    s.events[ev.id] = ev;
  };
  add(at('ev-moat', DAY1, 'j', MORE.moat.id, { start: h(16), end: h(16, 20) }));
  add(at('ev-plum', DAY1, 'k', MORE.plum.id, { start: h(16, 30), end: h(16, 50) }));
  add(at('ev-teahouse', DAY1, 'l', MORE.teahouse.id, { start: h(17), end: h(17, 30), categoryId: 'meal' }));
  add(at('ev-bakery', DAY1, 'm', MORE.bakery.id, { start: h(17, 40), end: h(18), categoryId: 'meal' }));
  s.events[EVENT.udon.id] = { ...EVENT.udon, placeId: MORE.udon.id };
  add(at('ev-gate', DAY3, 'l', MORE.gate.id, { partId: 'afternoon' }));
  add(at('ev-bento', DAY4, 'e', MORE.bento.id, { start: h(10, 30), end: h(11) }));
  s.stays[STAY.willow.id] = { ...STAY.willow, placeId: MORE.willow.id };
  return file;
}
test.use({ trip: trip() });

type Point = { x: number; y: number };

/** Every mark on the map: pins on their own and blocks. */
const marks = (page: Page) => page.locator('.trip-map .trip-map__mark');
/** The mark that holds a pin or tile, by the pin's name. */
const markOf = (page: Page, name: string) => marks(page).filter({ has: page.getByRole('button', { name, exact: true }) });
/** A block, by its name ("5 stops close together"). */
const block = (page: Page, name: string) => page.locator('.trip-map').getByRole('group', { name, exact: true });
/** The names of a mark's pins, in the order they come (and Tab walks them). */
const names = (mark: Locator) => mark.locator('.trip-map__pin').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label') ?? ''));
/** The names of the pins pressed (selected) anywhere on the map. */
const pressed = (page: Page) => page.locator('.trip-map .trip-map__pin[aria-pressed="true"]').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label') ?? ''));
/** The dark tooltip beside the selected pin. */
const tip = (page: Page) => page.locator('.trip-map .trip-map__tip');
/** The Day / Trip switch over the map. */
const scope = (page: Page, which: 'Day' | 'Trip') => page.getByRole('group', { name: 'What the map shows' }).getByRole('button', { name: which });

async function middle(target: Locator): Promise<Point> {
  const box = await target.boundingBox();
  if (!box) throw new Error('No box to find the middle of');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** A place's spot (every place on these maps has one). */
const ll = (p: { lat: number | null; lng: number | null }) => ({ lat: p.lat!, lng: p.lng! });

/** The middle of several places, as the map puts a mark between them (for spots this close, the plain mean). */
function meanOf(places: { lat: number | null; lng: number | null }[]): { lat: number; lng: number } {
  return { lat: places.reduce((s, p) => s + p.lat!, 0) / places.length, lng: places.reduce((s, p) => s + p.lng!, 0) / places.length };
}

function expectNear(actual: Point, expected: Point, within: number, what: string): void {
  const off = Math.hypot(actual.x - expected.x, actual.y - expected.y);
  expect(off, `${what}: at ${actual.x.toFixed(1)},${actual.y.toFixed(1)}, expected ${expected.x.toFixed(1)},${expected.y.toFixed(1)}`).toBeLessThanOrEqual(within);
}

/**
 * Waits for the map to keep still: no mark has moved, come or gone for a dozen frames in a row.
 * A zoom or a glide moves every mark on each frame, and one that is about to start (the wheel's
 * first notch is held back 40 ms) starts well within that.
 */
async function mapStill(page: Page): Promise<void> {
  await page.locator('.trip-map').evaluate(
    (root) =>
      new Promise<void>((done, fail) => {
        const read = () => [...root.querySelectorAll<HTMLElement>('.trip-map__mark')].map((el) => `${el.style.transform}/${el.childElementCount}`).join('|');
        let last = read();
        let still = 0;
        let frames = 0;
        const tick = () => {
          const now = read();
          if (now === last) still++;
          else {
            still = 0;
            last = now;
          }
          if (still >= 12) return done();
          if (++frames > 900) return fail(new Error('The map kept moving'));
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
  );
}

/** A notch of a mouse wheel, as MapLibre tells one from a trackpad's scroll. */
const NOTCH = 4.000244140625 * 50;

/**
 * Zooms with the wheel over `at` (in when `dir` is 1, out when -1), a notch at a time, until
 * `done` holds; at most `most` notches. The spot under the pointer stays where it is.
 */
async function wheelUntil(page: Page, at: Point, dir: 1 | -1, done: () => Promise<boolean>, most = 16): Promise<number> {
  await page.mouse.move(at.x, at.y);
  for (let notches = 0; notches <= most; notches++) {
    if (await done()) return notches;
    await page.mouse.wheel(0, -dir * NOTCH);
    await mapStill(page);
  }
  throw new Error(`Zoomed ${dir > 0 ? 'in' : 'out'} ${most} notches and still not there`);
}

/** Whether a pin is on its own, not a tile in a block. */
const alone = async (page: Page, name: string) => (await markOf(page, name).getAttribute('class'))?.includes('trip-map__block') === false;

/** Pairs of marks whose boxes overlap or touch on screen, and blocks whose places don't add up. */
async function crowding(page: Page): Promise<string[]> {
  return page.locator('.trip-map').evaluate((root) => {
    const out: string[] = [];
    const all = [...root.querySelectorAll<HTMLElement>('.trip-map__mark')];
    const what = (el: Element) => el.getAttribute('aria-label') ?? el.querySelector('.trip-map__pin')?.getAttribute('aria-label') ?? '?';
    const boxes = all.map((el) => el.getBoundingClientRect());
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const [a, b] = [boxes[i]!, boxes[j]!];
        const gap = Math.max(b.left - a.right, a.left - b.right, b.top - a.bottom, a.top - b.bottom);
        if (gap < 0.5) out.push(`"${what(all[i]!)}" and "${what(all[j]!)}" are ${gap.toFixed(1)} px apart`);
      }
    }
    for (const el of all) {
      if (!el.classList.contains('trip-map__block')) {
        if (el.querySelectorAll('.trip-map__pin').length !== 1) out.push(`the pin "${what(el)}" holds ${el.querySelectorAll('.trip-map__pin').length} buttons`);
        continue;
      }
      const cols = Number(el.style.getPropertyValue('--cols'));
      const buttons = el.querySelectorAll('.trip-map__pin').length;
      const slots = el.querySelectorAll('.trip-map__slot').length;
      const rows = Math.ceil(buttons / cols);
      if (buttons < 2 || buttons > 12 || cols < 1 || cols > 4 || slots !== cols * rows - buttons) {
        out.push(`the block "${what(el)}" has ${buttons} buttons and ${slots} empty places in ${cols} columns`);
      }
    }
    return out;
  });
}

test.beforeEach(async ({ page }) => {
  await openPlanner(page);
  await expect(mapCanvas(page)).toBeVisible();
  await mapStill(page);
});

test.describe('in the Map layout', () => {
  test.use({ prefs: { layout: 'map' } });

  test('pins that would overlap are one block with a tile for each stop, in the day\'s order; zoomed in they come apart onto their own places', async ({ page }) => {
    const nijo = block(page, '5 stops close together');
    await expect(nijo).toBeVisible();
    expect(await names(nijo)).toEqual(CLUSTER_PINS);
    await expect(nijo.locator('.trip-map__pin')).toHaveText(['2', '3', '4', '5', '6']);
    // Up to four in a row, then three or four, whichever leaves fewer places empty: 3 and 2, and one empty place.
    const tops = await Promise.all(CLUSTER_PINS.map(async (name) => (await pin(page, name).boundingBox())!));
    expect(new Set(tops.slice(0, 3).map((b) => Math.round(b.y))).size).toBe(1);
    expect(Math.round(tops[3]!.y)).toBe(Math.round(tops[4]!.y));
    expect(tops[3]!.y).toBeGreaterThan(tops[0]!.y + 20);
    expect(Math.round(tops[3]!.x)).toBe(Math.round(tops[0]!.x));
    await expect(nijo.locator('.trip-map__slot')).toHaveCount(1);
    // The other stops are pins of their own.
    for (const name of ['Stop 1: Kyoto Station', `Stay: ${STAY.lantern.name}`, IDEAS]) expect(await alone(page, name), name).toBe(true);

    // The block sits in the middle of its stops (pins on their own sit on theirs).
    const where = await mapPoint([pin(page, 'Stop 1: Kyoto Station'), PLACE.station], [pin(page, IDEAS), IDEAS_AT]);
    const at = await middle(nijo);
    expectNear(at, where(meanOf(CLUSTER)), 1.5, 'the block');

    // Closer in, each stop has its pin back, on its own place.
    const apart = async () => {
      for (const name of CLUSTER_PINS) if (!(await alone(page, name))) return false;
      return true;
    };
    expect(await wheelUntil(page, at, 1, apart)).toBeGreaterThan(0);
    await expect(page.locator('.trip-map__block')).toHaveCount(0);
    const near = await mapPoint([pin(page, 'Stop 1: Kyoto Station'), PLACE.station], [pin(page, IDEAS), IDEAS_AT]);
    const spots = await Promise.all(CLUSTER_PINS.map((name) => middle(pin(page, name))));
    spots.forEach((p, i) => expectNear(p, near(ll(CLUSTER[i]!)), 1.5, CLUSTER_PINS[i]!));

    // Back out, they join again, in the same order.
    await wheelUntil(page, at, -1, async () => (await nijo.count()) === 1);
    expect(await names(nijo)).toEqual(CLUSTER_PINS);
    expect(await pressed(page)).toEqual([]);

    // Further out, the block takes in more of the day, still in the day's order.
    const grown = async () => (await markOf(page, CLUSTER_PINS[0]!).getAttribute('aria-label')) !== '5 stops close together';
    await wheelUntil(page, at, -1, grown);
    const all = markOf(page, CLUSTER_PINS[0]!);
    await expect(all).toHaveAttribute('aria-label', /^([6-9]|\d\d) stops close together$/);
    const joined = await names(all);
    const day = ['Stop 1: Kyoto Station', ...CLUSTER_PINS, `Stay: ${STAY.lantern.name}`, IDEAS];
    expect(joined.length).toBeGreaterThan(5);
    expect(joined.filter((name) => CLUSTER_PINS.includes(name))).toEqual(CLUSTER_PINS);
    expect(joined).toEqual(day.filter((name) => joined.includes(name)));
    expect(await crowding(page)).toEqual([]);
  });

  test('sliding the map moves the marks as they are: none joins, parts or is made again', async ({ page }) => {
    const before = await marks(page).evaluateAll((els) => els.map((el) => `${el.getAttribute('aria-label') ?? ''}: ${[...el.querySelectorAll('.trip-map__pin')].map((b) => b.getAttribute('aria-label')).join(' / ')}`));
    expect(before).toContain(`5 stops close together: ${CLUSTER_PINS.join(' / ')}`);
    const boxes = await marks(page).evaluateAll((all) => all.map((el) => el.getBoundingClientRect().toJSON() as DOMRect));
    const held = await page.locator('.trip-map').evaluateHandle((root) => [...root.querySelectorAll('.trip-map__mark')]);

    // Dragged with the mouse from a bare spot, slowly, so the map doesn't glide on after.
    const from = await bareMapPoint(page);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x - 150, from.y + 90, { steps: 20 });
    await page.waitForTimeout(100);
    await page.mouse.up();
    await mapStill(page);

    const after = await marks(page).evaluateAll((all) => all.map((el) => `${el.getAttribute('aria-label') ?? ''}: ${[...el.querySelectorAll('.trip-map__pin')].map((b) => b.getAttribute('aria-label')).join(' / ')}`));
    expect(after).toEqual(before);
    // The very same elements, each moved by the same step.
    expect(await held.evaluate((old, root) => old.every((el, i) => el.isConnected && el === root.querySelectorAll('.trip-map__mark')[i]), await page.locator('.trip-map').elementHandle())).toBe(true);
    const moved = await marks(page).evaluateAll((all) => all.map((el) => el.getBoundingClientRect().toJSON() as DOMRect));
    const steps = moved.map((b, i) => ({ x: b.x - boxes[i]!.x, y: b.y - boxes[i]!.y }));
    expect(steps[0]!.x).toBeLessThan(-100);
    expect(steps[0]!.y).toBeGreaterThan(60);
    // Each is put on a whole px, so a step can be a px longer or shorter either way.
    for (const step of steps) {
      expect(Math.abs(step.x - steps[0]!.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(step.y - steps[0]!.y)).toBeLessThanOrEqual(1);
    }
  });

  test('at every zoom, no two marks overlap on screen and every block\'s places add up', async ({ page }) => {
    const zoomIn = page.getByRole('button', { name: 'Zoom in' });
    const zoomOut = page.getByRole('button', { name: 'Zoom out' });
    const look = async (what: string) => {
      await mapStill(page);
      expect(await crowding(page), what).toEqual([]);
    };
    await look('the day fitted');
    for (let i = 1; i <= 4; i++) {
      await zoomOut.click();
      await look(`${i} out`);
    }
    for (let i = 3; i >= -3; i--) {
      await zoomIn.click();
      await look(`${i} out`);
    }
    // The whole trip, from the trip fitted to four steps out.
    await scope(page, 'Trip').click();
    await look('the trip fitted');
    expect(await page.locator('.trip-map__block').count()).toBeGreaterThan(0);
    for (let i = 1; i <= 4; i++) {
      await zoomOut.click();
      await look(`the trip, ${i} out`);
    }
  });

  test('pointing at a tile shows where its stops are; a pin of several stops shows each of them; leaving shows none', async ({ page }) => {
    const nijo = block(page, '5 stops close together');
    const leads = nijo.locator('.trip-map__leads g');
    await expect(leads).toHaveCount(5);
    await expect(nijo).not.toHaveAttribute('data-lit');
    await expect(leads.filter({ visible: true })).toHaveCount(0);

    /** Where a lead's dot is on screen, and where its line starts. */
    const ends = (g: Locator) =>
      g.evaluate((el) => {
        const origin = el.closest('svg')!.getBoundingClientRect();
        const n = (name: string) => Number(el.querySelector('line')!.getAttribute(name));
        const dot = el.querySelector('circle')!.getBoundingClientRect();
        return { from: { x: origin.x + n('x1'), y: origin.y + n('y1') }, dot: { x: dot.x + dot.width / 2, y: dot.y + dot.height / 2 } };
      });
    const where = await mapPoint([pin(page, 'Stop 1: Kyoto Station'), PLACE.station], [pin(page, IDEAS), IDEAS_AT]);

    for (const i of [1, 4]) {
      const tile = pin(page, clusterPin(i));
      await tile.hover();
      await expect(nijo).toHaveAttribute('data-lit');
      const hot = nijo.locator('.trip-map__leads g[data-hot]');
      await expect(hot).toHaveCount(1);
      await expect(leads.filter({ visible: true })).toHaveCount(1);
      await expect(hot).toBeVisible();
      // From the tile to the dot where the stop really is.
      const { from, dot } = await ends(hot);
      expectNear(from, await middle(tile), 1.5, `the lead of ${clusterPin(i)} starts`);
      expectNear(dot, where(ll(CLUSTER[i]!)), 1.5, `the dot of ${clusterPin(i)}`);
    }

    // Off the block: nothing is lit.
    const bare = await bareMapPoint(page);
    await page.mouse.move(bare.x, bare.y);
    await expect(nijo).not.toHaveAttribute('data-lit');
    await expect(nijo.locator('.trip-map__leads g[data-hot]')).toHaveCount(0);
    await expect(leads.filter({ visible: true })).toHaveCount(0);

    // On the whole trip, the last day's two stops by the station are one tile: pointed at, it shows both.
    await scope(page, 'Trip').click();
    await mapStill(page);
    const station = block(page, '5 stops close together');
    const last = pin(page, `2 stops in one pin: Day 4: ${MORE.bento.name}; Day 4: ${PLACE.station.name}`);
    await last.hover();
    await expect(station).toHaveAttribute('data-lit');
    const hot = station.locator('.trip-map__leads g[data-hot]');
    await expect(hot).toHaveCount(2);
    await expect(station.locator('.trip-map__leads g').filter({ visible: true })).toHaveCount(2);
    const trip = await mapPoint([pin(page, `Day 3: ${NAME.inari}`), PLACE.inari], [pin(page, `Day 2: ${NAME.nishiki}`), PLACE.nishiki]);
    expectNear((await ends(hot.nth(0))).dot, trip(ll(MORE.bento)), 1.5, 'the dot of the bento shop');
    expectNear((await ends(hot.nth(1))).dot, trip(ll(PLACE.station)), 1.5, 'the dot of the station');
    await page.mouse.move(bare.x, bare.y);
    await expect(station).not.toHaveAttribute('data-lit');
    await expect(station.locator('.trip-map__leads g').filter({ visible: true })).toHaveCount(0);
  });

  test('Tab walks the tiles in the day\'s order; Escape on the selected tile lets it go; the focus stays on its stop as the marks regroup', async ({ page }) => {
    const nijo = block(page, '5 stops close together');
    await pin(page, 'Stop 1: Kyoto Station').focus();
    for (const name of [...CLUSTER_PINS, `Stay: ${STAY.lantern.name}`, IDEAS]) {
      await page.keyboard.press('Tab');
      await expect(pin(page, name)).toBeFocused();
    }
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Shift+Tab');
    const moat = pin(page, clusterPin(1));
    for (let i = 4; i >= 1; i--) {
      await expect(pin(page, clusterPin(i))).toBeFocused();
      if (i > 1) await page.keyboard.press('Shift+Tab');
    }
    // The focus lights the block and shows where its tile's stop is.
    await expect(nijo).toHaveAttribute('data-lit');
    await expect(nijo.locator('.trip-map__leads g[data-hot]')).toHaveCount(1);

    await page.keyboard.press('Enter');
    await expect(moat).toHaveAttribute('aria-pressed', 'true');
    await expect(panel(page, 'Event')).toHaveAccessibleName(`Event ${MORE.moat.name}`);
    await expect(moat).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(moat).toHaveAttribute('aria-pressed', 'false');
    expect(await pressed(page)).toEqual([]);
    await expect(panel(page, 'Event')).toHaveCount(0);
    await expect(moat).toBeFocused();

    // Selected again, and the map zoomed in until the block parts: the focus moves to the stop's own pin.
    await page.keyboard.press('Enter');
    await expect(moat).toHaveAttribute('aria-pressed', 'true');
    await mapStill(page);
    const at = await middle(nijo);
    await wheelUntil(page, at, 1, () => alone(page, clusterPin(1)));
    await expect(moat).toBeFocused();
    await expect(moat).toHaveAttribute('aria-pressed', 'true');
    // And back into the block.
    await wheelUntil(page, at, -1, async () => (await nijo.count()) === 1);
    await expect(nijo.getByRole('button', { name: clusterPin(1), exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    expect(await pressed(page)).toEqual([]);
  });

  test('stays in one mark are one pin, and so are ideas not placed yet; pressing one again opens the next', async ({ page }) => {
    // The ideas by the Philosopher's Path: one pin with no number, a line under it for being two.
    const ideas = pin(page, IDEAS);
    await expect(ideas).toHaveAttribute('data-many', '2');
    await expect(ideas).toHaveText('');
    expect(await alone(page, IDEAS)).toBe(true);

    await scope(page, 'Trip').click();
    await mapStill(page);
    const stays = pin(page, `2 stops in one pin: Stay: ${STAY.lantern.name}; Stay: ${STAY.willow.name}`);
    await expect(stays).toHaveAttribute('data-many', '2');
    await stays.click();
    await expect(panel(page, 'Stay')).toHaveAccessibleName(`Stay ${STAY.lantern.name}`);
    await expect(stays).toHaveAttribute('aria-pressed', 'true');
    await mapStill(page);
    await stays.click();
    await expect(panel(page, 'Stay')).toHaveAccessibleName(`Stay ${STAY.willow.name}`);
    await expect(stays).toHaveAttribute('aria-pressed', 'true');
    await mapStill(page);
    await stays.click();
    await expect(panel(page, 'Stay')).toHaveAccessibleName(`Stay ${STAY.lantern.name}`);

    await mapStill(page);
    await ideas.click();
    await expect(panel(page, 'Place')).toHaveAccessibleName(`Place ${MORE.stand.name}`);
    await expect(ideas).toHaveAttribute('aria-pressed', 'true');
    await mapStill(page);
    await ideas.click();
    await expect(panel(page, 'Place')).toHaveAccessibleName(`Place ${PLACE.path.name}`);
    await expect(ideas).toHaveAttribute('aria-pressed', 'true');
  });
});

test.describe('with a wide map beside the plan', () => {
  // The plan a quarter of the width: the map is about 960 px wide, with room right of the card.
  test.use({ prefs: { split: 0.25 } });

  test('on the whole trip, a day\'s stops that overlap are one pin with the day\'s number, named for each', async ({ page }) => {
    await scope(page, 'Trip').click();
    await mapStill(page);
    const bamboo = pin(page, `2 stops in one pin: Day 3: ${NAME.bamboo}; Day 3: ${MORE.gate.name}`);
    await expect(bamboo).toHaveText('3');
    await expect(bamboo).toHaveAttribute('data-many', '2');
    expect(await alone(page, `2 stops in one pin: Day 3: ${NAME.bamboo}; Day 3: ${MORE.gate.name}`)).toBe(true);
    const castle = pin(page, `5 stops in one pin: ${CLUSTER.map((p) => `Day 1: ${p.name}`).join('; ')}`);
    await expect(castle).toHaveText('1');
    await expect(castle).toHaveAttribute('data-many', '5');
    // By the station, the first day's stop, the last day's two and the two stays: three tiles.
    const station = block(page, '5 stops close together');
    expect(await names(station)).toEqual([
      `Day 1: ${PLACE.station.name}`,
      `2 stops in one pin: Day 4: ${MORE.bento.name}; Day 4: ${PLACE.station.name}`,
      `2 stops in one pin: Stay: ${STAY.lantern.name}; Stay: ${STAY.willow.name}`,
    ]);
    await expect(station.locator('.trip-map__pin')).toHaveText(['1', '4', '']);

    // Pressed, the pin gives its first stop, then the next; the menu follows.
    await bamboo.click();
    await expect(panel(page, 'Event')).toHaveAccessibleName(`Event ${NAME.bamboo}`);
    await expect(bamboo).toHaveAttribute('aria-pressed', 'true');
    // The menu beside the map says what it is: no tooltip.
    await expect(tip(page)).toHaveCount(0);
    await mapStill(page);
    await bamboo.click();
    await expect(panel(page, 'Event')).toHaveAccessibleName(`Event ${MORE.gate.name}`);
    await expect(bamboo).toHaveAttribute('aria-pressed', 'true');
    await expect(eventRow(dayColumn(page, DAY3), MORE.gate.name)).toHaveAttribute('aria-pressed', 'true');

    // On the third day's own map the two have numbers of their own: two tiles of a block.
    await scope(page, 'Day').click();
    await mapStill(page);
    const day = block(page, '2 stops close together');
    expect(await names(day)).toEqual([`Stop 2: ${NAME.bamboo}`, `Stop 3: ${MORE.gate.name}`]);
    await expect(pin(page, `Stop 3: ${MORE.gate.name}`)).toHaveAttribute('aria-pressed', 'true');
    await expect(pin(page, `Stop 2: ${NAME.bamboo}`)).toHaveAttribute('aria-pressed', 'false');
    // Its two stays are one blank pin.
    const stays = pin(page, `2 stops in one pin: Stay: ${STAY.lantern.name}; Stay: ${STAY.willow.name}`);
    await expect(stays).toHaveText('');
    expect(await alone(page, `2 stops in one pin: Stay: ${STAY.lantern.name}; Stay: ${STAY.willow.name}`)).toBe(true);
  });

  test('selecting an event in the plan while its pin is joined turns its tile yellow, and the tile\'s lead shows where the stop is', async ({ page }) => {
    const nijo = block(page, '5 stops close together');
    const size = (await nijo.boundingBox())!;
    const moat = pin(page, clusterPin(1));
    await expect(moat).toHaveAttribute('aria-pressed', 'false');
    const column = dayColumn(page, DAY1);

    await eventRow(column, MORE.moat.name).click();
    await expect(panel(page, 'Event')).toHaveAccessibleName(`Event ${MORE.moat.name}`);
    await expect(moat).toHaveAttribute('aria-pressed', 'true');
    expect(await pressed(page)).toEqual([clusterPin(1)]);
    // Still a tile of the same block, which keeps its size.
    expect(await names(nijo)).toEqual(CLUSTER_PINS);
    await mapStill(page);
    const now = (await nijo.boundingBox())!;
    expect([now.width, now.height]).toEqual([size.width, size.height]);
    // Yellow: the map's signal colour.
    const signal = await page.locator('.trip-map').evaluate((root) => {
      const probe = document.createElement('div');
      probe.style.backgroundColor = 'var(--tm-signal)';
      root.appendChild(probe);
      const colour = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return colour;
    });
    await expect(moat).toHaveCSS('background-color', signal);
    await expect(pin(page, clusterPin(0))).not.toHaveCSS('background-color', signal);
    // Its stop's lead shows while nothing is pointed at.
    const on = nijo.locator('.trip-map__leads g[data-on]');
    await expect(on).toHaveCount(1);
    await expect(on).toBeVisible();
    await expect(nijo.locator('.trip-map__leads g').filter({ visible: true })).toHaveCount(1);

    await eventRow(column, MORE.plum.name).click();
    await expect(pin(page, clusterPin(2))).toHaveAttribute('aria-pressed', 'true');
    await expect(moat).toHaveAttribute('aria-pressed', 'false');
    expect(await pressed(page)).toEqual([clusterPin(2)]);
  });

  test('a press on a tile or a block\'s empty place is never a click on the bare map, and a drag that starts on a block selects nothing', async ({ page }) => {
    const nijo = block(page, '5 stops close together');
    const column = dayColumn(page, DAY1);
    await pin(page, clusterPin(0)).click();
    await expect(panel(page, 'Event')).toHaveAccessibleName(`Event ${PLACE.nijo.name}`);
    await mapStill(page);
    await pin(page, clusterPin(2)).click();
    await expect(panel(page, 'Event')).toHaveAccessibleName(`Event ${MORE.plum.name}`);
    expect(await pressed(page)).toEqual([clusterPin(2)]);
    await expect(eventRow(column, MORE.plum.name)).toHaveAttribute('aria-pressed', 'true');
    await mapStill(page);

    // The empty place beside the last tile: nothing happens, nothing is let go.
    await nijo.locator('.trip-map__slot').click();
    await page.waitForTimeout(300);
    expect(await pressed(page)).toEqual([clusterPin(2)]);
    await expect(panel(page, 'Event')).toHaveAccessibleName(`Event ${MORE.plum.name}`);
    await expect(panel(page, 'Transport')).toHaveCount(0);

    // Dragged from a tile, the map slides and the tile is not pressed.
    const was = (await nijo.boundingBox())!;
    const from = await middle(pin(page, clusterPin(3)));
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 80, from.y + 50, { steps: 12 });
    await page.waitForTimeout(100);
    await page.mouse.up();
    await mapStill(page);
    const moved = (await nijo.boundingBox())!;
    expect(moved.x - was.x).toBeGreaterThan(60);
    expect(moved.y - was.y).toBeGreaterThan(30);
    expect(await pressed(page)).toEqual([clusterPin(2)]);
    await expect(panel(page, 'Event')).toHaveAccessibleName(`Event ${MORE.plum.name}`);

    // A click on the bare map does let go.
    const bare = await bareMapPoint(page);
    await page.mouse.click(bare.x, bare.y);
    await expect.poll(() => pressed(page)).toEqual([]);

    // While a place waits for its spot, a press on a tile does not put it there.
    await page.getByRole('button', { name: `${PLACE.kurama.name} (not on the map yet)` }).click();
    const place = panel(page, 'Place');
    await place.getByRole('button', { name: 'Pick on the map' }).click();
    const prompt = page.getByRole('status').filter({ hasText: `Click the map where ${PLACE.kurama.name} is` });
    await expect(prompt).toBeVisible();
    await pin(page, clusterPin(4)).click();
    await page.waitForTimeout(600);
    await expect(prompt).toBeVisible();
    expect((await savedTrip(page))?.places[PLACE.kurama.id]?.lat ?? null).toBeNull();
    expect(await pressed(page)).toEqual([]);
  });

  test(
    'a stop and its backup in one spot are one pin; pressing it selects the stop, then the backup, and round again',
    async ({ page }) => {
      await showDay(page, DAY2);
      // Paging the plan to the day puts it on the map.
      await mapStill(page);
      await expect(pin(page, `Stop 1: ${NAME.kiyomizu}`)).toBeAttached();
      const name = `2 stops in one pin: Stop 2: ${NAME.nishiki}; Stop 2, backup: ${MORE.udon.name}`;
      const lunch = pin(page, name);
      await expect(lunch).toHaveText('2');
      await expect(lunch).toHaveAttribute('data-many', '2');
      expect(await alone(page, name)).toBe(true);

      const column = dayColumn(page, DAY2);
      await lunch.click();
      await expect(panel(page, 'Event')).toHaveAccessibleName(`Event ${NAME.nishiki}`);
      await expect(eventRow(column, NAME.nishiki)).toHaveAttribute('aria-pressed', 'true');
      await expect(lunch).toHaveAttribute('aria-pressed', 'true');
      await mapStill(page);
      await lunch.click();
      await expect(panel(page, 'Event')).toHaveAccessibleName(`Event ${MORE.udon.name}`);
      await expect(backupRow(column, MORE.udon.name)).toHaveAttribute('aria-pressed', 'true');
      await expect(eventRow(column, NAME.nishiki)).toHaveAttribute('aria-pressed', 'false');
      await expect(lunch).toHaveAttribute('aria-pressed', 'true');
      await mapStill(page);
      await lunch.click();
      await expect(panel(page, 'Event')).toHaveAccessibleName(`Event ${NAME.nishiki}`);
    },
  );
});

test.describe('where the map is too narrow for a card', () => {
  // The plan three quarters of the width: a pin pressed selects its stop and the tooltip says which.
  test.use({ prefs: { split: 0.75 } });

  test('a pin that stands for several stops says in its tooltip which of them is selected, beside its block, not over it', async ({ page }) => {
    await scope(page, 'Trip').click();
    await mapStill(page);
    const station = block(page, '5 stops close together');
    const last = pin(page, `2 stops in one pin: Day 4: ${MORE.bento.name}; Day 4: ${PLACE.station.name}`);
    const shared = tip(page).locator('.trip-map__tip-shared');
    const clear = async () => {
      await mapStill(page);
      const [a, b] = [(await tip(page).boundingBox())!, (await station.boundingBox())!];
      const gap = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width), b.y - (a.y + a.height), a.y - (b.y + b.height));
      expect(gap, 'the tooltip is clear of the block').toBeGreaterThanOrEqual(0);
    };

    await last.click();
    await expect(tip(page)).toHaveAccessibleName(MORE.bento.name);
    await expect(shared).toHaveText('1 of 2 in this pin. Press it again for the next.');
    await expect(last).toHaveAttribute('aria-pressed', 'true');
    await expect(panel(page, 'Event')).toHaveCount(0);
    await expect(eventRow(page, MORE.bento.name)).toHaveAttribute('aria-pressed', 'true');
    await clear();

    await last.click();
    await expect(tip(page)).toHaveAccessibleName(PLACE.station.name);
    await expect(shared).toHaveText('2 of 2 in this pin. Press it again for the next.');
    await expect(tip(page)).toContainText('Day 4');
    await expect(last).toHaveAttribute('aria-pressed', 'true');
    await clear();

    await last.click();
    await expect(tip(page)).toHaveAccessibleName(MORE.bento.name);
    await expect(shared).toHaveText('1 of 2 in this pin. Press it again for the next.');
    await clear();

    // A tile of one stop has no such line.
    await pin(page, `Day 1: ${PLACE.station.name}`).click();
    await expect(tip(page)).toHaveAccessibleName(PLACE.station.name);
    await expect(tip(page)).toContainText('Day 1');
    await expect(shared).toHaveCount(0);
    expect(await pressed(page)).toEqual([`Day 1: ${PLACE.station.name}`]);
    await clear();
  });
});

test.describe('the last place of a block', () => {
  /** Fourteen stalls of a market a few metres apart, the whole of the first day. */
  const STALLS = Array.from({ length: 14 }, (_, i) => spot(`pl-stall-${i + 1}`, `Stall ${i + 1}`, 35.0055 + Math.floor(i / 4) * 0.00008, 135.7649 + (i % 4) * 0.0001));
  function market(): TripFile {
    const file = tripFile();
    const s = file.state;
    for (const ev of Object.values(s.events)) if (ev.date === DAY1) delete s.events[ev.id];
    STALLS.forEach((p, i) => {
      s.places[p.id] = p;
      const id = `ev-stall-${i + 1}`;
      s.events[id] = { ...EVENT.nijo, id, date: DAY1, pos: String.fromCharCode(98 + i), title: '', cost: null, placeId: p.id, start: h(9) + 20 * i, end: h(9, 10) + 20 * i };
    });
    return file;
  }
  test.use({ trip: market(), prefs: { split: 0.25 } });

  test('with more than twelve numbers in one spot, the last place says how many more, and pressing it zooms in until they come apart', async ({ page }) => {
    const stalls = block(page, '14 stops close together');
    await expect(stalls).toBeVisible();
    expect(await names(stalls)).toEqual([...STALLS.slice(0, 11).map((p, i) => `Stop ${i + 1}: ${p.name}`), '3 more pins here. Zoom in to see them.']);
    const more = stalls.locator('button.trip-map__more');
    await expect(more).toHaveText('+3');
    // Twelve places, four to a row, none empty.
    await expect(stalls.locator('.trip-map__slot')).toHaveCount(0);
    expect(await stalls.evaluate((el) => el.style.getPropertyValue('--cols'))).toBe('4');

    // A stop behind it, selected in the plan, marks it.
    await eventRow(dayColumn(page, DAY1), 'Stall 13').click();
    await expect(panel(page, 'Event')).toHaveAccessibleName('Event Stall 13');
    await expect(more).toHaveAttribute('data-holds');
    expect(await pressed(page)).toEqual([]);
    await mapStill(page);

    let presses = 0;
    while ((await page.locator('.trip-map__more').count()) > 0) {
      expect(presses, 'pressed the last place four times and it is still there').toBeLessThan(4);
      await page.locator('.trip-map__more').first().click();
      presses++;
      await mapStill(page);
    }
    expect(presses).toBeGreaterThan(0);
    for (const [i, p] of STALLS.entries()) await expect(pin(page, `Stop ${i + 1}: ${p.name}`)).toBeVisible();
    // Pressing it zooms; it selects nothing new.
    await expect(panel(page, 'Event')).toHaveAccessibleName('Event Stall 13');
    expect(await pressed(page)).toEqual(['Stop 13: Stall 13']);
    expect(await crowding(page)).toEqual([]);
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, prefs: { layout: 'map' } });

  test('tiles are big enough for a finger, marks still keep apart, and a tap selects the tile\'s stop', async ({ page }) => {
    const nijo = block(page, '5 stops close together');
    await expect(nijo).toBeVisible();
    for (const name of CLUSTER_PINS) {
      const box = (await pin(page, name).boundingBox())!;
      expect(box.width, name).toBeCloseTo(29, 0);
      expect(box.height, name).toBeCloseTo(29, 0);
    }
    expect(await crowding(page)).toEqual([]);

    await pin(page, clusterPin(3)).tap();
    await expect(pin(page, clusterPin(3))).toHaveAttribute('aria-pressed', 'true');
    // On a phone the menu would cover the map: a pin tapped shows its tooltip.
    await expect(tip(page)).toHaveAccessibleName(MORE.teahouse.name);
    await expect(tip(page)).toContainText('Stop 5');
    await mapStill(page);
    expect(await names(nijo)).toEqual(CLUSTER_PINS);
  });
});
