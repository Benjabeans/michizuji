/**
 * Carrying the empty pin of a place from the map onto the plan (web/src/map/pins.ts,
 * web/src/shell/MapPane.tsx, and `dragStart` in web/src/plan/drag.ts). With the plan beside the
 * map, the hollow pin of a place that has no event yet (`data-carry`, a grab cursor) can be
 * pressed and moved onto the plan, as its chip in the "Not placed yet" tray can: it becomes an
 * event where it is let go. A press that does not move still opens the place; a drag from any
 * other pin, or from this one in the Map layout or by touch, still pans the map.
 *
 * In the fixture, Philosopher's Path is the place on the map with no event. With the map
 * showing the whole trip its pin is always there, at the right of the map.
 */
import type { Locator, Page } from '@playwright/test';
import { DAY1, DAY2, DAY3, NAME, PLACE, TITLE } from './fixture.ts';
import { bareMapPoint, dayColumn, dayDrop, dayName, drag, eventRow, openPlanner, panel, part, pin, pins, rowTitles, savedTrip } from './helpers.ts';
import { expect, test } from './test.ts';

test.use({ prefs: { mapScope: 'trip' } });

type Point = { x: number; y: number };

const h = (hours: number, minutes = 0) => hours * 60 + minutes;
const PATH_TITLE = `${PLACE.path.name} ${PLACE.path.nameLocal}`;
/** The empty pin, and the numbered one it becomes on Tuesday or Wednesday. */
const emptyPin = (page: Page) => pin(page, `Not placed yet: ${PLACE.path.name}`);
/** A pin of a planned stop, to see whether the map has moved. */
const nijoPin = (page: Page) => pin(page, `Day 1: ${NAME.nijo}`);
/** The place's chip in the "Not placed yet" tray. */
const chip = (page: Page) => page.getByRole('button', { name: PLACE.path.name, exact: true });
const ghost = (page: Page) => page.locator('.drag-ghost');
const dragging = (page: Page) => page.locator('html');
const events = async (page: Page) => Object.values((await savedTrip(page))?.events ?? {});
const madeAt = async (page: Page) => (await events(page)).filter((ev) => ev.placeId === PLACE.path.id);

/** The middle of a pin, after checking nothing is drawn over it there. */
async function middleOf(page: Page, target: Locator): Promise<Point> {
  await expect(target).toBeVisible();
  const box = (await target.boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  expect(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('.trip-map__pin'), at), 'nothing is over the pin').toBe(true);
  return at;
}

/** Where a pin is drawn now. */
async function whereIs(target: Locator): Promise<Point> {
  const box = (await target.boundingBox())!;
  return { x: box.x, y: box.y };
}
/** Where a pin is drawn once the map has come to rest after a pan (it glides on a little). */
async function restingAt(target: Locator): Promise<Point> {
  let last = await whereIs(target);
  await expect(async () => {
    await new Promise((r) => setTimeout(r, 150));
    const now = await whereIs(target);
    const still = Math.abs(now.x - last.x) < 0.5 && Math.abs(now.y - last.y) < 0.5;
    last = now;
    expect(still).toBe(true);
  }).toPass({ timeout: 5_000 });
  return last;
}
/** A pin moved with the map by about (dx, dy): a pan starts a few px late and glides a few on. */
function movedBy(before: Point, after: Point, dx: number, dy: number): void {
  expect(Math.abs(after.x - (before.x + dx)), 'the map moved with the pointer').toBeLessThanOrEqual(10);
  expect(Math.abs(after.y - (before.y + dy)), 'the map moved with the pointer').toBeLessThanOrEqual(10);
}
function samePlace(a: Point, b: Point): void {
  expect(Math.abs(a.x - b.x), 'the map has not moved').toBeLessThanOrEqual(1);
  expect(Math.abs(a.y - b.y), 'the map has not moved').toBeLessThanOrEqual(1);
}

/** Presses the empty pin and moves the pointer far enough to start carrying it. Returns how far down the pin it was pressed. */
async function pickUpPin(page: Page): Promise<number> {
  const target = emptyPin(page);
  const at = await middleOf(page, target);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x - 3, at.y + 3);
  await page.mouse.move(at.x - 12, at.y + 12, { steps: 3 });
  await expect(dragging(page)).toHaveClass(/\bis-dragging\b/);
  return (await target.boundingBox())!.height / 2;
}

test.beforeEach(async ({ page }) => {
  await openPlanner(page);
  await expect(page.locator('.trip-map canvas.maplibregl-canvas')).toBeVisible();
  await expect(emptyPin(page)).toBeVisible();
});

