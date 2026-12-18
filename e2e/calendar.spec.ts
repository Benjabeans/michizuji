/**
 * Exporting the plan as an .ics file, from the trip menu and from the trip's settings: what the
 * file holds is the unit tests' business (web/src/lib/ics.test.ts); here, that the file comes,
 * is named for the trip, holds the plan as it is on screen, and follows a change.
 */
import { readFile } from 'node:fs/promises';
import type { Page, TestInfo } from '@playwright/test';
import { NAME, TRIP_NAME } from './fixture.ts';
import { openMenu, openPlanner, openSub, panel } from './helpers.ts';
import { expect, test } from './test.ts';

/** The entries of an .ics file: each VEVENT's properties, with folded lines put back together. */
function entries(text: string): Record<string, string>[] {
  const lines = text.replace(/\r\n[ \t]/g, '').split('\r\n');
  const out: Record<string, string>[] = [];
  let current: Record<string, string> | null = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') current = {};
    else if (line === 'END:VEVENT') {
      out.push(current!);
      current = null;
    } else if (current) {
      const colon = line.indexOf(':');
      current[line.slice(0, colon)] = line.slice(colon + 1);
    }
  }
  return out;
}

async function download(page: Page, testInfo: TestInfo, click: () => Promise<void>): Promise<{ name: string; text: string }> {
  const downloading = page.waitForEvent('download');
  await click();
  const file = await downloading;
  const path = testInfo.outputPath(file.suggestedFilename());
  await file.saveAs(path);
  return { name: file.suggestedFilename(), text: await readFile(path, 'utf8') };
}

const exportFromMenu = (page: Page) => async () => {
  await page.getByRole('button', { name: `Trip: ${TRIP_NAME}` }).click();
  await page.getByRole('menuitem', { name: 'Export to a calendar (.ics)' }).click();
};

test('the trip menu exports the plan as an .ics file, at its times in the trip’s zone', async ({ page }, testInfo) => {
  await openPlanner(page);
  const { name, text } = await download(page, testInfo, exportFromMenu(page));
  expect(name).toBe('Kyoto-test-trip.ics');
  expect(text.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true);
  expect(text.endsWith('END:VCALENDAR\r\n')).toBe(true);

  const all = entries(text);
  const byName = (summary: string) => all.filter((e) => e.SUMMARY === summary);
  // Nijo Castle, 14:00 to 16:00 in Kyoto, is 05:00 to 07:00 UTC.
  expect(byName(NAME.nijo)).toEqual([expect.objectContaining({ DTSTART: '20250407T050000Z', DTEND: '20250407T070000Z', CATEGORIES: 'Activity' })]);
  // Dinner has a part of the day and no time: a whole day, with its part in its notes.
  expect(byName(NAME.pontocho)).toEqual([expect.objectContaining({ 'DTSTART;VALUE=DATE': '20250407', 'DTEND;VALUE=DATE': '20250408', DESCRIPTION: 'Evening\\nMeal' })]);
  // The stay, from check-in to check-out.
  expect(byName('Stay: Lantern House')).toEqual([expect.objectContaining({ 'DTSTART;VALUE=DATE': '20250407', 'DTEND;VALUE=DATE': '20250409' })]);
  // A backup is told about with the block it would replace, not put down as well.
  expect(byName(NAME.udon)).toEqual([]);
  expect(byName(NAME.nishiki)[0]!.DESCRIPTION).toContain(`Backup: ${NAME.udon}`);
});

test('the export follows a change, and the trip settings export too', async ({ page }, testInfo) => {
  await openPlanner(page);
  // Tea moves to ten past one.
  const when = await openSub(await openMenu(page, NAME.tea), 'When');
  const start = when.getByRole('textbox', { name: 'Start', exact: true });
  await start.fill('13:10');
  await start.press('Enter');
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: `Trip: ${TRIP_NAME}` }).click();
  await page.getByRole('menuitem', { name: 'Trip settings' }).click();
  const settings = panel(page, 'Settings');
  const { name, text } = await download(page, testInfo, () => settings.getByRole('button', { name: 'Export to a calendar (.ics)' }).click());
  expect(name).toBe('Kyoto-test-trip.ics');
  // 13:10 to 14:10 in Kyoto: the hour it lasted moves with it.
  expect(entries(text).filter((e) => e.SUMMARY === NAME.tea)).toEqual([expect.objectContaining({ DTSTART: '20250408T041000Z', DTEND: '20250408T051000Z' })]);
});
