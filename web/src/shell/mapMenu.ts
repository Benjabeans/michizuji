/**
 * What the map's right-click menu holds, worked out from the trip and from what was
 * right-clicked. Nothing here draws or changes anything: MapMenu.tsx draws the rows, and
 * MapPane.tsx does what a chosen row says.
 *
 * Every row is a shorter way to something a menu or the plan already does. A right-click is
 * not something a finger or the keyboard can make on the bare map, so nothing lives only here.
 * On a shared trip that may only be looked at (`readOnly`), only the rows that change nothing
 * are offered: opening, looking, fitting, copying, and the links out.
 */
import { buildDay, datesInRange, ownerKey, TRAVEL_MIN_KM } from '@shared';
import type { DateStr, HopOwner, Id, Place, TripState } from '@shared';
import { googleMapsUrl } from '../map/geometry.ts';
import type { MapMenuSpot, MapStop } from '../map/types.ts';
import { webUrl } from '../panels/event/parse.ts';
import { coordsText } from '../places/search.ts';
import { longDay } from '../plan/format.ts';
import { ownerOf } from '../routes/lines.ts';

/** What a chosen row does. MapPane carries it out. */
export type MenuAction =
  // On the bare map.
  | { do: 'addPlace'; lat: number; lng: number }
  | { do: 'addToDay'; lat: number; lng: number; date: DateStr }
  | { do: 'putHere'; placeId: Id; lat: number; lng: number }
  | { do: 'cancelPin' }
  | { do: 'searchNear'; lat: number; lng: number }
  | { do: 'fit' }
  | { do: 'copy'; text: string }
  // On the pin of a place with no event.
  | { do: 'schedule'; placeId: Id; date: DateStr }
  | { do: 'openPlace'; placeId: Id }
  | { do: 'movePin'; placeId: Id }
  | { do: 'deletePlace'; placeId: Id }
  // On an event's pin.
  | { do: 'openEvent'; id: Id }
  | { do: 'moveToDay'; id: Id; date: DateStr }
  | { do: 'addBackup'; id: Id }
  | { do: 'duplicate'; id: Id }
  | { do: 'useBackup'; id: Id }
  | { do: 'freeBackup'; id: Id }
  | { do: 'deleteEvent'; id: Id }
  // On a stay's pin.
  | { do: 'openStay'; id: Id }
  // On a stretch's line, and from the pin of the stop it arrives at.
  | { do: 'transport'; owner: HopOwner; date: DateStr }
  | { do: 'keepRoute'; stretch: string }
  | { do: 'clearTransport'; owner: HopOwner }
  | { do: 'fitRoute'; stretch: string };

export type MenuRow =
  | { kind: 'item'; key: string; label: string; action: MenuAction; danger?: boolean; note?: string }
  /** Goes to another page, in a new tab. */
  | { kind: 'link'; key: string; label: string; href: string }
  /** Steps into another list: the days to choose from, or one of the stops a pin stands for. */
  | { kind: 'more'; key: string; label: string; note?: string; menu: MenuModel }
  | { kind: 'rule' };

export interface MenuModel {
  /** What the menu is about: a name, or the spot's coordinates. */
  title: string;
  /** A second line under it. '' for none. */
  detail: string;
  /** Text the heading copies when pressed (the coordinates of a spot on the bare map). */
  copy?: string;
  rows: MenuRow[];
}

export interface MenuContext {
  state: TripState;
  /** The day the plan is on, and whether the map shows that day alone or the whole trip. */
  day: DateStr | null;
  scope: 'day' | 'trip';
  /** The pins as they are on the map: their names and second lines are the menu's headings. */
  stops: readonly MapStop[];
  /** The place waiting for a click on the map to say where it is. */
  pinFor: Id | null;
  /** The place the open menu is about: a place's own, or its event's or its stay's. */
  openPlace: Id | null;
  /** The stretches (by `ownerKey`) that nothing is saved for and a way has been found for. */
  found: ReadonlySet<string>;
  /** The trip may only be looked at: nothing that changes it is offered. */
  readOnly?: boolean;
}

const UNNAMED = 'Untitled place';
const rule: MenuRow = { kind: 'rule' };

/** A name as it goes inside a row's words: long ones are cut so the row stays one line. */
function inWords(name: string): string {
  const s = name.trim();
  return s.length > 28 ? `${s.slice(0, 27).trimEnd()}…` : s;
}

const putLabel = (place: Place): string => (place.name.trim() ? `Put "${inWords(place.name)}" here` : 'Put this place here');

/** The day the map is showing alone, if it is showing one. */
const dayShown = (ctx: MenuContext): DateStr | null => (ctx.scope === 'day' ? ctx.day : null);

/** A row for each day of the trip, in order, numbered as the plan numbers them. `skip` is left out. */
function dayRows(ctx: MenuContext, key: string, skip: DateStr | null, action: (date: DateStr) => MenuAction): MenuRow[] {
  const { trip, days } = ctx.state;
  return datesInRange(trip.startDate, trip.endDate).flatMap((date, i): MenuRow[] =>
    date === skip ? [] : [{ kind: 'item', key: `${key}:${date}`, label: `Day ${i + 1} · ${longDay(date)}`, note: days[date]?.label ?? '', action: action(date) }],
  );
}

