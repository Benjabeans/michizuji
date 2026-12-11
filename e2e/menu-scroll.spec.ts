/**
 * A menu never pushes the page out of place. A drawer that unfolds is brought into view by
 * scrolling the menu's own body and nothing else (web/src/panels/event/SubBlock.tsx, `reveal`),
 * and the frames around the menu (the planner, the menu's section, a drawer's clip) are clipped,
 * not hidden, so the browser can't scroll them even when it is asked to bring something into
 * view. A frame shifted that way would stay shifted: nothing on the page scrolls it back.
 *
 * What scrolls is watched from inside the page: every box that scrolls, even for a moment, and
 * the page itself.
 */
import type { Locator, Page } from '@playwright/test';
import { DAY1, NAME, PLACE } from './fixture.ts';
import { bareRow, dayColumn, openMenu, openPlanner, panel, planScroller, subFace, subFields } from './helpers.ts';
import { expect, test } from './test.ts';
import { stubTransit } from './transit-stub.ts';

/** The box in a menu that scrolls: its body, under the title strip (ui/Sheet.tsx). */
const body = (sheet: Locator) => sheet.locator(':scope > .overflow-y-auto');

/** From now on, notes every box that scrolls, even for a moment, and the page itself. */
async function watchScrolls(page: Page): Promise<void> {
  await page.evaluate(() => {
    const seen = new Set<Element>();
    (window as unknown as { scrolledSeen: Set<Element> }).scrolledSeen = seen;
    window.addEventListener('scroll', (e) => seen.add(e.target === document ? document.scrollingElement! : (e.target as Element)), { capture: true, passive: true });
  });
}

/**
 * Every box that has scrolled since `watchScrolls`, or is scrolled now, other than `except` (the
 * boxes that scroll by design): the page, the planner, the menu's section and everything else.
 * Each as its tag and classes, and where it is scrolled to.
 */
async function scrolledBesides(page: Page, except: Locator[]): Promise<string[]> {
  const keep = await Promise.all(except.map(async (box) => (await box.elementHandle())!));
  return page.evaluate((keep) => {
    const seen = (window as unknown as { scrolledSeen: Set<Element> }).scrolledSeen;
    const name = (el: Element) => (el === document.scrollingElement ? 'the page' : `<${el.tagName.toLowerCase()} class="${el.getAttribute('class') ?? ''}">`);
    const out: string[] = [];
    for (const el of new Set([document.scrollingElement!, ...document.querySelectorAll('*')])) {
      if ((keep as Element[]).includes(el)) continue;
      if (seen.has(el) || el.scrollTop !== 0 || el.scrollLeft !== 0) out.push(`${name(el)} at ${el.scrollLeft}, ${el.scrollTop}${seen.has(el) ? ' (it scrolled)' : ''}`);
    }
    return out;
  }, keep);
}

/** Where the inside of a box starts and ends on the screen, top to bottom, without its borders. */
function inside(box: Locator): Promise<{ top: number; bottom: number }> {
  return box.evaluate((el) => {
    const top = el.getBoundingClientRect().top + el.clientTop;
    return { top, bottom: top + el.clientHeight };
  });
}

/** Opens the menu of the stretch from Kyoto Station to Nijo Castle, and waits for its routes. */
async function openStretch(page: Page): Promise<Locator> {
  await bareRow(page, PLACE.nijo.name).click();
  const sheet = panel(page, 'Transport');
  await expect(sheet).toHaveAccessibleName(`Transport ${PLACE.station.name} to ${PLACE.nijo.name}`);
  await expect(sheet.getByRole('button', { name: 'Use this route' })).toBeVisible();
  return sheet;
}

/** Shuts Route, and waits for the menu to settle at its top. */
async function shutRoute(sheet: Locator): Promise<void> {
  await subFace(sheet, 'Route').click();
  await expect(subFields(sheet, 'Route')).toBeHidden();
  await expect.poll(() => body(sheet).evaluate((el) => el.scrollTop)).toBe(0);
}

/**
 * Opens Route, shut, again and waits for the menu to scroll to it. Taller than the menu, it is
 * scrolled until its head is at the menu's top. What scrolls is watched from just before.
 */
