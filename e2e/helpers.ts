/**
 * Finding things in the planner, and the gestures the tests repeat. Roles and accessible names
 * first; where the app offers neither (the order of rows, the parts of a block), the markup the
 * app already relies on (`data-drop-*`, `.cal-block`, `.cal-title`).
 */
import type { Locator, Page } from '@playwright/test';
import type { TripState } from '@shared';
import { expect, TRIP_KEY } from './test.ts';
import { TRIP_NAME } from './fixture.ts';

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Opens the app on the seeded trip and waits for the planner. */
export async function openPlanner(page: Page, name = TRIP_NAME): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('button', { name: `Trip: ${name}` })).toBeVisible();
}

/** "Mon, Apr 7" for '2025-04-07', as the day headers write it. */
export function dayName(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  const weekday = d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
  const month = d.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
  return `${weekday}, ${month} ${d.getUTCDate()}`;
}

/**
 * A day's header button. Its name is "Mon, Apr 7, <label>, <n> planned"; the trailing comma in
 * the pattern keeps it apart from the "Jump to a day" button, which is named "Mon, Apr 7".
 */
export function dayHeader(page: Page, date: string): Locator {
  return page.getByRole('button', { name: new RegExp(`^${escape(dayName(date))},`) });
}

/** The drop zone around a day's header (the header button plus its edit button). */
export function dayDrop(page: Page, date: string): Locator {
  return page.locator(`[data-drop-day="${date}"]`);
}

/**
 * A day's column of events: a group named by its day ("Mon, Apr 7"). It resolves afresh on every
 * use, so it keeps up when the plan pages or fits fewer days.
 */
export function dayColumn(page: Page, date: string): Locator {
  return page.getByRole('group', { name: dayName(date), exact: true }).and(page.locator('[data-drop-column]'));
}

/**
 * Pages the plan ("Earlier days", "Later days") until a day's column is on screen, and returns
 * the column. The plan shows as many days as fit (three at 1280 wide beside the Plan layout's
 * menu column); paging also moves the day in focus, as a person paging would.
 */
export async function showDay(page: Page, date: string): Promise<Locator> {
  const column = dayColumn(page, date);
  const first = page.locator('[data-drop-day]').first();
  for (let i = 0; i < 31 && !(await column.isVisible()); i++) {
    const shown = (await first.getAttribute('data-drop-day'))!;
    await page.getByRole('button', { name: shown > date ? 'Earlier days' : 'Later days' }).click();
    await expect(first).not.toHaveAttribute('data-drop-day', shown);
  }
  await expect(column).toBeVisible();
  return column;
}

/** The plan's scroller, which a drag near its top or bottom also scrolls: the list, or the timeline. */
export function planScroller(page: Page): Locator {
  return page.locator('[data-drag-scroll]');
}

/**
 * The stretch of the screen where the plan shows clear of what stays pinned at its top
 * (`[data-pinned]`: the day headings and, on the timeline, the "Any time" row), and where a
 * drag holds the plan still. plan/drag.ts scrolls up while the pointer is within 56px of the
 * scroller's top or within 56px under the pinned rows, and down within 56px of its bottom.
 * `pinned` is where the pinned rows end.
 */
export async function calmBand(page: Page): Promise<{ pinned: number; top: number; bottom: number }> {
  return planScroller(page).evaluate((s) => {
    const box = s.getBoundingClientRect();
    const pinned = Math.max(box.top, ...[...s.querySelectorAll('[data-pinned]')].map((el) => el.getBoundingClientRect().bottom));
    return { pinned, top: pinned + 60, bottom: box.bottom - 60 };
  });
}

/** Scrolls the plan so that what is now `y` px down the screen is halfway down the plan under its pinned rows, or as near as the plan scrolls. */
export async function bringToMiddle(page: Page, y: number): Promise<void> {
  await planScroller(page).evaluate((s, at) => {
    const box = s.getBoundingClientRect();
    const pinned = Math.max(box.top, ...[...s.querySelectorAll('[data-pinned]')].map((el) => el.getBoundingClientRect().bottom));
    s.scrollTop += at - (pinned + box.bottom) / 2;
  }, y);
}

/** Scrolls the timeline so that a time of day is halfway down the grid in view, under the pinned rows, at whatever scale it is zoomed to. */
export async function scrollToTime(page: Page, minutes: number): Promise<void> {
  const col = page.locator('.tg-col[data-drop-time]').first();
  const box = (await col.boundingBox())!;
  const px = Number((await col.getAttribute('data-px')) ?? 1);
  await bringToMiddle(page, box.y + (minutes - Number(await col.getAttribute('data-from'))) * px);
}

