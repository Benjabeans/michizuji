import { readFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import type { TripFile } from '@shared';
import { DAY1, EVENT, NAME, PLACE, STAY, TRIP_NAME, tripFile } from './fixture.ts';
import { bareRow, choose, dayColumn, openMenu, openPlanner, openSub, panel, savedTrip, subFace, subFields, toast, transportRow } from './helpers.ts';
import { expect, PREFS_KEY, test } from './test.ts';
import { BUS, KARASUMA, LATER, ON_FOOT, SUBWAY, TRANSITOUS, askedFor, hm, jstParam, spotParam, stubTransit } from './transit-stub.ts';

const h = (hours: number, minutes = 0) => hours * 60 + minutes;

/**
 * The stretch these tests are about: from Kyoto Station, where the first day's arrival now ends
 * at 13:00, to Nijo Castle at 14:00. Both are on the map, so routes can be looked up. The
 * transport of a stretch is kept with the stop it goes to, the castle, and a search for it is
 * timed for that stop: to get there by 14:00.
 */
const LEAVE = h(13);
const ARRIVE = h(14);
function tripLeavingAt13(): TripFile {
  const file = tripFile();
  file.state.events[EVENT.arrive.id] = { ...EVENT.arrive, start: h(12, 30), end: LEAVE };
  return file;
}

// These tests count what the panel asks for; the lookups made without being asked have their own spec.
test.use({ trip: tripLeavingAt13(), prefs: { autoTravel: false } });

/** The routes listed: the disclosure buttons named by their times ("13:05 to 13:25, 20 min, …"). */
const ROUTE = /^\d\d:\d\d to \d\d:\d\d, /;
const options = (sheet: Locator) => sheet.getByRole('button', { name: ROUTE }).and(sheet.locator('[aria-expanded]'));
/** The route that is open, with its steps. */
const openRoute = (sheet: Locator) => sheet.getByRole('listitem').filter({ has: sheet.page().getByRole('button', { name: ROUTE, expanded: true }) });
/** One ride among the steps of the open route, by its line. */
const step = (sheet: Locator, line: string) => openRoute(sheet).getByRole('listitem').filter({ hasText: line });

/**
 * A stamp under the panel's title ("Suggested", "Kept", "Your own", "Arrives late", "Booked").
 * Stamps have no role of their own; they are the app's tags.
 */
const stamp = (sheet: Locator, text: string) => sheet.locator('.tag').filter({ hasText: new RegExp(`^${text}$`) });

/** The best route the stub finds to get there by 14:00 sets off at 13:35; the times below count from there. */
const SET = ARRIVE - SUBWAY.lead - SUBWAY.length;
const leaving = (t: number) => `${hm(t + SUBWAY.lead)} to ${hm(t + SUBWAY.lead + SUBWAY.length)}`;
const arriving = (t: number) => `${hm(t - SUBWAY.lead - SUBWAY.length)} to ${hm(t - SUBWAY.lead)}`;

/** Opens the panel for the stretch from its row in the plan: the slim one, or the block of the way found when that is on. */
async function openStretch(page: Page, row: Locator = bareRow(page, PLACE.nijo.name)): Promise<Locator> {
  await row.click();
  const sheet = panel(page, 'Transport');
  await expect(sheet).toHaveAccessibleName(`Transport ${PLACE.station.name} to ${PLACE.nijo.name}`);
  return sheet;
}

/** The transport saved for the stretch: on the castle, the stop it goes to. */
const savedInbound = async (page: Page) => (await savedTrip(page))?.events[EVENT.nijo.id]?.inbound;

test.beforeEach(async ({ page }) => {
  await openPlanner(page);
});

/**
 * A real answer from the route service for Kyoto Station to Nijo Castle, with its dates moved
 * to the test trip's first day. Four options, each with one change: 13:05 to 13:27, 13:10 to
 * 13:38, 13:22 to 13:44 and 13:25 to 13:49. All of them get there before the castle opens at 14:00.
 */
const REAL: unknown = JSON.parse(readFileSync(new URL('./fixtures/transitous-kyoto-nijo.json', import.meta.url), 'utf8').replaceAll('2026-12-28', DAY1));
const REAL_CHAIN = 'Walk → E快速207号 → Train → Walk';

async function answerWithReal(page: Page): Promise<URL[]> {
  const asked: URL[] = [];
  await page.route(`${TRANSITOUS}/**`, async (route) => {
    asked.push(new URL(route.request().url()));
    return route.fulfill({ json: REAL });
  });
  return asked;
}

test('the panel lists the routes best first, with the first one open, and saves nothing yet', async ({ page }) => {
  const asked = await answerWithReal(page);
  const sheet = await openStretch(page);
  await expect(stamp(sheet, 'Suggested')).toBeVisible();
  await expect(sheet.getByRole('group', { name: 'How to get there' }).getByRole('button', { name: 'Public transport' })).toHaveAttribute('aria-pressed', 'true');

  // Asked to get there by the time the castle opens, so the search is "Arrive by 14:00".
  await expect(sheet.getByRole('group', { name: 'Leave at or arrive by' }).getByRole('button', { name: 'Arrive by' })).toHaveAttribute('aria-pressed', 'true');
  await expect(sheet.getByRole('textbox', { name: 'Arrive by' })).toHaveValue(hm(ARRIVE));
  // Arriving by a time, the latest to leave is first; of the quickest, the one listed first is "fastest".
  await expect(options(sheet)).toHaveCount(4);
  const names = [
    '13:25 to 13:49, 24 min, 1 change, Walk → Train → Train → Walk',
    '13:22 to 13:44, 22 min, 1 change, Walk → きのさき7号 → Train → Walk, fastest',
    '13:10 to 13:38, 28 min, 1 change, Walk → Train → Train → Walk',
    `13:05 to 13:27, 22 min, 1 change, ${REAL_CHAIN}`,
  ];
  for (const [i, name] of names.entries()) await expect(options(sheet).nth(i)).toHaveAccessibleName(name);
  // The first one opens by itself, with its steps and the button to take it.
  await expect(options(sheet).first()).toHaveAttribute('aria-expanded', 'true');
  await expect(openRoute(sheet)).toContainText('Kyoto to Karasumaoike, arrives 13:33');
  await expect(sheet.getByRole('button', { name: 'Use this route' })).toBeVisible();
  await expect(sheet.getByRole('link', { name: 'Routes from Transitous, built on open timetables' })).toHaveAttribute('href', 'https://transitous.org/sources/');
  const google = new URL((await sheet.getByRole('link', { name: 'Open in Google Maps' }).getAttribute('href'))!);
  expect(Object.fromEntries(google.searchParams)).toEqual({ api: '1', origin: spotParam(PLACE.station), destination: spotParam(PLACE.nijo), travelmode: 'transit' });

  // One request, carrying the two positions and the time the castle opens, to arrive by, and
  // nothing that names the trip.
  expect(asked).toHaveLength(1);
  expect(Object.fromEntries(asked[0]!.searchParams)).toEqual({
    fromPlace: spotParam(PLACE.station),
    toPlace: spotParam(PLACE.nijo),
    time: jstParam(DAY1, ARRIVE),
    arriveBy: 'true',
    numItineraries: '5',
    maxPreTransitTime: '1800',
    maxPostTransitTime: '1800',
    maxDirectTime: '3600',
    language: 'en',
  });
  expect(asked[0]!.href).not.toContain(encodeURIComponent(TRIP_NAME));

  // Looking at another opens it instead. Nothing is saved until one is used.
  await options(sheet).nth(1).click();
  await expect(options(sheet).nth(1)).toHaveAttribute('aria-expanded', 'true');
  await expect(options(sheet).first()).toHaveAttribute('aria-expanded', 'false');
  expect(await savedInbound(page)).toBeUndefined();
});

test('"Use this route" keeps it with the stop it goes to: its times, its legs and its day; the message can take it back', async ({ page }) => {
  await answerWithReal(page);
  const sheet = await openStretch(page);
  // The earliest of them, which gets in by 13:27.
  const earliest = options(sheet).last();
  await earliest.click();
  await expect(earliest).toHaveAttribute('aria-expanded', 'true');
  await sheet.getByRole('button', { name: 'Use this route' }).click();

  const message = toast(page, 'Route kept. It stays until its stop is moved.');
  await expect(message).toBeVisible();
  await expect(stamp(sheet, 'Kept')).toBeVisible();
  // It is listed as the one in the plan, and can't be used twice.
  await expect(earliest).toHaveAccessibleName(`13:05 to 13:27, 22 min, 1 change, ${REAL_CHAIN}, in the plan`);
  await expect(sheet.getByRole('button', { name: 'Use this route' })).toHaveCount(0);
  // The plan has a solid block with its times in place of the slim row.
  await expect(transportRow(page, PLACE.nijo.name)).toHaveAccessibleName(`Transport to ${PLACE.nijo.name}: ${REAL_CHAIN}, 22 min, 13:05 to 13:27`);
  await expect(bareRow(page, PLACE.nijo.name)).toHaveCount(0);

  await expect
    .poll(() => savedInbound(page))
    .toMatchObject({
      kind: 'route',
      title: '',
      start: h(13, 5),
      end: h(13, 27),
      estMin: null,
      cost: null,
      route: { source: 'transitous', date: DAY1, from: { lat: PLACE.station.lat, lng: PLACE.station.lng }, to: { lat: PLACE.nijo.lat, lng: PLACE.nijo.lng } },
    });
  // Not with the stop it leaves from.
  expect((await savedTrip(page))!.events[EVENT.arrive.id]!.inbound).toBeUndefined();
  const legs = (await savedInbound(page))!.route!.legs;
  expect(legs.map((l) => l.mode)).toEqual(['walk', 'rail', 'walk', 'rail', 'walk']);
  expect(legs[1]).toMatchObject({ line: 'E快速207号', from: 'Kyoto', to: 'Nijo', start: h(13, 8), end: h(13, 12) });
  expect(legs.every((l) => l.path.length > 0)).toBe(true);

  // The message's Undo takes it back: the stretch is suggested again, and nothing is saved.
  await message.getByRole('button', { name: 'Undo' }).click();
  await expect(stamp(sheet, 'Suggested')).toBeVisible();
  await expect(bareRow(page, PLACE.nijo.name)).toBeVisible();
  await expect.poll(() => savedInbound(page)).toBeUndefined();
});

test('with the lookups off, "Remove" takes a kept route away', async ({ page }) => {
  await stubTransit(page);
  const sheet = await openStretch(page);
  await sheet.getByRole('button', { name: 'Use this route' }).click();
  await expect.poll(() => savedInbound(page)).toMatchObject({ kind: 'route' });
  // Nothing would be suggested in its place, so it isn't offered as "Back to suggested".
  await expect(sheet.getByRole('button', { name: 'Back to suggested' })).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(toast(page, 'Removed. This stretch follows the plan again.')).toBeVisible();
  await expect(stamp(sheet, 'Suggested')).toBeVisible();
  await expect(bareRow(page, PLACE.nijo.name)).toBeVisible();
  await expect.poll(() => savedInbound(page)).toBeUndefined();
});

test.describe('with the way between stops found automatically', () => {
  test.use({ prefs: { autoTravel: true } });

  test('the face of Route reads the way found as the plan does, stamped "Suggested"', async ({ page }) => {
    await stubTransit(page);
    const row = transportRow(page, PLACE.nijo.name);
    await expect(row).toHaveAccessibleName(`Transport to ${PLACE.nijo.name}, suggested: ${SUBWAY.chain}, 20 min, ${arriving(ARRIVE)}`);
    const sheet = await openStretch(page, row);
    await expect(sheet.locator('.menu-stamps')).toHaveText('Suggested');
    const face = subFace(sheet, 'Route');
    await expect(face).toHaveAccessibleName(new RegExp(`^Route ${hm(SET)}\\s+to ${hm(SET + SUBWAY.length)} ${SUBWAY.length} min Walk\\s*, then Karasuma Line\\s*, then Tozai Line\\s*, then Walk$`));
    await expect(face.locator('.tr-strip')).toBeVisible();
    await expect(face).toHaveAttribute('aria-expanded', 'true');
  });

  test('"Back to suggested" takes a kept route away, and the way found shows again', async ({ page }) => {
    await stubTransit(page);
    const row = transportRow(page, PLACE.nijo.name);
    await expect(row).toHaveAccessibleName(`Transport to ${PLACE.nijo.name}, suggested: ${SUBWAY.chain}, 20 min, ${arriving(ARRIVE)}`);
    const sheet = await openStretch(page, row);
    await sheet.getByRole('button', { name: 'Use this route' }).click();
    await expect(row).toHaveAccessibleName(`Transport to ${PLACE.nijo.name}: ${SUBWAY.chain}, 20 min, ${arriving(ARRIVE)}`);
    await expect.poll(() => savedInbound(page)).toMatchObject({ kind: 'route', start: SET });

    await sheet.getByRole('button', { name: 'Back to suggested' }).click();
    await expect(toast(page, 'Removed. This stretch follows the plan again.')).toBeVisible();
    await expect(stamp(sheet, 'Suggested')).toBeVisible();
    await expect(row).toHaveAccessibleName(`Transport to ${PLACE.nijo.name}, suggested: ${SUBWAY.chain}, 20 min, ${arriving(ARRIVE)}`);
    await expect.poll(() => savedInbound(page)).toBeUndefined();
  });
});

test('Later searches again from just after the last departure showing, and Earlier arriving just before the first arrival', async ({ page }) => {
  const transit = await stubTransit(page);
  const sheet = await openStretch(page);
  // To get there by 14:00: the subway at 13:35, the bus at 13:31, and the subway ten minutes earlier.
  await expect(options(sheet).first()).toHaveAccessibleName(new RegExp(`^${arriving(ARRIVE)}, `));
  await expect(options(sheet)).toHaveCount(3);

  // The last to leave is the first subway, at 13:35: the search goes from a minute after it.
  await sheet.getByRole('button', { name: 'Later', exact: true }).click();
  const later = SET + 1;
  await expect.poll(() => askedFor(transit, 'plan').length).toBe(2);
  expect(askedFor(transit, 'plan')[1]!.searchParams.get('time')).toBe(jstParam(DAY1, later));
  expect(askedFor(transit, 'plan')[1]!.searchParams.get('arriveBy')).toBe('false');
  await expect(sheet.getByRole('textbox', { name: 'Leave at' })).toHaveValue(hm(later));
  await expect(options(sheet).first()).toHaveAccessibleName(new RegExp(`^${leaving(later)}, `));

  // The first to arrive now gets in at 14:01: Earlier asks to arrive by a minute before.
  await sheet.getByRole('button', { name: 'Earlier', exact: true }).click();
  const earlier = later + SUBWAY.lead + SUBWAY.length - 1;
  await expect.poll(() => askedFor(transit, 'plan').length).toBe(3);
  expect(askedFor(transit, 'plan')[2]!.searchParams.get('time')).toBe(jstParam(DAY1, earlier));
  expect(askedFor(transit, 'plan')[2]!.searchParams.get('arriveBy')).toBe('true');
  await expect(sheet.getByRole('group', { name: 'Leave at or arrive by' }).getByRole('button', { name: 'Arrive by' })).toHaveAttribute('aria-pressed', 'true');
  await expect(sheet.getByRole('textbox', { name: 'Arrive by' })).toHaveValue(hm(earlier));
  // Arriving by a time, the latest to leave is first.
  await expect(options(sheet).first()).toHaveAccessibleName(new RegExp(`^${hm(earlier - SUBWAY.lead - SUBWAY.length)} to ${hm(earlier - SUBWAY.lead)}, `));
});

test('when the route service fails, the panel says so and can try again', async ({ page, problems }) => {
  const transit = await stubTransit(page, { status: 503 });
  const sheet = await openStretch(page);
  await expect(sheet.getByRole('alert')).toContainText('The route service answered with an error (503). Try again in a while.');
  await expect(options(sheet)).toHaveCount(0);
  transit.status = 200;
  await sheet.getByRole('button', { name: 'Try again' }).click();
  await expect(options(sheet)).toHaveCount(3);
  await expect(sheet.getByRole('alert')).toHaveCount(0);
  expect(askedFor(transit, 'plan')).toHaveLength(2);
  // The browser logs the failed request itself; that line is expected here.
  problems.splice(0, problems.length, ...problems.filter((p) => !p.includes('503')));
});

/**
 * NAVITIME, for someone who has put their own key in the settings. The answer is hand-made to
 * match NAVITIME's published description (nobody here has a key), moved to 13:00 on the test
 * trip's first day: 13:00 to 13:35 for ¥208, and a slower option that is dropped.
 */
const NAVITIME_ANSWER: unknown = JSON.parse(
  readFileSync(new URL('../web/src/routes/fixtures/navitime-tokyo-shinjuku.json', import.meta.url), 'utf8').replaceAll('2027-04-12T08:', `${DAY1}T13:`).replaceAll('2027-04-12', DAY1),
);
const NAVITIME = 'https://navitime-route-totalnavi.p.rapidapi.com';
const MADE_UP_KEY = 'made-up-key-for-tests';

async function saveNavitimeKey(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Trip settings' }).click();
  const field = panel(page, 'Settings').getByLabel(/NAVITIME key/);
  await expect(field).toHaveAttribute('type', 'password');
  await field.fill(MADE_UP_KEY);
  await field.press('Enter');
}

test('with a NAVITIME key saved, the panel can ask NAVITIME: the key goes in a header, and only times, lines and fare are kept', async ({ page }) => {
  await stubTransit(page);
  const asked: { url: URL; headers: Record<string, string> }[] = [];
  await page.route(`${NAVITIME}/**`, async (route) => {
    asked.push({ url: new URL(route.request().url()), headers: route.request().headers() });
    return route.fulfill({ json: NAVITIME_ANSWER });
  });

  // No key: only the open timetables are offered.
  let sheet = await openStretch(page);
  await expect(options(sheet)).toHaveCount(3);
  await expect(sheet.getByRole('group', { name: 'Where the routes come from' })).toHaveCount(0);

  // The key is typed into the device settings, and stays out of the trip.
  await saveNavitimeKey(page);
  expect(await page.evaluate(() => localStorage.getItem('trip-planner:keys'))).toBe(JSON.stringify({ navitime: MADE_UP_KEY }));

  sheet = await openStretch(page);
  await expect(options(sheet)).toHaveCount(3);
  expect(asked).toHaveLength(0);
  await sheet.getByRole('group', { name: 'Where the routes come from' }).getByRole('button', { name: 'NAVITIME' }).click();

  const option = options(sheet).first();
  await expect(option).toHaveAccessibleName(/^13:00 to 13:35, 35 min, /);
  await expect(options(sheet)).toHaveCount(1);
  await expect(option).toContainText('¥208 each');
  expect(asked).toHaveLength(1);
  expect(asked[0]!.headers['x-rapidapi-key']).toBe(MADE_UP_KEY);
  expect(asked[0]!.headers['x-rapidapi-host']).toBe('navitime-route-totalnavi.p.rapidapi.com');
  expect(asked[0]!.url.href).not.toContain(MADE_UP_KEY);
  // Asked, as the first search is, to get there by the time the castle opens.
  expect(Object.fromEntries(asked[0]!.url.searchParams)).toMatchObject({
    start: spotParam(PLACE.station),
    goal: spotParam(PLACE.nijo),
    goal_time: `${DAY1}T14:00:00`,
    shape: 'true',
  });
  expect(asked[0]!.url.searchParams.has('start_time')).toBe(false);

  await sheet.getByRole('button', { name: 'Use these times' }).click();
  await expect(toast(page, "Kept with the route's times.")).toBeVisible();
  await expect(stamp(sheet, 'Your own')).toBeVisible();
  // NAVITIME's terms don't allow keeping its results: saved as transport of one's own, with
  // the route's times, its lines as words and its fare, and no route. The key isn't saved either.
  await expect.poll(() => savedInbound(page)).toMatchObject({ kind: 'own', start: h(13), end: h(13, 35), route: null, cost: { amount: 208, currency: 'JPY', perPerson: true } });
  const saved = (await savedInbound(page))!;
  expect(saved.title).not.toBe('');
  await expect(transportRow(page, PLACE.nijo.name)).toHaveAccessibleName(`Transport to ${PLACE.nijo.name}: ${saved.title}, 35 min, 13:00 to 13:35`);
  expect(await page.evaluate(() => localStorage.getItem('trip-planner:trip'))).not.toContain(MADE_UP_KEY);
});

// The row's name is an aria-label, which replaces its text, so it has to say what the row
// shows: how many changes the route has and, from NAVITIME, its fare.
test('a route is named with its changes and its fare, as its row shows them', async ({ page }) => {
  await stubTransit(page);
  await page.route(`${NAVITIME}/**`, (route) => route.fulfill({ json: NAVITIME_ANSWER }));
  let sheet = await openStretch(page);
  await expect(options(sheet).first()).toHaveAccessibleName(new RegExp(`^${arriving(ARRIVE)}, .*\\b1 change\\b`));
  await saveNavitimeKey(page);
  sheet = await openStretch(page);
  await sheet.getByRole('group', { name: 'Where the routes come from' }).getByRole('button', { name: 'NAVITIME' }).click();
  await expect(options(sheet).first()).toHaveAccessibleName(/^13:00 to 13:35, .*¥208 each/);
});

// The hint under the key says where routes come from, and names no button that is gone
// ("Find routes" was the event panel's, before transport had a panel of its own).
test('the hint under the NAVITIME key names the route search as it is now', async ({ page }) => {
  await page.getByRole('button', { name: 'Trip settings' }).click();
  const field = panel(page, 'Settings').getByLabel(/NAVITIME key/);
  await expect(field).toHaveAccessibleDescription(/open timetables/);
  await expect(field).not.toHaveAccessibleDescription(/Find routes/);
});

test('Walk asks for the walk alone, lists the one way on foot, and keeps it', async ({ page }) => {
  const transit = await stubTransit(page);
  const sheet = await openStretch(page);
  await expect(options(sheet)).toHaveCount(3);
  const how = sheet.getByRole('group', { name: 'How to get there' });
  await how.getByRole('button', { name: 'Walk' }).click();
  await expect(how.getByRole('button', { name: 'Walk' })).toHaveAttribute('aria-pressed', 'true');

  // No kinds of ride at all (an empty list), and a walk of up to three hours.
  await expect.poll(() => askedFor(transit, 'walk').length).toBe(1);
  const sent = askedFor(transit, 'walk')[0]!;
  expect(sent.searchParams.get('transitModes')).toBe('');
  expect(sent.searchParams.get('maxDirectTime')).toBe('10800');
  // Timed as the first search was: to get there by 14:00.
  expect(sent.searchParams.get('time')).toBe(jstParam(DAY1, ARRIVE));
  expect(sent.searchParams.get('arriveBy')).toBe('true');

  const walk = options(sheet);
  await expect(walk).toHaveCount(1);
  await expect(walk).toHaveAccessibleName(`${hm(ARRIVE - ON_FOOT.length)} to ${hm(ARRIVE)}, ${ON_FOOT.length} min, Walk`);
  await expect(walk).toContainText('On foot');
  // Nothing to steer and no other times to page through on foot; Google Maps is asked for a walk.
  await expect(sheet.getByRole('button', { name: /^Search options/ })).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: 'Later', exact: true })).toHaveCount(0);
  await expect(sheet.getByRole('link', { name: 'Open in Google Maps' })).toHaveAttribute('href', /travelmode=walking/);

  await sheet.getByRole('button', { name: 'Use this route' }).click();
  await expect.poll(() => savedInbound(page)).toMatchObject({ kind: 'route', start: ARRIVE - ON_FOOT.length, end: ARRIVE });
  expect((await savedInbound(page))!.route!.legs.map((l) => l.mode)).toEqual(['walk']);
  await expect(transportRow(page, PLACE.nijo.name)).toHaveAccessibleName(`Transport to ${PLACE.nijo.name}: Walk, ${ON_FOOT.length} min, ${hm(ARRIVE - ON_FOOT.length)} to ${hm(ARRIVE)}`);

  // Opened again, the panel starts on Walk.
  await sheet.getByRole('button', { name: 'Close' }).click();
  await transportRow(page, PLACE.nijo.name).click();
  await expect(panel(page, 'Transport').getByRole('group', { name: 'How to get there' }).getByRole('button', { name: 'Walk' })).toHaveAttribute('aria-pressed', 'true');
});

