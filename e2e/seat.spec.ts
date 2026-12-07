import type { Locator, Page } from '@playwright/test';
import type { TripEventV2, TripFileV2 } from '@shared';
import { DAY1, DAY2, EVENT, NAME, PLACE, STAY, TRIP_NAME, tripState } from './fixture.ts';
import { bareRow, dayColumn, dayHeader, eventRow, openMenu, openPlanner, openSub, panel, pin, savedTrip } from './helpers.ts';
import { expect, test } from './test.ts';
import { stubTransit } from './transit-stub.ts';

/**
 * Where a menu sits (docs/plan.md §4). Opening one moves nothing: beside a map it is a card
 * floating on the map's left, under the search box; the Plan layout keeps a column for it that
 * shows the day in focus while nothing is open; where neither fits it covers the right edge.
 */

/** The card a menu sits in over the map (Split and Map layouts). */
const card = (page: Page) => page.locator('.menu-card');
/** The Plan layout's column for the menu. */
const menuColumn = (page: Page) => page.locator('.menu-column');
/** The map itself, under everything that floats over it. */
const mapArea = (page: Page) => page.locator('.trip-map');
/** The map's side of the window, with its header. */
const mapSide = (page: Page) => page.locator('.map-side');
/** The tooltip of the selected pin. */
const tip = (page: Page) => page.locator('.trip-map__tip');
/** The count of stops the map shows ("Stops, Mon 7"), in its box. */
const stopCount = (page: Page) => page.getByText(/^Stops, /);
/** The note under it: "1 event has no place on the map yet." */
const missingNote = (page: Page) => page.getByText(/no place on the map yet\.$/);
const searchBox = (page: Page) => page.getByRole('combobox', { name: /search places/i });
const layoutButton = (page: Page, name: string) => page.getByRole('group', { name: 'Layout' }).getByRole('button', { name, exact: true });
const stepper = (sheet: Locator) => sheet.getByRole('group', { name: 'Blocks of the day' });

type Box = { x: number; y: number; width: number; height: number };
const same = (a: Box, b: Box, by = 0.5) => Math.abs(a.x - b.x) <= by && Math.abs(a.y - b.y) <= by && Math.abs(a.width - b.width) <= by && Math.abs(a.height - b.height) <= by;
const centre = (b: Box) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
/** Where a box sits and how wide it is, leaving out its height (a selected block's 1.5 px border is drawn 1 px). */
const samePlace = (a: Box, b: Box) => Math.abs(a.x - b.x) <= 0.5 && Math.abs(a.y - b.y) <= 0.5 && Math.abs(a.width - b.width) <= 0.5;
const right = (b: Box) => b.x + b.width;
const bottom = (b: Box) => b.y + b.height;

/** The box of something once it has stopped moving: a card rising in, a pin while the map pans. */
async function still(target: Locator): Promise<Box> {
  let box: Box | null = null;
  await expect
    .poll(
      async () => {
        const was = box;
        box = await target.boundingBox();
        return box !== null && was !== null && same(box, was);
      },
      { intervals: [120] },
    )
    .toBe(true);
  return box!;
}

/** Checks `inner` lies within `outer`. */
function within(inner: Box, outer: Box): void {
  expect(inner.x).toBeGreaterThanOrEqual(outer.x - 0.5);
  expect(inner.y).toBeGreaterThanOrEqual(outer.y - 0.5);
  expect(right(inner)).toBeLessThanOrEqual(right(outer) + 0.5);
  expect(bottom(inner)).toBeLessThanOrEqual(bottom(outer) + 0.5);
}

/** The widths of the day columns on screen. */
const dayWidths = async (page: Page) => (await page.locator('[data-drop-column]').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().width)));

