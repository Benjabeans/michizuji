import { writeFile } from 'node:fs/promises';
import type { Locator, Page } from '@playwright/test';
import type { Transport, TripEvent, TripFile } from '@shared';
import { DAY1, DAY2, DAY3, DAY4, EVENT, NAME, PLACE, STAY, TITLE, TRIP_NAME, tripFile } from './fixture.ts';
import {
  backupRow,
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
  planScroller,
  rowOf,
  rowTitles,
  savedTrip,
  scrollToTime,
  stubMapSearch,
  toast,
  transportRow,
} from './helpers.ts';
import { expect, PREFS_KEY, test } from './test.ts';
import { SUBWAY, hm, stubTransit } from './transit-stub.ts';

/**
 * The timeline: the plan's second view, the same days drawn against the clock (docs/plan.md §8,
 * "The timeline"; web/src/plan/TimeGrid.tsx and timeline.ts). A column of hours at the left,
 * one column per day at a pixel to the minute from midnight to midnight (and on, when something
 * runs past it), and above the grid an "Any time" row for what has neither a clock time nor a
 * part of the day. The grid scrolls under the day headings and the "Any time" row, which stay
 * pinned at the top; it opens scrolled to the morning.
 *
 * Where a block stands is read from the page as drawn: its box's top, less the top of its day's
 * column, is its start in minutes after the grid's first hour (`data-from`, midnight), and its
 * height is its length. The plan alone shows three days at 1280 wide, Monday to Wednesday.
 */

test.use({ prefs: { layout: 'plan', calView: 'time' } });

const h = (hours: number, minutes = 0) => hours * 60 + minutes;

const LIST = 'List: each day in order';
const TIMELINE = 'Timeline: each day by the clock';
/** The List / Timeline switch in the plan's header. */
const viewSwitch = (page: Page) => page.getByRole('group', { name: 'Calendar view' });

/** A day's column of the grid: a group named by its day ("Mon, Apr 7") that takes drops at a time. */
const grid = (page: Page, date: string) => page.getByRole('group', { name: dayName(date), exact: true }).and(page.locator('[data-drop-time]'));
/** A day's cell in the "Any time" row above the grid. */
const anyTime = (page: Page, date: string) => page.getByRole('group', { name: `${dayName(date)}, any time`, exact: true });
/** Every day column of the grid on screen. */
const grids = (page: Page) => page.locator('.tg-col[data-drop-time]');
/** The label on the drop line while something is dragged over the grid. */
const dropTime = (page: Page) => page.locator('.drop-line .drop-time');

/** Where a block (or a transport) stands on its day's grid, as drawn. */
interface Placed {
  /** Minutes after midnight at its top, and minutes it covers. */
  start: number;
  length: number;
  /** Its share of the day's width: where it starts and how wide it is, 0 to 1. */
  left: number;
  width: number;
}

async function placed(target: Locator): Promise<Placed | null> {
  return target.evaluate((el) => {
    const item = el.closest('.tg-item');
    const col = el.closest('.tg-col');
    if (!(item instanceof HTMLElement) || !(col instanceof HTMLElement)) return null;
    const a = item.getBoundingClientRect();
    const c = col.getBoundingClientRect();
    const share = (n: number) => Math.round(n * 100) / 100;
    return {
      start: Math.round(Number(col.dataset.from) + a.top - c.top),
      length: Math.round(a.height),
      left: share((a.left - c.left) / c.width),
      width: share(a.width / c.width),
    };
  });
}

/** Presses the mouse on the middle of `source` and moves it far enough to start a drag. Returns how far down the source it was grabbed. */
async function pickUp(page: Page, source: Locator): Promise<number> {
  const box = (await source.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 3, y + 3);
  await page.mouse.move(x + 12, y + 12, { steps: 3 });
  await expect(page.locator('html')).toHaveClass(/\bis-dragging\b/);
  return box.height / 2;
}

/**
 * Moves what is being dragged over a day's grid until the drop line says `minutes`: the top
 * edge of what is dragged goes to that time. Where that is out of sight the plan is scrolled to
 * it first; the plan also scrolls while the pointer passes near its edges, so the aim is taken
 * again until the line says so.
 */
async function aimAt(page: Page, date: string, minutes: number, grabbedAt: number): Promise<void> {
  const col = grid(page, date);
  await expect(async () => {
    let box = (await col.boundingBox())!;
    const from = Number(await col.getAttribute('data-from'));
    const band = await calmBand(page);
    let y = box.y + (minutes - from) + grabbedAt;
    if (y < band.top || y > band.bottom) {
      await scrollToTime(page, minutes);
      box = (await col.boundingBox())!;
      y = box.y + (minutes - from) + grabbedAt;
    }
    await page.mouse.move(box.x + box.width / 2, y, { steps: 4 });
    await expect(dropTime(page)).toHaveText(hm(minutes), { timeout: 500 });
  }).toPass({ timeout: 10_000 });
}

async function letGo(page: Page): Promise<void> {
  await page.mouse.up();
  await expect(page.locator('html')).not.toHaveClass(/\bis-dragging\b/);
}

/** Drags `source` onto a day's grid and drops it at a time. */
async function dragToTime(page: Page, source: Locator, date: string, minutes: number): Promise<void> {
  const grabbedAt = await pickUp(page, source);
  await aimAt(page, date, minutes, grabbedAt);
  await letGo(page);
}

/** The time readout at the left of a block: its start, and its end in small type. */
const endOf = (block: Locator) => block.locator('.cal-time small');

test.describe('the switch', () => {
  // As a person finds it: nothing chosen yet.
  test.use({ prefs: { layout: 'plan' } });

  test('the plan opens as the list; Timeline shows the grid in its place, a reload keeps it, and List brings the list back with nothing in the trip changed', async ({ page }) => {
    await openPlanner(page);
    const list = viewSwitch(page).getByRole('button', { name: LIST });
    const timeline = viewSwitch(page).getByRole('button', { name: TIMELINE });
    await expect(list).toHaveAttribute('aria-pressed', 'true');
    await expect(timeline).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.tg')).toHaveCount(0);
    const day2 = dayColumn(page, DAY2);
    await expect(rowTitles(part(day2, 'Morning'))).toHaveText([TITLE.kiyomizu, TITLE.sannenzaka]);
    // The list's free-time rows.
    await expect(day2.getByText('2 h free')).toBeVisible();
    const before = await savedTrip(page);

    await timeline.click();
    await expect(timeline).toHaveAttribute('aria-pressed', 'true');
    await expect(list).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.tg')).toBeVisible();
    await expect(grids(page)).toHaveCount(3);
    await expect(eventRow(grid(page, DAY1), NAME.nijo)).toBeVisible();
    // The list's columns and their parts of the day are gone; free time is the empty grid.
    await expect(dayColumn(page, DAY2)).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Morning', exact: true })).toHaveCount(0);
    await expect(page.getByText(/ free$/)).toHaveCount(0);
    // The day headers and the stay bands stay above the days, clear of the column of hours.
    await expect(page.locator('[data-drop-day]')).toHaveCount(3);
    const band = (await page.getByRole('button', { name: new RegExp(`^Stay: ${STAY.lantern.name}`) }).boundingBox())!;
    const first = (await grid(page, DAY1).boundingBox())!;
    expect(band.x).toBeGreaterThanOrEqual(first.x);
    expect(band.x).toBeLessThan(first.x + 12);

    // Kept on this device.
    await expect.poll(async () => JSON.parse((await page.evaluate((key) => localStorage.getItem(key), PREFS_KEY)) ?? '{}').calView).toBe('time');
    await page.reload();
    await expect(viewSwitch(page).getByRole('button', { name: TIMELINE })).toHaveAttribute('aria-pressed', 'true');
    await expect(grids(page)).toHaveCount(3);

    await viewSwitch(page).getByRole('button', { name: LIST }).click();
    await expect(page.locator('.tg')).toHaveCount(0);
    await expect(rowTitles(part(dayColumn(page, DAY2), 'Morning'))).toHaveText([TITLE.kiyomizu, TITLE.sannenzaka]);
    await expect(dayColumn(page, DAY2).getByText('2 h free')).toBeVisible();
    // Looking is not an edit: nothing to undo, and the trip is as it was.
    await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
    expect(await savedTrip(page)).toEqual(before);
  });
});

