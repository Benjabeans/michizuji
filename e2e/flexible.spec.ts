import type { Locator, Page } from '@playwright/test';
import type { TripEvent, TripFile } from '@shared';
import { DAY1, DAY2, DAY3, EVENT, NAME, PLACE, TITLE, tripFile } from './fixture.ts';
import {
  bringToMiddle,
  calmBand,
  dayColumn,
  dayName,
  drag,
  eventRow,
  openMenu,
  openPlanner,
  openSub,
  panel,
  part,
  rowTitles,
  savedTrip,
  scrollToTime,
  startAdding,
  stubMapSearch,
  subFace,
  toast,
} from './helpers.ts';
import { expect, test } from './test.ts';
import { hm } from './transit-stub.ts';

/**
 * A flexible time: a start that is a guide, not an appointment (`flexible: true` on an event).
 * In the list such an event goes wherever it is put, like one with no time, and keeps its time
 * where the clock still agrees with its new place; where it no longer does, it lets the time go,
 * keeps how long it takes, and a message offers it back. A fixed time keeps the event in the
 * order of the clock, as before. A time picked on the timeline for something that had none is
 * a flexible one. The event menu's When section says which it is, with a "Flexible" box.
 */

test.use({ prefs: { layout: 'plan' } });

const h = (hours: number, minutes = 0) => hours * 60 + minutes;

const GARDEN = 'Garden walk';
const BREAK = 'Tea break';
const ICE = 'Ice cream';
const GUIDE = 'The time is a guide. The event can be put anywhere in the list, and lets the time go where it no longer fits.';
const FIXED = 'The time is fixed. The event stays in the order of the clock.';

/**
 * The fixture's trip, and on Wednesday morning, after the hike at half past seven, a garden
 * walk from ten to eleven whose time is flexible and a tea break with no time; on Monday
 * afternoon, after the castle, an ice cream at a fixed quarter past four.
 */
function trip(): TripFile {
  const file = tripFile();
  const add = (ev: TripEvent) => {
    file.state.events[ev.id] = ev;
  };
  const plain = { ...EVENT.souvenirs, categoryId: null };
  add({ ...plain, id: 'ev-garden', date: DAY3, pos: 'f', title: GARDEN, partId: 'morning', start: h(10), end: h(11), flexible: true });
  add({ ...plain, id: 'ev-break', date: DAY3, pos: 'g', title: BREAK, partId: 'morning' });
  add({ ...plain, id: 'ev-ice', date: DAY1, pos: 'p', title: ICE, start: h(16, 15), end: h(16, 45) });
  return file;
}
test.use({ trip: trip() });

type Saved = Pick<TripEvent, 'date' | 'start' | 'end' | 'estMin' | 'partId' | 'flexible'>;

/** An event as saved: its day, times, part and whether its time is flexible (undefined when fixed). */
async function saved(page: Page, id: string): Promise<Saved | undefined> {
  const ev = (await savedTrip(page))?.events[id];
  return ev && { date: ev.date, start: ev.start, end: ev.end, estMin: ev.estMin, partId: ev.partId, flexible: ev.flexible };
}

const undo = (page: Page) => page.getByRole('button', { name: 'Undo', exact: true }).and(page.locator('header *'));
const redo = (page: Page) => page.getByRole('button', { name: 'Redo', exact: true });
const flexibleBox = (scope: Locator) => scope.getByRole('checkbox', { name: 'Flexible' });

