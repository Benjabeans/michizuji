/**
 * The map's right-click menu (docs/plan.md, "The right-click menu"): web/src/shell/mapMenu.ts
 * works out its rows from what was right-clicked, MapMenu.tsx draws them in a ContextMenu, and
 * MapPane.tsx does what a chosen row says. Every row is a shorter way to something a menu or the
 * plan already does, so these tests check that each row does that thing, and how the menu opens,
 * moves and closes.
 *
 * The test trip has two more places here: Plum Grove, a place with no event that lies among the
 * first day's stops (Philosopher's Path is off the edge of a day's map), and Udon Counter, where
 * the second day's backup lunch is, at almost the spot of the market it stands in for, so the
 * two share one pin.
 */
import type { Locator, Page } from '@playwright/test';
import type { Place, TripFile } from '@shared';
import { DAY1, DAY2, DAY3, EVENT, NAME, PLACE, STAY, TRIP_NAME, tripFile } from './fixture.ts';
import type { MapHit } from './helpers.ts';
import { bareMapPoint, dayHeader, dayName, mapCanvas, mapPoint, openPlanner, panel, pin, routeSpot, savedTrip, stubMapSearch, toast } from './helpers.ts';
import { expect, test } from './test.ts';
import { stubTransit } from './transit-stub.ts';

type Point = { x: number; y: number };

const h = (hours: number, minutes = 0) => hours * 60 + minutes;

function spot(id: string, name: string, lat: number, lng: number): Place {
  return { id, name, nameLocal: '', lat, lng, address: '', url: '', notes: '', located: 'manual' };
}
/** A place nothing is planned at, among the first day's stops. */
const PLUM = spot('pl-plum', 'Plum Grove', 34.998, 135.768);
/** Where the second day's backup lunch is: about 15 m from Nishiki Market. */
const UDON = spot('pl-udon', 'Udon Counter', 35.00512, 135.76505);
const LANTERN_LINK = 'https://lantern-house.example/rooms';

function trip(): TripFile {
  const file = tripFile();
  const s = file.state;
  s.places[PLUM.id] = PLUM;
  s.places[UDON.id] = UDON;
  s.events[EVENT.udon.id] = { ...EVENT.udon, placeId: UDON.id };
  return file;
}
test.use({ trip: trip() });

const IDS = new Set([...Object.keys(trip().state.places), ...Object.keys(trip().state.events)]);

const STATION = `Stop 1: ${NAME.arrive}`;
const NIJO = `Stop 2: ${NAME.nijo}`;
const LANTERN = `Stay: ${STAY.lantern.name}`;
const PLUM_PIN = `Not placed yet: ${PLUM.name}`;
/** The second day's lunch and its backup, in one pin. */
const LUNCH = `2 stops in one pin: Stop 2: ${NAME.nishiki}; Stop 2, backup: ${UDON.name}`;

const menu = (page: Page) => page.getByRole('menu');
/** A row of the open menu, by its words (a row with a note after its words needs a pattern). */
const row = (page: Page, name: string | RegExp) => menu(page).getByRole('menuitem', { name, exact: typeof name === 'string' });
/** The square marking the spot a menu on the bare map is about. */
const marked = (page: Page) => page.locator('.trip-map__spot');
const searchBox = (page: Page) => page.getByRole('combobox', { name: /search places/i });
const DEFAULT_SEARCH = 'Search places, or paste a Google Maps link';
/** The header's Undo and Redo (a message can have an Undo of its own). */
const undo = (page: Page) => page.getByRole('button', { name: 'Undo', exact: true }).and(page.locator('header *'));
const redo = (page: Page) => page.getByRole('button', { name: 'Redo', exact: true }).and(page.locator('header *'));
const waitingFor = (page: Page, name: string) => page.getByRole('status').filter({ hasText: `Click the map where ${name} is` });

/** The open menu's rows as they read, a row's quieter note after a bar: "Day 2 · Tue, Apr 8 | Higashiyama". */
async function rows(page: Page): Promise<string[]> {
  await expect(menu(page)).toBeVisible();
  return menu(page)
    .getByRole('menuitem')
    .evaluateAll((els) => els.map((el) => (el as HTMLElement).innerText.trim().split(/\s*\n\s*/).join(' | ')));
}

/** The other days, as "Add to another day" and "Move to another day" list them from the first. */
const OTHER_DAYS = ['Back', 'Day 2 · Tue, Apr 8 | Higashiyama', 'Day 3 · Wed, Apr 9 | Fushimi and Arashiyama', 'Day 4 · Thu, Apr 10 | Departure'];

/** The middle of a pin, after checking nothing is drawn over it there. */
async function middleOf(page: Page, target: Locator): Promise<Point> {
  await expect(target).toBeVisible();
  const box = (await target.boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  expect(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('.trip-map__pin'), at), 'nothing is over the pin').toBe(true);
  return at;
}

/** Right-clicks at a point and waits for the menu. */
async function rightClick(page: Page, at: Point): Promise<Locator> {
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await expect(menu(page)).toBeVisible();
  return menu(page);
}

/** Right-clicks a bare spot of the map; returns the spot, its coordinates as the menu heads them, and its latitude and longitude. */
async function onBareMap(page: Page): Promise<{ at: Point; coords: string; lat: number; lng: number }> {
  await still(page);
  const at = await bareMapPoint(page);
  const coords = (await (await rightClick(page, at)).getAttribute('aria-label'))!;
  expect(coords).toMatch(/^-?\d+(\.\d+)?, -?\d+(\.\d+)?$/);
  const [lat, lng] = coords.split(', ').map(Number) as [number, number];
  return { at, coords, lat, lng };
}

/** Right-clicks a pin in its middle. */
async function onPin(page: Page, name: string): Promise<Locator> {
  // Opening a panel can slide the map, to bring the pin picked clear of it.
  await still(page);
  return rightClick(page, await middleOf(page, pin(page, name)));
}

/**
 * Another bare spot of the map, at least 60 px from `away`: clear of pins, routes and anything
 * drawn over the map (an open menu too), found as `bareMapPoint` finds one.
 */
async function bareMapPointAwayFrom(page: Page, away: Point): Promise<Point> {
  const point = await mapCanvas(page).evaluate((el, away) => {
    const box = el.getBoundingClientRect();
    const onRoute = (x: number, y: number) => {
      el.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y, bubbles: true }));
      return el.style.cursor === 'pointer';
    };
    try {
      for (let fy = 0.3; fy < 0.9; fy += 0.05) {
        for (let fx = 0.15; fx < 0.85; fx += 0.05) {
          const x = box.left + box.width * fx;
          const y = box.top + box.height * fy;
          if (Math.hypot(x - away.x, y - away.y) < 60) continue;
          const clear = [
            [0, 0],
            [-16, 0],
            [16, 0],
            [0, -16],
            [0, 16],
          ].every(([dx, dy]) => document.elementFromPoint(x + dx!, y + dy!) === el && !onRoute(x + dx!, y + dy!));
          if (clear) return { x, y };
        }
      }
      return null;
    } finally {
      el.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
    }
  }, away);
  if (!point) throw new Error('No other bare spot on the map');
  return point;
}

/** Waits for the map to stop moving: its pins keep still. */
async function still(page: Page): Promise<void> {
  let was = '';
  await expect
    .poll(
      async () => {
        const now = JSON.stringify(await page.locator('.trip-map .trip-map__pin').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON())));
        const same = now === was;
        was = now;
        return same;
      },
      { intervals: [150] },
    )
    .toBe(true);
}