test.describe('where a block stands', () => {
  /**
   * The fixture's blocks, and on the first day two short ones at nine: one with the morning to
   * itself, one with another block five minutes after it.
   */
  function trip(): TripFile {
    const file = tripFile();
    const add = (ev: TripEvent) => {
      file.state.events[ev.id] = ev;
    };
    const short = { ...EVENT.souvenirs, date: DAY1, categoryId: null, partId: null };
    add({ ...short, id: 'ev-coffee', pos: 'b', title: 'Coffee', start: h(8), end: h(8, 10) });
    add({ ...short, id: 'ev-tickets', pos: 'c', title: 'Buy tickets', start: h(9), end: h(9, 10) });
    add({ ...short, id: 'ev-locker', pos: 'd', title: 'Find a locker', start: h(9, 5), end: h(9, 15) });
    // A start and a rough length, and no end, on the second evening.
    add({ ...short, id: 'ev-market', date: DAY2, pos: 'x', title: 'Night market', start: h(18, 30), estMin: 75 });
    return file;
  }
  test.use({ trip: trip() });

  test.beforeEach(async ({ page }) => {
    await openPlanner(page);
  });

  test('a block with a start and an end stands at its start and is as tall as it is long', async ({ page }) => {
    // Every day shares one range: the whole day, midnight to midnight.
    await expect(grids(page)).toHaveCount(3);
    for (const col of await grids(page).all()) {
      await expect(col).toHaveAttribute('data-from', '0');
      await expect(col).toHaveAttribute('data-to', String(h(24)));
    }
    // (The castle at 14:00 has a test of its own below.)
    const inari = eventRow(grid(page, DAY3), NAME.inari);
    expect(await placed(inari)).toEqual({ start: h(7, 30), length: 120, left: 0, width: 1 });
    await expect(inari).toHaveAttribute('data-fit', 'full');
    await expect(inari).not.toHaveAttribute('data-loose');
    await expect(inari).not.toHaveAttribute('data-open-end');
    expect(await placed(eventRow(grid(page, DAY2), NAME.tea))).toEqual({ start: h(15), length: 60, left: 0, width: 1 });
    // Days line up: the same hour is at the same height in every column.
    const tops = await grids(page).evaluateAll((cols) => cols.map((c) => Math.round(c.getBoundingClientRect().top)));
    expect(new Set(tops).size).toBe(1);
  });

  test('a block that starts on its part\'s line keeps the whole width: the way there stands above it', async ({ page }) => {
    const nijo = eventRow(grid(page, DAY1), NAME.nijo);
    expect(await placed(nijo)).toEqual({ start: h(14), length: 120, left: 0, width: 1 });
    await expect(nijo).toHaveAttribute('data-fit', 'full');
    await expect(nijo).not.toHaveAttribute('data-loose');
    await expect(nijo).not.toHaveAttribute('data-open-end');
    const way = grid(page, DAY1).getByRole('button', { name: `3.3 km to ${NAME.nijo}` });
    const above = (await placed(way))!;
    expect(above.start + above.length).toBeLessThanOrEqual(h(14));
  });

  test('a short block keeps a line of words unless the next one follows closely', async ({ page }) => {
    const day1 = grid(page, DAY1);
    // Ten minutes with nothing after it for most of an hour: a whole line.
    const coffee = eventRow(day1, 'Coffee');
    expect(await placed(coffee)).toMatchObject({ start: h(8), length: 24 });
    await expect(coffee).toHaveAttribute('data-fit', 'line');
    await expect(coffee.locator('.cal-title')).toBeVisible();
    // Ten minutes with another block five minutes on: it keeps clear of that one.
    const tickets = eventRow(day1, 'Buy tickets');
    expect(await placed(tickets)).toMatchObject({ start: h(9), length: 16 });
    await expect(tickets).toHaveAttribute('data-fit', 'tiny');
    await expect(tickets.locator('.cal-title')).toBeVisible();
  });

  test('a block with a part of the day but no time is drawn hollow under that part\'s line, as tall as its rough length or one line', async ({ page }) => {
    // Dinner, in the evening: under the 17:00 line, after the afternoon's castle.
    const dinner = eventRow(grid(page, DAY1), NAME.pontocho);
    await expect(dinner).toHaveAttribute('data-loose', 'true');
    const at = (await placed(dinner))!;
    expect(at.start).toBe(h(17));
    expect(at.length).toBeGreaterThanOrEqual(24);
    expect(at.length).toBeLessThan(30);
    // Hollow: the card shows through, where a block fixed on the clock has its category's wash.
    const card = await page.evaluate(() => {
      const probe = document.createElement('div');
      probe.style.backgroundColor = 'var(--card)';
      document.body.append(probe);
      const colour = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return colour;
    });
    await expect(dinner).toHaveCSS('background-color', card);
    await expect(eventRow(grid(page, DAY2), NAME.nishiki)).not.toHaveCSS('background-color', card);

    // In the morning: the temple first, an hour and a half tall, the stroll under it. The way
    // from the stay comes first, so the temple starts under it.
    const day2 = grid(page, DAY2);
    const temple = (await placed(eventRow(day2, NAME.kiyomizu)))!;
    const stroll = (await placed(eventRow(day2, NAME.sannenzaka)))!;
    expect(temple.start).toBeGreaterThanOrEqual(h(6));
    expect(temple.length).toBe(90);
    expect(stroll.start).toBe(temple.start + temple.length);
    await expect(eventRow(day2, NAME.sannenzaka)).toHaveAttribute('data-loose', 'true');
  });

  test('a block with neither a time nor a part of the day is in the "Any time" row and not on the grid', async ({ page }) => {
    await expect(rowTitles(anyTime(page, DAY3))).toHaveText([TITLE.souvenirs]);
    await expect(eventRow(grid(page, DAY3), NAME.souvenirs)).toHaveCount(0);
    // The row above the grid has the day's add button, and says so for a day with nothing to put there.
    await expect(anyTime(page, DAY1).getByRole('button', { name: `Add to ${dayName(DAY1)}` })).toBeVisible();
    await expect(rowTitles(anyTime(page, DAY1))).toHaveCount(0);
    await expect(page.locator('.tg-shelf-name')).toHaveText('Any time');
  });

  test('a block with a start and no end stands half an hour tall with a dashed foot', async ({ page }) => {
    await page.getByRole('button', { name: 'Later days' }).click();
    // The days slide over before the new one is in place.
    await expect(grid(page, DAY1)).toHaveCount(0);
    await expect(grids(page)).toHaveCount(3);
    const depart = eventRow(grid(page, DAY4), NAME.depart);
    await expect(depart).toHaveAttribute('data-open-end', 'true');
    expect(await placed(depart)).toMatchObject({ start: h(11, 30), length: 30 });
    await expect(depart).toHaveCSS('border-bottom-style', 'dashed');
    await expect(depart).not.toHaveCSS('border-top-style', 'dashed');
  });

  test('a block with a start and a rough length but no end is as tall as the rough length', async ({ page }) => {
    const market = eventRow(grid(page, DAY2), 'Night market');
    expect(await placed(market)).toMatchObject({ start: h(18, 30), length: 75 });
    await expect(market).not.toHaveAttribute('data-open-end');
    await expect(market).not.toHaveCSS('border-bottom-style', 'dashed');
  });
});

