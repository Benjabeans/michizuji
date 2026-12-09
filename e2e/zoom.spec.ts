/**
 * Zooming the timeline: Ctrl (or Cmd) and the wheel over the plan make an hour taller or
 * shorter (web/src/plan/TimeGrid.tsx, `zoomBy` and `hourPxOf` in timeline.ts). An hour is 60px
 * to start with, and anything from 24px to 240px, always an even number. The time under the
 * pointer stays under it, and the page itself does not zoom. The height is kept on this device
 * (`hourPx` in the prefs), and everything on the grid goes by it: where blocks stand, how tall
 * they are, drags and pulls, the slot to add with, the lines between the hours, the line for now.
 *
 * Each day's column says its scale: `data-px` is the height of a minute (hourPx / 60).
 */
import type { Locator, Page } from '@playwright/test';
import type { TripEvent, TripFile } from '@shared';
import { DAY1, DAY2, DAY3, EVENT, NAME, tripFile } from './fixture.ts';
import { bringToMiddle, calmBand, dayName, eventRow, openPlanner, planScroller, rowOf, savedTrip, scrollToTime } from './helpers.ts';
import { expect, PREFS_KEY, test } from './test.ts';
import { hm } from './transit-stub.ts';

test.use({ prefs: { layout: 'plan', calView: 'time' } });

const h = (hours: number, minutes = 0) => hours * 60 + minutes;

/** The fixture's trip, and late on the first evening a walk with a start and no known end. */
function trip(): TripFile {
  const file = tripFile();
  const walk: TripEvent = { ...EVENT.souvenirs, id: 'ev-walk', date: DAY1, pos: 'z', title: 'Night walk', categoryId: null, partId: null, start: h(21) };
  file.state.events[walk.id] = walk;
  return file;
}
test.use({ trip: trip() });

const grid = (page: Page, date: string) => page.getByRole('group', { name: dayName(date), exact: true }).and(page.locator('[data-drop-time]'));
const anyTime = (page: Page, date: string) => page.getByRole('group', { name: `${dayName(date)}, any time`, exact: true });
const dropTime = (page: Page) => page.locator('.drop-line .drop-time');
const scrollTop = (page: Page) => planScroller(page).evaluate((s) => s.scrollTop);

/** How tall an hour is on the grid as drawn, from the first day's `data-px`. */
async function hourPx(page: Page): Promise<number> {
  return Math.round(Number(await grid(page, DAY1).getAttribute('data-px')) * 60);
}
/** The height of an hour kept in the prefs, if any. */
async function savedHourPx(page: Page): Promise<number | undefined> {
  return page.evaluate((key) => (JSON.parse(localStorage.getItem(key) ?? '{}') as { hourPx?: number }).hourPx, PREFS_KEY);
}
/** The prefs as kept, as they are written. */
const savedPrefs = (page: Page) => page.evaluate((key) => localStorage.getItem(key), PREFS_KEY);

/** Turns the wheel `times` times by `dy` with Ctrl held, the pointer at `at`. */
async function zoom(page: Page, at: { x: number; y: number }, dy: number, times = 1): Promise<void> {
  await page.mouse.move(at.x, at.y);
  await page.keyboard.down('Control');
  for (let i = 0; i < times; i++) await page.mouse.wheel(0, dy);
  await page.keyboard.up('Control');
}

/** The point on the screen over a day's column at a time of day, at the scale drawn now. */
async function pointAt(page: Page, date: string, minutes: number): Promise<{ x: number; y: number }> {
  const col = grid(page, date);
  const box = (await col.boundingBox())!;
  const px = Number(await col.getAttribute('data-px'));
  return { x: box.x + box.width / 2, y: box.y + (minutes - Number(await col.getAttribute('data-from'))) * px };
}

/** The time of day at `y` on the screen over a day's column, at the scale drawn now, in minutes (not rounded). */
async function minuteAt(page: Page, date: string, y: number): Promise<number> {
  const col = grid(page, date);
  const box = (await col.boundingBox())!;
  return Number(await col.getAttribute('data-from')) + (y - box.y) / Number(await col.getAttribute('data-px'));
}

