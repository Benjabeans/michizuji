/**
 * The way back to the night's stay after the day's last stop (web/src/routes/travel.ts,
 * `travelNeed`; shared/src/day.ts, `buildDay`). It is looked up leaving when the last stop is
 * over: at its end, even when that is midnight or later (an end of 24:00, or 01:30 the night
 * after), and after any events with no place that come after it. Options that leave soon after
 * midnight are kept when the search asks to leave late in the evening or in the night after
 * (web/src/routes/rank.ts).
 *
 * In the test trip the second day ends with the tea ceremony in Gion and goes back to Lantern
 * House; these tests move the tea ceremony late. The first day ends with dinner, which has no
 * place, after Nijo Castle.
 */
import type { Locator, Page } from '@playwright/test';
import type { Place, TripFile } from '@shared';
import { DAY1, DAY2, DAY3, EVENT, NAME, PLACE, STAY, tripFile } from './fixture.ts';
import { dayColumn, dayName, eventRow, openPlanner, panel, savedTrip, transportRow } from './helpers.ts';
import { expect, test } from './test.ts';
import { BUS, SUBWAY, askedFor, jstParam, spotParam, stubTransit } from './transit-stub.ts';
import type { TransitStub } from './transit-stub.ts';

// The way between stops is looked up without being asked, from the stubbed route service.
test.use({ prefs: { layout: 'plan', autoTravel: true } });

const h = (hours: number, minutes = 0) => hours * 60 + minutes;

/** The test trip with the tea ceremony, the second day's last stop, from `start` to `end`. */
function teaAt(start: number, end: number): TripFile {
  const file = tripFile();
  file.state.events[EVENT.tea.id] = { ...EVENT.tea, start, end };
  return file;
}

/** The lookups for the stretch between two places, in order. */
const askedAbout = (stub: TransitStub, from: Place, to: Place) =>
  askedFor(stub, 'plan').filter((url) => url.searchParams.get('fromPlace') === spotParam(from) && url.searchParams.get('toPlace') === spotParam(to));
/** When a lookup asks about, and whether it is to arrive by then. */
const when = (url: URL | undefined) => [url?.searchParams.get('time'), url?.searchParams.get('arriveBy')];

/** The way back to the stay, from its row on the day. */
const wayHome = (page: Page, date: string) => transportRow(dayColumn(page, date), STAY.lantern.name);
const SUGGESTED = `Transport to ${STAY.lantern.name}, suggested: ${SUBWAY.chain}`;

/** The routes listed in the Transport panel, by their names: "00:05 +1 to 00:25 +1, 20 min, …". */
const options = (sheet: Locator) => sheet.locator('button.tp-route-head');
const optionNames = (sheet: Locator) => options(sheet).evaluateAll((els) => els.map((el) => el.getAttribute('aria-label') ?? ''));

/** Opens the panel for the way back to the stay on the second day. */
async function openWayHome(page: Page): Promise<Locator> {
  await wayHome(page, DAY2).click();
  const sheet = panel(page, 'Transport');
  await expect(sheet).toHaveAccessibleName(`Transport ${PLACE.gion.name} to ${STAY.lantern.name}`);
  await expect(options(sheet)).toHaveCount(3);
  return sheet;
}

/** Types a time over the one the panel's search asks about, and waits for that search. */
async function typeTime(page: Page, stub: TransitStub, sheet: Locator, text: string): Promise<URL> {
  const before = askedFor(stub, 'plan').length;
  const field = sheet.getByRole('textbox', { name: 'Leave at' });
  await field.fill(text);
  await field.press('Enter');
  await expect.poll(() => askedFor(stub, 'plan').length).toBeGreaterThan(before);
  return askedFor(stub, 'plan').at(-1)!;
}