test('"Your own": the first thing typed saves it, with its times; a common kind is one click', async ({ page }) => {
  await stubTransit(page);
  const sheet = await openStretch(page);
  await sheet.getByRole('group', { name: 'How to get there' }).getByRole('button', { name: 'Your own' }).click();
  await expect(sheet.getByText('Nothing is saved until something is typed.', { exact: false })).toBeVisible();

  await sheet.getByLabel('What', { exact: true }).fill('Hotel shuttle');
  await expect(stamp(sheet, 'Your own')).toBeVisible();
  await expect.poll(() => savedInbound(page)).toMatchObject({ kind: 'own', title: 'Hotel shuttle', start: null, end: null, route: null });
  await expect(transportRow(page, PLACE.nijo.name)).toHaveAccessibleName(`Transport to ${PLACE.nijo.name}: Hotel shuttle`);

  // An arrival needs a departure first; with both, the length is worked out.
  const arrives = sheet.getByLabel('Arrives', { exact: true });
  await expect(arrives).toBeDisabled();
  await sheet.getByLabel('Leaves', { exact: true }).fill('13:10');
  await sheet.getByLabel('Leaves', { exact: true }).press('Enter');
  await arrives.fill('13:40');
  await arrives.press('Enter');
  await expect(subFields(sheet, 'Route').getByText('30 min', { exact: true })).toBeVisible();
  // The Route sub-block's face reads it as the plan's block does.
  await expect(subFace(sheet, 'Route')).toHaveAccessibleName(/^Route 13:10\s+to 13:40 30 min Hotel shuttle$/);
  await expect.poll(() => savedInbound(page)).toMatchObject({ title: 'Hotel shuttle', start: h(13, 10), end: h(13, 40) });
  await expect(transportRow(page, PLACE.nijo.name)).toHaveAccessibleName(`Transport to ${PLACE.nijo.name}: Hotel shuttle, 30 min, 13:10 to 13:40`);

  const kinds = sheet.getByRole('group', { name: 'Common kinds' });
  await kinds.getByRole('button', { name: 'Taxi' }).click();
  await expect(kinds.getByRole('button', { name: 'Taxi' })).toHaveAttribute('aria-pressed', 'true');
  await expect(sheet.getByLabel('What', { exact: true })).toHaveValue('Taxi');
  await expect.poll(() => savedInbound(page)).toMatchObject({ kind: 'own', title: 'Taxi', start: h(13, 10), end: h(13, 40) });
  await expect(transportRow(page, PLACE.nijo.name)).toHaveAccessibleName(`Transport to ${PLACE.nijo.name}: Taxi, 30 min, 13:10 to 13:40`);
});

