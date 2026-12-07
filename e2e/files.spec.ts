import { readFile } from 'node:fs/promises';
import type { TripFile } from '@shared';
import { EVENT, NAME, TRIP_NAME } from './fixture.ts';
import { eventRow, openMenu, openPlanner, savedTrip } from './helpers.ts';
import { expect, test } from './test.ts';

test('a copy saved as a file opens in a fresh browser as the same trip', async ({ page, newPlannerContext }, testInfo) => {
  await openPlanner(page);
  // An edit first, so the file is the trip as it is now and not as it was seeded.
  const sheet = await openMenu(page, NAME.nijo);
  await sheet.getByRole('textbox', { name: 'A few words' }).fill('At dusk');
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(eventRow(page, NAME.nijo)).toHaveAccessibleName(/^Nijo Castle, Activity, At dusk,/);

  await page.getByRole('button', { name: `Trip: ${TRIP_NAME}` }).click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Save a copy as a file' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('Kyoto-test-trip.json');
  const path = testInfo.outputPath(download.suggestedFilename());
  await download.saveAs(path);

  const file = JSON.parse(await readFile(path, 'utf8')) as TripFile;
  expect(file.version).toBe(3);
  expect(file.state.events[EVENT.nijo.id]?.title).toBe('At dusk');
  await expect.poll(() => savedTrip(page)).toEqual(file.state);

  const fresh = await newPlannerContext();
  const other = await fresh.newPage();
  await other.goto('/');
  const chooser = other.waitForEvent('filechooser');
  await other.getByRole('button', { name: 'Open a trip file' }).click();
  await (await chooser).setFiles(path);

  await expect(other.getByRole('button', { name: `Trip: ${TRIP_NAME}` })).toBeVisible();
  await expect(eventRow(other, NAME.nijo)).toHaveAccessibleName(/^Nijo Castle, Activity, At dusk,/);
  await expect.poll(() => savedTrip(other)).toEqual(file.state);
});