/** How far apart the first day's two stops are drawn: it grows as the map zooms in. */
async function apart(page: Page): Promise<number> {
  const [a, b] = await Promise.all([pin(page, STATION), pin(page, NIJO)].map(async (p) => (await p.boundingBox())!));
  return Math.hypot(a!.x - b!.x, a!.y - b!.y);
}

/** Keeps every right-click the page hears, to read afterwards whether the browser's own menu was kept off. */
async function watchRightClicks(page: Page): Promise<() => Promise<{ on: string; kept: boolean }[]>> {
  await page.evaluate(() => {
    const heard: Event[] = [];
    (window as unknown as { rightClicks: Event[] }).rightClicks = heard;
    window.addEventListener('contextmenu', (e) => heard.push(e), true);
  });
  return () =>
    page.evaluate(() =>
      (window as unknown as { rightClicks: Event[] }).rightClicks.map((e) => {
        const el = e.target as Element;
        const on = el.closest('.trip-map__pin') ? 'pin' : el.matches('canvas.maplibregl-canvas') ? 'map' : el.matches('input') ? 'input' : el.tagName.toLowerCase();
        return { on, kept: e.defaultPrevented };
      }),
    );
}

const added = async (page: Page) => {
  const s = await savedTrip(page);
  return { places: Object.values(s?.places ?? {}).filter((p) => !IDS.has(p.id)), events: Object.values(s?.events ?? {}).filter((e) => !IDS.has(e.id)) };
};

/** The reverse lookup's requests among those the search stub heard. */
const reverseAsks = (asked: URL[]) => asked.filter((u) => u.pathname === '/reverse');

/** A shop about 18 m east of the point asked about: near enough to name a place there. */
const teaStall = (at: { lat: number; lng: number }): MapHit[] => [{ name: 'Moon Tea Stall', local: '月の茶屋', lat: at.lat, lng: at.lng + 0.0002 }];

test.beforeEach(async ({ page }) => {
  // The timetables answer from here, for the tests that have the way between stops found.
  await stubTransit(page);
  await openPlanner(page);
});