/** Notes every wheel event from now on: whether Ctrl was held, and whether the app kept it from the browser. */
async function watchWheels(page: Page): Promise<void> {
  await page.evaluate(() => {
    const seen: { ctrl: boolean; prevented: boolean }[] = [];
    (window as unknown as { wheels: typeof seen }).wheels = seen;
    window.addEventListener('wheel', (e) => seen.push({ ctrl: e.ctrlKey, prevented: e.defaultPrevented }), { passive: true });
  });
}
const wheels = (page: Page) => page.evaluate(() => (window as unknown as { wheels: { ctrl: boolean; prevented: boolean }[] }).wheels);

/** How the page itself is scaled: a browser's own zoom would change these. */
const pageScale = (page: Page) => page.evaluate(() => ({ ratio: window.devicePixelRatio, scale: window.visualViewport?.scale ?? 1, width: document.documentElement.clientWidth }));

/** Where a block (or a slot) stands on its day's grid, as drawn: in px from the top of the column, and in minutes at its scale. */
async function placed(target: Locator): Promise<{ top: number; height: number; start: number; length: number }> {
  return target.evaluate((el) => {
    const item = el.closest('.tg-item') ?? el;
    const col = el.closest<HTMLElement>('.tg-col')!;
    const a = item.getBoundingClientRect();
    const c = col.getBoundingClientRect();
    const px = Number(col.dataset.px);
    return { top: Math.round(a.top - c.top), height: Math.round(a.height), start: Math.round(Number(col.dataset.from) + (a.top - c.top) / px), length: Math.round(a.height / px) };
  });
}

/** The first hour whose line shows under the pinned rows, and how far under them it is, in px. */
async function topHour(page: Page): Promise<{ hour: string; below: number }> {
  const { pinned } = await calmBand(page);
  const { minutes, below } = await page.locator('.tg').evaluate((tg, under) => {
    const col = tg.querySelector<HTMLElement>('.tg-col[data-drop-time]')!;
    const top = col.getBoundingClientRect().top;
    const lines = [...tg.querySelectorAll('.tg-lines i:not([data-half])')].map((i) => i.getBoundingClientRect().top);
    const first = lines.find((y) => y >= under - 0.5)!;
    return { minutes: Math.round((first - top) / Number(col.dataset.px)) + Number(col.dataset.from), below: first - under };
  }, pinned);
  return { hour: hm(minutes), below };
}

