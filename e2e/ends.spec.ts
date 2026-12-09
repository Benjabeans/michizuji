import type { Page } from '@playwright/test';
import { DAY1, DAY4, EVENT, PLACE } from './fixture.ts';
import { dayColumn, openPlanner, panel, savedTrip, showDay, subFace, toast } from './helpers.ts';
import { expect, test } from './test.ts';

// The ends of a day that lie outside the plan: the first day has no stay the night before, so
// it starts by getting to Kyoto Station from somewhere else; the last has no stay that night,
// so it ends by leaving from its last stop. Nothing is looked up for either.
test.use({ prefs: { layout: 'plan' } });

test.beforeEach(async ({ page }) => {
  await openPlanner(page);
});

/** Transport of one's own at an end of the day, in the plan: "Transport: <title>. Arriving at …". */
const endRow = (page: Page, title: string) => page.getByRole('button', { name: new RegExp(`^Transport: ${title}\\. `) });

async function typeOwn(page: Page, what: string, leaves: string, arrives: string): Promise<void> {
  const sheet = panel(page, 'Transport');
  await sheet.getByLabel('What', { exact: true }).fill(what);
  await sheet.getByLabel('Leaves', { exact: true }).fill(leaves);
  await sheet.getByLabel('Leaves', { exact: true }).press('Enter');
  await sheet.getByLabel('Arrives', { exact: true }).fill(arrives);
  await sheet.getByLabel('Arrives', { exact: true }).press('Enter');
}

test('the first day can say how it gets to its first stop from outside the plan, and it can be taken away again', async ({ page }) => {
  await page.getByRole('button', { name: 'Edit Mon 7' }).click();
  const day = panel(page, 'Day');
  await expect(day.getByRole('heading', { name: 'Arriving and leaving' })).toBeVisible();
  await expect(day.getByText(`Arriving at ${PLACE.station.name}`)).toBeVisible();
  // It ends at the stay it checks into, so it doesn't leave the plan that night.
  await expect(day.getByText(/^Leaving /)).toHaveCount(0);
  await day.getByRole('button', { name: 'Add how you get there' }).click();

  const sheet = panel(page, 'Transport');
  await expect(sheet).toHaveAccessibleName(`Transport Arriving at ${PLACE.station.name}`);
  await expect(sheet.getByText(`How the day gets to ${PLACE.station.name} from outside the plan`, { exact: false })).toBeVisible();
  // Its other end is not a stop: there are no routes to look up, only one's own to type.
  await expect(sheet.getByRole('group', { name: 'How to get there' })).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: 'Search options' })).toHaveCount(0);

  await typeOwn(page, 'Nozomi 7 from Tokyo', '7:33', '9:48');
  await expect(sheet).toHaveAccessibleName('Transport Nozomi 7 from Tokyo');
  // In the plan, at the head of the day.
  const row = endRow(page, 'Nozomi 7 from Tokyo');
  await expect(row).toHaveAccessibleName(`Transport: Nozomi 7 from Tokyo. Arriving at ${PLACE.station.name}, 2 h 15`);
  await expect(dayColumn(page, DAY1).getByRole('button', { name: /^Transport: / })).toHaveCount(1);
  await expect(dayColumn(page, DAY1).getByRole('button', { name: /^Transport: |^Arrive at Kyoto Station,/ }).first()).toHaveAccessibleName(/^Transport: Nozomi 7/);
  // It is how the day gets to its first stop, so it belongs to that stop, not to the day.
  await expect
    .poll(async () => (await savedTrip(page))?.events[EVENT.arrive.id]?.inbound)
    .toMatchObject({ kind: 'own', title: 'Nozomi 7 from Tokyo', start: 7 * 60 + 33, end: 9 * 60 + 48, route: null });
  expect((await savedTrip(page))?.days[DAY1]?.outbound).toBeUndefined();

  // The day panel's button now says what it is.
  await page.getByRole('button', { name: 'Edit Mon 7' }).click();
  await expect(panel(page, 'Day').getByRole('button', { name: 'Nozomi 7 from Tokyo' })).toBeVisible();

  // With no stretch to go back to, it can only be removed; the panel stays, ready for another.
  await row.click();
  await expect(sheet.getByRole('button', { name: 'Back to suggested' })).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(toast(page, /^Removed\./)).toBeVisible();
  await expect(row).toHaveCount(0);
  await expect(sheet).toHaveAccessibleName(`Transport Arriving at ${PLACE.station.name}`);
  await expect.poll(async () => (await savedTrip(page))?.events[EVENT.arrive.id]?.inbound).toBeUndefined();
});