test.describe('on the bare map', () => {
  test('a right-click opens a menu at the pointer, headed by the spot\'s coordinates, and the spot is marked while it is open', async ({ page }) => {
    const heard = await watchRightClicks(page);
    const { at, coords, lat, lng } = await onBareMap(page);
    expect(await rows(page)).toEqual([`${coords} | Copy`, 'Add place here', `Add to ${dayName(DAY1)}`, 'Add to another day', 'Search near here', 'Fit the day on the map', 'Open in Google Maps']);
    // The browser's own menu is kept off the map.
    expect(await heard()).toEqual([{ on: 'map', kept: true }]);

    // The coordinates are those of the spot clicked.
    const where = await mapPoint([pin(page, STATION), PLACE.station], [pin(page, NIJO), PLACE.nijo]);
    const back = where({ lat, lng });
    expect(Math.abs(back.x - at.x), `${coords} is drawn at ${back.x}, ${back.y}`).toBeLessThan(3);
    expect(Math.abs(back.y - at.y), `${coords} is drawn at ${back.x}, ${back.y}`).toBeLessThan(3);

    // A little down and right of the pointer, so the mark there stays in sight.
    const box = (await menu(page).boundingBox())!;
    expect(box.x).toBeGreaterThan(at.x + 4);
    expect(box.x).toBeLessThan(at.x + 20);
    expect(box.y).toBeGreaterThan(at.y + 4);
    expect(box.y).toBeLessThan(at.y + 20);
    await expect(marked(page)).toHaveCount(1);
    const mark = (await marked(page).boundingBox())!;
    expect(Math.abs(mark.x + mark.width / 2 - at.x)).toBeLessThan(2);
    expect(Math.abs(mark.y + mark.height / 2 - at.y)).toBeLessThan(2);

    // Google Maps opens at the spot, in a new tab.
    const maps = row(page, 'Open in Google Maps');
    await expect(maps).toHaveAttribute('target', '_blank');
    const href = new URL((await maps.getAttribute('href'))!);
    expect(`${href.origin}${href.pathname}`).toBe('https://www.google.com/maps/search/');
    const [qLat, qLng] = href.searchParams.get('query')!.split(',').map(Number) as [number, number];
    expect(Math.abs(qLat - lat)).toBeLessThan(1e-5);
    expect(Math.abs(qLng - lng)).toBeLessThan(1e-5);

    await page.keyboard.press('Escape');
    await expect(menu(page)).toHaveCount(0);
    await expect(marked(page)).toHaveCount(0);
  });

  test('"Add to another day" steps into the other days, with Back on top', async ({ page }) => {
    const { coords } = await onBareMap(page);
    await row(page, 'Add to another day').click();
    expect(await rows(page)).toEqual(OTHER_DAYS);
    await expect(menu(page)).toHaveAccessibleName(coords);
    await row(page, 'Back').click();
    expect(await rows(page)).toContain('Add to another day');
    expect(await rows(page)).toContain(`Add to ${dayName(DAY1)}`);
  });

  test.describe('with the whole trip on the map', () => {
    test.use({ prefs: { mapScope: 'trip' } });

    test('every day is a step in, and the map fits the trip', async ({ page }) => {
      const { coords } = await onBareMap(page);
      expect(await rows(page)).toEqual([`${coords} | Copy`, 'Add place here', 'Add to a day', 'Search near here', 'Fit the trip on the map', 'Open in Google Maps']);
      await row(page, 'Add to a day').click();
      expect(await rows(page)).toEqual(['Back', 'Day 1 · Mon, Apr 7 | Arrival', ...OTHER_DAYS.slice(1)]);
    });
  });

  test('"Copy" puts the coordinates on the clipboard and says so', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const { coords } = await onBareMap(page);
    await row(page, /Copy$/).click();
    await expect(menu(page)).toHaveCount(0);
    await expect(toast(page, `Copied ${coords}`)).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(coords);
  });

  test('where the clipboard will not be written to (plain http), the old copy command still copies', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.evaluate(() => {
      navigator.clipboard.writeText = () => Promise.reject(new DOMException('Not here', 'NotAllowedError'));
    });
    const { coords } = await onBareMap(page);
    await row(page, /Copy$/).click();
    await expect(toast(page, `Copied ${coords}`)).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(coords);
  });

  test('on the copy of the world east of Japan, past the 180° line, the spot is said and saved with its longitude inside -180..180', async ({ page }) => {
    await stubMapSearch(page);
    // Zoomed right out, the world shows more than once across the map.
    const box = (await mapCanvas(page).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let i = 0; i < 25; i++) await page.mouse.wheel(0, 600);
    await still(page);
    await rightClick(page, { x: box.x + box.width - 30, y: box.y + box.height * 0.6 });
    const [, lng] = (await menu(page).getAttribute('aria-label'))!.split(', ').map(Number) as [number, number];
    // Far east of Kyoto: past the line, so west of Greenwich.
    expect(lng).toBeGreaterThanOrEqual(-180);
    expect(lng).toBeLessThan(0);
    await row(page, 'Add place here').click();
    await expect.poll(async () => (await added(page)).places.map((p) => p.lng)).toEqual([expect.closeTo(lng, 5)]);
  });

  test('"Add place here" adds a place at the spot, opens it on its name, and names it after what is there', async ({ page }) => {
    const asked = await stubMapSearch(page, undefined, teaStall);
    const { lat, lng } = await onBareMap(page);
    await row(page, 'Add place here').click();
    await expect(menu(page)).toHaveCount(0);

    const sheet = panel(page, 'Place');
    await expect(sheet).toHaveAccessibleName('Place Moon Tea Stall');
    const name = sheet.getByRole('textbox', { name: 'Name', exact: true });
    await expect(name).toBeFocused();
    await expect(name).toHaveValue('Moon Tea Stall');
    await expect(sheet.getByLabel('Local name')).toHaveValue('月の茶屋');
    // Selected, so typing replaces it.
    await expect.poll(() => name.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])).toEqual([0, 'Moon Tea Stall'.length]);

    // Only the point leaves the browser, rounded to 5 decimals, asked in English and in the local script.
    const asks = reverseAsks(asked);
    expect(asks.map((u) => u.searchParams.get('lang')).sort()).toEqual(['default', 'en']);
    for (const url of asks) {
      expect(url.origin).toBe('https://photon.komoot.io');
      expect([...url.searchParams.keys()].sort()).toEqual(['lang', 'lat', 'limit', 'lon', 'radius']);
      expect(Number(url.searchParams.get('lat'))).toBe(lat);
      expect(Number(url.searchParams.get('lon'))).toBe(lng);
      expect(url.searchParams.get('limit')).toBe('10');
      expect(url.searchParams.get('radius')).toBe('0.06');
    }

    await expect.poll(async () => (await added(page)).places).toEqual([
      expect.objectContaining({ name: 'Moon Tea Stall', nameLocal: '月の茶屋', located: 'manual', lat: expect.closeTo(lat, 5), lng: expect.closeTo(lng, 5) }),
    ]);

    // The name kept once its panel closes.
    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(sheet).toHaveCount(0);
    await expect(toast(page, 'no name')).toHaveCount(0);
    await page.waitForTimeout(500);
    expect((await added(page)).places).toEqual([expect.objectContaining({ name: 'Moon Tea Stall' })]);
  });

  test('typing over the name found replaces it', async ({ page }) => {
    await stubMapSearch(page, undefined, teaStall);
    await onBareMap(page);
    await row(page, 'Add place here').click();
    const name = panel(page, 'Place').getByRole('textbox', { name: 'Name', exact: true });
    await expect(name).toHaveValue('Moon Tea Stall');
    await expect.poll(() => name.evaluate((el: HTMLInputElement) => el.selectionEnd)).toBe('Moon Tea Stall'.length);
    await page.keyboard.type('Corner Bakery');
    await expect(name).toHaveValue('Corner Bakery');
    await expect.poll(async () => (await added(page)).places.map((p) => p.name)).toEqual(['Corner Bakery']);
  });

  test('a place added where nothing near is named, and left without a name, goes when its panel closes, with an Undo', async ({ page }) => {
    // A shop about 180 m off: too far to be what is at the spot.
    const asked = await stubMapSearch(page, undefined, (at) => [{ name: 'Far Shop', lat: at.lat, lng: at.lng + 0.002 }]);
    const { lat, lng } = await onBareMap(page);
    await row(page, 'Add place here').click();
    const sheet = panel(page, 'Place');
    await expect(sheet).toHaveAccessibleName('Place Untitled place');
    await expect.poll(() => reverseAsks(asked).length).toBe(2);
    await expect.poll(async () => (await added(page)).places).toEqual([expect.objectContaining({ name: '', lat: expect.closeTo(lat, 5), lng: expect.closeTo(lng, 5) })]);
    await page.waitForTimeout(300);
    await expect(sheet.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('');

    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(sheet).toHaveCount(0);
    const message = toast(page, 'The new place had no name, so it was not kept.');
    await expect(message).toBeVisible();
    await expect.poll(async () => (await added(page)).places).toEqual([]);

    await message.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(async () => (await added(page)).places).toEqual([expect.objectContaining({ name: '', lat: expect.closeTo(lat, 5), lng: expect.closeTo(lng, 5) })]);
  });

  test('a place added where nothing is named keeps the name typed into it', async ({ page }) => {
    const asked = await stubMapSearch(page);
    await onBareMap(page);
    await row(page, 'Add place here').click();
    const sheet = panel(page, 'Place');
    const name = sheet.getByRole('textbox', { name: 'Name', exact: true });
    await expect(name).toBeFocused();
    await expect.poll(() => reverseAsks(asked).length).toBe(2);
    await page.keyboard.type('Corner Bakery');
    await expect(sheet).toHaveAccessibleName('Place Corner Bakery');
    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(sheet).toHaveCount(0);
    await page.waitForTimeout(500);
    await expect(toast(page, 'no name')).toHaveCount(0);
    expect((await added(page)).places).toEqual([expect.objectContaining({ name: 'Corner Bakery', located: 'manual' })]);
  });

  test('a place added where nothing is named, with its panel still open when the trip is closed, goes quietly and is not set aside with the trip', async ({ page }) => {
    const asked = await stubMapSearch(page);
    await onBareMap(page);
    await row(page, 'Add place here').click();
    await expect(panel(page, 'Place')).toHaveAccessibleName('Place Untitled place');
    await expect.poll(() => reverseAsks(asked).length).toBe(2);
    await expect.poll(async () => (await added(page)).places).toHaveLength(1);

    await page.getByRole('button', { name: `Trip: ${TRIP_NAME}` }).click();
    await page.getByRole('menuitem', { name: 'Close this trip' }).click();
    await expect(page.getByRole('heading', { name: 'Plan a trip' })).toBeVisible();
    await page.waitForTimeout(300);
    await expect(toast(page, 'no name')).toHaveCount(0);

    await page.getByRole('button', { name: 'Reopen' }).click();
    await expect(page.getByRole('button', { name: `Trip: ${TRIP_NAME}` })).toBeVisible();
    await expect.poll(() => savedTrip(page)).not.toBeNull();
    expect((await added(page)).places).toEqual([]);
  });

  test('"Add to <the day>" adds a place and its event in one step and opens the event; one undo takes both back', async ({ page }) => {
    const asked = await stubMapSearch(page);
    const { lat, lng } = await onBareMap(page);
    await row(page, `Add to ${dayName(DAY1)}`).click();
    await expect(menu(page)).toHaveCount(0);
    await expect(panel(page, 'Event')).toBeVisible();
    await expect.poll(() => reverseAsks(asked).length).toBe(2);

    await expect.poll(async () => (await added(page)).places).toEqual([expect.objectContaining({ name: '', located: 'manual', lat: expect.closeTo(lat, 5), lng: expect.closeTo(lng, 5) })]);
    const [place] = (await added(page)).places;
    await expect.poll(async () => (await added(page)).events).toEqual([expect.objectContaining({ date: DAY1, placeId: place!.id, backupOf: null })]);
    // A new stop on the first day's map.
    await expect(pin(page, /^Stop 3: /)).toBeAttached();

    await undo(page).click();
    await expect.poll(() => added(page)).toEqual({ places: [], events: [] });
  });

  test('"Add to <the day>" names the new stop after what is there', async ({ page }) => {
    await stubMapSearch(page, undefined, teaStall);
    await onBareMap(page);
    await row(page, `Add to ${dayName(DAY1)}`).click();
    await expect(panel(page, 'Event')).toHaveAccessibleName('Event Moon Tea Stall');
    await expect(pin(page, 'Stop 3: Moon Tea Stall')).toBeAttached();
    await expect.poll(async () => (await added(page)).places.map((p) => p.name)).toEqual(['Moon Tea Stall']);
  });

  test('typing in the new stop\'s words while its name is looked up goes on where it was when the name comes', async ({ page }) => {
    await stubMapSearch(page, undefined, teaStall);
    // The name is held back until the words are being typed.
    let answer = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    await page.route('https://photon.komoot.io/reverse**', async (route) => {
      await held;
      await route.fallback();
    });
    await onBareMap(page);
    await row(page, `Add to ${dayName(DAY1)}`).click();
    const sheet = panel(page, 'Event');
    await expect(sheet).toBeVisible();
    const words = sheet.getByRole('textbox', { name: 'A few words' });
    await words.click();
    await page.keyboard.type('by river');
    for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowLeft');

    answer();
    await expect(sheet).toHaveAccessibleName('Event Moon Tea Stall');
    await expect(words).toBeFocused();
    await page.keyboard.type('the ');
    await expect(words).toHaveValue('by the river');
    // Typed before and after the name came, it is one step, and the name came with the stop.
    await expect.poll(async () => (await added(page)).events.map((e) => e.title)).toEqual(['by the river']);
    await undo(page).click();
    await expect.poll(async () => (await added(page)).events.map((e) => e.title)).toEqual(['']);
    expect((await added(page)).places.map((p) => p.name)).toEqual(['Moon Tea Stall']);
  });

  test('with a name found, one undo takes back the place, its event and the name together, and Redo brings them back named', async ({ page }) => {
    await stubMapSearch(page, undefined, teaStall);
    await onBareMap(page);
    await row(page, `Add to ${dayName(DAY1)}`).click();
    await expect(panel(page, 'Event')).toHaveAccessibleName('Event Moon Tea Stall');
    await expect.poll(async () => (await added(page)).places.map((p) => p.name)).toEqual(['Moon Tea Stall']);
    const [place] = (await added(page)).places;

    await undo(page).click();
    await expect.poll(() => added(page)).toEqual({ places: [], events: [] });
    await expect(pin(page, 'Stop 3: Moon Tea Stall')).toHaveCount(0);

    await redo(page).click();
    await expect.poll(async () => (await added(page)).places).toEqual([expect.objectContaining({ id: place!.id, name: 'Moon Tea Stall', nameLocal: '月の茶屋' })]);
    await expect.poll(async () => (await added(page)).events).toEqual([expect.objectContaining({ date: DAY1, placeId: place!.id })]);
    await expect(pin(page, 'Stop 3: Moon Tea Stall')).toBeAttached();
  });

  test('"Add place here" with a name found is taken back whole by one undo, leaving no nameless place behind', async ({ page }) => {
    await stubMapSearch(page, undefined, teaStall);
    await onBareMap(page);
    await row(page, 'Add place here').click();
    await expect(panel(page, 'Place')).toHaveAccessibleName('Place Moon Tea Stall');
    await expect.poll(async () => (await added(page)).places.map((p) => p.name)).toEqual(['Moon Tea Stall']);

    await undo(page).click();
    await expect.poll(async () => (await added(page)).places).toEqual([]);
    await expect(panel(page, 'Place')).toHaveCount(0);
    await page.waitForTimeout(500);
    expect((await added(page)).places).toEqual([]);
    await expect(toast(page, 'no name')).toHaveCount(0);
  });

  test('"Search near here" leans the search towards the spot until the map is clicked', async ({ page }) => {
    const asked = await stubMapSearch(page);
    const box = searchBox(page);
    /** The point the last search for `q` leaned towards. */
    const bias = (q: string) => {
      const url = asked.findLast((u) => u.searchParams.get('q') === q);
      return url ? [Number(url.searchParams.get('lat')), Number(url.searchParams.get('lon'))] : null;
    };
    // Where a search leans with no spot marked.
    await box.fill('udon');
    await expect.poll(() => bias('udon')).not.toBeNull();
    const usual = bias('udon');
    await box.fill('');

    const { lat, lng } = await onBareMap(page);
    await row(page, 'Search near here').click();
    await expect(menu(page)).toHaveCount(0);
    await expect(box).toBeFocused();
    await expect(box).toHaveAttribute('placeholder', 'Search near the marked spot');
    // The spot stays marked.
    await expect(marked(page)).toHaveCount(1);
    await page.keyboard.type('ramen');
    await expect.poll(() => bias('ramen')).toEqual([Math.round(lat * 100) / 100, Math.round(lng * 100) / 100]);

    // A click on the map lets the spot go.
    const bare = await bareMapPoint(page);
    await page.mouse.click(bare.x, bare.y);
    await expect(box).toHaveAttribute('placeholder', DEFAULT_SEARCH);
    await expect(marked(page)).toHaveCount(0);
    await box.fill('soba');
    await expect.poll(() => bias('soba')).toEqual(usual);
  });

  test('"Search near here" with words already in the box searches again near the spot', async ({ page }) => {
    const asked = await stubMapSearch(page, (q) => (/ramen/i.test(q) ? [{ name: 'Ramen Counter', lat: 35.0031, lng: 135.7559 }] : []));
    const box = searchBox(page);
    const biases = (q: string) => asked.filter((u) => u.searchParams.get('q') === q && u.searchParams.get('lang') === 'en').map((u) => [Number(u.searchParams.get('lat')), Number(u.searchParams.get('lon'))]);
    await box.fill('ramen');
    await expect(page.getByRole('option', { name: /Ramen Counter/ })).toBeVisible();
    expect(biases('ramen')).toHaveLength(1);
    const usual = biases('ramen')[0];

    const { lat, lng } = await onBareMap(page);
    const spot = [Math.round(lat * 100) / 100, Math.round(lng * 100) / 100];
    expect(spot).not.toEqual(usual);
    await row(page, 'Search near here').click();
    await expect(box).toHaveValue('ramen');
    await expect(box).toBeFocused();
    await expect.poll(() => biases('ramen')).toEqual([usual, spot]);
    await expect(page.getByRole('option', { name: /Ramen Counter/ })).toBeVisible();

    // Letting the spot go searches near what the map is about again (answered from memory, so nothing is sent).
    const bare = await bareMapPoint(page);
    await page.mouse.click(bare.x, bare.y);
    await expect(box).toHaveAttribute('placeholder', DEFAULT_SEARCH);
    await page.waitForTimeout(500);
    expect(biases('ramen')).toEqual([usual, spot]);
  });

  test('showing another day, or picking a result, lets the spot go too', async ({ page }) => {
    await stubMapSearch(page, (q) => (/ramen/i.test(q) ? [{ name: 'Ramen Counter', lat: 35.0031, lng: 135.7559 }] : []));
    const box = searchBox(page);

    await onBareMap(page);
    await row(page, 'Search near here').click();
    await expect(box).toHaveAttribute('placeholder', 'Search near the marked spot');
    await dayHeader(page, DAY2).click();
    await expect(pin(page, `Stop 1: ${NAME.kiyomizu}`)).toBeAttached();
    await expect(box).toHaveAttribute('placeholder', DEFAULT_SEARCH);
    await expect(marked(page)).toHaveCount(0);

    await onBareMap(page);
    await row(page, 'Search near here').click();
    await expect(box).toHaveAttribute('placeholder', 'Search near the marked spot');
    await page.keyboard.type('ramen');
    await page.getByRole('option', { name: /^Ramen Counter/ }).click();
    await expect(panel(page, 'Place')).toHaveAccessibleName('Place Ramen Counter');
    await expect(box).toHaveAttribute('placeholder', DEFAULT_SEARCH);
    await expect(marked(page)).toHaveCount(0);
  });

  test('"Fit the day on the map" brings the day back into view after the map was zoomed out', async ({ page }) => {
    await still(page);
    const fitted = await apart(page);
    await page.getByRole('button', { name: 'Zoom out' }).click();
    await still(page);
    expect(await apart(page)).toBeLessThan(fitted * 0.7);

    await onBareMap(page);
    await row(page, 'Fit the day on the map').click();
    await still(page);
    expect(Math.abs((await apart(page)) - fitted)).toBeLessThan(fitted * 0.05);
  });

  test.describe('with a wide map', () => {
    // The plan a quarter of the width, so there is bare map beside an open panel.
    test.use({ prefs: { split: 0.25 } });

    test('with a place open that has no position, the menu can put it at the spot', async ({ page }) => {
      await page.getByRole('button', { name: `${PLACE.kurama.name} (not on the map yet)` }).click();
      const sheet = panel(page, 'Place');
      await expect(sheet).toHaveAccessibleName(`Place ${PLACE.kurama.name}`);
      const { coords, lat, lng } = await onBareMap(page);
      expect(await rows(page)).toEqual([
        `${coords} | Copy`,
        'Add place here',
        `Add to ${dayName(DAY1)}`,
        'Add to another day',
        `Put "${PLACE.kurama.name}" here`,
        'Search near here',
        'Fit the day on the map',
        'Open in Google Maps',
      ]);
      await row(page, `Put "${PLACE.kurama.name}" here`).click();
      await expect(menu(page)).toHaveCount(0);
      await expect
        .poll(async () => (await savedTrip(page))?.places[PLACE.kurama.id])
        .toMatchObject({ located: 'manual', lat: expect.closeTo(lat, 5), lng: expect.closeTo(lng, 5) });
      await expect(sheet).toHaveAccessibleName(`Place ${PLACE.kurama.name}`);
      await expect(sheet.getByText('Set by hand')).toBeVisible();
    });

    test('a place with a position puts nothing there', async ({ page }) => {
      await page.getByRole('button', { name: `${PLACE.kurama.name} (not on the map yet)` }).click();
      await panel(page, 'Place').getByRole('button', { name: 'Close' }).click();
      await pin(page, STATION).click();
      await expect(panel(page, 'Event')).toHaveAccessibleName(`Event ${NAME.arrive}`);
      await onBareMap(page);
      expect((await rows(page)).filter((r) => r.startsWith('Put'))).toEqual([]);
    });
  });
});

