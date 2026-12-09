/**
 * A place is edited where it is used: under the place picked in the Where block of an event's
 * menu, and of a stay's. The group "This place" holds its name, local name, address, where it
 * is on the map, its link and its notes, and a last line to the place's own panel. A place used
 * by other events or stays says so, since a change here changes it there too.
 */
import type { Locator, Page } from '@playwright/test';
import { DAY1, DAY4, EVENT, NAME, PLACE, STAY } from './fixture.ts';
import { bareMapPoint, dayColumn, eventRow, openMenu, openPlanner, openSub, panel, savedTrip, showDay, subFace } from './helpers.ts';
import { expect, test } from './test.ts';

test.use({ prefs: { layout: 'plan' } });

test.beforeEach(async ({ page }) => {
  await openPlanner(page);
});

/** The place's own details under Where. */
const thisPlace = (scope: Locator) => scope.getByRole('group', { name: 'This place' });
const nameField = (scope: Locator) => thisPlace(scope).getByRole('textbox', { name: 'Name', exact: true });
const savedPlace = async (page: Page, id: string) => (await savedTrip(page))?.places[id];

/** The id of the place an event is at, once it is saved. */
async function placeOf(page: Page, eventId: string): Promise<string> {
  await expect.poll(async () => (await savedTrip(page))?.events[eventId]?.placeId).toBeTruthy();
  return (await savedTrip(page))!.events[eventId]!.placeId!;
}

/** Opens an event's menu at its Where block. */
async function whereOf(page: Page, name: string, scope: Page | Locator = page): Promise<{ sheet: Locator; where: Locator }> {
  const sheet = await openMenu(page, name, scope);
  return { sheet, where: await openSub(sheet, 'Where') };
}

