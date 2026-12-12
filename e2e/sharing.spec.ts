/**
 * Shared trips on the real trip server (server/, started by the config with an in-memory
 * database and the testing sign-in on): two or three browsers, each signed in as someone else,
 * on one trip. What one does shows in the others as it happens, each can do what their role
 * allows and no more (the server checks too), and a trip that is taken away goes.
 *
 * Every test here shares the one server, so each signs in with emails of its own and counts on
 * nothing else being there. The people, emails and trips are made up.
 */
import type { BrowserContext, Locator, Page, WebSocketRoute } from '@playwright/test';
import type { ClientMessage, InviteRole, Op, ServerMessage, TripState } from '@shared';
import { EVENT, NAME, TRIP_NAME, tripState } from './fixture.ts';
import { eventRow, openMenu, openSub, panel, toast } from './helpers.ts';
import type { Seed } from './test.ts';
import { expect, test, TRIP_KEY } from './test.ts';

test.use({ server: 'real', prefs: { layout: 'plan' } });

/** How long a change may take to show in another browser. It takes well under a second. */
const LIVE = { timeout: 2000 };

interface Person {
  email: string;
  name: string;
}

/** The people of one test, with emails no other test (or run of it) uses. */
function people() {
  const tag = Math.random().toString(36).slice(2, 10);
  const person = (first: string, name: string): Person => ({ email: `${first}.${tag}@example.test`, name });
  return {
    owner: person('robin', 'Robin Vale'),
    editor: person('kit', 'Kit Marsh'),
    viewer: person('jo', 'Jo Park'),
    stranger: person('sam', 'Sam Ito'),
  };
}

const tripButton = (page: Page, name = TRIP_NAME) => page.getByRole('button', { name: `Trip: ${name}` });
const tripMenu = (page: Page, name = TRIP_NAME) => page.getByRole('menu', { name: `Trip: ${name}` });
/** The shared trip's status in the header, named by how things stand ("Live, here now: Kit Marsh"). */
const liveStatus = (page: Page) => page.locator('header').getByRole('button', { name: /^(Live|Connecting|Offline|Signed out)/ });
const undoButton = (page: Page) => page.locator('header').getByRole('button', { name: 'Undo', exact: true });
const startScreen = (page: Page) => page.getByRole('heading', { name: 'Plan a trip' });

async function fromTripMenu(page: Page, item: string, name = TRIP_NAME): Promise<void> {
  await tripButton(page, name).click();
  await tripMenu(page, name).getByRole('menuitem', { name: item }).click();
}

/**
 * The browser's "Failed to load resource" lines for calls the server refused on purpose (a
 * trip not shared with this account). The harness fails a test on any console error; these
 * are the point of the test.
 */
function refusedAsMeant(problems: string[], url: RegExp): void {
  const keep = problems.filter((p) => !(p.startsWith('console.error: Failed to load resource') && url.test(p)));
  problems.splice(0, problems.length, ...keep);
}

/** Signs a browser in as someone, with the server's testing sign-in. The cookie lands in the browser. */
async function signIn(context: BrowserContext, origin: string, who: Person): Promise<void> {
  const res = await context.request.post(`${origin}/api/auth/dev`, { data: { email: who.email, name: who.name }, headers: { Origin: origin } });
  expect(res.status(), await res.text()).toBe(200);
}

