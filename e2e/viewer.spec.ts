/**
 * A shared trip opened by someone who may only look at it (a viewer), and by an editor, who may
 * change the plan but not the trip's own name, dates and time zone. A viewer is offered nothing
 * that changes the trip: no buttons that add, no drags, no keys, no fields to type in. What is
 * for reading still works: selecting, the menus and their drawers, the map, paging the plan and
 * switching its views. The store refuses a change the role does not allow, with a message
 * ("You can look at this trip but not change it."), but that is only the safety net: reading
 * the trip never brings it up, and nothing is sent to the server.
 *
 * The trip of this browser's own, with no role, is covered by every other spec.
 */
import type { Locator, Page } from '@playwright/test';
import type { Role, TripState } from '@shared';
import { DAY1, DAY2, DAY4, EVENT, NAME, PLACE, STAY, tripState } from './fixture.ts';
import {
  bareMapPoint,
  bareRow,
  dayColumn,
  dayName,
  eventRow,
  mapCanvas,
  openSub,
  panel,
  part,
  pin,
  stubMapSearch,
  subFace,
  subFields,
  toast,
} from './helpers.ts';
import { mockServer } from './live-mock.ts';
import type { MockServer } from './live-mock.ts';
import { expect, test } from './test.ts';

const ID = 'tr-shared';
const SHARED = 'Shared Kyoto';
const REFUSED = 'You can look at this trip but not change it.';
const OWNER_ONLY = "Only the trip's owner can change its name, dates or time zone.";

function sharedTrip(): TripState {
  const state = tripState();
  state.trip = { ...state.trip, id: ID, name: SHARED };
  // Notes and a link to read on a day and a place.
  state.days[DAY1] = { ...state.days[DAY1]!, notes: 'Pick up rail passes at the station.' };
  state.places[PLACE.gion.id] = { ...state.places[PLACE.gion.id]!, address: '12 Teahouse Lane', url: 'https://tea.example/gion', notes: 'Shoes off at the door.' };
  return state;
}

/**
 * Notes every message the store gives for a change it refused, however briefly it shows: it
 * must never come up for someone who is only reading.
 */
async function watchRefusals(page: Page): Promise<void> {
  await page.addInitScript((texts) => {
    const seen: string[] = [];
    (window as unknown as { refusals: string[] }).refusals = seen;
    // Messages come and go in one holder near the foot of the page (ui/Toasts.tsx).
    new MutationObserver((records) => {
      for (const r of records) {
        if (!(r.target instanceof Element) || !r.target.closest('[aria-live].fixed')) continue;
        for (const node of r.addedNodes) {
          const text = node.textContent ?? '';
          for (const t of texts) if (text.includes(t)) seen.push(t);
        }
      }
    }).observe(document, { childList: true, subtree: true });
  }, [REFUSED, OWNER_ONLY]);
}

const refusals = (page: Page) => page.evaluate(() => (window as unknown as { refusals: string[] }).refusals);

/** Opens the shared trip with the given role and waits for the planner. */
async function openShared(page: Page, role: Role, state = sharedTrip()): Promise<MockServer> {
  await watchRefusals(page);
  const server = await mockServer(page, { state, role });
  await page.goto(`/?trip=${ID}`);
  await expect(eventRow(page, NAME.nijo)).toBeVisible();
  // Joined: the server has said hello, so anything the page sent would have gone.
  await expect.poll(() => server.socket() !== null).toBe(true);
  return server;
}

const sentOps = (server: MockServer) => server.received.filter((m) => m.type === 'ops');

/** Nothing was sent, and the store never had to refuse anything. */
async function nothingChanged(page: Page, server: MockServer): Promise<void> {
  // Anything sent goes within a moment of the change (gathered for 60 ms).
  await page.waitForTimeout(150);
  expect(sentOps(server), 'changes sent to the server').toEqual([]);
  expect(await refusals(page), 'messages refusing a change').toEqual([]);
}

/** The first day the plan shows, once it is at rest (while it slides, the days around are drawn too). */
const firstShown = (page: Page) => page.locator('[data-drag-scroll]:not([data-panning]) [data-drop-day]').first();

