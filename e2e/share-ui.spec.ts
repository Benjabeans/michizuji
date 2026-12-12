/**
 * The screens around accounts and shared trips (web/src/shell: Header, TripMenu, LiveStatus,
 * AccountMenu, StartShared; web/src/panels/SharePanel.tsx), against the stand-in server in
 * live-mock.ts. The people, emails and trips are made up.
 */
import type { Locator, Page } from '@playwright/test';
import type { Account, Member, TripState, TripSummary } from '@shared';
import { NAME, TRIP_NAME, tripState } from './fixture.ts';
import { choose, eventRow, panel, savedTrip, toast } from './helpers.ts';
import { YOU, mockServer } from './live-mock.ts';
import { expect, test, TRIP_KEY } from './test.ts';

test.use({ prefs: { layout: 'plan' } });

const SHARED = 'Shared Kyoto';

function shared(): TripState {
  const state = tripState();
  return { ...state, trip: { ...state.trip, id: 'tr-shared', name: SHARED } };
}

const ALEX: Member = { id: 'ac-alex', name: 'Alex Moreno', role: 'owner' };
const JO: Member = { id: 'ac-jo', name: 'Jo Park', email: 'jo@example.com', role: 'editor' };
const KAI: Member = { id: 'ac-kai', name: 'Kai Ito', role: 'editor' };
const RIN: Member = { id: 'ac-rin', name: 'Rin Sato', role: 'viewer' };
const MINA: Account = { id: 'ac-mina', name: 'Mina Hart', email: 'mina@example.com' };

function summary(state: TripState, role: TripSummary['role'], owner: string): TripSummary {
  const { id, name, startDate, endDate } = state.trip;
  return { id, name, startDate, endDate, role, owner, members: 2, updatedAt: 0 };
}

const OSAKA: TripSummary = { id: 'tr-osaka', name: 'Osaka weekend', startDate: '2025-05-02', endDate: '2025-05-04', role: 'viewer', owner: 'Alex Moreno', members: 3, updatedAt: 0 };

const tripButton = (page: Page, name: string) => page.getByRole('button', { name: `Trip: ${name}` });
const tripMenu = (page: Page, name: string) => page.getByRole('menu', { name: `Trip: ${name}` });
/** The shared trip's status in the header: a button to the Share panel, named by how things stand. */
const liveStatus = (page: Page) => page.locator('header').getByRole('button', { name: /^(Live|Connecting|Offline|Signed out)/ });
const undoButton = (page: Page) => page.locator('header').getByRole('button', { name: 'Undo', exact: true });

/** Opens the trip menu and picks an item. */
async function fromTripMenu(page: Page, trip: string, item: string): Promise<void> {
  await tripButton(page, trip).click();
  await tripMenu(page, trip).getByRole('menuitem', { name: item }).click();
}

/**
 * The browser's "Failed to load resource" lines for calls the stand-in server refused on
 * purpose (a trip not shared with this account, no one signed in). The harness fails a test on
 * any console error; these are the point of the test.
 */
function refusedAsMeant(problems: string[], url: RegExp): void {
  const keep = problems.filter((p) => !(p.startsWith('console.error: Failed to load resource') && url.test(p)));
  problems.splice(0, problems.length, ...keep);
}

/** Stands in for Google: the page is sent there to sign in. Resolves with where it was to come back to. */
async function googleSignIn(page: Page): Promise<() => Promise<string>> {
  let back: (to: string) => void = () => {};
  const asked = new Promise<string>((resolve) => (back = resolve));
  await page.route('**/api/auth/google**', (route) => {
    back(new URL(route.request().url()).searchParams.get('return') ?? '');
    return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Google</title><p>Signing in</p>' });
  });
  return () => asked;
}

