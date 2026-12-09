import { DAY1, NAME, PLACE, STAY, TITLE, TRIP_NAME } from './fixture.ts';
import { dayColumn, eventRow, openMenu, openPlanner, openSub, panel, part, rowTitles, subFace, toast } from './helpers.ts';
import { expect, test } from './test.ts';

test.use({ prefs: { layout: 'plan' } });

test.beforeEach(async ({ page }) => {
  await openPlanner(page);
});

test('clicking an event opens its panel, called by its place, and words typed under the title show on its row', async ({ page }) => {
  const sheet = await openMenu(page, NAME.nijo);
  await expect(sheet.getByText('Mon, Apr 7 / Afternoon')).toBeVisible();
  await expect(eventRow(page, NAME.nijo)).toHaveAttribute('aria-pressed', 'true');
  await expect(sheet.getByRole('heading', { level: 3, name: NAME.nijo })).toBeVisible();
  await expect(sheet.getByText(PLACE.nijo.nameLocal, { exact: true })).toBeVisible();

  const words = sheet.getByRole('textbox', { name: 'A few words' });
  await expect(words).toHaveValue('');
  await expect(words).toHaveAttribute('placeholder', 'Add a few words');
  await words.fill('Gardens first');

  // Still called by its place: the words go under it, after the category.
  const row = eventRow(page, NAME.nijo);
  await expect(row).toHaveAccessibleName('Nijo Castle, Activity, Gardens first, at 14:00, stop 2');
  await expect(row.locator('.cal-words')).toHaveText('Gardens first');
  await expect(sheet).toHaveAccessibleName(`Event ${NAME.nijo}`);

  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toBeHidden();
});

// The menu's three-way switch (Fixed time / Part of day / Open) is gone: a time is typed, or a
// part of the day (or "Any time") is pressed.
test('changing "When" moves the row between a fixed time, a part of the day and any time', async ({ page }) => {
  const sheet = await openMenu(page, NAME.nijo);
  const when = await openSub(sheet, 'When');
  const day1 = dayColumn(page, DAY1);
  const start = when.getByRole('textbox', { name: 'Start', exact: true });
  const chip = (name: string) => when.getByRole('button', { name, exact: true });
  await expect(start).toHaveValue('14:00');
  await expect(when.getByRole('group', { name: 'Or no set time, some time in the' }).getByRole('button', { pressed: true })).toHaveCount(0);

  // Start cleared: the time goes, the row stays in the part its time was in.
  await start.fill('');
  await start.press('Enter');
  await expect(eventRow(part(day1, 'Afternoon'), NAME.nijo)).toHaveAccessibleName('Nijo Castle, Activity, stop 2');
  await expect(chip('Afternoon')).toHaveAttribute('aria-pressed', 'true');
  await expect(when.getByRole('textbox', { name: 'End', exact: true })).toBeDisabled();

  // Another part pressed: the row goes there.
  await chip('Evening').click();
  await expect(rowTitles(part(day1, 'Evening'))).toHaveText([TITLE.pontocho, TITLE.nijo]);
  await expect(part(day1, 'Afternoon')).toHaveCount(0);
  await expect(chip('Evening')).toHaveAttribute('aria-pressed', 'true');

  // Any time: under "Any time".
  await chip('Any time').click();
  await expect(rowTitles(part(day1, 'Any time'))).toHaveText([TITLE.nijo]);
  await expect(rowTitles(part(day1, 'Evening'))).toHaveText([TITLE.pontocho]);
  await expect(chip('Any time')).toHaveAttribute('aria-pressed', 'true');

  // A time typed again: the row goes where the clock puts it, ahead of the 10:00 arrival. Given
  // to an event with no time, it is a flexible one.
  await start.fill('9:15');
  await start.press('Enter');
  await expect(rowTitles(part(day1, 'Morning'))).toHaveText([TITLE.nijo, TITLE.arrive]);
  await expect(eventRow(day1, NAME.nijo)).toHaveAccessibleName(/^Nijo Castle, Activity, around 09:15/);
  await expect(when.getByRole('checkbox', { name: 'Flexible' })).toBeChecked();
  await expect(part(day1, 'Any time')).toHaveCount(0);
  await expect(chip('Any time')).toHaveAttribute('aria-pressed', 'false');
});

test('deleting an event removes its row, and Undo in the message brings it back', async ({ page }) => {
  const sheet = await openMenu(page, NAME.nijo);
  await sheet.getByRole('button', { name: 'Delete', exact: true }).click();

  await expect(sheet).toBeHidden();
  await expect(eventRow(page, NAME.nijo)).toHaveCount(0);
  const message = toast(page, 'Deleted Nijo Castle');
  await expect(message).toBeVisible();

  await message.getByRole('button', { name: 'Undo' }).click();
  await expect(eventRow(part(dayColumn(page, DAY1), 'Afternoon'), NAME.nijo)).toBeVisible();
  await expect(message).toBeHidden();
});

