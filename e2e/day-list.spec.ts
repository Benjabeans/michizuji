import { DAY1, DAY2, DAY3, DAY4, EVENT, NAME, TITLE, tripFile } from './fixture.ts';
import { backupRow, dayColumn, dayHeader, eventRow, openPlanner, part, rowTitles, savedTrip, showDay, startAdding, stubMapSearch } from './helpers.ts';
import { expect, test } from './test.ts';

// The plan alone, with the menu's column beside it: three of the four days fit at once.
test.use({ prefs: { layout: 'plan' } });

test.beforeEach(async ({ page }) => {
  // What is typed into a day's add box is also looked for on the map: nothing is found there.
  await stubMapSearch(page);
  await openPlanner(page);
});

test('the trip shows each day in order, under its parts', async ({ page }) => {
  await expect(page.locator('[data-drop-day]')).toHaveCount(3);
  await expect(page.getByRole('button', { name: 'Earlier days' })).toBeDisabled();
  await expect(dayHeader(page, DAY1)).toHaveAccessibleName('Mon, Apr 7, Arrival, 3 planned');
  await expect(dayHeader(page, DAY2)).toHaveAccessibleName('Tue, Apr 8, Higashiyama, 4 planned');

  const day1 = dayColumn(page, DAY1);
  await expect(day1.getByRole('heading')).toHaveText(['Morning', 'Afternoon', 'Evening']);
  await expect(rowTitles(day1)).toHaveText([TITLE.arrive, TITLE.nijo, TITLE.pontocho]);
  // Called by its place; the category and the words go under it.
  await expect(eventRow(day1, NAME.arrive)).toHaveAccessibleName('Kyoto Station, Activity, Arrive, at 10:00, stop 1');
  await expect(day1.getByText('3 h 30 free')).toBeVisible();

  const day2 = dayColumn(page, DAY2);
  await expect(day2.getByRole('heading')).toHaveText(['Morning', 'Midday', 'Afternoon']);
  await expect(rowTitles(part(day2, 'Morning'))).toHaveText([TITLE.kiyomizu, TITLE.sannenzaka]);
  // The backup sits right under the event it would replace.
  await expect(rowTitles(part(day2, 'Midday'))).toHaveText([TITLE.nishiki, TITLE.udon]);
  await expect(backupRow(day2, NAME.udon)).toHaveAttribute('data-status', 'backup');
  await expect(backupRow(day2, NAME.udon)).toHaveAccessibleName('Udon in Gion, Meal, backup for Nishiki Market');
  const tea = eventRow(part(day2, 'Afternoon'), NAME.tea);
  await expect(tea).toHaveAccessibleName('Gion, Activity, Tea ceremony, at 15:00, stop 3, Book by Mar 20');
  await expect(tea).toContainText('¥4,500 each');

  // Clock order wins over the stored order: the 07:30 hike leads Wednesday.
  const day3 = dayColumn(page, DAY3);
  await expect(day3.getByRole('heading')).toHaveText(['Morning', 'Afternoon', 'Any time']);
  await expect(rowTitles(day3)).toHaveText([TITLE.inari, TITLE.bamboo, TITLE.souvenirs]);

  await expect(page.getByRole('button', { name: 'Stay: Lantern House, 2 nights, check out Apr 9' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Stay: Willow Machiya, 1 night/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Not placed yet/ })).toContainText('2');

  // The last day is a page further on, the others moving along in order.
  const day4 = await showDay(page, DAY4);
  await expect(page.locator('[data-drop-day]').first()).toHaveAttribute('data-drop-day', DAY2);
  await expect(dayColumn(page, DAY1)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Later days' })).toBeDisabled();
  await expect(rowTitles(part(day4, 'Midday'))).toHaveText([TITLE.depart]);
});

test('a time range and words typed into the add box make a block in the part its time falls in, its time a flexible one', async ({ page }) => {
  const day1 = dayColumn(page, DAY1);
  const field = await startAdding(day1, 'Add Meal');
  await field.fill('18:30-20:00 Dinner');
  // Nothing in the trip or on the map is called that: Enter takes the last row.
  await expect(page.getByRole('option', { name: 'No place yet, call it "Dinner"' })).toBeVisible();
  await field.press('Enter');

  const evening = part(day1, 'Evening');
  await expect(rowTitles(evening)).toHaveText([TITLE.pontocho, 'Dinner']);
  const added = eventRow(evening, 'Dinner');
  // A time typed for something new is a guide until it is said to be fixed.
  await expect(added).toHaveAccessibleName('Dinner, Meal, around 18:30');
  await expect(added).toHaveAttribute('data-flexible', 'true');
  await expect(added).toContainText('20:00');
  await expect(added).toHaveAttribute('aria-pressed', 'true');
  // The field stays open and empty, ready for the next line.
  await expect(field).toHaveValue('');
  await expect(field).toBeFocused();
  await expect
    .poll(async () => Object.values((await savedTrip(page))!.events).find((ev) => ev.date === DAY1 && ev.title === 'Dinner'))
    .toMatchObject({ start: 18 * 60 + 30, end: 20 * 60, partId: null, flexible: true });
});

test('words alone typed into the add box make a block with no place under "Any time"', async ({ page }) => {
  const day1 = dayColumn(page, DAY1);
  const field = await startAdding(day1);
  await field.fill('Buy rail passes');
  await field.press('Enter');

  const anyTime = part(day1, 'Any time');
  await expect(rowTitles(anyTime)).toHaveText(['Buy rail passes']);
  // No category: nothing under the title but that it has no place.
  await expect(eventRow(anyTime, 'Buy rail passes')).toHaveAccessibleName('Buy rail passes');
  await expect(eventRow(anyTime, 'Buy rail passes')).toHaveAttribute('data-plain', 'none');
  await expect(dayHeader(page, DAY1)).toHaveAccessibleName('Mon, Apr 7, Arrival, 4 planned');
});

test('Escape closes the add box without adding what was typed', async ({ page }) => {
  const day1 = dayColumn(page, DAY1);
  const field = await startAdding(day1, 'Add Activity');
  await expect(day1.getByRole('button', { name: 'Add Activity', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await field.fill('Half-typed idea');
  await expect(page.getByRole('listbox')).toBeVisible();

  // The first Escape closes the list, the second the box.
  await field.press('Escape');
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(field).toBeFocused();
  await field.press('Escape');

  await expect(field).toBeHidden();
  const add = day1.getByRole('button', { name: 'Add Activity', exact: true });
  await expect(add).toBeVisible();
  await expect(add).not.toHaveAttribute('aria-pressed');
  await expect(eventRow(page, 'Half-typed idea')).toHaveCount(0);
  await expect(rowTitles(day1)).toHaveCount(3);
});

test.describe('with dinner, which has no place, at a set time after the castle', () => {
  test.use({
    trip: (() => {
      const file = tripFile();
      const s = file.state;
      s.events[EVENT.pontocho.id] = { ...EVENT.pontocho, partId: null, start: 18 * 60, end: 20 * 60 };
      // A taxi back to the stay after dinner, saved on the day.
      s.days[DAY1] = { date: DAY1, label: 'Arrival', notes: '', outbound: { kind: 'own', title: 'Taxi', start: null, end: null, estMin: 30, route: null, cost: null, booking: { status: 'none', dueAt: null, ref: '', party: null, note: '' }, notes: '' } };
      return file;
    })(),
  });

  test('the time between the castle and dinner is all free: the way back to the stay is taken after dinner', async ({ page }) => {
    const day1 = dayColumn(page, DAY1);
    await expect(eventRow(day1, NAME.pontocho)).toBeVisible();
    await expect(day1.getByText('2 h free')).toBeVisible();
    await expect(day1.getByText('1 h 30 free')).toHaveCount(0);
  });
});