test.describe('beside the plan', () => {
  test('only the empty pin of a place with no event can be carried, and it shows a hand to grab it with', async ({ page }) => {
    const empty = emptyPin(page);
    await expect(empty).toHaveAttribute('data-state', 'candidate');
    await expect(empty).toHaveAttribute('data-carry', '');
    await expect(empty).toHaveCSS('cursor', 'grab');
    for (const name of [`Day 1: ${NAME.arrive}`, `Day 1: ${NAME.nijo}`, `Day 2: ${NAME.tea}`, 'Stay: Lantern House']) {
      await expect(pin(page, name)).not.toHaveAttribute('data-carry');
      await expect(pin(page, name)).toHaveCSS('cursor', 'pointer');
    }
    await expect(pins(page).and(page.locator('[data-carry]'))).toHaveCount(1);
  });

  test('carried onto a part of a day in the list, it becomes an event there with no time, its menu opens, and its pin is numbered', async ({ page }) => {
    const morning = part(dayColumn(page, DAY2), 'Morning');
    await expect(rowTitles(morning)).toHaveText([TITLE.kiyomizu, TITLE.sannenzaka]);
    await drag(page, emptyPin(page), eventRow(morning, NAME.sannenzaka), 'bottom');

    await expect(rowTitles(morning)).toHaveText([TITLE.kiyomizu, TITLE.sannenzaka, PATH_TITLE]);
    const block = eventRow(morning, PLACE.path.name);
    await expect(block).toHaveAttribute('aria-pressed', 'true');
    await expect(panel(page, 'Event')).toHaveAccessibleName(`Event ${PLACE.path.name}`);
    await expect(chip(page)).toHaveCount(0);
    await expect(page.getByRole('heading', { name: /Not placed yet/ })).toContainText('1');
    // The pin is a stop of Tuesday's now, numbered, and can't be carried.
    await expect(emptyPin(page)).toHaveCount(0);
    const stop = pin(page, `Day 2: ${PLACE.path.name}`);
    await expect(stop).toBeAttached();
    await expect(stop).toHaveAttribute('data-state', 'placed');
    await expect(stop).not.toHaveAttribute('data-carry');
    await expect.poll(() => madeAt(page)).toHaveLength(1);
    expect((await madeAt(page))[0]).toMatchObject({ date: DAY2, partId: 'morning', start: null, end: null });
  });

  test('carried onto a day\'s heading, it goes to that day with no time', async ({ page }) => {
    await drag(page, emptyPin(page), dayDrop(page, DAY3));
    await expect(rowTitles(part(dayColumn(page, DAY3), 'Any time'))).toContainText([PATH_TITLE]);
    await expect(panel(page, 'Event')).toHaveAccessibleName(`Event ${PLACE.path.name}`);
    await expect.poll(() => madeAt(page)).toHaveLength(1);
    expect((await madeAt(page))[0]).toMatchObject({ date: DAY3, partId: null, start: null });
    await expect(pin(page, `Day 3: ${PLACE.path.name}`)).toBeAttached();
  });

  test('while it is carried a chip with the place\'s name follows the pointer, the pin is dimmed, and the map holds still', async ({ page }) => {
    const before = await whereIs(nijoPin(page));
    const made = (await events(page)).length;
    await pickUpPin(page);
    await expect(ghost(page)).toHaveCount(1);
    await expect(ghost(page)).toHaveClass(/\btray-chip\b/);
    await expect(ghost(page)).toHaveText(PLACE.path.name);
    await expect(emptyPin(page)).toHaveAttribute('data-drag-source');
    await expect(emptyPin(page)).not.toHaveCSS('opacity', '1');

    // Across the map and over the plan: the chip follows, and the map stays where it was.
    const map = (await page.locator('.trip-map').boundingBox())!;
    await page.mouse.move(map.x + 60, map.y + map.height / 2, { steps: 8 });
    let at = (await ghost(page).boundingBox())!;
    expect(Math.abs(at.x - (map.x + 60))).toBeLessThan(40);
    samePlace(await whereIs(nijoPin(page)), before);
    await page.mouse.move(300, 400, { steps: 8 });
    at = (await ghost(page).boundingBox())!;
    expect(Math.abs(at.x - 300)).toBeLessThan(40);
    samePlace(await whereIs(nijoPin(page)), before);

    // Escape lets go: nothing is made, nothing opens.
    await page.keyboard.press('Escape');
    await expect(dragging(page)).not.toHaveClass(/\bis-dragging\b/);
    await page.mouse.up();
    await expect(ghost(page)).toHaveCount(0);
    await expect(emptyPin(page)).not.toHaveAttribute('data-drag-source');
    await expect(panel(page, 'Event')).toHaveCount(0);
    await expect(panel(page, 'Place')).toHaveCount(0);
    await expect(chip(page)).toBeVisible();
    expect(await events(page)).toHaveLength(made);
    samePlace(await whereIs(nijoPin(page)), before);
    await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
  });

  test('let go over the map, it makes nothing and opens nothing, and the map has not moved', async ({ page }) => {
    const before = await whereIs(nijoPin(page));
    const made = (await events(page)).length;
    const spot = await bareMapPoint(page);
    await pickUpPin(page);
    await page.mouse.move(spot.x, spot.y, { steps: 8 });
    await page.mouse.up();
    await expect(dragging(page)).not.toHaveClass(/\bis-dragging\b/);
    await expect(ghost(page)).toHaveCount(0);
    await expect(panel(page, 'Event')).toHaveCount(0);
    await expect(panel(page, 'Place')).toHaveCount(0);
    await expect(emptyPin(page)).toHaveAttribute('data-state', 'candidate');
    await expect(chip(page)).toBeVisible();
    expect(await events(page)).toHaveLength(made);
    samePlace(await whereIs(nijoPin(page)), before);
    await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
  });

  test('a press that does not move opens the place', async ({ page }) => {
    const at = await middleOf(page, emptyPin(page));
    await page.mouse.click(at.x, at.y);
    await expect(panel(page, 'Place')).toHaveAccessibleName(`Place ${PLACE.path.name}`);
    await expect(dragging(page)).not.toHaveClass(/\bis-dragging\b/);
    expect(await madeAt(page)).toHaveLength(0);
  });

  test('a drag that starts on a numbered pin still moves the map', async ({ page }) => {
    const nijo = nijoPin(page);
    const before = await whereIs(nijo);
    const other = await whereIs(pin(page, `Day 2: ${NAME.tea}`));
    const at = await middleOf(page, nijo);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x - 60, at.y + 40, { steps: 10 });
    await expect(dragging(page)).not.toHaveClass(/\bis-dragging\b/);
    await expect(ghost(page)).toHaveCount(0);
    await page.mouse.up();
    movedBy(before, await restingAt(nijo), -60, 40);
    movedBy(other, await whereIs(pin(page, `Day 2: ${NAME.tea}`)), -60, 40);
    // Panned, not pressed: nothing opens.
    await expect(panel(page, 'Event')).toHaveCount(0);
  });

  test('while a place waits to be picked on the map, its pin can\'t be carried, and it can again afterwards', async ({ page }) => {
    await page.getByRole('button', { name: `${PLACE.kurama.name} (not on the map yet)` }).click();
    const sheet = panel(page, 'Place');
    await sheet.getByRole('button', { name: 'Pick on the map' }).click();
    const prompt = page.getByRole('status').filter({ hasText: `Click the map where ${PLACE.kurama.name} is` });
    await expect(prompt).toBeVisible();
    await expect(emptyPin(page)).not.toHaveAttribute('data-carry');
    await expect(pins(page).and(page.locator('[data-carry]'))).toHaveCount(0);

    await page.keyboard.press('Escape');
    await expect(prompt).toBeHidden();
    await expect(emptyPin(page)).toHaveAttribute('data-carry', '');
  });

  test('Undo takes the new event away, and the pin is empty again and can be carried', async ({ page }) => {
    await drag(page, emptyPin(page), dayDrop(page, DAY3));
    await expect(pin(page, `Day 3: ${PLACE.path.name}`)).toBeAttached();
    await expect.poll(() => madeAt(page)).toHaveLength(1);

    await page.getByRole('button', { name: 'Undo', exact: true }).and(page.locator('header *')).click();
    await expect(emptyPin(page)).toBeAttached();
    await expect(emptyPin(page)).toHaveAttribute('data-carry', '');
    await expect(emptyPin(page)).toHaveAttribute('data-state', 'candidate');
    await expect(pin(page, `Day 3: ${PLACE.path.name}`)).toHaveCount(0);
    await expect(rowTitles(part(dayColumn(page, DAY3), 'Any time'))).not.toContainText([PATH_TITLE]);
    await expect(chip(page)).toBeVisible();
    await expect.poll(() => madeAt(page)).toHaveLength(0);
  });
});