/**
 * "Add to <the day showing>", and the other days a step further in. With no one day showing
 * (the whole trip is), every day is a step in.
 */
function addToDayRows(ctx: MenuContext, key: string, heading: Pick<MenuModel, 'title' | 'detail'>, action: (date: DateStr) => MenuAction): MenuRow[] {
  const shown = dayShown(ctx);
  const others = dayRows(ctx, key, shown, action);
  const rows: MenuRow[] = [];
  if (shown) rows.push({ kind: 'item', key: `${key}:shown`, label: `Add to ${longDay(shown)}`, action: action(shown) });
  if (others.length > 0) rows.push({ kind: 'more', key: `${key}:days`, label: shown ? 'Add to another day' : 'Add to a day', menu: { ...heading, rows: others } });
  return rows;
}

const mapsRow = (key: string, at: { lat: number; lng: number }): MenuRow => ({ kind: 'link', key: `${key}:maps`, label: 'Open in Google Maps', href: googleMapsUrl(at.lat, at.lng) });

/** While a place waits to be put on the map, a right-click anywhere can only put it there or give up. */
function pinningMenu(place: Place, spot: MapMenuSpot): MenuModel {
  return {
    title: place.name.trim() || UNNAMED,
    detail: 'Not on the map yet',
    rows: [
      { kind: 'item', key: 'put', label: putLabel(place), action: { do: 'putHere', placeId: place.id, lat: spot.lat, lng: spot.lng } },
      { kind: 'item', key: 'cancel', label: 'Cancel', action: { do: 'cancelPin' } },
    ],
  };
}

function bareMenu(ctx: MenuContext, at: { lat: number; lng: number }): MenuModel {
  const text = coordsText(at.lat, at.lng);
  const heading = { title: text, detail: '' };
  const open = ctx.openPlace ? ctx.state.places[ctx.openPlace] : undefined;
  const rows: MenuRow[] = [];
  if (!ctx.readOnly) {
    rows.push(
      { kind: 'item', key: 'add', label: 'Add place here', action: { do: 'addPlace', ...at } },
      ...addToDayRows(ctx, 'add', heading, (date) => ({ do: 'addToDay', ...at, date })),
    );
    // The place whose menu is open has no spot on the map yet: this can be it.
    if (open && (open.lat === null || open.lng === null)) rows.push({ kind: 'item', key: 'put', label: putLabel(open), action: { do: 'putHere', placeId: open.id, ...at } });
    rows.push(rule);
  }
  rows.push(
    { kind: 'item', key: 'near', label: 'Search near here', action: { do: 'searchNear', ...at } },
    { kind: 'item', key: 'fit', label: dayShown(ctx) ? 'Fit the day on the map' : 'Fit the trip on the map', action: { do: 'fit' } },
    mapsRow('here', at),
  );
  return { ...heading, copy: text, rows };
}

/** The pin of a place nothing is planned at. */
function placeMenu(ctx: MenuContext, stop: MapStop, place: Place): MenuModel {
  const { events, stays } = ctx.state;
  const heading = { title: place.name.trim() || UNNAMED, detail: stop.detail ?? '' };
  const used = Object.values(events).some((e) => e.placeId === place.id) || Object.values(stays).some((s) => s.placeId === place.id);
  const open: MenuRow = { kind: 'item', key: 'open', label: 'Open place', action: { do: 'openPlace', placeId: place.id } };
  if (ctx.readOnly) return { ...heading, rows: [open, rule, mapsRow('place', stop)] };
  const rows: MenuRow[] = [
    ...addToDayRows(ctx, 'add', heading, (date) => ({ do: 'schedule', placeId: place.id, date })),
    open,
    { kind: 'item', key: 'move', label: 'Move pin', action: { do: 'movePin', placeId: place.id } },
    rule,
    mapsRow('place', stop),
  ];
  // A place something uses is deleted from its own menu, which says what would lose it.
  if (!used) rows.push(rule, { kind: 'item', key: 'delete', label: 'Delete place', danger: true, action: { do: 'deletePlace', placeId: place.id } });
  return { ...heading, rows };
}

function stayMenu(ctx: MenuContext, stop: MapStop, id: Id): MenuModel | null {
  const stay = ctx.state.stays[id];
  if (!stay) return null;
  const link = webUrl(stay.url);
  const rows: MenuRow[] = [{ kind: 'item', key: 'open', label: 'Open stay', action: { do: 'openStay', id } }];
  if (link) rows.push({ kind: 'link', key: 'link', label: "Open the stay's link", href: link });
  if (!ctx.readOnly && stay.placeId && ctx.state.places[stay.placeId]) rows.push({ kind: 'item', key: 'move', label: 'Move pin', action: { do: 'movePin', placeId: stay.placeId } });
  rows.push(rule, mapsRow('stay', stop));
  return { title: stay.name.trim() || 'Stay', detail: stop.detail ?? '', rows };
}

