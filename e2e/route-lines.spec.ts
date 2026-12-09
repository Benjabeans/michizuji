import type { Locator, Page } from '@playwright/test';
import type { TripFile } from '@shared';
import { DAY1, EVENT, PLACE, STAY, tripFile } from './fixture.ts';
import { bareMapPoint, bareRow, dayColumn, mapCanvas, mapPoint, openPlanner, panel, pin, routeSpot, savedTrip, subFace, transportRow } from './helpers.ts';
import { expect, test } from './test.ts';
import { BUS_205, stubTransit } from './transit-stub.ts';

/**
 * How the trip's routes are drawn on the map (docs/plan.md §9, "Routes on the map"). The lines
 * are drawn on a canvas of their own over the map, which says in `data-lines` what it draws: one
 * entry a line, with the stretch of the day it belongs to, what it is (a ride, a walk, or a
 * 'link' straight across where no way is known), and how it is drawn. These tests read that,
 * never the pixels.
 */

const h = (hours: number, minutes = 0) => hours * 60 + minutes;

/**
 * The first day's two stretches, by who holds their transport: Kyoto Station to Nijo Castle
 * (the castle, the stop it goes to), and on to the night's stay (the day).
 */
const ARRIVE = `event:${EVENT.nijo.id}`;
const ONWARD = `day:${DAY1}`;

/**
 * The test trip with the first day's arrival ending at 13:00 (as in routes.spec.ts, so the
 * stubbed timetables have routes from it), and Lantern House moved east, near Gion, so the
 * day's two stretches run apart on the map: north-west to the castle, then east.
 */
const LANTERN = { lat: 35.0005, lng: 135.78 };
function trip(): TripFile {
  const file = tripFile();
  file.state.events[EVENT.arrive.id] = { ...EVENT.arrive, start: h(12, 30), end: h(13) };
  file.state.places[PLACE.lantern.id] = { ...PLACE.lantern, ...LANTERN };
  return file;
}
test.use({ trip: trip(), prefs: { autoTravel: false } });

interface Drawn {
  stretch: string | null;
  kind: 'ride' | 'walk' | 'link';
  as: 'solid' | 'faint' | 'preview';
  back: boolean;
  front: boolean;
  /** A ride that stays within a city: drawn as a plain line once the map is zoomed out past station names. */
  local: boolean;
}

const routeCanvas = (page: Page) => page.locator('.trip-map canvas.trip-map__routes');
const drawn = async (page: Page) => JSON.parse((await routeCanvas(page).getAttribute('data-lines')) ?? '[]') as Drawn[];

/**
 * How the map draws a stretch, in words: its lines in order, how they are drawn, then any drawn
 * beside them because a route is looked at in the list. "walk ride walk: solid in front; looked
 * at: walk ride walk".
 */
async function drawing(page: Page, stretch: string): Promise<string> {
  const lines = (await drawn(page)).filter((l) => l.stretch === stretch);
  const own = lines.filter((l) => l.as !== 'preview');
  const looked = lines.filter((l) => l.as === 'preview');
  const how = [...new Set(own.map((l) => `${l.as}${l.front ? ' in front' : ''}${l.back ? ' behind' : ''}`))].join(' and ');
  return `${own.map((l) => l.kind).join(' ')}: ${how}${looked.length > 0 ? `; looked at: ${looked.map((l) => l.kind).join(' ')}` : ''}`;
}

/** The ways the stub finds, as their legs are drawn. */
const SUBWAY = 'walk ride walk ride walk';
const BUS = 'walk ride walk';

/** The routes listed in the transport menu: one row each, its head the button that opens it. */
const rows = (sheet: Locator) => sheet.locator('li.tp-route');
const head = (row: Locator) => row.locator('button.tp-route-head');
/** The row of the 205 bus. */
const busRow = (sheet: Locator) => rows(sheet).filter({ has: sheet.page().getByRole('button', { name: /Walk → 205 → Walk/ }) });

/** Opens the menu of the first stretch from its slim row in the plan, and waits for the routes. */
async function openArrive(page: Page): Promise<Locator> {
  await bareRow(dayColumn(page, DAY1), PLACE.nijo.name).click();
  const sheet = panel(page, 'Transport');
  await expect(sheet).toHaveAccessibleName(`Transport ${PLACE.station.name} to ${PLACE.nijo.name}`);
  await expect(rows(sheet)).toHaveCount(3);
  return sheet;
}