test.describe('the hours', () => {
  /** The first hour whose line shows under the pinned rows, and how far under them it is, in px. */
  async function topHour(page: Page): Promise<{ hour: string; below: number }> {
    const { pinned } = await calmBand(page);
    const { minutes, below } = await page.locator('.tg').evaluate((tg, under) => {
      const col = tg.querySelector<HTMLElement>('.tg-col[data-drop-time]')!;
      const top = col.getBoundingClientRect().top;
      const lines = [...tg.querySelectorAll('.tg-lines i:not([data-half])')].map((i) => i.getBoundingClientRect().top);
      const first = lines.find((y) => y >= under - 0.5)!;
      return { minutes: Math.round(first - top) + Number(col.dataset.from), below: first - under };
    }, pinned);
    return { hour: hm(minutes), below };
  }
  const scrollTop = (page: Page) => planScroller(page).evaluate((s) => s.scrollTop);

  test('the grid covers the whole day, 00:00 to 24:00, on every day, and scrolls to each end', async ({ page }) => {
    await openPlanner(page);
    await expect(grids(page)).toHaveCount(3);
    for (const col of await grids(page).all()) {
      await expect(col).toHaveAttribute('data-from', '0');
      await expect(col).toHaveAttribute('data-to', String(h(24)));
      expect(Math.round((await col.boundingBox())!.height)).toBe(h(24));
    }
    await expect(page.locator('.tg-hour')).toHaveText(Array.from({ length: 25 }, (_, i) => hm(h(i) % h(24))));

    // Scrolled to its top, midnight shows first under the pinned rows.
    await planScroller(page).evaluate((s) => {
      s.scrollTop = 0;
    });
    expect(await topHour(page)).toMatchObject({ hour: '00:00' });
    // Scrolled to its foot, the last midnight is in sight above the plan's bottom.
    await planScroller(page).evaluate((s) => {
      s.scrollTop = s.scrollHeight;
    });
    const last = (await page.locator('.tg-lines i:not([data-half])').last().boundingBox())!;
    const plan = (await planScroller(page).boundingBox())!;
    expect(last.y).toBeLessThan(plan.y + plan.height);
    expect(last.y).toBeGreaterThan((await calmBand(page)).pinned);
  });

  test('it opens at six, an hour before the earliest time in the trip, and the list starts from its own top again', async ({ page }) => {
    await openPlanner(page);
    await expect.poll(() => scrollTop(page)).toBe(h(6));
    const opened = await topHour(page);
    expect(opened.hour).toBe('06:00');
    expect(opened.below).toBeLessThan(20);
    // The hike at half past seven is in sight from the start.
    await expect(eventRow(grid(page, DAY3), NAME.inari)).toBeInViewport();

    // Scrolled on, then to the list: it starts from its top.
    await scrollToTime(page, h(20));
    expect(await scrollTop(page)).toBeGreaterThan(h(12));
    await viewSwitch(page).getByRole('button', { name: LIST }).click();
    await expect(page.locator('.tg')).toHaveCount(0);
    expect(await scrollTop(page)).toBe(0);
    // And back to the timeline: at six again.
    await viewSwitch(page).getByRole('button', { name: TIMELINE }).click();
    await expect.poll(() => scrollTop(page)).toBe(h(6));
    expect((await topHour(page)).hour).toBe('06:00');
    // So it is after a reload.
    await scrollToTime(page, h(20));
    await page.reload();
    await expect(grids(page)).toHaveCount(3);
    await expect.poll(() => scrollTop(page)).toBe(h(6));
  });

  test('another trip opened from a file opens at its own hour, whatever was in view before', async ({ page }, testInfo) => {
    await openPlanner(page);
    await expect.poll(() => scrollTop(page)).toBe(h(6));
    await scrollToTime(page, h(20));
    // A second trip whose earliest time is a hike at half past five.
    const other = tripFile();
    other.state.trip.id = 'tr-e2e-other';
    other.state.trip.name = 'Other test trip';
    other.state.events[EVENT.inari.id] = { ...EVENT.inari, start: h(5, 30), end: h(7, 30) };
    const path = testInfo.outputPath('other-trip.json');
    await writeFile(path, JSON.stringify(other));

    await page.getByRole('button', { name: `Trip: ${TRIP_NAME}` }).click();
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('menuitem', { name: 'Open a trip file' }).click();
    await (await chooser).setFiles(path);
    await expect(page.getByRole('button', { name: 'Trip: Other test trip' })).toBeVisible();
    await expect.poll(() => scrollTop(page)).toBe(h(4));
    expect((await topHour(page)).hour).toBe('04:00');
  });

  test.describe('with a block before the first part of the day', () => {
    function trip(): TripFile {
      const file = tripFile();
      // The hike starts before dawn.
      file.state.events[EVENT.inari.id] = { ...EVENT.inari, start: h(5, 30), end: h(7, 30) };
      return file;
    }
    test.use({ trip: trip() });

    test('it opens on the hour, an hour before the earliest time in the trip, with the night above it to scroll to', async ({ page }) => {
      await openPlanner(page);
      await expect(grids(page)).toHaveCount(3);
      for (const col of await grids(page).all()) await expect(col).toHaveAttribute('data-from', '0');
      await expect.poll(() => scrollTop(page)).toBe(h(4));
      const opened = await topHour(page);
      expect(opened.hour).toBe('04:00');
      expect(opened.below).toBeLessThan(20);
      await expect(page.locator('.tg-hour').first()).toHaveText('00:00');
      expect(await placed(eventRow(grid(page, DAY3), NAME.inari))).toMatchObject({ start: h(5, 30), length: 120 });
    });
  });

  test.describe('with no parts of the day and nothing early', () => {
    function trip(): TripFile {
      const file = tripFile();
      file.state.trip.usesParts = false;
      file.state.events[EVENT.inari.id] = { ...EVENT.inari, start: h(10), end: h(12) };
      return file;
    }
    test.use({ trip: trip() });

    test('it still opens at 07:00', async ({ page }) => {
      await openPlanner(page);
      await expect(grids(page)).toHaveCount(3);
      await expect.poll(() => scrollTop(page)).toBe(h(7));
      expect((await topHour(page)).hour).toBe('07:00');
      await expect(page.locator('.tg-hour').first()).toHaveText('00:00');
    });
  });

  test('an hour\'s label sits on its line, half hours are dotted, and the parts of the day draw no lines and no names', async ({ page }) => {
    await openPlanner(page);
    const hours = page.locator('.tg-hour');
    await expect(hours).toHaveText(Array.from({ length: 25 }, (_, i) => hm(h(i) % h(24))));
    await expect(page.locator('.tg-hour .cal-plus')).toHaveCount(0);

    const lines = await page.locator('.tg').evaluate((tg) => {
      const mid = (el: Element) => {
        const r = el.getBoundingClientRect();
        return (r.top + r.bottom) / 2;
      };
      const top = (el: Element) => el.getBoundingClientRect().top;
      const all = [...tg.querySelectorAll('.tg-lines i')];
      return {
        labels: [...tg.querySelectorAll('.tg-hour')].map(mid),
        hours: all.filter((i) => !i.hasAttribute('data-half')).map(top),
        halves: all.filter((i) => i.hasAttribute('data-half')).map((i) => [top(i), getComputedStyle(i).borderTopStyle] as const),
        grid: top(tg.querySelector('.tg-col[data-drop-time]')!),
      };
    });
    expect(lines.hours).toHaveLength(25);
    lines.labels.forEach((y, i) => expect(Math.abs(y - lines.hours[i]!), `label ${i} off its line`).toBeLessThanOrEqual(1.5));
    lines.hours.forEach((y, i) => expect(Math.round(y - lines.grid)).toBe(i * 60));
    expect(lines.halves.map(([y]) => Math.round(y - lines.grid))).toEqual(Array.from({ length: 24 }, (_, i) => i * 60 + 30));
    expect(new Set(lines.halves.map(([, style]) => style))).toEqual(new Set(['dotted']));
    // Only hours and half hours: no line or name for Morning, Afternoon and the rest.
    await expect(page.locator('.tg-lines i[data-part]')).toHaveCount(0);
    await expect(page.locator('.tg-part')).toHaveCount(0);
    for (const name of ['Morning', 'Midday', 'Afternoon', 'Evening', 'Night']) await expect(page.locator('.tg').getByText(name, { exact: true })).toHaveCount(0);
  });

  test.describe('on a 12-hour clock', () => {
    test.use({ prefs: { layout: 'plan', calView: 'time', clock: '12' } });

    test('the hours read am and pm', async ({ page }) => {
      await openPlanner(page);
      await expect(page.locator('.tg-hour')).toHaveText([
        '12 am', '1 am', '2 am', '3 am', '4 am', '5 am', '6 am', '7 am', '8 am', '9 am', '10 am', '11 am',
        '12 pm', '1 pm', '2 pm', '3 pm', '4 pm', '5 pm', '6 pm', '7 pm', '8 pm', '9 pm', '10 pm', '11 pm', '12 am',
      ]);
      await expect(eventRow(grid(page, DAY1), NAME.nijo)).toHaveAccessibleName(/, at 2:00 pm,/);
      // The slot says its time the same way.
      await scrollToTime(page, h(8));
      const box = (await grid(page, DAY1).boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + h(8, 10));
      await expect(grid(page, DAY1).getByRole('button', { name: 'Add an event at 8:00 am' })).toHaveText('8:00 am');
    });
  });

  test.describe('with a block that runs past midnight', () => {
    function trip(): TripFile {
      const file = tripFile();
      // Dinner turns into a late night: 23:00 to half past one.
      file.state.events[EVENT.pontocho.id] = { ...EVENT.pontocho, partId: null, start: h(23), end: h(25, 30) };
      return file;
    }
    test.use({ trip: trip() });

    test('the grid runs on past midnight for every day, and the hours after it say +1', async ({ page }) => {
      await openPlanner(page);
      await expect(grids(page)).toHaveCount(3);
      for (const col of await grids(page).all()) await expect(col).toHaveAttribute('data-to', String(h(26)));
      const hours = page.locator('.tg-hour');
      await expect(hours).toHaveCount(27);
      await expect(hours.first()).toHaveText('00:00');
      await expect(hours.nth(24)).toHaveText('00:00');
      await expect(hours.nth(25)).toHaveText('01:00+1');
      await expect(hours.nth(26)).toHaveText('02:00+1');
      await expect(hours.locator('.cal-plus')).toHaveCount(2);
      const late = eventRow(grid(page, DAY1), NAME.pontocho);
      expect(await placed(late)).toMatchObject({ start: h(23), length: 150 });
      await expect(endOf(late)).toHaveText('01:30+1');
    });
  });
});