test.describe('in Split, a menu is a card on the map', () => {
  test.beforeEach(async ({ page }) => {
    await openPlanner(page);
    await expect(mapArea(page).locator('canvas.maplibregl-canvas')).toBeVisible();
  });

  test('a pressed block opens its menu in a card on the map, and nothing in the plan moves', async ({ page }) => {
    const day1 = dayColumn(page, DAY1);
    const nijo = eventRow(day1, NAME.nijo);
    const before = { day: await still(day1), row: await nijo.boundingBox(), map: await mapSide(page).boundingBox() };
    await expect(card(page)).toHaveCount(0);

    await nijo.click();
    const sheet = panel(page, 'Event');
    await expect(sheet).toHaveAccessibleName(`Event ${NAME.nijo}`);
    // Inside the map pane, on its left under the search box: 380 px wide, 12 in and 56 down.
    await expect(mapSide(page).locator('.menu-card').getByRole('region', { name: `Event ${NAME.nijo}` })).toBeVisible();
    const box = await still(card(page));
    const area = (await mapArea(page).boundingBox())!;
    expect(box.width).toBe(380);
    expect(box.x - area.x).toBeCloseTo(12, 0);
    expect(box.y - area.y).toBeCloseTo(56, 0);
    within(box, (await mapSide(page).boundingBox())!);
    // The plan keeps its width and the block its place; the map its size.
    expect(same((await day1.boundingBox())!, before.day)).toBe(true);
    expect(samePlace((await nijo.boundingBox())!, before.row!)).toBe(true);
    expect(same((await mapSide(page).boundingBox())!, before.map!)).toBe(true);

    // Another block: the same card, now about it.
    const theCard = await card(page).elementHandle();
    await eventRow(day1, NAME.pontocho).click();
    await expect(sheet).toHaveAccessibleName(`Event ${NAME.pontocho}`);
    await expect(card(page)).toHaveCount(1);
    expect(await card(page).evaluate((el, was) => el === was, theCard)).toBe(true);
    expect(samePlace(await still(card(page)), box)).toBe(true);

    // Escape closes it, and so does ✕; the plan has not moved.
    await page.keyboard.press('Escape');
    await expect(card(page)).toHaveCount(0);
    await expect(eventRow(day1, NAME.pontocho)).toHaveAttribute('aria-pressed', 'true');
    await nijo.click();
    await expect(card(page)).toBeVisible();
    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(card(page)).toHaveCount(0);
    expect(same((await day1.boundingBox())!, before.day)).toBe(true);
    expect(samePlace((await nijo.boundingBox())!, before.row!)).toBe(true);
  });

  test('a tall menu stays within the map, and its body scrolls to the sub-block just opened', async ({ page }) => {
    const sheet = await openMenu(page, NAME.nijo);
    await openSub(sheet, 'When');
    const where = await openSub(sheet, 'Where');
    const area = (await mapArea(page).boundingBox())!;
    const box = await still(card(page));
    within(box, area);
    expect(box.height).toBeLessThanOrEqual(area.height - 68 + 0.5);
    // What does not fit scrolls inside the card.
    const body = card(page).locator('section > .overflow-y-auto');
    expect(await body.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    // Where, opened last, was scrolled up into sight once it had unfolded.
    await expect.poll(async () => bottom((await where.boundingBox())!) <= bottom((await body.boundingBox())!) + 1).toBe(true);
    await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  });

  test('every kind of menu opens in the card', async ({ page }) => {
    await stubTransit(page);
    const inCard = (kind: string, name: string) => card(page).getByRole('region', { name: `${kind} ${name}` });

    await bareRow(page, PLACE.nijo.name).click();
    await expect(inCard('Transport', `${PLACE.station.name} to ${PLACE.nijo.name}`)).toBeVisible();

    await page.getByRole('button', { name: /^Stay: Lantern House, / }).click();
    await expect(inCard('Stay', STAY.lantern.name)).toBeVisible();

    await page.getByRole('button', { name: 'Edit Mon 7' }).click();
    await expect(inCard('Day', 'Mon, Apr 7')).toBeVisible();

    await page.getByRole('button', { name: `${PLACE.kurama.name} (not on the map yet)` }).click();
    await expect(inCard('Place', PLACE.kurama.name)).toBeVisible();

    await page.getByRole('button', { name: 'Trip settings' }).click();
    await expect(inCard('Settings', TRIP_NAME)).toBeVisible();
    // One menu at a time, in the one card.
    await expect(card(page)).toHaveCount(1);
    await expect(card(page).getByRole('region')).toHaveCount(1);
    within(await still(card(page)), (await mapArea(page).boundingBox())!);
  });

  test.describe('a trip saved by an older version', () => {
    /** The test trip as version 2 had it: one block with a title that said more than its place. */
    function olderTrip(): TripFileV2 {
      const state = tripState();
      const events: Record<string, TripEventV2> = {};
      for (const ev of Object.values(state.events)) events[ev.id] = { ...ev, titleLocal: '', categoryId: ev.categoryId ?? 'activity' };
      events[EVENT.arrive.id]!.title = 'Arrive at Kyoto Station';
      return { version: 2, state: { ...state, events } };
    }
    test.use({ trip: olderTrip() });

    test('what changed opens in the card too', async ({ page }) => {
      await page.getByRole('button', { name: 'See what changed' }).click();
      await expect(card(page).getByRole('region', { name: /^What changed / })).toBeVisible();
      within(await still(card(page)), (await mapArea(page).boundingBox())!);
    });
  });

  test('a pin pressed on the map opens its block\'s menu', async ({ page }) => {
    const nijo = pin(page, `Stop 2: ${NAME.nijo}`);
    await nijo.click();
    await expect(nijo).toHaveAttribute('aria-pressed', 'true');
    await expect(card(page).getByRole('region', { name: `Event ${NAME.nijo}` })).toBeVisible();
    await expect(eventRow(dayColumn(page, DAY1), NAME.nijo)).toHaveAttribute('aria-pressed', 'true');
    await expect(tip(page)).toHaveCount(0);
  });

  test('on a map this narrow the stop count sits under the search box, and gives way to a card', async ({ page }) => {
    // At 1280 wide the map side is under 530 px.
    expect((await mapArea(page).boundingBox())!.width).toBeLessThan(530);
    const search = (await searchBox(page).boundingBox())!;
    await expect(stopCount(page)).toBeVisible();
    expect((await stopCount(page).boundingBox())!.y).toBeGreaterThan(bottom(search));
    await expect(missingNote(page)).toHaveText('1 event has no place on the map yet.');

    await openMenu(page, NAME.nijo);
    await expect(stopCount(page)).toBeHidden();
    await expect(missingNote(page)).toBeHidden();
    // Under 500 px there is no strip of map left beside the card, so pins are not kept clear of it.
    await expect(mapArea(page)).toHaveCSS('--tm-pad-left', '24px');
    await page.keyboard.press('Escape');
    await expect(stopCount(page)).toBeVisible();
  });
});

test.describe('in Split with the map about 770 px wide', () => {
  // Room for a strip of map beside a card, which a stop under the card is moved into.
  test.use({ prefs: { split: 0.4 } });

  test.beforeEach(async ({ page }) => {
    await openPlanner(page);
    await expect(mapArea(page).locator('canvas.maplibregl-canvas')).toBeVisible();
  });

  test('a stop picked where the card would cover it is moved clear of the card; its tooltip waits for the card to close', async ({ page }) => {
    const nijo = pin(page, `Stop 2: ${NAME.nijo}`);
    const area = (await mapArea(page).boundingBox())!;
    // Under where the card will be: within its 380 px from 12 px in, and below its top.
    const start = centre(await still(nijo));
    expect(start.x).toBeGreaterThan(area.x + 12);
    expect(start.x).toBeLessThan(area.x + 12 + 380);
    expect(start.y).toBeGreaterThan(area.y + 56);

    await eventRow(dayColumn(page, DAY1), NAME.nijo).click();
    const box = await still(card(page));
    // Pins keep to the map right of the card: 12 + 380 + 24 px from the left.
    await expect(mapArea(page)).toHaveCSS('--tm-pad-left', '416px');
    const moved = centre(await still(nijo));
    expect(moved.x).toBeGreaterThan(right(box));
    expect(moved.x).toBeLessThan(right(area));
    expect(moved.y).toBeGreaterThan(area.y);
    expect(moved.y).toBeLessThan(bottom(area));
    // The card says what the stop is, so its tooltip is left out while the card is about it.
    await expect(nijo).toHaveAttribute('aria-pressed', 'true');
    await expect(tip(page)).toHaveCount(0);

    // Closed, the stop is still picked, its tooltip back, and the map where it was.
    await panel(page, 'Event').getByRole('button', { name: 'Close' }).click();
    await expect(card(page)).toHaveCount(0);
    await expect(mapArea(page)).toHaveCSS('--tm-pad-left', '24px');
    await expect(nijo).toHaveAttribute('aria-pressed', 'true');
    await expect(tip(page)).toBeVisible();
    await expect(page.locator('.trip-map').getByRole('group', { name: NAME.nijo, exact: true })).toContainText('Stop 2, at 14:00');
    expect(Math.abs(centre(await still(nijo)).x - moved.x)).toBeLessThan(1);

    // Pressed again on the map, already in the clear: its menu opens and the map stays put.
    const station = pin(page, `Stop 1: ${NAME.arrive}`);
    const stationAt = await station.boundingBox();
    await nijo.click();
    await expect(card(page).getByRole('region', { name: `Event ${NAME.nijo}` })).toBeVisible();
    await still(card(page));
    await page.waitForTimeout(600);
    expect(Math.abs(centre((await nijo.boundingBox())!).x - moved.x)).toBeLessThan(1);
    expect(Math.abs(centre((await nijo.boundingBox())!).y - moved.y)).toBeLessThan(1);
    if (stationAt) expect(same((await station.boundingBox())!, stationAt)).toBe(true);
    await expect(tip(page)).toHaveCount(0);
  });
});

test.describe('in Split with a wide map', () => {
  // The plan a quarter of the width: the map is about 960 px wide, with room beside a card.
  test.use({ prefs: { split: 0.25 } });

  test.beforeEach(async ({ page }) => {
    await openPlanner(page);
    await expect(mapArea(page).locator('canvas.maplibregl-canvas')).toBeVisible();
  });

  test('the stop count and its note sit beside the search box, and stay while a card is open', async ({ page }) => {
    const search = (await searchBox(page).boundingBox())!;
    const area = (await mapArea(page).boundingBox())!;
    const count = (await stopCount(page).boundingBox())!;
    expect(count.x).toBeGreaterThan(right(search));
    expect(count.x - area.x).toBeGreaterThanOrEqual(404 - 0.5);
    expect(count.y).toBeLessThan(bottom(search));
    await expect(missingNote(page)).toBeVisible();

    await openMenu(page, NAME.nijo);
    const box = await still(card(page));
    await expect(stopCount(page)).toBeVisible();
    await expect(missingNote(page)).toBeVisible();
    // Clear of the card and of each other.
    expect((await stopCount(page).boundingBox())!.x).toBeGreaterThan(right(box));
    expect((await missingNote(page).boundingBox())!.x).toBeGreaterThan(right(box));
  });

  test('a pin already clear of the card does not move the map when its menu opens; the stay\'s pin opens the stay', async ({ page }) => {
    const lantern = pin(page, `Stay: ${STAY.lantern.name}`);
    const nijo = pin(page, `Stop 2: ${NAME.nijo}`);
    const area = (await mapArea(page).boundingBox())!;
    const before = { lantern: centre(await still(lantern)), nijo: await still(nijo) };
    // Right of the card's edge, by more than the 24 + 40 px the map keeps clear beside it.
    expect(before.lantern.x).toBeGreaterThan(area.x + 12 + 380 + 24 + 40);

    await lantern.click();
    await expect(card(page).getByRole('region', { name: `Stay ${STAY.lantern.name}` })).toBeVisible();
    await expect(lantern).toHaveAttribute('aria-pressed', 'true');
    await still(card(page));
    // Long enough for a pan (450 ms) to have begun and ended.
    await page.waitForTimeout(600);
    // The pressed pin grows a little, about its centre; the others stay exactly where they were.
    const after = centre((await lantern.boundingBox())!);
    expect(Math.abs(after.x - before.lantern.x)).toBeLessThan(1);
    expect(Math.abs(after.y - before.lantern.y)).toBeLessThan(1);
    expect(same((await nijo.boundingBox())!, before.nijo)).toBe(true);
    await expect(tip(page)).toHaveCount(0);

    // A stay's pin is pressed for as long as its menu is open: closed, it lets go.
    await page.keyboard.press('Escape');
    await expect(card(page)).toHaveCount(0);
    await expect(lantern).toHaveAttribute('aria-pressed', 'false');
    await expect(tip(page)).toHaveCount(0);
  });

  test('picking a spot folds the card to its strip, so the map takes the click; Escape gives up and unfolds it', async ({ page }) => {
    await page.getByRole('button', { name: `${PLACE.kurama.name} (not on the map yet)` }).click();
    const sheet = panel(page, 'Place');
    await expect(sheet).toHaveAccessibleName(`Place ${PLACE.kurama.name}`);
    const open = await still(card(page));
    const prompt = page.getByRole('status').filter({ hasText: `Click the map where ${PLACE.kurama.name} is` });

    // Escape gives up: the card unfolds, still about the place, which has no spot yet.
    await sheet.getByRole('button', { name: 'Pick on the map' }).click();
    await expect(prompt).toBeVisible();
    await expect(card(page)).toHaveAttribute('data-folded', '');
    await expect(sheet.getByText('Not on the map yet.')).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(prompt).toBeHidden();
    await expect(card(page)).not.toHaveAttribute('data-folded');
    await expect(sheet).toHaveAccessibleName(`Place ${PLACE.kurama.name}`);
    await expect(sheet.getByText('Not on the map yet.')).toBeVisible();

    await sheet.getByRole('button', { name: 'Pick on the map' }).click();
    await expect(card(page)).toHaveAttribute('data-folded', '');
    // Folded to its strip: the kind and the close button, and nothing under it.
    const folded = await still(card(page));
    expect(folded.height).toBeLessThan(60);
    await expect(sheet.getByRole('button', { name: 'Close' })).toBeVisible();
    // Where the card's body was, the map now takes the click.
    const at = { x: open.x + open.width / 2, y: open.y + open.height * 0.6 };
    expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName, at)).toBe('CANVAS');
    await page.mouse.click(at.x, at.y);

    await expect(prompt).toBeHidden();
    await expect(card(page)).not.toHaveAttribute('data-folded');
    await expect(sheet.getByText('Set by hand')).toBeVisible();
    await expect.poll(async () => (await savedTrip(page))?.places[PLACE.kurama.id]?.located).toBe('manual');
  });
});