test('saved transport has a booking, a cost that counts in the totals, and notes', async ({ page }) => {
  await stubTransit(page);
  const header = page.getByRole('banner');
  // Per person: the castle's ¥1,300 and the tea ceremony's ¥4,500.
  await expect(header.getByText('¥5,800')).toBeVisible();
  const sheet = await openStretch(page);
  // With nothing saved there is only the route to choose.
  await expect(subFace(sheet, 'Route')).toBeVisible();
  for (const label of ['Booking', 'Cost', 'Notes']) await expect(subFace(sheet, label), label).toHaveCount(0);
  await sheet.getByRole('group', { name: 'How to get there' }).getByRole('button', { name: 'Your own' }).click();
  await sheet.getByRole('group', { name: 'Common kinds' }).getByRole('button', { name: 'Taxi' }).click();

  const booking = await openSub(sheet, 'Booking');
  await choose(page, booking.getByRole('combobox', { name: 'Status' }), 'Booked');
  const row = transportRow(page, PLACE.nijo.name);
  await expect(row).toHaveAccessibleName(`Transport to ${PLACE.nijo.name}: Taxi, Booked`);
  await expect(row.getByText('Booked', { exact: true })).toBeVisible();
  // The booking shows on its tile's face, and not as a stamp under the title.
  await expect(stamp(subFace(sheet, 'Booking'), 'Booked')).toBeVisible();
  await expect(stamp(sheet, 'Booked')).toHaveCount(1);
  await expect(sheet.locator('.menu-head')).not.toContainText('Booked');

  // Cost is the other tile of the row: opening it shuts Booking.
  const cost = await openSub(sheet, 'Cost');
  await expect(subFace(sheet, 'Booking')).toHaveAttribute('aria-expanded', 'false');
  await cost.getByRole('checkbox', { name: 'Each person' }).check();
  const amount = cost.getByRole('textbox', { name: 'Amount' });
  await amount.fill('1,200');
  await amount.press('Enter');
  await expect(header.getByText('¥7,000')).toBeVisible();
  await expect(row).toContainText('¥1,200 each');
  await expect(subFace(sheet, 'Cost')).toContainText('¥1,200 each');

  const notes = await openSub(sheet, 'Notes');
  await notes.getByRole('textbox', { name: 'Notes' }).fill('Pay the driver in cash\nAsk for the east gate');
  // The first line of the notes shows on the block.
  await expect(row).toContainText('Pay the driver in cash');
  await expect(row).not.toContainText('east gate');
  await expect(subFace(sheet, 'Notes')).toContainText('Pay the driver in cash');

  await expect
    .poll(() => savedInbound(page))
    .toMatchObject({ kind: 'own', title: 'Taxi', booking: { status: 'booked' }, cost: { amount: 1200, currency: 'JPY', perPerson: true }, notes: 'Pay the driver in cash\nAsk for the east gate' });
});