/** Puts a trip on the server as the signed-in person's own. Answers its id. */
async function putTrip(context: BrowserContext, origin: string, state: TripState): Promise<string> {
  const res = await context.request.post(`${origin}/api/trips`, { data: { state }, headers: { Origin: origin } });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

async function invite(context: BrowserContext, origin: string, id: string, who: Person, role: InviteRole): Promise<void> {
  const res = await context.request.post(`${origin}/api/trips/${id}/invites`, { data: { email: who.email, role }, headers: { Origin: origin } });
  expect(res.status(), await res.text()).toBe(201);
}

/** Opens a shared trip and waits until it is in step with the server. */
async function openLive(page: Page, id: string, name = TRIP_NAME): Promise<void> {
  await page.goto(`/?trip=${id}`);
  await expect(tripButton(page, name)).toBeVisible();
  await expect(liveStatus(page)).toHaveAccessibleName(/^Live/);
}

type NewContext = (seed?: Partial<Seed>) => Promise<BrowserContext>;

interface JoinOptions {
  /** What the browser has in localStorage first (its own trip, say). */
  seed?: Partial<Seed>;
  /** Runs on the browser before the trip is opened in it. */
  before?: (context: BrowserContext) => Promise<void>;
}

interface Shared {
  id: string;
  /** Opens the trip in a fresh browser, signed in as `who`. */
  join: (who: Person, options?: JoinOptions) => Promise<Page>;
}

/**
 * The owner (the test's own page) puts the fixture trip on the server, invites people, and
 * opens it. Quicker than the screens, which the first test goes through.
 */
async function shareTrip(page: Page, origin: string, newPlannerContext: NewContext, owner: Person, invites: [Person, InviteRole][] = []): Promise<Shared> {
  const context = page.context();
  await signIn(context, origin, owner);
  const state = tripState();
  state.trip.id = `tr-${Math.random().toString(36).slice(2, 12)}`;
  const id = await putTrip(context, origin, state);
  for (const [who, role] of invites) await invite(context, origin, id, who, role);
  await openLive(page, id);
  return {
    id,
    join: async (who, { seed, before } = {}) => {
      const other = await newPlannerContext({ prefs: { layout: 'plan' }, ...seed });
      await signIn(other, origin, who);
      await before?.(other);
      const p = await other.newPage();
      await openLive(p, id);
      return p;
    },
  };
}

/**
 * Sends a batch over a live connection of the page's own (its cookie, its origin), as a page
 * that skips the screens' checks would, and answers what the server said to it.
 */
async function forge(page: Page, id: string, ops: Op[]): Promise<ServerMessage> {
  return page.evaluate(
    ({ id, ops }) =>
      new Promise<ServerMessage>((resolve, reject) => {
        const ws = new WebSocket(`ws://${location.host}/api/live?trip=${encodeURIComponent(id)}`);
        const timer = setTimeout(() => reject(new Error('No answer from the server')), 5000);
        ws.onmessage = (e) => {
          const msg = JSON.parse(String(e.data)) as ServerMessage;
          if (msg.type === 'hello') ws.send(JSON.stringify({ type: 'ops', client: 'cl-forged', batch: 1, ops }));
          else if (msg.type === 'reject' || msg.type === 'ops' || msg.type === 'ack') {
            clearTimeout(timer);
            ws.close();
            resolve(msg);
          }
        };
        ws.onclose = (e) => reject(new Error(`Closed: ${e.code}`));
      }),
    { id, ops },
  );
}

/** The shared trips this browser keeps a copy of (their keys in localStorage). */
const sharedCopies = (page: Page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('trip-planner:shared:')));

/** The trip as the server has it, asked as the signed-in person of `context`. */
async function serverCopy(context: BrowserContext, origin: string, id: string): Promise<TripState> {
  const res = await context.request.get(`${origin}/api/trips/${id}`);
  expect(res.status()).toBe(200);
  return ((await res.json()) as { state: TripState }).state;
}

/** Picks an option from one of the app's own lists (a Select). */
async function pick(page: Page, combobox: Locator, option: string | RegExp): Promise<void> {
  await combobox.click();
  await page.getByRole('listbox').getByRole('option', { name: option, exact: typeof option === 'string' }).click();
  await expect(combobox).toHaveText(option, { useInnerText: true });
}

/** Deletes a block with the keyboard. */
async function deleteRow(page: Page, name: string): Promise<void> {
  await eventRow(page, name).focus();
  await page.keyboard.press('Delete');
  await expect(eventRow(page, name)).toHaveCount(0);
}

/**
 * Puts a browser's live connections through the test, which can cut them and refuse new ones
 * as a lost network would: Chromium's offline mode leaves a WebSocket that is already open
 * working. Notes every message the page sends.
 */
async function cuttable(context: BrowserContext): Promise<{ cut: (on: boolean) => void; sent: () => ClientMessage[] }> {
  let down = false;
  const open = new Set<{ page: WebSocketRoute; server: WebSocketRoute }>();
  const sent: string[] = [];
  await context.routeWebSocket(/\/api\/live/, (ws) => {
    if (down) return void ws.close({ code: 4000, reason: 'No network' });
    const server = ws.connectToServer();
    const pair = { page: ws, server };
    open.add(pair);
    ws.onMessage((message) => {
      sent.push(String(message));
      server.send(message);
    });
    ws.onClose((code, reason) => {
      open.delete(pair);
      void server.close({ code, reason });
    });
    server.onClose((code, reason) => {
      open.delete(pair);
      void ws.close({ code, reason });
    });
  });
  return {
    cut: (on) => {
      down = on;
      if (!on) return;
      for (const pair of open) {
        open.delete(pair);
        void pair.page.close({ code: 4000, reason: 'No network' });
        void pair.server.close();
      }
    },
    sent: () => sent.map((raw) => JSON.parse(raw) as ClientMessage),
  };
}