test.describe('a last stop that runs to midnight', () => {
  test.use({ trip: teaAt(h(23), h(24)) });

  test('the way back to the stay leaves when it ends, in the night after, and the plan says so', async ({ page }) => {
    const transit = await stubTransit(page);
    await openPlanner(page);
    await expect(wayHome(page, DAY2)).toHaveAccessibleName(`${SUGGESTED}, ${SUBWAY.length} min, 00:05 +1 to 00:25 +1`);
    // Asked to leave at midnight: 00:00 on the day after.
    await expect.poll(() => askedAbout(transit, PLACE.gion, PLACE.lantern).length).toBe(1);
    expect(when(askedAbout(transit, PLACE.gion, PLACE.lantern)[0])).toEqual([jstParam(DAY3, 0), 'false']);
  });

  test('its panel searches from midnight; a small hour typed there stays in that night, and a late evening one goes back to the day', async ({ page }) => {
    const transit = await stubTransit(page);
    await openPlanner(page);
    const sheet = await openWayHome(page);
    await expect(sheet.getByRole('group', { name: 'Leave at or arrive by' }).getByRole('button', { name: 'Leave at' })).toHaveAttribute('aria-pressed', 'true');
    await expect(sheet.getByRole('textbox', { name: 'Leave at' })).toHaveValue('00:00');
    expect(when(askedFor(transit, 'plan').at(-1))).toEqual([jstParam(DAY3, 0), 'false']);
    expect(await optionNames(sheet)).toEqual([
      `00:05 +1 to 00:25 +1, 20 min, 1 change, ${SUBWAY.chain}, fastest`,
      `00:02 +1 to 00:28 +1, 26 min, no changes, ${BUS.chain}`,
      `00:15 +1 to 00:35 +1, 20 min, 1 change, ${SUBWAY.chain}`,
    ]);

    // Half past midnight is the night after the tea ceremony, not the small hours before the day.
    expect(when(await typeTime(page, transit, sheet, '00:30'))).toEqual([jstParam(DAY3, h(0, 30)), 'false']);
    await expect(options(sheet).first()).toHaveAccessibleName(/^00:35 \+1 to 00:55 \+1, /);
    await expect(sheet.getByRole('textbox', { name: 'Leave at' })).toHaveValue('00:30');

    // Half past eleven is the evening of the day itself.
    expect(when(await typeTime(page, transit, sheet, '23:30'))).toEqual([jstParam(DAY2, h(23, 30)), 'false']);
    await expect(options(sheet).first()).toHaveAccessibleName(/^23:35 to 23:55, /);
  });

  test('kept, the way back keeps its times in the night after, and the plan shows them as it did', async ({ page }) => {
    await stubTransit(page);
    await openPlanner(page);
    const row = wayHome(page, DAY2);
    await expect(row).toHaveAccessibleName(`${SUGGESTED}, ${SUBWAY.length} min, 00:05 +1 to 00:25 +1`);
    await dayColumn(page, DAY2).getByRole('button', { name: `Keep this route to ${STAY.lantern.name}` }).click();
    await expect(row).toHaveAccessibleName(`Transport to ${STAY.lantern.name}: ${SUBWAY.chain}, ${SUBWAY.length} min, 00:05 +1 to 00:25 +1`);
    await expect.poll(async () => (await savedTrip(page))?.days[DAY2]?.outbound).toMatchObject({ kind: 'route', start: h(24, 5), end: h(24, 25) });
    // Read back after a reload, the same.
    await page.reload();
    await expect(wayHome(page, DAY2)).toHaveAccessibleName(`Transport to ${STAY.lantern.name}: ${SUBWAY.chain}, ${SUBWAY.length} min, 00:05 +1 to 00:25 +1`);
  });

  test.describe('in the Timeline', () => {
    test.use({ prefs: { layout: 'plan', calView: 'time', autoTravel: true } });

    test('the grid runs on to the end of the way found, and the way stands right under the stop it leaves, as tall as it takes', async ({ page }) => {
      await stubTransit(page);
      await openPlanner(page);
      const grid = page.getByRole('group', { name: dayName(DAY2), exact: true }).and(page.locator('[data-drop-time]'));
      const ride = transportRow(grid, STAY.lantern.name);
      await expect(ride).toHaveAccessibleName(`${SUGGESTED}, ${SUBWAY.length} min, 00:05 +1 to 00:25 +1`);
      // In by 00:25 the night after: the grid goes on to the hour after that.
      await expect(grid).toHaveAttribute('data-to', String(h(25)));
      await expect(page.locator('.tg-hour').last()).toHaveText('01:00+1');

      // The grid is drawn at a minute a pixel.
      const top = async (target: Locator) =>
        target.evaluate((el) => {
          const item = el.closest('.tg-item')!.getBoundingClientRect();
          const col = el.closest<HTMLElement>('.tg-col')!;
          return { start: Math.round(Number(col.dataset.from) + item.top - col.getBoundingClientRect().top), length: Math.round(item.height) };
        });
      const tea = await top(eventRow(grid, NAME.tea));
      expect(tea).toEqual({ start: h(23), length: 60 });
      expect(await top(ride)).toEqual({ start: h(24, 5), length: SUBWAY.length });
    });

    test.describe('with a night bus typed in for the way back, 00:10 to 00:40 the night after', () => {
      test.use({
        trip: (() => {
          const file = teaAt(h(23), h(24));
          const none = { status: 'none', dueAt: null, ref: '', party: null, note: '' } as const;
          file.state.days[DAY2] = { date: DAY2, label: '', notes: '', outbound: { kind: 'own', title: 'Night bus', start: h(24, 10), end: h(24, 40), estMin: null, route: null, cost: null, booking: none, notes: '' } };
          return file;
        })(),
      });

      test('it stands at its time in the night after, and the grid runs on to it', async ({ page }) => {
        await openPlanner(page);
        const grid = page.getByRole('group', { name: dayName(DAY2), exact: true }).and(page.locator('[data-drop-time]'));
        const ride = transportRow(grid, STAY.lantern.name);
        await expect(ride).toHaveAccessibleName(/Night bus.*00:10 \+1 to 00:40 \+1/);
        await expect(grid).toHaveAttribute('data-to', String(h(25)));
        const box = await ride.evaluate((el) => {
          const item = el.closest('.tg-item')!.getBoundingClientRect();
          const col = el.closest<HTMLElement>('.tg-col')!;
          return { start: Math.round(Number(col.dataset.from) + item.top - col.getBoundingClientRect().top), length: Math.round(item.height) };
        });
        expect(box).toEqual({ start: h(24, 10), length: 30 });
      });
    });
  });
});