test.describe('on a pin', () => {
  test('the pin of a place with no event can be added to the day showing', async ({ page }) => {
    await onPin(page, PLUM_PIN);
    await expect(menu(page)).toHaveAccessibleName(PLUM.name);
    expect(await rows(page)).toEqual([`Add to ${dayName(DAY1)}`, 'Add to another day', 'Open place', 'Move pin', 'Open in Google Maps', 'Delete place']);
    // No spot is marked for a pin.
    await expect(marked(page)).toHaveCount(0);
    const maps = row(page, 'Open in Google Maps');
    await expect(maps).toHaveAttribute('target', '_blank');
    await expect(maps).toHaveAttribute('href', `https://www.google.com/maps/search/?api=1&query=${PLUM.lat},${PLUM.lng}`);

    await row(page, `Add to ${dayName(DAY1)}`).click();
    await expect(menu(page)).toHaveCount(0);
    await expect.poll(async () => (await added(page)).events).toEqual([expect.objectContaining({ date: DAY1, placeId: PLUM.id })]);
    await expect(pin(page, PLUM_PIN)).toHaveCount(0);
    await expect(pin(page, new RegExp(`^Stop \\d: ${PLUM.name}$`))).toBeAttached();
  });

  test('or to another day, and the map goes to that day', async ({ page }) => {
    await onPin(page, PLUM_PIN);
    await row(page, 'Add to another day').click();
    await expect(menu(page)).toHaveAccessibleName(PLUM.name);
    expect(await rows(page)).toEqual(OTHER_DAYS);
    await row(page, /^Day 3 · /).click();
    await expect(menu(page)).toHaveCount(0);
    await expect.poll(async () => (await added(page)).events).toEqual([expect.objectContaining({ date: DAY3, placeId: PLUM.id })]);
    await expect(pin(page, `Stop 1: ${NAME.inari}`)).toBeAttached();
    await expect(pin(page, new RegExp(`^Stop \\d: ${PLUM.name}$`))).toBeAttached();
  });

  test('"Open place" opens it, and "Move pin" waits for a click on the map', async ({ page }) => {
    await onPin(page, PLUM_PIN);
    await row(page, 'Open place').click();
    await expect(panel(page, 'Place')).toHaveAccessibleName(`Place ${PLUM.name}`);
    await panel(page, 'Place').getByRole('button', { name: 'Close' }).click();
    await expect(panel(page, 'Place')).toHaveCount(0);

    await onPin(page, PLUM_PIN);
    await row(page, 'Move pin').click();
    await expect(waitingFor(page, PLUM.name)).toBeVisible();
    const to = await bareMapPoint(page);
    await page.mouse.click(to.x, to.y);
    await expect(waitingFor(page, PLUM.name)).toHaveCount(0);
    await expect.poll(async () => (await savedTrip(page))?.places[PLUM.id]?.lat).not.toBe(PLUM.lat);
  });

  test('"Delete place" deletes it, with an Undo', async ({ page }) => {
    await onPin(page, PLUM_PIN);
    await row(page, 'Delete place').click();
    const message = toast(page, `Deleted ${PLUM.name}`);
    await expect(message).toBeVisible();
    await expect(pin(page, PLUM_PIN)).toHaveCount(0);
    await expect.poll(async () => (await savedTrip(page))?.places[PLUM.id]).toBeUndefined();
    await message.getByRole('button', { name: 'Undo' }).click();
    await expect(pin(page, PLUM_PIN)).toBeAttached();
    await expect.poll(async () => (await savedTrip(page))?.places[PLUM.id]).toEqual(PLUM);
  });

  test('a place something uses is not deleted from the map', async ({ page }) => {
    await onPin(page, LANTERN);
    expect(await rows(page)).not.toContain('Delete place');
  });

  test('an event\'s pin has the event\'s rows; "Transport to here" only where a stretch arrives at it', async ({ page }) => {
    await onPin(page, NIJO);
    await expect(menu(page)).toHaveAccessibleName(NAME.nijo);
    await expect(menu(page)).toContainText('Stop 2, at 14:00');
    expect(await rows(page)).toEqual(['Open event', 'Transport to here', 'Move to another day', 'Add a backup', 'Duplicate', 'Open in Google Maps', 'Take off the plan']);
    await expect(row(page, 'Open in Google Maps')).toHaveAttribute('href', `https://www.google.com/maps/search/?api=1&query=${PLACE.nijo.lat},${PLACE.nijo.lng}`);
    await page.keyboard.press('Escape');

    // The first stop of the first day: nothing comes before it.
    await onPin(page, STATION);
    expect(await rows(page)).toEqual(['Open event', 'Move to another day', 'Add a backup', 'Duplicate', 'Open in Google Maps', 'Take off the plan']);
  });

  test('"Open event" and "Transport to here" open their panels', async ({ page }) => {
    await onPin(page, NIJO);
    await row(page, 'Open event').click();
    await expect(panel(page, 'Event')).toHaveAccessibleName(`Event ${NAME.nijo}`);
    await expect(pin(page, NIJO)).toHaveAttribute('aria-pressed', 'true');
    // On a map this narrow the panel covers it.
    await panel(page, 'Event').getByRole('button', { name: 'Close' }).click();
    await expect(panel(page, 'Event')).toHaveCount(0);

    await onPin(page, NIJO);
    await row(page, 'Transport to here').click();
    await expect(panel(page, 'Transport')).toHaveAccessibleName(`Transport ${PLACE.station.name} to ${PLACE.nijo.name}`);
  });

  test('"Move to another day" steps into the other days and moves the event there', async ({ page }) => {
    await onPin(page, NIJO);
    await row(page, 'Move to another day').click();
    expect(await rows(page)).toEqual(OTHER_DAYS);
    await row(page, /^Day 3 · /).click();
    await expect(menu(page)).toHaveCount(0);
    await expect.poll(async () => (await savedTrip(page))?.events[EVENT.nijo.id]?.date).toBe(DAY3);
    await expect(pin(page, NIJO)).toHaveCount(0);
  });

  test('"Add a backup" adds one under the event and opens it', async ({ page }) => {
    await onPin(page, NIJO);
    await row(page, 'Add a backup').click();
    await expect(panel(page, 'Event')).toBeVisible();
    await expect.poll(async () => (await added(page)).events).toEqual([expect.objectContaining({ date: DAY1, backupOf: EVENT.nijo.id, placeId: null })]);
  });

  test('"Duplicate" copies the event and opens the copy', async ({ page }) => {
    await onPin(page, NIJO);
    await row(page, 'Duplicate').click();
    await expect(panel(page, 'Event')).toHaveAccessibleName(`Event ${NAME.nijo}`);
    await expect.poll(async () => (await added(page)).events).toEqual([expect.objectContaining({ date: DAY1, placeId: PLACE.nijo.id, backupOf: null })]);
    const [copy] = (await added(page)).events;
    await expect(panel(page, 'Event')).toBeVisible();
    expect(copy!.id).not.toBe(EVENT.nijo.id);
  });

  test('"Take off the plan" deletes the event with an Undo, and its place stays', async ({ page }) => {
    await onPin(page, NIJO);
    await row(page, 'Take off the plan').click();
    const message = toast(page, `Deleted ${NAME.nijo}`);
    await expect(message).toBeVisible();
    await expect(pin(page, NIJO)).toHaveCount(0);
    await expect.poll(async () => (await savedTrip(page))?.events[EVENT.nijo.id]).toBeUndefined();
    expect((await savedTrip(page))?.places[PLACE.nijo.id]).toEqual(PLACE.nijo);

    await message.getByRole('button', { name: 'Undo' }).click();
    await expect(pin(page, NIJO)).toBeAttached();
    await expect.poll(async () => (await savedTrip(page))?.events[EVENT.nijo.id]?.date).toBe(DAY1);
  });

  test('a stay\'s pin opens the stay, or moves its pin', async ({ page }) => {
    await onPin(page, LANTERN);
    await expect(menu(page)).toHaveAccessibleName(STAY.lantern.name);
    expect(await rows(page)).toEqual(['Open stay', 'Move pin', 'Open in Google Maps']);
    await row(page, 'Open stay').click();
    await expect(panel(page, 'Stay')).toHaveAccessibleName(`Stay ${STAY.lantern.name}`);
    await panel(page, 'Stay').getByRole('button', { name: 'Close' }).click();
    await expect(panel(page, 'Stay')).toHaveCount(0);

    await onPin(page, LANTERN);
    await row(page, 'Move pin').click();
    await expect(waitingFor(page, STAY.lantern.name)).toBeVisible();
  });

  test.describe('with a link for the stay', () => {
    test.use({
      trip: (() => {
        const file = trip();
        file.state.stays[STAY.lantern.id] = { ...STAY.lantern, url: LANTERN_LINK };
        return file;
      })(),
    });

    test('a stay with a link has a row that opens it', async ({ page }) => {
      await onPin(page, LANTERN);
      expect(await rows(page)).toEqual(['Open stay', "Open the stay's link", 'Move pin', 'Open in Google Maps']);
      const link = row(page, "Open the stay's link");
      await expect(link).toHaveAttribute('href', LANTERN_LINK);
      await expect(link).toHaveAttribute('target', '_blank');
    });
  });

  test('a right-click a few px off a pin is taken for the pin; further off, it is the map\'s', async ({ page }) => {
    const box = (await pin(page, NIJO).boundingBox())!;
    const y = box.y + box.height / 2;
    const onMap = (x: number) => mapCanvas(page).evaluate((el, p) => document.elementFromPoint(p.x, p.y) === el, { x, y });
    expect(await onMap(box.x - 4)).toBe(true);
    await rightClick(page, { x: box.x - 4, y });
    await expect(menu(page)).toHaveAccessibleName(NAME.nijo);
    await page.keyboard.press('Escape');

    expect(await onMap(box.x - 10)).toBe(true);
    await rightClick(page, { x: box.x - 10, y });
    await expect(menu(page)).toHaveAccessibleName(/^\d+\.\d+, \d+\.\d+$/);
    await expect(row(page, 'Add place here')).toBeVisible();
  });
});