test.describe('in the list', () => {
  test.beforeEach(async ({ page }) => {
    await openPlanner(page);
  });

  const morning = (page: Page) => part(dayColumn(page, DAY3), 'Morning');

  test('a flexible event dragged past an event with no time keeps its time', async ({ page }) => {
    await expect(rowTitles(morning(page))).toHaveText([TITLE.inari, GARDEN, BREAK]);
    const garden = eventRow(morning(page), GARDEN);
    await expect(garden).toHaveAccessibleName(/^Garden walk, around 10:00$/);
    await expect(garden).toHaveAttribute('data-flexible', 'true');

    await drag(page, garden, eventRow(morning(page), BREAK), 'bottom');
    await expect(rowTitles(morning(page))).toHaveText([TITLE.inari, BREAK, GARDEN]);
    await expect(garden).toHaveAccessibleName(/^Garden walk, around 10:00$/);
    await expect.poll(() => saved(page, 'ev-garden')).toMatchObject({ start: h(10), end: h(11), flexible: true });
    await expect(toast(page, `${GARDEN} has no set time now`)).toHaveCount(0);
  });

  test('dragged above an earlier timed event, a flexible event lets its time go and keeps its length; Undo in the message puts the time back', async ({ page }) => {
    const garden = eventRow(morning(page), GARDEN);
    await drag(page, garden, eventRow(morning(page), NAME.inari), 'top');

    await expect(rowTitles(morning(page))).toHaveText([GARDEN, TITLE.inari, BREAK]);
    await expect(garden).toHaveAccessibleName(/^Garden walk$/);
    await expect(garden).not.toHaveAttribute('data-flexible');
    await expect(garden).toHaveAccessibleDescription(/^about 1 h\b/);
    await expect.poll(() => saved(page, 'ev-garden')).toEqual({ date: DAY3, start: null, end: null, estMin: 60, partId: 'morning', flexible: undefined });
    const message = toast(page, `${GARDEN} has no set time now`);
    await expect(message).toBeVisible();

    await message.getByRole('button', { name: 'Undo' }).click();
    await expect(rowTitles(morning(page))).toHaveText([TITLE.inari, GARDEN, BREAK]);
    await expect(garden).toHaveAccessibleName(/^Garden walk, around 10:00$/);
    await expect.poll(() => saved(page, 'ev-garden')).toMatchObject({ start: h(10), end: h(11), flexible: true });
  });

  test('dropped in another part of the day, a flexible event lets its time go and takes that part; Undo in the message puts it back', async ({ page }) => {
    const afternoon = part(dayColumn(page, DAY3), 'Afternoon');
    await drag(page, eventRow(morning(page), GARDEN), eventRow(afternoon, NAME.bamboo), 'bottom');

    await expect(rowTitles(afternoon)).toHaveText([TITLE.bamboo, GARDEN]);
    await expect(rowTitles(morning(page))).toHaveText([TITLE.inari, BREAK]);
    await expect(eventRow(afternoon, GARDEN)).toHaveAccessibleName(/^Garden walk$/);
    await expect.poll(() => saved(page, 'ev-garden')).toEqual({ date: DAY3, start: null, end: null, estMin: 60, partId: 'afternoon', flexible: undefined });
    const message = toast(page, `${GARDEN} has no set time now`);
    await message.getByRole('button', { name: 'Undo' }).click();
    await expect(rowTitles(morning(page))).toHaveText([TITLE.inari, GARDEN, BREAK]);
    await expect(rowTitles(afternoon)).toHaveText([TITLE.bamboo]);
    await expect.poll(() => saved(page, 'ev-garden')).toMatchObject({ start: h(10), end: h(11), flexible: true });
  });

  test('Alt and the up and down arrows move a flexible event the same way', async ({ page }) => {
    const garden = eventRow(morning(page), GARDEN);
    await garden.focus();
    // Past the tea break: the clock still agrees.
    await page.keyboard.press('Alt+ArrowDown');
    await expect(rowTitles(morning(page))).toHaveText([TITLE.inari, BREAK, GARDEN]);
    await expect(garden).toHaveAccessibleName(/, around 10:00$/);
    await expect(garden).toBeFocused();
    await page.keyboard.press('Alt+ArrowUp');
    await expect(rowTitles(morning(page))).toHaveText([TITLE.inari, GARDEN, BREAK]);
    await expect(garden).toHaveAccessibleName(/, around 10:00$/);
    await expect(toast(page, `${GARDEN} has no set time now`)).toHaveCount(0);

    // Above the hike at half past seven: it does not.
    await page.keyboard.press('Alt+ArrowUp');
    await expect(rowTitles(morning(page))).toHaveText([GARDEN, TITLE.inari, BREAK]);
    await expect(garden).toHaveAccessibleName(/^Garden walk$/);
    await expect.poll(() => saved(page, 'ev-garden')).toMatchObject({ start: null, end: null, estMin: 60, flexible: undefined });
    await toast(page, `${GARDEN} has no set time now`).getByRole('button', { name: 'Undo' }).click();
    await expect(garden).toHaveAccessibleName(/, around 10:00$/);
    await expect(rowTitles(morning(page))).toHaveText([TITLE.inari, GARDEN, BREAK]);
    await expect.poll(() => saved(page, 'ev-garden')).toMatchObject({ start: h(10), end: h(11), flexible: true });
  });

  test('a fixed event still keeps to the clock in its part, and stays in its part with a message saying why', async ({ page }) => {
    const day1 = dayColumn(page, DAY1);
    const afternoon = part(day1, 'Afternoon');
    await expect(rowTitles(afternoon)).toHaveText([TITLE.nijo, ICE]);
    // Below the ice cream at a quarter past four: the castle at two goes back above it.
    await drag(page, eventRow(afternoon, NAME.nijo), eventRow(afternoon, ICE), 'bottom');
    await expect(rowTitles(afternoon)).toHaveText([TITLE.nijo, ICE]);
    await expect(eventRow(afternoon, NAME.nijo)).toHaveAccessibleName(/, at 14:00,/);

    await drag(page, eventRow(afternoon, NAME.nijo), eventRow(part(day1, 'Evening'), NAME.pontocho), 'bottom');
    await expect(toast(page, 'That event is fixed at 14:00. Change its time, or make it flexible, to move it to another part of the day.')).toBeVisible();
    await expect(rowTitles(afternoon)).toHaveText([TITLE.nijo, ICE]);
    await expect(rowTitles(part(day1, 'Evening'))).toHaveText([TITLE.pontocho]);
    await expect.poll(() => saved(page, EVENT.nijo.id)).toMatchObject({ start: h(14), end: h(16), flexible: undefined });

    // Nor do Alt and the up arrow take the ice cream above the castle.
    await eventRow(afternoon, ICE).focus();
    await page.keyboard.press('Alt+ArrowUp');
    await expect(rowTitles(afternoon)).toHaveText([TITLE.nijo, ICE]);
    await expect(toast(page, `${ICE} has no set time now`)).toHaveCount(0);
  });

  test('with Flexible unticked, an event keeps to the clock like any fixed one', async ({ page }) => {
    const sheet = await openMenu(page, GARDEN, dayColumn(page, DAY3));
    const when = await openSub(sheet, 'When');
    const box = flexibleBox(when);
    await expect(box).toBeChecked();
    await box.uncheck();
    await expect(box).toHaveAccessibleDescription(FIXED);
    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(sheet).toHaveCount(0);
    const garden = eventRow(morning(page), GARDEN);
    await expect(garden).toHaveAccessibleName(/^Garden walk, at 10:00$/);
    await expect(garden).not.toHaveAttribute('data-flexible');

    await drag(page, garden, eventRow(part(dayColumn(page, DAY3), 'Afternoon'), NAME.bamboo), 'bottom');
    await expect(toast(page, 'That event is fixed at 10:00. Change its time, or make it flexible, to move it to another part of the day.')).toBeVisible();
    await expect(rowTitles(morning(page))).toHaveText([TITLE.inari, GARDEN, BREAK]);
    await expect.poll(() => saved(page, 'ev-garden')).toEqual({ date: DAY3, start: h(10), end: h(11), estMin: null, partId: 'morning', flexible: undefined });
  });
});

