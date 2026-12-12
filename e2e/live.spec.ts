import { NAME, tripState } from './fixture.ts';
import { eventRow } from './helpers.ts';
import { mockServer } from './live-mock.ts';
import { expect, test } from './test.ts';

test.use({ prefs: { layout: 'plan' }, trip: null });

test('editor: a delete goes to the server and comes back confirmed; a remote change shows', async ({ page }) => {
  const state = { ...tripState(), trip: { ...tripState().trip, id: 'tr-shared', name: 'Shared Kyoto' } };
  const server = await mockServer(page, { state, role: 'editor' });
  await page.goto('/?trip=tr-shared');
  await expect(page.getByRole('button', { name: /Trip: Shared Kyoto/ })).toBeVisible();
  await eventRow(page, NAME.souvenirs).focus();
  await page.keyboard.press('Delete');
  await expect(eventRow(page, NAME.souvenirs)).toHaveCount(0);
  await expect.poll(() => server.received.filter((m) => m.type === 'ops').length).toBe(1);
  // Someone else renames the trip... (owner field, but the server decides)
  server.send({ type: 'ops', rev: 2, ops: [{ t: 'day.patch', date: state.trip.startDate, patch: { label: 'Arrival day' } }], by: 'ac-other', client: 'cl-other', batch: 1 });
  await expect(page.getByText('Arrival day').first()).toBeVisible();
  // Undo brings the deleted one back and sends that too.
  await page.keyboard.press('ControlOrMeta+z');
  await expect(eventRow(page, NAME.souvenirs)).toBeVisible();
  await expect.poll(() => server.received.filter((m) => m.type === 'ops').length).toBe(2);
  // The remote label stayed.
  await expect(page.getByText('Arrival day').first()).toBeVisible();
  // Reload: opens the shared trip again from its copy.
  await page.reload();
  await expect(page.getByRole('button', { name: /Trip: Shared Kyoto/ })).toBeVisible();
  await expect(eventRow(page, NAME.souvenirs)).toBeVisible();
});

test('viewer: Delete does nothing here, says nothing, and nothing is sent', async ({ page }) => {
  const state = { ...tripState(), trip: { ...tripState().trip, id: 'tr-shared', name: 'Shared Kyoto' } };
  const server = await mockServer(page, { state, role: 'viewer' });
  await page.goto('/?trip=tr-shared');
  await expect(page.getByRole('button', { name: /Trip: Shared Kyoto/ })).toBeVisible();
  await eventRow(page, NAME.souvenirs).focus();
  await page.keyboard.press('Delete');
  // Not offered at all (e2e/viewer.spec.ts), so not refused either: the store's refusal is a safety net.
  await expect(eventRow(page, NAME.souvenirs)).toBeVisible();
  await expect(page.getByText('You can look at this trip but not change it.')).toHaveCount(0);
  expect(server.received.filter((m) => m.type === 'ops')).toHaveLength(0);
});
