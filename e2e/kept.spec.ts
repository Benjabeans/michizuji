/**
 * A kept route is for one stretch at one time: between two stops, timed for the stop it goes
 * to (shared/src/kept.ts). When that stop is moved (another start, another place, another spot
 * in the day's line, another day), or the stop before is no longer where the route leaves from,
 * the route is taken away in the same step, the stretch goes back to the way found for the plan
 * as it now stands, and a message says so with an Undo. Transport typed by hand and a route with
 * a booking stay, and say what is wrong with them instead.
 *
 * The test trip's Tuesday: lunch at Nishiki Market 12:00 to 13:00, then tea in Gion 15:00 to
 * 16:00, its last stop, then back to Lantern House. The stubbed way to tea is timed to get there
 * by 15:00 (14:35 to 14:55); the way back leaves when tea ends (16:05 to 16:25).
 */
import type { Page } from '@playwright/test';
import { DAY2, DAY3, EVENT, NAME, PLACE, STAY } from './fixture.ts';
import { bareMapPoint, choose, dayColumn, dayName, eventRow, openMenu, openPlanner, openSub, panel, savedTrip, startAdding, stubMapSearch, toast, transportRow } from './helpers.ts';
import { expect, test } from './test.ts';
import { SUBWAY, hm, stubTransit } from './transit-stub.ts';

test.use({ prefs: { layout: 'plan', autoTravel: true } });

const h = (hours: number, minutes = 0) => hours * 60 + minutes;
const length = `${SUBWAY.length} min`;
const leaving = (t: number) => `${hm(t + SUBWAY.lead)} to ${hm(t + SUBWAY.lead + SUBWAY.length)}`;
const arriving = (t: number) => `${hm(t - SUBWAY.lead - SUBWAY.length)} to ${hm(t - SUBWAY.lead)}`;

/** The block of the way to tea in Gion, and of the way back to the stay after it. */
const toTea = (page: Page) => transportRow(dayColumn(page, DAY2), PLACE.gion.name);
const toStay = (page: Page) => transportRow(dayColumn(page, DAY2), STAY.lantern.name);
/** How the block's box is drawn: 'suggested' for the way found, 'kept' for a route kept. */
const state = (row: ReturnType<typeof toTea>) => row.locator('xpath=..');

const GONE_TEA = `The kept route to ${PLACE.gion.name} no longer fits the plan, so it was taken away. The way there is found again.`;
const GONE_STAY = `The kept route to ${STAY.lantern.name} no longer fits the plan, so it was taken away. The way there is found again.`;
const GONE_BOTH = '2 kept routes no longer fit the plan, so they were taken away. Those stretches are found again.';
/** Any message about kept routes taken away. */
const goneAny = (page: Page) => toast(page, /no longer fits? the plan/);

/** The header's Undo and Redo (a message can have an Undo of its own). */
const undo = (page: Page) => page.getByRole('button', { name: 'Undo', exact: true }).and(page.locator('header *'));
const redo = (page: Page) => page.getByRole('button', { name: 'Redo', exact: true });

const savedTea = async (page: Page) => (await savedTrip(page))?.events[EVENT.tea.id];
const savedBack = async (page: Page) => (await savedTrip(page))?.days[DAY2]?.outbound;

/** Presses the tick on a suggested way, and waits for it to be kept. */
async function keep(page: Page, to: string): Promise<void> {
  const row = transportRow(dayColumn(page, DAY2), to);
  await expect(state(row)).toHaveAttribute('data-state', 'suggested');
  await dayColumn(page, DAY2).getByRole('button', { name: `Keep this route to ${to}` }).click();
  await expect(state(row)).toHaveAttribute('data-state', 'kept');
}

/** Types into a field of an event's When: "Start" or "End". */
async function typeWhen(page: Page, name: string, field: 'Start' | 'End', time: string): Promise<void> {
  const when = await openSub(await openMenu(page, name, dayColumn(page, DAY2)), 'When');
  const box = when.getByRole('textbox', { name: field, exact: true });
  await box.fill(time);
  await box.press('Enter');
}

test.beforeEach(async ({ page }) => {
  await stubTransit(page);
  await stubMapSearch(page);
  await openPlanner(page);
  await expect(toTea(page)).toHaveAccessibleName(`Transport to ${PLACE.gion.name}, suggested: ${SUBWAY.chain}, ${length}, ${arriving(h(15))}`);
});