test.describe('a pin that stands for several stops', () => {
  test.beforeEach(async ({ page }) => {
    await dayHeader(page, DAY2).click();
    await expect(pin(page, LUNCH)).toBeVisible();
    await expect(pin(page, LUNCH)).toHaveAttribute('data-many', '2');
  });

  test('lists its stops first, each a step into that stop\'s rows, with Back on top', async ({ page }) => {
    await onPin(page, LUNCH);
    await expect(menu(page)).toHaveAccessibleName('2 pins here');
    expect(await rows(page)).toEqual([`${NAME.nishiki} | Stop 2, at 12:00`, `${UDON.name} | Backup for ${NAME.nishiki}`]);

    await row(page, new RegExp(`^${NAME.nishiki}`)).click();
    await expect(menu(page)).toHaveAccessibleName(NAME.nishiki);
    expect(await rows(page)).toEqual(['Back', 'Open event', 'Transport to here', 'Move to another day', 'Add a backup', 'Duplicate', 'Open in Google Maps', 'Take off the plan']);
    await row(page, 'Back').click();
    await expect(menu(page)).toHaveAccessibleName('2 pins here');

    await row(page, new RegExp(`^${UDON.name}`)).click();
    await expect(menu(page)).toHaveAccessibleName(UDON.name);
    expect(await rows(page)).toEqual(['Back', 'Open event', 'Use this instead', 'Make it its own event', 'Add a backup', 'Duplicate', 'Open in Google Maps', 'Take off the plan']);
    await row(page, 'Open event').click();
    await expect(panel(page, 'Event')).toHaveAccessibleName(`Event ${UDON.name}`);
  });

  test('"Use this instead" puts the backup in its main event\'s place', async ({ page }) => {
    await onPin(page, LUNCH);
    await row(page, new RegExp(`^${UDON.name}`)).click();
    await row(page, 'Use this instead').click();
    await expect(menu(page)).toHaveCount(0);
    await expect.poll(async () => (await savedTrip(page))?.events[EVENT.udon.id]).toMatchObject({ backupOf: null, start: h(12), end: h(13) });
    expect((await savedTrip(page))?.events[EVENT.nishiki.id]?.backupOf).toBe(EVENT.udon.id);
  });

  test('"Make it its own event" lets the backup go', async ({ page }) => {
    await onPin(page, LUNCH);
    await row(page, new RegExp(`^${UDON.name}`)).click();
    await row(page, 'Make it its own event').click();
    await expect.poll(async () => (await savedTrip(page))?.events[EVENT.udon.id]?.backupOf).toBeNull();
    expect((await savedTrip(page))?.events[EVENT.nishiki.id]?.backupOf).toBeNull();
  });
});