test.describe('the Flexible box', () => {
  test.beforeEach(async ({ page }) => {
    await openPlanner(page);
  });

  test('says whether a time is fixed or a guide, saves it both ways, and Undo and Redo take it back and forth', async ({ page }) => {
    const nijo = eventRow(dayColumn(page, DAY1), NAME.nijo);
    const sheet = await openMenu(page, NAME.nijo, dayColumn(page, DAY1));
    const when = await openSub(sheet, 'When');
    const box = flexibleBox(when);
    await expect(box).not.toBeChecked();
    await expect(box).toHaveAccessibleDescription(FIXED);

    await box.check();
    await expect(box).toHaveAccessibleDescription(GUIDE);
    await expect.poll(() => saved(page, EVENT.nijo.id)).toMatchObject({ start: h(14), flexible: true });
    await expect(nijo).toHaveAccessibleName(/, around 14:00,/);
    await expect(nijo).toHaveAttribute('data-flexible', 'true');
    await expect(subFace(sheet, 'When')).toContainText('around 14:00');

    await box.uncheck();
    await expect(box).toHaveAccessibleDescription(FIXED);
    await expect.poll(() => saved(page, EVENT.nijo.id)).toMatchObject({ start: h(14), flexible: undefined });
    await expect(nijo).toHaveAccessibleName(/, at 14:00,/);
    await expect(subFace(sheet, 'When')).not.toContainText('around');

    await undo(page).click();
    await expect(box).toBeChecked();
    await expect.poll(() => saved(page, EVENT.nijo.id)).toMatchObject({ flexible: true });
    await undo(page).click();
    await expect(box).not.toBeChecked();
    await expect.poll(() => saved(page, EVENT.nijo.id)).toMatchObject({ flexible: undefined });
    await expect(undo(page)).toBeDisabled();
    await redo(page).click();
    await expect(box).toBeChecked();
    await expect(nijo).toHaveAccessibleName(/, around 14:00,/);
    await expect.poll(() => saved(page, EVENT.nijo.id)).toMatchObject({ flexible: true });
  });

  test('is not there for an event with no clock time', async ({ page }) => {
    const sheet = await openMenu(page, NAME.pontocho, dayColumn(page, DAY1));
    const when = await openSub(sheet, 'When');
    await expect(when.getByText('No set time, some time in the')).toBeVisible();
    await expect(flexibleBox(when)).toHaveCount(0);
  });
});