test('a kept route is taken away when its stop gets another start, the way is found for the new time, and the message\'s Undo brings back both', async ({ page }) => {
  await keep(page, PLACE.gion.name);
  await expect(toTea(page)).toHaveAccessibleName(`Transport to ${PLACE.gion.name}: ${SUBWAY.chain}, ${length}, ${arriving(h(15))}`);
  await expect.poll(async () => (await savedTea(page))?.inbound).toMatchObject({ kind: 'route', start: h(14, 35), end: h(14, 55) });

  // Tea goes back to 14:30. The route was found to get there by 15:00: it is not the way now.
  await typeWhen(page, NAME.tea, 'Start', '14:30');
  const message = toast(page, GONE_TEA);
  await expect(message).toBeVisible();
  await expect(toTea(page)).toHaveAccessibleName(`Transport to ${PLACE.gion.name}, suggested: ${SUBWAY.chain}, ${length}, ${arriving(h(14, 30))}`);
  await expect(state(toTea(page))).toHaveAttribute('data-state', 'suggested');
  await expect.poll(() => savedTea(page)).toMatchObject({ start: h(14, 30), end: h(15, 30) });
  expect((await savedTea(page))?.inbound).toBeUndefined();

  // The message's Undo brings back the whole change: tea at 15:00, and the route kept for it.
  await message.getByRole('button', { name: 'Undo' }).click();
  await expect(toTea(page)).toHaveAccessibleName(`Transport to ${PLACE.gion.name}: ${SUBWAY.chain}, ${length}, ${arriving(h(15))}`);
  await expect(eventRow(dayColumn(page, DAY2), NAME.tea)).toHaveAccessibleName(/, at 15:00,/);
  await expect.poll(() => savedTea(page)).toMatchObject({ start: h(15), end: h(16), inbound: { kind: 'route', start: h(14, 35) } });
});

test('the header\'s Undo takes back the change and the route taken with it in one step, and Redo does both again', async ({ page }) => {
  await keep(page, PLACE.gion.name);
  await typeWhen(page, NAME.tea, 'Start', '14:30');
  await expect(toast(page, GONE_TEA)).toBeVisible();
  await expect(state(toTea(page))).toHaveAttribute('data-state', 'suggested');

  await undo(page).click();
  await expect(state(toTea(page))).toHaveAttribute('data-state', 'kept');
  await expect(eventRow(dayColumn(page, DAY2), NAME.tea)).toHaveAccessibleName(/, at 15:00,/);
  await expect.poll(() => savedTea(page)).toMatchObject({ start: h(15), inbound: { kind: 'route', start: h(14, 35) } });

  await redo(page).click();
  await expect(state(toTea(page))).toHaveAttribute('data-state', 'suggested');
  await expect(eventRow(dayColumn(page, DAY2), NAME.tea)).toHaveAccessibleName(/, at 14:30,/);
  await expect.poll(async () => (await savedTea(page))?.inbound).toBeUndefined();

  // One more step back each time: the tick itself is the step before.
  await undo(page).click();
  await undo(page).click();
  await expect(state(toTea(page))).toHaveAttribute('data-state', 'suggested');
  await expect(eventRow(dayColumn(page, DAY2), NAME.tea)).toHaveAccessibleName(/, at 15:00,/);
  await expect(undo(page)).toBeDisabled();
});

test('the message\'s Undo after another edit puts back only that change, and leaves the later edit be', async ({ page }) => {
  await keep(page, PLACE.gion.name);
  await typeWhen(page, NAME.tea, 'Start', '14:30');
  const message = toast(page, GONE_TEA);
  await expect(message).toBeVisible();
  // Another edit while the message is up: the stroll gets new words.
  const stroll = await openMenu(page, NAME.sannenzaka);
  await stroll.getByRole('textbox', { name: 'A few words' }).fill('Ninenzaka stroll');
  await expect(eventRow(page, 'Ninenzaka stroll')).toBeVisible();

  await message.getByRole('button', { name: 'Undo' }).click();
  await expect(state(toTea(page))).toHaveAttribute('data-state', 'kept');
  await expect.poll(() => savedTea(page)).toMatchObject({ start: h(15), inbound: { kind: 'route', start: h(14, 35) } });
  await expect(eventRow(page, 'Ninenzaka stroll')).toBeVisible();
  expect((await savedTrip(page))?.events[EVENT.sannenzaka.id]?.title).toBe('Ninenzaka stroll');
});