test.describe('Ctrl and the wheel', () => {
  test.beforeEach(async ({ page }) => {
    await openPlanner(page);
    await expect.poll(() => scrollTop(page)).toBe(h(6));
  });

  test('away makes the hours taller and toward makes them shorter, from 240px down to 24px, and the page itself does not zoom', async ({ page }) => {
    await watchWheels(page);
    const before = await pageScale(page);
    const at = await pointAt(page, DAY2, h(9));
    expect(await hourPx(page)).toBe(60);

    // A notch away is about a fifth taller, on an even pixel.
    await zoom(page, at, -100);
    await expect.poll(() => hourPx(page)).toBe(74);
    expect(Math.round((await grid(page, DAY1).boundingBox())!.height)).toBe(24 * 74);
    // And one toward brings it back.
    await zoom(page, await pointAt(page, DAY2, h(9)), 100);
    await expect.poll(() => hourPx(page)).toBe(60);

    // It stops at 240px.
    await zoom(page, await pointAt(page, DAY2, h(9)), -100, 12);
    await expect.poll(() => hourPx(page)).toBe(240);
    await zoom(page, await pointAt(page, DAY2, h(9)), -100, 2);
    expect(await hourPx(page)).toBe(240);
    expect(Math.round((await grid(page, DAY1).boundingBox())!.height)).toBe(24 * 240);
    // And at 24px.
    await zoom(page, await pointAt(page, DAY2, h(9)), 100, 16);
    await expect.poll(() => hourPx(page)).toBe(24);
    await zoom(page, await pointAt(page, DAY2, h(9)), 100, 2);
    expect(await hourPx(page)).toBe(24);
    expect(Math.round((await grid(page, DAY1).boundingBox())!.height)).toBe(24 * 24);

    // Every turn reached the page with Ctrl, and none was left to the browser to zoom with.
    const seen = await wheels(page);
    expect(seen.length).toBeGreaterThanOrEqual(34);
    expect(seen.every((w) => w.ctrl && w.prevented)).toBe(true);
    expect(await pageScale(page)).toEqual(before);
  });

  test('do nothing while an edge or a block is held, and the page still does not zoom', async ({ page }) => {
    await watchWheels(page);
    const before = await pageScale(page);
    // The foot of the castle visit (14:00 to 16:00), pulled down half an hour at 60px an hour.
    const item = grid(page, DAY1).locator('.tg-item').filter({ has: eventRow(page, NAME.nijo) });
    const foot = item.locator(':scope > .tg-resize[data-edge="end"]');
    const box0 = (await foot.boundingBox())!;
    await bringToMiddle(page, box0.y + box0.height / 2 + 30);
    const box = (await foot.boundingBox())!;
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x, at.y + 15, { steps: 3 });
    await expect(page.locator('html')).toHaveClass(/\bis-resizing\b/);
    await zoom(page, { x: at.x, y: at.y + 15 }, -100, 3);
    await page.mouse.move(at.x, at.y + 30, { steps: 3 });
    await expect(item.locator(':scope > .tg-resize-tip')).toHaveText('16:30, 2 h 30');
    await page.mouse.up();
    expect(await hourPx(page)).toBe(60);
    await expect.poll(async () => (await savedTrip(page))?.events[EVENT.nijo.id]).toMatchObject({ start: h(14), end: h(16, 30) });

    // A block held to be moved: the drop line says the time at the height it was picked up at.
    const arrive = rowOf(grid(page, DAY1), EVENT.arrive.id);
    const b0 = (await arrive.boundingBox())!;
    await bringToMiddle(page, b0.y + b0.height / 2 + 60);
    const b = (await arrive.boundingBox())!;
    const from = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 6, from.y + 6, { steps: 2 });
    await expect(page.locator('html')).toHaveClass(/\bis-dragging\b/);
    await zoom(page, from, -100, 3);
    await page.mouse.move(from.x, from.y + 60, { steps: 6 });
    await expect(dropTime(page)).toHaveText('11:00');
    await page.keyboard.press('Escape');
    await page.mouse.up();
    expect(await hourPx(page)).toBe(60);

    const seen = (await wheels(page)).filter((w) => w.ctrl);
    expect(seen).toHaveLength(6);
    expect(seen.every((w) => w.prevented)).toBe(true);
    expect(await pageScale(page)).toEqual(before);
    // Let go, the wheel zooms again.
    await zoom(page, await pointAt(page, DAY2, h(9)), -100);
    await expect.poll(() => hourPx(page)).toBe(74);
  });

  test('the time under the pointer stays under it as the hours grow and shrink', async ({ page }) => {
    // Over Tuesday a little after ten, with the grid opened at six.
    const at = await pointAt(page, DAY2, h(10, 20));
    const under = await minuteAt(page, DAY2, at.y);
    await zoom(page, at, -100, 3);
    await expect.poll(() => hourPx(page)).toBeGreaterThan(100);
    expect(await scrollTop(page)).toBeGreaterThan(h(6));
    let now = await pointAt(page, DAY2, under);
    expect(Math.abs(now.y - at.y)).toBeLessThanOrEqual(2);

    await zoom(page, at, 100, 4);
    await expect.poll(() => hourPx(page)).toBeLessThan(60);
    now = await pointAt(page, DAY2, under);
    expect(Math.abs(now.y - at.y)).toBeLessThanOrEqual(2);
  });

  test('over the pinned rows, the hour at the top of the grid in view stays at the top', async ({ page }) => {
    await scrollToTime(page, h(12));
    const { pinned } = await calmBand(page);
    const top = await minuteAt(page, DAY2, pinned);
    const row = (await anyTime(page, DAY2).boundingBox())!;
    await zoom(page, { x: row.x + row.width / 2, y: row.y + row.height / 2 }, -100, 2);
    await expect.poll(() => hourPx(page)).toBeGreaterThan(80);
    const now = await pointAt(page, DAY2, top);
    expect(Math.abs(now.y - pinned)).toBeLessThanOrEqual(2);
  });

  test('many small steps, as a pinch on a trackpad sends, add up', async ({ page }) => {
    const at = await pointAt(page, DAY2, h(10));
    // Thirty steps of 4: each alone is about 4% taller, which would round away to nothing on its own at times.
    await zoom(page, at, -4, 30);
    await expect.poll(() => hourPx(page)).toBeGreaterThanOrEqual(180);
    expect(await hourPx(page)).toBeLessThanOrEqual(200);
  });

  test('a plain wheel scrolls the plan and does not zoom', async ({ page }) => {
    await watchWheels(page);
    const prefs = await savedPrefs(page);
    const at = await pointAt(page, DAY2, h(10));
    await page.mouse.move(at.x, at.y);
    await page.mouse.wheel(0, 300);
    await expect.poll(() => scrollTop(page)).toBeGreaterThan(h(6) + 200);
    expect(await hourPx(page)).toBe(60);
    expect(await savedPrefs(page)).toBe(prefs);
    const seen = await wheels(page);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.some((w) => w.ctrl || w.prevented)).toBe(false);
  });

  test('the height is kept on this device, and after a reload the timeline opens at its hour at that height', async ({ page }) => {
    await zoom(page, await pointAt(page, DAY2, h(10)), -100);
    await expect.poll(() => hourPx(page)).toBe(74);
    await expect.poll(() => savedHourPx(page)).toBe(74);

    await page.reload();
    await expect(grid(page, DAY1)).toBeVisible();
    expect(await hourPx(page)).toBe(74);
    // Opened at six: six hours of 74px down.
    await expect.poll(() => scrollTop(page)).toBe(6 * 74);
    const opened = await topHour(page);
    expect(opened.hour).toBe('06:00');
    expect(opened.below).toBeLessThan(20);
  });
});