test.describe('the sub-blocks of the menu', () => {
  /** The ids of the sub-blocks the device remembers as open (Route: as shut). */
  const menuOpen = async (page: Page) => (JSON.parse((await page.evaluate((k) => localStorage.getItem(k), PREFS_KEY)) ?? '{}') as { menuOpen?: string[] }).menuOpen ?? [];
  /** Whether `a` comes before `b` in the menu. */
  const comesBefore = async (a: Locator, b: Locator) => a.evaluate((x, y) => !!(x.compareDocumentPosition(y!) & Node.DOCUMENT_POSITION_FOLLOWING), await b.elementHandle());

  test('Route is open to begin with; shut, it stays shut for the next stretch, and after a reload', async ({ page }) => {
    await stubTransit(page);
    const sheet = await openStretch(page);
    const route = subFace(sheet, 'Route');
    await expect(route).toHaveAttribute('aria-expanded', 'true');
    await expect(subFields(sheet, 'Route').getByRole('group', { name: 'How to get there' })).toBeVisible();
    await expect(options(sheet)).toHaveCount(3);

    await route.click();
    await expect(route).toHaveAttribute('aria-expanded', 'false');
    await expect(subFields(sheet, 'Route')).toBeHidden();
    await expect.poll(() => menuOpen(page)).toEqual(['tr-route-shut']);

    // The next stretch of the day, from the castle to the stay.
    await bareRow(dayColumn(page, DAY1), STAY.lantern.name).click();
    await expect(sheet).toHaveAccessibleName(`Transport ${PLACE.nijo.name} to ${STAY.lantern.name}`);
    await expect(route).toHaveAttribute('aria-expanded', 'false');

    await page.reload();
    await openStretch(page);
    await expect(route).toHaveAttribute('aria-expanded', 'false');
    await route.click();
    await expect(route).toHaveAttribute('aria-expanded', 'true');
    await expect(options(sheet)).toHaveCount(3);
    await expect.poll(() => menuOpen(page)).toEqual([]);
  });

  test.describe('with Route shut', () => {
    test.use({ prefs: { autoTravel: false, menuOpen: ['tr-route-shut'] } });

    test('a menu opened with Route shut asks the route service nothing until Route is opened', async ({ page }) => {
      const transit = await stubTransit(page);
      const sheet = await openStretch(page);
      const route = subFace(sheet, 'Route');
      await expect(route).toHaveAttribute('aria-expanded', 'false');
      await expect(route).toHaveAccessibleName(/^Route \d+(\.\d)? km Nothing chosen$/);
      // Time enough for a search to have gone out, had one been made.
      await page.waitForTimeout(800);
      expect(transit.asked).toEqual([]);

      await route.click();
      await expect(options(sheet)).toHaveCount(3);
      expect(askedFor(transit, 'plan')).toHaveLength(1);
      // Shut and opened again, the routes found are kept: nothing more is asked.
      await route.click();
      await expect(route).toHaveAttribute('aria-expanded', 'false');
      await route.click();
      await expect(options(sheet)).toHaveCount(3);
      expect(askedFor(transit, 'plan')).toHaveLength(1);
    });
  });

  test('the face of Route says how the stretch is covered: nothing chosen, a route kept, a walk, or words typed', async ({ page }) => {
    await stubTransit(page);
    const sheet = await openStretch(page);
    const face = subFace(sheet, 'Route');
    const stamps = sheet.locator('.menu-stamps');
    // With the lookups off and nothing saved: how far, and that nothing is chosen.
    await expect(face).toHaveAccessibleName(/^Route \d+(\.\d)? km Nothing chosen$/);
    await expect(stamps).toHaveText('Suggested');

    // A route kept: when it leaves in large type, when it gets in, how long, what is ridden, to scale.
    await sheet.getByRole('button', { name: 'Use this route' }).click();
    await expect(stamps).toHaveText('Kept');
    await expect(face).toHaveAccessibleName(new RegExp(`^Route ${hm(SET)}\\s+to ${hm(SET + SUBWAY.length)} ${SUBWAY.length} min Walk\\s*, then Karasuma Line\\s*, then Tozai Line\\s*, then Walk$`));
    await expect(face.locator('.sb-big')).toHaveText(hm(SET));
    await expect(face.locator('.tr-strip')).toBeVisible();

    // A walk kept.
    await sheet.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(face).toHaveAccessibleName(/^Route \d+(\.\d)? km Nothing chosen$/);
    await sheet.getByRole('group', { name: 'How to get there' }).getByRole('button', { name: 'Walk' }).click();
    await sheet.getByRole('button', { name: 'Use this route' }).click();
    await expect(face).toHaveAccessibleName(new RegExp(`^Route ${hm(ARRIVE - ON_FOOT.length)}\\s+to ${hm(ARRIVE)} ${ON_FOOT.length} min Walk$`));

    // Typed by hand: its words, then its times once it has them.
    await sheet.getByRole('button', { name: 'Remove', exact: true }).click();
    await sheet.getByRole('group', { name: 'How to get there' }).getByRole('button', { name: 'Your own' }).click();
    await sheet.getByLabel('What', { exact: true }).fill('Hotel shuttle');
    await expect(stamps).toHaveText('Your own');
    await expect(face).toHaveAccessibleName('Route Hotel shuttle');
    await expect(face.locator('.sb-big')).toHaveText('Hotel shuttle');
    await expect(face.locator('.tr-strip')).toHaveCount(0);
  });

  test('saved transport has Booking beside Cost with one drawer between them, then Notes; an empty one opens on its first field', async ({ page }) => {
    await stubTransit(page);
    const sheet = await openStretch(page);
    await sheet.getByRole('group', { name: 'How to get there' }).getByRole('button', { name: 'Your own' }).click();
    await sheet.getByRole('group', { name: 'Common kinds' }).getByRole('button', { name: 'Taxi' }).click();

    const booking = subFace(sheet, 'Booking');
    const cost = subFace(sheet, 'Cost');
    const notes = subFace(sheet, 'Notes');
    await expect(booking).toHaveAccessibleName('Booking, nothing set');
    await expect(cost).toHaveAccessibleName('Cost, nothing set');
    await expect(notes).toHaveAccessibleName('Notes, nothing set');
    // Two tiles side by side, Notes the full width under them.
    const [b, c, n] = [(await booking.boundingBox())!, (await cost.boundingBox())!, (await notes.boundingBox())!];
    expect(Math.abs(b.y - c.y)).toBeLessThan(1);
    expect(c.x).toBeGreaterThanOrEqual(b.x + b.width - 1);
    expect(n.y).toBeGreaterThanOrEqual(b.y + b.height - 1);
    expect(n.width).toBeGreaterThan(b.width + c.width - 2);
    // The Route sub-block comes first, and the old section headings are gone.
    expect(await comesBefore(subFace(sheet, 'Route'), booking)).toBe(true);
    await expect(sheet.getByRole('heading', { name: /^(Booking|Notes)$/ })).toHaveCount(0);

    // An empty tile opens on its first field.
    await booking.click();
    const status = subFields(sheet, 'Booking').getByRole('combobox', { name: 'Status' });
    await expect(status).toBeFocused();
    await choose(page, status, 'Needs booking');
    const fields = subFields(sheet, 'Booking');
    for (const name of ['Book by (your time)', 'Reference', 'Party size', 'Note']) await expect(fields.getByLabel(name, { exact: true }), name).toBeVisible();
    await fields.getByLabel('Reference', { exact: true }).fill('TX-42');
    await expect(booking).toContainText('TX-42');

    // Cost takes the drawer: Booking shuts.
    await cost.click();
    await expect(booking).toHaveAttribute('aria-expanded', 'false');
    await expect(subFields(sheet, 'Booking')).toBeHidden();
    const amount = subFields(sheet, 'Cost').getByRole('textbox', { name: 'Amount' });
    await expect(amount).toBeFocused();
    await expect(subFields(sheet, 'Cost').getByRole('checkbox', { name: 'Each person' })).toBeVisible();
    await expect(subFields(sheet, 'Cost').getByLabel('Per person')).toHaveCount(0);
    await amount.fill('3,000');
    await amount.press('Enter');
    await expect(cost).toContainText('¥3,000');

    // Notes has a row of its own, so the drawer above stays open.
    await notes.click();
    await expect(sheet.getByRole('textbox', { name: 'Notes' })).toBeFocused();
    await expect(cost).toHaveAttribute('aria-expanded', 'true');
    await expect.poll(() => menuOpen(page)).toEqual(['tr-cost', 'tr-notes']);

    // A tile with something in it opens without taking the focus from where it is.
    await booking.click();
    await expect(cost).toHaveAttribute('aria-expanded', 'false');
    await expect(booking).toBeFocused();
    await expect.poll(() => menuOpen(page)).toEqual(['tr-notes', 'tr-booking']);
  });

  test.describe('with a booked taxi saved', () => {
    function trip(): TripFile {
      const file = tripLeavingAt13();
      file.state.events[EVENT.nijo.id]!.inbound = {
        kind: 'own',
        title: 'Taxi',
        start: null,
        end: null,
        estMin: null,
        route: null,
        cost: null,
        booking: { status: 'booked', dueAt: null, ref: 'TX-42', party: 2, note: '' },
        notes: '',
      };
      return file;
    }
    test.use({ trip: trip() });

    test('the booking shows on the face of its tile, and not under the title', async ({ page }) => {
      const sheet = await openStretch(page, transportRow(page, PLACE.nijo.name));
      await expect(sheet.locator('.menu-stamps')).toHaveText('Your own');
      await expect(sheet.locator('.menu-head')).not.toContainText('Booked');
      const booking = subFace(sheet, 'Booking');
      await expect(booking).toHaveAttribute('aria-expanded', 'false');
      await expect(stamp(booking, 'Booked')).toBeVisible();
      await expect(booking).toContainText('TX-42');
      await expect(stamp(sheet, 'Booked')).toHaveCount(1);
    });
  });
});