test.describe('blocks at once', () => {
  /** A ramen stop on the second day that runs into the tea ceremony, and a backup for the morning's temple. */
  function trip(): TripFile {
    const file = tripFile();
    file.state.events['ev-ramen'] = { ...EVENT.souvenirs, id: 'ev-ramen', date: DAY2, pos: 't', title: 'Ramen', categoryId: 'meal', start: h(15, 30), end: h(16, 30) };
    file.state.events['ev-garden'] = { ...EVENT.souvenirs, id: 'ev-garden', date: DAY2, pos: 'd', title: 'Garden walk', partId: null, backupOf: EVENT.kiyomizu.id };
    return file;
  }
  test.use({ trip: trip() });

  test.beforeEach(async ({ page }) => {
    await openPlanner(page);
  });

  test('two blocks at the same time share the width side by side, keep their clash marks, and keep their titles', async ({ page }) => {
    const day2 = grid(page, DAY2);
    const tea = eventRow(day2, NAME.tea);
    const ramen = eventRow(day2, 'Ramen');
    const a = (await placed(tea))!;
    const b = (await placed(ramen))!;
    expect([a.start, a.length, b.start, b.length]).toEqual([h(15), 60, h(15, 30), 60]);
    expect([a.width, b.width]).toEqual([0.5, 0.5]);
    expect(new Set([a.left, b.left])).toEqual(new Set([0, 0.5]));
    for (const block of [tea, ramen]) {
      await expect(block).toHaveAccessibleName(/, overlaps another event$/);
      await expect(block.locator('.cal-alert')).toBeVisible();
      // Narrow, it drops its details before its title.
      await expect(block.locator('.cal-title')).toBeVisible();
      await expect(block.locator('.cal-sub')).toBeHidden();
    }
  });

  test('a backup with no time stands beside the block it would replace, and one under a block with no time is stepped in below it', async ({ page }) => {
    const day2 = grid(page, DAY2);
    const lunch = (await placed(eventRow(day2, NAME.nishiki)))!;
    const udon = (await placed(backupRow(day2, NAME.udon)))!;
    expect([lunch.start, lunch.length, lunch.left, lunch.width]).toEqual([h(12), 60, 0, 0.5]);
    expect([udon.start, udon.length, udon.left, udon.width]).toEqual([h(12), 60, 0.5, 0.5]);
    await expect(backupRow(day2, NAME.udon)).toHaveAttribute('data-status', 'backup');

    const temple = (await placed(eventRow(day2, NAME.kiyomizu)))!;
    const garden = backupRow(day2, 'Garden walk');
    const below = (await placed(garden))!;
    expect(below.start).toBe(temple.start + temple.length);
    expect(below.width).toBe(1);
    await expect(garden.locator('xpath=ancestor::div[contains(@class, "tg-item")][1]')).toHaveAttribute('data-indent', 'true');
    const stepped = (await garden.boundingBox())!.x - (await eventRow(day2, NAME.kiyomizu).boundingBox())!.x;
    expect(stepped).toBeGreaterThan(8);
  });
});

test.describe('transport', () => {
  // The way between stops is looked up without being asked, from the stubbed route service.
  test.use({ prefs: { layout: 'plan', calView: 'time', autoTravel: true } });

  test('a way found for a known time stands at its times between its stops, as one line of its rides and how long it takes, and opens its menu', async ({ page }) => {
    await stubTransit(page);
    await openPlanner(page);
    const day2 = grid(page, DAY2);
    // Timed for the stop it goes to: in by 14:55 for tea at 15:00, so it sets off at 14:35.
    const ride = transportRow(day2, PLACE.gion.name);
    await expect(ride).toHaveAccessibleName(`Transport to ${PLACE.gion.name}, suggested: ${SUBWAY.chain}, 20 min, 14:35 to 14:55`);
    const at = (await placed(ride))!;
    expect(at).toEqual({ start: h(14, 35), length: 20, left: 0, width: 1 });
    const lunch = (await placed(eventRow(day2, NAME.nishiki)))!;
    const tea = (await placed(eventRow(day2, NAME.tea)))!;
    expect(at.start).toBeGreaterThanOrEqual(lunch.start + lunch.length);
    expect(at.start + at.length).toBeLessThanOrEqual(tea.start);

    // Compact: the rides as badges with the walks left out, and how long it takes at the right.
    const compact = ride.locator('xpath=..');
    await expect(compact).toHaveAttribute('data-fit', 'line');
    await expect(compact).toHaveAttribute('data-state', 'suggested');
    await expect(compact.locator('.tr-line')).toHaveText([/^K\s*Karasuma Line$/, /^T\s*Tozai Line$/]);
    await expect(compact.locator('.tr-walk')).toHaveCount(0);
    await expect(compact.locator('.tg-tr-len')).toHaveText('20 min');
    await expect(compact.locator('.tg-tr-warn')).toHaveCount(0);

    await ride.click();
    const sheet = panel(page, 'Transport');
    await expect(sheet).toHaveAccessibleName(`Transport ${PLACE.nishiki.name} to ${PLACE.gion.name}`);
    await expect(ride).toHaveAttribute('aria-pressed', 'true');
  });

  test('a way with no clock times is one line under the block it is listed with', async ({ page }) => {
    await stubTransit(page);
    await openPlanner(page);
    // Dinner has a part of the day and no place: the way back to the stay has a length and no times.
    const day1 = grid(page, DAY1);
    const home = transportRow(day1, STAY.lantern.name);
    await expect(home).toHaveAccessibleName(`Transport to ${STAY.lantern.name}, suggested: ${SUBWAY.chain}, about 20 min`);
    const dinner = (await placed(eventRow(day1, NAME.pontocho)))!;
    expect(await placed(home)).toEqual({ start: dinner.start + dinner.length, length: 20, left: 0, width: 1 });
    const compact = home.locator('xpath=..');
    await expect(compact).toHaveAttribute('data-fit', 'line');
    await expect(compact.locator('.tg-tr-len')).toHaveText('About 20 min');
  });

  test.describe('when the tea ceremony moves to ten past one', () => {
    function trip(): TripFile {
      const file = tripFile();
      file.state.events[EVENT.tea.id] = { ...EVENT.tea, start: h(13, 10), end: h(14, 10) };
      return file;
    }
    test.use({ trip: trip() });

    test('the way found that has to set off before lunch is over says so in one word, and in full in its name', async ({ page }) => {
      await stubTransit(page);
      await openPlanner(page);
      const ride = transportRow(grid(page, DAY2), PLACE.gion.name);
      // In by 13:05 for tea at 13:10, so it sets off at 12:45, a quarter of an hour before lunch ends.
      await expect(ride).toHaveAccessibleName(`Transport to ${PLACE.gion.name}, suggested: ${SUBWAY.chain}, 20 min, 12:45 to 13:05. Leaves 15 min before ${PLACE.nishiki.name} ends`);
      expect(await placed(ride)).toMatchObject({ start: h(12, 45), length: 20 });
      const compact = ride.locator('xpath=..');
      await expect(compact.locator('.tg-tr-warn')).toHaveText('Early');
      await expect(compact.locator('.tg-tr-warn')).toBeVisible();
      await expect(compact).toHaveAttribute('data-issue', '');
      // The full sentence is in its menu.
      await ride.click();
      await expect(panel(page, 'Transport')).toContainText('Leaves 15 min early');
    });
  });
});