test.describe('a first time given by typing', () => {
  test.beforeEach(async ({ page }) => {
    await stubMapSearch(page);
    await openPlanner(page);
  });

  const morning = (page: Page) => part(dayColumn(page, DAY3), 'Morning');
  /** Types a start into the When of an event's menu. */
  async function typeStart(page: Page, name: string, time: string): Promise<Locator> {
    const when = await openSub(await openMenu(page, name), 'When');
    const start = when.getByRole('textbox', { name: 'Start', exact: true });
    await start.fill(time);
    await start.press('Enter');
    return when;
  }

  test('"9:30 Coffee" in the add box makes a block around half past nine, and unticking Flexible fixes its time', async ({ page }) => {
    const field = await startAdding(dayColumn(page, DAY3));
    await field.fill('9:30 Coffee');
    await field.press('Enter');
    const coffee = eventRow(morning(page), 'Coffee');
    await expect(coffee).toHaveAccessibleName(/^Coffee, around 09:30$/);
    await expect(coffee).toHaveAttribute('data-flexible', 'true');
    const id = (await coffee.getAttribute('data-event-id'))!;
    await expect.poll(() => saved(page, id)).toMatchObject({ date: DAY3, start: h(9, 30), end: null, flexible: true });

    const sheet = await openMenu(page, 'Coffee');
    const box = flexibleBox(await openSub(sheet, 'When'));
    await expect(box).toBeChecked();
    await expect(box).toHaveAccessibleDescription(GUIDE);
    await box.uncheck();
    await expect(coffee).toHaveAccessibleName(/^Coffee, at 09:30$/);
    await expect(coffee).not.toHaveAttribute('data-flexible');
    await expect.poll(() => saved(page, id)).toMatchObject({ start: h(9, 30), flexible: undefined });
  });

  test('a time typed into When for an event that had none is a flexible one, and stays flexible when typed again', async ({ page }) => {
    const tea = eventRow(morning(page), BREAK);
    await expect(tea).toHaveAccessibleName(/^Tea break$/);
    const when = await typeStart(page, BREAK, '9:35');
    await expect(tea).toHaveAccessibleName(/^Tea break, around 09:35$/);
    await expect(tea).toHaveAttribute('data-flexible', 'true');
    await expect(flexibleBox(when)).toBeChecked();
    await expect.poll(() => saved(page, 'ev-break')).toMatchObject({ start: h(9, 35), end: null, flexible: true });

    const start = when.getByRole('textbox', { name: 'Start', exact: true });
    await start.fill('9:50');
    await start.press('Enter');
    await expect(tea).toHaveAccessibleName(/^Tea break, around 09:50$/);
    await expect(flexibleBox(when)).toBeChecked();
    await expect.poll(() => saved(page, 'ev-break')).toMatchObject({ start: h(9, 50), flexible: true });
  });

  test('a new time typed for an event that had one keeps it as it was: fixed stays fixed, flexible stays flexible', async ({ page }) => {
    // The castle's 14:00 is fixed.
    let when = await typeStart(page, NAME.nijo, '13:30');
    const nijo = eventRow(dayColumn(page, DAY1), NAME.nijo);
    await expect(nijo).toHaveAccessibleName(/, at 13:30,/);
    await expect(nijo).not.toHaveAttribute('data-flexible');
    await expect(flexibleBox(when)).not.toBeChecked();
    await expect.poll(() => saved(page, EVENT.nijo.id)).toMatchObject({ start: h(13, 30), end: h(15, 30), flexible: undefined });

    // The garden walk's 10:00 is a guide.
    when = await typeStart(page, GARDEN, '10:30');
    const garden = eventRow(morning(page), GARDEN);
    await expect(garden).toHaveAccessibleName(/^Garden walk, around 10:30$/);
    await expect(flexibleBox(when)).toBeChecked();
    await expect.poll(() => saved(page, 'ev-garden')).toMatchObject({ start: h(10, 30), end: h(11, 30), flexible: true });
  });
});

