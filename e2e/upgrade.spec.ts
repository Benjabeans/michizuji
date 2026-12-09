import { readFile, writeFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import type { Transport, TripEventV1, TripEventV2, TripEventV3, TripFileV1, TripFileV2, TripFileV3 } from '@shared';
import { DAY1, DAY2, DAY3, DAY4, EVENT, NAME, PLACE, STAY, TRIP_NAME, tripState } from './fixture.ts';
import { dayColumn, dayName, eventRow, openPlanner, panel, rowOf, rowTitles, savedTrip, showDay, transportRow } from './helpers.ts';
import { expect, test, TRIP_KEY } from './test.ts';

/**
 * What the test trip's blocks were called before a block was called by its place (file
 * versions 1 and 2): a title of their own, with a title in local script beside it. Most said
 * the place again, some with more words ("Lunch at Nishiki Market"); brought up to date, each
 * comes out as the words the trip has now (fixture.ts).
 */
const OLD_TITLES: Record<keyof typeof EVENT, { title: string; titleLocal: string }> = {
  arrive: { title: 'Arrive at Kyoto Station', titleLocal: '' },
  nijo: { title: 'Nijo Castle', titleLocal: '二条城' },
  pontocho: { title: 'Dinner in Pontocho', titleLocal: '' },
  kiyomizu: { title: 'Kiyomizu-dera', titleLocal: '清水寺' },
  sannenzaka: { title: 'Sannenzaka stroll', titleLocal: '' },
  nishiki: { title: 'Lunch at Nishiki Market', titleLocal: '' },
  udon: { title: 'Udon in Gion', titleLocal: '' },
  tea: { title: 'Tea ceremony in Gion', titleLocal: '' },
  inari: { title: 'Hike at Fushimi Inari Taisha', titleLocal: '' },
  bamboo: { title: 'Arashiyama Bamboo Grove', titleLocal: '' },
  souvenirs: { title: 'Souvenir shopping', titleLocal: '' },
  depart: { title: 'Shinkansen to Tokyo', titleLocal: '' },
};

/** The trip's events in the old shape: their old titles, and a category each (there was always one). */
function oldEvents(): Record<string, TripEventV2> {
  const events: Record<string, TripEventV2> = {};
  for (const [key, ev] of Object.entries(EVENT)) {
    events[ev.id] = { ...structuredClone(ev), ...OLD_TITLES[key as keyof typeof EVENT], categoryId: ev.categoryId ?? 'activity' };
  }
  return events;
}

/** What the plan says, for each block whose old title said more than its place, once it is called by its place. */
const NAMED = {
  arrive: `"Arrive at Kyoto Station" is now called by its place, ${PLACE.station.name}, with "Arrive" under it.`,
  nishiki: `"Lunch at Nishiki Market" is now called by its place, ${PLACE.nishiki.name}, with "Lunch" under it.`,
  tea: `"Tea ceremony in Gion" is now called by its place, ${PLACE.gion.name}, with "Tea ceremony" under it.`,
  inari: `"Hike at Fushimi Inari Taisha" is now called by its place, ${PLACE.inari.name}, with "Hike" under it.`,
  depart: `"Shinkansen to Tokyo" is now called by its place, ${PLACE.station.name}, with "Shinkansen to Tokyo" under it.`,
};

const NOTES_KEY = 'trip-planner:upgraded';
const BEFORE_KEY = 'trip-planner:before-transport';
/** The copy kept, without a word, of a trip saved before transport moved to the stop it arrives at (version 3). */
const ARRIVE_KEY = 'trip-planner:before-arrive';

const stored = (page: Page, key: string) => page.evaluate((k) => localStorage.getItem(k), key);
/** The version of the trip file saved in this browser, null before anything is saved. */
const savedVersion = async (page: Page) => {
  const raw = await stored(page, TRIP_KEY);
  return raw ? (JSON.parse(raw) as { version: number }).version : null;
};

test.use({ prefs: { layout: 'plan' } });

test.describe('a trip saved before transport became its own thing (version 1)', () => {
  /**
   * The test trip as it was saved then: a Transit category, a To on every event, and two transit
   * events. One is a ride between two stops (lunch at Nishiki Market to the tea ceremony in
   * Gion); the other is really something done at a place, with no To and no length.
   */
  const BUS: TripEventV1 = {
    ...EVENT.nishiki,
    id: 'ev-bus',
    pos: 'p',
    start: 13 * 60 + 10,
    end: 13 * 60 + 30,
    title: 'Bus to Gion',
    titleLocal: '',
    categoryId: 'transit',
    placeId: PLACE.nishiki.id,
    toPlaceId: PLACE.gion.id,
    cost: { amount: 230, currency: 'JPY', perPerson: true },
    notes: 'Bus 46 from Shijo Takakura',
  };
  const LUGGAGE: TripEventV1 = {
    ...EVENT.arrive,
    id: 'ev-luggage',
    pos: 'c',
    partId: 'morning',
    start: null,
    end: null,
    title: 'Store luggage',
    titleLocal: '',
    categoryId: 'transit',
    placeId: PLACE.station.id,
    toPlaceId: null,
  };

  function oldFile(): TripFileV1 {
    const state = tripState();
    const events: Record<string, TripEventV1> = {};
    for (const [id, ev] of Object.entries(oldEvents())) events[id] = { ...ev, toPlaceId: null };
    events[BUS.id] = BUS;
    events[LUGGAGE.id] = LUGGAGE;
    return {
      version: 1,
      state: { ...state, trip: { ...state.trip, categories: [...state.trip.categories, { id: 'transit', name: 'Transit', paint: 'teal' }] }, events },
    };
  }
  const OLD = oldFile();

  test.use({ trip: OLD });

  const bar = (page: Page) => page.getByRole('status').filter({ hasText: 'Transport and names are kept differently now.' });

  test.beforeEach(async ({ page }) => {
    await openPlanner(page);
  });

  test('an older trip is brought up to date when it is opened: the ride is the transport of its stretch, titles are words under the place, and the trip is saved anew', async ({ page }) => {
    // Saved again at once, as the current version.
    await expect.poll(() => savedVersion(page)).toBe(4);
    const state = (await savedTrip(page))!;
    // The ride is no longer an event: it is how the day gets from lunch to Gion, with its times,
    // cost and notes, kept with the stop it arrives at.
    expect(state.events[BUS.id]).toBeUndefined();
    expect(state.events[EVENT.nishiki.id]!.inbound).toBeUndefined();
    expect(state.events[EVENT.tea.id]!.inbound).toEqual({
      kind: 'own',
      title: 'Bus to Gion',
      start: 13 * 60 + 10,
      end: 13 * 60 + 30,
      estMin: null,
      route: null,
      cost: { amount: 230, currency: 'JPY', perPerson: true },
      booking: { status: 'none', dueAt: null, ref: '', party: null, note: '' },
      notes: 'Bus 46 from Shijo Takakura',
    });
    // The errand is an ordinary stop now, its title the words under its place; the old category and the old fields are gone.
    expect(state.events[LUGGAGE.id]).toMatchObject({ title: 'Store luggage', categoryId: 'activity', placeId: PLACE.station.id, partId: 'morning' });
    expect(state.trip.categories.map((c) => c.id)).toEqual(['activity', 'meal']);
    expect(Object.values(state.events).some((ev) => 'toPlaceId' in ev || 'titleLocal' in ev)).toBe(false);
    // Every other block comes out as the trip has it now: "Lunch at Nishiki Market" is Lunch at Nishiki Market.
    for (const ev of Object.values(EVENT)) {
      expect(state.events[ev.id], ev.id).toEqual(ev.id === EVENT.tea.id ? { ...ev, inbound: state.events[ev.id]!.inbound } : ev);
    }

    // In the plan: a block between the two stops, and the errand among the stops, called by its place.
    const row = transportRow(page, PLACE.gion.name);
    await expect(row).toHaveAccessibleName(`Transport to ${PLACE.gion.name}: Bus to Gion, 20 min, 13:10 to 13:30`);
    await expect(row).toContainText('¥230 each');
    await expect(eventRow(page, BUS.title)).toHaveCount(0);
    await expect(rowOf(page, LUGGAGE.id)).toHaveAccessibleName(/^Kyoto Station, Activity, Store luggage(,|$)/);
    await expect(eventRow(page, NAME.nishiki)).toHaveAccessibleName('Nishiki Market, Meal, Lunch, at 12:00, stop 2');
    // The file as it was is kept once, until the changes have been read.
    expect(JSON.parse((await stored(page, BEFORE_KEY))!)).toEqual(OLD);
    expect(await stored(page, ARRIVE_KEY)).toBeNull();
  });

  test('a bar says what happened, and the panel lists each change by day', async ({ page }) => {
    await expect(bar(page)).toContainText('Transport and names are kept differently now. 8 things in this trip were changed to fit.');
    const open = bar(page).getByRole('button', { name: 'See what changed' });
    await expect(open).toHaveAttribute('aria-expanded', 'false');
    await open.click();
    await expect(open).toHaveAttribute('aria-expanded', 'true');

    const sheet = panel(page, 'What changed');
    await expect(sheet).toHaveAccessibleName('What changed Transport and names are kept differently now');
    await expect(sheet.getByText('8 changes', { exact: true })).toBeVisible();
    await expect(sheet.getByRole('heading', { level: 3 })).toHaveText(['Transport and names are kept differently now', dayName(DAY1), dayName(DAY2), dayName(DAY3), dayName(DAY4)]);
    // Each day lists what the first step did, then what the second did.
    const items = sheet.getByRole('listitem');
    await expect(items).toHaveText([
      `Now a stop${LUGGAGE.title} is now an ordinary stop at ${PLACE.station.name}: it is something done there, not a way of getting somewhere.`,
      `Called by its place${NAMED.arrive}`,
      `Called by its place"${LUGGAGE.title}" is now called by its place, ${PLACE.station.name}, with "${LUGGAGE.title}" under it.`,
      `Now transport${BUS.title} is now the transport from ${PLACE.nishiki.name} to ${PLACE.gion.name}.`,
      `Called by its place${NAMED.nishiki}`,
      `Called by its place${NAMED.tea}`,
      `Called by its place${NAMED.inari}`,
      `Called by its place${NAMED.depart}`,
    ]);
    await expect(sheet.getByRole('button', { name: 'Show this day' })).toHaveCount(4);
  });

  test('"Save the old version" downloads the trip as it was', async ({ page }, testInfo) => {
    await bar(page).getByRole('button', { name: 'See what changed' }).click();
    const sheet = panel(page, 'What changed');
    const downloading = page.waitForEvent('download');
    await sheet.getByRole('button', { name: 'Save the old version' }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toBe(`${TRIP_NAME.replaceAll(' ', '-')}-before.json`);
    const path = testInfo.outputPath(download.suggestedFilename());
    await download.saveAs(path);
    // Exactly the text that was saved before: still version 1, with its transit events and its titles.
    const text = await readFile(path, 'utf8');
    expect(text).toBe(await stored(page, BEFORE_KEY));
    expect(JSON.parse(text)).toEqual(OLD);
  });

  test('"Done, put this away" takes the bar and the old copy away, and a reload does not bring them back', async ({ page }) => {
    expect(await stored(page, NOTES_KEY)).not.toBeNull();
    await bar(page).getByRole('button', { name: 'See what changed' }).click();
    const sheet = panel(page, 'What changed');
    await sheet.getByRole('button', { name: 'Done, put this away' }).click();

    await expect(sheet).toHaveCount(0);
    await expect(bar(page)).toHaveCount(0);
    expect(await stored(page, NOTES_KEY)).toBeNull();
    expect(await stored(page, BEFORE_KEY)).toBeNull();

    await page.reload();
    await expect(page.getByRole('button', { name: `Trip: ${TRIP_NAME}` })).toBeVisible();
    await expect(transportRow(page, PLACE.gion.name)).toBeVisible();
    await expect(bar(page)).toHaveCount(0);
    expect(await stored(page, NOTES_KEY)).toBeNull();
    expect((await savedTrip(page))!.events[EVENT.tea.id]!.inbound).toMatchObject({ title: 'Bus to Gion' });
  });
});

test.describe('a trip saved before a block was called by its place (version 2)', () => {
  /**
   * The test trip as version 2 had it. Two titles in local script say more than the rest: the
   * bamboo grove's names the place, which had no local name of its own; the stroll's has no
   * place to name, so it joins the words.
   */
  function oldFile(): TripFileV2 {
    const events = oldEvents();
    events[EVENT.bamboo.id]!.titleLocal = '竹林の小径';
    events[EVENT.sannenzaka.id]!.titleLocal = '三年坂';
    return { version: 2, state: { ...tripState(), events } };
  }
  const OLD = oldFile();

  const bar = (page: Page) => page.getByRole('status').filter({ hasText: 'A block is called by its place now.' });

  test.describe('opened from this browser', () => {
    test.use({ trip: OLD });

    test.beforeEach(async ({ page }) => {
      await openPlanner(page);
    });

    test('its titles become the words under each place, the bar and the panel say which, and it is saved as version 4', async ({ page }) => {
      await expect(bar(page)).toContainText('A block is called by its place now. 5 things in this trip were changed to fit.');
      await expect(page.getByRole('status').filter({ hasText: /Transport/ })).toHaveCount(0);

      // Saved again at once, as version 4, with words for titles and no title in local script.
      await expect.poll(() => savedVersion(page)).toBe(4);
      const state = (await savedTrip(page))!;
      const expected = tripState();
      expected.events[EVENT.sannenzaka.id]!.title = 'Sannenzaka stroll 三年坂';
      expected.places[PLACE.bamboo.id]!.nameLocal = '竹林の小径';
      expect(state.events).toEqual(expected.events);
      expect(state.places).toEqual(expected.places);

      // In the plan: called by the place, the words under it.
      const day2 = dayColumn(page, DAY2);
      await expect(eventRow(day2, NAME.nishiki)).toHaveAccessibleName('Nishiki Market, Meal, Lunch, at 12:00, stop 2');
      await expect(eventRow(day2, NAME.tea)).toHaveAccessibleName('Gion, Activity, Tea ceremony, at 15:00, stop 3, Book by Mar 20');
      await expect(eventRow(day2, 'Sannenzaka stroll 三年坂')).toBeVisible();
      await expect(rowTitles(dayColumn(page, DAY3))).toContainText([`${PLACE.bamboo.name} 竹林の小径`]);
      await expect(eventRow(dayColumn(page, DAY1), NAME.nijo)).toHaveAccessibleName('Nijo Castle, Activity, at 14:00, stop 2');

      await bar(page).getByRole('button', { name: 'See what changed' }).click();
      const sheet = panel(page, 'What changed');
      await expect(sheet).toHaveAccessibleName('What changed A block is called by its place now');
      await expect(sheet.getByText('5 changes', { exact: true })).toBeVisible();
      await expect(sheet.getByText(/^A block used to have a title of its own/)).toBeVisible();
      await expect(sheet.getByText(/^Getting from one stop to the next used to be/)).toHaveCount(0);
      await expect(sheet.getByRole('heading', { level: 3 })).toHaveText(['A block is called by its place now', dayName(DAY1), dayName(DAY2), dayName(DAY3), dayName(DAY4)]);
      // Blocks whose title was just their place read as before, and are not listed.
      await expect(sheet.getByRole('listitem')).toHaveText([NAMED.arrive, NAMED.nishiki, NAMED.tea, NAMED.inari, NAMED.depart].map((text) => `Called by its place${text}`));
    });

    test('the trip as it was is kept until "Done, put this away"', async ({ page }, testInfo) => {
      await expect.poll(() => savedVersion(page)).toBe(4);
      expect(JSON.parse((await stored(page, BEFORE_KEY))!)).toEqual(OLD);
      expect(await stored(page, ARRIVE_KEY)).toBeNull();

      await bar(page).getByRole('button', { name: 'See what changed' }).click();
      const sheet = panel(page, 'What changed');
      await expect(sheet.getByText('The trip as it was before is still kept in this browser.', { exact: false })).toBeVisible();
      const downloading = page.waitForEvent('download');
      await sheet.getByRole('button', { name: 'Save the old version' }).click();
      const path = testInfo.outputPath('before.json');
      await (await downloading).saveAs(path);
      expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(OLD);

      // A reload doesn't put it away, nor convert the trip a second time.
      await page.reload();
      await expect(bar(page)).toContainText('5 things in this trip were changed to fit.');
      expect(JSON.parse((await stored(page, BEFORE_KEY))!)).toEqual(OLD);

      await bar(page).getByRole('button', { name: 'See what changed' }).click();
      await panel(page, 'What changed').getByRole('button', { name: 'Done, put this away' }).click();
      await expect(bar(page)).toHaveCount(0);
      expect(await stored(page, BEFORE_KEY)).toBeNull();
      expect(await stored(page, NOTES_KEY)).toBeNull();
      expect(await savedVersion(page)).toBe(4);
    });
  });

  test.describe('opened as a file', () => {
    test.use({ trip: null });

    test('a version 2 file opened from the start screen is read, said to be changed, and saved as version 4', async ({ page }, testInfo) => {
      const path = testInfo.outputPath('kyoto-v2.json');
      await writeFile(path, JSON.stringify(OLD, null, 2));
      await page.goto('/');
      const chooser = page.waitForEvent('filechooser');
      await page.getByRole('button', { name: 'Open a trip file' }).click();
      await (await chooser).setFiles(path);

      await expect(page.getByRole('button', { name: `Trip: ${TRIP_NAME}` })).toBeVisible();
      await expect(bar(page)).toContainText('A block is called by its place now. 5 things in this trip were changed to fit.');
      await expect(eventRow(page, NAME.nishiki)).toHaveAccessibleName(/^Nishiki Market, Meal, Lunch, at 12:00/);
      await expect.poll(() => savedVersion(page)).toBe(4);
      expect(Object.values((await savedTrip(page))!.events).some((ev) => 'titleLocal' in ev)).toBe(false);
    });
  });
});

test.describe('a trip saved before transport was kept with the stop it arrives at (version 3)', () => {
  const own = (title: string, start: number | null = null, end: number | null = null): Transport => ({
    kind: 'own',
    title,
    start,
    end,
    estMin: null,
    route: null,
    cost: null,
    booking: { status: 'none', dueAt: null, ref: '', party: null, note: '' },
    notes: '',
  });
  const h = (hours: number, minutes = 0) => hours * 60 + minutes;
  const TRAIN_IN = own('Nozomi 7 from Tokyo', h(7, 33), h(9, 48));
  const TAXI = own('Taxi', h(10, 30), h(11, 30));
  const BUS_OUT = own('Bus 206');
  const WALK_BACK = own('Walk back');
  const TRAIN_OUT = own('Haruka to Kansai Airport', h(12, 16), h(13, 31));

  /**
   * The test trip as version 3 kept it: each stretch's transport on the stop it leaves from
   * (`onward`), and on the day the one out of the morning's stay, or on a day with no stay the
   * night before, the way in from outside the plan.
   */
  function oldFile(): TripFileV3 {
    const state = tripState();
    const events: Record<string, TripEventV3> = { ...state.events };
    // Monday: the train in from outside the plan (the day's), then a taxi on from Kyoto Station to the castle.
    const days = { ...state.days, [DAY1]: { ...state.days[DAY1]!, onward: TRAIN_IN }, [DAY2]: { ...state.days[DAY2]!, onward: BUS_OUT } };
    events[EVENT.arrive.id] = { ...EVENT.arrive, onward: TAXI };
    // Tuesday: a bus out of the stay to the temple (the day's), and a walk back from the tea ceremony, its last stop.
    events[EVENT.tea.id] = { ...EVENT.tea, onward: WALK_BACK };
    // Thursday: the train out of the plan from the last stop, with no stay that night.
    events[EVENT.depart.id] = { ...EVENT.depart, onward: TRAIN_OUT };
    return { version: 3, state: { ...state, days, events } };
  }
  const OLD = oldFile();

  test.use({ trip: OLD });

  /** Every block of transport in a day's column, in the order shown. */
  const transportIn = (page: Page, date: string) => dayColumn(page, date).getByRole('button', { name: /^Transport[: ]/ });
  /** The day's blocks and its transport, in the order shown: each by its name up to the first comma or colon. */
  const lineOf = (page: Page, date: string) =>
    dayColumn(page, date)
      .locator('button[data-event-id], button[aria-label^="Transport"]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')!.split(/[,:]/)[0]!));

  test('each stretch shows what it showed, the trip is saved as version 4 with each transport on the stop it arrives at, and nothing needs reading', async ({ page }) => {
    await openPlanner(page);
    // The same blocks of transport, in the same places.
    await expect(transportIn(page, DAY1)).toHaveText([/Nozomi 7 from Tokyo/, /Taxi/]);
    await expect(transportIn(page, DAY1).first()).toHaveAccessibleName(`Transport: ${TRAIN_IN.title}. Arriving at ${PLACE.station.name}, 2 h 15`);
    await expect(transportRow(dayColumn(page, DAY1), PLACE.nijo.name)).toHaveAccessibleName(`Transport to ${PLACE.nijo.name}: Taxi, 1 h, 10:30 to 11:30`);
    await expect(transportIn(page, DAY2)).toHaveText([/Bus 206/, /Walk back/]);
    await expect(transportRow(dayColumn(page, DAY2), PLACE.kiyomizu.name)).toHaveAccessibleName(new RegExp(`^Transport to ${PLACE.kiyomizu.name}: Bus 206\\b`));
    await expect(transportRow(dayColumn(page, DAY2), STAY.lantern.name)).toHaveAccessibleName(new RegExp(`^Transport to ${STAY.lantern.name}: Walk back\\b`));
    // Between the same blocks as before.
    expect(await lineOf(page, DAY1)).toEqual(['Transport', NAME.arrive, `Transport to ${PLACE.nijo.name}`, NAME.nijo, NAME.pontocho]);
    expect(await lineOf(page, DAY2)).toEqual([`Transport to ${PLACE.kiyomizu.name}`, NAME.kiyomizu, NAME.sannenzaka, NAME.nishiki, NAME.udon, NAME.tea, `Transport to ${STAY.lantern.name}`]);
    await showDay(page, DAY4);
    await expect(transportIn(page, DAY4)).toHaveText([/Haruka to Kansai Airport/]);
    expect(await lineOf(page, DAY4)).toEqual([NAME.depart, 'Transport']);
    await expect(transportIn(page, DAY4)).toHaveAccessibleName(`Transport: ${TRAIN_OUT.title}. Leaving ${PLACE.station.name}, 1 h 15`);

    // Saved again at once as version 4: each transport has moved one stop along the day's line.
    await expect.poll(() => savedVersion(page)).toBe(4);
    const state = (await savedTrip(page))!;
    expect(state.events[EVENT.arrive.id]!.inbound).toEqual(TRAIN_IN);
    expect(state.events[EVENT.nijo.id]!.inbound).toEqual(TAXI);
    expect(state.events[EVENT.kiyomizu.id]!.inbound).toEqual(BUS_OUT);
    expect(state.days[DAY2]!.outbound).toEqual(WALK_BACK);
    expect(state.days[DAY4]!.outbound).toEqual(TRAIN_OUT);
    expect(state.days[DAY1]!.outbound).toBeUndefined();
    expect(state.events[EVENT.tea.id]!.inbound).toBeUndefined();
    expect(state.events[EVENT.depart.id]!.inbound).toBeUndefined();
    // Nothing is left under the old name.
    expect(JSON.stringify(state)).not.toContain('"onward"');
    // Everything else is as it was.
    const expected = tripState();
    for (const ev of Object.values(state.events)) {
      const { inbound: _moved, ...rest } = ev;
      expect(rest, ev.id).toEqual(expected.events[ev.id]);
    }
    for (const day of Object.values(state.days)) {
      const { outbound: _moved, ...rest } = day;
      expect(rest, day.date).toEqual(expected.days[day.date]);
    }

    // Nothing a person would notice changed, so there is nothing to read: no bar, no list of
    // changes. The trip as it was is kept once, without a word, in case the change got it wrong.
    await expect(page.getByRole('status').filter({ hasText: /changed to fit/ })).toHaveCount(0);
    expect(await stored(page, NOTES_KEY)).toBeNull();
    expect(await stored(page, BEFORE_KEY)).toBeNull();
    expect(JSON.parse((await stored(page, ARRIVE_KEY))!)).toEqual(OLD);
  });

  test('a reload reads the trip as version 4 and keeps the copy of the old one as it was', async ({ page }) => {
    await openPlanner(page);
    await expect.poll(() => savedVersion(page)).toBe(4);
    const copy = await stored(page, ARRIVE_KEY);
    expect(JSON.parse(copy!)).toEqual(OLD);

    await page.reload();
    await expect(page.getByRole('button', { name: `Trip: ${TRIP_NAME}` })).toBeVisible();
    await expect(transportRow(dayColumn(page, DAY1), PLACE.nijo.name)).toHaveAccessibleName(`Transport to ${PLACE.nijo.name}: Taxi, 1 h, 10:30 to 11:30`);
    await expect(page.getByRole('status').filter({ hasText: /changed to fit/ })).toHaveCount(0);
    expect(await stored(page, ARRIVE_KEY)).toBe(copy);
    expect((await savedTrip(page))!.events[EVENT.nijo.id]!.inbound).toEqual(TAXI);
  });
});
