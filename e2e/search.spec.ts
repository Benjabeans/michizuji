import type { Page } from '@playwright/test';
import { TRIP_NAME } from './fixture.ts';
import { openPlanner, panel, pin, savedTrip } from './helpers.ts';
import { expect, test } from './test.ts';

/** One result, the way Photon answers: a made-up search for a real Kyoto landmark. */
const KINKAKU = { name: 'Kinkaku-ji', local: '金閣寺', lat: 35.0394, lng: 135.7292 };

function photonAnswer(name: string) {
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { osm_type: 'W', osm_id: 1, osm_key: 'amenity', osm_value: 'place_of_worship', type: 'house', name, city: 'Kyoto', state: 'Kyoto Prefecture', country: 'Japan', countrycode: 'JP' },
        geometry: { type: 'Point', coordinates: [KINKAKU.lng, KINKAKU.lat] },
      },
    ],
  };
}

/** Answers the search service from here, and records what the app asked it. */
async function stubSearch(page: Page): Promise<URL[]> {
  const asked: URL[] = [];
  await page.route('https://photon.komoot.io/**', async (route) => {
    const url = new URL(route.request().url());
    asked.push(url);
    const q = url.searchParams.get('q') ?? '';
    if (!/kinkaku/i.test(q)) return route.fulfill({ json: { type: 'FeatureCollection', features: [] } });
    // The same search in the local script supplies the local name.
    return route.fulfill({ json: photonAnswer(url.searchParams.get('lang') === 'default' ? KINKAKU.local : KINKAKU.name) });
  });
  return asked;
}

test.beforeEach(async ({ page }) => {
  await openPlanner(page);
});

test('searching for a place lists it, shows it on the map, and adds it when chosen', async ({ page }) => {
  const asked = await stubSearch(page);
  const box = page.getByRole('combobox', { name: /search places/i });
  await box.fill('Kinkaku-ji');

  const option = page.getByRole('option', { name: /^Kinkaku-ji/ });
  await expect(option).toBeVisible();
  await expect(option).toContainText(KINKAKU.local);

  // The highlighted result is drawn on the map before anything is added.
  await box.press('ArrowDown');
  await expect(pin(page, `Not placed yet: ${KINKAKU.name}`)).toBeAttached();
  expect((await savedTrip(page))?.places).not.toHaveProperty('kinkaku');

  await box.press('Enter');
  const sheet = panel(page, 'Place');
  await expect(sheet).toHaveAccessibleName(`Place ${KINKAKU.name}`);
  await expect(sheet.getByLabel('Local name')).toHaveValue(KINKAKU.local);
  await expect(sheet.getByText('Found by search')).toBeVisible();
  await expect(box).toHaveValue('');

  await expect
    .poll(async () => Object.values((await savedTrip(page))?.places ?? {}).find((p) => p.name === KINKAKU.name))
    .toMatchObject({ lat: KINKAKU.lat, lng: KINKAKU.lng, located: 'search', nameLocal: KINKAKU.local });

  // Only the typed text and a rough map area leave the browser: nothing that names the trip.
  expect(asked.length).toBeGreaterThan(0);
  for (const url of asked) {
    expect([...url.searchParams.keys()].sort()).toEqual(expect.arrayContaining(['q']));
    expect(url.search).not.toContain(encodeURIComponent(TRIP_NAME));
    for (const key of url.searchParams.keys()) expect(['q', 'limit', 'lang', 'lat', 'lon', 'zoom', 'location_bias_scale']).toContain(key);
  }
});

test('pasted coordinates become a pin, and a name with no match can be added and pinned by hand', async ({ page }) => {
  await stubSearch(page);
  const box = page.getByRole('combobox', { name: /search places/i });

  await box.fill('35.0116, 135.7681');
  await expect(page.getByRole('option', { name: /Pin at 35\.0116, 135\.7681/ })).toBeVisible();
  await box.press('Enter');
  await expect(panel(page, 'Place').getByText('Set by hand')).toBeVisible();
  await page.keyboard.press('Escape');

  await box.fill('Grandma’s noodle shop');
  await page.getByRole('option', { name: /^Add .*without a position/ }).click();
  await expect(panel(page, 'Place')).toHaveAccessibleName('Place Grandma’s noodle shop');
  await expect(page.getByRole('status').filter({ hasText: 'Click the map where Grandma’s noodle shop is' })).toBeVisible();
});
