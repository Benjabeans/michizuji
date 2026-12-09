import type { Locator, Page } from '@playwright/test';
import type { TripEvent, TripFile } from '@shared';
import { DAY1, DAY2, DAY3, DAY4, EVENT, NAME, tripFile } from './fixture.ts';
import { bringToMiddle, calmBand, dayName, eventRow, openPlanner, panel, savedTrip } from './helpers.ts';
import { expect, test } from './test.ts';
import { hm } from './transit-stub.ts';

/**
 * Dragging the top or the foot of a block on the timeline to change when it starts, when it
 * ends, or how long it takes (web/src/plan/resize.ts, and `dragEdge` in timeline.ts).
 *
 * Every event block on the grid has a strip along its top (`.tg-resize[data-edge="start"]`)
 * and one along its foot (`[data-edge="end"]`) where it can change that way. While one is
 * dragged the block is drawn at its new times, a tip beside the edge says what the edge now
 * means, and nothing is saved until the pointer lets go.
 *
 * The timeline draws a minute as a pixel, so a pull of 45 px is 45 minutes later.
 */

test.use({ prefs: { layout: 'plan', calView: 'time' } });

const h = (hours: number, minutes = 0) => hours * 60 + minutes;

/**
 * The fixture's blocks, and a few more: a quarter of an hour at eight on the first day, a walk
 * late that night, and on the second evening a block with a start and only a rough length.
 */
function trip(): TripFile {
  const file = tripFile();
  const add = (ev: TripEvent) => {
    file.state.events[ev.id] = ev;
  };
  const plain = { ...EVENT.souvenirs, date: DAY1, categoryId: null, partId: null };
  add({ ...plain, id: 'ev-coffee', pos: 'b', title: 'Coffee', start: h(8), end: h(8, 15) });
  add({ ...plain, id: 'ev-walk', pos: 'z', title: 'Night walk', start: h(22, 30), end: h(23, 15) });
  add({ ...plain, id: 'ev-market', date: DAY2, pos: 'x', title: 'Night market', start: h(18, 30), estMin: 75 });
  return file;
}
test.use({ trip: trip() });

const COFFEE = 'Coffee';
const WALK = 'Night walk';
const MARKET = 'Night market';

type Edge = 'start' | 'end';
type Point = { x: number; y: number };

const scroller = (page: Page) => page.locator('[data-drag-scroll]');
const grid = (page: Page, date: string) => page.getByRole('group', { name: dayName(date), exact: true }).and(page.locator('[data-drop-time]'));
const anyTime = (page: Page, date: string) => page.getByRole('group', { name: `${dayName(date)}, any time`, exact: true });
/** A block on a day's grid, by its name. */
const block = (page: Page, date: string, name: string) => eventRow(grid(page, date), name);
/** The box a block stands in on the grid, which also holds its edges. */
const itemOf = (page: Page, date: string, name: string) => grid(page, date).locator('.tg-item').filter({ has: eventRow(page, name) });
const edgeOf = (item: Locator, edge: Edge) => item.locator(`:scope > .tg-resize[data-edge="${edge}"]`);
const tipOf = (item: Locator) => item.locator(':scope > .tg-resize-tip');
/** The time readout at the left of a block: its start, and its end in small type. */
const endOf = (b: Locator) => b.locator('.cal-time small');
/** The first fact under a block's title: how long it takes ("2 h 45", "about 1 h 30"). */
const lengthOf = (b: Locator) => b.locator('.cal-fact').first();
const undo = (page: Page) => page.getByRole('button', { name: 'Undo' });
const dropTime = (page: Page) => page.locator('.drop-line .drop-time');

/** An event's times as saved. */
async function saved(page: Page, id: string): Promise<{ start: number | null; end: number | null; estMin: number | null }> {
  const ev = (await savedTrip(page))!.events[id]!;
  return { start: ev.start, end: ev.end, estMin: ev.estMin };
}

/**
 * Scrolls the plan so that `target`, and the pull of `dy` px from it, are in the middle of the
 * grid in view: clear of the pinned day headings and "Any time" row, and of the stretches near
 * the edges where a pull scrolls the plan (`calmBand` in helpers.ts), or as near as the plan scrolls.
 */
async function bringIn(page: Page, target: Locator, dy = 0): Promise<void> {
  await expect(target).toBeAttached();
  const box = (await target.boundingBox())!;
  await bringToMiddle(page, box.y + box.height / 2 + dy / 2);
}

