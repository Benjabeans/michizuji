import type { Locator, Page } from '@playwright/test';
import { DAY1, DAY3, NAME, PLACE, STAY } from './fixture.ts';
import { bareMapPoint, dayColumn, dayHeader, eventRow, openPlanner, panel, pin, pins, savedTrip } from './helpers.ts';
import { expect, test } from './test.ts';

test.beforeEach(async ({ page }) => {
  await openPlanner(page);
  await expect(page.locator('.trip-map canvas.maplibregl-canvas')).toBeVisible();
});

/** Checks the map shows exactly these pins (by accessible name). */
async function expectPins(page: Page, names: string[]): Promise<void> {
  await expect(pins(page)).toHaveCount(names.length);
  for (const name of names) await expect(pin(page, name)).toBeAttached();
}

test('selecting an event presses its pin and opens its menu beside it, and pressing a pin selects its event', async ({ page }) => {
  const arrive = pin(page, `Stop 1: ${NAME.arrive}`);
  const nijo = pin(page, `Stop 2: ${NAME.nijo}`);
  /** The selected pin's tooltip: a group named by the stop, inside the map. */
  const tip = (name: string) => page.locator('.trip-map').getByRole('group', { name, exact: true });
  await expect(arrive).toHaveAttribute('aria-pressed', 'false');

  // Kyoto Station is also the last day's stop: the row is the first day's.
  const arriveRow = eventRow(dayColumn(page, DAY1), NAME.arrive);
  await arriveRow.click();
  await expect(arrive).toHaveAttribute('aria-pressed', 'true');
  const sheet = panel(page, 'Event');
  await expect(sheet).toHaveAccessibleName(`Event ${NAME.arrive}`);
  // The menu floating beside the pin says what it is, so the pin's tooltip is left out.
  await expect(page.locator('.trip-map__tip')).toHaveCount(0);

  // Closed, the event stays selected and the tooltip is back.
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(arrive).toHaveAttribute('aria-pressed', 'true');
  await expect(tip(NAME.arrive)).toContainText('Stop 1, at 10:00');

  await nijo.click();
  await expect(nijo).toHaveAttribute('aria-pressed', 'true');
  await expect(arrive).toHaveAttribute('aria-pressed', 'false');
  await expect(eventRow(page, NAME.nijo)).toHaveAttribute('aria-pressed', 'true');
  await expect(arriveRow).toHaveAttribute('aria-pressed', 'false');
  // Where menus float on the map, a pin opens its event's menu as a press in the plan does.
  await expect(panel(page, 'Event')).toHaveAccessibleName(`Event ${NAME.nijo}`);
  await expect(tip(NAME.nijo)).toHaveCount(0);
});

/**
 * Moves the tooltip so that it covers a pin (as it does where stops are close together) and
 * says what is drawn on top at the middle of the pin: 'the tooltip', or the pin's name when
 * the pin is drawn over it. Done in one go inside the page, before anything can move or redraw.
 */
async function onTopOf(pin: Locator): Promise<string> {
  return pin.evaluate((el) => {
    const tip = document.querySelector<HTMLElement>('.trip-map__tip')!;
    const was = tip.style.transform;
    tip.style.transform = 'translate(0px, 0px)';
    const origin = tip.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    tip.style.transform = `translate(${r.left - origin.left - 10}px, ${r.top - origin.top - 10}px)`;
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    tip.style.transform = was;
    return tip.contains(hit) ? 'the tooltip' : (hit?.closest('.trip-map__pin')?.getAttribute('aria-label') ?? hit?.className.toString() ?? 'nothing');
  });
}

/** Waits for the map to be still: every pin where it was a few frames before. */
async function mapAtRest(page: Page): Promise<void> {
  const where = () =>
    pins(page).evaluateAll(
      (els) =>
        new Promise<string>((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done(JSON.stringify(els.map((el) => [Math.round(el.getBoundingClientRect().x), Math.round(el.getBoundingClientRect().y)]))))),
        ),
    );
  let was = '';
  await expect.poll(async () => was === (was = await where())).toBe(true);
}