test('the owner moves the trip of this browser to their account and shares it; edits and who is here show both ways', async ({ page, baseURL, newPlannerContext }) => {
  const who = people();
  await page.goto('/');
  await expect(tripButton(page)).toBeVisible();

  // Signing in with the server's testing form, from the header.
  await page.locator('header').getByRole('button', { name: 'Sign in' }).click();
  const dialog = page.getByRole('dialog', { name: 'Sign in' });
  await dialog.getByLabel('Test email').fill(who.owner.email);
  await dialog.getByLabel('Test name').fill(who.owner.name);
  await dialog.getByRole('button', { name: 'Sign in for testing' }).click();
  await expect(page.getByRole('button', { name: `Account: ${who.owner.name}` })).toBeVisible();

  await fromTripMenu(page, 'Move to your account');
  const moved = toast(page, `${TRIP_NAME} is now in your account, ready to share.`);
  await expect(moved).toBeVisible();
  await expect(page).toHaveURL(/\?trip=[\w-]+$/);
  const id = new URL(page.url()).searchParams.get('trip')!;
  await expect(liveStatus(page)).toHaveAccessibleName('Live');

  // Invite an editor and a viewer, neither of whom has signed in yet.
  await moved.getByRole('button', { name: 'Share' }).click();
  const sheet = panel(page, 'Share');
  const email = sheet.getByRole('textbox', { name: 'Their email' });
  await email.fill(who.editor.email);
  await sheet.getByRole('button', { name: 'Invite', exact: true }).click();
  await expect(toast(page, `Invited ${who.editor.email}. Send them the link.`)).toBeVisible();
  await email.fill(who.viewer.email);
  await pick(page, sheet.getByRole('combobox', { name: 'What they can do' }), 'Can view');
  await sheet.getByRole('button', { name: 'Invite', exact: true }).click();
  await expect(toast(page, `Invited ${who.viewer.email}. Send them the link.`)).toBeVisible();
  const invited = sheet.getByRole('list', { name: 'Invited' }).getByRole('listitem');
  await expect(invited).toHaveCount(2);
  await expect(invited.nth(0)).toContainText(who.editor.email);
  await expect(invited.nth(1)).toContainText(who.viewer.email);

  // The editor signs in in a browser of their own, and finds the trip under "Your trips".
  const editorContext = await newPlannerContext({ prefs: { layout: 'plan' } });
  await signIn(editorContext, baseURL!, who.editor);
  const editor = await editorContext.newPage();
  await editor.goto('/');
  const yours = editor.getByRole('list', { name: 'Your trips' }).getByRole('listitem');
  await expect(yours).toHaveCount(1);
  await expect(yours.first()).toContainText(TRIP_NAME);
  await expect(yours.first()).toContainText(`shared by ${who.owner.name}`);
  await expect(yours.first()).toContainText('Can edit');
  await yours.first().getByRole('button').click();
  await expect(tripButton(editor)).toBeVisible();
  await expect(editor).toHaveURL(new RegExp(`\\?trip=${id}$`));

  // Each sees the other as here.
  await expect(liveStatus(editor)).toHaveAccessibleName(`Live, here now: ${who.owner.name}`);
  await expect(liveStatus(page)).toHaveAccessibleName(`Live, here now: ${who.editor.name}`, LIVE);
  // The owner's Share panel has the editor on the trip now, no longer invited.
  const onTrip = sheet.getByRole('list', { name: 'People on this trip' }).getByRole('listitem');
  await expect(onTrip).toHaveCount(2);
  await expect(onTrip.filter({ hasText: who.editor.name }).getByRole('img', { name: 'Here now' })).toBeVisible();
  await expect(invited).toHaveCount(1);
  await sheet.getByRole('button', { name: 'Close' }).click();

  // An edit in either browser shows in the other at once.
  await deleteRow(page, NAME.souvenirs);
  await expect(eventRow(editor, NAME.souvenirs)).toHaveCount(0, LIVE);
  await deleteRow(editor, NAME.pontocho);
  await expect(eventRow(page, NAME.pontocho)).toHaveCount(0, LIVE);

  // The editor leaves the page: the owner no longer sees them here.
  await editor.close();
  await expect(liveStatus(page)).toHaveAccessibleName('Live', LIVE);
});