test.describe('a viewer', () => {
  test.describe('in the list', () => {
    test.use({ trip: null, prefs: { layout: 'plan', daysShown: 2 } });

    test('is offered nothing that adds: no Add event, no buttons under a day or a part, nothing to add in the tray', async ({ page }) => {
      const server = await openShared(page, 'viewer');
      const day1 = dayColumn(page, DAY1);
      await expect(page.getByRole('button', { name: 'Add event' })).toHaveCount(0);
      await expect(page.getByRole('group', { name: 'Add to this day' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: /^Add (to|with|Activity|Meal)/ })).toHaveCount(0);
      // A part's heading has no "+" under the pointer either.
      await part(day1, 'Afternoon').hover();
      await expect(page.getByRole('button', { name: 'Add to afternoon' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Add a place' })).toHaveCount(0);
      // The places with no day are still there to open.
      await page.getByRole('button', { name: PLACE.path.name, exact: true }).click();
      await expect(panel(page, 'Place')).toHaveAccessibleName(`Place ${PLACE.path.name}`);
      await nothingChanged(page, server);
    });

    test('a block opens and reads, and its keys change nothing: Delete, Backspace, Alt and the arrows', async ({ page }) => {
      const server = await openShared(page, 'viewer');
      const day1 = dayColumn(page, DAY1);
      const order = await day1.locator('.cal-block .cal-title').allInnerTexts();
      const nijo = eventRow(page, NAME.nijo);
      await nijo.focus();
      for (const key of ['Delete', 'Backspace', 'Alt+ArrowUp', 'Alt+ArrowDown', 'Alt+Shift+ArrowDown']) await page.keyboard.press(key);
      await expect(nijo).toBeVisible();
      expect(await day1.locator('.cal-block .cal-title').allInnerTexts()).toEqual(order);
      // A click selects it and opens its menu, as it does for anyone.
      await nijo.click();
      await expect(nijo).toHaveAttribute('aria-pressed', 'true');
      await expect(panel(page, 'Event')).toHaveAccessibleName(`Event ${NAME.nijo}`);
      await nothingChanged(page, server);
    });

    test('a block is not dragged, and a place in the tray is not carried onto a day', async ({ page }) => {
      const server = await openShared(page, 'viewer');
      const day1 = dayColumn(page, DAY1);
      const day2 = dayColumn(page, DAY2);
      const before = await day2.locator('.cal-block .cal-title').allInnerTexts();
      const box = (await eventRow(page, NAME.nijo).boundingBox())!;
      const to = (await day2.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      // Down the plan, so nothing slides either.
      await page.mouse.move(box.x + box.width / 2 + 4, box.y + box.height / 2 + 40, { steps: 4 });
      await expect(page.locator('html')).not.toHaveClass(/\bis-dragging\b/);
      await page.mouse.move(to.x + to.width / 2, to.y + 200, { steps: 6 });
      await page.mouse.up();
      await expect(eventRow(day1, NAME.nijo)).toBeVisible();
      expect(await day2.locator('.cal-block .cal-title').allInnerTexts()).toEqual(before);

      const chip = page.getByRole('button', { name: PLACE.path.name, exact: true });
      const c = (await chip.boundingBox())!;
      await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2);
      await page.mouse.down();
      await page.mouse.move(c.x + 20, c.y - 20, { steps: 3 });
      await expect(page.locator('html')).not.toHaveClass(/\bis-dragging\b/);
      await page.mouse.move(to.x + to.width / 2, to.y + 120, { steps: 6 });
      await page.mouse.up();
      await expect(chip).toBeVisible();
      await nothingChanged(page, server);
    });

    test('the plan still slides: by the keys, by its arrows, and by a mouse dragged sideways on a block', async ({ page }) => {
      const server = await openShared(page, 'viewer');
      await expect(firstShown(page)).toHaveAttribute('data-drop-day', DAY1);
      await page.keyboard.press('ArrowRight');
      await expect(firstShown(page)).toHaveAttribute('data-drop-day', DAY2);
      await page.getByRole('button', { name: 'Earlier days' }).click();
      await expect(firstShown(page)).toHaveAttribute('data-drop-day', DAY1);

      // A block that can't be moved slides the plan like the space around it. One on the second
      // day, so the pointer stays in the window all the way (Firefox loses a release outside it).
      const stroll = eventRow(page, NAME.sannenzaka);
      await stroll.scrollIntoViewIfNeeded();
      const box = (await stroll.boundingBox())!;
      const width = (await firstShown(page).boundingBox())!.width;
      const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
      await page.mouse.move(at.x - 12, at.y);
      await page.mouse.move(at.x - width * 0.7, at.y + 4, { steps: 5 });
      await page.waitForTimeout(150);
      await page.mouse.up();
      await expect(firstShown(page)).toHaveAttribute('data-drop-day', DAY2);
      // The release was the slide's: it opened nothing.
      await expect(panel(page, 'Event')).toHaveCount(0);
      await nothingChanged(page, server);
    });

    test('undo and redo by the keys do nothing, and say nothing', async ({ page }) => {
      const server = await openShared(page, 'viewer');
      for (const key of ['ControlOrMeta+z', 'ControlOrMeta+Shift+z', 'ControlOrMeta+y']) await page.keyboard.press(key);
      await expect(toast(page, /^(Undid|Redid)/)).toHaveCount(0);
      await nothingChanged(page, server);
    });
  });

  test.describe('on the timeline', () => {
    test.use({ trip: null, prefs: { layout: 'plan', calView: 'time' } });

    test('has no slot to add at, no edges to drag, no Add, and its keys change nothing', async ({ page }) => {
      const server = await openShared(page, 'viewer');
      const grid = page.getByRole('group', { name: dayName(DAY1), exact: true }).and(page.locator('[data-drop-time]'));
      await expect(grid).toBeVisible();
      await expect(page.locator('.tg-slots')).toHaveCount(0);
      const g = (await grid.boundingBox())!;
      await page.mouse.move(g.x + g.width / 2, g.y + 40);
      await page.mouse.move(g.x + g.width / 2, g.y + 60);
      await expect(page.getByRole('button', { name: /^Add an event at/ })).toHaveCount(0);
      await expect(page.locator('.tg-resize')).toHaveCount(0);
      await expect(page.getByRole('button', { name: `Add to ${dayName(DAY1)}` })).toHaveCount(0);

      const nijo = eventRow(page, NAME.nijo);
      // Where the block stands on its day's grid (the page around it may scroll).
      const onGrid = () => nijo.evaluate((el) => el.getBoundingClientRect().top - el.closest('[data-drop-time]')!.getBoundingClientRect().top);
      await nijo.focus();
      const top = await onGrid();
      for (const key of ['Alt+ArrowDown', 'Alt+Shift+ArrowDown', 'Delete']) await page.keyboard.press(key);
      await expect(nijo).toBeVisible();
      expect(await onGrid()).toBe(top);
      await nijo.click();
      await expect(panel(page, 'Event')).toHaveAccessibleName(`Event ${NAME.nijo}`);

      // Switching back to the list is the viewer's own choice, kept on this device.
      await page.getByRole('group', { name: 'Calendar view' }).getByRole('button', { name: 'List: each day in order' }).click();
      await expect(dayColumn(page, DAY1)).toBeVisible();
      await nothingChanged(page, server);
    });
  });

  test.describe('in the menus', () => {
    test.use({ trip: null, prefs: { layout: 'plan', menuOpen: [] } });

    /** No field to type in, no choice to make, nothing to tick: the menu is to read. */
    async function readOnly(sheet: Locator): Promise<void> {
      await expect(sheet.getByRole('textbox')).toHaveCount(0);
      await expect(sheet.getByRole('combobox')).toHaveCount(0);
      await expect(sheet.getByRole('checkbox')).toHaveCount(0);
      await expect(sheet.getByRole('spinbutton')).toHaveCount(0);
    }

    test("an event's menu reads what is set, opens its drawers, and offers no change", async ({ page }) => {
      const server = await openShared(page, 'viewer');
      await eventRow(page, NAME.tea).click();
      const sheet = panel(page, 'Event');
      await expect(sheet).toHaveAccessibleName(`Event ${NAME.tea}`);
      await expect(sheet.getByRole('heading', { name: NAME.tea })).toBeVisible();
      await expect(sheet.getByText('Tea ceremony', { exact: true })).toBeVisible();
      await expect(sheet.getByText('Activity', { exact: true })).toBeVisible();
      await expect(sheet.getByRole('button', { name: 'Duplicate' })).toHaveCount(0);
      await expect(sheet.getByRole('button', { name: 'Delete' })).toHaveCount(0);
      // Only what is set is offered: nothing to fill in.
      await expect(subFace(sheet, 'Backup')).toHaveCount(0);
      await expect(subFace(sheet, 'Notes')).toHaveCount(0);
      await expect(sheet.getByRole('button', { name: /nothing set/ })).toHaveCount(0);

      const when = await openSub(sheet, 'When');
      await expect(when).toContainText(dayName(DAY2));
      await expect(when).toContainText('15:00 to 16:00');
      const booking = await openSub(sheet, 'Booking');
      await expect(booking).toContainText('Needs booking');
      await expect(booking).toContainText('Book by');
      await expect(booking).toContainText('2 people');
      const cost = await openSub(sheet, 'Cost');
      await expect(cost).toContainText('¥4,500');
      await expect(cost).toContainText('Each person');
      const where = await openSub(sheet, 'Where');
      await expect(where).toContainText('12 Teahouse Lane');
      await expect(where).toContainText('Shoes off at the door.');
      await expect(where.getByRole('link', { name: 'tea.example' })).toHaveAttribute('href', 'https://tea.example/gion');
      await expect(where.getByRole('link', { name: /in Google Maps/ })).toBeVisible();
      await expect(where.getByRole('button', { name: /Move the pin|Remove/ })).toHaveCount(0);
      await expect(where.getByRole('combobox', { name: 'Place' })).toHaveCount(0);
      await readOnly(sheet);

      // Its place opens on its own, to read too.
      await where.getByRole('button', { name: /Open the place on its own/ }).click();
      const place = panel(page, 'Place');
      await expect(place).toHaveAccessibleName(`Place ${PLACE.gion.name}`);
      await expect(place).toContainText('12 Teahouse Lane');
      await expect(place.getByRole('button', { name: 'Delete place' })).toHaveCount(0);
      await expect(place.getByRole('link', { name: /Open in Google Maps/ })).toBeVisible();
      await expect(place.getByRole('button', { name: /Move the pin|Remove from the map/ })).toHaveCount(0);
      await readOnly(place);
      await nothingChanged(page, server);
    });

    test("a backup's menu and its event's go to each other, and offer no swap", async ({ page }) => {
      const server = await openShared(page, 'viewer');
      await eventRow(page, NAME.nishiki).click();
      const sheet = panel(page, 'Event');
      const backup = await openSub(sheet, 'Backup');
      await expect(backup.getByRole('button', { name: /Use .* instead|Add a backup|Add another backup/ })).toHaveCount(0);
      await expect(backup.getByRole('combobox')).toHaveCount(0);
      await backup.getByRole('button', { name: `Backup: ${NAME.udon}` }).click();
      await expect(sheet).toHaveAccessibleName(`Event ${NAME.udon}`);
      const forMain = await openSub(sheet, 'Backup');
      await expect(forMain.getByRole('button', { name: /Use this one|Make it its own event/ })).toHaveCount(0);
      await forMain.getByRole('button', { name: NAME.nishiki }).click();
      await expect(sheet).toHaveAccessibleName(`Event ${NAME.nishiki}`);
      await readOnly(sheet);
      await nothingChanged(page, server);
    });

    test("a day's menu, a stay's and a stretch's transport read, with nothing to add or remove", async ({ page }) => {
      const server = await openShared(page, 'viewer');
      await page.getByRole('button', { name: 'About Mon 7' }).click();
      const day = panel(page, 'Day');
      await expect(day).toContainText('Arrival');
      await expect(day).toContainText('Pick up rail passes at the station.');
      await expect(day.getByRole('button', { name: 'Show on map' })).toBeVisible();
      await readOnly(day);
      // The notes in the plan open the same menu.
      await dayColumn(page, DAY1).getByRole('button', { name: 'Day notes. Open to read' }).click();
      await expect(day).toBeVisible();

      await page.getByRole('button', { name: new RegExp(`^Stay: ${STAY.lantern.name}`) }).click();
      const stay = panel(page, 'Stay');
      await expect(stay).toHaveAccessibleName(`Stay ${STAY.lantern.name}`);
      await expect(stay).toContainText('¥12,000');
      await expect(stay).toContainText(PLACE.lantern.name);
      await expect(stay.getByRole('button', { name: 'Delete stay' })).toHaveCount(0);
      await readOnly(stay);

      await bareRow(dayColumn(page, DAY1), NAME.nijo).click();
      const transport = panel(page, 'Transport');
      await expect(transport).toBeVisible();
      await expect(transport.getByRole('link', { name: 'Open in Google Maps' })).toBeVisible();
      await expect(transport.getByRole('radiogroup', { name: 'How to get there' })).toHaveCount(0);
      await expect(transport.getByRole('button', { name: /Remove|Back to suggested|Use this route/ })).toHaveCount(0);
      await readOnly(transport);

      // The last day has no stay: none to add.
      await page.getByRole('button', { name: 'Later days' }).click();
      await page.getByRole('button', { name: 'About Thu 10' }).click();
      await expect(panel(page, 'Day')).toContainText('No stay for this night.');
      await expect(page.getByRole('button', { name: 'Add a stay' })).toHaveCount(0);
      await nothingChanged(page, server);
    });

    test('trip settings read the trip, parts and categories; the device ones still change', async ({ page }) => {
      const server = await openShared(page, 'viewer');
      await page.getByRole('button', { name: 'Trip settings' }).click();
      const settings = panel(page, 'Settings');
      await expect(settings).toContainText(SHARED);
      await expect(settings).toContainText('Asia/Tokyo');
      await expect(settings).toContainText(dayName(DAY1));
      // The one field left is this device's own key.
      await expect(settings.getByRole('textbox')).toHaveAccessibleName(/^NAVITIME key/);
      await expect(settings.getByRole('button', { name: /Add a part|Add a category/ })).toHaveCount(0);
      await expect(settings.getByRole('switch')).toHaveCount(0);
      await expect(settings.getByRole('list', { name: 'Parts, in start order' })).toContainText('Morning');
      await expect(settings.getByRole('list', { name: 'Categories' })).toContainText('Meal');
      await expect(settings.getByRole('button', { name: /^Remove / })).toHaveCount(0);
      await expect(settings.getByRole('button', { name: 'Save a copy as a file' })).toBeVisible();
      // This device's own choices are not the trip's.
      await settings.getByRole('button', { name: '12-hour', exact: true }).click();
      await expect(eventRow(page, NAME.nijo)).toHaveAccessibleName(/at 2:00\s?PM/i);
      await nothingChanged(page, server);
    });
  });

  test.describe('on the map', () => {
    test.use({ trip: null, prefs: { layout: 'split', mapScope: 'day' } });

    const menu = (page: Page) => page.getByRole('menu');
    const items = (page: Page) => menu(page).getByRole('menuitem');

    test('a right-click offers only what changes nothing, and a pin opens its menu to read', async ({ page }) => {
      const server = await openShared(page, 'viewer');
      await expect(mapCanvas(page)).toBeVisible();
      const at = await bareMapPoint(page);
      await page.mouse.click(at.x, at.y, { button: 'right' });
      await expect(menu(page)).toBeVisible();
      // Under its heading, the spot, which copies.
      await expect(items(page)).toHaveText([/Copy$/, 'Search near here', 'Fit the day on the map', 'Open in Google Maps']);
      await page.keyboard.press('Escape');
      await expect(menu(page)).toHaveCount(0);

      const nijo = pin(page, `Stop 2: ${NAME.nijo}`);
      await nijo.click({ button: 'right' });
      await expect(menu(page)).toBeVisible();
      await expect(items(page)).toHaveText(['Open event', 'Transport to here', 'Open in Google Maps']);
      await page.keyboard.press('Escape');

      // Pressed, a pin opens its block's menu beside the map.
      await nijo.click();
      await expect(panel(page, 'Event')).toHaveAccessibleName(`Event ${NAME.nijo}`);
      await expect(eventRow(page, NAME.nijo)).toHaveAttribute('aria-pressed', 'true');
      await nothingChanged(page, server);
    });

    test('the search finds a place to look at and adds nothing; a place the trip has opens', async ({ page }) => {
      const server = await openShared(page, 'viewer');
      // After the stand-in server, whose answers to any "/api/" would otherwise come first.
      await stubMapSearch(page, (q) =>
        q.toLowerCase().startsWith('tea') ? [{ name: 'Teapot Alley', lat: 35.0021, lng: 135.7712 }] : q.toLowerCase().startsWith('gion') ? [{ name: PLACE.gion.name, lat: PLACE.gion.lat!, lng: PLACE.gion.lng! }] : [],
      );
      const box = page.getByRole('combobox', { name: /search places/i });
      await box.fill('Teapot');
      const hit = page.getByRole('option', { name: /Teapot Alley/ });
      await expect(hit).toBeVisible();
      await expect(page.getByRole('option', { name: /without a position/ })).toHaveCount(0);
      await hit.click();
      // A pin to look at, and no place added or opened.
      await expect(pin(page, /Teapot Alley/)).toBeVisible();
      await expect(panel(page, 'Place')).toHaveCount(0);
      // A click on the map lets it go.
      const at = await bareMapPoint(page);
      await page.mouse.click(at.x, at.y);
      await expect(pin(page, /Teapot Alley/)).toHaveCount(0);

      // A place already in the trip, found again, opens.
      await box.fill('Gion');
      await page.getByRole('option', { name: new RegExp(`^${PLACE.gion.name}`) }).click();
      await expect(panel(page, 'Place')).toHaveAccessibleName(`Place ${PLACE.gion.name}`);
      await nothingChanged(page, server);
    });

    test('a place with no day is not carried from its pin onto the plan', async ({ page }) => {
      const server = await openShared(page, 'viewer');
      await page.getByRole('button', { name: 'Trip', exact: true }).click();
      const path = pin(page, `Not placed yet: ${PLACE.path.name}`);
      await expect(path).toBeVisible();
      await expect(path).not.toHaveAttribute('data-carry', '');
      const p = (await path.boundingBox())!;
      const to = (await dayColumn(page, DAY1).boundingBox())!;
      await page.mouse.move(p.x + p.width / 2, p.y + p.height / 2);
      await page.mouse.down();
      await page.mouse.move(to.x + to.width / 2, to.y + 150, { steps: 8 });
      await expect(page.locator('html')).not.toHaveClass(/\bis-dragging\b/);
      await page.mouse.up();
      await expect(page.getByRole('button', { name: PLACE.path.name, exact: true })).toBeVisible();
      await nothingChanged(page, server);
    });
  });
});

test.describe('an editor', () => {
  test.use({ trip: null, prefs: { layout: 'plan' } });

  test('changes the plan, which goes to the server, and reads the trip\'s name, dates and zone', async ({ page }) => {
    const server = await openShared(page, 'editor');
    await expect(page.getByRole('button', { name: 'Add event' })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Add to this day' }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Edit Mon 7' })).toBeVisible();

    const nijo = eventRow(page, NAME.nijo);
    await nijo.click();
    const sheet = panel(page, 'Event');
    await expect(sheet.getByRole('button', { name: 'Delete' })).toBeVisible();
    await sheet.getByRole('button', { name: 'Delete' }).click();
    await expect(nijo).toHaveCount(0);
    await expect.poll(() => sentOps(server).length).toBe(1);

    await page.getByRole('button', { name: 'Trip settings' }).click();
    const settings = panel(page, 'Settings');
    // The trip's own fields are its owner's: read here, with a line saying so.
    await expect(settings.getByRole('textbox', { name: 'Name', exact: true })).toHaveCount(0);
    await expect(settings.getByLabel('First day')).toHaveCount(0);
    await expect(settings.getByLabel('Time zone')).toHaveCount(0);
    await expect(settings).toContainText(SHARED);
    await expect(settings.getByText("Only the trip's owner can change its name, dates and time zone.")).toBeVisible();
    // Parts of the day and categories are the plan's, and change.
    await expect(settings.getByRole('button', { name: 'Add a part' })).toBeVisible();
    await settings.getByRole('button', { name: 'Add a category' }).click();
    await expect.poll(() => sentOps(server).length).toBe(2);
    await expect(settings.getByRole('textbox', { name: 'Name of category 3' })).toBeFocused();
    expect(await refusals(page)).toEqual([]);
  });
});

test.describe('the owner', () => {
  test.use({ trip: null, prefs: { layout: 'plan' } });

  test("changes the trip's name", async ({ page }) => {
    const server = await openShared(page, 'owner');
    await page.getByRole('button', { name: 'Trip settings' }).click();
    const name = panel(page, 'Settings').getByRole('textbox', { name: 'Name', exact: true });
    await name.fill('Kyoto in spring');
    await expect.poll(() => sentOps(server).length).toBeGreaterThan(0);
    await expect(page.getByText("Only the trip's owner can change", { exact: false })).toHaveCount(0);
    expect(await refusals(page)).toEqual([]);
  });
});

test.describe('a viewer, the last day', () => {
  test.use({ trip: null, prefs: { layout: 'plan', daysShown: 1 } });

  test('the way out of the last day, with nothing saved, is not offered to be added', async ({ page }) => {
    const server = await openShared(page, 'viewer');
    for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Later days' }).click();
    await expect(firstShown(page)).toHaveAttribute('data-drop-day', DAY4);
    await page.getByRole('button', { name: 'About Thu 10' }).click();
    const day = panel(page, 'Day');
    await expect(day).toContainText(`Leaving ${PLACE.station.name}`);
    await expect(day).toContainText('Nothing saved');
    await expect(day.getByRole('button', { name: /Add how you/ })).toHaveCount(0);
    await nothingChanged(page, server);
  });
});

test.describe('a viewer on a phone', () => {
  test.use({ trip: null, viewport: { width: 375, height: 812 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });

  test("an event's menu, every drawer open, keeps long words within the screen", async ({ page }) => {
    const state = sharedTrip();
    state.events[EVENT.nijo.id] = {
      ...state.events[EVENT.nijo.id]!,
      booking: { status: 'booked', dueAt: null, ref: 'NIJO-2025-0407-XK93-LONGREFERENCE', party: 4, note: 'Pay at the gate, cash only' },
      url: 'https://castle.example/en/a-very-long-path/to-the-tickets-page?with=a&long=query',
      notes: 'Tickets at the east gate. The palace closes its doors half an hour before the gardens do.',
    };
    const server = await openShared(page, 'viewer', state);
    await eventRow(page, NAME.nijo).click();
    const sheet = panel(page, 'Event');
    await expect(sheet).toHaveAccessibleName(`Event ${NAME.nijo}`);
    for (const label of ['When', 'Where', 'Booking', 'Notes']) await openSub(sheet, label);
    await expect(subFields(sheet, 'Booking')).toContainText('NIJO-2025-0407-XK93-LONGREFERENCE');
    await expect(subFields(sheet, 'Notes').getByRole('link', { name: 'castle.example' })).toBeVisible();
    await openSub(sheet, 'Cost');
    const out = await sheet.evaluate((root) => {
      const vw = document.documentElement.clientWidth;
      const wide: string[] = [];
      if (document.documentElement.scrollWidth > vw) wide.push(`the page is ${document.documentElement.scrollWidth}px wide`);
      for (const el of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0 || el.closest('.sr-only')) continue;
        if (r.left < -0.5 || r.right > vw + 0.5) wide.push(`<${el.tagName.toLowerCase()}> "${(el.textContent ?? '').trim().slice(0, 40)}" spans ${Math.round(r.left)} to ${Math.round(r.right)}`);
      }
      return wide;
    });
    expect(out).toEqual([]);
    await nothingChanged(page, server);
  });
});