/**
 * The first day with its arrival ending at 13:00 (so the stubbed timetables have routes from it),
 * and Lantern House moved east, near Gion, so the day's two stretches run apart on the map (as in
 * route-lines.spec.ts).
 */
function linesTrip(): TripFile {
  const file = trip();
  file.state.events[EVENT.arrive.id] = { ...EVENT.arrive, start: h(12, 30), end: h(13) };
  file.state.places[PLACE.lantern.id] = { ...PLACE.lantern, lat: 35.0005, lng: 135.78 };
  return file;
}
const ARRIVE = `event:${EVENT.nijo.id}`;
const routeCanvas = (page: Page) => page.locator('.trip-map canvas.trip-map__routes');
/** Whether the map draws a ride on a stretch (a way found or kept), not only a line straight across. */
const rides = async (page: Page, stretch: string) =>
  (JSON.parse((await routeCanvas(page).getAttribute('data-lines')) ?? '[]') as { stretch: string | null; kind: string }[]).some((l) => l.stretch === stretch && l.kind === 'ride');

test.describe('a stretch\'s line', () => {
  test.use({ trip: linesTrip() });

  test('with nothing kept or found, it opens the stretch\'s transport, or fits it on the map', async ({ page }) => {
    await still(page);
    const fitted = await apart(page);
    await rightClick(page, await routeSpot(page, [pin(page, STATION), pin(page, NIJO)]));
    await expect(menu(page)).toHaveAccessibleName(`To ${NAME.nijo}`);
    await expect(menu(page)).toContainText(`From ${PLACE.station.name}`);
    expect(await rows(page)).toEqual(['Open transport', 'Fit route on the map']);
    // No spot is marked on a line.
    await expect(marked(page)).toHaveCount(0);

    await row(page, 'Fit route on the map').click();
    await still(page);
    // The stretch alone is taller than it is wide, and the day is wider: the map comes closer.
    expect(await apart(page)).toBeGreaterThan(fitted * 1.05);

    await rightClick(page, await routeSpot(page, [pin(page, STATION), pin(page, NIJO)]));
    await row(page, 'Open transport').click();
    await expect(panel(page, 'Transport')).toHaveAccessibleName(`Transport ${PLACE.station.name} to ${PLACE.nijo.name}`);
  });

  test.describe('with transport typed by hand', () => {
    test.use({
      trip: (() => {
        const file = linesTrip();
        const nijo = file.state.events[EVENT.nijo.id]!;
        nijo.inbound = { kind: 'own', title: 'Taxi', start: h(13, 30), end: h(13, 50), estMin: null, route: null, cost: null, booking: { status: 'none', dueAt: null, ref: '', party: null, note: '' }, notes: '' };
        return file;
      })(),
    });

    test('"Remove transport" takes it away, with an Undo', async ({ page }) => {
      await rightClick(page, await routeSpot(page, [pin(page, STATION), pin(page, NIJO)]));
      await expect(menu(page)).toHaveAccessibleName(`To ${NAME.nijo}`);
      expect(await rows(page)).toEqual(['Open transport', 'Remove transport', 'Fit route on the map']);
      await row(page, 'Remove transport').click();
      const message = toast(page, 'Removed. This stretch follows the plan again.');
      await expect(message).toBeVisible();
      await expect.poll(async () => (await savedTrip(page))?.events[EVENT.nijo.id]?.inbound).toBeUndefined();
      await message.getByRole('button', { name: 'Undo' }).click();
      await expect.poll(async () => (await savedTrip(page))?.events[EVENT.nijo.id]?.inbound).toMatchObject({ kind: 'own', title: 'Taxi' });
    });
  });

  test.describe('with the way between stops found automatically', () => {
    test.use({
      prefs: { autoTravel: true },
      // No stay to end the first day at: its one stretch is the way to the castle.
      trip: (() => {
        const file = linesTrip();
        delete file.state.stays[STAY.lantern.id];
        return file;
      })(),
    });

    test('a way found can be kept from its line, and then removed', async ({ page }) => {
      await expect.poll(() => rides(page, ARRIVE)).toBe(true);

      await rightClick(page, await routeSpot(page, [pin(page, STATION), pin(page, NIJO)]));
      await expect(menu(page)).toHaveAccessibleName(`To ${NAME.nijo}`);
      expect(await rows(page)).toEqual(['Open transport', 'Keep this route', 'Fit route on the map']);
      await row(page, 'Keep this route').click();
      await expect.poll(async () => (await savedTrip(page))?.events[EVENT.nijo.id]?.inbound).toMatchObject({ kind: 'route' });

      await rightClick(page, await routeSpot(page, [pin(page, STATION), pin(page, NIJO)]));
      expect(await rows(page)).toEqual(['Open transport', 'Remove transport', 'Fit route on the map']);
      await row(page, 'Remove transport').click();
      await expect.poll(async () => (await savedTrip(page))?.events[EVENT.nijo.id]?.inbound).toBeUndefined();
    });
  });
});