test('a viewer sees edits as they are made, is offered nothing that changes the trip, and the server refuses a forged edit', async ({ page, baseURL, newPlannerContext }) => {
  const who = people();
  const trip = await shareTrip(page, baseURL!, newPlannerContext, who.owner, [[who.viewer, 'viewer']]);
  const viewer = await trip.join(who.viewer);
  await expect(liveStatus(viewer)).toHaveAccessibleName(`Live, here now: ${who.owner.name}, view only`);
  await expect(liveStatus(page)).toHaveAccessibleName(`Live, here now: ${who.viewer.name}`, LIVE);
  await expect(viewer.locator('header').getByText('View only')).toBeVisible();
  await expect(viewer.getByRole('button', { name: 'Add event' })).toHaveCount(0);
  await expect(undoButton(viewer)).toBeDisabled();

  await deleteRow(page, NAME.souvenirs);
  await expect(eventRow(viewer, NAME.souvenirs)).toHaveCount(0, LIVE);

  // A block opens to read, with nothing to change, and its keys change nothing.
  const sheet = await openMenu(viewer, NAME.nijo);
  await expect(sheet.getByRole('button', { name: 'Delete' })).toHaveCount(0);
  await eventRow(viewer, NAME.nijo).focus();
  await viewer.keyboard.press('Delete');
  await expect(eventRow(viewer, NAME.nijo)).toBeVisible();

  // Past the screens, straight to the server: refused, for the role.
  const answer = await forge(viewer, trip.id, [{ t: 'event.delete', id: EVENT.nijo.id }]);
  expect(answer).toMatchObject({ type: 'reject', reason: 'role' });
  // The owner's next edit shows in the viewer's browser; nothing came before it.
  await deleteRow(page, NAME.pontocho);
  await expect(eventRow(viewer, NAME.pontocho)).toHaveCount(0, LIVE);
  await expect(eventRow(page, NAME.nijo)).toBeVisible();
  await expect(eventRow(viewer, NAME.nijo)).toBeVisible();
  expect((await serverCopy(page.context(), baseURL!, trip.id)).events[EVENT.nijo.id]).toBeDefined();
});

test("an editor reads the trip's name but can't change it, even past the screens, and changes the currency", async ({ page, baseURL, newPlannerContext }) => {
  const who = people();
  const trip = await shareTrip(page, baseURL!, newPlannerContext, who.owner, [[who.editor, 'editor']]);
  const editor = await trip.join(who.editor);

  await editor.locator('header').getByRole('button', { name: 'Trip settings' }).click();
  const settings = panel(editor, 'Settings');
  await expect(settings).toContainText(TRIP_NAME);
  await expect(settings.getByRole('textbox', { name: 'Name', exact: true })).toHaveCount(0);
  await expect(settings.getByText("Only the trip's owner can change its name, dates and time zone.")).toBeVisible();

  const answer = await forge(editor, trip.id, [{ t: 'trip.patch', patch: { name: 'Renamed past the screens' } }]);
  expect(answer).toMatchObject({ type: 'reject', reason: 'role' });

  // The currency is the plan's: the editor changes it, and the owner sees it.
  await page.locator('header').getByRole('button', { name: 'Trip settings' }).click();
  const ownerSettings = panel(page, 'Settings');
  const ownerCurrency = ownerSettings.getByRole('combobox', { name: 'Currency' });
  await expect(ownerCurrency).toHaveText(/^JPY/, { useInnerText: true });
  await pick(editor, settings.getByRole('combobox', { name: 'Currency' }), /^EUR/);
  await expect(ownerCurrency).toHaveText(/^EUR/, { useInnerText: true, ...LIVE });

  // The owner renames the trip: the editor's header and settings follow.
  await ownerSettings.getByRole('textbox', { name: 'Name', exact: true }).fill('Kyoto in spring');
  await expect(tripButton(editor, 'Kyoto in spring')).toBeVisible(LIVE);
  await expect(settings).toContainText('Kyoto in spring');
  const kept = await serverCopy(page.context(), baseURL!, trip.id);
  expect(kept.trip).toMatchObject({ name: 'Kyoto in spring', currency: 'EUR' });
});

test("the owner makes an editor a viewer and back: the editor's controls go and come back without a reload", async ({ page, baseURL, newPlannerContext }) => {
  const who = people();
  const trip = await shareTrip(page, baseURL!, newPlannerContext, who.owner, [[who.editor, 'editor']]);
  const editor = await trip.join(who.editor);
  await expect(editor.getByRole('button', { name: 'Add event' })).toBeVisible();
  await expect(undoButton(editor)).toBeVisible();

  await fromTripMenu(page, 'Share…');
  const sheet = panel(page, 'Share');
  const role = sheet.getByRole('combobox', { name: `Role of ${who.editor.name}` });
  await expect(role).toHaveText('Can edit', { useInnerText: true });
  await pick(page, role, 'Can view');
  await expect(editor.getByRole('button', { name: 'Add event' })).toHaveCount(0, LIVE);
  await expect(editor.locator('header').getByText('View only')).toBeVisible();
  await expect(liveStatus(editor)).toHaveAccessibleName(/, view only$/);
  await eventRow(editor, NAME.souvenirs).focus();
  await editor.keyboard.press('Delete');
  await expect(eventRow(editor, NAME.souvenirs)).toBeVisible();

  await pick(page, role, 'Can edit');
  await expect(editor.getByRole('button', { name: 'Add event' })).toBeVisible(LIVE);
  await expect(editor.locator('header').getByText('View only')).toHaveCount(0);
  await deleteRow(editor, NAME.souvenirs);
  await expect(eventRow(page, NAME.souvenirs)).toHaveCount(0, LIVE);
});