test('the tooltip of the selected stop is drawn over every other pin, also one pointed at or one with the focus', async ({ page }) => {
  // The whole trip, for the most pins.
  await page.getByRole('group', { name: 'What the map shows' }).getByRole('button', { name: 'Trip' }).click();
  await expect(pins(page)).toHaveCount(10);
  const nijo = pin(page, `Day 1: ${NAME.nijo}`);
  await nijo.click();
  await panel(page, 'Event').getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('.trip-map').getByRole('group', { name: NAME.nijo, exact: true })).toBeVisible();
  await mapAtRest(page);

  // Each pin on the map in turn, as they are stacked among themselves (pins of placed stops
  // higher than backups and ideas). The tray's chips under the map are pins too, but outside it.
  const others = page.locator('.trip-map .trip-map__pin:not([aria-pressed="true"])');
  const names = await others.evaluateAll((els) => els.filter((el) => el.getBoundingClientRect().width > 0).map((el) => el.getAttribute('aria-label')!));
  expect(names.length).toBeGreaterThan(5);
  const seen: Record<string, string> = {};
  for (const name of names) seen[name] = await onTopOf(pin(page, name));
  expect(seen).toEqual(Object.fromEntries(names.map((name) => [name, 'the tooltip'])));

  // A pin pointed at is lifted over the others; still not over the tooltip.
  const kiyomizu = pin(page, `Day 2: ${NAME.kiyomizu}`);
  await kiyomizu.hover();
  expect(await kiyomizu.evaluate((el) => el.closest('.trip-map__mark')!.matches(':hover'))).toBe(true);
  expect(await onTopOf(kiyomizu)).toBe('the tooltip');

  // So is a pin with the focus.
  const inari = pin(page, `Day 3: ${NAME.inari}`);
  await inari.focus();
  await expect(inari).toBeFocused();
  expect(await inari.evaluate((el) => el.closest('.trip-map__mark')!.matches(':focus-within'))).toBe(true);
  expect(await onTopOf(inari)).toBe('the tooltip');
});

test('the Day / Trip switch changes which pins show', async ({ page }) => {
  const scope = page.getByRole('group', { name: 'What the map shows' });
  // A day's map has the stay the day starts or ends at: the first day ends at Lantern House.
  const day1 = [`Stop 1: ${NAME.arrive}`, `Stop 2: ${NAME.nijo}`, `Stay: ${STAY.lantern.name}`, `Not placed yet: ${PLACE.path.name}`];
  await expect(scope.getByRole('button', { name: 'Day' })).toHaveAttribute('aria-pressed', 'true');
  await expectPins(page, day1);

  await scope.getByRole('button', { name: 'Trip' }).click();
  await expect(scope.getByRole('button', { name: 'Trip' })).toHaveAttribute('aria-pressed', 'true');
  // On the whole trip a pin's number is its day, and its name says so; stays get a pin of their own.
  await expectPins(page, [
    `Day 1: ${NAME.arrive}`,
    `Day 1: ${NAME.nijo}`,
    `Day 2: ${NAME.kiyomizu}`,
    `Day 2: ${NAME.nishiki}`,
    `Day 2: ${NAME.tea}`,
    `Day 3: ${NAME.inari}`,
    `Day 3: ${NAME.bamboo}`,
    `Day 4: ${NAME.depart}`,
    `Stay: ${STAY.lantern.name}`,
    `Not placed yet: ${PLACE.path.name}`,
  ]);

  await scope.getByRole('button', { name: 'Day' }).click();
  await expectPins(page, day1);

  // Another day on the map.
  await dayHeader(page, DAY3).click();
  // The third day wakes up at Lantern House; the stay it ends at has no place on the map, so no pin.
  await expectPins(page, [`Stop 1: ${NAME.inari}`, `Stop 2: ${NAME.bamboo}`, `Stay: ${STAY.lantern.name}`, `Not placed yet: ${PLACE.path.name}`]);
});

test('a place with no coordinates gets them from a click on the map', async ({ page }) => {
  await page.getByRole('button', { name: `${PLACE.kurama.name} (not on the map yet)` }).click();
  const sheet = panel(page, 'Place');
  await expect(sheet).toHaveAccessibleName(`Place ${PLACE.kurama.name}`);
  await expect(sheet.getByText('Not on the map yet.')).toBeVisible();

  await sheet.getByRole('button', { name: 'Pick on the map' }).click();
  const prompt = page.getByRole('status').filter({ hasText: `Click the map where ${PLACE.kurama.name} is` });
  await expect(prompt).toBeVisible();

  const at = await bareMapPoint(page);
  await page.mouse.click(at.x, at.y);

  await expect(prompt).toBeHidden();
  await expect(sheet.getByText('Set by hand')).toBeVisible();
  await expect(sheet.getByText('Not on the map yet.')).toHaveCount(0);
  await expect(pin(page, `Not placed yet: ${PLACE.kurama.name}`)).toBeAttached();
  await expect(page.getByRole('button', { name: PLACE.kurama.name, exact: true })).toBeVisible();

  // The click landed somewhere on the map of Kyoto that day 1 shows.
  await expect.poll(async () => (await savedTrip(page))?.places[PLACE.kurama.id]?.located).toBe('manual');
  const saved = (await savedTrip(page))!.places[PLACE.kurama.id]!;
  expect(saved.lat).toBeGreaterThan(34.8);
  expect(saved.lat).toBeLessThan(35.2);
  expect(saved.lng).toBeGreaterThan(135.5);
  expect(saved.lng).toBeLessThan(136);
  await expect(sheet.getByText(String(saved.lat))).toBeVisible();
});
