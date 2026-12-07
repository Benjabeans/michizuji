import { writeFile } from 'node:fs/promises';
import { DAYS, EVENT, NAME, TRIP_NAME, tripFile } from './fixture.ts';
import { dayColumn, eventRow, savedTrip } from './helpers.ts';
import { expect, test, TRIP_KEY } from './test.ts';

test.use({ trip: null });

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Plan a trip' })).toBeVisible();
});

test('a new trip checks its name and dates, then opens an empty planner', async ({ page }) => {
  const start = page.getByRole('button', { name: 'Start planning' });
  const name = page.getByLabel('Name');
  const first = page.getByLabel('First day');
  const last = page.getByLabel('Last day');

  await start.click();
  await expect(page.getByRole('alert')).toHaveText('Give the trip a name.');

  await name.fill('Weekend in Nara');
  await first.fill('');
  await start.click();
  await expect(page.getByRole('alert')).toHaveText('Pick the first and last day.');

  // A last day before the first: the field's own `min` stops the form (the browser's message),
  // and the app's "The last day is before the first." never shows. Either way nothing opens.
  await first.fill('2025-05-10');
  await last.fill('2025-05-08');
  await start.click();
  await expect(page.getByRole('heading', { name: 'Plan a trip' })).toBeVisible();
  expect(await last.evaluate((el: HTMLInputElement) => el.validity.rangeUnderflow)).toBe(true);

  await last.fill('2025-05-11');
  await start.click();

  await expect(page.getByRole('button', { name: 'Trip: Weekend in Nara' })).toBeVisible();
  await expect(page.locator('[data-drop-day]')).toHaveCount(2);
  await expect(page.getByText('Nothing planned yet.')).toHaveCount(2);
  await expect(page.getByRole('heading', { name: /Not placed yet/ })).toContainText('0');
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
  await expect.poll(async () => (await savedTrip(page))?.trip.name).toBe('Weekend in Nara');
});

test('opening a trip file shows the trip', async ({ page }, testInfo) => {
  const path = testInfo.outputPath('kyoto.json');
  await writeFile(path, JSON.stringify(tripFile(), null, 2));

  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open a trip file' }).click();
  await (await chooser).setFiles(path);

  await expect(page.getByRole('button', { name: `Trip: ${TRIP_NAME}` })).toBeVisible();
  await expect(page.locator('[data-drop-day]').first()).toHaveAttribute('data-drop-day', DAYS[0]);
  await expect(eventRow(dayColumn(page, DAYS[0]), NAME.nijo)).toBeVisible();
  await expect.poll(async () => (await savedTrip(page))?.trip.name).toBe(TRIP_NAME);
});

test('a file that is not a trip says so and opens nothing', async ({ page }, testInfo) => {
  const path = testInfo.outputPath('notes.json');
  await writeFile(path, '{ "these are": "not trip notes" ');

  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open a trip file' }).click();
  await (await chooser).setFiles(path);

  await expect(page.getByRole('alert')).toHaveText('That file is not a trip saved from this app');
  await expect(page.getByRole('heading', { name: 'Plan a trip' })).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), TRIP_KEY)).toBeNull();
});

test('a trip file that does not hold together says what is wrong and opens nothing', async ({ page }, testInfo) => {
  const file = tripFile();
  // The tea ceremony at Gion: with its place gone it is named by its words.
  file.state.events[EVENT.tea.id]!.placeId = 'pl-nowhere';
  const path = testInfo.outputPath('broken.json');
  await writeFile(path, JSON.stringify(file));

  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open a trip file' }).click();
  await (await chooser).setFiles(path);

  await expect(page.getByRole('alert')).toHaveText(/^That trip file has a problem: event "Tea ceremony".*place "pl-nowhere"/);
  await expect(page.getByRole('heading', { name: 'Plan a trip' })).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), TRIP_KEY)).toBeNull();
});
