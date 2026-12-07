import type { Locator } from '@playwright/test';
import { EVENT, NAME, tripFile } from './fixture.ts';
import { eventRow, openMenu, openPlanner, openSub, panel, pin, subFace } from './helpers.ts';
import { expect, test } from './test.ts';

test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });

test('on a phone: open an event, edit it, close it, then switch to the map', async ({ page }) => {
  await openPlanner(page);
  const layout = page.getByRole('group', { name: 'Layout' });
  await expect(layout.getByRole('button')).toHaveText(['Plan', 'Map']);
  await expect(page.locator('[data-drop-day]')).toHaveCount(1);

  await eventRow(page, NAME.nijo).tap();
  const sheet = panel(page, 'Event');
  await expect(sheet).toHaveAccessibleName(`Event ${NAME.nijo}`);
  // The panel takes the whole width.
  expect((await sheet.boundingBox())!.width).toBeGreaterThan(380);

  await sheet.getByRole('textbox', { name: 'A few words' }).fill('By bike');
  await sheet.getByRole('button', { name: 'Close' }).tap();
  await expect(sheet).toBeHidden();
  await expect(eventRow(page, NAME.nijo)).toHaveAccessibleName(/^Nijo Castle, Activity, By bike,/);

  await layout.getByRole('button', { name: 'Map' }).tap();
  await expect(page.getByRole('heading', { name: 'Map', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Plan', exact: true })).toHaveCount(0);
  await expect(page.locator('.trip-map canvas.maplibregl-canvas')).toBeVisible();
  // The pin is called by the place too.
  await expect(pin(page, `Stop 2: ${NAME.nijo}`)).toBeVisible();
});

test.describe('the event menu on a phone', () => {
  /** Nijo Castle with something in every sub-block, so each drawer has its widest rows. */
  function trip() {
    const file = tripFile();
    file.state.events[EVENT.nijo.id] = {
      ...EVENT.nijo,
      title: 'Gardens first, then the Ninomaru Palace',
      booking: { status: 'needed', dueAt: '2025-03-20T12:00:00.000Z', ref: 'NIJO-2025-0407-XK93', party: 4, note: 'Pay at the gate, cash only' },
      url: 'https://nijo-jocastle.city.kyoto.lg.jp/en/a-very-long-path/to-the-tickets-page?with=a&long=query',
      notes: 'Tickets at the east gate. The palace closes its doors half an hour before the gardens do.',
    };
    return file;
  }
  test.use({ trip: trip() });

  /** What sticks out past the sides of the screen: any element drawn there, or any box that scrolls sideways. */
  const sideways = (sheet: Locator) =>
    sheet.evaluate((root) => {
      const vw = document.documentElement.clientWidth;
      const out: string[] = [];
      if (document.documentElement.scrollWidth > vw) out.push(`the page is ${document.documentElement.scrollWidth}px wide`);
      for (const el of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
        const style = getComputedStyle(el);
        if (style.visibility === 'hidden' || el.closest('.sr-only')) continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        const what = `<${el.tagName.toLowerCase()} class="${el.getAttribute('class') ?? ''}"> "${(el.textContent ?? '').trim().slice(0, 40)}"`;
        if (r.left < -0.5 || r.right > vw + 0.5) out.push(`${what} spans ${Math.round(r.left)} to ${Math.round(r.right)}`);
        if (/(auto|scroll)/.test(style.overflowX) && el.scrollWidth > el.clientWidth + 1) out.push(`${what} scrolls sideways (${el.scrollWidth} in ${el.clientWidth})`);
      }
      return out;
    });

  test('with its sub-blocks and drawers open, nothing goes past the sides of the screen', async ({ page }) => {
    await openPlanner(page);
    const sheet = await openMenu(page, NAME.nijo);
    expect((await sheet.boundingBox())!.width).toBeGreaterThan(380);
    // Full-width sub-blocks, and a drawer in each row.
    await openSub(sheet, 'When');
    await openSub(sheet, 'Where');
    const booking = await openSub(sheet, 'Booking');
    await expect(booking.getByRole('textbox', { name: 'Reference' })).toHaveValue('NIJO-2025-0407-XK93');
    await openSub(sheet, 'Notes');
    expect(await sideways(sheet)).toEqual([]);

    // The other drawer of each row.
    await openSub(sheet, 'Cost');
    await openSub(sheet, 'Backup');
    await expect(subFace(sheet, 'Booking')).toHaveAttribute('aria-expanded', 'false');
    expect(await sideways(sheet)).toEqual([]);

    // Scrolled to the foot of the menu, the last drawer's fields are still within reach.
    const add = sheet.getByRole('button', { name: 'Add a backup' });
    await add.scrollIntoViewIfNeeded();
    await expect(add).toBeInViewport();
    expect(await sideways(sheet)).toEqual([]);
  });
});