test('the owner removes someone: their browser is told, the trip closes there, and it is gone from their trips', async ({ page, baseURL, newPlannerContext, problems }) => {
  const who = people();
  const trip = await shareTrip(page, baseURL!, newPlannerContext, who.owner, [[who.editor, 'editor']]);
  const editor = await trip.join(who.editor);
  await expect.poll(() => sharedCopies(editor)).toEqual([`trip-planner:shared:${trip.id}`]);

  await fromTripMenu(page, 'Share…');
  const sheet = panel(page, 'Share');
  await sheet.getByRole('button', { name: `Remove ${who.editor.name}` }).click();
  await page.getByRole('dialog', { name: `Remove ${who.editor.name}?` }).getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(sheet.getByRole('list', { name: 'People on this trip' }).getByRole('listitem')).toHaveCount(1);

  await expect(toast(editor, `You are no longer on ${TRIP_NAME}.`)).toBeVisible(LIVE);
  await expect(startScreen(editor)).toBeVisible();
  await expect(editor).toHaveURL(/\/$/);
  await expect(editor.getByText(/^No trips here yet\./)).toBeVisible();
  expect(await sharedCopies(editor)).toEqual([]);
  await expect(liveStatus(page)).toHaveAccessibleName('Live', LIVE);

  // The link no longer opens it.
  await editor.goto(`/?trip=${trip.id}`);
  await expect(editor.getByRole('heading', { name: "This trip isn't shared with you" })).toBeVisible();
  refusedAsMeant(problems, new RegExp(`/api/trips/${trip.id}\\b`));
});

test('an edit made with no connection reaches the owner once it is back', async ({ page, baseURL, newPlannerContext }) => {
  const who = people();
  const trip = await shareTrip(page, baseURL!, newPlannerContext, who.owner, [[who.editor, 'editor']]);
  let network!: Awaited<ReturnType<typeof cuttable>>;
  const editor = await trip.join(who.editor, { before: async (context) => void (network = await cuttable(context)) });
  await expect(liveStatus(page)).toHaveAccessibleName(`Live, here now: ${who.editor.name}`, LIVE);

  await editor.context().setOffline(true);
  network.cut(true);
  await expect(liveStatus(editor)).toHaveAccessibleName(/^Offline/);
  await deleteRow(editor, NAME.souvenirs);
  await expect(liveStatus(editor)).toHaveAccessibleName('Offline, 1 waiting to be sent');
  await expect(editor.getByText('1 change is waiting to be sent.')).toBeVisible();
  // The owner doesn't have it, and no longer sees the editor here.
  await expect(liveStatus(page)).toHaveAccessibleName('Live', LIVE);
  await expect(eventRow(page, NAME.souvenirs)).toBeVisible();

  network.cut(false);
  await editor.context().setOffline(false);
  await expect(eventRow(page, NAME.souvenirs)).toHaveCount(0, LIVE);
  await expect(liveStatus(editor)).toHaveAccessibleName(`Live, here now: ${who.owner.name}`);
  await expect(editor.getByText('1 change is waiting to be sent.')).toHaveCount(0);
  await expect(liveStatus(page)).toHaveAccessibleName(`Live, here now: ${who.editor.name}`);
});

test('an edit still waiting when the page is reloaded is kept, and sent once when the connection is back', async ({ page, baseURL, newPlannerContext }) => {
  const who = people();
  const trip = await shareTrip(page, baseURL!, newPlannerContext, who.owner, [[who.editor, 'editor']]);
  let network!: Awaited<ReturnType<typeof cuttable>>;
  const editor = await trip.join(who.editor, { before: async (context) => void (network = await cuttable(context)) });

  network.cut(true);
  await expect(liveStatus(editor)).toHaveAccessibleName(/^Offline/);
  await deleteRow(editor, NAME.souvenirs);
  await expect(liveStatus(editor)).toHaveAccessibleName('Offline, 1 waiting to be sent');

  // Reloaded with the live connection still refused: the trip comes from the copy kept here,
  // with the change on it, still waiting.
  await editor.reload();
  await expect(tripButton(editor)).toBeVisible();
  await expect(liveStatus(editor)).toHaveAccessibleName('Offline, 1 waiting to be sent');
  await expect(eventRow(editor, NAME.souvenirs)).toHaveCount(0);
  await expect(editor.getByText('1 change is waiting to be sent.')).toBeVisible();
  await expect(eventRow(page, NAME.souvenirs)).toBeVisible();
  expect(network.sent().filter((m) => m.type === 'ops')).toEqual([]);

  network.cut(false);
  await editor.getByRole('button', { name: 'Try now' }).click();
  await expect(eventRow(page, NAME.souvenirs)).toHaveCount(0, LIVE);
  await expect(liveStatus(editor)).toHaveAccessibleName(`Live, here now: ${who.owner.name}`);
  await expect(editor.getByText('1 change is waiting to be sent.')).toHaveCount(0);
  // Sent once, and not again.
  await editor.waitForTimeout(1000);
  const batches = network.sent().filter((m) => m.type === 'ops');
  expect(batches).toHaveLength(1);
  expect(batches[0]!.ops).toContainEqual({ t: 'event.delete', id: EVENT.souvenirs.id });
  expect((await serverCopy(page.context(), baseURL!, trip.id)).events[EVENT.souvenirs.id]).toBeUndefined();
});