function eventMenu(ctx: MenuContext, stop: MapStop, id: Id): MenuModel | null {
  const ev = ctx.state.events[id];
  if (!ev) return null;
  const heading = { title: stop.title.trim() || UNNAMED, detail: stop.detail ?? '' };
  const backup = ev.backupOf !== null && ctx.state.events[ev.backupOf] !== undefined;
  // The way to this stop belongs to this stop. It is offered where the plan has a row for it:
  // not for a step of a few metres from the stop before, unless transport is saved for it.
  const arriving = backup ? undefined : buildDay(ctx.state, ev.date).hops.find((h) => h.owner.kind === 'event' && h.owner.id === id);
  const hop = arriving && (arriving.transport || arriving.km >= TRAVEL_MIN_KM) ? arriving : undefined;
  const rows: MenuRow[] = [{ kind: 'item', key: 'open', label: 'Open event', action: { do: 'openEvent', id } }];
  if (hop) rows.push({ kind: 'item', key: 'transport', label: 'Transport to here', action: { do: 'transport', owner: hop.owner, date: ev.date } });
  if (ctx.readOnly) return { ...heading, rows: [...rows, rule, mapsRow('event', stop)] };
  if (backup) {
    rows.push(
      { kind: 'item', key: 'use', label: 'Use this instead', action: { do: 'useBackup', id } },
      { kind: 'item', key: 'free', label: 'Make it its own event', action: { do: 'freeBackup', id } },
    );
  } else {
    const days = dayRows(ctx, 'move', ev.date, (date) => ({ do: 'moveToDay', id, date }));
    if (days.length > 0) rows.push({ kind: 'more', key: 'move', label: 'Move to another day', menu: { ...heading, rows: days } });
  }
  rows.push(
    { kind: 'item', key: 'backup', label: 'Add a backup', action: { do: 'addBackup', id } },
    { kind: 'item', key: 'copy', label: 'Duplicate', action: { do: 'duplicate', id } },
    rule,
    mapsRow('event', stop),
    rule,
    { kind: 'item', key: 'delete', label: 'Take off the plan', danger: true, action: { do: 'deleteEvent', id } },
  );
  return { ...heading, rows };
}

function pinMenu(ctx: MenuContext, id: string): MenuModel | null {
  const stop = ctx.stops.find((s) => s.id === id);
  if (!stop) return null;
  if (id.startsWith('stay:')) return stayMenu(ctx, stop, id.slice(5));
  if (id.startsWith('place:')) {
    const place = ctx.state.places[id.slice(6)];
    return place ? placeMenu(ctx, stop, place) : null;
  }
  // Anything else is an event's pin. (The pin of a search result being looked at is none of
  // these, and has no menu: it is gone as soon as the pointer leaves the list of results.)
  return eventMenu(ctx, stop, id);
}

function routeMenu(ctx: MenuContext, stretch: string): MenuModel | null {
  const owner = ownerOf(stretch);
  const date = owner?.kind === 'day' ? owner.date : owner ? ctx.state.events[owner.id]?.date : undefined;
  if (!owner || !date) return null;
  const hop = buildDay(ctx.state, date).hops.find((h) => ownerKey(h.owner) === stretch);
  if (!hop) return null;
  const rows: MenuRow[] = [{ kind: 'item', key: 'open', label: 'Open transport', action: { do: 'transport', owner, date } }];
  if (hop.transport && !ctx.readOnly) rows.push({ kind: 'item', key: 'clear', label: 'Remove transport', action: { do: 'clearTransport', owner } });
  else if (!hop.transport && !ctx.readOnly && ctx.found.has(stretch)) rows.push({ kind: 'item', key: 'keep', label: 'Keep this route', action: { do: 'keepRoute', stretch } });
  rows.push(rule, { kind: 'item', key: 'fit', label: 'Fit route on the map', action: { do: 'fitRoute', stretch } });
  return { title: `To ${hop.toName.trim() || UNNAMED}`, detail: `From ${hop.fromName.trim() || UNNAMED}`, rows };
}

/**
 * The menu for a right-click on `spot`. Null when there is nothing to offer (what was pointed
 * at is no longer in the trip).
 */
export function mapMenu(ctx: MenuContext, spot: MapMenuSpot): MenuModel | null {
  const pinning = ctx.pinFor && !ctx.readOnly ? ctx.state.places[ctx.pinFor] : undefined;
  if (pinning) return pinningMenu(pinning, spot);
  if (spot.kind === 'map') return bareMenu(ctx, { lat: spot.lat, lng: spot.lng });
  if (spot.kind === 'route') return routeMenu(ctx, spot.stretch);
  const menus = spot.ids.flatMap((id): [string, MenuModel][] => {
    const menu = pinMenu(ctx, id);
    return menu ? [[id, menu]] : [];
  });
  if (menus.length === 0) return null;
  if (menus.length === 1) return menus[0]![1];
  // A pin that stands for several: which of them, first.
  return {
    title: `${menus.length} pins here`,
    detail: '',
    rows: menus.map(([id, menu]): MenuRow => ({ kind: 'more', key: `pin:${id}`, label: menu.title, note: menu.detail, menu })),
  };
}