test.describe('beside the timeline', () => {
  test.use({ prefs: { mapScope: 'trip', calView: 'time' } });

  const grid = (page: Page, date: string) => page.getByRole('group', { name: dayName(date), exact: true }).and(page.locator('[data-drop-time]'));
  const anyTime = (page: Page, date: string) => page.getByRole('group', { name: `${dayName(date)}, any time`, exact: true });
  const dropTime = (page: Page) => page.locator('.drop-line .drop-time');

  test('carried onto the grid, it becomes a block around the time on the drop line, half an hour long', async ({ page }) => {
    const grabbedAt = await pickUpPin(page);
    const col = grid(page, DAY2);
    await expect(async () => {
      const box = (await col.boundingBox())!;
      const px = Number(await col.getAttribute('data-px'));
      await page.mouse.move(box.x + box.width / 2, box.y + h(9) * px + grabbedAt, { steps: 6 });
      await expect(dropTime(page)).toHaveText('09:00', { timeout: 500 });
    }).toPass({ timeout: 10_000 });
    await page.mouse.up();
    await expect(dragging(page)).not.toHaveClass(/\bis-dragging\b/);

    const block = eventRow(col, PLACE.path.name);
    await expect(block).toHaveAccessibleName(new RegExp(`^${PLACE.path.name}, (Activity, )?around 09:00, stop \\d$`));
    await expect(block).toHaveAttribute('data-flexible', 'true');
    await expect(panel(page, 'Event')).toHaveAccessibleName(`Event ${PLACE.path.name}`);
    await expect.poll(() => madeAt(page)).toHaveLength(1);
    expect((await madeAt(page))[0]).toMatchObject({ date: DAY2, placeId: PLACE.path.id, start: h(9), end: null, estMin: 30, flexible: true });
    await expect(pin(page, `Day 2: ${PLACE.path.name}`)).toBeAttached();
  });

  test('carried onto the "Any time" row, it becomes a block there with no time', async ({ page }) => {
    await drag(page, emptyPin(page), anyTime(page, DAY1));
    await expect(rowTitles(anyTime(page, DAY1))).toHaveText([PATH_TITLE]);
    await expect(panel(page, 'Event')).toHaveAccessibleName(`Event ${PLACE.path.name}`);
    await expect.poll(() => madeAt(page)).toHaveLength(1);
    expect((await madeAt(page))[0]).toMatchObject({ date: DAY1, partId: null, start: null });
  });
});