test.describe('on the timeline', () => {
  test.use({ prefs: { layout: 'plan', calView: 'time' } });

  const grid = (page: Page, date: string) => page.getByRole('group', { name: dayName(date), exact: true }).and(page.locator('[data-drop-time]'));
  const dropTime = (page: Page) => page.locator('.drop-line .drop-time');

  /** Drags `source` by its middle onto a day's grid until the drop line says `minutes`, and lets go. */
  async function dragToTime(page: Page, source: Locator, date: string, minutes: number): Promise<void> {
    // A block on the grid is brought to the middle of the grid in view first, clear of the pinned
    // rows; one in the pinned "Any time" row, or in the tray, stays where it is.
    const inPlan = await source.evaluate((el) => !!el.closest('[data-drag-scroll] .tg-col'));
    if (inPlan) {
      const at = (await source.boundingBox())!;
      await bringToMiddle(page, at.y + at.height / 2);
    }
    const box = (await source.boundingBox())!;
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 3, from.y + 3);
    await page.mouse.move(from.x + 12, from.y + 12, { steps: 3 });
    await expect(page.locator('html')).toHaveClass(/\bis-dragging\b/);
    const grabbedAt = box.height / 2;
    const col = grid(page, date);
    await expect(async () => {
      let target = (await col.boundingBox())!;
      const top = Number(await col.getAttribute('data-from'));
      const band = await calmBand(page);
      let y = target.y + (minutes - top) + grabbedAt;
      if (y < band.top || y > band.bottom) {
        await scrollToTime(page, minutes);
        target = (await col.boundingBox())!;
        y = target.y + (minutes - top) + grabbedAt;
      }
      await page.mouse.move(target.x + target.width / 2, y, { steps: 4 });
      await expect(dropTime(page)).toHaveText(hm(minutes), { timeout: 500 });
    }).toPass({ timeout: 10_000 });
    await page.mouse.up();
    await expect(page.locator('html')).not.toHaveClass(/\bis-dragging\b/);
  }

  test.beforeEach(async ({ page }) => {
    await openPlanner(page);
  });

  test('pressing the slot on empty grid adds a block around that time, with half an hour as its rough length', async ({ page }) => {
    const day1 = grid(page, DAY1);
    await scrollToTime(page, h(8));
    const box = (await day1.boundingBox())!;
    const from = Number(await day1.getAttribute('data-from'));
    await page.mouse.move(box.x + box.width / 2, box.y + h(8, 40) - from);
    await day1.getByRole('button', { name: 'Add an event at 08:30' }).click();

    const sheet = panel(page, 'Event');
    await expect(sheet).toBeVisible();
    const added = day1.locator('.cal-block[aria-pressed="true"]');
    await expect(added).toHaveAccessibleName(/, around 08:30$/);
    await expect(added).toHaveAttribute('data-flexible', 'true');
    await expect(added).not.toHaveAttribute('data-open-end');
    // A dashed top on the grid.
    await expect(added).toHaveCSS('border-top-style', 'dashed');
    await expect(subFace(sheet, 'When')).toContainText('around 08:30');
    await expect(subFace(sheet, 'When')).toContainText('about 30 min');
    const id = (await added.getAttribute('data-event-id'))!;
    await expect.poll(() => saved(page, id)).toMatchObject({ date: DAY1, start: h(8, 30), end: null, estMin: 30, flexible: true });
    await expect(flexibleBox(await openSub(sheet, 'When'))).toBeChecked();
  });

  test('an event with no time dragged onto a time takes it as a flexible one; one with a fixed time keeps it fixed', async ({ page }) => {
    await dragToTime(page, eventRow(grid(page, DAY2), NAME.kiyomizu), DAY2, h(9, 30));
    const temple = eventRow(grid(page, DAY2), NAME.kiyomizu);
    await expect(temple).toHaveAccessibleName(/, around 09:30,/);
    await expect(temple).toHaveAttribute('data-flexible', 'true');
    await expect.poll(() => saved(page, EVENT.kiyomizu.id)).toMatchObject({ start: h(9, 30), end: null, estMin: 90, flexible: true });

    await scrollToTime(page, h(15));
    await dragToTime(page, eventRow(grid(page, DAY1), NAME.nijo), DAY1, h(17));
    const nijo = eventRow(grid(page, DAY1), NAME.nijo);
    await expect(nijo).toHaveAccessibleName(/, at 17:00,/);
    await expect(nijo).not.toHaveAttribute('data-flexible');
    await expect.poll(() => saved(page, EVENT.nijo.id)).toMatchObject({ start: h(17), end: h(19), flexible: undefined });
    // And a flexible one stays flexible.
    await dragToTime(page, eventRow(grid(page, DAY3), GARDEN), DAY3, h(11, 30));
    await expect(eventRow(grid(page, DAY3), GARDEN)).toHaveAccessibleName(/, around 11:30$/);
    await expect.poll(() => saved(page, 'ev-garden')).toMatchObject({ start: h(11, 30), end: h(12, 30), flexible: true });
  });

  test('a place from the tray dropped at a time becomes a block around that time', async ({ page }) => {
    await dragToTime(page, page.getByRole('button', { name: PLACE.path.name, exact: true }), DAY2, h(9));
    const block = eventRow(grid(page, DAY2), PLACE.path.name);
    await expect(block).toHaveAccessibleName(new RegExp(`^${PLACE.path.name}, (Activity, )?around 09:00, stop \\d$`));
    await expect(block).toHaveAttribute('data-flexible', 'true');
    const id = (await block.getAttribute('data-event-id'))!;
    await expect.poll(() => saved(page, id)).toMatchObject({ date: DAY2, start: h(9), end: null, estMin: 30, flexible: true });
  });

  test('a flexible time is drawn lighter than a fixed one', async ({ page }) => {
    await scrollToTime(page, h(9));
    const fixed = eventRow(grid(page, DAY3), NAME.inari).locator('.cal-time');
    const flexible = eventRow(grid(page, DAY3), GARDEN).locator('.cal-time');
    const weight = (l: Locator) => l.evaluate((el) => Number(getComputedStyle(el).fontWeight));
    expect(await weight(flexible)).toBeLessThan(await weight(fixed));
    await expect(eventRow(grid(page, DAY3), GARDEN)).toHaveCSS('border-top-style', 'dashed');
    await expect(eventRow(grid(page, DAY3), NAME.inari)).not.toHaveCSS('border-top-style', 'dashed');
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, prefs: {} });

  test('the Flexible box can be reached in the menu and is a big enough target for a finger', async ({ page }) => {
    await openPlanner(page);
    const nijo = eventRow(dayColumn(page, DAY1), NAME.nijo);
    await nijo.tap();
    const sheet = panel(page, 'Event');
    await expect(sheet).toHaveAccessibleName(`Event ${NAME.nijo}`);
    await subFace(sheet, 'When').tap();
    const box = flexibleBox(sheet);
    await box.scrollIntoViewIfNeeded();
    await expect(box).toBeVisible();
    const row = box.locator('xpath=ancestor::label[1]');
    const target = (await row.boundingBox())!;
    expect(target.height).toBeGreaterThanOrEqual(44);
    // Inside the screen.
    expect(target.x).toBeGreaterThanOrEqual(0);
    expect(target.x + target.width).toBeLessThanOrEqual(390);
    await row.tap();
    await expect(box).toBeChecked();
    await expect.poll(() => saved(page, EVENT.nijo.id)).toMatchObject({ flexible: true });
  });
});