test.describe('saved transport', () => {
  const own = (title: string, start: number, end: number): Transport => ({
    kind: 'own',
    title,
    start,
    end,
    estMin: null,
    route: null,
    cost: null,
    booking: { status: 'none', dueAt: null, ref: '', party: null, note: '' },
    notes: '',
  });
  /**
   * An hour's taxi to the castle on the first day; on the second, ten minutes by rickshaw from
   * lunch to tea, which starts as it gets in. Each is kept with the stop it goes to.
   */
  function trip(): TripFile {
    const file = tripFile();
    const s = file.state;
    s.events[EVENT.nijo.id]!.inbound = own('Taxi', h(10, 30), h(11, 30));
    s.events[EVENT.tea.id] = { ...EVENT.tea, start: h(13, 10), end: h(14, 10), inbound: own('Rickshaw', h(13), h(13, 10)) };
    return file;
  }
  test.use({ trip: trip() });

  test('a long ride has its strip down its left edge and a second line; one too short for words is the strip alone', async ({ page }) => {
    await openPlanner(page);
    const taxi = transportRow(grid(page, DAY1), PLACE.nijo.name);
    await expect(taxi).toHaveAccessibleName(`Transport to ${PLACE.nijo.name}: Taxi, 1 h, 10:30 to 11:30`);
    expect(await placed(taxi)).toMatchObject({ start: h(10, 30), length: 60 });
    const tall = taxi.locator('xpath=..');
    await expect(tall).toHaveAttribute('data-fit', 'tall');
    await expect(tall.locator('.tg-rail')).toBeVisible();
    await expect(tall.locator('.cal-tr-title')).toHaveText('Taxi');
    await expect(tall.locator('.tg-tr-len')).toHaveText('1 h');
    await expect(tall.locator('.cal-meta')).toHaveText(`10:30 to 11:30, to ${PLACE.nijo.name}`);
    await expect(tall.locator('.cal-meta')).toBeVisible();

    const rickshaw = transportRow(grid(page, DAY2), PLACE.gion.name);
    expect(await placed(rickshaw)).toMatchObject({ start: h(13), length: 10 });
    const slim = rickshaw.locator('xpath=..');
    await expect(slim).toHaveAttribute('data-fit', 'slim');
    await expect(slim.locator('.tg-rail')).toBeVisible();
    await expect(slim.locator('.tg-tr-body')).toBeHidden();
    // Still a way into its menu.
    await rickshaw.click();
    await expect(panel(page, 'Transport')).toHaveAccessibleName(`Transport ${PLACE.nishiki.name} to ${PLACE.gion.name}`);
  });
});

test.describe('selecting', () => {
  test('pressing a block opens its menu and marks it; Escape closes the menu, and a second Escape lets go of the block', async ({ page }) => {
    await openPlanner(page);
    const nijo = eventRow(grid(page, DAY1), NAME.nijo);
    await nijo.click();
    const sheet = panel(page, 'Event');
    await expect(sheet).toHaveAccessibleName(`Event ${NAME.nijo}`);
    await expect(nijo).toHaveAttribute('aria-pressed', 'true');
    await expect(nijo).toHaveAttribute('data-selected', 'true');

    // The menu follows the next block pressed.
    const tea = eventRow(grid(page, DAY2), NAME.tea);
    await tea.click();
    await expect(sheet).toHaveAccessibleName(`Event ${NAME.tea}`);
    await expect(tea).toHaveAttribute('aria-pressed', 'true');
    await expect(nijo).toHaveAttribute('aria-pressed', 'false');

    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(tea).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await expect(tea).toHaveAttribute('aria-pressed', 'false');
    await expect(tea).not.toHaveAttribute('data-selected');
  });

  test('closing a block\'s menu with its Close button puts the focus back on the block, as the list does', async ({ page }) => {
    await openPlanner(page);
    // The list first, for what the timeline is to match.
    await viewSwitch(page).getByRole('button', { name: LIST }).click();
    let sheet = await openMenu(page, NAME.nijo);
    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(sheet).toBeHidden();
    await expect(eventRow(dayColumn(page, DAY1), NAME.nijo)).toBeFocused();

    await viewSwitch(page).getByRole('button', { name: TIMELINE }).click();
    const nijo = eventRow(grid(page, DAY1), NAME.nijo);
    sheet = await openMenu(page, NAME.nijo, grid(page, DAY1));
    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(sheet).toBeHidden();
    await expect(nijo).toBeFocused();
  });
});