/** Moves the focus on with Tab until it reaches `target`. */
async function tabTo(page: Page, target: Locator): Promise<void> {
  for (let i = 0; i < 40; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error('Tab never reached it');
}

/** A spot clear of the map and the menu: the plan's heading. */
const away = async (page: Page) => page.getByRole('heading', { name: 'Plan', exact: true }).hover();

const stationPin = (page: Page) => pin(page, 'Stop 1: Kyoto Station');
const nijoPin = (page: Page) => pin(page, 'Stop 2: Nijo Castle');
const lanternPin = (page: Page) => pin(page, `Stay: ${STAY.lantern.name}`);

/** The slim row of the stretch from the castle to the stay, in the plan. */
const onwardRow = (page: Page) => bareRow(dayColumn(page, DAY1), STAY.lantern.name);

/** Whether a point shows the map itself, not a pin, the card or anything else over it. */
const onMap = (page: Page, at: { x: number; y: number }) => mapCanvas(page).evaluate((el, p) => document.elementFromPoint(p.x, p.y) === el, at);

/** Waits for the map to stop moving: the pins keep still. */
async function mapStill(page: Page): Promise<void> {
  let was = '';
  await expect
    .poll(
      async () => {
        const now = JSON.stringify(await Promise.all([stationPin(page), nijoPin(page)].map((p) => p.boundingBox())));
        const same = now === was;
        was = now;
        return same;
      },
      { intervals: [150] },
    )
    .toBe(true);
}

test.beforeEach(async ({ page }) => {
  await stubTransit(page);
  await openPlanner(page);
  await expect(mapCanvas(page)).toBeVisible();
  await expect(routeCanvas(page)).toBeAttached();
});

test.describe('how a stretch is drawn', () => {
  test('with nothing kept, a stretch is a line straight across; a route kept is drawn solid along its walks and rides', async ({ page }) => {
    await expect.poll(() => drawing(page, ARRIVE)).toBe('link: solid');
    await expect.poll(() => drawing(page, ONWARD)).toBe('link: solid');

    // While its menu is open, the stretch is in front and the rest of the day steps back.
    const sheet = await openArrive(page);
    await expect.poll(() => drawing(page, ARRIVE)).toBe(`${SUBWAY}: solid in front`);
    await expect.poll(() => drawing(page, ONWARD)).toBe('link: solid behind');

    await sheet.getByRole('button', { name: 'Use this route' }).click();
    await expect.poll(async () => (await savedTrip(page))?.events[EVENT.nijo.id]?.inbound?.kind).toBe('route');
    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(sheet).toHaveCount(0);
    await expect.poll(() => drawing(page, ARRIVE)).toBe(`${SUBWAY}: solid`);
    await expect.poll(() => drawing(page, ONWARD)).toBe('link: solid');
    // The two subway rides stay within the city; walks and lines straight across never count as local.
    expect((await drawn(page)).map((l) => [l.stretch, l.kind, l.local])).toEqual([
      [ARRIVE, 'walk', false],
      [ARRIVE, 'ride', true],
      [ARRIVE, 'walk', false],
      [ARRIVE, 'ride', true],
      [ARRIVE, 'walk', false],
      [ONWARD, 'link', false],
    ]);
  });

  test('transport typed by hand is drawn straight across, solid', async ({ page }) => {
    const sheet = await openArrive(page);
    await sheet.getByRole('group', { name: 'How to get there' }).getByRole('button', { name: 'Your own' }).click();
    await sheet.getByLabel('What', { exact: true }).fill('Taxi');
    await expect.poll(() => drawing(page, ARRIVE)).toBe('link: solid in front');
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await expect.poll(() => drawing(page, ARRIVE)).toBe('link: solid');
  });

  test.describe('with the way between stops found automatically', () => {
    test.use({ prefs: { autoTravel: true } });

    test('a suggested route is faint; with its menu open it is solid and in front, and the rest of the day steps back', async ({ page }) => {
      await expect.poll(() => drawing(page, ARRIVE)).toBe(`${SUBWAY}: faint`);
      await expect.poll(() => drawing(page, ONWARD)).toBe(`${SUBWAY}: faint`);

      const row = transportRow(dayColumn(page, DAY1), PLACE.nijo.name);
      await row.click();
      const sheet = panel(page, 'Transport');
      await expect(sheet).toHaveAccessibleName(`Transport ${PLACE.station.name} to ${PLACE.nijo.name}`);
      await expect.poll(() => drawing(page, ARRIVE)).toBe(`${SUBWAY}: solid in front`);
      await expect.poll(() => drawing(page, ONWARD)).toBe(`${SUBWAY}: faint behind`);

      // Kept, it stays solid with the menu closed; the other is still only suggested.
      await sheet.getByRole('button', { name: 'Use this route' }).click();
      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);
      await expect.poll(() => drawing(page, ARRIVE)).toBe(`${SUBWAY}: solid`);
      await expect.poll(() => drawing(page, ONWARD)).toBe(`${SUBWAY}: faint`);
    });

    test('rides within the city keep their arrowheads only as far out as the map names stations', async ({ page }) => {
      const canvas = routeCanvas(page);
      await expect.poll(async () => (await drawn(page)).filter((l) => l.kind === 'ride' && l.local).length).toBe(4);
      // At the zoom the map opens at, the day fills it: close enough for arrowheads.
      await expect(canvas).toHaveAttribute('data-local', 'arrows');

      const zoomOut = page.getByRole('button', { name: 'Zoom out' });
      const zoomIn = page.getByRole('button', { name: 'Zoom in' });
      let presses = 0;
      while ((await canvas.getAttribute('data-local')) === 'arrows') {
        expect(presses, 'zoomed out five times and still in close').toBeLessThan(5);
        await zoomOut.click();
        presses++;
        await mapStill(page);
      }
      await expect(canvas).toHaveAttribute('data-local', 'line');
      // The rides are still on the map, and still local: they are drawn differently, not taken away.
      expect((await drawn(page)).filter((l) => l.kind === 'ride' && l.local)).toHaveLength(4);

      for (let i = 0; i < presses; i++) {
        await zoomIn.click();
        await mapStill(page);
      }
      await expect(canvas).toHaveAttribute('data-local', 'arrows');
    });
  });
});