test.describe('in an event\'s Where', () => {
  test('a place used by another event says so, and a new name shows at once in the menu and on both blocks', async ({ page }) => {
    const { sheet, where } = await whereOf(page, NAME.arrive, dayColumn(page, DAY1));
    await expect(thisPlace(where)).toContainText('Also used by 1 other event. A change here changes it there too.');
    await expect(thisPlace(where).getByRole('button', { name: `See what uses it, or delete it: ${PLACE.station.name}` })).toBeVisible();

    await nameField(where).fill('Kyoto Central');
    await expect(sheet).toHaveAccessibleName('Event Kyoto Central');
    await expect(where.getByRole('combobox', { name: 'Place' })).toHaveValue('Kyoto Central');
    await expect(eventRow(dayColumn(page, DAY1), 'Kyoto Central')).toHaveAccessibleName(/^Kyoto Central, Activity, Arrive, at 10:00/);
    await expect.poll(async () => (await savedPlace(page, PLACE.station.id))?.name).toBe('Kyoto Central');
    // The last day leaves from the same place, so its block is called by the new name too.
    await expect(eventRow(await showDay(page, DAY4), 'Kyoto Central')).toBeVisible();
  });

  test('a name emptied says the place needs one and keeps the old one; leaving the field puts it back', async ({ page }) => {
    const { sheet, where } = await whereOf(page, NAME.nijo);
    const name = nameField(where);
    await name.fill('');
    const error = where.getByText('Give the place a name.', { exact: true });
    await expect(error).toBeVisible();
    await expect(name).toHaveAttribute('aria-invalid', 'true');
    await expect(sheet).toHaveAccessibleName(`Event ${PLACE.nijo.name}`);
    await expect(eventRow(page, NAME.nijo)).toBeVisible();
    expect((await savedPlace(page, PLACE.nijo.id))?.name).toBe(PLACE.nijo.name);

    await name.press('Tab');
    await expect(error).toHaveCount(0);
    await expect(name).toHaveValue(PLACE.nijo.name);
    await expect(name).not.toHaveAttribute('aria-invalid');
  });

  test('the local name, address, link and notes are kept with the place, not the event', async ({ page }) => {
    const { sheet, where } = await whereOf(page, NAME.nijo);
    const here = thisPlace(where);
    // No other event or stay uses the castle: the last line just opens the place on its own.
    await expect(here).not.toContainText('Also used by');
    const alone = here.getByRole('button', { name: `Open the place on its own: ${PLACE.nijo.name}` });
    await expect(alone).toBeVisible();

    await here.getByRole('textbox', { name: 'Local name' }).fill('元離宮二条城');
    await here.getByRole('textbox', { name: 'Address' }).fill('541 Nijojocho, Nakagyo Ward');
    const link = here.getByRole('textbox', { name: 'Link', exact: true });
    await expect(here.getByRole('link', { name: 'Open the place\'s link' })).toHaveCount(0);
    await link.fill('https://www.example.org/castle');
    await expect(here.getByRole('link', { name: 'Open the place\'s link' })).toHaveAttribute('href', 'https://www.example.org/castle');
    await here.getByRole('textbox', { name: 'Notes about the place' }).fill('Enter by the east gate');

    await expect
      .poll(() => savedPlace(page, PLACE.nijo.id))
      .toMatchObject({ name: PLACE.nijo.name, nameLocal: '元離宮二条城', address: '541 Nijojocho, Nakagyo Ward', url: 'https://www.example.org/castle', notes: 'Enter by the east gate' });
    const ev = (await savedTrip(page))!.events[EVENT.nijo.id]!;
    expect([ev.url, ev.notes]).toEqual(['', '']);
    // The block reads the local name after the place's, and Where at a glance shows the address.
    await expect(eventRow(page, NAME.nijo)).toContainText('元離宮二条城');
    await expect(subFace(sheet, 'Where')).toContainText('541 Nijojocho, Nakagyo Ward');

    // The last line opens the place's own panel.
    await alone.click();
    await expect(panel(page, 'Place')).toHaveAccessibleName(`Place ${PLACE.nijo.name}`);
  });

  test('Remove takes the place off the map; coordinates pasted and Enter put it back, and text that is not says why', async ({ page }) => {
    const { sheet, where } = await whereOf(page, NAME.nijo);
    const here = thisPlace(where);
    await expect(here.getByRole('link', { name: `Open ${PLACE.nijo.name} in Google Maps` })).toHaveAttribute('href', /query=35\.0142,135\.7481$/);
    await expect(here.getByRole('button', { name: 'Move the pin' })).toBeVisible();
    await here.getByRole('button', { name: `Remove ${PLACE.nijo.name} from the map` }).click();

    await expect(here.getByText('Not on the map yet', { exact: true })).toBeVisible();
    await expect(here.getByRole('button', { name: `Pick on the map where ${PLACE.nijo.name} is` })).toBeVisible();
    await expect(subFace(sheet, 'Where')).toContainText('Not on the map yet');
    await expect.poll(() => savedPlace(page, PLACE.nijo.id)).toMatchObject({ lat: null, lng: null, located: 'none' });

    const paste = here.getByRole('textbox', { name: 'Coordinates or a Google Maps link' });
    await paste.fill('by the moat');
    await paste.press('Enter');
    await expect(here.getByText('Use latitude and longitude, such as 35.6812, 139.7671, or a Google Maps link.')).toBeVisible();
    await paste.fill('https://maps.app.goo.gl/abcdef');
    await paste.press('Enter');
    await expect(here.getByText('Open the link and copy the long address from the browser.')).toBeVisible();
    expect((await savedPlace(page, PLACE.nijo.id))?.located).toBe('none');

    await paste.fill('35.0142, 135.7481');
    await expect(here.getByText('Press Enter to place it.')).toBeVisible();
    await paste.press('Enter');
    const open = here.getByRole('link', { name: `Open ${PLACE.nijo.name} in Google Maps` });
    await expect(open).toBeFocused();
    await expect(open).toHaveAttribute('href', /query=35\.0142,135\.7481$/);
    await expect.poll(() => savedPlace(page, PLACE.nijo.id)).toMatchObject({ lat: 35.0142, lng: 135.7481, located: 'manual' });
  });

  test('a place not on the map whose link holds coordinates can take them from it', async ({ page }) => {
    const { where } = await whereOf(page, NAME.souvenirs);
    await where.getByRole('combobox', { name: 'Place' }).click();
    await page.getByRole('listbox').getByRole('group', { name: 'Your places' }).getByRole('option').filter({ hasText: PLACE.kurama.name }).click();
    const here = thisPlace(where);
    await expect(here.getByText('Not on the map yet', { exact: true })).toBeVisible();
    const use = here.getByRole('button', { name: 'Use the coordinates in its link' });
    await expect(use).toHaveCount(0);

    await here.getByRole('textbox', { name: 'Link', exact: true }).fill('https://www.google.com/maps/place/Kurama-dera/@35.118,135.771,17z');
    await use.click();
    await expect(here.getByRole('link', { name: `Open ${PLACE.kurama.name} in Google Maps` })).toHaveAttribute('href', /query=35\.118,135\.771$/);
    await expect.poll(() => savedPlace(page, PLACE.kurama.id)).toMatchObject({ lat: 35.118, lng: 135.771, located: 'link' });
  });

  test('"add a new place" makes a blank one called "New place", its name ready to type over', async ({ page }) => {
    const { sheet, where } = await whereOf(page, NAME.souvenirs);
    await expect(thisPlace(where)).toHaveCount(0);
    await expect(where).toContainText('Type to find it among the trip\'s places or on the map, or add a new place and fill it in here.');
    await where.getByRole('button', { name: 'add a new place' }).click();

    const name = nameField(where);
    await expect(name).toBeFocused();
    await expect(name).toHaveValue('New place');
    await page.keyboard.type('Knife shop');
    await expect(name).toHaveValue('Knife shop');
    await expect(sheet).toHaveAccessibleName('Event Knife shop');
    await expect(eventRow(page, 'Knife shop')).toHaveAccessibleName(/^Knife shop, Activity, Souvenir shopping/);
    await expect(thisPlace(where).getByText('Not on the map yet', { exact: true })).toBeVisible();
    await expect(thisPlace(where).getByRole('button', { name: 'Open the place on its own: Knife shop' })).toBeVisible();
    const id = await placeOf(page, EVENT.souvenirs.id);
    await expect.poll(() => savedPlace(page, id)).toMatchObject({ name: 'Knife shop', lat: null, lng: null, located: 'none' });
  });

  test('"Pick on the map" puts the place where the map is clicked', async ({ page }) => {
    const { where } = await whereOf(page, NAME.souvenirs);
    await where.getByRole('button', { name: 'add a new place' }).click();
    await expect(nameField(where)).toBeFocused();
    await thisPlace(where).getByRole('button', { name: 'Pick on the map where New place is' }).click();
    const prompt = page.getByRole('status').filter({ hasText: 'Click the map where New place is' });
    await expect(prompt).toBeVisible();
    const at = await bareMapPoint(page);
    await page.mouse.click(at.x, at.y);
    await expect(prompt).toBeHidden();

    const id = await placeOf(page, EVENT.souvenirs.id);
    await expect.poll(async () => (await savedPlace(page, id))?.located).toBe('manual');
    const placed = (await savedPlace(page, id))!;
    expect(placed.lat).toBeGreaterThan(34.8);
    expect(placed.lat).toBeLessThan(35.2);
  });

  test('the old ways to rename it or find it on its own are gone', async ({ page }) => {
    const { where } = await whereOf(page, NAME.nijo);
    await expect(where.getByText('Rename it or move its pin')).toHaveCount(0);
    await expect(where.getByRole('button', { name: 'Find it', exact: true })).toHaveCount(0);
  });
});