test.describe('search options', () => {
  test('going via a station found by name sends it with the search', async ({ page }) => {
    const transit = await stubTransit(page);
    const sheet = await openStretch(page);
    await expect(options(sheet)).toHaveCount(3);
    const toggle = sheet.getByRole('button', { name: 'Search options' });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await sheet.getByLabel('Go via').fill('karasuma');
    // The subway station (two platforms, so two entries, shown as one) and a bus stop of that name.
    const station = sheet.getByRole('button', { name: /^Karasuma Oike/ });
    await expect(station).toHaveCount(1);
    await expect(sheet.getByRole('button', { name: /^Shijo Karasuma/ })).toBeVisible();
    // The search sends what was typed and where the stretch starts, to rank stations near it.
    expect(askedFor(transit, 'stations')).toHaveLength(1);
    expect(Object.fromEntries(askedFor(transit, 'stations')[0]!.searchParams)).toEqual({ text: 'karasuma', language: 'en', type: 'STOP', numResults: '20', place: spotParam(PLACE.station) });

    await station.click();
    await expect.poll(() => askedFor(transit, 'plan').length).toBe(2);
    expect(askedFor(transit, 'plan')[1]!.searchParams.get('via')).toBe(KARASUMA.stops[5]!.id);
    await expect(sheet.getByRole('button', { name: 'Search options (in use)' })).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Clear them' })).toBeVisible();
  });

  // The stations picked are kept with the search and not by the options form, so they stay
  // listed when the first one turns the options on, and each can be taken off on its own.
  test('a station picked to go via stays listed, and can be taken off again', async ({ page }) => {
    const transit = await stubTransit(page);
    const sheet = await openStretch(page);
    await sheet.getByRole('button', { name: 'Search options' }).click();
    await sheet.getByLabel('Go via').fill('karasuma');
    await sheet.getByRole('button', { name: /^Karasuma Oike/ }).click();
    const off = sheet.getByRole('button', { name: "Don't go via Karasuma Oike" });
    await expect(off).toBeVisible();
    await off.click();
    await expect.poll(() => askedFor(transit, 'plan').length).toBe(3);
    expect(askedFor(transit, 'plan')[2]!.searchParams.has('via')).toBe(false);
  });

  test('switching a kind of ride off, or allowing no changes, narrows the routes found', async ({ page }) => {
    const transit = await stubTransit(page);
    const sheet = await openStretch(page);
    await expect(options(sheet)).toHaveCount(3);
    await sheet.getByRole('button', { name: 'Search options' }).click();
    const rides = sheet.getByRole('group', { name: 'Kinds of ride to use' });
    // Every kind is on to begin with, and then none is named in the search.
    for (const kind of ['Train', 'Subway', 'Tram', 'Bus', 'Ferry']) await expect(rides.getByRole('button', { name: kind, exact: true })).toHaveAttribute('aria-pressed', 'true');
    expect(askedFor(transit, 'plan')[0]!.searchParams.has('transitModes')).toBe(false);

    await rides.getByRole('button', { name: 'Bus', exact: true }).click();
    await expect(rides.getByRole('button', { name: 'Bus', exact: true })).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(() => askedFor(transit, 'plan').length).toBe(2);
    // Every kind left, in the service's own words: trains of every sort, the subway, trams and their like, ferries.
    expect(askedFor(transit, 'plan')[1]!.searchParams.get('transitModes')).toBe('HIGHSPEED_RAIL,LONG_DISTANCE,NIGHT_RAIL,REGIONAL_RAIL,SUBURBAN,SUBWAY,TRAM,FUNICULAR,AERIAL_LIFT,FERRY');
    // The bus route is gone. With it, the walk the whole way is no longer beaten by a ride as
    // slow and with no changes, so it is listed with the two subway routes.
    await expect(sheet.getByRole('button', { name: new RegExp(BUS.chain) })).toHaveCount(0);
    await expect(options(sheet)).toHaveCount(3);
    await expect(sheet.getByRole('button', { name: new RegExp(`, ${ON_FOOT.length} min, Walk$`) })).toBeVisible();

    // No changes: both subway routes change once, so only the walk is left.
    await sheet.getByRole('group', { name: 'The most changes' }).getByRole('button', { name: 'None' }).click();
    await expect.poll(() => askedFor(transit, 'plan').length).toBe(3);
    expect(askedFor(transit, 'plan')[2]!.searchParams.get('maxTransfers')).toBe('0');
    expect(askedFor(transit, 'plan')[2]!.searchParams.has('transitModes')).toBe(true);
    await expect(options(sheet)).toHaveCount(1);
    await expect(options(sheet)).toHaveAccessibleName(`${hm(ARRIVE - ON_FOOT.length)} to ${hm(ARRIVE)}, ${ON_FOOT.length} min, Walk`);
  });

  test('the walk to a station can be shortened, and clearing the options searches plainly again', async ({ page }) => {
    const transit = await stubTransit(page);
    const sheet = await openStretch(page);
    await expect(options(sheet)).toHaveCount(3);
    await sheet.getByRole('button', { name: 'Search options' }).click();
    const walk = sheet.getByRole('group', { name: 'The longest walk to or from a station' });
    await expect(walk.getByRole('button', { name: '30 min' })).toHaveAttribute('aria-pressed', 'true');
    await walk.getByRole('button', { name: '15 min' }).click();
    await expect.poll(() => askedFor(transit, 'plan').length).toBe(2);
    expect(askedFor(transit, 'plan')[1]!.searchParams.get('maxPreTransitTime')).toBe('900');
    expect(askedFor(transit, 'plan')[1]!.searchParams.get('maxPostTransitTime')).toBe('900');

    await sheet.getByRole('button', { name: 'Clear them' }).click();
    await expect.poll(() => askedFor(transit, 'plan').length).toBe(3);
    expect(Object.fromEntries(askedFor(transit, 'plan')[2]!.searchParams)).toEqual(Object.fromEntries(askedFor(transit, 'plan')[0]!.searchParams));
    await expect(sheet.getByRole('button', { name: 'Search options' })).toBeVisible();
    await expect(walk.getByRole('button', { name: '30 min' })).toHaveAttribute('aria-pressed', 'true');
  });
});