test('an edit made offline by someone who is made a viewer meanwhile is refused when it is sent, and taken back with a message', async ({ page, baseURL, newPlannerContext }) => {
  const who = people();
  const trip = await shareTrip(page, baseURL!, newPlannerContext, who.owner, [[who.editor, 'editor']]);
  let network!: Awaited<ReturnType<typeof cuttable>>;
  const editor = await trip.join(who.editor, { before: async (context) => void (network = await cuttable(context)) });

  network.cut(true);
  await expect(liveStatus(editor)).toHaveAccessibleName(/^Offline/);
  await deleteRow(editor, NAME.souvenirs);
  await fromTripMenu(page, 'Share…');
  await pick(page, panel(page, 'Share').getByRole('combobox', { name: `Role of ${who.editor.name}` }), 'Can view');

  network.cut(false);
  await editor.getByRole('button', { name: 'Try now' }).click();
  await expect(toast(editor, 'A change could not be saved: Viewers can’t change the trip.')).toBeVisible();
  await expect(eventRow(editor, NAME.souvenirs)).toBeVisible();
  await expect(liveStatus(editor)).toHaveAccessibleName(`Live, here now: ${who.owner.name}, view only`);
  await expect(editor.getByText('1 change is waiting to be sent.')).toHaveCount(0);
  await expect(eventRow(page, NAME.souvenirs)).toBeVisible();
  expect((await serverCopy(page.context(), baseURL!, trip.id)).events[EVENT.souvenirs.id]).toBeDefined();
});

test("undo on a shared trip takes back only the owner's own change: someone else's change to the same block stays, in both browsers", async ({ page, baseURL, newPlannerContext }) => {
  const who = people();
  const trip = await shareTrip(page, baseURL!, newPlannerContext, who.owner, [[who.editor, 'editor']]);
  const editor = await trip.join(who.editor);
  const notesOf = (fields: Locator) => fields.getByRole('textbox', { name: 'Notes', exact: true });
  const linkOf = (fields: Locator) => fields.getByRole('textbox', { name: 'Link', exact: true });

  // The owner writes the block's notes…
  const mine = await openSub(await openMenu(page, NAME.nijo), 'Notes');
  await notesOf(mine).fill('Bring cash for the gate.');
  // …the editor sees them, and adds a link to the same block.
  const theirs = await openSub(await openMenu(editor, NAME.nijo), 'Notes');
  await expect(notesOf(theirs)).toHaveValue('Bring cash for the gate.', LIVE);
  await linkOf(theirs).fill('https://castle.example/');
  await expect(linkOf(mine)).toHaveValue('https://castle.example/', LIVE);

  await undoButton(page).click();
  await expect(toast(page, /^Undid/)).toBeVisible();
  await expect(notesOf(mine)).toHaveValue('');
  await expect(linkOf(mine)).toHaveValue('https://castle.example/');
  await expect(notesOf(theirs)).toHaveValue('', LIVE);
  await expect(linkOf(theirs)).toHaveValue('https://castle.example/');
  expect((await serverCopy(page.context(), baseURL!, trip.id)).events[EVENT.nijo.id]).toMatchObject({ notes: '', url: 'https://castle.example/' });

  // Redo brings the notes back, the link still there.
  await page.locator('header').getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(notesOf(theirs)).toHaveValue('Bring cash for the gate.', LIVE);
  await expect(linkOf(theirs)).toHaveValue('https://castle.example/');
});