test('an end of the day with nothing typed has an empty Route, open on its fields, and no stamp', async ({ page }) => {
  await page.getByRole('button', { name: 'Edit Mon 7' }).click();
  await panel(page, 'Day').getByRole('button', { name: 'Add how you get there' }).click();
  const sheet = panel(page, 'Transport');
  await expect(sheet).toHaveAccessibleName(`Transport Arriving at ${PLACE.station.name}`);

  // "+ Route", open: there is nothing to say yet, only something to type. Shut, it is dashed.
  const route = subFace(sheet, 'Route');
  const block = sheet.locator('.sb[data-sb="tr-route"]');
  await expect(route).toHaveAccessibleName('Route, nothing set');
  await expect(route).toHaveAttribute('aria-expanded', 'true');
  await expect(block).toHaveAttribute('data-ghost');
  await expect(route.locator('.sb-gh')).toHaveText('Route');
  await route.click();
  await expect(route).toHaveAttribute('aria-expanded', 'false');
  // (Under the pointer it is drawn solid, as a press target.)
  await page.mouse.move(1, 1);
  await expect(block).toHaveCSS('border-top-style', 'dashed');
  await route.click();
  await expect(route).toHaveAttribute('aria-expanded', 'true');
  await expect(sheet.getByRole('textbox', { name: 'What', exact: true })).toBeVisible();
  // Nothing is suggested for an end outside the plan, and nothing is saved to book or pay for.
  await expect(sheet.locator('.menu-stamps')).toHaveCount(0);
  for (const label of ['Booking', 'Cost', 'Notes']) await expect(subFace(sheet, label), label).toHaveCount(0);
  // What this end is, at the top of the body, above Route.
  const lead = sheet.getByText(`How the day gets to ${PLACE.station.name} from outside the plan`, { exact: false });
  expect(await lead.evaluate((x, y) => !!(x.compareDocumentPosition(y!) & Node.DOCUMENT_POSITION_FOLLOWING), await route.elementHandle())).toBe(true);

  await typeOwn(page, 'Nozomi 7 from Tokyo', '7:33', '9:48');
  await expect(route).toHaveAccessibleName(/^Route 07:33\s+to 09:48 2 h 15 Nozomi 7 from Tokyo$/);
  await expect(sheet.locator('.menu-stamps')).toHaveText('Your own');
  await expect(subFace(sheet, 'Booking')).toHaveAccessibleName('Booking, nothing set');
});

test('the last day can say how it leaves its last stop, kept with the day', async ({ page }) => {
  await showDay(page, DAY4);
  await page.getByRole('button', { name: 'Edit Thu 10' }).click();
  const day = panel(page, 'Day');
  await expect(day.getByText(`Leaving ${PLACE.station.name}`)).toBeVisible();
  // It wakes up at the stay of the night before (it has no place on the map, but it holds the night).
  await expect(day.getByText(/^Arriving at /)).toHaveCount(0);
  await day.getByRole('button', { name: 'Add how you leave' }).click();

  const sheet = panel(page, 'Transport');
  await expect(sheet).toHaveAccessibleName(`Transport Leaving ${PLACE.station.name}`);
  await expect(sheet.getByText(`How the day leaves ${PLACE.station.name} for somewhere outside the plan`, { exact: false })).toBeVisible();
  await typeOwn(page, 'Haruka to Kansai Airport', '12:16', '13:31');
  // Closed, so the block is read with nothing over the plan.
  await sheet.getByRole('button', { name: 'Close' }).click();

  const row = endRow(page, 'Haruka to Kansai Airport');
  await expect(row).toHaveAccessibleName(`Transport: Haruka to Kansai Airport. Leaving ${PLACE.station.name}, 1 h 15`);
  await expect(dayColumn(page, DAY4).getByRole('button', { name: /^Transport: / })).toHaveCount(1);
  // No stay that night: it is the day's last stretch, which belongs to the day.
  await expect
    .poll(async () => (await savedTrip(page))?.days[DAY4]?.outbound)
    .toMatchObject({ kind: 'own', title: 'Haruka to Kansai Airport', start: 12 * 60 + 16, end: 13 * 60 + 31, route: null });
  expect((await savedTrip(page))?.events[EVENT.depart.id]?.inbound).toBeUndefined();

  // The block opens its panel again, and the plan keeps its day in view.
  await row.click();
  await expect(sheet).toHaveAccessibleName('Transport Haruka to Kansai Airport');
  await expect(row).toBeVisible();
  await sheet.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(row).toHaveCount(0);
  await expect.poll(async () => (await savedTrip(page))?.days[DAY4]?.outbound).toBeUndefined();
});

// A panel used to take room from the plan, so opening the last day's panel paged the plan to
// keep that day in view. The plan keeps its width now; what keeps the day in view is the day in
// focus: picked from the strip of days, the plan pages to it and the menu column shows it, and
// the transport added from there opens over it with the day still on screen.
test('the day in focus is in view and in the menu column, and stays in view while its menus are open', async ({ page }) => {
  await expect(dayColumn(page, DAY4)).toHaveCount(0);
  await page.getByRole('group', { name: 'Jump to a day' }).getByRole('button', { name: 'Thu, Apr 10' }).click();
  await expect(dayColumn(page, DAY4)).toBeVisible();
  const day = panel(page, 'Day');
  await expect(day).toHaveAccessibleName('Day Thu, Apr 10');
  await day.getByRole('button', { name: 'Add how you leave' }).click();
  await expect(panel(page, 'Transport')).toHaveAccessibleName(`Transport Leaving ${PLACE.station.name}`);
  await typeOwn(page, 'Haruka to Kansai Airport', '12:16', '13:31');
  await expect(endRow(page, 'Haruka to Kansai Airport')).toBeVisible();
  await expect(dayColumn(page, DAY4)).toBeVisible();
});