/** A part of the day inside a column ("Morning", "Any time"). */
export function part(column: Locator, name: string): Locator {
  return column.getByRole('region', { name, exact: true });
}

/**
 * The titles of the event rows in a column or part, in the order shown. A title reads as the
 * block's name, then its place's name in local script ("Nijo Castle 二条城"; see TITLE).
 */
export function rowTitles(scope: Locator): Locator {
  return scope.locator('.cal-block .cal-title');
}

/**
 * An event row, by the block's name. Its accessible name starts with it, then what is under the
 * title ("Nijo Castle, Activity, at 14:00, stop 2"). Narrowed to rows (`data-event-id`), since a
 * tray chip for a place can carry the same name.
 */
export function eventRow(scope: Page | Locator, title: string): Locator {
  return scope.getByRole('button', { name: new RegExp(`^${escape(title)}(,|$)`) }).and(scope.locator('[data-event-id]'));
}

/** A backup's row: "<title>, <category>, backup for <main>, …". */
export function backupRow(scope: Page | Locator, title: string): Locator {
  return scope.getByRole('button', { name: new RegExp(`^${escape(title)},(.*,)? backup for `) }).and(scope.locator('[data-event-id]'));
}

/** A block's row by its id, for the rare row whose name is not enough (two blocks at one place). */
export function rowOf(scope: Page | Locator, id: string): Locator {
  return scope.locator(`.cal-block[data-event-id="${id}"]`);
}

/**
 * The block of transport on a stretch, by where it goes: "Transport to Gion: …" when something
 * is saved for it, "Transport to Gion, suggested: …" for the way found without being asked.
 */
export function transportRow(scope: Page | Locator, to: string): Locator {
  return scope.getByRole('button', { name: new RegExp(`^Transport to ${escape(to)}[:,]`) });
}

/**
 * The slim row of a stretch with nothing saved and no way found to show: "2.1 km to Nishiki
 * Market", with what became of the lookup after a comma when there was one.
 */
export function bareRow(scope: Page | Locator, to: string): Locator {
  return scope.getByRole('button', { name: new RegExp(`^\\d[\\d.]* k?m to ${escape(to)}(,|$)`) });
}

/** The open panel of a kind ("Event", "Place", "Stay", "Day", "Settings"). Named "<Kind> <title>". */
export function panel(page: Page, kind: string): Locator {
  return page.getByRole('region', { name: new RegExp(`^${kind} `) });
}

/** Opens a block's menu from its row (by the block's name) and waits for the menu to be about it. */
export async function openMenu(page: Page, name: string, scope: Page | Locator = page): Promise<Locator> {
  await eventRow(scope, name).click();
  const sheet = panel(page, 'Event');
  await expect(sheet).toHaveAccessibleName(`Event ${name}`);
  return sheet;
}

/**
 * The face of a sub-block in the event menu ("When", "Where", "Booking", "Cost", "Backup",
 * "Notes"): a button whose name starts with its label ("Cost, nothing set" when empty) and that
 * controls the fields under it.
 */
export function subFace(sheet: Locator, label: string): Locator {
  return sheet.getByRole('button', { name: new RegExp(`^${escape(label)}`, 'i') }).and(sheet.locator('[aria-controls]'));
}

/** The fields of a sub-block: a group named by its label. Hidden, and so not found, while shut. */
export function subFields(sheet: Locator, label: string): Locator {
  return sheet.getByRole('group', { name: label, exact: true });
}

/**
 * Opens a sub-block of the event menu unless it is open already (which ones are open is
 * remembered from one menu to the next), and returns its fields.
 */
export async function openSub(sheet: Locator, label: string): Promise<Locator> {
  const face = subFace(sheet, label);
  await expect(face).toBeVisible();
  if ((await face.getAttribute('aria-expanded')) !== 'true') await face.click();
  await expect(face).toHaveAttribute('aria-expanded', 'true');
  const fields = subFields(sheet, label);
  await expect(fields).toBeVisible();
  return fields;
}

/**
 * Starts a block at the foot of a day with one of its buttons ("Add Meal", "Add with no
 * category"), and returns the box it opens, which has the focus.
 */
export async function startAdding(column: Locator, button = 'Add with no category'): Promise<Locator> {
  await column.getByRole('group', { name: 'Add to this day' }).getByRole('button', { name: button, exact: true }).click();
  const box = column.getByRole('combobox', { name: 'Add to this day' });
  await expect(box).toBeFocused();
  return box;
}

/** A place the stubbed map search finds. */
export interface MapHit {
  name: string;
  /** Its name in local script, from the same search asked in the local language. */
  local?: string;
  lat: number;
  lng: number;
}