test.describe('the routes listed in the transport menu', () => {
  test('pointing at a route draws it beside the one open; leaving the row takes it away; the open row draws nothing more', async ({ page }) => {
    const sheet = await openArrive(page);
    // The first route found opens by itself, and is the one drawn for the stretch.
    await expect(rows(sheet).first()).toHaveAttribute('data-open');
    await expect.poll(() => drawing(page, ARRIVE)).toBe(`${SUBWAY}: solid in front`);

    await busRow(sheet).hover();
    await expect.poll(() => drawing(page, ARRIVE)).toBe(`${SUBWAY}: solid in front; looked at: ${BUS}`);
    // Only the stretch being chosen has a route looked at.
    await expect.poll(() => drawing(page, ONWARD)).toBe('link: solid behind');

    await away(page);
    await expect.poll(() => drawing(page, ARRIVE)).toBe(`${SUBWAY}: solid in front`);

    // The open row is on the map already.
    await head(rows(sheet).first()).hover();
    await page.waitForTimeout(300);
    expect(await drawing(page, ARRIVE)).toBe(`${SUBWAY}: solid in front`);
  });

  test('a route reached with Tab is drawn beside the one open until the focus moves on', async ({ page }) => {
    const sheet = await openArrive(page);
    await head(rows(sheet).first()).focus();
    await tabTo(page, head(busRow(sheet)));
    await expect.poll(() => drawing(page, ARRIVE)).toBe(`${SUBWAY}: solid in front; looked at: ${BUS}`);
    await head(busRow(sheet)).blur();
    await expect.poll(() => drawing(page, ARRIVE)).toBe(`${SUBWAY}: solid in front`);

    // Back to it, then on to the open row's head: that one is drawn already, so nothing is drawn beside it.
    await head(rows(sheet).first()).focus();
    await tabTo(page, head(busRow(sheet)));
    await expect.poll(() => drawing(page, ARRIVE)).toBe(`${SUBWAY}: solid in front; looked at: ${BUS}`);
    await head(rows(sheet).first()).focus();
    await expect.poll(() => drawing(page, ARRIVE)).toBe(`${SUBWAY}: solid in front`);
  });

  test('pressing a route opens it, and it is drawn as the route, with nothing beside it', async ({ page }) => {
    const sheet = await openArrive(page);
    await busRow(sheet).hover();
    await expect.poll(() => drawing(page, ARRIVE)).toBe(`${SUBWAY}: solid in front; looked at: ${BUS}`);
    await head(busRow(sheet)).click();
    await expect(busRow(sheet)).toHaveAttribute('data-open');
    await expect.poll(() => drawing(page, ARRIVE)).toBe(`${BUS}: solid in front`);

    // "Use this route" keeps it.
    const use = busRow(sheet).getByRole('button', { name: 'Use this route' });
    const box = (await use.boundingBox())!;
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.mouse.click(at.x, at.y);
    await expect.poll(async () => (await savedTrip(page))?.events[EVENT.nijo.id]?.inbound?.kind).toBe('route');
    // The button goes and the rows below slide up under the pointer, which has not moved: a
    // row that came to the pointer is not being pointed at.
    await page.waitForTimeout(400);
    expect(await drawing(page, ARRIVE)).toBe(`${BUS}: solid in front`);
    // Moved, the pointer points at the row it is now on.
    await page.mouse.move(at.x + 3, at.y + 2);
    await expect.poll(() => drawing(page, ARRIVE)).toMatch(/^walk ride walk: solid in front; looked at: /);
    await away(page);
    await expect.poll(() => drawing(page, ARRIVE)).toBe(`${BUS}: solid in front`);
  });

  test('once a route is kept, its row draws nothing beside it while no other row is open', async ({ page }) => {
    const sheet = await openArrive(page);
    await rows(sheet).first().getByRole('button', { name: 'Use this route' }).click();
    const kept = rows(sheet).filter({ has: page.getByText('In the plan', { exact: true }) });
    await expect(kept).toHaveAttribute('data-open');
    await away(page);
    await expect.poll(() => drawing(page, ARRIVE)).toBe(`${SUBWAY}: solid in front`);

    // Shut, no row is open: the kept route is the one on the map, and pointing at its row adds nothing.
    await head(kept).click();
    await expect(kept).not.toHaveAttribute('data-open');
    await kept.hover();
    await page.waitForTimeout(300);
    expect(await drawing(page, ARRIVE)).toBe(`${SUBWAY}: solid in front`);
    // Another row still is drawn beside it.
    await busRow(sheet).hover();
    await expect.poll(() => drawing(page, ARRIVE)).toBe(`${SUBWAY}: solid in front; looked at: ${BUS}`);
  });

  test('shutting Route takes the route looked at off the map, and opening it brings it back', async ({ page }) => {
    const sheet = await openArrive(page);
    const route = subFace(sheet, 'Route');
    await head(busRow(sheet)).click();
    await expect.poll(() => drawing(page, ARRIVE)).toBe(`${BUS}: solid in front`);

    // Nothing kept: the stretch is back to its line straight across, still in front.
    await route.click();
    await expect(route).toHaveAttribute('aria-expanded', 'false');
    await expect.poll(() => drawing(page, ARRIVE)).toBe('link: solid in front');
    expect((await drawn(page)).filter((l) => l.as === 'preview')).toEqual([]);

    await route.click();
    await expect(busRow(sheet)).toHaveAttribute('data-open');
    await expect.poll(() => drawing(page, ARRIVE)).toBe(`${BUS}: solid in front`);

    // With the bus kept, looking at the subway and shutting Route goes back to the bus.
    await busRow(sheet).getByRole('button', { name: 'Use this route' }).click();
    await expect.poll(async () => (await savedTrip(page))?.events[EVENT.nijo.id]?.inbound?.kind).toBe('route');
    await head(rows(sheet).filter({ hasNot: page.getByText('In the plan', { exact: true }) }).first()).click();
    await expect.poll(() => drawing(page, ARRIVE)).toBe(`${SUBWAY}: solid in front`);
    await route.click();
    await expect.poll(() => drawing(page, ARRIVE)).toBe(`${BUS}: solid in front`);
    expect((await drawn(page)).filter((l) => l.as === 'preview')).toEqual([]);
  });

  test.describe('on a touch screen', () => {
    test.use({ hasTouch: true });

    test('a finger on a route draws nothing beside the one open; lifted, it opens the route', async ({ page }) => {
      const sheet = await openArrive(page);
      // In sight first: the card's body scrolls, and a touch lands on whatever is on screen there.
      await head(busRow(sheet)).scrollIntoViewIfNeeded();
      const box = (await head(busRow(sheet)).boundingBox())!;
      const at = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
      expect(await head(busRow(sheet)).evaluate((el, p) => el.contains(document.elementFromPoint(p.x, p.y)), at)).toBe(true);
      const touch = await page.context().newCDPSession(page);
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
      await page.waitForTimeout(100);
      expect(await drawing(page, ARRIVE)).toBe(`${SUBWAY}: solid in front`);
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await expect(busRow(sheet)).toHaveAttribute('data-open');
      await expect.poll(() => drawing(page, ARRIVE)).toBe(`${BUS}: solid in front`);
    });
  });
});