test.describe('Ctrl and the wheel in the list', () => {
  test.use({ prefs: { layout: 'plan', calView: 'list' } });

  test('change nothing: they are left to the browser', async ({ page }) => {
    await openPlanner(page);
    await watchWheels(page);
    const prefs = await savedPrefs(page);
    const box = (await planScroller(page).boundingBox())!;
    await zoom(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, -100, 2);
    await expect.poll(async () => (await wheels(page)).length).toBeGreaterThanOrEqual(2);
    const seen = await wheels(page);
    expect(seen.every((w) => w.ctrl && !w.prevented)).toBe(true);
    expect(await savedPrefs(page)).toBe(prefs);
    expect(await savedHourPx(page)).toBeUndefined();
  });
});

test.describe('a height kept from before', () => {
  for (const [kept, read] of [
    [9000, 240],
    [3, 24],
    [61, 62],
    [97, 98],
  ] as const) {
    test.describe(`of ${kept}px`, () => {
      test.use({ prefs: { layout: 'plan', calView: 'time', hourPx: kept } });

      test(`is read as ${read}px`, async ({ page }) => {
        await openPlanner(page);
        await expect(grid(page, DAY1)).toBeVisible();
        expect(await hourPx(page)).toBe(read);
        expect(Math.round((await grid(page, DAY1).boundingBox())!.height)).toBe(24 * read);
        await expect.poll(() => scrollTop(page)).toBe(6 * read);
      });
    });
  }
});