test.describe('a last stop that runs past midnight', () => {
  test.use({ trip: teaAt(h(23), h(25, 30)) });

  test('the way back leaves at half past one in the night after', async ({ page }) => {
    const transit = await stubTransit(page);
    await openPlanner(page);
    await expect(wayHome(page, DAY2)).toHaveAccessibleName(`${SUGGESTED}, ${SUBWAY.length} min, 01:35 +1 to 01:55 +1`);
    await expect.poll(() => askedAbout(transit, PLACE.gion, PLACE.lantern).length).toBe(1);
    expect(when(askedAbout(transit, PLACE.gion, PLACE.lantern)[0])).toEqual([jstParam(DAY3, h(1, 30)), 'false']);
  });
});

test.describe('a last stop that ends late in the evening', () => {
  test.use({ trip: teaAt(h(22, 50), h(23, 50)) });

  test('a way that leaves just after midnight is among those offered', async ({ page }) => {
    const transit = await stubTransit(page);
    await openPlanner(page);
    await expect(wayHome(page, DAY2)).toHaveAccessibleName(`${SUGGESTED}, ${SUBWAY.length} min, 23:55 to 00:15 +1`);
    expect(when(askedAbout(transit, PLACE.gion, PLACE.lantern)[0])).toEqual([jstParam(DAY2, h(23, 50)), 'false']);

    const sheet = await openWayHome(page);
    expect(await optionNames(sheet)).toEqual([
      `23:55 to 00:15 +1, 20 min, 1 change, ${SUBWAY.chain}, fastest`,
      `23:52 to 00:18 +1, 26 min, no changes, ${BUS.chain}`,
      // The later train, at five past midnight.
      `00:05 +1 to 00:25 +1, 20 min, 1 change, ${SUBWAY.chain}`,
    ]);
  });
});

test.describe('a last stop that ends in the afternoon', () => {
  // The test trip as it is: tea from 15:00 to 16:00.
  test('the way back leaves when it ends, that day', async ({ page }) => {
    const transit = await stubTransit(page);
    await openPlanner(page);
    await expect(wayHome(page, DAY2)).toHaveAccessibleName(`${SUGGESTED}, ${SUBWAY.length} min, 16:05 to 16:25`);
    expect(when(askedAbout(transit, PLACE.gion, PLACE.lantern)[0])).toEqual([jstParam(DAY2, h(16)), 'false']);
  });
});

test.describe('events with no place after the last stop', () => {
  test.describe('dinner at a time', () => {
    // Dinner from 19:00 to 20:30, with no place, after the castle (14:00 to 16:00).
    test.use({
      trip: (() => {
        const file = tripFile();
        file.state.events[EVENT.pontocho.id] = { ...EVENT.pontocho, partId: null, start: h(19), end: h(20, 30) };
        return file;
      })(),
    });

    test('the way back still has no times of its own, but is looked up leaving when dinner ends', async ({ page }) => {
      const transit = await stubTransit(page);
      await openPlanner(page);
      await expect(wayHome(page, DAY1)).toHaveAccessibleName(`${SUGGESTED}, about ${SUBWAY.length} min`);
      await expect.poll(() => askedAbout(transit, PLACE.nijo, PLACE.lantern).length).toBe(1);
      expect(when(askedAbout(transit, PLACE.nijo, PLACE.lantern)[0])).toEqual([jstParam(DAY1, h(20, 30)), 'false']);
    });
  });

  test.describe('dinner with no time, after a stop that ends late', () => {
    // The castle from 20:00 to 22:15, then dinner in the evening, with no place and no time.
    test.use({
      trip: (() => {
        const file = tripFile();
        file.state.events[EVENT.nijo.id] = { ...EVENT.nijo, start: h(20), end: h(22, 15) };
        return file;
      })(),
    });

    test('the way back is looked up leaving when the stop ends, not before', async ({ page }) => {
      const transit = await stubTransit(page);
      await openPlanner(page);
      await expect(wayHome(page, DAY1)).toHaveAccessibleName(`${SUGGESTED}, about ${SUBWAY.length} min`);
      await expect.poll(() => askedAbout(transit, PLACE.nijo, PLACE.lantern).length).toBe(1);
      expect(when(askedAbout(transit, PLACE.nijo, PLACE.lantern)[0])).toEqual([jstParam(DAY1, h(22, 15)), 'false']);
    });
  });
});
