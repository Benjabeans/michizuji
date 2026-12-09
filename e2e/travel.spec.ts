import type { Page } from '@playwright/test';
import type { Place } from '@shared';
import { DAY1, DAY2, EVENT, NAME, PLACE, STAY, TRIP_NAME } from './fixture.ts';
import { bareRow, dayColumn, openMenu, openPlanner, openSub, panel, pin, savedTrip, toast, transportRow } from './helpers.ts';
import { expect, test } from './test.ts';
import { SUBWAY, askedFor, hm, jstParam, spotParam, stubTransit } from './transit-stub.ts';
import type { TransitStub } from './transit-stub.ts';

// The way between stops is looked up without being asked. These tests turn that on (the rest
// of the suite runs with it off) and answer for the route service themselves.
test.use({ prefs: { layout: 'plan', autoTravel: true } });

/** Where the app keeps the ways it found, in this browser and not in the trip. */
const STORE = 'trip-planner:travel';
const h = (hours: number, minutes = 0) => hours * 60 + minutes;

/** The way the stub finds leaving at a time, and arriving by one, as the plan writes it. */
const leaving = (t: number) => `${hm(t + SUBWAY.lead)} to ${hm(t + SUBWAY.lead + SUBWAY.length)}`;
const arriving = (t: number) => `${hm(t - SUBWAY.lead - SUBWAY.length)} to ${hm(t - SUBWAY.lead)}`;
const length = `${SUBWAY.length} min`;

/** The lookup for the stretch between two places, if there was one. */
const askedAbout = (stub: TransitStub, from: Place, to: Place) =>
  stub.asked.filter((url) => url.searchParams.get('fromPlace') === spotParam(from) && url.searchParams.get('toPlace') === spotParam(to));

const storedCount = async (page: Page) => Object.keys((JSON.parse((await page.evaluate((k) => localStorage.getItem(k), STORE)) ?? '{"entries":{}}') as { entries: object }).entries).length;