test.describe('the schedule behind a ride', () => {
  test('lists the stops it passes, which came with the route, and the whole run of its train', async ({ page }) => {
    const transit = await stubTransit(page);
    const sheet = await openStretch(page);
    const ride = step(sheet, KARASUMA.name);
    await expect(ride).toContainText(`Kyoto to Karasuma Oike, arrives ${hm(SET + 10)}`);

    const between = ride.getByRole('button', { name: '2 stops between' });
    await between.click();
    await expect(between).toHaveAttribute('aria-expanded', 'true');
    await expect(ride.getByRole('list').getByRole('listitem')).toHaveText([new RegExp(`${hm(SET + 6)}\\s*Gojo`), new RegExp(`${hm(SET + 8)}\\s*Shijo`)]);
    // Nothing more was asked for them.
    expect(transit.asked).toHaveLength(1);

    await ride.getByRole('button', { name: 'Whole run' }).click();
    // Asked for by the run's own id, which came with the route; its train left Takeda two stops before Kyoto.
    await expect.poll(() => askedFor(transit, 'run').length).toBe(1);
    expect(Object.fromEntries(askedFor(transit, 'run')[0]!.searchParams)).toEqual({ tripId: `jp-test_K_${Date.parse(jstParam(DAY1, SET))}`, language: 'en' });
    await expect(ride.getByRole('list').getByRole('listitem')).toHaveText(KARASUMA.stops.map((s, i) => new RegExp(`${hm(SET + i * KARASUMA.hop)}\\s*${s.name}$`)));
  });

  test('lists the other trains between the same two stations; picking one moves the rest of the route to fit', async ({ page }) => {
    const transit = await stubTransit(page);
    const sheet = await openStretch(page);
    const ride = step(sheet, KARASUMA.name);
    await ride.getByRole('button', { name: 'Other trains' }).click();

    // Asked between the two stations' spots: one train the whole way, nothing on foot.
    await expect.poll(() => askedFor(transit, 'trains').length).toBe(1);
    const sent = askedFor(transit, 'trains')[0]!;
    const [kyoto, oike] = [KARASUMA.stops[2]!, KARASUMA.stops[5]!];
    expect(Object.fromEntries(sent.searchParams)).toMatchObject({ fromPlace: spotParam(kyoto), toPlace: spotParam(oike), arriveBy: 'false', maxTransfers: '0', directModes: '', radius: '300', language: 'en' });
    expect(Date.parse(sent.searchParams.get('time')!)).toBeLessThanOrEqual(Date.parse(jstParam(DAY1, SET + 4)));

    await expect(ride.getByText('About every 5 min')).toBeVisible();
    const train = (start: number, extra = '') => ride.getByRole('button', { name: `${hm(start)} to ${hm(start + 6)}, 6 min, ${KARASUMA.name}${extra}`, exact: true });
    await expect(train(SET + 4, ', the one in this route')).toHaveAttribute('aria-pressed', 'true');
    await expect(train(SET + 4, ', the one in this route')).toContainText('This one');

    // The train five minutes earlier: the walk to it goes earlier too, and the Tozai Line
    // train after it is still the same one, so nothing has to be found again.
    await train(SET - 1).click();
    const pick = options(sheet).first();
    await expect(pick).toHaveAccessibleName(`${hm(SET - 5)} to ${hm(SET + 20)}, 25 min, 1 change, ${SUBWAY.chain}, your pick`);
    await expect(pick).toHaveAttribute('aria-expanded', 'true');
    await expect(pick).toContainText('Your pick');
    await expect(options(sheet)).toHaveCount(4);
    expect(askedFor(transit, 'plan')).toHaveLength(1);

    await sheet.getByRole('button', { name: 'Use this route' }).click();
    await expect.poll(() => savedInbound(page)).toMatchObject({ kind: 'route', start: SET - 5, end: SET + 20 });
    const legs = (await savedInbound(page))!.route!.legs;
    expect(legs.map((l) => [l.line, hm(l.start), hm(l.end)])).toEqual([
      ['', hm(SET - 5), hm(SET - 2)],
      [KARASUMA.name, hm(SET - 1), hm(SET + 5)],
      ['', hm(SET + 5), hm(SET + 7)],
      ['Tozai Line', hm(SET + 14), hm(SET + 16)],
      ['', hm(SET + 16), hm(SET + 20)],
    ]);
  });
});