test.describe('in Split with the map under 404 px wide', () => {
  // The plan three quarters of the width: the map side is 320 px, too narrow for a card.
  test.use({ prefs: { split: 0.75 } });

  test.beforeEach(async ({ page }) => {
    await openPlanner(page);
    await expect(mapArea(page).locator('canvas.maplibregl-canvas')).toBeVisible();
  });

  test('a menu covers the right edge, a pin pressed only selects, and the menu steps aside while a spot is picked', async ({ page }) => {
    expect((await mapSide(page).boundingBox())!.width).toBeLessThan(404);
    const sheet = await openMenu(page, NAME.pontocho);
    await expect(card(page)).toHaveCount(0);
    const box = await still(sheet);
    expect(right(box)).toBe(1280);
    expect(box.width).toBeGreaterThanOrEqual(399);
    expect(box.width).toBeLessThanOrEqual(400);
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);

    // With the menu over the map, a pin selects its block and opens nothing.
    const nijo = pin(page, `Stop 2: ${NAME.nijo}`);
    await nijo.click();
    await expect(nijo).toHaveAttribute('aria-pressed', 'true');
    await expect(eventRow(dayColumn(page, DAY1), NAME.nijo)).toHaveAttribute('aria-pressed', 'true');
    await expect(panel(page, 'Event')).toHaveCount(0);
    await expect(page.locator('.trip-map').getByRole('group', { name: NAME.nijo, exact: true })).toBeVisible();

    await page.getByRole('button', { name: `${PLACE.kurama.name} (not on the map yet)` }).click();
    const place = panel(page, 'Place');
    await place.getByRole('button', { name: 'Pick on the map' }).click();
    await expect(page.getByRole('status').filter({ hasText: `Click the map where ${PLACE.kurama.name} is` })).toBeVisible();
    await expect(place).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(place).toBeVisible();
    await expect(place.getByText('Not on the map yet.')).toBeVisible();
  });
});