test.describe('pressing a route on the map', () => {
  test('in Split, a route pressed opens its stretch\'s transport menu in the card, and the pointer says it can be pressed', async ({ page }) => {
    await routeSpot(page, [nijoPin(page), lanternPin(page)]);
    await page.mouse.down();
    await page.mouse.up();
    const sheet = panel(page, 'Transport');
    await expect(page.locator('.menu-card').getByRole('region', { name: `Transport ${PLACE.nijo.name} to ${STAY.lantern.name}` })).toBeVisible();
    await expect.poll(() => drawing(page, ONWARD)).toMatch(/: solid in front$/);
    await expect.poll(() => drawing(page, ARRIVE)).toBe('link: solid behind');

    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(sheet).toHaveCount(0);
    await mapStill(page);
    const spot = await routeSpot(page, [stationPin(page), nijoPin(page)]);
    await page.mouse.click(spot.x, spot.y);
    await expect(sheet).toHaveAccessibleName(`Transport ${PLACE.station.name} to ${PLACE.nijo.name}`);
  });

  test.describe('with a wide map', () => {
    // The plan a quarter of the width: the map is about 960 px wide, with room right of the card.
    test.use({ prefs: { autoTravel: false, split: 0.25 } });

    test('a route looked at in the list is not there to be pressed; open, it is', async ({ page }) => {
      const sheet = await openArrive(page);
      await mapStill(page);
      // Halfway along the bus ride, which is drawn straight from where it is boarded to where it
      // is left (the stub gives no shape for it): Kyoto Station-mae to Kawaramachi Marutamachi.
      const [a, b] = [BUS_205.stops[0]!, BUS_205.stops[6]!];
      const onBus = { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 };
      const where = await mapPoint([stationPin(page), PLACE.station], [nijoPin(page), PLACE.nijo]);

      await head(rows(sheet).first()).focus();
      await tabTo(page, head(busRow(sheet)));
      await expect.poll(() => drawing(page, ARRIVE)).toBe(`${SUBWAY}: solid in front; looked at: ${BUS}`);
      const spot = where(onBus);
      expect(await onMap(page, spot)).toBe(true);
      await page.mouse.move(spot.x, spot.y);
      await expect.poll(() => drawing(page, ARRIVE)).toBe(`${SUBWAY}: solid in front; looked at: ${BUS}`);
      await expect(mapCanvas(page)).not.toHaveCSS('cursor', 'pointer');

      // Opened, the bus is the route drawn for the stretch, and the same spot on it can be pressed.
      await page.keyboard.press('Enter');
      await expect(busRow(sheet)).toHaveAttribute('data-open');
      await expect.poll(() => drawing(page, ARRIVE)).toBe(`${BUS}: solid in front`);
      await mapStill(page);
      const now = (await mapPoint([stationPin(page), PLACE.station], [nijoPin(page), PLACE.nijo]))(onBus);
      expect(await onMap(page, now)).toBe(true);
      await page.mouse.move(now.x + 20, now.y);
      await page.mouse.move(now.x, now.y);
      await expect(mapCanvas(page)).toHaveCSS('cursor', 'pointer');
    });
  });

  test('while a spot is picked for a place, a route is not pressed: the click puts the place there', async ({ page }) => {
    const spot = await routeSpot(page, [nijoPin(page), lanternPin(page)]);
    await away(page);
    await page.getByRole('button', { name: `${PLACE.kurama.name} (not on the map yet)` }).click();
    const place = panel(page, 'Place');
    await place.getByRole('button', { name: 'Pick on the map' }).click();
    await expect(page.locator('.menu-card')).toHaveAttribute('data-folded', '');

    await page.mouse.move(spot.x, spot.y);
    await expect(mapCanvas(page)).not.toHaveCSS('cursor', 'pointer');
    await expect(onwardRow(page)).not.toHaveAttribute('data-lift');
    await page.mouse.click(spot.x, spot.y);
    await expect.poll(async () => (await savedTrip(page))?.places[PLACE.kurama.id]?.located).toBe('manual');
    await expect(panel(page, 'Transport')).toHaveCount(0);
    await expect(place).toHaveAccessibleName(`Place ${PLACE.kurama.name}`);
  });

  test.describe('in the Map layout', () => {
    test.use({ prefs: { autoTravel: false, layout: 'map' } });

    test('a route pressed opens its stretch\'s transport menu in the card', async ({ page }) => {
      const spot = await routeSpot(page, [stationPin(page), nijoPin(page)]);
      await page.mouse.click(spot.x, spot.y);
      await expect(page.locator('.menu-card').getByRole('region', { name: `Transport ${PLACE.station.name} to ${PLACE.nijo.name}` })).toBeVisible();
    });
  });

  test.describe('where the map is too narrow for a card', () => {
    // The plan three quarters of the width: the map side is 320 px, and a menu covers the right edge.
    test.use({ prefs: { autoTravel: false, split: 0.75 } });

    test('pointing at a route lifts its block, but pressing it opens nothing', async ({ page }) => {
      const [a, b] = [(await nijoPin(page).boundingBox())!, (await lanternPin(page).boundingBox())!];
      // Halfway between the two stops, on the line straight across between them.
      const spot = { x: (a.x + a.width / 2 + b.x + b.width / 2) / 2, y: (a.y + a.height / 2 + b.y + b.height / 2) / 2 };
      await page.mouse.move(spot.x, spot.y);
      await expect(onwardRow(page)).toHaveAttribute('data-lift');
      await expect(mapCanvas(page)).not.toHaveCSS('cursor', 'pointer');
      await page.mouse.click(spot.x, spot.y);
      await page.waitForTimeout(300);
      await expect(panel(page, 'Transport')).toHaveCount(0);
    });
  });

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, prefs: { autoTravel: false, layout: 'map' } });

    test('a route tapped on the map opens nothing', async ({ page }) => {
      await expect.poll(() => drawing(page, ONWARD)).toBe('link: solid');
      const [a, b] = [(await nijoPin(page).boundingBox())!, (await lanternPin(page).boundingBox())!];
      const spot = { x: (a.x + a.width / 2 + b.x + b.width / 2) / 2, y: (a.y + a.height / 2 + b.y + b.height / 2) / 2 };
      await page.touchscreen.tap(spot.x, spot.y);
      await page.waitForTimeout(300);
      await expect(panel(page, 'Transport')).toHaveCount(0);
      await expect(page.getByRole('region', { name: /^(Event|Transport|Place|Stay) / })).toHaveCount(0);
    });
  });
});

