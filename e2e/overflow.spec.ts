/**
 * Long names everywhere, and nothing may run past the edge of its day: not a block, not a tag
 * under it ("Leaves 15 min before … ends"), not a button to add to the day, not a day's heading
 * or a stay's band. Checked in both views, beside the map and without it, and on a phone.
 */
import type { Page } from '@playwright/test';
import { DAY2, DAY3, tripState } from './fixture.ts';
import { openPlanner } from './helpers.ts';
import { expect, test } from './test.ts';
import { stubTransit } from './transit-stub.ts';

function longNames() {
  const s = tripState();
  s.places['pl-nishiki']!.name = 'Nishiki Market and its long covered arcade of pickle stalls';
  s.places['pl-gion']!.name = 'Gion Corner Tea House by the Shirakawa canal';
  s.stays['stay-lantern']!.name = 'Lantern House Guesthouse Higashiyama Annex';
  s.stays['stay-willow']!.name = 'Willow Machiya Townhouse with the little garden';
  s.days[DAY3]!.label = 'Fushimi Inari at dawn, then Arashiyama and the river';
  // Tea at ten past one: the way there has to set off before lunch is over, and the plan says so
  // with the name of the lunch place.
  s.events['ev-tea']!.start = 13 * 60 + 10;
  s.events['ev-tea']!.end = 14 * 60;
  s.trip.categories = [
    { id: 'activity', name: 'Sightseeing and long walks around town', paint: 'blue' },
    { id: 'meal', name: 'Meal', paint: 'rust' },
  ];
  return { version: 4 as const, state: s };
}

/** Everything that reaches past the sides of the day column, heading or band it is in. */
function spills(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const cell of document.querySelectorAll<HTMLElement>('[data-drop-column], [data-drop-day], .cal-band')) {
      const box = cell.getBoundingClientRect();
      for (const el of cell.querySelectorAll<HTMLElement>('*')) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (r.right > box.right + 0.5 || r.left < box.left - 0.5) out.push(`${cell.getAttribute('aria-label') ?? 'stay'}: ${(el.textContent ?? '').slice(0, 60)}`);
      }
    }
    return out;
  });
}

test.use({ trip: longNames() });

const CASES = [
  { name: 'the list, beside the menu', calView: 'list', layout: 'plan', width: 1440 },
  { name: 'the list, beside the map', calView: 'list', layout: 'split', width: 1024 },
  { name: 'the list on a phone', calView: 'list', layout: 'plan', width: 390 },
  { name: 'the timeline, beside the menu', calView: 'time', layout: 'plan', width: 1440 },
  { name: 'the timeline on a phone', calView: 'time', layout: 'plan', width: 390 },
] as const;

for (const { name, calView, layout, width } of CASES) {
  test(`long names stay inside their day: ${name}`, async ({ page }) => {
    // The second day is today, so its heading has the Today tag too.
    await page.clock.setFixedTime(new Date(`${DAY2}T10:00:00+09:00`));
    await page.setViewportSize({ width, height: 900 });
    await stubTransit(page);
    await page.addInitScript(
      ([calView, layout]) => {
        const prefs = JSON.parse(localStorage.getItem('trip-planner:prefs') ?? '{}') as object;
        localStorage.setItem('trip-planner:prefs', JSON.stringify({ ...prefs, calView, layout, autoTravel: true }));
      },
      [calView, layout] as const,
    );
    await openPlanner(page);
    if (calView === 'list') {
      // The warning is there, with the whole name.
      await expect(page.getByText('Leaves 15 min before Nishiki Market and its long covered arcade of pickle stalls ends', { exact: true })).toBeVisible();
    } else {
      await expect(page.getByText('Early', { exact: true })).toBeVisible();
    }
    // The ways looked up have all come in.
    await expect(page.getByText(/^Finding the way/)).toHaveCount(0);
    expect(await spills(page)).toEqual([]);
  });
}