test.describe('in a stay\'s Where', () => {
  async function openStay(page: Page, name: string): Promise<Locator> {
    await page.getByRole('button', { name: new RegExp(`^Stay: ${name}`) }).click();
    const stay = panel(page, 'Stay');
    await expect(stay).toHaveAccessibleName(`Stay ${name}`);
    return stay;
  }

  test('a stay with a place shows its details under Where, then its own link and notes', async ({ page }) => {
    const stay = await openStay(page, STAY.lantern.name);
    await expect(stay.getByRole('combobox', { name: 'Place' })).toHaveValue(PLACE.lantern.name);
    await expect(nameField(stay)).toHaveValue(PLACE.lantern.name);
    await expect(thisPlace(stay)).not.toContainText('Also used by');
    await expect(stay.getByRole('heading', { name: 'Link and notes' })).toBeVisible();
    // The old dropdown and its "Open" are gone.
    await expect(stay.getByRole('combobox', { name: 'Place' })).not.toHaveJSProperty('tagName', 'SELECT');
    await expect(stay.getByText('Rename it or move its pin')).toHaveCount(0);

    // The stay's own link is not the place's.
    const links = stay.getByRole('textbox', { name: 'Link', exact: true });
    await expect(links).toHaveCount(2);
    await links.last().fill('https://www.example.org/lantern-booking');
    await expect.poll(async () => (await savedTrip(page))?.stays[STAY.lantern.id]?.url).toBe('https://www.example.org/lantern-booking');
    expect((await savedPlace(page, PLACE.lantern.id))?.url).toBe('');
    await expect(thisPlace(stay).getByRole('textbox', { name: 'Link', exact: true })).toHaveValue('');

    // A new name changes the place; the stay keeps its own.
    await nameField(stay).fill('Lantern House, Gion');
    await expect.poll(async () => (await savedPlace(page, PLACE.lantern.id))?.name).toBe('Lantern House, Gion');
    expect((await savedTrip(page))?.stays[STAY.lantern.id]?.name).toBe(STAY.lantern.name);
  });

  test('a stay picks one of the trip\'s places, and hears that events use it too', async ({ page }) => {
    const stay = await openStay(page, STAY.willow.name);
    const field = stay.getByRole('combobox', { name: 'Place' });
    await expect(field).toHaveValue('');
    await expect(thisPlace(stay)).toHaveCount(0);
    await expect(stay).toContainText('Type to find it among the trip\'s places or on the map, or add a new place with the stay\'s name and fill it in here.');

    await field.click();
    await page.getByRole('listbox').getByRole('group', { name: 'Your places' }).getByRole('option').filter({ hasText: PLACE.gion.name }).click();
    await expect(field).toHaveValue(PLACE.gion.name);
    await expect(nameField(stay)).toHaveValue(PLACE.gion.name);
    await expect(thisPlace(stay)).toContainText('Also used by 1 event. A change here changes it there too.');
    await expect(thisPlace(stay).getByRole('button', { name: `See what uses it, or delete it: ${PLACE.gion.name}` })).toBeVisible();
    await expect.poll(async () => (await savedTrip(page))?.stays[STAY.willow.id]?.placeId).toBe(PLACE.gion.id);
  });

  test('"add a new place" in a stay names it after the stay, ready to type over', async ({ page }) => {
    const stay = await openStay(page, STAY.willow.name);
    await stay.getByRole('button', { name: 'add a new place' }).click();
    const name = nameField(stay);
    await expect(name).toBeFocused();
    await expect(name).toHaveValue(STAY.willow.name);
    await expect(stay.getByRole('combobox', { name: 'Place' })).toHaveValue(STAY.willow.name);
    await expect(thisPlace(stay).getByText('Not on the map yet', { exact: true })).toBeVisible();
    await expect.poll(async () => (await savedTrip(page))?.stays[STAY.willow.id]?.placeId).toBeTruthy();
    const id = (await savedTrip(page))!.stays[STAY.willow.id]!.placeId!;
    expect(await savedPlace(page, id)).toMatchObject({ name: STAY.willow.name, located: 'none' });

    // The name is selected, so typing replaces it.
    await page.keyboard.type('Willow by the river');
    await expect.poll(async () => (await savedPlace(page, id))?.name).toBe('Willow by the river');
    expect((await savedTrip(page))?.stays[STAY.willow.id]?.name).toBe(STAY.willow.name);
  });

  test('a new name typed in a stay\'s Place is added as a place not on the map yet', async ({ page }) => {
    const stay = await openStay(page, STAY.willow.name);
    const field = stay.getByRole('combobox', { name: 'Place' });
    await field.fill('Machiya on Takase river');
    await page.getByRole('option', { name: 'Add "Machiya on Takase river" as a new place, not on the map yet' }).click();
    await expect(nameField(stay)).toHaveValue('Machiya on Takase river');
    await expect(thisPlace(stay).getByRole('button', { name: 'Pick on the map where Machiya on Takase river is' })).toBeVisible();
    await expect
      .poll(async () => {
        const trip = await savedTrip(page);
        const id = trip?.stays[STAY.willow.id]?.placeId;
        return id ? trip?.places[id] : undefined;
      })
      .toMatchObject({ name: 'Machiya on Takase river', lat: null, lng: null, located: 'none' });
  });
});
