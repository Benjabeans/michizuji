/**
 * The block, as the plan shows it and as its menu edits it. A block is called by its place,
 * else by a few words of the person's own, else by its category; what is left goes on the line
 * under the title. It is added from the foot of a day (or a part's "+"), by finding its place
 * or typing its words, and edited in a menu of sub-blocks that open in place.
 */
import type { Locator } from '@playwright/test';
import type { TripEvent, TripFile } from '@shared';
import { DAY1, DAY2, DAY4, EVENT, NAME, PLACE, TITLE, tripFile } from './fixture.ts';
import {
  choose,
  dayColumn,
  eventRow,
  openMenu,
  openPlanner,
  openSub,
  panel,
  part,
  rowOf,
  rowTitles,
  savedTrip,
  showDay,
  startAdding,
  stubMapSearch,
  subFace,
  subFields,
  toast,
} from './helpers.ts';
import type { MapHit } from './helpers.ts';
import { expect, PREFS_KEY, test } from './test.ts';

// The plan alone, so all four days are on screen.
test.use({ prefs: { layout: 'plan' } });

/** A real landmark the stubbed map search finds for "kinkaku"; the trip doesn't have it. */
const KINKAKU: MapHit = { name: 'Kinkaku-ji', local: '金閣寺', lat: 35.0394, lng: 135.7292 };
const findKinkaku = (q: string) => (/kinkaku/i.test(q) ? [KINKAKU] : []);

/** The menu's "A few words": under the title when there is a place, the title itself when there isn't. */
const wordsField = (sheet: Locator) => sheet.getByRole('textbox', { name: 'A few words' });

test.describe('what a block shows', () => {
  /**
   * Blocks with each of the other mixes of place, words and category, under "Any time" on the
   * last day, which the plan pages to: it shows three days beside the Plan layout's menu column.
   */
  const base: TripEvent = { ...EVENT.souvenirs, date: DAY4, partId: null, title: '', categoryId: null, placeId: null };
  const MORE = {
    /** A place and nothing else. */
    path: { ...base, id: 'ev-path', pos: 'm', placeId: PLACE.path.id },
    /** A place that is not on the map yet, and words. */
    kurama: { ...base, id: 'ev-kurama', pos: 'n', placeId: PLACE.kurama.id, title: 'Temple hike' },
    /** A category and nothing else. */
    meal: { ...base, id: 'ev-meal', pos: 'o', categoryId: 'meal' },
    /** Words and nothing else. */
    pack: { ...base, id: 'ev-pack', pos: 'p', title: 'Pack the bags' },
    /** Nothing at all. */
    blank: { ...base, id: 'ev-blank', pos: 'q' },
  } satisfies Record<string, TripEvent>;

  function trip(): TripFile {
    const file = tripFile();
    for (const ev of Object.values(MORE)) file.state.events[ev.id] = ev;
    return file;
  }
  test.use({ trip: trip() });

  test.beforeEach(async ({ page }) => {
    await openPlanner(page);
  });

  const parts = (row: Locator) => ({
    title: row.locator('.cal-title'),
    local: row.locator('.cal-local'),
    category: row.locator('.cal-cat'),
    words: row.locator('.cal-words'),
    facts: row.locator('.cal-fact'),
    stop: row.locator('.cal-num'),
  });

  test('a block with a place, a category and words: the place is the title, the category and words under it', async ({ page }) => {
    const row = eventRow(dayColumn(page, DAY1), NAME.arrive);
    const b = parts(row);
    await expect(row).toHaveAccessibleName('Kyoto Station, Activity, Arrive, at 10:00, stop 1');
    await expect(b.title).toHaveText(TITLE.arrive);
    await expect(b.local).toHaveText(PLACE.station.nameLocal);
    await expect(b.category).toHaveText('Activity');
    await expect(b.words).toHaveText('Arrive');
    await expect(b.facts).toHaveText(['30 min']);
    // The name says what and when; the rest of the line is the description.
    await expect(row).toHaveAccessibleDescription('30 min');
    await expect(b.stop).toHaveText('1');
    await expect(row).toHaveAttribute('data-color', 'blue');
    await expect(row).not.toHaveAttribute('data-plain');
  });

  test('a block with only a place is called by it, grey for want of a category, and numbered as a stop', async ({ page }) => {
    const row = eventRow(await showDay(page, DAY4), PLACE.path.name);
    const b = parts(row);
    await expect(row).toHaveAccessibleName(`${PLACE.path.name}, stop 2`);
    await expect(b.title).toHaveText(`${PLACE.path.name} ${PLACE.path.nameLocal}`);
    await expect(b.category).toHaveCount(0);
    await expect(b.words).toHaveCount(0);
    await expect(b.facts.filter({ hasText: /no place yet|nothing set yet/ })).toHaveCount(0);
    await expect(b.stop).toHaveText('2');
    await expect(row).toHaveAttribute('data-plain', 'none');
    await expect(row).not.toHaveAttribute('data-color');
    // It left the tray: it is planned now.
    await expect(page.getByRole('button', { name: PLACE.path.name, exact: true })).toHaveCount(0);
  });

  test('a block at a place not on the map has an empty stop box, and its words under the place', async ({ page }) => {
    const row = eventRow(await showDay(page, DAY4), PLACE.kurama.name);
    const b = parts(row);
    await expect(row).toHaveAccessibleName(`${PLACE.kurama.name}, Temple hike`);
    await expect(b.title).toHaveText(`${PLACE.kurama.name} ${PLACE.kurama.nameLocal}`);
    await expect(b.words).toHaveText('Temple hike');
    await expect(b.category).toHaveCount(0);
    await expect(row).toHaveAttribute('data-plain', 'none');
    // The box where its number would be: there, empty, dashed.
    await expect(b.stop).toHaveAttribute('data-none');
    await expect(b.stop).toHaveText('');
    await expect(b.stop).toBeVisible();
    await expect(row).toHaveAccessibleDescription('not on the map');
    await expect(b.stop).toHaveCSS('border-top-style', 'dashed');
  });

  test('a block with words and a category but no place is called by its words, says it has no place, and has an empty stop box', async ({ page }) => {
    const row = eventRow(dayColumn(page, DAY1), NAME.pontocho);
    const b = parts(row);
    await expect(row).toHaveAccessibleName('Dinner in Pontocho, Meal');
    await expect(b.title).toHaveText('Dinner in Pontocho');
    await expect(b.local).toHaveCount(0);
    await expect(b.category).toHaveText('Meal');
    // The words are the title, so they are not said again under it.
    await expect(b.words).toHaveCount(0);
    await expect(b.facts).toHaveText(['no place yet']);
    await expect(row).toHaveAccessibleDescription('no place yet');
    await expect(b.stop).toHaveAttribute('data-none');
    await expect(row).toHaveAttribute('data-color', 'rust');
  });

  test('a block with only a category is called by it', async ({ page }) => {
    const row = rowOf(await showDay(page, DAY4), MORE.meal.id);
    const b = parts(row);
    await expect(row).toHaveAccessibleName('Meal');
    await expect(b.title).toHaveText('Meal');
    await expect(b.category).toHaveCount(0);
    await expect(b.facts).toHaveText(['no place yet']);
    await expect(row).toHaveAttribute('data-color', 'rust');
    await expect(row).not.toHaveAttribute('data-plain');
  });

  test('a block with only words is called by them, and is grey', async ({ page }) => {
    const row = eventRow(await showDay(page, DAY4), 'Pack the bags');
    await expect(row).toHaveAccessibleName('Pack the bags');
    await expect(parts(row).facts).toHaveText(['no place yet']);
    await expect(row).toHaveAttribute('data-plain', 'none');
  });

  test('a block with nothing at all reads "Untitled", drawn dashed, and its menu says so', async ({ page }) => {
    const row = rowOf(await showDay(page, DAY4), MORE.blank.id);
    const b = parts(row);
    await expect(row).toHaveAccessibleName('Untitled');
    await expect(b.title).toHaveText('Untitled');
    await expect(b.facts).toHaveText(['nothing set yet']);
    await expect(row).toHaveAttribute('data-plain', 'blank');
    await expect(row).toHaveCSS('border-top-style', 'dashed');
    await expect(b.stop).toHaveAttribute('data-none');

    await row.click();
    const sheet = panel(page, 'Event');
    await expect(sheet).toHaveAccessibleName('Event Untitled');
    await expect(wordsField(sheet)).toHaveAttribute('placeholder', 'Untitled');
    // Nothing to call it by: the words are where to start.
    await expect(wordsField(sheet)).toBeFocused();
    await expect(sheet.getByText('No place yet', { exact: true })).toBeVisible();
  });

  test('the order of the day: Any time follows the parts, in the order kept', async ({ page }) => {
    await expect(rowTitles(part(await showDay(page, DAY4), 'Any time'))).toHaveText([
      `${PLACE.path.name} ${PLACE.path.nameLocal}`,
      `${PLACE.kurama.name} ${PLACE.kurama.nameLocal}`,
      'Meal',
      'Pack the bags',
      'Untitled',
    ]);
  });
});