test.describe('while a place waits for its spot', () => {
  test.use({ prefs: { split: 0.25 } });

  /** Adds a place by name from the search box, which then waits for a click on the map. */
  async function waitForSpot(page: Page, name: string): Promise<void> {
    await stubMapSearch(page);
    await searchBox(page).fill(name);
    await page.getByRole('option', { name: /^Add .*without a position/ }).click();
    await expect(waitingFor(page, name)).toBeVisible();
  }
  const placeNamed = async (page: Page, name: string) => Object.values((await savedTrip(page))?.places ?? {}).find((p) => p.name === name);

  test('a right-click anywhere offers only to put it there, or to stop waiting', async ({ page }) => {
    await waitForSpot(page, 'Corner Bakery');
    await onPin(page, NIJO);
    await expect(menu(page)).toHaveAccessibleName('Corner Bakery');
    await expect(menu(page)).toContainText('Not on the map yet');
    expect(await rows(page)).toEqual(['Put "Corner Bakery" here', 'Cancel']);

    // On the bare map too (a second right-click moves the menu there), where the spot is marked.
    const at = await bareMapPoint(page);
    await rightClick(page, at);
    await expect(menu(page)).toHaveCount(1);
    await expect(menu(page)).toHaveAccessibleName('Corner Bakery');
    expect(await rows(page)).toEqual(['Put "Corner Bakery" here', 'Cancel']);
    const mark = (await marked(page).boundingBox())!;
    expect(Math.abs(mark.x + mark.width / 2 - at.x)).toBeLessThan(2);
    expect(Math.abs(mark.y + mark.height / 2 - at.y)).toBeLessThan(2);

    await row(page, 'Cancel').click();
    await expect(menu(page)).toHaveCount(0);
    await expect(waitingFor(page, 'Corner Bakery')).toHaveCount(0);
    await page.waitForTimeout(500);
    expect(await placeNamed(page, 'Corner Bakery')).toMatchObject({ lat: null, lng: null });
  });

  test('"Put "…" here" puts it at the spot right-clicked', async ({ page }) => {
    await waitForSpot(page, 'Corner Bakery');
    await still(page);
    const where = await mapPoint([pin(page, STATION), PLACE.station], [pin(page, NIJO), PLACE.nijo]);
    const at = await bareMapPoint(page);
    await rightClick(page, at);
    await row(page, 'Put "Corner Bakery" here').click();
    await expect(menu(page)).toHaveCount(0);
    await expect(waitingFor(page, 'Corner Bakery')).toHaveCount(0);
    await expect.poll(async () => (await placeNamed(page, 'Corner Bakery'))?.located).toBe('manual');
    const place = (await placeNamed(page, 'Corner Bakery'))!;
    const put = where({ lat: place.lat!, lng: place.lng! });
    expect(Math.abs(put.x - at.x), `put at ${place.lat}, ${place.lng}`).toBeLessThan(3);
    expect(Math.abs(put.y - at.y), `put at ${place.lat}, ${place.lng}`).toBeLessThan(3);
  });

  test('Escape closes the menu and the place goes on waiting; a second Escape ends the wait', async ({ page }) => {
    await waitForSpot(page, 'Corner Bakery');
    await rightClick(page, await bareMapPoint(page));
    await page.keyboard.press('Escape');
    await expect(menu(page)).toHaveCount(0);
    await expect(marked(page)).toHaveCount(0);
    await expect(waitingFor(page, 'Corner Bakery')).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(waitingFor(page, 'Corner Bakery')).toHaveCount(0);
    await page.waitForTimeout(500);
    expect(await placeNamed(page, 'Corner Bakery')).toMatchObject({ lat: null, lng: null });
  });
});