/** Notes, from now on, whether the html element was ever marked is-resizing, is-dragging or is-panning, and whether the plan ever slid. */
async function watch(page: Page): Promise<void> {
  await page.evaluate(() => {
    const seen = { classes: [] as string[], panning: false };
    (window as unknown as { seen: typeof seen }).seen = seen;
    new MutationObserver(() => {
      for (const c of ['is-resizing', 'is-dragging', 'is-panning']) if (document.documentElement.classList.contains(c) && !seen.classes.includes(c)) seen.classes.push(c);
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    new MutationObserver(() => {
      seen.panning = true;
    }).observe(document.querySelector('[data-drag-scroll]')!, { attributes: true, attributeFilter: ['data-panning'] });
  });
}
async function seen(page: Page): Promise<{ classes: string[]; panning: boolean }> {
  return page.evaluate(() => (window as unknown as { seen: { classes: string[]; panning: boolean } }).seen);
}

/**
 * Presses the mouse on an edge of a block, in the middle of its strip, with the edge (and a pull
 * of `dy` px from it) brought into the calm part of the plan first. Returns where it pressed.
 */
async function grab(page: Page, item: Locator, edge: Edge, dy = 0): Promise<Point> {
  const strip = edgeOf(item, edge);
  await bringIn(page, strip, dy);
  const box = (await strip.boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  // Nothing else is drawn over the strip there.
  expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.matches('.tg-resize') ?? false, at)).toBe(true);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  return at;
}

/** Moves the pressed pointer to `dy` below where it was pressed (above, when negative), and `dx` across. */
async function pullTo(page: Page, at: Point, dy: number, dx = 0): Promise<void> {
  await page.mouse.move(at.x + dx, at.y + dy, { steps: 6 });
}

/** Drags an edge of a block by `dy` pixels (minutes) and lets go. */
async function pull(page: Page, item: Locator, edge: Edge, dy: number): Promise<void> {
  const at = await grab(page, item, edge, dy);
  const band = await calmBand(page);
  expect(at.y + dy, 'the pull stays where the plan does not scroll').toBeGreaterThanOrEqual(band.top);
  expect(at.y + dy, 'the pull stays where the plan does not scroll').toBeLessThanOrEqual(band.bottom);
  await pullTo(page, at, dy);
  await page.mouse.up();
  await expect(page.locator('html')).not.toHaveClass(/\bis-resizing\b/);
}

test.describe('which blocks have edges', () => {
  test.beforeEach(async ({ page }) => {
    await openPlanner(page);
  });

  test('a block with a clock time has a top and a foot; one with only a part of the day has only a foot', async ({ page }) => {
    for (const [date, name] of [
      [DAY1, NAME.nijo],
      [DAY1, COFFEE],
      [DAY2, MARKET],
      [DAY3, NAME.inari],
    ] as const) {
      const item = itemOf(page, date, name);
      await expect(edgeOf(item, 'start'), `${name}'s top`).toHaveCount(1);
      await expect(edgeOf(item, 'end'), `${name}'s foot`).toHaveCount(1);
    }
    for (const [date, name] of [
      [DAY1, NAME.pontocho],
      [DAY2, NAME.kiyomizu],
      [DAY3, NAME.bamboo],
    ] as const) {
      const item = itemOf(page, date, name);
      await expect(edgeOf(item, 'start'), `${name}'s top`).toHaveCount(0);
      await expect(edgeOf(item, 'end'), `${name}'s foot`).toHaveCount(1);
    }
    const foot = edgeOf(itemOf(page, DAY1, NAME.nijo), 'end');
    await expect(foot).toHaveAttribute('aria-hidden', 'true');
    await expect(foot).toHaveCSS('cursor', 'ns-resize');
  });

  test('a backup beside its event, transport, and blocks in the "Any time" row have no edges', async ({ page }) => {
    const udon = grid(page, DAY2).locator('.tg-item').filter({ has: page.locator('.cal-block[data-event-id="ev-udon"]') });
    await expect(udon).toHaveCount(1);
    await expect(udon.locator('.tg-resize')).toHaveCount(0);
    const rides = page.locator('.tg-item[data-kind="transport"]');
    expect(await rides.count()).toBeGreaterThan(0);
    await expect(rides.locator('.tg-resize')).toHaveCount(0);
    await expect(eventRow(anyTime(page, DAY3), NAME.souvenirs)).toBeVisible();
    await expect(anyTime(page, DAY3).locator('.tg-resize')).toHaveCount(0);
  });
});

test.describe('dragging an edge', () => {
  test.beforeEach(async ({ page }) => {
    await openPlanner(page);
    await watch(page);
  });

  test('pulling the foot down shows the new end and length as it goes, and saves them, in steps of 15 minutes, when it lets go', async ({ page }) => {
    const item = itemOf(page, DAY1, NAME.nijo);
    const nijo = block(page, DAY1, NAME.nijo);
    const at = await grab(page, item, 'end');
    // 50 minutes later is nearest 16:45.
    await pullTo(page, at, 50);
    await expect(item).toHaveAttribute('data-resizing', 'end');
    await expect(tipOf(item)).toHaveText('16:45, 2 h 45');
    await expect(page.locator('html')).toHaveClass(/\bis-resizing\b/);
    await expect(endOf(nijo)).toHaveText('16:45');
    await expect(lengthOf(nijo)).toHaveText('2 h 45');
    // Not saved yet.
    expect(await saved(page, 'ev-nijo')).toEqual({ start: h(14), end: h(16), estMin: null });
    await expect(undo(page)).toBeDisabled();

    await page.mouse.up();
    await expect(page.locator('html')).not.toHaveClass(/\bis-resizing\b/);
    await expect(item).not.toHaveAttribute('data-resizing');
    await expect(tipOf(item)).toHaveCount(0);
    await expect(nijo).toHaveAccessibleName(/, at 14:00,/);
    await expect(endOf(nijo)).toHaveText('16:45');
    await expect(lengthOf(nijo)).toHaveText('2 h 45');
    await expect.poll(() => saved(page, 'ev-nijo')).toEqual({ start: h(14), end: h(16, 45), estMin: null });
    // Not a press on the block.
    await expect(panel(page, 'Event')).toHaveCount(0);
    await expect(nijo).toHaveAttribute('aria-pressed', 'false');
  });

  test('pulling the top changes when it starts, and the end stays', async ({ page }) => {
    const item = itemOf(page, DAY1, NAME.nijo);
    const nijo = block(page, DAY1, NAME.nijo);
    const at = await grab(page, item, 'start');
    await pullTo(page, at, -32);
    await expect(item).toHaveAttribute('data-resizing', 'start');
    await expect(tipOf(item)).toHaveText('13:30');
    await expect(lengthOf(nijo)).toHaveText('2 h 30');
    await page.mouse.up();
    await expect(nijo).toHaveAccessibleName(/, at 13:30,/);
    await expect(endOf(nijo)).toHaveText('16:00');
    await expect.poll(() => saved(page, 'ev-nijo')).toEqual({ start: h(13, 30), end: h(16), estMin: null });
  });

  test('the top stops a quarter of an hour before the foot, and the foot a quarter of an hour after the top', async ({ page }) => {
    const nijo = block(page, DAY1, NAME.nijo);
    await pull(page, itemOf(page, DAY1, NAME.nijo), 'start', 150);
    await expect(nijo).toHaveAccessibleName(/, at 15:45,/);
    await expect(endOf(nijo)).toHaveText('16:00');
    await expect(lengthOf(nijo)).toHaveText('15 min');
    await expect.poll(() => saved(page, 'ev-nijo')).toEqual({ start: h(15, 45), end: h(16), estMin: null });

    const arrive = block(page, DAY1, NAME.arrive);
    const item = itemOf(page, DAY1, NAME.arrive);
    const at = await grab(page, item, 'end');
    await pullTo(page, at, -60);
    await expect(tipOf(item)).toHaveText('10:15, 15 min');
    await page.mouse.up();
    await expect(endOf(arrive)).toHaveText('10:15');
    await expect.poll(() => saved(page, 'ev-arrive')).toEqual({ start: h(10), end: h(10, 15), estMin: null });
  });

  test('neither edge goes off the grid: the top stops at the midnight the day starts at, the foot at the one it ends at', async ({ page }) => {
    // The hike starts at half past seven. Its top held just under the pinned rows, the plan
    // scrolls up to its top, midnight, and the top follows; pulled on over the pinned rows,
    // where nothing scrolls, it stops at midnight.
    const inari = block(page, DAY3, NAME.inari);
    const hike = itemOf(page, DAY3, NAME.inari);
    const top = await grab(page, hike, 'start');
    const band = await calmBand(page);
    await page.mouse.move(top.x, band.pinned + 20, { steps: 6 });
    await expect.poll(() => scroller(page).evaluate((s) => s.scrollTop)).toBe(0);
    await page.mouse.move(top.x, band.pinned - 10, { steps: 2 });
    await expect(tipOf(hike)).toHaveText('00:00');
    await page.mouse.up();
    await expect(inari).toHaveAccessibleName(/, at 00:00,/);
    await expect(endOf(inari)).toHaveText('09:30');
    await expect.poll(() => saved(page, 'ev-inari')).toEqual({ start: 0, end: h(9, 30), estMin: null });

    // The walk ends at a quarter past eleven; the plan is scrolled to its end, so the pointer
    // can go below midnight without scrolling it further.
    const item = itemOf(page, DAY1, WALK);
    const at = await grab(page, item, 'end');
    expect(await scroller(page).evaluate((s) => s.scrollTop + s.clientHeight >= s.scrollHeight - 1)).toBe(true);
    const bottom = (await scroller(page).boundingBox())!;
    await page.mouse.move(at.x, bottom.y + bottom.height - 4, { steps: 6 });
    await expect(tipOf(item)).toContainText(', 1 h 30');
    await page.mouse.up();
    await expect.poll(() => saved(page, 'ev-walk')).toEqual({ start: h(22, 30), end: h(24), estMin: null });
  });

  test('on a block with a start and a rough length, the foot changes the rough length and the top moves the start, keeping the foot', async ({ page }) => {
    const market = block(page, DAY2, MARKET);
    const item = itemOf(page, DAY2, MARKET);
    await expect(lengthOf(market)).toHaveText('about 1 h 15');
    let at = await grab(page, item, 'end');
    await pullTo(page, at, 60);
    await expect(tipOf(item)).toHaveText('about 2 h 15');
    await expect(lengthOf(market)).toHaveText('about 2 h 15');
    await page.mouse.up();
    await expect(lengthOf(market)).toHaveText('about 2 h 15');
    await expect(market).toHaveAccessibleName(/, at 18:30(,|$)/);
    await expect.poll(() => saved(page, 'ev-market')).toEqual({ start: h(18, 30), end: null, estMin: 135 });

    // The foot stands at 20:45; the top to six leaves it there.
    at = await grab(page, item, 'start');
    await pullTo(page, at, -30);
    await expect(tipOf(item)).toHaveText('18:00');
    await expect(lengthOf(market)).toHaveText('about 2 h 45');
    await page.mouse.up();
    await expect(market).toHaveAccessibleName(/, at 18:00(,|$)/);
    await expect.poll(() => saved(page, 'ev-market')).toEqual({ start: h(18), end: null, estMin: 165 });
  });

  test('the dashed foot of a block with only a start gives it an end', async ({ page }) => {
    await page.getByRole('button', { name: 'Later days' }).click();
    await expect(grid(page, DAY4)).toBeVisible();
    await expect(grid(page, DAY1)).toHaveCount(0);
    const depart = block(page, DAY4, NAME.depart);
    const item = itemOf(page, DAY4, NAME.depart);
    await expect(depart).toHaveAttribute('data-open-end', 'true');
    await expect(endOf(depart)).toHaveCount(0);
    // Nothing comes after it, so its foot is drawn half an hour after its start.
    expect(Math.round((await item.boundingBox())!.height)).toBe(30);
    const at = await grab(page, item, 'end');
    await pullTo(page, at, 60);
    await expect(tipOf(item)).toHaveText('13:00, 1 h 30');
    await page.mouse.up();
    await expect(depart).not.toHaveAttribute('data-open-end');
    await expect(endOf(depart)).toHaveText('13:00');
    await expect(lengthOf(depart)).toHaveText('1 h 30');
    await expect.poll(() => saved(page, 'ev-depart')).toEqual({ start: h(11, 30), end: h(13), estMin: null });
  });

  test('the foot of a block with no clock time sets its rough length, never under a quarter of an hour', async ({ page }) => {
    const kiyomizu = block(page, DAY2, NAME.kiyomizu);
    let item = itemOf(page, DAY2, NAME.kiyomizu);
    await expect(lengthOf(kiyomizu)).toHaveText('about 1 h 30');
    let at = await grab(page, item, 'end');
    await pullTo(page, at, 45);
    await expect(tipOf(item)).toHaveText('about 2 h 15');
    await page.mouse.up();
    await expect(lengthOf(kiyomizu)).toHaveText('about 2 h 15');
    await expect.poll(() => saved(page, 'ev-kiyomizu')).toEqual({ start: null, end: null, estMin: 135 });

    at = await grab(page, item, 'end');
    await pullTo(page, at, -200);
    await expect(tipOf(item)).toHaveText('about 15 min');
    await page.mouse.up();
    await expect.poll(() => saved(page, 'ev-kiyomizu')).toEqual({ start: null, end: null, estMin: 15 });

    // One with no length yet gets one, the length its foot is pulled to.
    item = itemOf(page, DAY1, NAME.pontocho);
    const drawn = Math.round((await item.boundingBox())!.height);
    at = await grab(page, item, 'end');
    await pullTo(page, at, 75 - drawn);
    await expect(tipOf(item)).toHaveText('about 1 h 15');
    await page.mouse.up();
    await expect(lengthOf(block(page, DAY1, NAME.pontocho))).toHaveText('about 1 h 15');
    await expect.poll(() => saved(page, 'ev-pontocho')).toEqual({ start: null, end: null, estMin: 75 });
  });

  test('Escape while dragging puts the block back and saves nothing', async ({ page }) => {
    const item = itemOf(page, DAY1, NAME.nijo);
    const nijo = block(page, DAY1, NAME.nijo);
    const at = await grab(page, item, 'end');
    await pullTo(page, at, 60);
    await expect(endOf(nijo)).toHaveText('17:00');
    await page.keyboard.press('Escape');
    await expect(item).not.toHaveAttribute('data-resizing');
    await expect(tipOf(item)).toHaveCount(0);
    await expect(page.locator('html')).not.toHaveClass(/\bis-resizing\b/);
    await expect(endOf(nijo)).toHaveText('16:00');
    await expect(lengthOf(nijo)).toHaveText('2 h');
    // Moving on and letting go changes nothing either.
    await page.mouse.move(at.x, at.y + 90, { steps: 3 });
    await page.mouse.up();
    await expect(endOf(nijo)).toHaveText('16:00');
    expect(await saved(page, 'ev-nijo')).toEqual({ start: h(14), end: h(16), estMin: null });
    await expect(undo(page)).toBeDisabled();
    await expect(panel(page, 'Event')).toHaveCount(0);
  });

  test('one drag is one step to undo, both of its times at once', async ({ page }) => {
    const market = block(page, DAY2, MARKET);
    // The top moves the start and the rough length with it.
    await pull(page, itemOf(page, DAY2, MARKET), 'start', -30);
    await expect(market).toHaveAccessibleName(/, at 18:00(,|$)/);
    await expect.poll(() => saved(page, 'ev-market')).toEqual({ start: h(18), end: null, estMin: 105 });
    await undo(page).click();
    await expect(market).toHaveAccessibleName(/, at 18:30(,|$)/);
    await expect(lengthOf(market)).toHaveText('about 1 h 15');
    await expect.poll(() => saved(page, 'ev-market')).toEqual({ start: h(18, 30), end: null, estMin: 75 });
    await expect(undo(page)).toBeDisabled();
  });

  test('a press on an edge that does not move changes nothing, and neither opens the block nor selects it', async ({ page }) => {
    const item = itemOf(page, DAY1, NAME.nijo);
    const nijo = block(page, DAY1, NAME.nijo);
    for (const edge of ['start', 'end'] as const) {
      const at = await grab(page, item, edge);
      // Less than the 3 px it takes to start.
      await page.mouse.move(at.x + 4, at.y + 2);
      await page.mouse.up();
      await expect(panel(page, 'Event')).toHaveCount(0);
      await expect(nijo).toHaveAttribute('aria-pressed', 'false');
    }
    expect((await seen(page)).classes).toEqual([]);
    await expect(endOf(nijo)).toHaveText('16:00');
    await expect(nijo).toHaveAccessibleName(/, at 14:00,/);
    await expect(undo(page)).toBeDisabled();
  });

  test('a short block still opens with a click and moves with a drag from its middle', async ({ page }) => {
    for (const name of [COFFEE, NAME.arrive]) {
      const it = block(page, DAY1, name);
      await bringIn(page, it);
      await it.click();
      await expect(panel(page, 'Event')).toHaveAccessibleName(`Event ${name}`);
      await page.keyboard.press('Escape');
      await expect(panel(page, 'Event')).toHaveCount(0);
    }
    expect((await seen(page)).classes).not.toContain('is-resizing');

    // The quarter of an hour at eight, dragged by its middle to nine.
    const coffee = block(page, DAY1, COFFEE);
    await bringIn(page, coffee);
    const box = (await coffee.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 3, y + 3);
    await page.mouse.move(x + 12, y + 12, { steps: 3 });
    await expect(page.locator('html')).toHaveClass(/\bis-dragging\b/);
    await page.mouse.move(x, y + 60, { steps: 4 });
    await expect(dropTime(page)).toHaveText(hm(h(9)));
    await page.mouse.up();
    await expect(page.locator('html')).not.toHaveClass(/\bis-dragging\b/);
    await expect(coffee).toHaveAccessibleName(/, at 09:00/);
    await expect(endOf(coffee)).toHaveText('09:15');
    await expect.poll(() => saved(page, 'ev-coffee')).toEqual({ start: h(9), end: h(9, 15), estMin: null });
    expect((await seen(page)).classes).not.toContain('is-resizing');
  });

  test('dragging an edge sideways does not slide the plan, and adds nothing where it lets go', async ({ page }) => {
    const days = () => page.locator('[data-drop-day]').evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.dropDay));
    expect(await days()).toEqual([DAY1, DAY2, DAY3]);
    const events = Object.keys((await savedTrip(page))!.events).length;
    const item = itemOf(page, DAY1, NAME.nijo);
    const at = await grab(page, item, 'end');
    // Leftwards more than half a day: enough to slide the plan on to the fourth day, were the drag the plan's.
    await pullTo(page, at, 45, -150);
    await expect(tipOf(item)).toHaveText('16:45, 2 h 45');
    // The slot that offers to add an event under the pointer is not there.
    await expect(page.locator('.tg-slot')).toBeHidden();
    await page.mouse.up();
    await expect.poll(() => saved(page, 'ev-nijo')).toEqual({ start: h(14), end: h(16, 45), estMin: null });
    const was = await seen(page);
    expect(was.panning, 'the plan slid').toBe(false);
    expect(was.classes).toEqual(['is-resizing']);
    expect(await days()).toEqual([DAY1, DAY2, DAY3]);
    expect(Object.keys((await savedTrip(page))!.events)).toHaveLength(events);
    await expect(panel(page, 'Event')).toHaveCount(0);
    // One change, the length.
    await undo(page).click();
    await expect(undo(page)).toBeDisabled();
  });

  test('with the pointer held near the bottom of the plan, the plan scrolls and the foot follows', async ({ page }) => {
    const item = itemOf(page, DAY1, NAME.nijo);
    const at = await grab(page, item, 'end');
    const top = await scroller(page).evaluate((s) => s.scrollTop);
    const bottom = (await scroller(page).boundingBox())!;
    const y = bottom.y + bottom.height - 20;
    await page.mouse.move(at.x, y, { steps: 6 });
    // Without the scroll the block would be no longer than the pointer pulled it.
    const still = h(2) + Math.ceil(y - at.y);
    await expect.poll(() => scroller(page).evaluate((s) => s.scrollTop)).toBeGreaterThan(top + 60);
    // The tip reads "<end>, <length>", the length as "3 h 15", "4 h" or "45 min".
    await expect
      .poll(async () => {
        const length = /, (?:(\d+) h)? ?(?:(\d+)(?: min)?)?$/.exec((await tipOf(item).textContent()) ?? '');
        return length ? Number(length[1] ?? 0) * 60 + Number(length[2] ?? 0) : 0;
      })
      .toBeGreaterThan(still + 30);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    expect(await saved(page, 'ev-nijo')).toEqual({ start: h(14), end: h(16), estMin: null });
  });
});