test.describe('adding to a day', () => {
  test.beforeEach(async ({ page }) => {
    await stubMapSearch(page, findKinkaku);
    await openPlanner(page);
  });

  test('each category has a button that adds with it, and one adds with no category; the box stays open between them', async ({ page }) => {
    const day1 = dayColumn(page, DAY1);
    const buttons = day1.getByRole('group', { name: 'Add to this day' }).getByRole('button');
    await expect(buttons).toHaveText(['Activity', 'Meal', 'No category']);
    await expect(buttons.nth(0)).toHaveAccessibleName('Add Activity');
    await expect(buttons.nth(1)).toHaveAccessibleName('Add Meal');
    await expect(buttons.nth(2)).toHaveAccessibleName('Add with no category');

    const field = await startAdding(day1, 'Add Activity');
    await expect(field).toHaveAttribute('placeholder', 'A place, or 17:00 Dinner');
    // The category it adds with is said with the box, not only shown beside it.
    await expect(field).toHaveAccessibleDescription('Activity');
    const pressed = (name: string) => day1.getByRole('button', { name, exact: true });
    await expect(pressed('Add Activity')).toHaveAttribute('aria-pressed', 'true');
    await expect(pressed('Add Meal')).toHaveAttribute('aria-pressed', 'false');
    await field.fill('Temple stamps');
    await field.press('Enter');
    await expect(eventRow(day1, 'Temple stamps')).toHaveAccessibleName('Temple stamps, Activity');
    await expect(eventRow(day1, 'Temple stamps')).toHaveAttribute('data-color', 'blue');

    // Another category while the box is open: the focus stays in the box.
    await pressed('Add Meal').click();
    await expect(pressed('Add Meal')).toHaveAttribute('aria-pressed', 'true');
    await expect(pressed('Add Activity')).toHaveAttribute('aria-pressed', 'false');
    await expect(field).toBeFocused();
    await field.fill('Ramen');
    await field.press('Enter');
    await expect(eventRow(day1, 'Ramen')).toHaveAccessibleName('Ramen, Meal');
    await expect(eventRow(day1, 'Ramen')).toHaveAttribute('data-color', 'rust');

    await pressed('Add with no category').click();
    await expect(pressed('Add with no category')).toHaveAttribute('aria-pressed', 'true');
    await field.fill('Walk');
    await field.press('Enter');
    await expect(eventRow(day1, 'Walk')).toHaveAccessibleName('Walk');
    await expect(eventRow(day1, 'Walk')).toHaveAttribute('data-plain', 'none');

    await expect(rowTitles(part(day1, 'Any time'))).toHaveText(['Temple stamps', 'Ramen', 'Walk']);
    // Enter in the empty box closes it.
    await field.press('Enter');
    await expect(field).toBeHidden();
    await expect(pressed('Add Activity')).not.toHaveAttribute('aria-pressed');
  });

  test('"12:00 nishi" and Enter add a block at Nishiki Market at 12:00, with no words', async ({ page }) => {
    const day1 = dayColumn(page, DAY1);
    const field = await startAdding(day1, 'Add Meal');
    await field.fill('12:00 nishi');

    const list = page.getByRole('listbox');
    const own = list.getByRole('group', { name: 'Your places' }).getByRole('option');
    await expect(own).toHaveCount(1);
    await expect(own).toContainText(PLACE.nishiki.name);
    // With no arrow pressed, Enter takes the first of the trip's own places.
    await expect(own).toHaveAttribute('aria-selected', 'true');
    await expect(list.getByRole('option', { name: 'No place yet, call it "nishi"' })).toBeVisible();
    await field.press('Enter');

    const row = eventRow(part(day1, 'Midday'), NAME.nishiki);
    // The time typed is a guide, not an appointment, until it is said to be fixed.
    await expect(row).toHaveAccessibleName('Nishiki Market, Meal, around 12:00, stop 2');
    await expect(row).toHaveAttribute('data-flexible', 'true');
    await expect(row.locator('.cal-words')).toHaveCount(0);
    await expect(field).toHaveValue('');
    await expect(field).toBeFocused();
    await expect
      .poll(async () => Object.values((await savedTrip(page))!.events).find((ev) => ev.date === DAY1 && ev.placeId === PLACE.nishiki.id))
      .toMatchObject({ title: '', categoryId: 'meal', start: 12 * 60, end: null, partId: null, flexible: true });
  });

  test('a place found on the map is added with the arrow keys, and one Undo takes back both the block and the place', async ({ page }) => {
    const day2 = dayColumn(page, DAY2);
    const field = await startAdding(day2, 'Add Activity');
    await field.fill('kinkaku');

    const list = page.getByRole('listbox');
    const found = list.getByRole('group', { name: 'On the map' }).getByRole('option');
    await expect(found).toHaveCount(1);
    await expect(found).toContainText(KINKAKU.name);
    // A result from the map is never what Enter takes unasked: the last row is highlighted.
    const last = list.getByRole('option', { name: 'No place yet, call it "kinkaku"' });
    await expect(last).toHaveAttribute('aria-selected', 'true');
    await expect(found).toHaveAttribute('aria-selected', 'false');

    await field.press('ArrowDown');
    await expect(found).toHaveAttribute('aria-selected', 'true');
    await expect(field).toHaveAttribute('aria-activedescendant', (await found.getAttribute('id'))!);
    await field.press('Enter');

    const row = eventRow(day2, KINKAKU.name);
    await expect(row).toHaveAccessibleName(/^Kinkaku-ji, Activity(,|$)/);
    await expect(row.locator('.cal-local')).toHaveText(KINKAKU.local!);
    await expect
      .poll(async () => Object.values((await savedTrip(page))!.places).find((p) => p.name === KINKAKU.name))
      .toMatchObject({ lat: KINKAKU.lat, lng: KINKAKU.lng, nameLocal: KINKAKU.local, located: 'search' });

    await field.press('Escape');
    await expect(field).toBeHidden();
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(toast(page, 'Undid: add event')).toBeVisible();
    await expect(eventRow(day2, KINKAKU.name)).toHaveCount(0);
    await expect.poll(async () => Object.values((await savedTrip(page))!.places).some((p) => p.name === KINKAKU.name)).toBe(false);
    // That was the only step: nothing more to undo.
    await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
  });

  test('Escape adds nothing, even after a map result came in', async ({ page }) => {
    const day2 = dayColumn(page, DAY2);
    const field = await startAdding(day2);
    await field.fill('kinkaku');
    await expect(page.getByRole('option', { name: /^Kinkaku-ji/ })).toBeVisible();
    await field.press('Escape');
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await field.press('Escape');
    await expect(field).toBeHidden();
    await expect(eventRow(page, 'kinkaku')).toHaveCount(0);
    await expect(eventRow(page, KINKAKU.name)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
  });

  test('leaving the box with words in it adds them as a block with no place', async ({ page }) => {
    const day1 = dayColumn(page, DAY1);
    const field = await startAdding(day1, 'Add Meal');
    await field.fill('Night market');
    await page.getByRole('heading', { name: 'Plan', exact: true }).click();

    await expect(field).toBeHidden();
    await expect(eventRow(part(day1, 'Any time'), 'Night market')).toHaveAccessibleName('Night market, Meal');
  });

  test('a part\'s "+" opens the box in that part, with the category last added with', async ({ page }) => {
    const day2 = dayColumn(page, DAY2);
    // A meal added at the foot of the day first.
    const foot = await startAdding(day2, 'Add Meal');
    await foot.fill('Snack');
    await foot.press('Enter');
    await foot.press('Escape');
    await expect(foot).toBeHidden();

    const morning = part(day2, 'Morning');
    await morning.getByRole('button', { name: 'Add to morning' }).click();
    const field = day2.getByRole('combobox', { name: 'Add to morning' });
    await expect(field).toBeFocused();
    const buttons = day2.getByRole('group', { name: 'Add to morning' });
    await expect(buttons.getByRole('button', { name: 'Add Meal', exact: true })).toHaveAttribute('aria-pressed', 'true');
    // The box sits in the part: what it adds goes there, not under "Any time".
    await expect(morning.getByRole('combobox', { name: 'Add to morning' })).toBeVisible();
    await field.fill('Matcha break');
    await field.press('Enter');

    await expect(rowTitles(morning)).toHaveText([TITLE.kiyomizu, TITLE.sannenzaka, 'Matcha break']);
    await expect(eventRow(morning, 'Matcha break')).toHaveAccessibleName('Matcha break, Meal');
    await field.press('Escape');
    await expect(field).toBeHidden();
  });
});

test.describe('the event menu', () => {
  test.beforeEach(async ({ page }) => {
    await stubMapSearch(page, findKinkaku);
    await openPlanner(page);
  });

  const LABELS = ['When', 'Where', 'Booking', 'Cost', 'Backup', 'Notes'] as const;

  test('its sub-blocks open and close, their fields are out of reach while shut, and a row has one drawer open at a time', async ({ page }) => {
    const sheet = await openMenu(page, NAME.nijo);
    for (const label of LABELS) {
      const face = subFace(sheet, label);
      await expect(face, label).toHaveAttribute('aria-expanded', 'false');
      // The face controls its fields, which are hidden while it is shut.
      const fields = sheet.locator(`[id="${(await face.getAttribute('aria-controls'))!}"]`);
      await expect(fields, label).toHaveAttribute('role', 'group');
      await expect(fields, label).toBeHidden();
      await expect(subFields(sheet, label), label).toHaveCount(0);
    }
    // Empty ones say so.
    await expect(subFace(sheet, 'Booking')).toHaveAccessibleName('Booking, nothing set');
    await expect(subFace(sheet, 'Backup')).toHaveAccessibleName('Backup, nothing set');
    await expect(subFace(sheet, 'Notes')).toHaveAccessibleName('Notes, nothing set');
    await expect(subFace(sheet, 'Cost')).toContainText('¥1,300');

    // Shut, the keyboard goes from face to face, past the fields.
    await subFace(sheet, 'When').focus();
    await page.keyboard.press('Tab');
    await expect(subFace(sheet, 'Where')).toBeFocused();

    // Open, it goes into them.
    const when = await openSub(sheet, 'When');
    await expect(when.getByRole('combobox', { name: 'Day', exact: true })).toBeVisible();
    await subFace(sheet, 'When').focus();
    await page.keyboard.press('Tab');
    await expect(when.getByRole('combobox', { name: 'Day', exact: true })).toBeFocused();

    // Booking and Cost share a row: opening one shuts the other.
    const booking = await openSub(sheet, 'Booking');
    await expect(booking.getByRole('combobox', { name: 'Status' })).toBeVisible();
    const cost = await openSub(sheet, 'Cost');
    await expect(cost.getByRole('textbox', { name: 'Amount' })).toHaveValue('1,300');
    await expect(subFace(sheet, 'Booking')).toHaveAttribute('aria-expanded', 'false');
    await expect(booking).toBeHidden();
    // A drawer in the next row leaves this one be.
    await openSub(sheet, 'Notes');
    await expect(cost).toBeVisible();
    await openSub(sheet, 'Backup');
    await expect(subFace(sheet, 'Notes')).toHaveAttribute('aria-expanded', 'false');
    await expect(subFields(sheet, 'Notes')).toHaveCount(0);
    await expect(when).toBeVisible();

    // Pressed again, a face shuts its fields.
    await subFace(sheet, 'When').click();
    await expect(subFace(sheet, 'When')).toHaveAttribute('aria-expanded', 'false');
    await expect(subFields(sheet, 'When')).toHaveCount(0);
  });

  test('which sub-blocks are open is kept when the menu closes, for the next block, and after a reload', async ({ page }) => {
    let sheet = await openMenu(page, NAME.nijo);
    await openSub(sheet, 'When');
    await openSub(sheet, 'Cost');
    await expect.poll(async () => (JSON.parse((await page.evaluate((k) => localStorage.getItem(k), PREFS_KEY))!) as { menuOpen: string[] }).menuOpen).toEqual(['when', 'cost']);

    const expectOpen = async (menu: Locator) => {
      for (const label of LABELS) await expect(subFace(menu, label), label).toHaveAttribute('aria-expanded', label === 'When' || label === 'Cost' ? 'true' : 'false');
      await expect(subFields(menu, 'When')).toBeVisible();
      await expect(subFields(menu, 'Cost')).toBeVisible();
    };

    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(sheet).toBeHidden();
    sheet = await openMenu(page, NAME.nijo);
    await expectOpen(sheet);

    // Another block, from the plan while the menu is open.
    await eventRow(page, NAME.pontocho).click();
    await expect(sheet).toHaveAccessibleName(`Event ${NAME.pontocho}`);
    await expectOpen(sheet);

    await page.reload();
    await expectOpen(await openMenu(page, NAME.tea));
  });

  test.describe('with sub-blocks left open on this device before', () => {
    test.use({ prefs: { layout: 'plan', menuOpen: ['where', 'notes'] } });

    test('the menu opens with them open', async ({ page }) => {
      const sheet = await openMenu(page, NAME.nijo);
      for (const label of LABELS) await expect(subFace(sheet, label), label).toHaveAttribute('aria-expanded', label === 'Where' || label === 'Notes' ? 'true' : 'false');
      await expect(subFields(sheet, 'Where').getByRole('combobox', { name: 'Place' })).toHaveValue(PLACE.nijo.name);
      await expect(subFields(sheet, 'Notes').getByRole('textbox', { name: 'Notes' })).toBeVisible();
    });
  });

  test('pressing an empty sub-block puts the focus in its first field', async ({ page }) => {
    const sheet = await openMenu(page, NAME.pontocho);
    await expect(subFace(sheet, 'Where')).toHaveAccessibleName('Where, nothing set');
    await subFace(sheet, 'Where').click();
    await expect(sheet.getByRole('combobox', { name: 'Place' })).toBeFocused();

    await subFace(sheet, 'Cost').click();
    await expect(sheet.getByRole('textbox', { name: 'Amount' })).toBeFocused();

    await subFace(sheet, 'Booking').click();
    await expect(sheet.getByRole('combobox', { name: 'Status' })).toBeFocused();

    await subFace(sheet, 'Notes').click();
    await expect(sheet.getByRole('textbox', { name: 'Notes' })).toBeFocused();

    await subFace(sheet, 'Backup').click();
    await expect(sheet.getByRole('button', { name: 'Add a backup' })).toBeFocused();
  });

  test('the category can be taken away and given back, and the block is grey without one', async ({ page }) => {
    const sheet = await openMenu(page, NAME.nijo);
    const category = sheet.getByRole('combobox', { name: 'Category' });
    await expect(category).toHaveText('Activity', { useInnerText: true });
    const row = eventRow(page, NAME.nijo);

    await choose(page, category, 'No category');
    await expect(row).toHaveAccessibleName('Nijo Castle, at 14:00, stop 2');
    await expect(row).toHaveAttribute('data-plain', 'none');
    await expect(row).not.toHaveAttribute('data-color');
    await expect.poll(async () => (await savedTrip(page))?.events[EVENT.nijo.id]?.categoryId).toBeNull();

    await choose(page, category, 'Activity');
    await expect(row).toHaveAccessibleName('Nijo Castle, Activity, at 14:00, stop 2');
    await expect(row).toHaveAttribute('data-color', 'blue');
    await expect(row).not.toHaveAttribute('data-plain');
    await expect.poll(async () => (await savedTrip(page))?.events[EVENT.nijo.id]?.categoryId).toBe('activity');
  });

  test('with no place, the words are typed as the title, and the block goes by its category when they are cleared', async ({ page }) => {
    const sheet = await openMenu(page, NAME.pontocho);
    // The title is the words, in a large field; the heading is kept for screen readers only.
    await expect(sheet.getByRole('heading', { level: 3, name: NAME.pontocho })).toHaveClass(/sr-only/);
    const words = wordsField(sheet);
    await expect(words).toHaveValue(NAME.pontocho);
    await expect(words).toHaveAttribute('placeholder', 'Meal');
    await expect(sheet.getByText('No place yet', { exact: true })).toBeVisible();

    await words.fill('Dinner by the river');
    await expect(sheet).toHaveAccessibleName('Event Dinner by the river');
    await expect(eventRow(page, 'Dinner by the river')).toHaveAccessibleName('Dinner by the river, Meal');
    await expect(eventRow(page, NAME.pontocho)).toHaveCount(0);

    await words.fill('');
    await expect(sheet).toHaveAccessibleName('Event Meal');
    await expect(eventRow(dayColumn(page, DAY1), 'Meal')).toHaveAccessibleName('Meal');
    await expect.poll(async () => (await savedTrip(page))?.events[EVENT.pontocho.id]?.title).toBe('');
  });

  test('a new block from "Add event" starts in its words', async ({ page }) => {
    await page.getByRole('button', { name: 'Add event' }).click();
    const sheet = panel(page, 'Event');
    // Named by the first category until it has words or a place.
    await expect(sheet).toHaveAccessibleName('Event Activity');
    await expect(wordsField(sheet)).toBeFocused();
    await page.keyboard.type('Onsen');
    await expect(sheet).toHaveAccessibleName('Event Onsen');
    await expect(eventRow(dayColumn(page, DAY1), 'Onsen')).toHaveAccessibleName('Onsen, Activity');
  });

  test('When: a time typed in any form, the part chips, "Any time", and how long it takes', async ({ page }) => {
    const sheet = await openMenu(page, NAME.sannenzaka);
    const when = await openSub(sheet, 'When');
    const day2 = dayColumn(page, DAY2);
    const start = when.getByRole('textbox', { name: 'Start', exact: true });
    const end = when.getByRole('textbox', { name: 'End', exact: true });
    const chip = (name: string) => when.getByRole('button', { name, exact: true });
    await expect(subFace(sheet, 'When')).toContainText('Morning');
    await expect(chip('Morning')).toHaveAttribute('aria-pressed', 'true');
    await expect(start).toHaveValue('');
    await expect(end).toBeDisabled();
    await expect(when.getByText('Type any time: "17", "5pm", "17:00-19:30".')).toBeVisible();

    // No set time: how long it takes.
    const length = when.getByRole('textbox', { name: 'Takes about' });
    await length.fill('45 min');
    await length.press('Enter');
    await expect(eventRow(day2, NAME.sannenzaka).locator('.cal-fact')).toHaveText(['about 45 min', 'no place yet']);
    await expect(subFace(sheet, 'When')).toContainText('about 45 min');

    // A time, typed loosely: a clock time now, in the part its clock puts it. The first time an
    // event is given is a flexible one.
    await start.fill('5pm');
    await start.press('Enter');
    await expect(start).toHaveValue('17:00');
    await expect(eventRow(part(day2, 'Evening'), NAME.sannenzaka)).toHaveAccessibleName('Sannenzaka stroll, Activity, around 17:00');
    await expect(when.getByRole('checkbox', { name: 'Flexible' })).toBeChecked();
    await expect(chip('Evening')).toHaveAttribute('aria-pressed', 'false');
    await expect(end).toBeEnabled();
    await end.fill('19:30');
    await end.press('Enter');
    await expect(when.getByText('2 h 30', { exact: true })).toBeVisible();
    // With a start and an end there is nothing to guess.
    await expect(when.getByRole('textbox', { name: 'Takes about' })).toHaveCount(0);
    // Planned from Los Angeles for Kyoto: the same time where the reader is.
    await expect(when.getByText(/^In your time \(/)).toBeVisible();
    await expect(subFace(sheet, 'When')).toContainText('17:00');
    await expect(eventRow(day2, NAME.sannenzaka)).toContainText('19:30');

    // A part pressed: the time goes.
    await chip('Afternoon').click();
    await expect(start).toHaveValue('');
    await expect(eventRow(part(day2, 'Afternoon'), NAME.sannenzaka)).toHaveAccessibleName('Sannenzaka stroll, Activity');
    await expect(chip('Afternoon')).toHaveAttribute('aria-pressed', 'true');

    // Any time: no part either.
    await chip('Any time').click();
    await expect(rowTitles(part(day2, 'Any time'))).toHaveText([TITLE.sannenzaka]);
    await expect(subFace(sheet, 'When')).toContainText('Any time');
    await expect.poll(async () => (await savedTrip(page))?.events[EVENT.sannenzaka.id]).toMatchObject({ start: null, end: null, partId: null });
  });

  test('Where: one of the trip\'s places picked from the list', async ({ page }) => {
    const sheet = await openMenu(page, NAME.pontocho);
    const where = await openSub(sheet, 'Where');
    const field = where.getByRole('combobox', { name: 'Place' });
    await expect(field).toHaveAttribute('placeholder', 'Find a place');
    await field.click();
    const own = page.getByRole('listbox').getByRole('group', { name: 'Your places' }).getByRole('option');
    await expect(own).toHaveCount(Object.keys(PLACE).length);
    await own.filter({ hasText: PLACE.gion.name }).click();

    // Called by its place now; its words go under the place.
    await expect(field).toHaveValue(PLACE.gion.name);
    await expect(sheet).toHaveAccessibleName(`Event ${PLACE.gion.name}`);
    await expect(sheet.getByRole('heading', { level: 3, name: PLACE.gion.name })).toBeVisible();
    await expect(wordsField(sheet)).toHaveValue(NAME.pontocho);
    await expect(eventRow(dayColumn(page, DAY1), PLACE.gion.name)).toHaveAccessibleName(/^Gion, Meal, Dinner in Pontocho, stop 3$/);
    await expect(where.getByRole('link', { name: `Open ${PLACE.gion.name} in Google Maps` })).toHaveAttribute('href', /query=35\.0037,135\.7785$/);

    // Under it, the place's own details, edited right here. The tea ceremony is at Gion too, so
    // a change here changes it there, and the last line goes to the place's own panel to see that.
    const here = where.getByRole('group', { name: 'This place' });
    await expect(here.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(PLACE.gion.name);
    await expect(here.getByRole('textbox', { name: 'Local name' })).toHaveValue(PLACE.gion.nameLocal);
    await expect(here).toContainText('Also used by 1 other event. A change here changes it there too.');
    const alone = here.getByRole('button', { name: `See what uses it, or delete it: ${PLACE.gion.name}` });
    await expect(alone).toBeVisible();
    await alone.click();
    await expect(panel(page, 'Place')).toHaveAccessibleName(`Place ${PLACE.gion.name}`);
  });

  test('Where: a place found on the map', async ({ page }) => {
    const sheet = await openMenu(page, NAME.sannenzaka);
    const where = await openSub(sheet, 'Where');
    const field = where.getByRole('combobox', { name: 'Place' });
    await field.fill('kinkaku');
    const found = page.getByRole('listbox').getByRole('group', { name: 'On the map' }).getByRole('option');
    await expect(found).toContainText(KINKAKU.name);
    await found.click();

    await expect(sheet).toHaveAccessibleName(`Event ${KINKAKU.name}`);
    await expect(sheet.getByText(KINKAKU.local!, { exact: true })).toBeVisible();
    await expect(eventRow(page, KINKAKU.name)).toHaveAccessibleName(/^Kinkaku-ji, Activity, Sannenzaka stroll, stop \d$/);
    await expect(where.getByRole('link', { name: `Open ${KINKAKU.name} in Google Maps` })).toBeVisible();
    await expect
      .poll(async () => Object.values((await savedTrip(page))!.places).find((p) => p.name === KINKAKU.name))
      .toMatchObject({ lat: KINKAKU.lat, lng: KINKAKU.lng, located: 'search' });
  });

  test('Where: a new place added by name, not on the map yet', async ({ page }) => {
    const sheet = await openMenu(page, NAME.souvenirs);
    const where = await openSub(sheet, 'Where');
    const field = where.getByRole('combobox', { name: 'Place' });

    // A name the trip already has is picked, not added again.
    await field.fill('Gion');
    await expect(page.getByRole('listbox').getByRole('option', { name: /^Gion/ })).toBeVisible();
    await expect(page.getByRole('option', { name: /^Add "/ })).toHaveCount(0);

    await field.fill('Teramachi arcade');
    await page.getByRole('option', { name: 'Add "Teramachi arcade" as a new place, not on the map yet' }).click();
    await expect(sheet).toHaveAccessibleName('Event Teramachi arcade');
    await expect(eventRow(page, 'Teramachi arcade')).toHaveAccessibleName('Teramachi arcade, Activity, Souvenir shopping');
    // It can be put on the map right here: picked on the map, or its coordinates pasted.
    await expect(where.getByText('Not on the map yet', { exact: true })).toBeVisible();
    await expect(where.getByRole('button', { name: 'Pick on the map where Teramachi arcade is' })).toBeVisible();
    await expect(where.getByRole('textbox', { name: 'Coordinates or a Google Maps link' })).toBeVisible();
    await expect(where.getByRole('group', { name: 'This place' }).getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('Teramachi arcade');
    await expect(subFace(sheet, 'Where')).toContainText('Not on the map yet');
    await expect
      .poll(async () => Object.values((await savedTrip(page))!.places).find((p) => p.name === 'Teramachi arcade'))
      .toMatchObject({ lat: null, lng: null, located: 'none' });
  });

  test('Where: the place cleared with its button, or by emptying the field', async ({ page }) => {
    let sheet = await openMenu(page, NAME.tea);
    let where = await openSub(sheet, 'Where');
    await where.getByRole('button', { name: 'Clear the place' }).click();
    // Called by its words again.
    await expect(sheet).toHaveAccessibleName('Event Tea ceremony');
    await expect(eventRow(page, 'Tea ceremony')).toHaveAccessibleName('Tea ceremony, Activity, at 15:00, Book by Mar 20');
    await expect(where.getByRole('combobox', { name: 'Place' })).toHaveValue('');
    await expect(where.getByRole('combobox', { name: 'Place' })).toBeFocused();
    await expect(subFace(sheet, 'Where')).toHaveAccessibleName('Where, nothing set');
    await expect.poll(async () => (await savedTrip(page))?.events[EVENT.tea.id]?.placeId).toBeNull();

    sheet = await openMenu(page, NAME.kiyomizu);
    where = await openSub(sheet, 'Where');
    const field = where.getByRole('combobox', { name: 'Place' });
    await field.fill('');
    await field.press('Tab');
    await expect(sheet).toHaveAccessibleName('Event Activity');
    await expect.poll(async () => (await savedTrip(page))?.events[EVENT.kiyomizu.id]?.placeId).toBeNull();
  });

  // The title's words field takes the focus only in a block that was empty when its menu
  // opened. Clearing the place of a block with no words brings that field in too, and the focus
  // must stay where the person is working, in the Place field.
  test('clearing the place of a block with no words leaves the focus in the Place field', async ({ page }) => {
    const sheet = await openMenu(page, NAME.kiyomizu);
    const where = await openSub(sheet, 'Where');
    await where.getByRole('button', { name: 'Clear the place' }).click();
    await expect(sheet).toHaveAccessibleName('Event Activity');
    await expect(where.getByRole('combobox', { name: 'Place' })).toBeFocused();
  });

  test('Cost stands alone: an amount, and whether it is for each person', async ({ page }) => {
    const sheet = await openMenu(page, NAME.pontocho);
    await expect(subFace(sheet, 'Cost')).toHaveAccessibleName('Cost, nothing set');
    await subFace(sheet, 'Cost').click();
    const cost = subFields(sheet, 'Cost');
    const amount = cost.getByRole('textbox', { name: 'Amount' });
    await expect(amount).toBeFocused();
    await expect(cost.getByRole('combobox', { name: 'Currency' })).toHaveText('JPY', { useInnerText: true });
    await amount.fill('3500');
    await amount.press('Enter');
    await expect(subFace(sheet, 'Cost')).toContainText('¥3,500');
    await cost.getByRole('checkbox', { name: 'Each person' }).check();
    await expect(subFace(sheet, 'Cost')).toContainText('¥3,500 each');
    await expect(eventRow(page, NAME.pontocho).locator('.cal-fact')).toHaveText(['¥3,500 each', 'no place yet']);

    // The booking is left as it was.
    await expect(subFace(sheet, 'Booking')).toHaveAccessibleName('Booking, nothing set');
    await expect
      .poll(async () => (await savedTrip(page))?.events[EVENT.pontocho.id])
      .toMatchObject({ cost: { amount: 3500, currency: 'JPY', perPerson: true }, booking: EVENT.pontocho.booking });

    // Emptied, there is no cost again.
    await amount.fill('');
    await amount.press('Enter');
    await expect(subFace(sheet, 'Cost')).toHaveAccessibleName('Cost, nothing set');
    await expect.poll(async () => (await savedTrip(page))?.events[EVENT.pontocho.id]?.cost).toBeNull();
  });

  test('the link is kept with the notes', async ({ page }) => {
    const sheet = await openMenu(page, NAME.nijo);
    const where = await openSub(sheet, 'Where');
    // The link under Where is the place's own (its website or its page on a map), not the event's.
    const placeLink = where.getByRole('group', { name: 'This place' }).getByRole('textbox', { name: 'Link' });
    await expect(placeLink).toHaveValue('');
    const notes = await openSub(sheet, 'Notes');
    await notes.getByRole('textbox', { name: 'Notes' }).fill('Tickets at the east gate\nNo photos inside');
    const link = notes.getByRole('textbox', { name: 'Link' });
    await link.fill('https://www.example.org/nijo');
    await expect(notes.getByRole('link', { name: 'Open the link' })).toHaveAttribute('href', 'https://www.example.org/nijo');
    await expect(subFace(sheet, 'Notes')).toContainText('Link: example.org');
    await expect(subFace(sheet, 'Notes')).toContainText('Tickets at the east gate');
    // The first line of the notes shows on the block.
    await expect(eventRow(page, NAME.nijo).locator('.cal-meta')).toHaveText('Tickets at the east gate');
    await expect.poll(async () => (await savedTrip(page))?.events[EVENT.nijo.id]).toMatchObject({ url: 'https://www.example.org/nijo', notes: 'Tickets at the east gate\nNo photos inside' });
    // The place's link is left as it was.
    await expect(placeLink).toHaveValue('');
    expect((await savedTrip(page))?.places[PLACE.nijo.id]?.url).toBe('');
  });

  test('a backup says what it stands in for, and its Backup sub-block can make it its own event', async ({ page }) => {
    const sheet = await openMenu(page, NAME.udon);
    await expect(sheet.locator('.menu-crumb')).toContainText('Backup');
    await expect(subFace(sheet, 'Backup')).toContainText(`For ${NAME.nishiki}`);
    const backup = await openSub(sheet, 'Backup');
    await expect(backup.getByRole('button', { name: NAME.nishiki })).toBeVisible();
    await backup.getByRole('button', { name: 'Make it its own event' }).click();
    await expect(eventRow(page, NAME.udon)).toHaveAccessibleName(/^Udon in Gion, Meal(,|$)/);
    await expect(eventRow(page, NAME.udon)).not.toHaveAttribute('data-status');
  });
});

test.describe('categories in settings', () => {
  test.beforeEach(async ({ page }) => {
    await openPlanner(page);
    await page.getByRole('button', { name: 'Trip settings' }).click();
  });

  test('removing a category leaves its blocks with none, and Undo gives it back', async ({ page }) => {
    const settings = panel(page, 'Settings');
    const remove = settings.getByRole('button', { name: 'Remove Meal' });
    await remove.hover();
    await expect(page.getByText('3 events will be left with no category.').first()).toBeVisible();
    await remove.click();

    const message = toast(page, 'Removed Meal. 3 events have no category now.');
    await expect(message).toBeVisible();
    const day1 = dayColumn(page, DAY1);
    await expect(eventRow(day1, NAME.pontocho)).toHaveAccessibleName('Dinner in Pontocho');
    await expect(eventRow(day1, NAME.pontocho)).toHaveAttribute('data-plain', 'none');
    await expect(eventRow(page, NAME.nishiki)).toHaveAccessibleName('Nishiki Market, Lunch, at 12:00, stop 2');
    await expect(page.getByRole('group', { name: 'Add to this day' }).first().getByRole('button')).toHaveText(['Activity', 'No category']);
    await expect.poll(async () => (await savedTrip(page))?.events[EVENT.nishiki.id]?.categoryId).toBeNull();

    await message.getByRole('button', { name: 'Undo' }).click();
    await expect(eventRow(day1, NAME.pontocho)).toHaveAccessibleName('Dinner in Pontocho, Meal');
    await expect(eventRow(day1, NAME.pontocho)).toHaveAttribute('data-color', 'rust');
    await expect(settings.getByRole('button', { name: 'Remove Meal' })).toBeVisible();
    await expect.poll(async () => (await savedTrip(page))?.events[EVENT.nishiki.id]?.categoryId).toBe('meal');
  });

  // The warning shows as a tooltip on hover and keyboard focus; a screen reader hears it as the
  // button's description.
  test('the remove button of a category in use says what removing it does', async ({ page }) => {
    const remove = panel(page, 'Settings').getByRole('button', { name: 'Remove Meal' });
    await expect(remove).toHaveAccessibleDescription('3 events will be left with no category.');
  });

  test('the last category can be removed too: every block is grey, and a day has one plain "Add"', async ({ page }) => {
    const settings = panel(page, 'Settings');
    await settings.getByRole('button', { name: 'Remove Meal' }).click();
    await expect(toast(page, 'Removed Meal. 3 events have no category now.')).toBeVisible();
    await settings.getByRole('button', { name: 'Remove Activity' }).click();
    const message = toast(page, 'Removed Activity. 9 events have no category now.');
    await expect(message).toBeVisible();

    await expect(settings.getByText('No categories. Blocks are added without one.')).toBeVisible();
    await expect(page.locator('.cal-block:not([data-plain])')).toHaveCount(0);
    await expect(eventRow(page, NAME.nijo)).toHaveAccessibleName('Nijo Castle, at 14:00, stop 2');
    const day1 = dayColumn(page, DAY1);
    await expect(day1.getByRole('group', { name: 'Add to this day' }).getByRole('button')).toHaveText(['Add']);
    await expect(day1.getByRole('button', { name: 'Add', exact: true })).toBeVisible();
    await expect.poll(async () => (await savedTrip(page))?.trip.categories).toEqual([]);

    // A block's menu offers no category but "No category".
    await settings.getByRole('button', { name: 'Close' }).click();
    const sheet = await openMenu(page, NAME.nijo);
    await sheet.getByRole('combobox', { name: 'Category' }).click();
    await expect(page.getByRole('listbox').getByRole('option')).toHaveText(['No category']);
    await page.keyboard.press('Escape');

    await message.getByRole('button', { name: 'Undo' }).click();
    await expect(eventRow(page, NAME.nijo)).toHaveAccessibleName('Nijo Castle, Activity, at 14:00, stop 2');
    await expect(eventRow(day1, NAME.pontocho)).toHaveAccessibleName('Dinner in Pontocho');
    await expect.poll(async () => (await savedTrip(page))?.trip.categories.map((c) => c.id)).toEqual(['activity']);
  });
});
