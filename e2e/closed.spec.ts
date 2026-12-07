import { NAME, TRIP_NAME } from './fixture.ts';
import { eventRow, openPlanner } from './helpers.ts';
import { expect, test } from './test.ts';

test('closing a trip sets it aside, and the start screen can reopen it', async ({ page }) => {
  await openPlanner(page);
  await page.getByRole('button', { name: `Trip: ${TRIP_NAME}` }).click();
  await page.getByRole('menuitem', { name: 'Close this trip' }).click();

  await expect(page.getByRole('heading', { name: 'Plan a trip' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Last closed in this browser' })).toBeVisible();

  // Still there after a reload.
  await page.reload();
  await page.getByRole('button', { name: 'Reopen' }).click();
  await expect(page.getByRole('button', { name: `Trip: ${TRIP_NAME}` })).toBeVisible();
  await expect(eventRow(page, NAME.nijo)).toBeVisible();

  // Reopened, it is no longer offered as closed.
  expect(await page.evaluate(() => localStorage.getItem('trip-planner:closed'))).toBeNull();
});