test('the plan shows the way between stops, and to and from the stay, without being asked', async ({ page }) => {
  const transit = await stubTransit(page);
  await openPlanner(page);
  const day2 = dayColumn(page, DAY2);

  // Out of the stay in the morning. Neither end has a time, so only the length is given, and
  // there are no times to keep.
  await expect(transportRow(day2, PLACE.kiyomizu.name)).toHaveAccessibleName(
    `Transport to ${PLACE.kiyomizu.name}, suggested: ${SUBWAY.chain}, about ${length}, from ${STAY.lantern.name}`,
  );
  await expect(day2.getByRole('button', { name: `Keep this route to ${PLACE.kiyomizu.name}` })).toHaveCount(0);
  // A way is timed for the stop it goes to: to lunch at 12:00, the way that gets there in time.
  await expect(transportRow(day2, PLACE.nishiki.name)).toHaveAccessibleName(`Transport to ${PLACE.nishiki.name}, suggested: ${SUBWAY.chain}, ${length}, ${arriving(h(12))}`);
  // On from lunch, the way that gets to tea by 15:00 (not the one leaving when lunch ends at 13:00).
  await expect(transportRow(day2, PLACE.gion.name)).toHaveAccessibleName(`Transport to ${PLACE.gion.name}, suggested: ${SUBWAY.chain}, ${length}, ${arriving(h(15))}`);
  // Back to the stay after the last stop, which has no start of its own: leaving when tea ends.
  await expect(transportRow(day2, STAY.lantern.name)).toHaveAccessibleName(`Transport to ${STAY.lantern.name}, suggested: ${SUBWAY.chain}, ${length}, ${leaving(h(16))}`);
  await expect(day2.getByRole('button', { name: `Keep this route to ${PLACE.gion.name}` })).toBeVisible();
  // Travel comes out of the free time after lunch: two hours, less the 25 minutes from when the
  // way sets off (14:35) to when tea starts.
  await expect(day2.getByText('1 h 35 free')).toBeVisible();
  await expect(day2.getByText('2 h free')).toHaveCount(0);

  // The first day has no stay behind it, and ends at the one it checks into. Dinner has no
  // place and no time but its part of the day, so the way back has a length and no times.
  const day1 = dayColumn(page, DAY1);
  // To the castle at 14:00, though the arrival at the station is over at 10:30.
  await expect(transportRow(day1, PLACE.nijo.name)).toHaveAccessibleName(`Transport to ${PLACE.nijo.name}, suggested: ${SUBWAY.chain}, ${length}, ${arriving(h(14))}`);
  await expect(transportRow(day1, STAY.lantern.name)).toHaveAccessibleName(`Transport to ${STAY.lantern.name}, suggested: ${SUBWAY.chain}, about ${length}`);

  // Eight stretches over the trip, asked about once each, sending the two spots and the time
  // and nothing that names the trip.
  await expect.poll(() => transit.asked.length).toBe(8);
  for (const url of transit.asked) {
    expect([...url.searchParams.keys()].sort()).toEqual(['arriveBy', 'fromPlace', 'language', 'maxDirectTime', 'maxPostTransitTime', 'maxPreTransitTime', 'numItineraries', 'time', 'toPlace']);
    expect(url.href).not.toContain(encodeURIComponent(TRIP_NAME));
  }
  // Arriving by the next stop's start where it has one; else leaving when the stop before
  // ends; else leaving at the middle of the next stop's part of the day.
  const [toGion] = askedAbout(transit, PLACE.nishiki, PLACE.gion);
  expect([toGion?.searchParams.get('time'), toGion?.searchParams.get('arriveBy')]).toEqual([jstParam(DAY2, h(15)), 'true']);
  const [toLunch] = askedAbout(transit, PLACE.kiyomizu, PLACE.nishiki);
  expect([toLunch?.searchParams.get('time'), toLunch?.searchParams.get('arriveBy')]).toEqual([jstParam(DAY2, h(12)), 'true']);
  const [toStay] = askedAbout(transit, PLACE.gion, PLACE.lantern);
  expect([toStay?.searchParams.get('time'), toStay?.searchParams.get('arriveBy')]).toEqual([jstParam(DAY2, h(16)), 'false']);
  const [outOfStay] = askedAbout(transit, PLACE.lantern, PLACE.kiyomizu);
  expect([outOfStay?.searchParams.get('time'), outOfStay?.searchParams.get('arriveBy')]).toEqual([jstParam(DAY2, h(8, 30)), 'false']);

  // The answers are kept in this browser and not in the trip, so a reload asks nothing again.
  await expect.poll(() => storedCount(page)).toBe(8);
  expect(JSON.stringify(await savedTrip(page))).not.toContain('Karasuma Line');
  await page.reload();
  await expect(transportRow(dayColumn(page, DAY2), PLACE.gion.name)).toHaveAccessibleName(/, suggested: /);
  // The planner waits 700 ms before asking; nothing is asked well after that.
  await page.waitForTimeout(1500);
  expect(transit.asked).toHaveLength(8);
});

test('a way found that has to set off before the stop before is over says how much before', async ({ page }) => {
  await stubTransit(page);
  await openPlanner(page);
  const day2 = dayColumn(page, DAY2);
  const row = transportRow(day2, PLACE.gion.name);
  await expect(row).toHaveAccessibleName(new RegExp(`${arriving(h(15))}$`));
  await expect(row.locator('xpath=..')).not.toHaveAttribute('data-issue');

  // Tea is moved to ten past one. The way that gets there by then sets off at 12:45, while lunch
  // goes on until 13:00.
  const when = await openSub(await openMenu(page, NAME.tea), 'When');
  const start = when.getByRole('textbox', { name: 'Start', exact: true });
  await start.fill('13:10');
  await start.press('Enter');

  await expect(row).toHaveAccessibleName(`Transport to ${PLACE.gion.name}, suggested: ${SUBWAY.chain}, ${length}, ${arriving(h(13, 10))}. Leaves 15 min before ${PLACE.nishiki.name} ends`);
  await expect(row.getByText(`Leaves 15 min before ${PLACE.nishiki.name} ends`)).toBeVisible();
  await expect(row.locator('xpath=..')).toHaveAttribute('data-issue', '');
});

