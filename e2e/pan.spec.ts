import type { Locator, Page } from '@playwright/test';
import { DAY1, DAY2, DAY3, DAY4, NAME, PLACE, STAY } from './fixture.ts';
import { calmBand, dayColumn, dayName, drag, eventRow, openMenu, openPlanner, panel, part, pin, startAdding, stubMapSearch } from './helpers.ts';
import { expect, test } from './test.ts';

/**
 * Sliding the plan sideways between days (web/src/plan/pan.ts): with the left and right arrow
 * keys, the header's "Earlier days" and "Later days", by dragging the calendar, or with a
 * sideways wheel (two fingers on a trackpad, Shift and a mouse wheel). The days slide and come
 * to rest on a day.
 *
 * At rest the plan's scroller (`[data-drag-scroll]`) draws exactly the window's days, a header
 * cell (`[data-drop-day]`) each. While it slides it carries `data-panning` and `--pan-x`, and
 * draws the days coming into view as well. The tests watch that from inside the page, frame by
 * frame, since a slide is over in about a quarter of a second.
 *
 * The fixture has four days; `daysShown` keeps the window to one or two so there is room to move.
 */

type View = 'list' | 'time';

/** What the plan looked like on one frame. */
interface Frame {
  panning: boolean;
  /** Day header cells drawn. */
  days: number;
  /** `--pan-x`, in px: how far the days are shifted right. */
  x: number;
  /** The left edge of the timeline's first hour label, and the top of its grid. Null in the list. */
  hour: number | null;
  grid: number | null;
  /** How far the plan is scrolled down, in px. */
  top: number;
}

interface Seen {
  frames: Frame[];
  /** How many times `data-panning` came or went on the scroller, even within one task. */
  panningChanges: number;
  /** The `html` classes of a gesture that were on at some point: is-panning, is-dragging, is-resizing. */
  classes: string[];
}

const scroller = (page: Page) => page.locator('[data-drag-scroll]');
const dayCells = (page: Page) => page.locator('[data-drop-day]');

