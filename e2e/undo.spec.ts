import type { Page } from '@playwright/test';
import { DAY1, DAY2, DAY4, EVENT, NAME, TITLE } from './fixture.ts';
import { dayColumn, eventRow, openMenu, openPlanner, openSub, part, rowTitles, savedTrip, showDay, startAdding, stubMapSearch, toast } from './helpers.ts';
import { expect, test } from './test.ts';

test.use({ prefs: { layout: 'plan' } });

test.beforeEach(async ({ page }) => {
  // What is typed into a day's add box is also looked for on the map: nothing is found there.
  await stubMapSearch(page);
  await openPlanner(page);
});

/** Types new words into a block's menu. For a block with no place, they are its name. */
async function setWords(page: Page, name: string, words: string): Promise<void> {
  const sheet = await openMenu(page, name);
  await sheet.getByRole('textbox', { name: 'A few words' }).fill(words);
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toBeHidden();
}

/** Adds a block with no category by typing a line into a day's add box, then closes the box. */
async function quickAdd(page: Page, date: string, line: string): Promise<void> {
  const field = await startAdding(dayColumn(page, date));
  await field.fill(line);
  await field.press('Enter');
  await expect(field).toHaveValue('');
  await field.press('Escape');
  await expect(field).toBeHidden();
}

test('undo and redo walk back and forth through different edits from the keyboard', async ({ page }) => {
  // Three kinds of edit: a delete from the keyboard, a rename in the panel, a quick add.
  await eventRow(page, NAME.souvenirs).focus();
  await page.keyboard.press('Delete');
  await expect(eventRow(page, NAME.souvenirs)).toHaveCount(0);
  await setWords(page, NAME.pontocho, 'Dinner by the river');
  await expect(eventRow(page, 'Dinner by the river')).toBeVisible();
  await quickAdd(page, DAY2, 'Late snack');
  await expect(eventRow(page, 'Late snack')).toBeVisible();

  await page.keyboard.press('ControlOrMeta+z');
  await expect(toast(page, 'Undid: add event')).toBeVisible();
  await expect(eventRow(page, 'Late snack')).toHaveCount(0);

  await page.keyboard.press('ControlOrMeta+z');
  await expect(toast(page, 'Undid: edit event')).toBeVisible();
  await expect(eventRow(page, NAME.pontocho)).toBeVisible();

  await page.keyboard.press('ControlOrMeta+z');
  await expect(toast(page, 'Undid: delete event')).toBeVisible();
  await expect(eventRow(page, NAME.souvenirs)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();

  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(toast(page, 'Redid: delete event')).toBeVisible();
  await expect(eventRow(page, NAME.souvenirs)).toHaveCount(0);

  await page.keyboard.press('Control+y');
  await expect(toast(page, 'Redid: edit event')).toBeVisible();
  await expect(eventRow(page, 'Dinner by the river')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Redo' })).toBeEnabled();
});

test('the header buttons undo and redo, and say what they did', async ({ page }) => {
  const undo = page.getByRole('button', { name: 'Undo' });
  const redo = page.getByRole('button', { name: 'Redo' });
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();

  // Move Dinner in Pontocho to Tuesday from its panel, then leave Kiyomizu-dera's time open.
  const sheet = await openMenu(page, NAME.pontocho);
  const when = await openSub(sheet, 'When');
  await when.getByRole('combobox', { name: 'Day', exact: true }).click();
  await page.getByRole('option', { name: 'Tue, Apr 8' }).click();
  await expect(sheet.getByText('Tue, Apr 8 / Evening')).toBeVisible();
  await eventRow(page, NAME.kiyomizu).click();
  await expect(sheet).toHaveAccessibleName(`Event ${NAME.kiyomizu}`);
  // When stays open from one event to the next.
  await sheet.getByRole('group', { name: 'When', exact: true }).getByRole('button', { name: 'Any time', exact: true }).click();
  await sheet.getByRole('button', { name: 'Close' }).click();

  const day2 = dayColumn(page, DAY2);
  await expect(rowTitles(part(day2, 'Any time'))).toHaveText([TITLE.kiyomizu]);
  await expect(rowTitles(part(day2, 'Evening'))).toHaveText([TITLE.pontocho]);

  await undo.click();
  await expect(toast(page, 'Undid: change time')).toBeVisible();
  await expect(rowTitles(part(day2, 'Morning'))).toHaveText([TITLE.kiyomizu, TITLE.sannenzaka]);

  await undo.click();
  await expect(toast(page, 'Undid: move to another day')).toBeVisible();
  await expect(part(day2, 'Evening')).toHaveCount(0);
  await expect(eventRow(part(dayColumn(page, DAY1), 'Evening'), NAME.pontocho)).toBeVisible();
  await expect(undo).toBeDisabled();

  await redo.click();
  await expect(toast(page, 'Redid: move to another day')).toBeVisible();
  await expect(rowTitles(part(day2, 'Evening'))).toHaveText([TITLE.pontocho]);
  await expect(undo).toBeEnabled();
  await expect(redo).toBeEnabled();
});

test(
  'the Undo in a "Deleted" message brings back that delete, even after another edit',
  async ({ page }) => {
    await eventRow(page, NAME.souvenirs).focus();
    await page.keyboard.press('Delete');
    const message = toast(page, 'Deleted Souvenir shopping');
    await expect(message).toBeVisible();
    // Another edit while the message (8 s) is still up.
    await setWords(page, NAME.pontocho, 'Dinner by the river');
    await message.getByRole('button', { name: 'Undo' }).click();

    await expect(eventRow(page, NAME.souvenirs)).toBeVisible();
    await expect(eventRow(page, 'Dinner by the river')).toBeVisible();
  },
);

test('a reload keeps the trip as it was edited', async ({ page }) => {
  await setWords(page, NAME.tea, 'Tea ceremony in kimono');
  await quickAdd(page, DAY1, '20:00 Night walk');
  // Kyoto Station is the name of a block on the first day too: this is the last day's, a page on.
  const depart = eventRow(await showDay(page, DAY4), NAME.depart);
  await depart.focus();
  await page.keyboard.press('Delete');
  await expect(depart).toHaveCount(0);

  // No waiting for the delayed save: leaving the page saves at once.
  await page.reload();

  await expect(eventRow(page, NAME.tea)).toHaveAccessibleName(/^Gion, Activity, Tea ceremony in kimono, at 15:00/);
  // A time typed with the words is a flexible one.
  await expect(eventRow(part(await showDay(page, DAY1), 'Evening'), 'Night walk')).toHaveAccessibleName('Night walk, around 20:00');
  await expect(eventRow(await showDay(page, DAY4), NAME.depart)).toHaveCount(0);
  const saved = await savedTrip(page);
  expect(saved?.events[EVENT.tea.id]?.title).toBe('Tea ceremony in kimono');
  expect(saved?.events[EVENT.depart.id]).toBeUndefined();
});