async function openRouteAgain(page: Page, sheet: Locator): Promise<void> {
  const fields = subFields(sheet, 'Route');
  await watchScrolls(page);
  await subFace(sheet, 'Route').click();
  await expect(fields).toBeVisible();
  expect((await fields.boundingBox())!.height).toBeGreaterThan(await body(sheet).evaluate((el) => el.clientHeight));
  await expect.poll(async () => Math.round((await fields.boundingBox())!.y - (await inside(body(sheet))).top)).toBe(0);
  expect(await body(sheet).evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
}

/**
 * Asks the browser itself to bring things into view, with `scrollIntoView`, which scrolls every
 * box around what it shows: something deep in the menu, something far down the plan, and a field
 * in a drawer while the drawer is still unfolding. Checks after each that only the menu's body
 * and the plan's list scrolled.
 */
async function bringIntoView(page: Page, sheet: Locator): Promise<void> {
  await watchScrolls(page);

  // Deep in the menu: the link under the routes.
  const deep = sheet.getByRole('link', { name: 'Open in Google Maps' });
  await deep.evaluate((el) => el.scrollIntoView());
  await expect(deep).toBeInViewport();
  expect(await scrolledBesides(page, [body(sheet)])).toEqual([]);

  // Far down the plan: the foot of the first day (behind the menu, on a phone).
  const foot = dayColumn(page, DAY1).getByRole('group', { name: 'Add to this day' });
  await foot.evaluate((el) => el.scrollIntoView());
  await expect.poll(() => planScroller(page).evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await scrolledBesides(page, [body(sheet), planScroller(page)])).toEqual([]);

  // A field in a drawer, asked for while the drawer is still unfolding.
  const face = subFace(sheet, 'Route');
  await face.click();
  await expect(subFields(sheet, 'Route')).toBeHidden();
  await face.click();
  await sheet.getByRole('group', { name: 'How to get there' }).getByRole('button', { name: 'Walk' }).evaluate((el) => el.scrollIntoView());
  await expect(subFields(sheet, 'Route')).toBeVisible();
  // Long enough for it to unfold, and for the menu to bring it into view.
  await page.waitForTimeout(600);
  expect(await scrolledBesides(page, [body(sheet), planScroller(page)])).toEqual([]);
}

/** An unseen box as tall as three windows, put at the top of a frame (a positioned one): more than the frame shows. */
const REACH = 'position: absolute; top: 0; left: 0; width: 1px; height: 300vh; pointer-events: none';

for (const { name, size } of [
  { name: 'in a short window', size: { viewport: { width: 1280, height: 560 } } },
  { name: 'on a small phone', size: { viewport: { width: 375, height: 667 }, hasTouch: true } },
]) {
  test.describe(name, () => {
    test.use(size);

    test.beforeEach(async ({ page }) => {
      await stubTransit(page);
      await openPlanner(page);
    });

    test('Route shut and opened again scrolls the menu to show its head, and nothing else on the page scrolls', async ({ page }) => {
      const sheet = await openStretch(page);
      await shutRoute(sheet);
      await openRouteAgain(page, sheet);
      // The planner, the menu's section, the page: none of them moved.
      expect(await scrolledBesides(page, [body(sheet)])).toEqual([]);
    });

    test('asked to bring something into view, the browser scrolls the menu or the plan, and no frame around them', async ({ page }) => {
      const sheet = await openStretch(page);
      await bringIntoView(page, sheet);
    });

    // Neither frame has more than it shows by itself. Given more, it still doesn't move: not for a
    // drawer brought into view (Firefox brought one taller than the menu into view by scrolling
    // every box around it as far as each would go), nor when the browser is asked to bring
    // something into view.
    test('with something reaching out of the planner\'s frame and of the menu\'s, neither frame scrolls', async ({ page }) => {
      const sheet = await openStretch(page);
      await shutRoute(sheet);
      await sheet.evaluate((section, reach) => {
        const planner = document.getElementById('root')!.firstElementChild!;
        // The planner's main area, under its header: positioned, and not clipped itself.
        const main = [...planner.children].find((el) => el.contains(section))!;
        for (const frame of [main, section]) frame.append(Object.assign(document.createElement('div'), { style: reach }));
      }, REACH);
      await openRouteAgain(page, sheet);
      expect(await scrolledBesides(page, [body(sheet)])).toEqual([]);
      await bringIntoView(page, sheet);
    });

    // As above, for the page: Firefox scrolled it too.
    test('with the page itself taller than the window, Route opened again scrolls only the menu, not the page', async ({ page }) => {
      const sheet = await openStretch(page);
      // Made taller once the menu is still: Playwright's own scrolling, to reach a button that
      // is still moving, would otherwise scroll the page.
      await shutRoute(sheet);
      await page.evaluate((reach) => document.body.append(Object.assign(document.createElement('div'), { style: reach })), REACH);
      expect(await page.evaluate(() => document.scrollingElement!.scrollHeight > innerHeight)).toBe(true);
      await openRouteAgain(page, sheet);
      expect(await scrolledBesides(page, [body(sheet)])).toEqual([]);
    });

    test.describe('with When and Where open from before', () => {
      test.use({ prefs: { menuOpen: ['when', 'where'] } });

      test('a drawer opened at the foot of the event menu unfolds fully into view, its first field focused, and only the menu scrolls', async ({ page }) => {
        const sheet = await openMenu(page, NAME.nijo);
        // A long menu, scrolled to its foot.
        await expect(subFields(sheet, 'Where')).toBeVisible();
        expect(await body(sheet).evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(100);
        await body(sheet).evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
        const notes = subFace(sheet, 'Notes');
        await expect(notes).toBeInViewport();

        await watchScrolls(page);
        await notes.click();
        const fields = subFields(sheet, 'Notes');
        await expect(fields.getByRole('textbox', { name: 'Notes', exact: true })).toBeFocused();
        // Unfolded under the foot of the menu, then brought up into it, all of it.
        const menu = await inside(body(sheet));
        const box = async () => (await fields.boundingBox())!;
        await expect.poll(async () => Math.round((await box()).y + (await box()).height - menu.bottom)).toBeLessThanOrEqual(0);
        expect((await box()).y).toBeGreaterThanOrEqual(menu.top);
        await expect(fields).toBeInViewport({ ratio: 1 });
        expect(await scrolledBesides(page, [body(sheet)])).toEqual([]);
      });
    });
  });
}