test('moved to another day, its stop takes away the kept routes on either side of it, in one message', async ({ page }) => {
  await keep(page, PLACE.gion.name);
  await keep(page, STAY.lantern.name);
  await expect.poll(() => savedBack(page)).toMatchObject({ kind: 'route', start: h(16, 5) });

  const when = await openSub(await openMenu(page, NAME.tea, dayColumn(page, DAY2)), 'When');
  await choose(page, when.getByRole('combobox', { name: 'Day', exact: true }), 'Wed, Apr 9');
  const message = toast(page, GONE_BOTH);
  await expect(message).toBeVisible();
  await expect(eventRow(dayColumn(page, DAY3), NAME.tea)).toBeVisible();
  // The way back to the stay leaves from lunch now, found again for it.
  await expect(toStay(page)).toHaveAccessibleName(`Transport to ${STAY.lantern.name}, suggested: ${SUBWAY.chain}, ${length}, ${leaving(h(13))}`);
  await expect.poll(() => savedTea(page)).toMatchObject({ date: DAY3 });
  expect((await savedTea(page))?.inbound).toBeUndefined();
  expect(await savedBack(page)).toBeUndefined();

  await message.getByRole('button', { name: 'Undo' }).click();
  await expect(state(toTea(page))).toHaveAttribute('data-state', 'kept');
  await expect(state(toStay(page))).toHaveAttribute('data-state', 'kept');
  await expect.poll(() => savedTea(page)).toMatchObject({ date: DAY2, inbound: { kind: 'route' } });
  await expect.poll(() => savedBack(page)).toMatchObject({ kind: 'route', start: h(16, 5) });
});

test('the way to the night\'s stay is taken away when the last stop ends at another time; the way to that stop stays', async ({ page }) => {
  await keep(page, PLACE.gion.name);
  await keep(page, STAY.lantern.name);

  // Tea ends at 16:30 now. The way back was found to leave at 16:00.
  await typeWhen(page, NAME.tea, 'End', '16:30');
  await expect(toast(page, GONE_STAY)).toBeVisible();
  await expect(toStay(page)).toHaveAccessibleName(`Transport to ${STAY.lantern.name}, suggested: ${SUBWAY.chain}, ${length}, ${leaving(h(16, 30))}`);
  await expect.poll(() => savedTea(page)).toMatchObject({ start: h(15), end: h(16, 30) });
  expect(await savedBack(page)).toBeUndefined();
  // The way to tea is still the one kept: tea still starts at 15:00.
  await expect(state(toTea(page))).toHaveAttribute('data-state', 'kept');
  expect((await savedTea(page))?.inbound).toMatchObject({ kind: 'route', start: h(14, 35) });
  await expect(toast(page, GONE_TEA)).toHaveCount(0);
  await expect(toast(page, GONE_BOTH)).toHaveCount(0);
});

test('a change to the stop\'s notes, cost, words or end leaves the kept route to it alone', async ({ page }) => {
  await keep(page, PLACE.gion.name);
  const sheet = await openMenu(page, NAME.tea, dayColumn(page, DAY2));
  await sheet.getByRole('textbox', { name: 'A few words' }).fill('Tea ceremony in kimono');
  await (await openSub(sheet, 'Notes')).getByRole('textbox', { name: 'Notes' }).fill('Bring white socks');
  const amount = (await openSub(sheet, 'Cost')).getByRole('textbox', { name: 'Amount' });
  await amount.fill('5,000');
  await amount.press('Enter');
  const end = (await openSub(sheet, 'When')).getByRole('textbox', { name: 'End', exact: true });
  await end.fill('16:30');
  await end.press('Enter');

  await expect.poll(() => savedTea(page)).toMatchObject({ title: 'Tea ceremony in kimono', notes: 'Bring white socks', cost: { amount: 5000 }, end: h(16, 30) });
  await expect(state(toTea(page))).toHaveAttribute('data-state', 'kept');
  await expect(toTea(page)).toHaveAccessibleName(`Transport to ${PLACE.gion.name}: ${SUBWAY.chain}, ${length}, ${arriving(h(15))}`);
  expect((await savedTea(page))?.inbound).toMatchObject({ kind: 'route', start: h(14, 35) });
  await expect(goneAny(page)).toHaveCount(0);
});