test.describe('with the map alone', () => {
  test.use({ prefs: { mapScope: 'trip', layout: 'map' } });

  test('the empty pin can\'t be carried: a drag from it moves the map, and no chip follows', async ({ page }) => {
    // Brought in from near the top edge of the map first, by panning from bare ground.
    const empty = emptyPin(page);
    await expect(empty).not.toHaveAttribute('data-carry');
    const spot = await bareMapPoint(page);
    await page.mouse.move(spot.x, spot.y);
    await page.mouse.down();
    await page.mouse.move(spot.x - 100, spot.y + 200, { steps: 10 });
    await page.mouse.up();
    await expect(empty).not.toHaveCSS('cursor', 'grab');

    const before = await restingAt(empty);
    const at = await middleOf(page, empty);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x - 80, at.y + 50, { steps: 10 });
    await expect(dragging(page)).not.toHaveClass(/\bis-dragging\b/);
    await expect(ghost(page)).toHaveCount(0);
    await page.mouse.up();
    movedBy(before, await restingAt(empty), -80, 50);
    expect(await madeAt(page)).toHaveLength(0);
  });
});

test.describe('by touch', () => {
  test.use({ hasTouch: true });

  test('a finger on the empty pin moves the map, and carries nothing', async ({ page }) => {
    const empty = emptyPin(page);
    const before = await whereIs(empty);
    const at = await middleOf(page, empty);
    const to = { x: at.x - 80, y: at.y + 60 };
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', p: Point) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [p] });
    await touch('touchStart', at);
    for (let i = 1; i <= 10; i++) await touch('touchMove', { x: at.x + ((to.x - at.x) * i) / 10, y: at.y + ((to.y - at.y) * i) / 10 });
    await expect(dragging(page)).not.toHaveClass(/\bis-dragging\b/);
    await expect(ghost(page)).toHaveCount(0);
    await touch('touchEnd', to);
    await cdp.detach();
    const after = await whereIs(empty);
    expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeGreaterThan(40);
    expect(await madeAt(page)).toHaveLength(0);
  });
});