test('the owner deletes the trip: everyone on it is told, and it is gone from their trips', async ({ page, baseURL, newPlannerContext }) => {
  const who = people();
  const trip = await shareTrip(page, baseURL!, newPlannerContext, who.owner, [
    [who.editor, 'editor'],
    [who.viewer, 'viewer'],
  ]);
  const editor = await trip.join(who.editor);
  const viewer = await trip.join(who.viewer);
  await expect(liveStatus(page)).toHaveAccessibleName(`Live, here now: ${who.editor.name}, ${who.viewer.name}`, LIVE);

  await fromTripMenu(page, 'Delete this trip');
  await page.getByRole('dialog', { name: 'Delete this trip?' }).getByRole('button', { name: 'Delete trip' }).click();
  await expect(startScreen(page)).toBeVisible();
  // Said once: the server telling the owner's own page makes no second message.
  await expect(toast(page, `${TRIP_NAME} was deleted.`)).toBeVisible();
  await page.waitForTimeout(500);
  await expect(toast(page, `${TRIP_NAME} was deleted.`)).toHaveCount(1);
  await expect(page.getByText(/^No trips here yet\./)).toBeVisible();

  for (const other of [editor, viewer]) {
    await expect(toast(other, `${TRIP_NAME} was deleted by its owner.`)).toBeVisible(LIVE);
    await expect(startScreen(other)).toBeVisible();
    await expect(other).toHaveURL(/\/$/);
    await expect(other.getByText(/^No trips here yet\./)).toBeVisible();
    expect(await sharedCopies(other)).toEqual([]);
  }
  expect(await sharedCopies(page)).toEqual([]);
});