/** Types a new start for an event into its menu's When. */
async function moveStart(page: Page, name: string, time: string): Promise<void> {
  const when = await openSub(await openMenu(page, name), 'When');
  const start = when.getByRole('textbox', { name: 'Start', exact: true });
  await start.fill(time);
  await start.press('Enter');
}

test('a kept route is taken away when the castle is moved to another time, and the message\'s Undo brings back both', async ({ page }) => {
  await stubTransit(page);
  const sheet = await openStretch(page);
  await sheet.getByRole('button', { name: 'Use this route' }).click();
  const row = transportRow(page, PLACE.nijo.name);
  await expect(row).toHaveAccessibleName(`Transport to ${PLACE.nijo.name}: ${SUBWAY.chain}, 20 min, ${arriving(ARRIVE)}`);
  await expect.poll(() => savedInbound(page)).toMatchObject({ kind: 'route', start: SET });

  // The castle is moved to 13:20. The route was found to get there by 14:00: it is no longer
  // the way, so it goes in the same step, and the stretch is back to nothing saved.
  await moveStart(page, NAME.nijo, '13:20');
  const message = toast(page, `The kept route to ${PLACE.nijo.name} no longer fits the plan, so it was taken away. The way there is found again.`);
  await expect(message).toBeVisible();
  await expect(row).toHaveCount(0);
  await expect(bareRow(page, PLACE.nijo.name)).toBeVisible();
  await expect.poll(() => savedInbound(page)).toBeUndefined();
  await expect.poll(async () => (await savedTrip(page))?.events[EVENT.nijo.id]?.start).toBe(h(13, 20));

  // Its Undo brings back the whole change: the castle's time and the route with it.
  await message.getByRole('button', { name: 'Undo' }).click();
  await expect(row).toHaveAccessibleName(`Transport to ${PLACE.nijo.name}: ${SUBWAY.chain}, 20 min, ${arriving(ARRIVE)}`);
  await expect.poll(async () => (await savedTrip(page))?.events[EVENT.nijo.id]?.start).toBe(ARRIVE);
  await expect.poll(() => savedInbound(page)).toMatchObject({ kind: 'route', start: SET, end: SET + SUBWAY.length });
});