test.describe('dragging', () => {
  test.beforeEach(async ({ page }) => {
    await openPlanner(page);
  });

  test('while a block is dragged over the grid the drop line says the time, to the quarter hour, and no slot is offered', async ({ page }) => {
    const arrive = rowOf(grid(page, DAY1), EVENT.arrive.id);
    await scrollToTime(page, h(9));
    const grabbedAt = await pickUp(page, arrive);
    await aimAt(page, DAY2, h(9), grabbedAt);
    await expect(dropTime(page)).toBeVisible();
    // The drop line spans the day it is over.
    const line = (await page.locator('.drop-line').boundingBox())!;
    const day2 = (await grid(page, DAY2).boundingBox())!;
    expect(Math.abs(line.x - day2.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(line.width - day2.width)).toBeLessThanOrEqual(1);
    // Over the bare grid, and no slot to add with.
    await expect(page.locator('.tg-slot')).toHaveCount(0);
    // Seven minutes on is still nine; eight on is a quarter past.
    await page.mouse.move(day2.x + day2.width / 2, day2.y + h(9, 7) + grabbedAt);
    await expect(dropTime(page)).toHaveText('09:00');
    await page.mouse.move(day2.x + day2.width / 2, day2.y + h(9, 8) + grabbedAt);
    await expect(dropTime(page)).toHaveText('09:15');
    // Escape lets go without moving anything.
    await page.keyboard.press('Escape');
    await expect(page.locator('html')).not.toHaveClass(/\bis-dragging\b/);
    await page.mouse.up();
    await expect(arrive).toHaveAccessibleName(/, at 10:00,/);
    await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
  });

  test('a block dragged to just under the pinned rows scrolls the plan up, and can be dropped at an early hour', async ({ page }) => {
    const scrollTop = () => planScroller(page).evaluate((s) => s.scrollTop);
    await expect.poll(scrollTop).toBe(h(6));
    const arrive = rowOf(grid(page, DAY1), EVENT.arrive.id);
    const grabbedAt = await pickUp(page, arrive);
    // Held just under the "Any time" row, the plan scrolls up to midnight.
    const band = await calmBand(page);
    const col = (await grid(page, DAY1).boundingBox())!;
    await page.mouse.move(col.x + col.width / 2, band.pinned + 20, { steps: 4 });
    await expect.poll(scrollTop).toBe(0);
    await aimAt(page, DAY1, h(1), grabbedAt);
    await letGo(page);

    await expect(arrive).toHaveAccessibleName(/, at 01:00,/);
    await expect(endOf(arrive)).toHaveText('01:30');
    expect(await placed(arrive)).toMatchObject({ start: h(1), length: 30 });
    await expect.poll(async () => (await savedTrip(page))?.events[EVENT.arrive.id]).toMatchObject({ start: h(1), end: h(1, 30) });
  });

  test('over the pinned "Any time" row a drag holds the plan still; just under it the plan scrolls up', async ({ page }) => {
    const scrollTop = () => planScroller(page).evaluate((s) => s.scrollTop);
    await expect.poll(scrollTop).toBe(h(6));
    const arrive = rowOf(grid(page, DAY1), EVENT.arrive.id);
    await pickUp(page, arrive);
    // The middle of the row, well clear of the plan's own top edge, where it would scroll.
    const row = (await anyTime(page, DAY2).boundingBox())!;
    const plan = (await planScroller(page).boundingBox())!;
    const over = { x: row.x + row.width / 2, y: row.y + row.height / 2 };
    expect(over.y).toBeGreaterThan(plan.y + 60);
    // Straight there, without passing through the stretch just under the row that does scroll.
    await page.mouse.move(over.x, over.y);
    await page.waitForTimeout(600);
    expect(await scrollTop()).toBe(h(6));

    const band = await calmBand(page);
    await page.mouse.move(over.x, band.pinned + 20, { steps: 2 });
    await expect.poll(scrollTop).toBeLessThan(h(6) - 30);
    // Escape lets go with nothing moved.
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(page.locator('html')).not.toHaveClass(/\bis-dragging\b/);
    await expect(arrive).toHaveAccessibleName(/, at 10:00,/);
    await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
  });

  test('a block dropped at another time on its day is fixed there and keeps its length, and one undo puts it back', async ({ page }) => {
    const arrive = rowOf(grid(page, DAY1), EVENT.arrive.id);
    await scrollToTime(page, h(9));
    await dragToTime(page, arrive, DAY1, h(8, 15));

    await expect(arrive).toHaveAccessibleName(/, at 08:15,/);
    await expect(endOf(arrive)).toHaveText('08:45');
    expect(await placed(arrive)).toMatchObject({ start: h(8, 15), length: 30 });
    await expect(arrive).toHaveAttribute('aria-pressed', 'true');

    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(toast(page, 'Undid: change time')).toBeVisible();
    await expect(arrive).toHaveAccessibleName(/, at 10:00,/);
    expect(await placed(arrive)).toMatchObject({ start: h(10), length: 30 });
    await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
  });

  test('a block dropped on another day\'s grid moves to that day at that time and keeps its length', async ({ page }) => {
    await scrollToTime(page, h(15));
    await dragToTime(page, eventRow(grid(page, DAY1), NAME.nijo), DAY2, h(17));

    await expect(eventRow(grid(page, DAY1), NAME.nijo)).toHaveCount(0);
    const moved = eventRow(grid(page, DAY2), NAME.nijo);
    await expect(moved).toHaveAccessibleName(/, at 17:00,/);
    expect(await placed(moved)).toMatchObject({ start: h(17), length: 120 });
    const sheet = await openMenu(page, NAME.nijo, grid(page, DAY2));
    await expect(sheet.getByText('Tue, Apr 8 / Evening')).toBeVisible();
    const when = await openSub(sheet, 'When');
    await expect(when.getByRole('textbox', { name: 'Start', exact: true })).toHaveValue('17:00');
    await expect(when.getByRole('textbox', { name: 'End', exact: true })).toHaveValue('19:00');
  });

  test('a backup dropped on the grid becomes a block of its own, around that time', async ({ page }) => {
    const day2 = grid(page, DAY2);
    await scrollToTime(page, h(14));
    await dragToTime(page, backupRow(day2, NAME.udon), DAY2, h(17, 30));

    const udon = eventRow(day2, NAME.udon);
    // It had no time of its own, so the time it is given is a flexible one.
    await expect(udon).toHaveAccessibleName(/^Udon in Gion, Meal, around 17:30/);
    await expect(udon).toHaveAttribute('data-flexible', 'true');
    await expect.poll(async () => (await savedTrip(page))?.events[EVENT.udon.id]).toMatchObject({ start: h(17, 30), flexible: true, backupOf: null });
    await expect(backupRow(day2, NAME.udon)).toHaveCount(0);
    await expect(udon).not.toHaveAttribute('data-status');
    // Lunch has the width to itself again.
    expect(await placed(eventRow(day2, NAME.nishiki))).toMatchObject({ start: h(12), left: 0, width: 1 });
    expect(await placed(udon)).toMatchObject({ start: h(17, 30), left: 0, width: 1 });
  });

  test('a block with a part of the day and a rough length dropped on the grid takes that time, as a flexible one, and keeps its rough length', async ({ page }) => {
    const day2 = grid(page, DAY2);
    await dragToTime(page, eventRow(day2, NAME.kiyomizu), DAY2, h(9, 30));
    const temple = eventRow(day2, NAME.kiyomizu);
    await expect(temple).toHaveAccessibleName(/, around 09:30,/);
    await expect(temple).toHaveAttribute('data-flexible', 'true');
    await expect.poll(async () => (await savedTrip(page))?.events[EVENT.kiyomizu.id]).toMatchObject({ start: h(9, 30), end: null, estMin: 90, flexible: true });
    await expect(temple).not.toHaveAttribute('data-loose');
    await expect(temple).not.toHaveAttribute('data-open-end');
    expect(await placed(temple)).toMatchObject({ start: h(9, 30), length: 90 });
  });

  test('a block from the "Any time" row dropped on the grid takes the time on the drop line', async ({ page }) => {
    const souvenirs = eventRow(anyTime(page, DAY3), NAME.souvenirs);
    await dragToTime(page, souvenirs, DAY3, h(11));
    const fixed = eventRow(grid(page, DAY3), NAME.souvenirs);
    await expect(fixed).toHaveAccessibleName(/, around 11:00$/);
    await expect(fixed).toHaveAttribute('data-flexible', 'true');
    await expect.poll(async () => (await savedTrip(page))?.events[EVENT.souvenirs.id]).toMatchObject({ start: h(11), flexible: true });
    await expect(rowTitles(anyTime(page, DAY3))).toHaveCount(0);
    expect(await placed(fixed)).toMatchObject({ start: h(11), length: 30 });
    await expect(fixed).toHaveAttribute('data-open-end', 'true');
  });

  test('a block with a time dropped on the "Any time" row loses its time, and Undo in the message gives it back', async ({ page }) => {
    await page.locator('[data-drag-scroll]').evaluate((el) => {
      el.scrollTop = 0;
    });
    await drag(page, rowOf(grid(page, DAY1), EVENT.arrive.id), anyTime(page, DAY1));

    const message = toast(page, `${NAME.arrive} has no set time now`);
    await expect(message).toBeVisible();
    const loose = rowOf(anyTime(page, DAY1), EVENT.arrive.id);
    await expect(loose).toHaveAccessibleName(/^Kyoto Station, Activity, Arrive, stop \d$/);
    // It keeps how long it takes.
    await expect(loose).toHaveAccessibleDescription(/^about 30 min\b/);
    await expect(rowOf(grid(page, DAY1), EVENT.arrive.id)).toHaveCount(0);

    await message.getByRole('button', { name: 'Undo' }).click();
    const back = rowOf(grid(page, DAY1), EVENT.arrive.id);
    await expect(back).toHaveAccessibleName(/, at 10:00,/);
    expect(await placed(back)).toMatchObject({ start: h(10), length: 30 });
    await expect(rowTitles(anyTime(page, DAY1))).toHaveCount(0);
  });

  test('a place dragged from the tray onto the grid becomes a block at that time, and its menu opens', async ({ page }) => {
    const chip = page.getByRole('button', { name: PLACE.path.name, exact: true });
    await dragToTime(page, chip, DAY2, h(9));

    await expect(panel(page, 'Event')).toHaveAccessibleName(`Event ${PLACE.path.name}`);
    const block = eventRow(grid(page, DAY2), PLACE.path.name);
    await expect(block).toHaveAccessibleName(new RegExp(`^${PLACE.path.name}, (Activity, )?around 09:00, stop \\d$`));
    await expect(block).toHaveAttribute('data-flexible', 'true');
    // Half an hour, roughly.
    expect(await placed(block)).toMatchObject({ start: h(9), length: 30 });
    await expect(block).not.toHaveAttribute('data-open-end');
    await expect
      .poll(async () => Object.values((await savedTrip(page))?.events ?? {}).find((ev) => ev.placeId === PLACE.path.id))
      .toMatchObject({ date: DAY2, start: h(9), end: null, estMin: 30, flexible: true });
    await expect(chip).toHaveCount(0);
    await expect(page.getByRole('heading', { name: /Not placed yet/ })).toContainText('1');
  });
});

test.describe('adding on the grid', () => {
  test('pointing at empty grid shows a half-hour slot with its time, and pressing it adds a block there and opens it', async ({ page }) => {
    await openPlanner(page);
    const day1 = grid(page, DAY1);
    await scrollToTime(page, h(8));
    const box = (await day1.boundingBox())!;
    const x = box.x + box.width / 2;
    await page.mouse.move(x, box.y + h(8, 20));
    const eight = day1.getByRole('button', { name: 'Add an event at 08:00' });
    await expect(eight).toBeVisible();
    await expect(eight).toHaveText('08:00');
    const slot = (await eight.boundingBox())!;
    expect(Math.round(slot.y - box.y)).toBe(h(8));
    expect(Math.round(slot.height)).toBe(30);

    // It follows the pointer, half an hour at a time, and goes when the pointer leaves.
    await page.mouse.move(x, box.y + h(8, 40));
    await expect(day1.getByRole('button', { name: 'Add an event at 08:30' })).toBeVisible();
    await expect(page.locator('.tg-slot')).toHaveCount(1);
    await page.mouse.move(box.x - 30, box.y + h(8, 40));
    await expect(page.locator('.tg-slot')).toHaveCount(0);
    // Nor is there one over a block.
    await page.mouse.move(x, box.y + h(8, 40));
    await expect(page.locator('.tg-slot')).toHaveCount(1);
    await page.mouse.move(x, box.y + h(10, 15));
    await expect(rowOf(day1, EVENT.arrive.id)).toBeVisible();
    await expect(page.locator('.tg-slot')).toHaveCount(0);

    await page.mouse.move(x, box.y + h(8, 40));
    await day1.getByRole('button', { name: 'Add an event at 08:30' }).click();
    const sheet = panel(page, 'Event');
    await expect(sheet).toBeVisible();
    const when = await openSub(sheet, 'When');
    await expect(when.getByRole('textbox', { name: 'Start', exact: true })).toHaveValue('08:30');
    const added = day1.locator('.cal-block[aria-pressed="true"]');
    // A time picked on the grid is a guide, with half an hour as its rough length.
    await expect(added).toHaveAccessibleName(/, around 08:30$/);
    await expect(added).toHaveAttribute('data-flexible', 'true');
    await expect(added).not.toHaveAttribute('data-open-end');
    expect(await placed(added)).toMatchObject({ start: h(8, 30), length: 30 });
    const id = await added.getAttribute('data-event-id');
    await expect.poll(async () => (await savedTrip(page))?.events[id!]).toMatchObject({ date: DAY1, start: h(8, 30), end: null, estMin: 30, flexible: true });
    await expect(page.getByRole('button', { name: 'Undo' })).toBeEnabled();
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, prefs: { calView: 'time' } });

  /** What sticks out past the sides of the screen inside `root`. */
  const sideways = (root: Locator) =>
    root.evaluate((top) => {
      const vw = document.documentElement.clientWidth;
      const out: string[] = [];
      if (document.documentElement.scrollWidth > vw) out.push(`the page is ${document.documentElement.scrollWidth}px wide`);
      for (const el of [top, ...top.querySelectorAll<HTMLElement>('*')]) {
        const style = getComputedStyle(el);
        if (style.visibility === 'hidden' || el.closest('.sr-only')) continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (r.left < -0.5 || r.right > vw + 0.5) out.push(`<${el.tagName.toLowerCase()} class="${el.getAttribute('class') ?? ''}"> spans ${Math.round(r.left)} to ${Math.round(r.right)}`);
      }
      return out;
    });

  test('one day shows at a time beside the hours, and the plan\'s header with the switch fits across the screen', async ({ page }) => {
    await openPlanner(page);
    const choice = viewSwitch(page);
    await expect(choice.getByRole('button', { name: TIMELINE })).toHaveAttribute('aria-pressed', 'true');
    await expect(grids(page)).toHaveCount(1);
    await expect(grid(page, DAY1)).toBeVisible();
    await expect(page.locator('[data-drop-day]')).toHaveCount(1);
    const col = (await grid(page, DAY1).boundingBox())!;
    expect(col.x + col.width).toBeLessThanOrEqual(390.5);
    expect(await sideways(choice.locator('xpath=../..'))).toEqual([]);
    expect(await sideways(page.locator('.tg'))).toEqual([]);

    await page.getByRole('button', { name: 'Later days' }).tap();
    await expect(grid(page, DAY2)).toBeVisible();
    await expect(grids(page)).toHaveCount(1);
  });

  test('a first tap on empty grid shows the slot, a tap elsewhere puts it away, and a tap on the slot adds a block there', async ({ page }) => {
    await openPlanner(page);
    const day1 = grid(page, DAY1);
    const nine = day1.getByRole('button', { name: 'Add an event at 09:00' });
    await scrollToTime(page, h(9));
    const box = (await day1.boundingBox())!;
    const at = { x: box.x + box.width / 2, y: box.y + h(9, 10) };
    await page.touchscreen.tap(at.x, at.y);
    await expect(nine).toBeVisible();
    // A press anywhere else, here on the column of hours, puts it away.
    await page.touchscreen.tap(box.x / 2, at.y);
    await expect(page.locator('.tg-slot')).toHaveCount(0);
    await expect(panel(page, 'Event')).toHaveCount(0);

    await page.touchscreen.tap(at.x, at.y);
    await expect(nine).toBeVisible();
    await nine.tap();
    const sheet = panel(page, 'Event');
    await expect(sheet).toBeVisible();
    const when = await openSub(sheet, 'When');
    await expect(when.getByRole('textbox', { name: 'Start', exact: true })).toHaveValue('09:00');
  });
});

test.describe('the keyboard', () => {
  test('Alt and the arrow keys move a fixed block a quarter hour at a time, keeping its length and the focus', async ({ page }) => {
    await openPlanner(page);
    const nijo = eventRow(grid(page, DAY1), NAME.nijo);
    await nijo.focus();
    await page.keyboard.press('Alt+ArrowDown');
    await expect(nijo).toHaveAccessibleName(/, at 14:15,/);
    await expect(endOf(nijo)).toHaveText('16:15');
    await page.keyboard.press('Alt+ArrowUp');
    await expect(nijo).toHaveAccessibleName(/, at 14:00,/);
    await page.keyboard.press('Alt+ArrowUp');
    await expect(nijo).toHaveAccessibleName(/, at 13:45,/);
    await page.keyboard.press('Alt+ArrowUp');
    await expect(nijo).toHaveAccessibleName(/, at 13:30,/);
    await expect(endOf(nijo)).toHaveText('15:30');
    await expect(nijo).toBeFocused();
    expect(await placed(nijo)).toMatchObject({ start: h(13, 30), length: 120 });
    // Each step is a step to undo.
    await page.keyboard.press('ControlOrMeta+z');
    await expect(nijo).toHaveAccessibleName(/, at 13:45,/);
  });

  test.describe('with a snack a quarter hour into lunch', () => {
    function trip(): TripFile {
      const file = tripFile();
      file.state.events['ev-snack'] = { ...EVENT.souvenirs, id: 'ev-snack', date: DAY2, pos: 'o', title: 'Snack', start: h(12, 15), end: h(12, 30) };
      return file;
    }
    test.use({ trip: trip() });

    test('a block moved past another with the keys keeps the focus, so the next press moves it on', async ({ page }) => {
      await openPlanner(page);
      const day2 = grid(page, DAY2);
      const snack = eventRow(day2, 'Snack');
      await snack.focus();
      await page.keyboard.press('Alt+ArrowUp');
      await expect(snack).toHaveAccessibleName('Snack, Activity, at 12:00, overlaps another event');
      await page.keyboard.press('Alt+ArrowUp');
      await expect(snack).toHaveAccessibleName('Snack, Activity, at 11:45');
      await expect(snack).toBeFocused();
      await page.keyboard.press('Alt+ArrowUp');
      await expect(snack).toHaveAccessibleName('Snack, Activity, at 11:30');
      await expect(snack).toBeFocused();
      expect(await placed(snack)).toMatchObject({ start: h(11, 30), length: 24 });
    });
  });

  test.describe('with a block just after midnight', () => {
    function trip(): TripFile {
      const file = tripFile();
      file.state.events['ev-bus'] = { ...EVENT.souvenirs, id: 'ev-bus', date: DAY1, pos: 'A', title: 'Night bus gets in', start: h(0, 15), end: h(0, 45) };
      return file;
    }
    test.use({ trip: trip() });

    test('Alt and the up arrow stop at the start of the day', async ({ page }) => {
      await openPlanner(page);
      const bus = eventRow(grid(page, DAY1), 'Night bus gets in');
      expect(await placed(bus)).toMatchObject({ start: h(0, 15), length: 30 });
      await bus.focus();
      await page.keyboard.press('Alt+ArrowUp');
      await expect(bus).toHaveAccessibleName('Night bus gets in, Activity, at 00:00');
      await page.keyboard.press('Alt+ArrowUp');
      await expect(bus).toHaveAccessibleName('Night bus gets in, Activity, at 00:00');
      await expect(endOf(bus)).toHaveText('00:30');
      // The second press changed nothing: one undo is all there is.
      await page.getByRole('button', { name: 'Undo' }).click();
      await expect(bus).toHaveAccessibleName('Night bus gets in, Activity, at 00:15');
      await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
    });
  });
});

test.describe('the "Any time" row', () => {
  function trip(): TripFile {
    const file = tripFile();
    file.state.days[DAY1]!.notes = 'Pick up the rail passes';
    return file;
  }
  test.use({ trip: trip() });

  test('it shows the day\'s notes, and its add button adds there: words alone stay in the row, a time typed first goes on the grid', async ({ page }) => {
    await stubMapSearch(page);
    await openPlanner(page);
    const shelf = anyTime(page, DAY1);
    await expect(shelf.getByRole('button', { name: 'Day notes. Open to read or edit' })).toHaveText('Pick up the rail passes');

    await shelf.getByRole('button', { name: `Add to ${dayName(DAY1)}` }).click();
    const box = shelf.getByRole('combobox', { name: 'Add to this day' });
    await expect(box).toBeFocused();
    await box.fill('Pack snacks');
    await box.press('Enter');
    await expect(box).toHaveValue('');
    await expect(rowTitles(shelf)).toHaveText(['Pack snacks']);
    await expect(eventRow(grid(page, DAY1), 'Pack snacks')).toHaveCount(0);

    await box.fill('19:00 Night walk');
    await box.press('Enter');
    await expect(box).toHaveValue('');
    const walk = eventRow(grid(page, DAY1), 'Night walk');
    // A time typed with the words is a flexible one.
    await expect(walk).toHaveAccessibleName(/^Night walk, .*around 19:00$/);
    await expect(walk).toHaveAttribute('data-flexible', 'true');
    expect(await placed(walk)).toMatchObject({ start: h(19) });
    await expect(rowTitles(shelf)).toHaveText(['Pack snacks']);

    await box.press('Escape');
    await expect(box).toBeHidden();
    await expect(shelf.getByRole('button', { name: `Add to ${dayName(DAY1)}` })).toBeVisible();

    await shelf.getByRole('button', { name: 'Day notes. Open to read or edit' }).click();
    await expect(panel(page, 'Day')).toHaveAccessibleName(`Day ${dayName(DAY1)}`);
  });
});

test.describe('the pinned "Any time" row', () => {
  test('it stays under the day headings while the hours scroll under it, and its add button still adds there', async ({ page }) => {
    await stubMapSearch(page);
    await openPlanner(page);
    const scroller = planScroller(page);
    await expect.poll(() => scroller.evaluate((s) => s.scrollTop)).toBe(h(6));
    const headings = scroller.locator(':scope > [data-pinned]');
    const shelf = anyTime(page, DAY1);
    const name = page.locator('.tg-shelf-name');
    const at = (await shelf.boundingBox())!;
    const under = (await headings.boundingBox())!;
    expect(Math.abs(at.y - (under.y + under.height))).toBeLessThanOrEqual(1);

    // Far down the evening, the row and its name are where they were, over the grid.
    await scrollToTime(page, h(21));
    expect(await scroller.evaluate((s) => s.scrollTop)).toBeGreaterThan(h(14));
    for (const pinned of [shelf, name, anyTime(page, DAY3)]) {
      const box = (await pinned.boundingBox())!;
      expect(Math.abs(box.y - at.y)).toBeLessThanOrEqual(1);
    }
    await expect(name).toHaveText('Any time');
    const middle = { x: at.x + at.width / 2, y: at.y + at.height / 2 };
    expect(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('.tg-shelf'), middle)).toBe(true);
    // Nor do blocks on the grid show through it.
    const { pinned } = await calmBand(page);
    expect(Math.abs(pinned - (at.y + at.height))).toBeLessThanOrEqual(1);

    // Its add button works there: words alone stay in the row, a time typed first goes on the grid.
    await shelf.getByRole('button', { name: `Add to ${dayName(DAY1)}` }).click();
    const box = shelf.getByRole('combobox', { name: 'Add to this day' });
    await expect(box).toBeFocused();
    await box.fill('Pack snacks');
    await box.press('Enter');
    await expect(rowTitles(shelf)).toHaveText(['Pack snacks']);
    await box.fill('21:30 Night walk');
    await box.press('Enter');
    const walk = eventRow(grid(page, DAY1), 'Night walk');
    await expect(walk).toHaveAccessibleName(/^Night walk, .*around 21:30$/);
    expect(await placed(walk)).toMatchObject({ start: h(21, 30) });
    // Still pinned where it was.
    expect(Math.abs((await shelf.boundingBox())!.y - at.y)).toBeLessThanOrEqual(1);
  });

  // FIXME(app): pressing "Add to <day>" in the pinned row scrolls the hours up (here the plan's
  // scrollTop goes from 1055 to 802, over four hours), and each block added scrolls them up again
  // by about its height, so a block added at the time in view lands out of sight. The scroller's scroll-padding-top
  // (set in web/src/plan/PlanPane.tsx to the headings plus the "Any time" row) covers the pinned
  // row itself, so focusing its add box, and PlaceSearchBox's scrollIntoView of its options
  // (web/src/places/PlaceSearchBox.tsx), scroll the plan to bring them "clear" of the padding.
  test('pressing its add button, and adding from it, leaves the hours where they were', async ({ page }) => {
    await stubMapSearch(page);
    await openPlanner(page);
    const scroller = planScroller(page);
    const scrollTop = () => scroller.evaluate((s) => s.scrollTop);
    await expect.poll(scrollTop).toBe(h(6));
    await scrollToTime(page, h(21));
    const held = await scrollTop();
    const shelf = anyTime(page, DAY1);
    await shelf.getByRole('button', { name: `Add to ${dayName(DAY1)}` }).click();
    const box = shelf.getByRole('combobox', { name: 'Add to this day' });
    await expect(box).toBeFocused();
    expect(await scrollTop()).toBe(held);
    await box.fill('Pack snacks');
    await box.press('Enter');
    await expect(rowTitles(shelf)).toHaveText(['Pack snacks']);
    await box.fill('21:30 Night walk');
    await box.press('Enter');
    const walk = eventRow(grid(page, DAY1), 'Night walk');
    await expect(walk).toHaveAccessibleName(/^Night walk, .*around 21:30$/);
    expect(await scrollTop()).toBe(held);
    await expect(walk).toBeInViewport();
  });

  test.describe('with a great deal in it', () => {
    const ERRANDS = Array.from({ length: 16 }, (_, i) => `Errand ${i + 1}`);
    function trip(): TripFile {
      const file = tripFile();
      ERRANDS.forEach((title, i) => {
        const id = `ev-errand-${i + 1}`;
        file.state.events[id] = { ...EVENT.souvenirs, id, date: DAY1, pos: `b${String.fromCharCode(97 + i)}`, title, categoryId: null, partId: null };
      });
      return file;
    }
    test.use({ trip: trip() });

    test('a tall "Any time" row is capped, and scrolls by itself while the plan stays where it is', async ({ page }) => {
      await openPlanner(page);
      const scroller = planScroller(page);
      await expect.poll(() => scroller.evaluate((s) => s.scrollTop)).toBe(h(6));
      const shelf = anyTime(page, DAY1);
      await expect(rowTitles(shelf)).toHaveText(ERRANDS);
      const size = await shelf.evaluate((el) => ({ height: el.getBoundingClientRect().height, client: el.clientHeight, full: el.scrollHeight }));
      expect(size.height).toBeLessThanOrEqual(264.5);
      expect(size.full).toBeGreaterThan(size.client + 100);
      // The pinned rows end with it, and the grid still opens at six just under them.
      const at = (await shelf.boundingBox())!;
      expect(Math.abs((await calmBand(page)).pinned - (at.y + at.height))).toBeLessThanOrEqual(1);
      const six = (await grid(page, DAY1).boundingBox())!.y + h(6);
      expect(six - (at.y + at.height)).toBeGreaterThanOrEqual(-1);
      expect(six - (at.y + at.height)).toBeLessThan(20);

      const last = eventRow(shelf, ERRANDS.at(-1)!);
      await expect(last).not.toBeInViewport();
      // A turn of the wheel over it scrolls the row, not the plan.
      await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
      await page.mouse.wheel(0, 120);
      await expect.poll(() => shelf.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
      expect(await scroller.evaluate((s) => s.scrollTop)).toBe(h(6));
      await shelf.evaluate((el) => {
        el.scrollTop = el.scrollHeight;
      });
      await expect(last).toBeInViewport();
      expect(await scroller.evaluate((s) => s.scrollTop)).toBe(h(6));
    });
  });
});

test.describe('with parts of the day turned off', () => {
  function trip(): TripFile {
    const file = tripFile();
    file.state.trip.usesParts = false;
    return file;
  }
  test.use({ trip: trip() });

  test('every block with no clock time is in the "Any time" row, and the fixed ones stay on the grid', async ({ page }) => {
    await openPlanner(page);
    await expect(rowTitles(anyTime(page, DAY1))).toHaveText([TITLE.pontocho]);
    await expect(rowTitles(anyTime(page, DAY2))).toHaveText([TITLE.kiyomizu, TITLE.sannenzaka]);
    await expect(rowTitles(anyTime(page, DAY3))).toHaveText([TITLE.bamboo, TITLE.souvenirs]);
    await expect(rowTitles(grid(page, DAY1))).toHaveText([TITLE.arrive, TITLE.nijo]);
    await expect(rowTitles(grid(page, DAY2))).toHaveText([TITLE.nishiki, TITLE.udon, TITLE.tea]);
    await expect(rowTitles(grid(page, DAY3))).toHaveText([TITLE.inari]);
    await expect(page.locator('.tg-col[data-drop-time] .cal-block[data-loose]')).toHaveCount(0);
    // No parts to name or mark.
    await expect(page.locator('.tg-part')).toHaveCount(0);
    await expect(page.locator('.tg-lines i[data-part]')).toHaveCount(0);
  });
});

test.describe('now', () => {
  test('the line for now is on today\'s column only, at the time it is where the trip is', async ({ page }) => {
    // 12:30 on Tuesday in Kyoto, still Monday evening where the browser is.
    await page.clock.setFixedTime(new Date('2025-04-08T03:30:00Z'));
    await openPlanner(page);
    const now = page.locator('.tg-now');
    await expect(now).toHaveCount(1);
    await expect(grid(page, DAY2).locator('.tg-now')).toHaveCount(1);
    const col = (await grid(page, DAY2).boundingBox())!;
    const line = (await now.boundingBox())!;
    expect(Math.round(line.y - col.y)).toBe(h(12, 30));
    expect(Math.round(line.width)).toBe(Math.round(col.width));
    // With its magenta dot.
    const dot = await now.evaluate((el) => getComputedStyle(el, '::before').backgroundColor);
    expect(dot).not.toBe('rgba(0, 0, 0, 0)');
  });

  test('with today outside the trip there is no line for now', async ({ page }) => {
    await openPlanner(page);
    await expect(grids(page)).toHaveCount(3);
    await expect(page.locator('.tg-now')).toHaveCount(0);
  });
});
