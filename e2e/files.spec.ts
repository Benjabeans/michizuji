import { readFile, writeFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import type { TripFile } from '@shared';
import { DAY3, DAY4, EVENT, NAME, STAY, TRIP_NAME, tripFile, tripState } from './fixture.ts';
import { eventRow, openMenu, openPlanner, savedTrip, toast } from './helpers.ts';
import { expect, test } from './test.ts';

/** Opens a file from the open trip's menu, the way the person does with a trip already open. */
async function openFromTripMenu(page: Page, tripName: string, path: string): Promise<void> {
  await page.getByRole('button', { name: `Trip: ${tripName}` }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'Open a trip file' }).click();
  await (await chooser).setFiles(path);
}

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
  expect(file.version).toBe(4);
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

/**
 * The trip as the planner leaves it after some ordinary edits: each part of a day makes its own
 * order keys, so the first event in two parts of one day share one, and narrowing the trip's
 * dates keeps what was planned past them.
 */
function editedTrip(): TripFile {
  const file = tripFile();
  const { state } = file;
  // The dinner in the evening has the same key as the castle in the afternoon.
  state.events[EVENT.pontocho.id]!.pos = EVENT.nijo.pos;
  // The last day was taken off the trip: its train, its label and a stay that night are kept.
  state.trip.endDate = DAY3;
  state.stays[STAY.willow.id]!.checkIn = DAY4;
  return file;
}

test.describe('a trip edited so its events share order keys and reach past its dates', () => {
  test.use({ trip: editedTrip() });

  test('saved from the trip menu, it opens from the trip menu in another browser as it was', async ({ page, newPlannerContext }, testInfo) => {
    await openPlanner(page);
    await page.getByRole('button', { name: `Trip: ${TRIP_NAME}` }).click();
    const downloading = page.waitForEvent('download');
    await page.getByRole('menuitem', { name: 'Save a copy as a file' }).click();
    const path = testInfo.outputPath('edited.json');
    await (await downloading).saveAs(path);
    const file = JSON.parse(await readFile(path, 'utf8')) as TripFile;
    expect(file.state.events[EVENT.pontocho.id]!.pos).toBe(file.state.events[EVENT.nijo.id]!.pos);
    expect(file.state.events[EVENT.depart.id]!.date > file.state.trip.endDate).toBe(true);

    const other = tripFile();
    other.state.trip.id = 'tr-e2e-other';
    other.state.trip.name = 'Other trip';
    const fresh = await (await newPlannerContext({ trip: other })).newPage();
    await openPlanner(fresh, 'Other trip');
    await openFromTripMenu(fresh, 'Other trip', path);

    await expect(fresh.getByRole('button', { name: `Trip: ${TRIP_NAME}` })).toBeVisible();
    await expect(eventRow(fresh, NAME.nijo)).toBeVisible();
    await expect(eventRow(fresh, NAME.pontocho)).toBeVisible();
    await expect(toast(fresh, 'problem')).toHaveCount(0);
    await expect.poll(() => savedTrip(fresh)).toEqual(file.state);
  });
});

test('a broken trip file opened from the trip menu says what is wrong until dismissed, and the open trip stays', async ({ page }, testInfo) => {
  await openPlanner(page);
  const file = tripFile();
  file.state.trip.id = 'tr-e2e-broken';
  file.state.events[EVENT.tea.id]!.placeId = 'pl-nowhere';
  const path = testInfo.outputPath('broken.json');
  await writeFile(path, JSON.stringify(file));

  await openFromTripMenu(page, TRIP_NAME, path);

  const problem = toast(page, 'That trip file has a problem: event "Tea ceremony" (ev-tea) points at place "pl-nowhere", which does not exist. Fix it in the file, then open the file again.');
  await expect(problem).toBeVisible();
  await expect(page.getByRole('button', { name: `Trip: ${TRIP_NAME}` })).toBeVisible();
  expect(await savedTrip(page)).toEqual(tripState());
  await problem.getByRole('button', { name: 'Dismiss' }).click();
  await expect(problem).toHaveCount(0);
});

test('once the broken file is put right and opened, what was wrong with it is no longer said', async ({ page }, testInfo) => {
  await openPlanner(page);
  const file = tripFile();
  file.state.trip.id = 'tr-e2e-broken';
  file.state.trip.name = 'Fixed trip';
  file.state.events[EVENT.tea.id]!.placeId = 'pl-nowhere';
  const path = testInfo.outputPath('broken.json');
  await writeFile(path, JSON.stringify(file));
  await openFromTripMenu(page, TRIP_NAME, path);
  const problem = toast(page, 'That trip file has a problem');
  await expect(problem).toBeVisible();

  file.state.events[EVENT.tea.id]!.placeId = tripFile().state.events[EVENT.tea.id]!.placeId;
  await writeFile(path, JSON.stringify(file));
  await openFromTripMenu(page, TRIP_NAME, path);
  await expect(page.getByRole('button', { name: 'Trip: Fixed trip' })).toBeVisible();
  await expect(problem).toHaveCount(0);
});