/** From now on, notes on every frame how the plan looks, and every time it starts or stops sliding. */
async function watchPlan(page: Page): Promise<void> {
  await expect(dayCells(page).first()).toBeVisible();
  await page.evaluate(() => {
    const box = document.querySelector<HTMLElement>('[data-drag-scroll]')!;
    const seen: Seen = { frames: [], panningChanges: 0, classes: [] };
    (window as unknown as { planSeen: Seen }).planSeen = seen;
    new MutationObserver((list) => {
      seen.panningChanges += list.length;
    }).observe(box, { attributes: true, attributeFilter: ['data-panning'] });
    new MutationObserver(() => {
      for (const c of ['is-panning', 'is-dragging', 'is-resizing']) if (document.documentElement.classList.contains(c) && !seen.classes.includes(c)) seen.classes.push(c);
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    const frame = () => {
      const hour = document.querySelector('.tg-hour');
      const grid = document.querySelector('.tg-col[data-drop-time]');
      seen.frames.push({
        panning: box.hasAttribute('data-panning'),
        days: box.querySelectorAll('[data-drop-day]').length,
        x: parseFloat(box.style.getPropertyValue('--pan-x') || '0'),
        hour: hour ? hour.getBoundingClientRect().left : null,
        grid: grid ? grid.getBoundingClientRect().top : null,
        top: box.scrollTop,
      });
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
}

async function seenSoFar(page: Page): Promise<Seen> {
  return page.evaluate(() => {
    const seen = (window as unknown as { planSeen: Seen }).planSeen;
    return { frames: [...seen.frames], panningChanges: seen.panningChanges, classes: [...seen.classes] };
  });
}

/** Forgets what was seen so far. */
async function forget(page: Page): Promise<void> {
  await page.evaluate(() => {
    const seen = (window as unknown as { planSeen: Seen }).planSeen;
    seen.frames.length = 0;
    seen.panningChanges = 0;
    seen.classes.length = 0;
  });
}

/** Lets the page draw a few frames, so whatever a key or a release set going has begun. */
async function frames(page: Page, n = 3): Promise<void> {
  await page.evaluate(
    (count) =>
      new Promise<void>((done) => {
        let left = count;
        const tick = () => (--left <= 0 ? done() : requestAnimationFrame(tick));
        requestAnimationFrame(tick);
      }),
    n,
  );
}

/** The days the plan shows while it is at rest, in order; null while it slides. */
async function restingDays(page: Page): Promise<string[] | null> {
  return scroller(page).evaluate((box) => (box.hasAttribute('data-panning') ? null : [...box.querySelectorAll<HTMLElement>('[data-drop-day]')].map((el) => el.dataset.dropDay!)));
}

/** Waits for the plan to come to rest showing these days. */
async function restsOn(page: Page, days: string[]): Promise<void> {
  await expect.poll(() => restingDays(page), { message: `the plan at rest on ${days.join(', ')}` }).toEqual(days);
}

/** Checks the plan did not move at all: still these days, and it never started to slide. */
async function stayedOn(page: Page, days: string[]): Promise<void> {
  await frames(page);
  expect(await restingDays(page)).toEqual(days);
  expect((await seenSoFar(page)).panningChanges, 'the plan started to slide').toBe(0);
}

/** The width of a day, as its header cell is drawn. */
async function dayWidth(page: Page): Promise<number> {
  return (await dayCells(page).first().boundingBox())!.width;
}

/** The day marked in the header (the day on the map). */
const selectedDay = (page: Page) => page.locator('[data-drop-day]').filter({ has: page.locator(':scope > button[aria-pressed="true"]') });

type Point = { x: number; y: number };

/**
 * A spot on the bare calendar, to drag it by: the first part heading of the day in the list; on
 * the timeline, the highest spot in view on the day's grid with no block on it.
 */
async function bareSpot(page: Page, view: View, date: string): Promise<Point> {
  if (view === 'list') {
    const box = (await dayColumn(page, date).getByRole('heading').first().boundingBox())!;
    return { x: box.x + 12, y: box.y + box.height / 2 };
  }
  const grid = page.getByRole('group', { name: dayName(date), exact: true }).and(page.locator('[data-drop-time]'));
  await expect(grid).toBeVisible();
  const spot = await grid.evaluate((col) => {
    const box = col.getBoundingClientRect();
    const view = col.closest('[data-drag-scroll]')!.getBoundingClientRect();
    const x = box.left + box.width / 2;
    for (let y = Math.max(box.top, view.top) + 10; y < Math.min(box.bottom, view.bottom) - 10; y += 8) {
      const at = document.elementFromPoint(x, y);
      // The bare grid is .tg-slots; under a mouse it shows a slot to add an event at.
      if (at && col.contains(at) && (at.matches('.tg-slots') || at.closest('.tg-slot'))) return { x, y };
    }
    return null;
  });
  expect(spot, `a bare spot on ${date}'s grid`).not.toBeNull();
  return spot!;
}

/** What is under a point on the page: the closest element that matches one of these, by its selector, or null. */
async function under(page: Page, at: Point, selectors: string[]): Promise<string | null> {
  return page.evaluate(({ x, y, selectors }) => {
    const hit = document.elementFromPoint(x, y);
    return selectors.find((s) => hit?.closest(s)) ?? null;
  }, { ...at, selectors });
}

/**
 * Drags the mouse from `at` by `dx` and `dy`: first a short way, so the drag is under way, then
 * the rest in a few steps. With `hold` the pointer rests before it lets go, as a person placing
 * the plan does (pan.ts takes a release 80 ms or more after the last move as placed, not thrown);
 * without it, it lets go while still moving: a flick.
 */
async function sweep(page: Page, at: Point, dx: number, dy: number, { hold }: { hold: boolean }): Promise<void> {
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  const first = Math.min(1, 10 / Math.hypot(dx, dy));
  await page.mouse.move(at.x + dx * first, at.y + dy * first);
  await page.mouse.move(at.x + dx, at.y + dy, { steps: 4 });
  // The rest is the gesture itself, not a wait for the page.
  if (hold) await page.waitForTimeout(200);
  await page.mouse.up();
}

/** How far the plan is scrolled down, and how much further down it can go, in px. */
const scrolled = (page: Page) => scroller(page).evaluate((box) => ({ top: box.scrollTop, room: box.scrollHeight - box.clientHeight - box.scrollTop }));

/** Puts the mouse over the middle of the plan, under its pinned rows, where the wheel is turned. */
async function overPlan(page: Page): Promise<void> {
  const box = (await scroller(page).boundingBox())!;
  const { pinned } = await calmBand(page);
  await page.mouse.move(box.x + box.width / 2, (pinned + box.y + box.height) / 2);
}

/**
 * Turns the wheel as two fingers on a trackpad do: `dx` and `dy` px in all (`dx` above 0 is
 * towards later days, `dy` above 0 down the plan), in `steps` small turns about a frame apart.
 * The gesture is over once the wheel has been still for 120 ms; pan.ts then lets the days come
 * to rest.
 */
async function trackpad(page: Page, dx: number, dy: number, steps = 8): Promise<void> {
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(dx / steps, dy / steps);
    await page.waitForTimeout(16);
  }
}

for (const view of ['list', 'time'] as const) {
  test.describe(view === 'list' ? 'in the list' : 'on the timeline', () => {
    test.use({ prefs: { layout: 'plan', calView: view, daysShown: 2 } });

    test.beforeEach(async ({ page }) => {
      await openPlanner(page);
      await watchPlan(page);
      await restsOn(page, [DAY1, DAY2]);
    });

    test('the right and left arrow keys move the plan a day at a time, and do nothing at the first and last day', async ({ page }) => {
      await page.keyboard.press('ArrowLeft');
      await stayedOn(page, [DAY1, DAY2]);

      await page.keyboard.press('ArrowRight');
      await restsOn(page, [DAY2, DAY3]);
      await page.keyboard.press('ArrowRight');
      await restsOn(page, [DAY3, DAY4]);
      await forget(page);
      await page.keyboard.press('ArrowRight');
      await stayedOn(page, [DAY3, DAY4]);

      await page.keyboard.press('ArrowLeft');
      await restsOn(page, [DAY2, DAY3]);
    });

    test('two quick presses move two days', async ({ page }) => {
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowRight');
      await restsOn(page, [DAY3, DAY4]);
      // One slide, not a jump and a slide.
      expect((await seenSoFar(page)).panningChanges).toBe(2);
    });

    test('a key slides the days: for a moment the next day is drawn beside them and the plan is marked as sliding, then only the window\'s days are left', async ({ page }) => {
      await page.keyboard.press('ArrowRight');
      await restsOn(page, [DAY2, DAY3]);
      await frames(page);
      const seen = (await seenSoFar(page)).frames;
      const sliding = seen.filter((f) => f.panning);
      expect(sliding.length, 'frames drawn while sliding').toBeGreaterThan(2);
      expect(Math.max(...sliding.map((f) => f.days))).toBeGreaterThan(2);
      // On its way it was somewhere between where it was and a day on.
      const width = await dayWidth(page);
      expect(sliding.some((f) => f.x < -width * 0.2 && f.x > -width * 0.8)).toBe(true);
      const last = seen.at(-1)!;
      expect(last).toMatchObject({ panning: false, days: 2, x: 0 });
    });

    // Every frame, the first one too: an early frame once eased backwards from a time before the slide began.
    test('a slide only ever moves towards the day it is going to', async ({ page }) => {
      await page.keyboard.press('ArrowRight');
      await restsOn(page, [DAY2, DAY3]);
      const xs = (await seenSoFar(page)).frames.filter((f) => f.panning).map((f) => f.x);
      expect(xs.filter((x) => x > 0.5), 'frames shifted the wrong way').toEqual([]);
      xs.slice(1).forEach((x, i) => expect(x, `frame ${i + 1} went back`).toBeLessThanOrEqual(xs[i]! + 0.5));
    });

    test('"Earlier days" and "Later days" slide the same way, and are off at the ends', async ({ page }) => {
      const earlier = page.getByRole('button', { name: 'Earlier days' });
      const later = page.getByRole('button', { name: 'Later days' });
      await expect(earlier).toBeDisabled();
      await later.click();
      await restsOn(page, [DAY2, DAY3]);
      expect((await seenSoFar(page)).frames.some((f) => f.panning && f.days > 2)).toBe(true);
      await later.click();
      await restsOn(page, [DAY3, DAY4]);
      await expect(later).toBeDisabled();
      await expect(earlier).toBeEnabled();
      await earlier.click();
      await restsOn(page, [DAY2, DAY3]);
    });

    test('the keys work with a block or a button in the plan focused, and modifier keys with the arrows are left alone', async ({ page }) => {
      const block = eventRow(page, NAME.nijo);
      await block.focus();
      await page.keyboard.press('ArrowRight');
      await restsOn(page, [DAY2, DAY3]);
      await page.getByRole('button', { name: 'Edit Tue 8' }).focus();
      await page.keyboard.press('ArrowLeft');
      await restsOn(page, [DAY1, DAY2]);

      await forget(page);
      for (const key of ['Alt+ArrowRight', 'Shift+ArrowRight', 'Control+ArrowRight', 'Meta+ArrowRight']) {
        await page.keyboard.press(key);
        await stayedOn(page, [DAY1, DAY2]);
      }
    });

    test('typing in the add box, the arrows move the caret and the plan stays', async ({ page }) => {
      await stubMapSearch(page);
      let box: Locator;
      if (view === 'list') {
        box = await startAdding(dayColumn(page, DAY1));
      } else {
        const row = page.getByRole('group', { name: `${dayName(DAY1)}, any time`, exact: true });
        await row.getByRole('button', { name: `Add to ${dayName(DAY1)}` }).click();
        box = row.getByRole('combobox', { name: 'Add to this day' });
        await expect(box).toBeFocused();
      }
      await box.fill('Tea');
      await forget(page);
      await page.keyboard.press('ArrowLeft');
      await stayedOn(page, [DAY1, DAY2]);
      expect(await box.evaluate((el) => (el as HTMLInputElement).selectionStart)).toBe(2);
      await page.keyboard.press('ArrowRight');
      await stayedOn(page, [DAY1, DAY2]);
      expect(await box.evaluate((el) => (el as HTMLInputElement).selectionStart)).toBe(3);
    });

    test('with the focus in an open event menu the arrows leave the plan alone', async ({ page }) => {
      const sheet = await openMenu(page, NAME.nijo);
      await sheet.getByRole('button', { name: 'Close' }).focus();
      await forget(page);
      await page.keyboard.press('ArrowRight');
      await stayedOn(page, [DAY1, DAY2]);
      await expect(sheet).toBeVisible();
    });

    test('dragging the bare calendar more than half a day sideways moves on a day; less than half, placed, goes back', async ({ page }) => {
      const width = await dayWidth(page);
      await sweep(page, await bareSpot(page, view, DAY2), -width * 0.7, 6, { hold: true });
      await restsOn(page, [DAY2, DAY3]);
      expect((await seenSoFar(page)).classes).toContain('is-panning');
      await expect(page.locator('html')).not.toHaveClass(/\bis-panning\b/);

      await sweep(page, await bareSpot(page, view, DAY2), width * 0.3, -4, { hold: true });
      await restsOn(page, [DAY2, DAY3]);
      await sweep(page, await bareSpot(page, view, DAY3), width * 0.7, 0, { hold: true });
      await restsOn(page, [DAY1, DAY2]);
    });

    test('past the first or the last day the plan gives only a little, and comes back', async ({ page }) => {
      const at = await bareSpot(page, view, DAY1);
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
      await page.mouse.move(at.x + 10, at.y);
      await page.mouse.move(at.x + 110, at.y, { steps: 4 });
      // A hundred pixels pulled, thirty given.
      await expect.poll(() => scroller(page).evaluate((box) => parseFloat(box.style.getPropertyValue('--pan-x')))).toBeCloseTo(30, 0);
      await page.mouse.up();
      await restsOn(page, [DAY1, DAY2]);

      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowRight');
      await restsOn(page, [DAY3, DAY4]);
      const end = await bareSpot(page, view, DAY4);
      await page.mouse.move(end.x, end.y);
      await page.mouse.down();
      await page.mouse.move(end.x - 10, end.y);
      await page.mouse.move(end.x - 110, end.y, { steps: 4 });
      await expect.poll(() => scroller(page).evaluate((box) => parseFloat(box.style.getPropertyValue('--pan-x')))).toBeCloseTo(-30, 0);
      await page.mouse.up();
      await restsOn(page, [DAY3, DAY4]);
    });

    test('the click that ends a drag started on a day\'s header does not choose that day', async ({ page }) => {
      await expect(selectedDay(page)).toHaveAttribute('data-drop-day', DAY1);
      const header = (await dayCells(page).nth(1).boundingBox())!;
      await sweep(page, { x: header.x + header.width / 2, y: header.y + 20 }, -60, 0, { hold: true });
      await restsOn(page, [DAY1, DAY2]);
      expect((await seenSoFar(page)).classes).toContain('is-panning');
      await expect(selectedDay(page)).toHaveAttribute('data-drop-day', DAY1);
      // A plain click there still does.
      await page.mouse.click(header.x + header.width / 2, header.y + 20);
      await expect(selectedDay(page)).toHaveAttribute('data-drop-day', DAY2);
    });

    test('a mostly up-and-down drag does not slide the plan', async ({ page }) => {
      const header = (await dayCells(page).nth(1).boundingBox())!;
      await sweep(page, { x: header.x + header.width / 2, y: header.y + 20 }, 20, 90, { hold: true });
      await stayedOn(page, [DAY1, DAY2]);
      expect((await seenSoFar(page)).classes).not.toContain('is-panning');
    });

    test('a drag that starts on a block moves the block, not the plan', async ({ page }) => {
      if (view === 'list') {
        await drag(page, eventRow(dayColumn(page, DAY1), NAME.pontocho), eventRow(part(dayColumn(page, DAY2), 'Morning'), NAME.sannenzaka), 'bottom');
        await expect(eventRow(part(dayColumn(page, DAY2), 'Morning'), NAME.pontocho)).toBeVisible();
      } else {
        const grid = (date: string) => page.getByRole('group', { name: dayName(date), exact: true }).and(page.locator('[data-drop-time]'));
        const arrive = grid(DAY1).locator(`.cal-block[data-event-id="ev-arrive"]`);
        await drag(page, arrive, async () => {
          const box = (await grid(DAY2).boundingBox())!;
          const from = Number(await grid(DAY2).getAttribute('data-from'));
          return { x: box.x + box.width / 2, y: box.y + 9 * 60 - from + 14 };
        });
        await expect(grid(DAY2).locator(`.cal-block[data-event-id="ev-arrive"]`)).toHaveAccessibleName(/, at 09:00,/);
      }
      const seen = await seenSoFar(page);
      expect(seen.classes).toContain('is-dragging');
      expect(seen.classes).not.toContain('is-panning');
      await stayedOn(page, [DAY1, DAY2]);
    });
  });

  test.describe(view === 'list' ? 'in the list, by the wheel' : 'on the timeline, by the wheel', () => {
    test.use({ prefs: { layout: 'plan', calView: view, daysShown: 2 } });

    test.beforeEach(async ({ page }) => {
      await openPlanner(page);
      await watchPlan(page);
      await restsOn(page, [DAY1, DAY2]);
      await overPlan(page);
    });

    test('a short sideways nudge moves on a day; a slighter one goes back', async ({ page }) => {
      const width = await dayWidth(page);
      await trackpad(page, width * 0.3, 0, 4);
      await restsOn(page, [DAY2, DAY3]);
      // The days followed the wheel three tenths of a day along, then went on by themselves.
      const xs = (await seenSoFar(page)).frames.filter((f) => f.panning).map((f) => f.x);
      expect(xs.some((x) => Math.abs(x + width * 0.3) < 1), 'the days followed the wheel').toBe(true);
      expect(xs.filter((x) => x > 0.5), 'frames shifted the wrong way').toEqual([]);

      // A tenth of a day is short of a nudge: the days slide a little, and come back.
      await forget(page);
      await trackpad(page, -width * 0.1, 0, 2);
      await restsOn(page, [DAY2, DAY3]);
      expect((await seenSoFar(page)).frames.some((f) => f.panning && f.x > width * 0.05)).toBe(true);

      await trackpad(page, -width * 0.3, 0, 4);
      await restsOn(page, [DAY1, DAY2]);
    });

    test('past the first or the last day the wheel moves the plan only a little, and it comes back', async ({ page }) => {
      await trackpad(page, -100, 0, 4);
      await restsOn(page, [DAY1, DAY2]);
      // A hundred pixels turned, thirty given.
      expect(Math.max(...(await seenSoFar(page)).frames.map((f) => f.x))).toBeCloseTo(30, 0);

      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowRight');
      await restsOn(page, [DAY3, DAY4]);
      await forget(page);
      // However far it is turned: a day and a half, and less than half a day given.
      const width = await dayWidth(page);
      await trackpad(page, width * 1.5, 0, 8);
      await restsOn(page, [DAY3, DAY4]);
      expect(Math.min(...(await seenSoFar(page)).frames.map((f) => f.x)) + width * 0.45).toBeCloseTo(0, 0);
    });

    test('turned up and down, a little sideways too, the wheel scrolls the plan and slides nothing', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 480 });
      await overPlan(page);
      const start = await scrolled(page);
      expect(start.room, 'room to scroll down').toBeGreaterThan(150);
      await forget(page);
      await trackpad(page, 25, 150, 6);
      await expect.poll(async () => (await scrolled(page)).top).toBeGreaterThan(start.top + 100);
      await stayedOn(page, [DAY1, DAY2]);
    });

    test('turned sideways, a little up and down too, the wheel slides the plan and never scrolls it', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 480 });
      await overPlan(page);
      const start = await scrolled(page);
      expect(start.room, 'room to scroll down').toBeGreaterThan(100);
      const width = await dayWidth(page);
      await forget(page);
      await trackpad(page, width * 0.6, 60, 6);
      await restsOn(page, [DAY2, DAY3]);
      const sliding = (await seenSoFar(page)).frames.filter((f) => f.panning);
      expect(sliding.length, 'frames drawn while sliding').toBeGreaterThan(2);
      expect(sliding.map((f) => f.top).filter((top) => top !== start.top), 'the plan scrolled while it slid').toEqual([]);
    });

    test('Shift and a wheel turned up and down slide the plan, as a mouse does it', async ({ page }) => {
      const width = await dayWidth(page);
      const start = await scrolled(page);
      await page.keyboard.down('Shift');
      await trackpad(page, 0, width * 0.6, 3);
      await page.keyboard.up('Shift');
      await restsOn(page, [DAY2, DAY3]);
      const sliding = (await seenSoFar(page)).frames.filter((f) => f.panning);
      expect(sliding.map((f) => f.top).filter((top) => top !== start.top), 'the plan scrolled while it slid').toEqual([]);

      await page.keyboard.down('Shift');
      await trackpad(page, 0, -width * 0.6, 3);
      await page.keyboard.up('Shift');
      await restsOn(page, [DAY1, DAY2]);
    });

    // page.mouse.wheel only ever counts in pixels: these wheels are sent from inside the page.
    test('a wheel that counts in lines, as Firefox\'s does with a mouse, slides the plan forty pixels a line', async ({ page }) => {
      const width = await dayWidth(page);
      const first = await scroller(page).evaluate(async (box, turns) => {
        const turn = () => box.dispatchEvent(new WheelEvent('wheel', { deltaX: 3, deltaMode: WheelEvent.DOM_DELTA_LINE, bubbles: true, cancelable: true }));
        const kept = !turn();
        const x = parseFloat(box.style.getPropertyValue('--pan-x'));
        for (let i = 1; i < turns; i++) {
          await new Promise((done) => setTimeout(done, 16));
          turn();
        }
        return { kept, x };
      }, Math.ceil((width * 0.6) / 120));
      // Three lines, 120px; the browser was kept from doing anything with it.
      expect(first).toEqual({ kept: true, x: -120 });
      await restsOn(page, [DAY2, DAY3]);
    });

    test('a sideways wheel while a key\'s slide is on its way takes the days on from where they are', async ({ page }) => {
      const width = await dayWidth(page);
      // Caught a third of a day along, a turn of 20px, then on to just short of two days along.
      const caught = scroller(page).evaluate(async (box, width) => {
        const x = () => parseFloat(box.style.getPropertyValue('--pan-x') || '0');
        await new Promise<void>((done) => {
          const tick = () => (x() < -width / 3 ? done() : requestAnimationFrame(tick));
          requestAnimationFrame(tick);
        });
        const turn = (deltaX: number) => box.dispatchEvent(new WheelEvent('wheel', { deltaX, bubbles: true, cancelable: true }));
        const from = x();
        turn(20);
        const to = x();
        const rest = width * 1.8 + from - 20;
        for (let i = 0; i < 4; i++) {
          await new Promise((done) => setTimeout(done, 16));
          turn(rest / 4);
        }
        return { from, to };
      }, width);
      await page.keyboard.press('ArrowRight');
      const { from, to } = await caught;
      expect(from).toBeLessThan(-width / 3);
      expect(from).toBeGreaterThan(-width * 0.75);
      expect(to).toBeCloseTo(from - 20, 1);
      // Where the key was taking them, a day on, the wheel took them on to nearly two.
      await restsOn(page, [DAY3, DAY4]);
    });

    if (view === 'time') {
      test('Ctrl or Cmd and the wheel still zoom the timeline, and slide nothing, however sideways the wheel goes', async ({ page }) => {
        const width = await dayWidth(page);
        const hourPx = async () => Number(await page.locator('.tg-col[data-drop-time]').first().getAttribute('data-px')) * 60;
        expect(await hourPx()).toBe(60);
        for (const key of ['Control', 'Meta']) {
          const was = await hourPx();
          await forget(page);
          await page.keyboard.down(key);
          await trackpad(page, width * 0.6, -60, 3);
          await page.keyboard.up(key);
          await expect.poll(hourPx, `${key} and the wheel zoom in`).toBeGreaterThan(was);
          await stayedOn(page, [DAY1, DAY2]);
        }
      });
    }
  });

  test.describe(view === 'list' ? 'in the list, one day at a time' : 'on the timeline, one day at a time', () => {
    test.use({ prefs: { layout: 'plan', calView: view, daysShown: 1 } });

    test.beforeEach(async ({ page }) => {
      await openPlanner(page);
      await watchPlan(page);
      await restsOn(page, [DAY1]);
    });

    test('a quick short flick moves on a day, where the same drag placed goes back', async ({ page }) => {
      await sweep(page, await bareSpot(page, view, DAY1), -60, 0, { hold: true });
      await restsOn(page, [DAY1]);
      expect((await seenSoFar(page)).classes).toContain('is-panning');
      await sweep(page, await bareSpot(page, view, DAY1), -60, 0, { hold: false });
      await restsOn(page, [DAY2]);
      await sweep(page, await bareSpot(page, view, DAY2), 60, 0, { hold: false });
      await restsOn(page, [DAY1]);
    });

    test('a long sideways swipe of the wheel goes several days, drawing each day as it comes', async ({ page }) => {
      const width = await dayWidth(page);
      await overPlan(page);
      await trackpad(page, width * 2.7, 0, 18);
      await restsOn(page, [DAY4]);
      // One day at rest; on the way, every day to the last.
      expect(Math.max(...(await seenSoFar(page)).frames.map((f) => f.days))).toBe(4);
      await trackpad(page, -width * 2.7, 0, 18);
      await restsOn(page, [DAY1]);
    });

    if (view === 'list') {
      test('the space under a day\'s last block and the day\'s header drag the plan too', async ({ page }) => {
        const width = await dayWidth(page);
        const last = (await eventRow(dayColumn(page, DAY1), NAME.pontocho).boundingBox())!;
        const below = { x: last.x + last.width / 2, y: last.y + last.height + 60 };
        expect(await under(page, below, ['button', '[data-drop-column]'])).toBe('[data-drop-column]');
        await sweep(page, below, -width * 0.7, 0, { hold: true });
        await restsOn(page, [DAY2]);
        const header = (await dayCells(page).first().boundingBox())!;
        await sweep(page, { x: header.x + header.width / 2, y: header.y + 20 }, -width * 0.7, 0, { hold: true });
        await restsOn(page, [DAY3]);
      });
    }
  });
}