test.describe('signing in from the header', () => {
  test('no sign-in at all where the server offers none', async ({ page }) => {
    // The harness's own stand-in: no one signed in, and no way to.
    await page.goto('/');
    await expect(tripButton(page, TRIP_NAME)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign in' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Account/ })).toHaveCount(0);
    await tripButton(page, TRIP_NAME).click();
    await expect(tripMenu(page, TRIP_NAME).getByRole('menuitem', { name: 'Trip settings' })).toBeVisible();
    await expect(tripMenu(page, TRIP_NAME).getByRole('menuitem', { name: 'Share…' })).toHaveCount(0);
  });

  test('none either when the server has no Google and no testing sign-in', async ({ page }) => {
    await mockServer(page, { state: shared(), role: 'owner', account: null, signIn: { google: false, dev: false } });
    await page.goto('/');
    await expect(tripButton(page, TRIP_NAME)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign in' })).toHaveCount(0);
  });

  test('signed out with Google offered: "Sign in" goes to Google and comes back here', async ({ page }) => {
    await mockServer(page, { state: shared(), role: 'owner', account: null });
    const google = await googleSignIn(page);
    await page.goto('/');
    await page.locator('header').getByRole('button', { name: 'Sign in' }).click();
    expect(await google()).toBe('/');
  });

  test('local testing only: "Sign in" opens the test form, and signing in shows the person', async ({ page }) => {
    await mockServer(page, { state: shared(), role: 'owner', account: null, signIn: { google: false, dev: true } });
    await page.goto('/');
    await page.locator('header').getByRole('button', { name: 'Sign in' }).click();
    const dialog = page.getByRole('dialog', { name: 'Sign in' });
    await expect(dialog.getByRole('heading', { name: 'Local testing' })).toBeVisible();
    await dialog.getByLabel('Test email').fill('dana@example.com');
    await dialog.getByLabel('Test name').fill('Dana Cole');
    await dialog.getByRole('button', { name: 'Sign in for testing' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Account: Dana Cole' })).toBeVisible();
  });
});

test('the account menu says who is signed in, and signs out', async ({ page }) => {
  const server = await mockServer(page, { state: shared(), role: 'owner' });
  await page.goto('/');
  const account = page.getByRole('button', { name: `Account: ${YOU.name}` });
  await account.click();
  const menu = page.getByRole('menu', { name: `Account: ${YOU.name}` });
  await expect(menu).toContainText(YOU.name);
  await expect(menu).toContainText(YOU.email);
  await menu.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(toast(page, 'Signed out.')).toBeVisible();
  await expect(page.locator('header').getByRole('button', { name: 'Sign in' })).toBeVisible();
  await expect(account).toHaveCount(0);
  expect(server.calls.map((c) => c.path)).toContain('/api/auth/logout');
  // The trip of this browser is still open, as it was.
  await expect(tripButton(page, TRIP_NAME)).toBeVisible();
});

test('with no connection, the account known last still shows, marked offline', async ({ page, problems }) => {
  await mockServer(page, { state: shared(), role: 'owner' });
  await page.goto('/');
  await expect(page.getByRole('button', { name: `Account: ${YOU.name}` })).toBeVisible();
  // The server can't be reached any more.
  await page.route('**/api/me', (route) => route.abort('internetdisconnected'));
  await page.reload();
  const account = page.getByRole('button', { name: `Account: ${YOU.name}, offline` });
  await expect(account).toBeVisible();
  await account.click();
  await expect(page.getByRole('menu', { name: `Account: ${YOU.name}, offline` })).toContainText('Offline. Showing what was known last time.');
  refusedAsMeant(problems, /\/api\/me/);
});

test("the trip menu lists your trips, and switches to a shared one and back to this browser's own", async ({ page }) => {
  const state = shared();
  await mockServer(page, { state, role: 'editor', members: [ALEX, { id: YOU.id, name: YOU.name, role: 'editor' }], trips: [summary(state, 'editor', ALEX.name), OSAKA] });
  await page.goto('/');
  await expect(tripButton(page, TRIP_NAME)).toBeVisible();

  await tripButton(page, TRIP_NAME).click();
  const menu = tripMenu(page, TRIP_NAME);
  const yours = menu.getByRole('group', { name: 'Your trips' });
  await expect(yours.getByRole('menuitem')).toHaveText([`${SHARED}Can edit`, 'Osaka weekendCan view']);
  // The trip of this browser is the one shown: it is not offered.
  await expect(menu.getByRole('group', { name: 'On this device' })).toHaveCount(0);
  await expect(menu.getByRole('menuitem', { name: 'Move to your account' })).toBeVisible();
  await yours.getByRole('menuitem', { name: SHARED }).click();

  await expect(tripButton(page, SHARED)).toBeVisible();
  await expect(page).toHaveURL(/\?trip=tr-shared$/);
  await expect(liveStatus(page)).toHaveAccessibleName('Live');

  await tripButton(page, SHARED).click();
  const sharedMenu = tripMenu(page, SHARED);
  await expect(sharedMenu.getByRole('menuitem', { name: SHARED })).toHaveAttribute('aria-current', 'true');
  await expect(sharedMenu.getByRole('menuitem', { name: 'Move to your account' })).toHaveCount(0);
  await expect(sharedMenu.getByRole('menuitem', { name: 'Leave this trip' })).toBeVisible();
  await expect(sharedMenu.getByRole('menuitem', { name: 'Delete this trip' })).toHaveCount(0);
  const local = sharedMenu.getByRole('group', { name: 'On this device' }).getByRole('menuitem');
  await expect(local).toHaveText(/^Kyoto test trip/);
  await local.click();

  // Back on the trip of this browser, all of it.
  await expect(tripButton(page, TRIP_NAME)).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  await expect(liveStatus(page)).toHaveCount(0);
  await expect(eventRow(page, NAME.nijo)).toBeVisible();
  expect((await savedTrip(page))?.trip.name).toBe(TRIP_NAME);
});

test("moving this browser's trip to the account makes it a shared trip, ready to share", async ({ page }) => {
  const server = await mockServer(page, { state: shared(), role: 'owner', trips: [] });
  await page.goto('/');
  await fromTripMenu(page, TRIP_NAME, 'Move to your account');

  const moved = toast(page, `${TRIP_NAME} is now in your account, ready to share.`);
  await expect(moved).toBeVisible();
  const posted = server.calls.find((c) => c.method === 'POST' && c.path === '/api/trips');
  expect((posted?.body as { state: TripState }).state.trip.name).toBe(TRIP_NAME);
  await expect(page).toHaveURL(/\?trip=tr-e2e-kyoto$/);
  await expect(liveStatus(page)).toHaveAccessibleName('Live');
  // It is no longer kept as this browser's own: there are never two copies changed apart.
  expect(await page.evaluate((key) => localStorage.getItem(key), TRIP_KEY)).toBeNull();

  await moved.getByRole('button', { name: 'Share' }).click();
  const sheet = panel(page, 'Share');
  await expect(sheet).toHaveAccessibleName(`Share ${TRIP_NAME}`);
  await expect(sheet.getByRole('textbox', { name: 'Their email' })).toBeVisible();

  await tripButton(page, TRIP_NAME).click();
  const menu = tripMenu(page, TRIP_NAME);
  await expect(menu.getByRole('group', { name: 'Your trips' }).getByRole('menuitem', { name: TRIP_NAME })).toHaveAttribute('aria-current', 'true');
  await expect(menu.getByRole('menuitem', { name: 'Delete this trip' })).toBeVisible();
});

test.describe('the Share panel', () => {
  // Reading the clipboard back is for Chromium only; Firefox has no such permission to give.
  test.use({ permissions: async ({ browserName }, use) => use(browserName === 'chromium' ? ['clipboard-read', 'clipboard-write'] : []) });

  test('as the owner: invite, change a role, remove someone, cancel an invite, copy the link', async ({ page, baseURL, problems, browserName }) => {
    const owner: Member = { id: YOU.id, name: YOU.name, email: YOU.email, role: 'owner' };
    const server = await mockServer(page, {
      state: shared(),
      role: 'owner',
      members: [owner, { ...JO }],
      invites: [{ id: 'in-kai', email: 'kai@example.com', role: 'viewer' }],
      known: [MINA],
    });
    await page.goto('/?trip=tr-shared');
    await fromTripMenu(page, SHARED, 'Share…');
    const sheet = panel(page, 'Share');
    await expect(sheet).toHaveAccessibleName(`Share ${SHARED}`);
    await expect(sheet).toContainText('You own this trip.');
    await expect(sheet).toContainText('Nothing is emailed to them, so send them the link yourself.');

    const people = sheet.getByRole('list', { name: 'People on this trip' }).getByRole('listitem');
    await expect(people).toHaveCount(2);
    await expect(people.nth(0)).toContainText(`${YOU.name} (you)`);
    await expect(people.nth(0)).toContainText('Owner');
    await expect(people.nth(1)).toContainText('jo@example.com');
    const joRole = sheet.getByRole('combobox', { name: 'Role of Jo Park' });
    await expect(joRole).toHaveText('Can edit', { useInnerText: true });
    const invited = sheet.getByRole('list', { name: 'Invited' }).getByRole('listitem');
    await expect(invited).toHaveCount(1);
    await expect(invited.first()).toContainText('kai@example.com');
    await expect(invited.first()).toContainText('Waits for them to sign in');

    // Invite someone new, who can only look.
    const email = sheet.getByRole('textbox', { name: 'Their email' });
    await email.fill('not an email');
    await sheet.getByRole('button', { name: 'Invite', exact: true }).click();
    await expect(sheet.getByRole('alert')).toHaveText('Type the email address they sign in to Google with.');
    await email.fill('lee@example.com');
    await choose(page, sheet.getByRole('combobox', { name: 'What they can do' }), 'Can view');
    await sheet.getByRole('button', { name: 'Invite', exact: true }).click();
    await expect(toast(page, 'Invited lee@example.com. Send them the link.')).toBeVisible();
    await expect(email).toHaveValue('');
    expect(server.calls.at(-1)).toMatchObject({ method: 'POST', path: '/api/trips/tr-shared/invites', body: { email: 'lee@example.com', role: 'viewer' } });
    await expect(invited).toHaveCount(2);
    await expect(invited.nth(1)).toContainText('lee@example.com');
    await expect(invited.nth(1)).toContainText('Can view');

    // Someone who has signed in before is on the trip at once.
    await email.fill('mina@example.com');
    await sheet.getByRole('button', { name: 'Invite', exact: true }).click();
    await expect(toast(page, 'Mina Hart is on the trip now.')).toBeVisible();
    await expect(people).toHaveCount(3);

    // Someone already on it: the server's words.
    await email.fill('jo@example.com');
    await sheet.getByRole('button', { name: 'Invite', exact: true }).click();
    await expect(sheet.getByRole('alert')).toHaveText('They are already on this trip.');

    // Jo can only look from now on.
    await choose(page, joRole, 'Can view');
    await expect.poll(() => server.calls.at(-1)).toMatchObject({ method: 'PATCH', path: '/api/trips/tr-shared/members/ac-jo', body: { role: 'viewer' } });
    expect(server.members.find((m) => m.id === JO.id)?.role).toBe('viewer');

    // Removing someone asks first; the safe choice has the focus, and nothing happens without the other.
    const remove = sheet.getByRole('button', { name: 'Remove Jo Park' });
    await remove.click();
    let dialog = page.getByRole('dialog', { name: 'Remove Jo Park?' });
    await expect(dialog).toContainText(`can no longer open ${SHARED}`);
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    // Escape closed the question only, not the panel behind it.
    await expect(sheet).toBeVisible();
    await expect(remove).toBeFocused();
    await expect(people).toHaveCount(3);
    await remove.click();
    dialog = page.getByRole('dialog', { name: 'Remove Jo Park?' });
    await dialog.getByRole('button', { name: 'Remove' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(people).toHaveCount(2);
    await expect(sheet.getByText('Jo Park')).toHaveCount(0);
    expect(server.calls.some((c) => c.method === 'DELETE' && c.path === '/api/trips/tr-shared/members/ac-jo')).toBe(true);

    // Kai's invite is taken back.
    await sheet.getByRole('button', { name: 'Cancel the invite for kai@example.com' }).click();
    await expect(invited).toHaveCount(1);
    await expect(invited.first()).toContainText('lee@example.com');

    // The link to send.
    const link = `${baseURL}/?trip=tr-shared`;
    await expect(sheet.getByRole('textbox', { name: 'Link to this trip' })).toHaveValue(link);
    await sheet.getByRole('button', { name: 'Copy link' }).click();
    await expect(toast(page, 'Link copied.')).toBeVisible();
    if (browserName === 'chromium') expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);
    // The invite to someone already on the trip was refused.
    refusedAsMeant(problems, /\/api\/trips\/tr-shared\/invites$/);
  });

  test('as a viewer: who is on the trip, no controls, and leaving it', async ({ page }) => {
    const server = await mockServer(page, { state: shared(), role: 'viewer', members: [ALEX, { id: YOU.id, name: YOU.name, role: 'viewer' }, KAI] });
    await page.goto('/?trip=tr-shared');
    await expect(page.locator('header').getByText('View only')).toBeVisible();
    await expect(liveStatus(page)).toHaveAccessibleName('Live, view only');
    await expect(undoButton(page)).toBeDisabled();

    // The status opens the panel too.
    await liveStatus(page).click();
    const sheet = panel(page, 'Share');
    await expect(sheet).toContainText('You can look at this trip but not change it.');
    const people = sheet.getByRole('list', { name: 'People on this trip' }).getByRole('listitem');
    await expect(people).toHaveText([/^AAlex MorenoOwner$/, /^SSam Rivers \(you\)Can view$/, /^KKai ItoCan edit$/], { useInnerText: false });
    await expect(sheet.getByRole('textbox')).toHaveCount(0);
    await expect(sheet.getByRole('combobox')).toHaveCount(0);
    await expect(sheet.getByRole('button', { name: /^Remove/ })).toHaveCount(0);

    await sheet.getByRole('button', { name: 'Leave this trip' }).click();
    const dialog = page.getByRole('dialog', { name: 'Leave this trip?' });
    await dialog.getByRole('button', { name: 'Leave trip' }).click();
    await expect(toast(page, `You left ${SHARED}.`)).toBeVisible();
    expect(server.calls.some((c) => c.method === 'DELETE' && c.path === `/api/trips/tr-shared/members/${YOU.id}`)).toBe(true);
    // Back at the start, with the trip of this browser to go back to.
    await expect(page.getByRole('heading', { name: 'Plan a trip' })).toBeVisible();
    await expect(page.getByRole('button', { name: `Open ${TRIP_NAME}` })).toBeVisible();
  });

  test("this browser's own trip: sharing needs it in an account", async ({ page }) => {
    await mockServer(page, { state: shared(), role: 'owner', account: null });
    const google = await googleSignIn(page);
    await page.goto('/');
    await fromTripMenu(page, TRIP_NAME, 'Share…');
    const sheet = panel(page, 'Share');
    await expect(sheet).toContainText('Kept in this browser only');
    await expect(sheet).toContainText('Sign in, then move this trip to your account to invite people to it.');
    await sheet.getByRole('button', { name: 'Sign in with Google' }).click();
    expect(await google()).toBe('/');
  });
});

test('the owner deletes the trip, after saying so', async ({ page }) => {
  const server = await mockServer(page, { state: shared(), role: 'owner' });
  await page.goto('/?trip=tr-shared');
  await fromTripMenu(page, SHARED, 'Delete this trip');
  const dialog = page.getByRole('dialog', { name: 'Delete this trip?' });
  await expect(dialog).toContainText('is deleted for everyone on it');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(tripButton(page, SHARED)).toBeFocused();
  expect(server.calls.some((c) => c.method === 'DELETE')).toBe(false);

  await fromTripMenu(page, SHARED, 'Delete this trip');
  await page.getByRole('dialog', { name: 'Delete this trip?' }).getByRole('button', { name: 'Delete trip' }).click();
  await expect(page.getByRole('heading', { name: 'Plan a trip' })).toBeVisible();
  expect(server.calls.some((c) => c.method === 'DELETE' && c.path === '/api/trips/tr-shared')).toBe(true);
  await expect(page).toHaveURL(/\/$/);
});

test('the live status: who else is here, offline with changes waiting, and signed out', async ({ page }) => {
  const others = [ALEX, { ...JO }, KAI, RIN];
  const server = await mockServer(page, {
    state: shared(),
    role: 'editor',
    members: [{ id: YOU.id, name: YOU.name, role: 'editor' }, ...others],
    here: [YOU.id, ...others.map((m) => m.id)],
  });
  const google = await googleSignIn(page);
  await page.goto('/?trip=tr-shared');
  const status = liveStatus(page);
  await expect(status).toHaveAccessibleName('Live, here now: Alex Moreno, Jo Park, Kai Ito, Rin Sato');
  // Three faces, then how many more.
  await expect(status.locator('.avatar')).toHaveCount(3);
  await expect(status).toContainText('+1');
  await expect(status.locator('.feed-lamp:not([data-off]):not([data-stale])')).toBeVisible();

  server.send({ type: 'here', here: [YOU.id, ALEX.id] });
  await expect(status).toHaveAccessibleName('Live, here now: Alex Moreno');
  await expect(status.locator('.avatar')).toHaveCount(1);

  // The connection drops; a change made meanwhile waits, and says so.
  server.offline(true);
  await expect(status).toHaveAccessibleName('Offline');
  await eventRow(page, NAME.souvenirs).focus();
  await page.keyboard.press('Delete');
  await expect(eventRow(page, NAME.souvenirs)).toHaveCount(0);
  await expect(status).toHaveAccessibleName(/^Offline, 1 waiting to be sent/);
  await expect(status).toContainText('1 waiting');
  await expect(page.getByText('1 change is waiting to be sent.')).toBeVisible();
  await expect(page.getByText('They are kept in this browser and go as soon as the connection is back.')).toBeVisible();
  // Who is on the trip still shows, from what was known last.
  await status.click();
  const sheet = panel(page, 'Share');
  await expect(sheet.getByRole('list', { name: 'People on this trip' }).getByRole('listitem')).toHaveCount(5);
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toHaveCount(0);

  // Back: "Try now" doesn't wait for the next try.
  server.offline(false);
  await page.getByRole('button', { name: 'Try now' }).click();
  await expect(status).toHaveAccessibleName(/^Live/);
  await expect(page.getByText('1 change is waiting to be sent.')).toHaveCount(0);
  expect(server.received.filter((m) => m.type === 'ops')).toHaveLength(1);

  // The server no longer knows who this is: signing in again comes back to this trip.
  server.endSession();
  await expect(status).toHaveAccessibleName('Signed out');
  await page.locator('header').getByRole('button', { name: 'Sign in' }).click();
  expect(await google()).toBe('/?trip=tr-shared');
});

test.describe('the start screen', () => {
  test.use({ trip: null });

  test('signed out: a card to sign in with Google, and the local testing form where offered', async ({ page }) => {
    await mockServer(page, { state: shared(), role: 'owner', account: null, signIn: { google: true, dev: true } });
    const google = await googleSignIn(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Plan a trip' })).toBeVisible();
    await expect(page.getByText('Sign in with Google to see trips shared with you.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Local testing' })).toBeVisible();
    await page.getByRole('button', { name: 'Sign in with Google' }).click();
    expect(await google()).toBe('/');
  });

  test('signed in: your trips, to open; and none yet', async ({ page }) => {
    const state = shared();
    await mockServer(page, { state, role: 'owner', trips: [summary(state, 'owner', YOU.name), OSAKA] });
    await page.goto('/');
    const list = page.getByRole('list', { name: 'Your trips' }).getByRole('listitem');
    await expect(list).toHaveCount(2);
    await expect(list.nth(0)).toContainText(SHARED);
    await expect(list.nth(0)).toContainText('Owner');
    await expect(list.nth(0)).not.toContainText('shared by');
    await expect(list.nth(1)).toContainText('May 2 to May 4, shared by Alex Moreno');
    await expect(list.nth(1)).toContainText('Can view');
    await expect(page.getByText(`Signed in as ${YOU.email}`)).toBeVisible();
    await expect(page.getByText('Sign in with Google to see trips shared with you.')).toHaveCount(0);
    await list.nth(0).getByRole('button').click();
    await expect(tripButton(page, SHARED)).toBeVisible();
  });

  test('signed in with no trips yet', async ({ page }) => {
    await mockServer(page, { state: shared(), role: 'owner', trips: [] });
    await page.goto('/');
    await expect(page.getByText(/^No trips here yet\./)).toBeVisible();
  });

  test('a shared trip on its way shows as opening', async ({ page }) => {
    await mockServer(page, { state: shared(), role: 'owner' });
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/api/trips/tr-shared', async (route) => {
      await held;
      await route.fallback();
    });
    await page.goto('/?trip=tr-shared');
    await expect(page.getByRole('status').filter({ hasText: /^Opening/ })).toBeVisible();
    release();
    await expect(tripButton(page, SHARED)).toBeVisible();
  });

  test('a trip not shared with this account says which email, and can be put aside', async ({ page, problems }) => {
    await mockServer(page, { state: shared(), role: 'owner' });
    await page.goto('/?trip=tr-missing');
    await expect(page.getByRole('heading', { name: "This trip isn't shared with you" })).toBeVisible();
    await expect(page.getByText(`You are signed in as ${YOU.email}.`)).toBeVisible();
    await page.getByRole('button', { name: 'Not now' }).click();
    await expect(page.getByRole('heading', { name: "This trip isn't shared with you" })).toHaveCount(0);
    await expect(page).toHaveURL(/\/$/);
    refusedAsMeant(problems, /\/api\/trips\/tr-missing/);
  });

  test('signed out, a shared link asks to sign in and comes back to the trip', async ({ page, problems }) => {
    await mockServer(page, { state: shared(), role: 'owner', account: null });
    const google = await googleSignIn(page);
    await page.goto('/?trip=tr-shared');
    await expect(page.getByRole('heading', { name: 'Sign in to open this trip' })).toBeVisible();
    await page.getByRole('button', { name: 'Sign in with Google' }).click();
    expect(await google()).toBe('/?trip=tr-shared');
    refusedAsMeant(problems, /\/api\/trips\/tr-shared/);
  });

  test('with no connection: what failed, and trying again', async ({ page, problems }) => {
    await mockServer(page, { state: shared(), role: 'owner' });
    let down = true;
    await page.route('**/api/trips/tr-shared', (route) => (down ? route.abort('internetdisconnected') : route.fallback()));
    await page.goto('/?trip=tr-shared');
    await expect(page.getByRole('alert')).toContainText('No connection to the trip server.');
    down = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(tripButton(page, SHARED)).toBeVisible();
    refusedAsMeant(problems, /\/api\/trips\/tr-shared/);
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });

  /** What sticks out past the right edge of the screen, by its text or name. */
  const pastTheEdge = (scope: Locator) =>
    scope.evaluate((root) => {
      const width = document.documentElement.clientWidth;
      return [root, ...root.querySelectorAll('*')]
        .filter((el) => {
          const box = el.getBoundingClientRect();
          return box.width > 0 && box.right > width + 0.5;
        })
        .map((el) => el.getAttribute('aria-label') ?? el.textContent?.slice(0, 40) ?? el.tagName);
    });

  test('the header and the Share panel fit', async ({ page }) => {
    const owner: Member = { id: YOU.id, name: YOU.name, email: YOU.email, role: 'owner' };
    await mockServer(page, {
      state: shared(),
      role: 'owner',
      members: [owner, { ...JO }, { ...KAI, email: 'kai@example.com' }],
      invites: [{ id: 'in-lee', email: 'someone.with.a.long.address@example.com', role: 'viewer' }],
      here: [YOU.id, JO.id, KAI.id],
    });
    await page.goto('/?trip=tr-shared');
    const header = page.locator('header');
    await expect(liveStatus(page)).toHaveAccessibleName('Live, here now: Jo Park, Kai Ito');
    await expect(page.getByRole('button', { name: `Account: ${YOU.name}` })).toBeVisible();
    expect(await pastTheEdge(header)).toEqual([]);
    expect(await header.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

    await tripButton(page, SHARED).tap();
    await tripMenu(page, SHARED).getByRole('menuitem', { name: 'Share…' }).tap();
    const sheet = panel(page, 'Share');
    await expect(sheet).toBeVisible();
    expect((await sheet.boundingBox())!.width).toBeGreaterThan(370);
    await expect(sheet.getByRole('combobox', { name: 'Role of Jo Park' })).toBeVisible();
    expect(await pastTheEdge(sheet)).toEqual([]);
  });

  test('signed out on a shared trip, the header still fits', async ({ page }) => {
    const server = await mockServer(page, { state: shared(), role: 'viewer', members: [ALEX, { id: YOU.id, name: YOU.name, role: 'viewer' }] });
    await page.goto('/?trip=tr-shared');
    await expect(liveStatus(page)).toHaveAccessibleName('Live, view only');
    server.endSession();
    await expect(liveStatus(page)).toHaveAccessibleName('Signed out, view only');
    await expect(page.locator('header').getByRole('button', { name: 'Sign in' })).toBeVisible();
    expect(await pastTheEdge(page.locator('header'))).toEqual([]);
  });
});