test.describe('pointing at a stretch in the plan or on the map', () => {
  test('pointing at a stretch\'s block lifts it, and leaving it lets go', async ({ page }) => {
    const row = onwardRow(page);
    await row.hover();
    await expect(row).toHaveAttribute('data-lift');
    await expect(page.locator('[data-lift]')).toHaveCount(1);
    await away(page);
    await expect(row).not.toHaveAttribute('data-lift');

    // A kept route's block too.
    const sheet = await openArrive(page);
    await sheet.getByRole('button', { name: 'Use this route' }).click();
    await page.keyboard.press('Escape');
    const kept = transportRow(dayColumn(page, DAY1), PLACE.nijo.name);
    const block = kept.locator('xpath=..');
    await expect(block).toHaveClass(/\bcal-tr\b/);
    await kept.hover();
    await expect(block).toHaveAttribute('data-lift');
    await away(page);
    await expect(block).not.toHaveAttribute('data-lift');
  });

  test('pointing at a route on the map lifts its block in the plan, and moving off lets go', async ({ page }) => {
    await routeSpot(page, [nijoPin(page), lanternPin(page)]);
    await expect(onwardRow(page)).toHaveAttribute('data-lift');
    await expect(page.locator('[data-lift]')).toHaveCount(1);

    // Onto the bare map: nothing is lifted.
    const bare = await bareMapPoint(page);
    await page.mouse.move(bare.x, bare.y);
    await expect(page.locator('[data-lift]')).toHaveCount(0);

    await routeSpot(page, [stationPin(page), nijoPin(page)]);
    await expect(bareRow(dayColumn(page, DAY1), PLACE.nijo.name)).toHaveAttribute('data-lift');
    await expect(onwardRow(page)).not.toHaveAttribute('data-lift');

    // Off the map altogether.
    await away(page);
    await expect(page.locator('[data-lift]')).toHaveCount(0);
  });
});