test.describe('on the timeline, as it slides', () => {
  test.use({ prefs: { layout: 'plan', calView: 'time', daysShown: 2 } });

  test.beforeEach(async ({ page }) => {
    await openPlanner(page);
    await watchPlan(page);
    await restsOn(page, [DAY1, DAY2]);
  });

  test('a drag on the empty grid adds nothing when it lets go', async ({ page }) => {
    const blocks = await page.locator('.cal-block').count();
    const width = await dayWidth(page);
    await sweep(page, await bareSpot(page, 'time', DAY1), -width * 0.3, 0, { hold: true });
    await restsOn(page, [DAY1, DAY2]);
    expect((await seenSoFar(page)).classes).toContain('is-panning');
    await expect(page.locator('.cal-block')).toHaveCount(blocks);
    await expect(panel(page, 'Event')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
  });

  test('the column of hours stays put while the days slide past it', async ({ page }) => {
    await page.keyboard.press('ArrowRight');
    await restsOn(page, [DAY2, DAY3]);
    const xs = (await seenSoFar(page)).frames.map((f) => f.hour!);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(0.5);
  });

  test('the "Any time" row keeps its height while the days slide, and takes the new day\'s when they stop', async ({ page }) => {
    // Wednesday has a block in its row; Monday and Tuesday have only their buttons.
    const atRest = (await page.locator('.tg-col[data-drop-time]').first().boundingBox())!.y;
    await page.keyboard.press('ArrowRight');
    await restsOn(page, [DAY2, DAY3]);
    const seen = (await seenSoFar(page)).frames;
    const sliding = seen.filter((f) => f.panning);
    expect(sliding.length).toBeGreaterThan(2);
    for (const f of sliding) expect(Math.abs(f.grid! - atRest), 'the grid moved while sliding').toBeLessThan(0.5);
    await expect.poll(async () => (await page.locator('.tg-col[data-drop-time]').first().boundingBox())!.y).toBeGreaterThan(atRest + 10);
  });

  test('Alt and the up and down arrows still move a block along the clock, and slide nothing', async ({ page }) => {
    const nijo = page.getByRole('group', { name: dayName(DAY1), exact: true }).and(page.locator('[data-drop-time]')).locator('.cal-block[data-event-id="ev-nijo"]');
    await nijo.focus();
    await page.keyboard.press('Alt+ArrowDown');
    await expect(nijo).toHaveAccessibleName(/, at 14:15,/);
    await stayedOn(page, [DAY1, DAY2]);
  });
});

test.describe('the stay bands', () => {
  for (const view of ['list', 'time'] as const) {
    test.describe(view === 'list' ? 'in the list' : 'on the timeline', () => {
      test.use({ prefs: { layout: 'plan', calView: view, daysShown: 2 } });

      test('after a slide each band starts at its first day\'s header', async ({ page }) => {
        await openPlanner(page);
        await watchPlan(page);
        await page.keyboard.press('ArrowRight');
        await restsOn(page, [DAY2, DAY3]);
        const band = async (name: string) => (await page.getByRole('button', { name: new RegExp(`^Stay: ${name},`) }).boundingBox())!;
        const cell = async (date: string) => (await page.locator(`[data-drop-day="${date}"]`).boundingBox())!;
        // Lantern House goes on from Monday; Willow Machiya is Wednesday's.
        await expect(page.getByRole('button', { name: new RegExp(`^Stay: ${STAY.lantern.name},`) })).toContainText('Stay, continued');
        expect(Math.abs((await band(STAY.lantern.name)).x - (await cell(DAY2)).x)).toBeLessThan(4);
        expect(Math.abs((await band(STAY.willow.name)).x - (await cell(DAY3)).x)).toBeLessThan(4);
        const lantern = await band(STAY.lantern.name);
        expect(lantern.x + lantern.width).toBeLessThanOrEqual((await cell(DAY3)).x + 1);
      });
    });
  }
});

test.describe('beside the map', () => {
  test.use({ prefs: { layout: 'split', daysShown: 2 } });

  test.beforeEach(async ({ page }) => {
    await openPlanner(page);
    await watchPlan(page);
    await restsOn(page, [DAY1, DAY2]);
  });

  test('when the day on the map slides out of the plan, the nearest day still in it goes on the map', async ({ page }) => {
    await expect(selectedDay(page)).toHaveAttribute('data-drop-day', DAY1);
    await expect(selectedDay(page)).toContainText('On map');
    await page.keyboard.press('ArrowRight');
    await restsOn(page, [DAY2, DAY3]);
    await expect(selectedDay(page)).toHaveAttribute('data-drop-day', DAY2);
    await expect(selectedDay(page)).toContainText('On map');
    await expect(pin(page, `Stop 1: ${PLACE.kiyomizu.name}`)).toBeAttached();

    // The later of the two on the map, then a slide back: the earlier one is nearest.
    await page.getByRole('button', { name: new RegExp(`^${dayName(DAY3)}, `) }).click();
    await expect(selectedDay(page)).toHaveAttribute('data-drop-day', DAY3);
    await page.keyboard.press('ArrowLeft');
    await restsOn(page, [DAY1, DAY2]);
    await expect(selectedDay(page)).toHaveAttribute('data-drop-day', DAY2);
  });

  test('with the focus on the map the arrows leave the plan alone', async ({ page }) => {
    const stop = pin(page, `Stop 2: ${NAME.nijo}`);
    await stop.focus();
    await expect(stop).toBeFocused();
    await forget(page);
    await page.keyboard.press('ArrowRight');
    await stayedOn(page, [DAY1, DAY2]);
    await page.keyboard.press('ArrowLeft');
    await stayedOn(page, [DAY1, DAY2]);
  });
});

test.describe('with less motion', () => {
  test.use({ prefs: { layout: 'plan', daysShown: 2 } });

  test('a key moves the plan to the next day at once, with no slide drawn', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openPlanner(page);
    await watchPlan(page);
    await restsOn(page, [DAY1, DAY2]);
    await page.keyboard.press('ArrowRight');
    await restsOn(page, [DAY2, DAY3]);
    await frames(page);
    const seen = await seenSoFar(page);
    expect(seen.frames.filter((f) => f.panning), 'frames drawn while sliding').toEqual([]);
    expect(seen.frames.every((f) => f.days === 2)).toBe(true);
  });
});