test('taken away when the stop before is no longer where it leaves from: its place taken off the map', async ({ page }) => {
  await keep(page, PLACE.gion.name);
  const where = await openSub(await openMenu(page, NAME.nishiki), 'Where');
  await where.getByRole('button', { name: `Remove ${PLACE.nishiki.name} from the map` }).click();

  // Lunch is no longer a stop: the way to tea leaves from the temple now.
  await expect(toast(page, GONE_TEA)).toBeVisible();
  await expect(state(toTea(page))).toHaveAttribute('data-state', 'suggested');
  await expect.poll(async () => (await savedTea(page))?.inbound).toBeUndefined();
  expect((await savedTrip(page))?.places[PLACE.nishiki.id]).toMatchObject({ lat: null, lng: null, located: 'none' });
});

test('taken away when its stop is at another place', async ({ page }) => {
  await keep(page, PLACE.gion.name);
  const where = await openSub(await openMenu(page, NAME.tea, dayColumn(page, DAY2)), 'Where');
  await where.getByRole('combobox', { name: 'Place' }).click();
  await page.getByRole('listbox').getByRole('group', { name: 'Your places' }).getByRole('option').filter({ hasText: PLACE.bamboo.name }).click();

  await expect(toast(page, `The kept route to ${PLACE.gion.name} no longer fits the plan, so it was taken away. The way there is found again.`)).toBeVisible();
  await expect(transportRow(dayColumn(page, DAY2), PLACE.bamboo.name)).toHaveAccessibleName(`Transport to ${PLACE.bamboo.name}, suggested: ${SUBWAY.chain}, ${length}, ${arriving(h(15))}`);
  await expect.poll(() => savedTea(page)).toMatchObject({ placeId: PLACE.bamboo.id });
  expect((await savedTea(page))?.inbound).toBeUndefined();
});

test('taken away when the pin of the stop before is moved on the map', async ({ page }) => {
  await keep(page, PLACE.gion.name);
  const where = await openSub(await openMenu(page, NAME.nishiki), 'Where');
  await where.getByRole('button', { name: 'Move the pin' }).click();
  const prompt = page.getByRole('status').filter({ hasText: `Click the map where ${PLACE.nishiki.name} is` });
  await expect(prompt).toBeVisible();
  const at = await bareMapPoint(page);
  await page.mouse.click(at.x, at.y);
  await expect(prompt).toBeHidden();

  await expect(toast(page, GONE_TEA)).toBeVisible();
  await expect(state(toTea(page))).toHaveAttribute('data-state', 'suggested');
  await expect.poll(async () => (await savedTea(page))?.inbound).toBeUndefined();
  expect((await savedTrip(page))?.places[PLACE.nishiki.id]).toMatchObject({ located: 'manual' });
  expect((await savedTrip(page))?.places[PLACE.nishiki.id]?.lat).not.toBe(PLACE.nishiki.lat);
});

test('taken away when another stop is put between: a place added to the day before its stop', async ({ page }) => {
  await keep(page, PLACE.gion.name);
  const field = await startAdding(dayColumn(page, DAY2));
  await field.fill('14:00 philo');
  await expect(page.getByRole('listbox').getByRole('group', { name: 'Your places' }).getByRole('option')).toContainText(PLACE.path.name);
  await field.press('Enter');
  await expect(eventRow(dayColumn(page, DAY2), PLACE.path.name)).toBeVisible();

  await expect(toast(page, GONE_TEA)).toBeVisible();
  await expect(state(toTea(page))).toHaveAttribute('data-state', 'suggested');
  await expect.poll(async () => (await savedTea(page))?.inbound).toBeUndefined();
});