test.describe('in the Map layout', () => {
  test.use({ prefs: { layout: 'map' } });

  test.beforeEach(async ({ page }) => {
    await openPlanner(page);
    await expect(mapArea(page).locator('canvas.maplibregl-canvas')).toBeVisible();
  });

  test('arrows on the menu step through the day\'s blocks in order, the one with no place too', async ({ page }) => {
    await pin(page, `Stop 1: ${NAME.arrive}`).click();
    const sheet = panel(page, 'Event');
    await expect(card(page).getByRole('region', { name: `Event ${NAME.arrive}` })).toBeVisible();
    const steps = stepper(sheet);
    const previous = steps.getByRole('button', { name: 'Previous block' });
    const next = steps.getByRole('button', { name: 'Next block' });
    await expect(steps).toContainText('1 of 3');
    await expect(steps.getByLabel('Block 1 of 3')).toBeVisible();
    await expect(previous).toBeDisabled();

    await next.click();
    await expect(sheet).toHaveAccessibleName(`Event ${NAME.nijo}`);
    await expect(steps).toContainText('2 of 3');
    await expect(pin(page, `Stop 2: ${NAME.nijo}`)).toHaveAttribute('aria-pressed', 'true');

    // Dinner has no place, so no pin: the arrows are the way to it here.
    await next.click();
    await expect(sheet).toHaveAccessibleName(`Event ${NAME.pontocho}`);
    await expect(steps).toContainText('3 of 3');
    await expect(next).toBeDisabled();
    await expect(previous).toBeEnabled();

    await previous.click();
    await expect(sheet).toHaveAccessibleName(`Event ${NAME.nijo}`);
    await previous.click();
    await expect(sheet).toHaveAccessibleName(`Event ${NAME.arrive}`);
    await expect(previous).toBeDisabled();
  });

  test('the arrows are not offered where the plan is on screen', async ({ page }) => {
    await layoutButton(page, 'Split').click();
    const sheet = await openMenu(page, NAME.nijo);
    await expect(card(page)).toBeVisible();
    await expect(stepper(sheet)).toHaveCount(0);
    await layoutButton(page, 'Plan').click();
    await expect(menuColumn(page).getByRole('region', { name: `Event ${NAME.nijo}` })).toBeVisible();
    await expect(stepper(sheet)).toHaveCount(0);
  });
});