// A menu used to take room from the plan, which then fitted a day fewer. Now the Plan layout keeps
// a column for it, showing the day in focus while nothing is open.
test('undoing the add of an event whose menu is open closes the menu, and its column shows the day again', async ({ page }) => {
  const days = page.locator('[data-drop-day]');
  await expect(days).toHaveCount(3);
  const width = (await dayColumn(page, DAY1).boundingBox())!.width;
  await expect(panel(page, 'Day')).toHaveAccessibleName('Day Mon, Apr 7');

  await page.getByRole('button', { name: 'Add event' }).click();
  await expect(panel(page, 'Event')).toBeVisible();
  // The menu takes the day's place in the column; the plan does not move.
  await expect(panel(page, 'Day')).toHaveCount(0);
  await expect(days).toHaveCount(3);
  expect((await dayColumn(page, DAY1).boundingBox())!.width).toBe(width);

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(toast(page, 'Undid: add event')).toBeVisible();
  await expect(panel(page, 'Event')).toHaveCount(0);
  await expect(panel(page, 'Day')).toHaveAccessibleName('Day Mon, Apr 7');
  await expect(days).toHaveCount(3);
});

test('the stay, day, place and settings panels open from their triggers', async ({ page }) => {
  await page.getByRole('button', { name: /^Stay: Lantern House/ }).click();
  const stay = panel(page, 'Stay');
  await expect(stay).toHaveAccessibleName(`Stay ${STAY.lantern.name}`);
  await expect(stay.getByLabel('Nights')).toHaveValue('2');
  await expect(stay.getByText('Apr 7 to Apr 9, 2 nights')).toBeVisible();

  await page.getByRole('button', { name: 'Edit Mon 7' }).click();
  const day = panel(page, 'Day');
  await expect(day).toHaveAccessibleName('Day Mon, Apr 7');
  await expect(day.getByLabel('Route or city')).toHaveValue('Arrival');
  await expect(stay).toBeHidden();

  await page.getByRole('button', { name: `${PLACE.kurama.name} (not on the map yet)` }).click();
  const place = panel(page, 'Place');
  await expect(place).toHaveAccessibleName(`Place ${PLACE.kurama.name}`);
  await expect(place.getByText('Not on the map yet.')).toBeVisible();
  await expect(place.getByLabel('Local name')).toHaveValue(PLACE.kurama.nameLocal);

  await page.getByRole('button', { name: 'Trip settings' }).click();
  const settings = panel(page, 'Settings');
  await expect(settings).toHaveAccessibleName(`Settings ${TRIP_NAME}`);
  await expect(settings.getByText('4 days, Apr 7 to Apr 10')).toBeVisible();
  await settings.getByRole('button', { name: 'Close' }).click();
  await expect(settings).toBeHidden();

  // The trip menu offers the same settings.
  await page.getByRole('button', { name: `Trip: ${TRIP_NAME}` }).click();
  await page.getByRole('menuitem', { name: 'Trip settings' }).click();
  await expect(panel(page, 'Settings')).toBeVisible();
});

test('a part of the day added in settings shows as a section once an event is filed under it', async ({ page }) => {
  await page.getByRole('button', { name: 'Trip settings' }).click();
  const settings = panel(page, 'Settings');
  await settings.getByRole('button', { name: 'Add a part' }).click();

  const name = settings.getByRole('textbox', { name: 'Name of part 6' });
  await expect(name).toBeFocused();
  await expect(name).toHaveValue('New part');
  await name.fill('Sunset');
  const from = settings.getByRole('textbox', { name: 'Sunset starts from' });
  await from.fill('16:00');
  await from.press('Enter');
  // Parts are kept in start order, so Sunset is now the fourth.
  await expect(settings.getByRole('textbox', { name: 'Name of part 4' })).toHaveValue('Sunset');
  await settings.getByRole('button', { name: 'Close' }).click();

  const day1 = dayColumn(page, DAY1);
  await expect(part(day1, 'Sunset')).toHaveCount(0);

  const sheet = await openMenu(page, NAME.pontocho);
  const when = await openSub(sheet, 'When');
  await expect(when.getByRole('button', { name: 'Evening', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await when.getByRole('button', { name: 'Sunset', exact: true }).click();

  await expect(day1.getByRole('heading')).toHaveText(['Morning', 'Afternoon', 'Sunset']);
  await expect(rowTitles(part(day1, 'Sunset'))).toHaveText([TITLE.pontocho]);
  await expect(subFace(sheet, 'When')).toContainText('Sunset');
});
