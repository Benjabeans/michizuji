import { DAY1, DAY2, DAY3, DAY4, NAME, PLACE, TITLE } from './fixture.ts';
import { dayColumn, dayDrop, drag, eventRow, openPlanner, panel, part, rowTitles, showDay, toast } from './helpers.ts';
import { expect, test } from './test.ts';

// The plan alone: three of the four days fit beside the menu's column, the fourth a page on.
test.use({ prefs: { layout: 'plan' } });

test.beforeEach(async ({ page }) => {
  await openPlanner(page);
});

test('an event dragged above another in its part changes places with it', async ({ page }) => {
  const morning = part(dayColumn(page, DAY2), 'Morning');
  await expect(rowTitles(morning)).toHaveText([TITLE.kiyomizu, TITLE.sannenzaka]);

  await drag(page, eventRow(morning, NAME.sannenzaka), eventRow(morning, NAME.kiyomizu), 'top');

  await expect(rowTitles(morning)).toHaveText([TITLE.sannenzaka, TITLE.kiyomizu]);
  await expect(eventRow(morning, NAME.sannenzaka)).toHaveAttribute('aria-pressed', 'true');
});

test('an event dropped on another day\'s header moves to that day and keeps its time', async ({ page }) => {
  const day3 = dayColumn(page, DAY3);
  const day1 = dayColumn(page, DAY1);

  await drag(page, eventRow(day3, NAME.souvenirs), dayDrop(page, DAY1));

  await expect(rowTitles(part(day1, 'Any time'))).toHaveText([TITLE.souvenirs]);
  await expect(eventRow(day3, NAME.souvenirs)).toHaveCount(0);

  // A fixed-time event dropped on a later day lands in the part its time falls in there.
  await drag(page, eventRow(day1, NAME.nijo), dayDrop(page, DAY3));
  await expect(eventRow(part(day3, 'Afternoon'), NAME.nijo)).toHaveAccessibleName(/^Nijo Castle, Activity, at 14:00/);
  await expect(eventRow(day1, NAME.nijo)).toHaveCount(0);
});

test('an event dropped into a part of another day takes that day and part', async ({ page }) => {
  const day1 = dayColumn(page, DAY1);
  const day2 = dayColumn(page, DAY2);

  await drag(page, eventRow(day1, NAME.pontocho), eventRow(part(day2, 'Morning'), NAME.sannenzaka), 'bottom');

  await expect(rowTitles(part(day2, 'Morning'))).toHaveText([TITLE.kiyomizu, TITLE.sannenzaka, TITLE.pontocho]);
  await expect(part(day1, 'Evening')).toHaveCount(0);
});

test('a place dragged from the tray onto a day becomes an event there', async ({ page }) => {
  const chip = page.getByRole('button', { name: PLACE.path.name, exact: true });
  await showDay(page, DAY4);
  await drag(page, chip, dayDrop(page, DAY4));

  // The row is called by the place, with its local name after it; the new block's menu opens.
  await expect(rowTitles(part(dayColumn(page, DAY4), 'Any time'))).toHaveText([`${PLACE.path.name} ${PLACE.path.nameLocal}`]);
  const sheet = panel(page, 'Event');
  await expect(sheet).toHaveAccessibleName(`Event ${PLACE.path.name}`);
  await expect(sheet.getByRole('heading', { name: PLACE.path.name })).toBeVisible();
  await expect(sheet.getByRole('textbox', { name: 'A few words' })).toHaveValue('');
  await expect(chip).toHaveCount(0);
  await expect(page.getByRole('heading', { name: /Not placed yet/ })).toContainText('1');
});

test('a fixed-time event dropped in another part of its day stays put, and a message says why', async ({ page }) => {
  const day1 = dayColumn(page, DAY1);

  await drag(page, eventRow(day1, NAME.nijo), eventRow(part(day1, 'Morning'), NAME.arrive), 'top');

  await expect(toast(page, 'That event is fixed at 14:00. Change its time, or make it flexible, to move it to another part of the day.')).toBeVisible();
  await expect(rowTitles(part(day1, 'Morning'))).toHaveText([TITLE.arrive]);
  await expect(rowTitles(part(day1, 'Afternoon'))).toHaveText([TITLE.nijo]);
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
});