/**
 * Answers the map search (Photon) from the test: `find` says what each query finds (nothing by
 * default). Returns the requests, as they are made. The add box and the menu's Place field ask
 * it a moment after two characters are typed.
 *
 * Photon's reverse endpoint (`/reverse`, asked what is at a point, for a place added on the map
 * with no name) is answered by `at`: the named things there, as shops (nothing by default).
 */
export async function stubMapSearch(page: Page, find: (q: string) => MapHit[] = () => [], at: (point: { lat: number; lng: number }) => MapHit[] = () => []): Promise<URL[]> {
  const asked: URL[] = [];
  await page.route('https://photon.komoot.io/**', async (route) => {
    const url = new URL(route.request().url());
    asked.push(url);
    const inLocal = url.searchParams.get('lang') === 'default';
    const reverse = url.pathname === '/reverse';
    const hits = reverse ? at({ lat: Number(url.searchParams.get('lat')), lng: Number(url.searchParams.get('lon')) }) : find(url.searchParams.get('q') ?? '');
    const features = hits.map((hit, i) => ({
      type: 'Feature',
      properties: {
        osm_type: 'N',
        osm_id: 9000 + i,
        // What a reverse lookup takes for a place: a shop or the like, not a road or an area.
        ...(reverse ? { osm_key: 'amenity', osm_value: 'cafe', type: 'house' } : { osm_key: 'tourism', osm_value: 'attraction' }),
        name: inLocal ? (hit.local ?? hit.name) : hit.name,
        city: 'Kyoto',
        country: 'Japan',
        countrycode: 'JP',
      },
      geometry: { type: 'Point', coordinates: [hit.lng, hit.lat] },
    }));
    return route.fulfill({ json: { type: 'FeatureCollection', features } });
  });
  return asked;
}

/** Picks an option in one of the app's own selects (a combobox with a listbox). */
export async function choose(page: Page, combobox: Locator, option: string): Promise<void> {
  await combobox.click();
  await page.getByRole('listbox').getByRole('option', { name: option, exact: true }).click();
  // The button holds every option's label, only the chosen one shown (the others are hidden).
  await expect(combobox).toHaveText(option, { useInnerText: true });
}

/** A toast message. */
export function toast(page: Page, text: string | RegExp): Locator {
  return page.getByRole('status').filter({ hasText: text });
}

/** A pin on the map, by its accessible name ("Stop 2: Nijo Castle"). */
export function pin(page: Page, name: string | RegExp): Locator {
  return page.locator('.trip-map').getByRole('button', { name, exact: typeof name === 'string' });
}

/** All pins on the map. */
export function pins(page: Page): Locator {
  return page.locator('.trip-map .trip-map__pin');
}

/** The trip as the app last saved it to localStorage (saving trails edits by about 400 ms). */
export async function savedTrip(page: Page): Promise<TripState | null> {
  const raw = await page.evaluate((key) => localStorage.getItem(key), TRIP_KEY);
  return raw ? (JSON.parse(raw) as { state: TripState }).state : null;
}

type Point = { x: number; y: number };
type Aim = Locator | (() => Promise<Point>);

async function centre(target: Locator, where: 'centre' | 'top' | 'bottom'): Promise<Point> {
  const box = await target.boundingBox();
  if (!box) throw new Error('Drag target has no box');
  const y = where === 'top' ? box.y + 4 : where === 'bottom' ? box.y + box.height - 4 : box.y + box.height / 2;
  return { x: box.x + box.width / 2, y };
}

/**
 * Drags with the mouse the way the app expects (plan/drag.ts): press on the source, move past
 * the 6px threshold, wait for the drag to begin (the lists re-lay out to show empty parts as
 * targets), then aim at the target as it is laid out now and release after several steps.
 */
export async function drag(page: Page, source: Locator, target: Aim, where: 'centre' | 'top' | 'bottom' = 'centre'): Promise<void> {
  await source.scrollIntoViewIfNeeded();
  const from = await centre(source, 'centre');
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 3, from.y + 3);
  await page.mouse.move(from.x + 12, from.y + 12, { steps: 3 });
  await expect(page.locator('html')).toHaveClass(/\bis-dragging\b/);
  const to = typeof target === 'function' ? await target() : await centre(target, where);
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.move(to.x, to.y + 1);
  await page.mouse.up();
  await expect(page.locator('html')).not.toHaveClass(/\bis-dragging\b/);
}

/**
 * A point on the bare map: on the canvas, clear of pins, controls and anything floating over it,
 * and off the trip's routes where those can be pressed (the map's cursor stays an arrow there).
 */