test.describe('the foot by the keyboard', () => {
  test.beforeEach(async ({ page }) => {
    await openPlanner(page);
  });

  test('Shift+Alt and the down and up arrows move a block\'s foot a quarter of an hour; Alt alone still moves the block', async ({ page }) => {
    const nijo = block(page, DAY1, NAME.nijo);
    await nijo.focus();
    await page.keyboard.press('Shift+Alt+ArrowDown');
    await expect(endOf(nijo)).toHaveText('16:15');
    await expect(nijo).toHaveAccessibleName(/, at 14:00,/);
    await expect.poll(() => saved(page, 'ev-nijo')).toEqual({ start: h(14), end: h(16, 15), estMin: null });
    await page.keyboard.press('Shift+Alt+ArrowUp');
    await page.keyboard.press('Shift+Alt+ArrowUp');
    await expect(endOf(nijo)).toHaveText('15:45');
    await expect(lengthOf(nijo)).toHaveText('1 h 45');
    await expect.poll(() => saved(page, 'ev-nijo')).toEqual({ start: h(14), end: h(15, 45), estMin: null });

    await page.keyboard.press('Alt+ArrowDown');
    await expect(nijo).toHaveAccessibleName(/, at 14:15,/);
    await expect(endOf(nijo)).toHaveText('16:00');
    await expect.poll(() => saved(page, 'ev-nijo')).toEqual({ start: h(14, 15), end: h(16), estMin: null });
  });

  test('on a block with no clock time, Shift+Alt and the arrows change its rough length; Alt alone moves it down its part', async ({ page }) => {
    const kiyomizu = block(page, DAY2, NAME.kiyomizu);
    await kiyomizu.focus();
    await page.keyboard.press('Shift+Alt+ArrowDown');
    await expect(lengthOf(kiyomizu)).toHaveText('about 1 h 45');
    await expect.poll(() => saved(page, 'ev-kiyomizu')).toEqual({ start: null, end: null, estMin: 105 });
    await page.keyboard.press('Shift+Alt+ArrowUp');
    await page.keyboard.press('Shift+Alt+ArrowUp');
    await expect(lengthOf(kiyomizu)).toHaveText('about 1 h 15');
    await expect.poll(() => saved(page, 'ev-kiyomizu')).toEqual({ start: null, end: null, estMin: 75 });

    const sannenzaka = block(page, DAY2, NAME.sannenzaka);
    expect((await kiyomizu.boundingBox())!.y).toBeLessThan((await sannenzaka.boundingBox())!.y);
    await page.keyboard.press('Alt+ArrowDown');
    await expect.poll(async () => (await kiyomizu.boundingBox())!.y > (await sannenzaka.boundingBox())!.y).toBe(true);
  });
});

