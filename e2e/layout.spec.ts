import type { Page } from '@playwright/test';
import { openPlanner } from './helpers.ts';
import { expect, test } from './test.ts';

test.beforeEach(async ({ page }) => {
  await openPlanner(page);
});

const planHeading = (page: Page) => page.getByRole('heading', { name: 'Plan', exact: true });
const mapHeading = (page: Page) => page.getByRole('heading', { name: 'Map', exact: true });
const divider = (page: Page) => page.getByRole('separator', { name: 'Resize the plan and the map' });
const layoutButton = (page: Page, name: string) => page.getByRole('group', { name: 'Layout' }).getByRole('button', { name, exact: true });

test('the layout switch shows the plan, both side by side, or the map', async ({ page }) => {
  await expect(layoutButton(page, 'Split')).toHaveAttribute('aria-pressed', 'true');
  await expect(planHeading(page)).toBeVisible();
  await expect(mapHeading(page)).toBeVisible();
  await expect(divider(page)).toBeVisible();

  await layoutButton(page, 'Plan').click();
  await expect(layoutButton(page, 'Plan')).toHaveAttribute('aria-pressed', 'true');
  await expect(planHeading(page)).toBeVisible();
  await expect(mapHeading(page)).toHaveCount(0);
  await expect(divider(page)).toHaveCount(0);

  await layoutButton(page, 'Map').click();
  await expect(mapHeading(page)).toBeVisible();
  await expect(planHeading(page)).toHaveCount(0);
  await expect(page.locator('.trip-map canvas.maplibregl-canvas')).toBeVisible();

  // The choice is remembered on this device.
  await page.reload();
  await expect(layoutButton(page, 'Map')).toHaveAttribute('aria-pressed', 'true');
  await expect(planHeading(page)).toHaveCount(0);

  await layoutButton(page, 'Split').click();
  await expect(planHeading(page)).toBeVisible();
  await expect(mapHeading(page)).toBeVisible();
});

test('the divider moves with the keyboard and the pointer, and keeps its place after a reload', async ({ page }) => {
  const handle = divider(page);
  await expect(handle).toHaveAttribute('aria-valuenow', '62');

  // 16px a step at 1280px wide, 64px with Shift; each side keeps at least 320px.
  await handle.focus();
  await page.keyboard.press('ArrowRight');
  await expect(handle).toHaveAttribute('aria-valuenow', '63');
  await page.keyboard.press('Shift+ArrowRight');
  await expect(handle).toHaveAttribute('aria-valuenow', '68');
  await page.keyboard.press('ArrowLeft');
  await expect(handle).toHaveAttribute('aria-valuenow', '67');
  await page.keyboard.press('Home');
  await expect(handle).toHaveAttribute('aria-valuenow', '25');
  await page.keyboard.press('End');
  await expect(handle).toHaveAttribute('aria-valuenow', '75');
  await page.keyboard.press('Enter');
  await expect(handle).toHaveAttribute('aria-valuenow', '62');

  const box = (await handle.boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(700, y, { steps: 4 });
  await page.mouse.move(512, y, { steps: 6 });
  await page.mouse.up();
  await expect(handle).toHaveAttribute('aria-valuenow', '40');
  const mapLeft = (await page.locator('.map-side').boundingBox())!.x;
  expect(Math.abs(mapLeft - 512)).toBeLessThan(12);

  await page.reload();
  await expect(divider(page)).toHaveAttribute('aria-valuenow', '40');
  expect(Math.abs((await page.locator('.map-side').boundingBox())!.x - mapLeft)).toBeLessThan(2);

  // Double-click puts it back.
  await divider(page).dblclick();
  await expect(divider(page)).toHaveAttribute('aria-valuenow', '62');
});

test('under 760px wide, Split shows the plan alone', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 800 });

  await expect(mapHeading(page)).toHaveCount(0);
  await expect(divider(page)).toHaveCount(0);
  await expect(planHeading(page)).toBeVisible();
  await expect(page.getByRole('group', { name: 'Layout' }).getByRole('button')).toHaveText(['Plan', 'Map']);
  await expect(layoutButton(page, 'Plan')).toHaveAttribute('aria-pressed', 'true');

  // Split is still the saved choice: with room again, both sides come back.
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(layoutButton(page, 'Split')).toHaveAttribute('aria-pressed', 'true');
  await expect(mapHeading(page)).toBeVisible();
  await expect(divider(page)).toBeVisible();
});