export async function bareMapPoint(page: Page): Promise<Point> {
  const canvas = mapCanvas(page);
  await expect(canvas).toBeVisible();
  const point = await canvas.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const onRoute = (x: number, y: number) => {
      el.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y, bubbles: true }));
      return el.style.cursor === 'pointer';
    };
    try {
      for (let fy = 0.45; fy < 0.9; fy += 0.05) {
        for (let fx = 0.2; fx < 0.8; fx += 0.05) {
          const x = box.left + box.width * fx;
          const y = box.top + box.height * fy;
          // Keep a margin around the point clear too, so a pin's or a route's edge can't catch the click.
          const clear = [
            [0, 0],
            [-16, 0],
            [16, 0],
            [0, -16],
            [0, 16],
          ].every(([dx, dy]) => document.elementFromPoint(x + dx!, y + dy!) === el && !onRoute(x + dx!, y + dy!));
          if (clear) return { x, y };
        }
      }
      return null;
    } finally {
      el.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
    }
  });
  if (!point) throw new Error('No bare spot on the map');
  return point;
}

/** The map's own canvas (the trip's routes are drawn on another, over it). */
export function mapCanvas(page: Page): Locator {
  return page.locator('.trip-map canvas.maplibregl-canvas');
}

/**
 * A spot on a route drawn on the map that can be pressed: where the map's cursor turns to a
 * pointer as the mouse comes onto it. There is no way to ask the map where a line runs, so this
 * looks for one: every 7 px over the box around `near` (pins, with 28 px around them), or over
 * the whole map, it moves a stand-in mouse over the canvas, and it takes the spot nearest the
 * middle of the box. It then moves the real mouse there and checks the cursor, so the route is
 * pointed at as a person would point at it. Spots under a pin or anything over the map are left out.
 */
export async function routeSpot(page: Page, near: Locator[] = []): Promise<Point> {
  const canvas = mapCanvas(page);
  await expect(canvas).toBeVisible();
  const map = (await canvas.boundingBox())!;
  let frame = { x0: map.x, y0: map.y, x1: map.x + map.width, y1: map.y + map.height };
  if (near.length > 0) {
    const boxes = await Promise.all(near.map(async (pin) => (await pin.boundingBox())!));
    frame = {
      x0: Math.max(frame.x0, Math.min(...boxes.map((b) => b.x)) - 28),
      y0: Math.max(frame.y0, Math.min(...boxes.map((b) => b.y)) - 28),
      x1: Math.min(frame.x1, Math.max(...boxes.map((b) => b.x + b.width)) + 28),
      y1: Math.min(frame.y1, Math.max(...boxes.map((b) => b.y + b.height)) + 28),
    };
  }
  const spot = await canvas.evaluate((el, f) => {
    const hits: { x: number; y: number }[] = [];
    for (let y = f.y0 + 3.5; y < f.y1; y += 7) {
      for (let x = f.x0 + 3.5; x < f.x1; x += 7) {
        if (document.elementFromPoint(x, y) !== el) continue;
        el.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y, bubbles: true }));
        if (el.style.cursor === 'pointer') hits.push({ x, y });
      }
    }
    // Let go, as a mouse leaving the map does, so the real mouse finds it as it was.
    el.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
    const cx = (f.x0 + f.x1) / 2;
    const cy = (f.y0 + f.y1) / 2;
    hits.sort((a, b) => Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy));
    return hits[0] ?? null;
  }, frame);
  if (!spot) throw new Error('No route to press on the map there');
  await page.mouse.move(spot.x, spot.y);
  await expect(canvas).toHaveCSS('cursor', 'pointer');
  return spot;
}

/**
 * Where a spot on the earth is on the map, worked out from two pins whose spots are known (the
 * map is never turned or tilted, so two are enough). For places the map has no pin for, such as
 * a station on a route.
 */
export async function mapPoint(a: [Locator, { lat: number | null; lng: number | null }], b: [Locator, { lat: number | null; lng: number | null }]): Promise<(at: { lat: number; lng: number }) => Point> {
  const merc = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  const [pa, pb] = [(await a[0].boundingBox())!, (await b[0].boundingBox())!];
  const ca = { x: pa.x + pa.width / 2, y: pa.y + pa.height / 2 };
  const cb = { x: pb.x + pb.width / 2, y: pb.y + pb.height / 2 };
  const [la, lb] = [a[1], b[1]] as [{ lat: number; lng: number }, { lat: number; lng: number }];
  const sx = (cb.x - ca.x) / (lb.lng - la.lng);
  const sy = (cb.y - ca.y) / (merc(lb.lat) - merc(la.lat));
  return (at) => ({ x: ca.x + (at.lng - la.lng) * sx, y: ca.y + (merc(at.lat) - merc(la.lat)) * sy });
}