test('the tick keeps the way found: it keeps its times until its stop is moved, lists its legs, is saved with the stop it goes to, and is not looked up again', async ({ page }) => {
  const transit = await stubTransit(page);
  await openPlanner(page);
  const day2 = dayColumn(page, DAY2);
  const row = transportRow(day2, PLACE.gion.name);
  await expect(row).toHaveAccessibleName(/, suggested: /);
  await expect(row.locator('xpath=..')).toHaveAttribute('data-state', 'suggested');

  const tick = day2.getByRole('button', { name: `Keep this route to ${PLACE.gion.name}` });
  await expect(tick).toHaveAttribute('title', 'Keep this route: it stays until its stop is moved');
  await tick.click();
  await expect(toast(page, 'Route kept. It stays until its stop is moved.')).toBeVisible();

  // Kept: a solid block named by its rides, with its own times, that lists each walk and ride.
  await expect(row).toHaveAccessibleName(`Transport to ${PLACE.gion.name}: ${SUBWAY.chain}, ${length}, ${arriving(h(15))}`);
  await expect(row.locator('xpath=..')).toHaveAttribute('data-state', 'kept');
  await expect(day2.getByRole('button', { name: `Keep this route to ${PLACE.gion.name}` })).toHaveCount(0);
  // Each ride is listed with where it boards and when; walks of no length are left out.
  const set = h(15) - SUBWAY.lead - SUBWAY.length;
  // A line's badge shows its code and reads out its whole name.
  await expect(row.locator('.tr-leg')).toHaveText(['Walk 3 min', new RegExp(`^K\\s*Karasuma Line\\s*Kyoto\\b.*Karasuma Oike\\s*${hm(set + 4)}$`), 'Walk 2 min', new RegExp(`^T\\s*Tozai Line\\s*Karasuma Oike\\b.*Nijojo-mae\\s*${hm(set + 14)}$`), 'Walk 4 min']);

  // It belongs to the stop it goes to, with its route.
  await expect
    .poll(async () => (await savedTrip(page))?.events[EVENT.tea.id]?.inbound)
    .toMatchObject({
      kind: 'route',
      title: '',
      start: set,
      end: set + SUBWAY.length,
      route: { source: 'transitous', date: DAY2, from: { lat: PLACE.nishiki.lat, lng: PLACE.nishiki.lng }, to: { lat: PLACE.gion.lat, lng: PLACE.gion.lng } },
    });
  expect((await savedTrip(page))!.events[EVENT.nishiki.id]!.inbound).toBeUndefined();
  const legs = (await savedTrip(page))!.events[EVENT.tea.id]!.inbound!.route!.legs;
  expect(legs.map((l) => [l.mode, l.line, l.from, l.to, hm(l.start), hm(l.end)])).toEqual([
    ['walk', '', '', 'Kyoto', hm(set), hm(set + 3)],
    ['subway', 'Karasuma Line', 'Kyoto', 'Karasuma Oike', hm(set + 4), hm(set + 10)],
    ['walk', '', 'Karasuma Oike', 'Karasuma Oike', hm(set + 10), hm(set + 12)],
    ['subway', 'Tozai Line', 'Karasuma Oike', 'Nijojo-mae', hm(set + 14), hm(set + 16)],
    ['walk', '', 'Nijojo-mae', '', hm(set + 16), hm(set + 20)],
  ]);

  // With the ways found forgotten, everything is asked again except the kept stretch.
  await expect.poll(() => storedCount(page)).toBe(8);
  await page.evaluate((key) => localStorage.removeItem(key), STORE);
  const before = transit.asked.length;
  await page.reload();
  await expect(transportRow(dayColumn(page, DAY2), PLACE.gion.name)).toHaveAccessibleName(`Transport to ${PLACE.gion.name}: ${SUBWAY.chain}, ${length}, ${arriving(h(15))}`);
  await expect.poll(() => transit.asked.length - before).toBe(7);
  await expect.poll(() => storedCount(page)).toBe(7);
  expect(askedAbout({ ...transit, asked: transit.asked.slice(before) }, PLACE.nishiki, PLACE.gion)).toHaveLength(0);
});