test.describe('when every day fits', () => {
  // Four days side by side in the plan alone at this width.
  test.use({ viewport: { width: 1400, height: 800 }, prefs: { layout: 'plan' } });

  test('the keys, the header\'s arrows and a drag move nothing', async ({ page }) => {
    await openPlanner(page);
    await watchPlan(page);
    await restsOn(page, [DAY1, DAY2, DAY3, DAY4]);
    await page.keyboard.press('ArrowRight');
    await stayedOn(page, [DAY1, DAY2, DAY3, DAY4]);
    await page.keyboard.press('ArrowLeft');
    await stayedOn(page, [DAY1, DAY2, DAY3, DAY4]);
    await expect(page.getByRole('button', { name: 'Earlier days' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Later days' })).toBeDisabled();
    await sweep(page, await bareSpot(page, 'list', DAY2), -200, 0, { hold: true });
    await stayedOn(page, [DAY1, DAY2, DAY3, DAY4]);
    expect((await seenSoFar(page)).classes).not.toContain('is-panning');
  });

  test('a sideways wheel moves nothing either', async ({ page }) => {
    await openPlanner(page);
    await watchPlan(page);
    await restsOn(page, [DAY1, DAY2, DAY3, DAY4]);
    await overPlan(page);
    await trackpad(page, 200, 0, 4);
    await trackpad(page, -200, 0, 4);
    await stayedOn(page, [DAY1, DAY2, DAY3, DAY4]);
  });
});

test.describe('by touch', () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });

  /** A finger drawn from one point to another, through the browser's own touch input. */
  async function swipe(page: Page, from: Point, to: Point): Promise<void> {
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', at: Point) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [at] });
    await touch('touchStart', from);
    for (let i = 1; i <= 10; i++) await touch('touchMove', { x: from.x + ((to.x - from.x) * i) / 10, y: from.y + ((to.y - from.y) * i) / 10 });
    await touch('touchEnd', to);
    await cdp.detach();
  }

  test.beforeEach(async ({ page }) => {
    await openPlanner(page);
    await watchPlan(page);
    await restsOn(page, [DAY1]);
  });

  test('a swipe sideways moves a day, also when it starts on a block', async ({ page }) => {
    const heading = (await dayColumn(page, DAY1).getByRole('heading').first().boundingBox())!;
    await swipe(page, { x: 300, y: heading.y + 10 }, { x: 80, y: heading.y + 14 });
    await restsOn(page, [DAY2]);
    await swipe(page, { x: 80, y: heading.y + 10 }, { x: 300, y: heading.y + 6 });
    await restsOn(page, [DAY1]);

    // On the block's words, well clear of its grip at the right.
    const block = (await eventRow(dayColumn(page, DAY1), NAME.nijo).boundingBox())!;
    const on = { x: block.x + 150, y: block.y + block.height / 2 };
    expect(await under(page, on, ['[data-drag-handle]', '.cal-block'])).toBe('.cal-block');
    await swipe(page, on, { x: block.x - 50, y: on.y });
    await restsOn(page, [DAY2]);
    // Not a press: its menu stays shut.
    await expect(panel(page, 'Event')).toHaveCount(0);
  });

  test('a swipe that starts on a block\'s grip drags the block, and the plan stays', async ({ page }) => {
    const grip = (await eventRow(dayColumn(page, DAY1), NAME.nijo).locator('.cal-grip').boundingBox())!;
    const at = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
    expect(await under(page, at, ['[data-drag-handle]'])).toBe('[data-drag-handle]');
    await swipe(page, at, { x: at.x - 220, y: at.y + 4 });
    await expect(page.locator('html')).not.toHaveClass(/\bis-dragging\b/);
    await stayedOn(page, [DAY1]);
    const seen = await seenSoFar(page);
    expect(seen.classes).toContain('is-dragging');
    expect(seen.classes).not.toContain('is-panning');
  });

  test('a swipe up scrolls the plan and does not slide it', async ({ page }) => {
    // Tuesday, the fullest day, is taller than the screen.
    await page.getByRole('button', { name: 'Later days' }).tap();
    await restsOn(page, [DAY2]);
    await forget(page);
    const room = await scroller(page).evaluate((box) => box.scrollHeight - box.clientHeight);
    expect(room).toBeGreaterThan(40);
    expect(await scroller(page).evaluate((box) => box.scrollTop)).toBe(0);
    await swipe(page, { x: 200, y: 650 }, { x: 206, y: 300 });
    await expect.poll(() => scroller(page).evaluate((box) => box.scrollTop)).toBeGreaterThan(room - 2);
    await stayedOn(page, [DAY2]);
  });
});