test.describe('zoomed in to 120px an hour', () => {
  test.use({ prefs: { layout: 'plan', calView: 'time', hourPx: 120 } });

  test.beforeEach(async ({ page }) => {
    await openPlanner(page);
    await expect.poll(() => scrollTop(page)).toBe(6 * 120);
  });

  test('a block stands at its time and is as tall as it is long; one with no end is half an hour tall', async ({ page }) => {
    expect(await hourPx(page)).toBe(120);
    expect(Math.round((await grid(page, DAY1).boundingBox())!.height)).toBe(24 * 120);
    expect(await placed(eventRow(grid(page, DAY3), NAME.inari))).toEqual({ top: h(7, 30) * 2, height: 240, start: h(7, 30), length: 120 });
    expect(await placed(eventRow(grid(page, DAY2), NAME.tea))).toEqual({ top: h(15) * 2, height: 120, start: h(15), length: 60 });
    expect(await placed(eventRow(grid(page, DAY1), 'Night walk'))).toEqual({ top: h(21) * 2, height: 60, start: h(21), length: 30 });
  });

  test('a block dragged down by an hour\'s height moves an hour later, and the drop line says so', async ({ page }) => {
    const arrive = rowOf(grid(page, DAY1), EVENT.arrive.id);
    // Brought to the middle with room under it for the move.
    const box0 = (await arrive.boundingBox())!;
    await bringToMiddle(page, box0.y + box0.height / 2 + 60);
    const box = (await arrive.boundingBox())!;
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 3, from.y + 3);
    await page.mouse.move(from.x + 6, from.y + 6, { steps: 2 });
    await expect(page.locator('html')).toHaveClass(/\bis-dragging\b/);
    await page.mouse.move(from.x, from.y, { steps: 2 });
    await expect(dropTime(page)).toHaveText('10:00');
    const band = await calmBand(page);
    expect(from.y + 120).toBeLessThan(band.bottom);
    await page.mouse.move(from.x, from.y + 120, { steps: 6 });
    await expect(dropTime(page)).toHaveText('11:00');
    // A quarter of an hour is 30px here: 14px more is still eleven, 16px more a quarter past.
    await page.mouse.move(from.x, from.y + 134);
    await expect(dropTime(page)).toHaveText('11:00');
    await page.mouse.move(from.x, from.y + 136);
    await expect(dropTime(page)).toHaveText('11:15');
    await page.mouse.move(from.x, from.y + 120);
    await expect(dropTime(page)).toHaveText('11:00');
    await page.mouse.up();
    await expect(page.locator('html')).not.toHaveClass(/\bis-dragging\b/);

    await expect(arrive).toHaveAccessibleName(/, at 11:00,/);
    expect(await placed(arrive)).toMatchObject({ start: h(11), length: 30, height: 60 });
    await expect.poll(async () => (await savedTrip(page))?.events[EVENT.arrive.id]).toMatchObject({ start: h(11), end: h(11, 30) });
  });

  test('the foot of a block pulled down by half an hour\'s height ends it half an hour later', async ({ page }) => {
    const item = grid(page, DAY1).locator('.tg-item').filter({ has: eventRow(page, NAME.nijo) });
    const foot = item.locator(':scope > .tg-resize[data-edge="end"]');
    const box0 = (await foot.boundingBox())!;
    await bringToMiddle(page, box0.y + box0.height / 2 + 30);
    const box = (await foot.boundingBox())!;
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x, at.y + 60, { steps: 6 });
    await expect(item.locator(':scope > .tg-resize-tip')).toHaveText('16:30, 2 h 30');
    await page.mouse.up();
    await expect(page.locator('html')).not.toHaveClass(/\bis-resizing\b/);
    await expect(eventRow(grid(page, DAY1), NAME.nijo).locator('.cal-time small')).toHaveText('16:30');
    expect(await placed(eventRow(grid(page, DAY1), NAME.nijo))).toMatchObject({ start: h(14), length: 150, height: 300 });
    await expect.poll(async () => (await savedTrip(page))?.events[EVENT.nijo.id]).toMatchObject({ start: h(14), end: h(16, 30) });
  });

  test('the slot under the pointer stands at its time and is half an hour tall', async ({ page }) => {
    await scrollToTime(page, h(8));
    const at = await pointAt(page, DAY1, h(8, 20));
    await page.mouse.move(at.x, at.y);
    const eight = grid(page, DAY1).getByRole('button', { name: 'Add an event at 08:00' });
    await expect(eight).toBeVisible();
    expect(await placed(eight)).toEqual({ top: h(8) * 2, height: 60, start: h(8), length: 30 });
    await page.mouse.move(at.x, (await pointAt(page, DAY1, h(8, 40))).y);
    await expect(grid(page, DAY1).getByRole('button', { name: 'Add an event at 08:30' })).toBeVisible();
  });

  test('half hours and quarters are dotted between the hours', async ({ page }) => {
    const lines = await page.locator('.tg').evaluate((tg) => {
      const top = tg.querySelector('.tg-col[data-drop-time]')!.getBoundingClientRect().top;
      const all = [...tg.querySelectorAll('.tg-lines i')];
      const at = (i: Element) => Math.round(i.getBoundingClientRect().top - top);
      return { hours: all.filter((i) => !i.hasAttribute('data-half')).map(at), between: all.filter((i) => i.hasAttribute('data-half')).map(at).sort((a, b) => a - b) };
    });
    expect(lines.hours).toEqual(Array.from({ length: 25 }, (_, i) => i * 120));
    expect(lines.between).toEqual(Array.from({ length: 24 }, (_, i) => [30, 60, 90].map((d) => i * 120 + d)).flat());
  });

  test('the "Any time" row stays pinned under the day headings, and the grid opens at six just under it', async ({ page }) => {
    const opened = await topHour(page);
    expect(opened.hour).toBe('06:00');
    expect(opened.below).toBeLessThan(20);
    const headings = planScroller(page).locator(':scope > [data-pinned]');
    const under = (await headings.boundingBox())!;
    const row = anyTime(page, DAY1);
    const at = (await row.boundingBox())!;
    expect(Math.abs(at.y - (under.y + under.height))).toBeLessThanOrEqual(1);
    await scrollToTime(page, h(20));
    expect(await scrollTop(page)).toBeGreaterThan(h(14) * 2);
    expect(Math.abs((await row.boundingBox())!.y - at.y)).toBeLessThanOrEqual(1);
    expect(Math.abs((await calmBand(page)).pinned - (at.y + at.height))).toBeLessThanOrEqual(1);
  });

  test('the line for now is at its minute at this height', async ({ page }) => {
    // 12:30 on Tuesday in Kyoto.
    await page.clock.setFixedTime(new Date('2025-04-08T03:30:00Z'));
    await page.reload();
    const now = page.locator('.tg-now');
    await expect(now).toHaveCount(1);
    await expect(grid(page, DAY2).locator('.tg-now')).toHaveCount(1);
    const col = (await grid(page, DAY2).boundingBox())!;
    const line = (await now.boundingBox())!;
    expect(Math.round(line.y - col.y)).toBe(h(12, 30) * 2);
  });
});