test.describe('by touch', () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, prefs: { calView: 'time' } });

  test('the edges show only on the selected block, a grip at its top and one at its foot, and a finger on a grip drags the foot', async ({ page }) => {
    await openPlanner(page);
    const item = itemOf(page, DAY1, NAME.nijo);
    const nijo = block(page, DAY1, NAME.nijo);
    await bringIn(page, nijo);
    await expect(edgeOf(item, 'start')).toBeHidden();
    await expect(edgeOf(item, 'end')).toBeHidden();

    // A tap selects the block and opens its menu, which covers the plan on a phone; closed, the
    // block stays selected.
    const box = (await nijo.boundingBox())!;
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    const sheet = panel(page, 'Event');
    await expect(sheet).toHaveAccessibleName(`Event ${NAME.nijo}`);
    await sheet.getByRole('button', { name: 'Close' }).tap();
    await expect(sheet).toHaveCount(0);
    await expect(nijo).toHaveAttribute('aria-pressed', 'true');
    await expect(edgeOf(item, 'start')).toBeVisible();
    await expect(edgeOf(item, 'end')).toBeVisible();
    // Big enough for a finger.
    const grip = (await edgeOf(item, 'end').boundingBox())!;
    expect(grip.height).toBeGreaterThanOrEqual(20);
    expect(grip.width).toBeGreaterThanOrEqual(44);
    // Another block's edges stay hidden.
    await expect(edgeOf(itemOf(page, DAY1, NAME.arrive), 'end')).toBeHidden();

    // A finger on the foot's grip, an hour down.
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', at: Point) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [at] });
    const at = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
    await touch('touchStart', at);
    for (let i = 1; i <= 6; i++) await touch('touchMove', { x: at.x, y: at.y + i * 10 });
    await expect(tipOf(item)).toHaveText('17:00, 3 h');
    await touch('touchEnd', { x: at.x, y: at.y + 60 });
    await cdp.detach();
    await expect(endOf(nijo)).toHaveText('17:00');
    await expect.poll(() => saved(page, 'ev-nijo')).toEqual({ start: h(14), end: h(17), estMin: null });
  });
});