test('the day on the map starts and ends at the stay', async ({ page }) => {
  await stubTransit(page);
  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('trip-planner:prefs', JSON.stringify({ layout: 'split', autoTravel: true })));
  await page.reload();
  await expect(page.getByRole('button', { name: `Trip: ${TRIP_NAME}` })).toBeVisible();
  // The first day ends at the stay, so it is on that day's map; clicking it opens the stay.
  const stay = pin(page, `Stay: ${STAY.lantern.name}`);
  await expect(stay).toBeAttached();
  await stay.click();
  await expect(panel(page, 'Stay')).toHaveAccessibleName(`Stay ${STAY.lantern.name}`);
});

test.describe('switched off', () => {
  test.use({ prefs: { layout: 'plan', autoTravel: false } });

  test('nothing is looked up, and the slim row of a stretch still opens its panel', async ({ page }) => {
    const transit = await stubTransit(page);
    await openPlanner(page);
    const day2 = dayColumn(page, DAY2);
    // Every stretch is a slim row with the distance as the crow flies, and the free time is all free.
    const row = bareRow(day2, PLACE.gion.name);
    await expect(row).toHaveAccessibleName(`1.2 km to ${PLACE.gion.name}`);
    await expect(day2.getByText('2 h free')).toBeVisible();
    await expect(page.locator('.cal-tr')).toHaveCount(0);
    // The planner waits 700 ms before asking; nothing is asked well after that.
    await page.waitForTimeout(1500);
    expect(transit.asked).toHaveLength(0);

    // The row opens the transport panel, which looks for routes itself: one search, for that stretch.
    await row.click();
    const sheet = panel(page, 'Transport');
    await expect(sheet).toHaveAccessibleName(`Transport ${PLACE.nishiki.name} to ${PLACE.gion.name}`);
    await expect(row).toHaveAttribute('aria-pressed', 'true');
    // Its first search is timed as the plan's way would be: to get to tea by 15:00.
    await expect(sheet.getByRole('button', { name: new RegExp(`^${arriving(h(15))}, `) })).toBeVisible();
    expect(askedFor(transit, 'plan')).toHaveLength(1);
    expect(askedAbout(transit, PLACE.nishiki, PLACE.gion)).toHaveLength(1);
  });

  test('switching it on in the settings finds the way, and off again takes it away', async ({ page }) => {
    const transit = await stubTransit(page);
    await openPlanner(page);
    await page.getByRole('button', { name: 'Trip settings' }).click();
    const choice = panel(page, 'Settings').getByRole('group', { name: 'Travel between stops' });
    await expect(choice.getByRole('button', { name: 'Off', exact: true })).toHaveAttribute('aria-pressed', 'true');

    await choice.getByRole('button', { name: 'Find automatically' }).click();
    await expect(transportRow(dayColumn(page, DAY2), PLACE.gion.name)).toHaveAccessibleName(/, suggested: /);
    await expect.poll(() => transit.asked.length).toBe(8);

    await choice.getByRole('button', { name: 'Off', exact: true }).click();
    await expect(page.locator('.cal-tr')).toHaveCount(0);
    await expect(bareRow(dayColumn(page, DAY2), PLACE.gion.name)).toBeVisible();
    await expect(dayColumn(page, DAY2).getByText('2 h free')).toBeVisible();
  });
});

test('when the route service cannot be reached, the plan says so quietly and does not keep asking', async ({ page, problems }) => {
  const transit = await stubTransit(page, { status: 503 });
  await openPlanner(page);
  // One stretch is asked about. When that fails, every stretch says it has no route yet, with
  // the straight-line distance in its place, and nothing claims to be on its way.
  await expect(bareRow(dayColumn(page, DAY2), PLACE.nishiki.name)).toHaveAccessibleName(`2.1 km to ${PLACE.nishiki.name}, route not looked up yet`);
  await expect(bareRow(dayColumn(page, DAY1), PLACE.nijo.name)).toHaveAccessibleName(/, route not looked up yet$/);
  await expect(page.getByText(/^Finding the way/)).toHaveCount(0);
  // After a failure the lookups pause for ten seconds; nothing more is asked meanwhile.
  await page.waitForTimeout(2500);
  expect(transit.asked).toHaveLength(1);
  await expect(page.locator('.cal-tr')).toHaveCount(0);
  // The browser logs the failed request itself; that line is expected here.
  problems.splice(0, problems.length, ...problems.filter((p) => !p.includes('503')));
});