test('a menu open when the layout changes stays open, in the seat of the new layout', async ({ page }) => {
  await openPlanner(page);
  await openMenu(page, NAME.nijo);
  const region = (scope: Locator) => scope.getByRole('region', { name: `Event ${NAME.nijo}` });
  await expect(region(card(page))).toBeVisible();

  await layoutButton(page, 'Plan').click();
  await expect(region(menuColumn(page))).toBeVisible();
  await expect(card(page)).toHaveCount(0);

  await layoutButton(page, 'Map').click();
  await expect(region(card(page))).toBeVisible();
  await expect(menuColumn(page)).toHaveCount(0);

  await layoutButton(page, 'Split').click();
  await expect(region(card(page))).toBeVisible();
  await expect(page.getByRole('region', { name: /^Event / })).toHaveCount(1);
});

test.describe('in the Plan layout, the menu has a column', () => {
  test.use({ prefs: { layout: 'plan' } });

  test.beforeEach(async ({ page }) => {
    await openPlanner(page);
  });

  test('which shows the day in focus while nothing is open; a block\'s menu takes it over, and Escape gives it back', async ({ page }) => {
    const column = menuColumn(page);
    const box = (await column.boundingBox())!;
    expect(box.width).toBe(400);
    expect(right(box)).toBe(1280);
    // At rest: the day in focus, which was not opened, so it has nothing to close.
    const day = panel(page, 'Day');
    await expect(column.getByRole('region', { name: 'Day Mon, Apr 7' })).toBeVisible();
    await expect(day.getByRole('button', { name: 'Close' })).toHaveCount(0);

    // Another day's heading puts that day in focus, and in the column.
    await dayHeader(page, DAY2).click();
    await expect(day).toHaveAccessibleName('Day Tue, Apr 8');

    const widths = await dayWidths(page);
    expect(widths).toHaveLength(3);
    await eventRow(dayColumn(page, DAY2), NAME.kiyomizu).click();
    await expect(column.getByRole('region', { name: `Event ${NAME.kiyomizu}` })).toBeVisible();
    await expect(day).toHaveCount(0);
    expect(await dayWidths(page)).toEqual(widths);
    expect(same((await column.boundingBox())!, box)).toBe(true);

    await page.keyboard.press('Escape');
    await expect(panel(page, 'Event')).toHaveCount(0);
    await expect(column.getByRole('region', { name: 'Day Tue, Apr 8' })).toBeVisible();
    expect(await dayWidths(page)).toEqual(widths);

    // Closing with ✕ gives it back too.
    await openMenu(page, NAME.kiyomizu);
    await panel(page, 'Event').getByRole('button', { name: 'Close' }).click();
    await expect(column.getByRole('region', { name: 'Day Tue, Apr 8' })).toBeVisible();
  });

  test('a day opened with its edit button has a Close, which goes back to the day at rest', async ({ page }) => {
    await page.getByRole('button', { name: 'Edit Mon 7' }).click();
    const day = panel(page, 'Day');
    await expect(menuColumn(page).getByRole('region', { name: 'Day Mon, Apr 7' })).toBeVisible();
    await day.getByRole('button', { name: 'Close' }).click();
    await expect(day).toHaveAccessibleName('Day Mon, Apr 7');
    await expect(day.getByRole('button', { name: 'Close' })).toHaveCount(0);
  });

  test('under 900 px wide there is no column, and a menu covers the right edge', async ({ page }) => {
    await page.setViewportSize({ width: 880, height: 720 });
    await expect(menuColumn(page)).toHaveCount(0);
    await expect(panel(page, 'Day')).toHaveCount(0);
    const widths = await dayWidths(page);

    const sheet = await openMenu(page, NAME.nijo);
    // 400 px with its 1 px rule on the left.
    const box = await still(sheet);
    expect(right(box)).toBe(880);
    expect(box.width).toBeGreaterThanOrEqual(399);
    expect(box.width).toBeLessThanOrEqual(400);
    expect(await dayWidths(page)).toEqual(widths);
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });

  test('a menu takes the whole screen, and a pin pressed on the map only selects', async ({ page }) => {
    await openPlanner(page);
    await eventRow(page, NAME.nijo).tap();
    const sheet = panel(page, 'Event');
    await expect(sheet).toBeVisible();
    // The whole width, but for the 1 px rule on its left.
    const box = await still(sheet);
    expect(box.x).toBeLessThanOrEqual(1);
    expect(right(box)).toBe(390);
    await expect(card(page)).toHaveCount(0);
    await sheet.getByRole('button', { name: 'Close' }).tap();
    await expect(sheet).toHaveCount(0);

    await layoutButton(page, 'Map').tap();
    await expect(mapArea(page).locator('canvas.maplibregl-canvas')).toBeVisible();
    const station = pin(page, `Stop 1: ${NAME.arrive}`);
    await station.tap();
    await expect(station).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.trip-map').getByRole('group', { name: NAME.arrive, exact: true })).toContainText('Stop 1, at 10:00');
    await expect(panel(page, 'Event')).toHaveCount(0);
    await expect(card(page)).toHaveCount(0);
  });
});