test('taken away when the stop before is deleted, and the "Deleted" message\'s Undo brings back the stop and the route', async ({ page }) => {
  await keep(page, PLACE.gion.name);
  const sheet = await openMenu(page, NAME.nishiki);
  await sheet.getByRole('button', { name: 'Delete', exact: true }).click();
  // One message shows at a time, and the one for the delete comes last: it says the route went
  // too, and its Undo is for both.
  const deleted = toast(page, `Deleted ${NAME.nishiki}. The kept route to ${PLACE.gion.name} no longer fits, so it went too.`);
  await expect(deleted).toBeVisible();
  await expect(state(toTea(page))).toHaveAttribute('data-state', 'suggested');
  await expect.poll(async () => (await savedTea(page))?.inbound).toBeUndefined();

  await deleted.getByRole('button', { name: 'Undo' }).click();
  await expect(eventRow(dayColumn(page, DAY2), NAME.nishiki)).toBeVisible();
  await expect(state(toTea(page))).toHaveAttribute('data-state', 'kept');
  await expect.poll(async () => (await savedTea(page))?.inbound).toMatchObject({ kind: 'route', start: h(14, 35) });
});

test('a kept route with a booking stays where the plan moves under it, and says the plan has changed', async ({ page }) => {
  await keep(page, PLACE.gion.name);
  await toTea(page).click();
  const sheet = panel(page, 'Transport');
  await choose(page, (await openSub(sheet, 'Booking')).getByRole('combobox', { name: 'Status' }), 'Booked');
  await expect(toTea(page)).toHaveAccessibleName(`Transport to ${PLACE.gion.name}: ${SUBWAY.chain}, ${length}, ${arriving(h(15))}, Booked`);

  // Lunch is taken off the map, so the route no longer runs between the two stops. Booked, it stays.
  const where = await openSub(await openMenu(page, NAME.nishiki), 'Where');
  await where.getByRole('button', { name: `Remove ${PLACE.nishiki.name} from the map` }).click();
  await expect(toTea(page)).toHaveAccessibleName(`Transport to ${PLACE.gion.name}: ${SUBWAY.chain}, ${length}, ${arriving(h(15))}, Booked, The plan has changed`);
  await expect(state(toTea(page))).toHaveAttribute('data-issue', '');
  await expect(goneAny(page)).toHaveCount(0);
  expect((await savedTea(page))?.inbound).toMatchObject({ kind: 'route', start: h(14, 35), booking: { status: 'booked' } });

  await toTea(page).click();
  const kept = panel(page, 'Transport');
  await expect(kept.locator('.tag').filter({ hasText: /^Plan changed$/ })).toBeVisible();
  await expect(kept.getByRole('status').filter({ hasText: 'A stop on one side of this route was moved' })).toBeVisible();

  // On the timeline its block says it in one word.
  await page.getByRole('group', { name: 'Calendar view' }).getByRole('button', { name: 'Timeline: each day by the clock' }).click();
  const timeline = page.getByRole('group', { name: dayName(DAY2), exact: true }).and(page.locator('[data-drop-time]'));
  await expect(transportRow(timeline, PLACE.gion.name).locator('.tg-tr-warn')).toHaveText('Check');
});

test('a stop duplicated is copied without the way there: the kept route stays with the original', async ({ page }) => {
  await keep(page, PLACE.gion.name);
  const sheet = await openMenu(page, NAME.tea, dayColumn(page, DAY2));
  await sheet.getByRole('button', { name: 'Duplicate', exact: true }).click();

  // The copy comes right after the original, at the same place, so it has no way there of its own.
  const copies = async () => Object.values((await savedTrip(page))?.events ?? {}).filter((e) => e.placeId === PLACE.gion.id && e.id !== EVENT.tea.id);
  await expect.poll(async () => (await copies()).length).toBe(1);
  const [copy] = await copies();
  expect(copy!.inbound).toBeUndefined();
  expect(copy!.booking.status).toBe('none');
  expect((await savedTea(page))?.inbound).toMatchObject({ kind: 'route', start: h(14, 35), end: h(14, 55) });
  await expect(eventRow(dayColumn(page, DAY2), NAME.tea)).toHaveCount(2);
  await expect(dayColumn(page, DAY2).locator('.cal-tr[data-state="kept"]')).toHaveCount(1);
  await expect(toTea(page).first()).toHaveAccessibleName(`Transport to ${PLACE.gion.name}: ${SUBWAY.chain}, ${length}, ${arriving(h(15))}`);
  await expect(goneAny(page)).toHaveCount(0);
});