test.describe('at 60px an hour', () => {
  test('half hours are dotted between the hours, and no quarters', async ({ page }) => {
    await openPlanner(page);
    const between = await page.locator('.tg').evaluate((tg) => {
      const top = tg.querySelector('.tg-col[data-drop-time]')!.getBoundingClientRect().top;
      return [...tg.querySelectorAll('.tg-lines i[data-half]')].map((i) => Math.round(i.getBoundingClientRect().top - top)).sort((a, b) => a - b);
    });
    expect(between).toEqual(Array.from({ length: 24 }, (_, i) => i * 60 + 30));
  });
});

test.describe('zoomed out to 30px an hour', () => {
  test.use({ prefs: { layout: 'plan', calView: 'time', hourPx: 30 } });

  test.beforeEach(async ({ page }) => {
    await openPlanner(page);
    await expect.poll(() => scrollTop(page)).toBe(6 * 30);
  });

  test('only the hours have lines, and a block with no end is still 30px tall', async ({ page }) => {
    await expect(page.locator('.tg-lines i[data-half]')).toHaveCount(0);
    await expect(page.locator('.tg-lines i:not([data-half])')).toHaveCount(25);
    expect(await placed(eventRow(grid(page, DAY1), 'Night walk'))).toMatchObject({ top: h(21) / 2, height: 30 });
    expect(await placed(eventRow(grid(page, DAY3), NAME.inari))).toMatchObject({ top: h(7, 30) / 2, height: 60 });
  });

  test('the slot under the pointer is a whole hour, and pressing it makes an hour-long block', async ({ page }) => {
    const at = await pointAt(page, DAY1, h(8, 40));
    await page.mouse.move(at.x, at.y);
    const eight = grid(page, DAY1).getByRole('button', { name: 'Add an event at 08:00' });
    await expect(eight).toBeVisible();
    expect(await placed(eight)).toEqual({ top: h(8) / 2, height: 30, start: h(8), length: 60 });
    await eight.click();
    const added = grid(page, DAY1).locator('.cal-block[aria-pressed="true"]');
    await expect(added).toHaveAccessibleName(/, around 08:00$/);
    const id = (await added.getAttribute('data-event-id'))!;
    await expect.poll(async () => (await savedTrip(page))?.events[id]).toMatchObject({ date: DAY1, start: h(8), end: null, estMin: 60, flexible: true });
    expect(await placed(added)).toMatchObject({ start: h(8), length: 60, height: 30 });
  });
});