test('a kept route with a booking keeps its times, and says so when the plan moves under it', async ({ page }) => {
  await stubTransit(page);
  const sheet = await openStretch(page);
  await sheet.getByRole('button', { name: 'Use this route' }).click();
  await choose(page, (await openSub(sheet, 'Booking')).getByRole('combobox', { name: 'Status' }), 'Booked');
  const row = transportRow(page, PLACE.nijo.name);
  await expect(row).toHaveAccessibleName(`Transport to ${PLACE.nijo.name}: ${SUBWAY.chain}, 20 min, ${arriving(ARRIVE)}, Booked`);

  // The castle is moved to 13:50; the route kept still gets in at 13:55. Booked, it stays.
  await moveStart(page, NAME.nijo, '13:50');
  await expect(row).toHaveAccessibleName(`Transport to ${PLACE.nijo.name}: ${SUBWAY.chain}, 20 min, ${arriving(ARRIVE)}, Booked, Arrives 5 min late`);
  await expect(row.getByText('Arrives 5 min late')).toBeVisible();
  await expect(row.locator('xpath=..')).toHaveAttribute('data-issue', '');
  await expect(toast(page, /no longer fits? the plan/)).toHaveCount(0);
  // It kept its times.
  await expect.poll(async () => (await savedTrip(page))?.events[EVENT.nijo.id]?.start).toBe(h(13, 50));
  await expect.poll(() => savedInbound(page)).toMatchObject({ kind: 'route', start: SET, end: SET + SUBWAY.length, booking: { status: 'booked' } });

  await row.click();
  const kept = panel(page, 'Transport');
  await expect(stamp(kept, 'Arrives late')).toBeVisible();
  const notice = kept.getByRole('status').filter({ hasText: 'Arrives 5 min late' });
  await expect(notice).toContainText('This transport keeps its times while the plan moves around it. Pick another below, or change the stops on either side.');
  // The warning heads the menu's body, above Route.
  expect(await notice.evaluate((x, y) => !!(x.compareDocumentPosition(y!) & Node.DOCUMENT_POSITION_FOLLOWING), await subFace(kept, 'Route').elementHandle())).toBe(true);
});

test('transport typed by hand keeps its times when its stop is moved, and says so', async ({ page }) => {
  await stubTransit(page);
  const sheet = await openStretch(page);
  await sheet.getByRole('group', { name: 'How to get there' }).getByRole('button', { name: 'Your own' }).click();
  await sheet.getByRole('group', { name: 'Common kinds' }).getByRole('button', { name: 'Taxi' }).click();
  await sheet.getByLabel('Leaves', { exact: true }).fill('13:10');
  await sheet.getByLabel('Leaves', { exact: true }).press('Enter');
  await sheet.getByLabel('Arrives', { exact: true }).fill('13:30');
  await sheet.getByLabel('Arrives', { exact: true }).press('Enter');
  const row = transportRow(page, PLACE.nijo.name);
  await expect(row).toHaveAccessibleName(`Transport to ${PLACE.nijo.name}: Taxi, 20 min, 13:10 to 13:30`);

  // The castle at 13:20: the taxi stays as it was typed, and gets in ten minutes late.
  await moveStart(page, NAME.nijo, '13:20');
  await expect(row).toHaveAccessibleName(`Transport to ${PLACE.nijo.name}: Taxi, 20 min, 13:10 to 13:30, Arrives 10 min late`);
  await expect(toast(page, /no longer fits? the plan/)).toHaveCount(0);
  await expect.poll(async () => (await savedTrip(page))?.events[EVENT.nijo.id]?.start).toBe(h(13, 20));
  await expect.poll(() => savedInbound(page)).toMatchObject({ kind: 'own', title: 'Taxi', start: h(13, 10), end: h(13, 30) });

  await row.click();
  const notice = panel(page, 'Transport').getByRole('status').filter({ hasText: 'Arrives 10 min late' });
  await expect(notice).toContainText('This transport keeps its times while the plan moves around it.');
});