test("signing out takes the shared trips' copies from this browser and leaves its own trip", async ({ page, baseURL, newPlannerContext }) => {
  const who = people();
  const trip = await shareTrip(page, baseURL!, newPlannerContext, who.owner, [[who.editor, 'editor']]);
  const own = tripState();
  own.trip = { ...own.trip, id: 'tr-e2e-own', name: 'Lakes weekend' };
  const editor = await trip.join(who.editor, { seed: { trip: { version: 4, state: own } } });
  await expect.poll(() => sharedCopies(editor)).toEqual([`trip-planner:shared:${trip.id}`]);

  await editor.getByRole('button', { name: `Account: ${who.editor.name}` }).click();
  await editor.getByRole('menu', { name: `Account: ${who.editor.name}` }).getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(toast(editor, 'Signed out.')).toBeVisible();
  await expect(tripButton(editor, 'Lakes weekend')).toBeVisible();
  await expect(editor).toHaveURL(/\/$/);
  expect(await sharedCopies(editor)).toEqual([]);
  expect(await editor.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null')?.state?.trip?.name, TRIP_KEY)).toBe('Lakes weekend');
  await expect(liveStatus(page)).toHaveAccessibleName('Live', LIVE);

  // Still so after a reload: signed out, on the trip of this browser.
  await editor.reload();
  await expect(tripButton(editor, 'Lakes weekend')).toBeVisible();
  await expect(editor.locator('header').getByRole('button', { name: 'Sign in' })).toBeVisible();
  expect(await sharedCopies(editor)).toEqual([]);
});

test("an account the trip isn't shared with is told so, and gets in with \"Try again\" once invited", async ({ page, baseURL, newPlannerContext, problems }) => {
  const who = people();
  const trip = await shareTrip(page, baseURL!, newPlannerContext, who.owner);
  const context = await newPlannerContext({ prefs: { layout: 'plan' } });
  await signIn(context, baseURL!, who.stranger);
  const stranger = await context.newPage();
  await stranger.goto(`/?trip=${trip.id}`);
  await expect(stranger.getByRole('heading', { name: "This trip isn't shared with you" })).toBeVisible();
  await expect(stranger.getByText(`You are signed in as ${who.stranger.email}.`)).toBeVisible();
  await stranger.getByRole('button', { name: 'Try again' }).click();
  await expect(stranger.getByRole('heading', { name: "This trip isn't shared with you" })).toBeVisible();

  // They have signed in before, so the invite puts them on the trip at once.
  await fromTripMenu(page, 'Share…');
  const sheet = panel(page, 'Share');
  await sheet.getByRole('textbox', { name: 'Their email' }).fill(who.stranger.email);
  await pick(page, sheet.getByRole('combobox', { name: 'What they can do' }), 'Can view');
  await sheet.getByRole('button', { name: 'Invite', exact: true }).click();
  await expect(toast(page, `${who.stranger.name} is on the trip now.`)).toBeVisible();

  await stranger.getByRole('button', { name: 'Try again' }).click();
  await expect(tripButton(stranger)).toBeVisible();
  await expect(liveStatus(stranger)).toHaveAccessibleName(`Live, here now: ${who.owner.name}, view only`);
  await expect(sheet.getByRole('list', { name: 'People on this trip' }).getByRole('listitem').filter({ hasText: who.stranger.name }).getByRole('img', { name: 'Here now' })).toBeVisible(LIVE);
  refusedAsMeant(problems, new RegExp(`/api/trips/${trip.id}\\b`));
});

test('someone invited who is signed out opens the link, signs in there, and the trip opens', async ({ page, baseURL, newPlannerContext, problems }) => {
  const who = people();
  const trip = await shareTrip(page, baseURL!, newPlannerContext, who.owner, [[who.editor, 'editor']]);
  const context = await newPlannerContext({ prefs: { layout: 'plan' } });
  const editor = await context.newPage();
  await editor.goto(`/?trip=${trip.id}`);
  await expect(editor.getByRole('heading', { name: 'Sign in to open this trip' })).toBeVisible();
  await editor.getByLabel('Test email').fill(who.editor.email);
  await editor.getByLabel('Test name').fill(who.editor.name);
  await editor.getByRole('button', { name: 'Sign in for testing' }).click();
  await expect(tripButton(editor)).toBeVisible();
  await expect(liveStatus(editor)).toHaveAccessibleName(`Live, here now: ${who.owner.name}`);
  await expect(liveStatus(page)).toHaveAccessibleName(`Live, here now: ${who.editor.name}`, LIVE);
  await deleteRow(editor, NAME.souvenirs);
  await expect(eventRow(page, NAME.souvenirs)).toHaveCount(0, LIVE);
  refusedAsMeant(problems, new RegExp(`/api/trips/${trip.id}\\b`));
});

test('an editor leaves the trip: no message that they were taken off it, and the owner sees them go', async ({ page, baseURL, newPlannerContext }) => {
  const who = people();
  const trip = await shareTrip(page, baseURL!, newPlannerContext, who.owner, [[who.editor, 'editor']]);
  const editor = await trip.join(who.editor);
  await fromTripMenu(page, 'Share…');
  const onTrip = panel(page, 'Share').getByRole('list', { name: 'People on this trip' }).getByRole('listitem');
  await expect(onTrip).toHaveCount(2);

  await fromTripMenu(editor, 'Leave this trip');
  await editor.getByRole('dialog', { name: 'Leave this trip?' }).getByRole('button', { name: 'Leave trip' }).click();
  await expect(toast(editor, `You left ${TRIP_NAME}.`)).toBeVisible();
  await expect(startScreen(editor)).toBeVisible();
  await expect(editor.getByText(/^No trips here yet\./)).toBeVisible();
  // The server's word that they are off the trip came too; it needs no message of its own.
  await editor.waitForTimeout(500);
  await expect(toast(editor, /no longer on/)).toHaveCount(0);
  expect(await sharedCopies(editor)).toEqual([]);

  await expect(onTrip).toHaveCount(1, LIVE);
  await expect(liveStatus(page)).toHaveAccessibleName('Live');
});

test('two tabs of one person on one trip: edits show in both, and neither counts the other as someone here', async ({ page, baseURL, newPlannerContext }) => {
  const who = people();
  const trip = await shareTrip(page, baseURL!, newPlannerContext, who.owner, [[who.editor, 'editor']]);
  const editor = await trip.join(who.editor);
  const second = await editor.context().newPage();
  await openLive(second, trip.id);
  await expect(liveStatus(second)).toHaveAccessibleName(`Live, here now: ${who.owner.name}`);
  await expect(liveStatus(editor)).toHaveAccessibleName(`Live, here now: ${who.owner.name}`);

  await deleteRow(second, NAME.souvenirs);
  await expect(eventRow(editor, NAME.souvenirs)).toHaveCount(0, LIVE);
  await expect(eventRow(page, NAME.souvenirs)).toHaveCount(0, LIVE);
  await deleteRow(editor, NAME.pontocho);
  await expect(eventRow(second, NAME.pontocho)).toHaveCount(0, LIVE);

  // One tab closing leaves the person here in the other.
  await second.close();
  await page.waitForTimeout(500);
  await expect(liveStatus(page)).toHaveAccessibleName(`Live, here now: ${who.editor.name}`);
});

// Signing out in one tab signs the other tabs of the browser out too (account.ts), so none
// of them writes a shared trip's copy back.
test('signing out in one tab leaves no copy of the shared trip behind in another', async ({ page, baseURL, newPlannerContext }) => {
  const who = people();
  const trip = await shareTrip(page, baseURL!, newPlannerContext, who.owner, [[who.editor, 'editor']]);
  const editor = await trip.join(who.editor);
  const second = await editor.context().newPage();
  await openLive(second, trip.id);
  await expect.poll(() => sharedCopies(editor)).toEqual([`trip-planner:shared:${trip.id}`]);

  await editor.getByRole('button', { name: `Account: ${who.editor.name}` }).click();
  await editor.getByRole('menu', { name: `Account: ${who.editor.name}` }).getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(toast(editor, 'Signed out.')).toBeVisible();
  // The other tab signs out with it: the shared trip closes there too.
  await expect(second.getByRole('heading', { name: 'Plan a trip' })).toBeVisible(LIVE);
  expect(await sharedCopies(second)).toEqual([]);

  // Reloaded, it has no copy of the trip to open from.
  await second.reload();
  await expect(second.getByRole('heading', { name: 'Plan a trip' })).toBeVisible();
  expect(await sharedCopies(second)).toEqual([]);
});