test.describe('with the keyboard', () => {
  test('Shift+F10 on a pin opens its menu under the pin with the first row focused; the arrows move, step in and back', async ({ page }) => {
    const nijo = pin(page, NIJO);
    await nijo.focus();
    await page.keyboard.press('Shift+F10');
    await expect(menu(page)).toHaveAccessibleName(NAME.nijo);
    const box = (await nijo.boundingBox())!;
    const at = (await menu(page).boundingBox())!;
    expect(Math.abs(at.x - (box.x + box.width / 2))).toBeLessThan(1.5);
    expect(Math.abs(at.y - (box.y + box.height))).toBeLessThan(1.5);
    await expect(row(page, 'Open event')).toBeFocused();

    await page.keyboard.press('ArrowDown');
    await expect(row(page, 'Transport to here')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(row(page, 'Move to another day')).toBeFocused();
    // Into the days: the first day row has the focus, not Back.
    await page.keyboard.press('ArrowRight');
    expect(await rows(page)).toEqual(OTHER_DAYS);
    await expect(row(page, /^Day 2 · /)).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(row(page, 'Back')).toBeFocused();
    // And back.
    await page.keyboard.press('ArrowLeft');
    await expect(row(page, 'Open event')).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(row(page, 'Take off the plan')).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(menu(page)).toHaveCount(0);
    await expect(nijo).toBeFocused();
  });

  test('the Menu key opens it too, and Enter chooses a row', async ({ page }) => {
    const station = pin(page, STATION);
    await station.focus();
    await page.keyboard.press('ContextMenu');
    await expect(menu(page)).toHaveAccessibleName(NAME.arrive);
    await expect(row(page, 'Open event')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(menu(page)).toHaveCount(0);
    await expect(panel(page, 'Event')).toHaveAccessibleName(`Event ${NAME.arrive}`);
  });

  test('Escape closes only the menu: the open panel stays, and the focus goes back to the pin', async ({ page }) => {
    await pin(page, NIJO).click();
    await expect(panel(page, 'Event')).toHaveAccessibleName(`Event ${NAME.nijo}`);
    // The map may have moved to bring the pin clear of the panel.
    const nijo = pin(page, NIJO);
    await nijo.focus();
    await page.keyboard.press('Shift+F10');
    await expect(menu(page)).toHaveAccessibleName(NAME.nijo);
    await page.keyboard.press('Escape');
    await expect(menu(page)).toHaveCount(0);
    await expect(panel(page, 'Event')).toHaveAccessibleName(`Event ${NAME.nijo}`);
    await expect(nijo).toBeFocused();
  });

  test('opened with the mouse, the menu has the focus and no row has it until a key is pressed', async ({ page }) => {
    await onBareMap(page);
    await expect(menu(page)).toBeFocused();
    await expect(menu(page).locator(':focus')).toHaveCount(0);
    // Down goes to the first row that is the point of the menu, not the coordinates heading it.
    await page.keyboard.press('ArrowDown');
    await expect(row(page, 'Add place here')).toBeFocused();
    await page.keyboard.press('Escape');

    await onBareMap(page);
    await page.keyboard.press('ArrowUp');
    await expect(row(page, 'Open in Google Maps')).toBeFocused();
  });
});

test.describe('closing', () => {
  test('it closes on a press elsewhere, a turn of the wheel elsewhere, and Tab, but not on a turn of the wheel over it', async ({ page }) => {
    const plan = page.getByRole('heading', { name: 'Plan', exact: true });

    await onBareMap(page);
    await plan.click();
    await expect(menu(page)).toHaveCount(0);
    await expect(marked(page)).toHaveCount(0);

    await onBareMap(page);
    const box = (await menu(page).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 120);
    await page.waitForTimeout(200);
    await expect(menu(page)).toBeVisible();
    await plan.hover();
    await page.mouse.wheel(0, 120);
    await expect(menu(page)).toHaveCount(0);

    await onBareMap(page);
    await page.keyboard.press('Tab');
    await expect(menu(page)).toHaveCount(0);
  });

  test('a second right-click elsewhere moves it, onto a pin as well', async ({ page }) => {
    const { at, coords } = await onBareMap(page);
    const next = await bareMapPointAwayFrom(page, at);
    await rightClick(page, next);
    await expect(menu(page)).toHaveCount(1);
    await expect(menu(page)).not.toHaveAccessibleName(coords);
    await expect(menu(page)).toHaveAccessibleName(/^\d+\.\d+, \d+\.\d+$/);
    const box = (await menu(page).boundingBox())!;
    expect(box.x).toBeGreaterThan(next.x + 4);
    expect(box.x).toBeLessThan(next.x + 20);
    expect(box.y).toBeGreaterThan(next.y + 4);
    expect(box.y).toBeLessThan(next.y + 20);
    await expect(marked(page)).toHaveCount(1);
    const mark = (await marked(page).boundingBox())!;
    expect(Math.abs(mark.x + mark.width / 2 - next.x)).toBeLessThan(2);

    await onPin(page, NIJO);
    await expect(menu(page)).toHaveCount(1);
    await expect(menu(page)).toHaveAccessibleName(NAME.nijo);
    await expect(marked(page)).toHaveCount(0);
  });
});

test.describe('in the Map layout', () => {
  test.use({ prefs: { layout: 'map' } });

  test('the menu is the same, and its rows do the same', async ({ page }) => {
    const { coords } = await onBareMap(page);
    expect(await rows(page)).toEqual([`${coords} | Copy`, 'Add place here', `Add to ${dayName(DAY1)}`, 'Add to another day', 'Search near here', 'Fit the day on the map', 'Open in Google Maps']);
    await page.keyboard.press('Escape');

    await onPin(page, NIJO);
    await row(page, 'Open event').click();
    await expect(panel(page, 'Event')).toHaveAccessibleName(`Event ${NAME.nijo}`);
  });
});

test.describe('in the Plan layout', () => {
  test.use({ prefs: { layout: 'plan' } });

  test('there is no map, so no map menu', async ({ page }) => {
    await expect(page.locator('.trip-map')).toHaveCount(0);
  });
});

test('the browser\'s own menu is kept off the map and its pins, but not off the search box, where typing still works', async ({ page }) => {
  const heard = await watchRightClicks(page);
  await onBareMap(page);
  await page.keyboard.press('Escape');
  await onPin(page, NIJO);
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);

  const box = searchBox(page);
  await box.click({ button: 'right' });
  await page.waitForTimeout(200);
  await expect(menu(page)).toHaveCount(0);
  expect(await heard()).toEqual([
    { on: 'map', kept: true },
    { on: 'pin', kept: true },
    { on: 'input', kept: false },
  ]);
  await box.click();
  await page.keyboard.type('ab');
  await expect(box).toHaveValue('ab');

  // The zoom buttons in the map's corner are not the map: no menu of the app's opens there.
  await page.getByRole('button', { name: 'Zoom in' }).click({ button: 'right' });
  await page.waitForTimeout(200);
  await expect(menu(page)).toHaveCount(0);
});
