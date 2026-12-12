import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { boundsOf, buildDay, candidatePlaces, datesInRange, distanceKm, formatTime, nameOf, ownerKey } from '@shared';
import type { DateStr, DayStay, Place, TripState } from '@shared';
import { copyText } from '../lib/clipboard.ts';
import { useWidth } from '../lib/useSize.ts';
import { boundsOfLines } from '../map/geometry.ts';
import { TripMap } from '../map/TripMap.tsx';
import type { MapLine, MapMenuAsk, MapStop } from '../map/types.ts';
import { dragStart, placeChip } from '../plan/drag.ts';
import { shortDay } from '../plan/format.ts';
import { STAY_PAINT } from '../plan/StayBands.tsx';
import { openStretch } from '../plan/TransportRow.tsx';
import { PlaceSearchBox } from '../places/PlaceSearchBox.tsx';
import { dayLines, legLines, ownerOf } from '../routes/lines.ts';
import type { DayLinesOptions } from '../routes/lines.ts';
import { foundRoute, useTravel } from '../routes/travel.ts';
import type { PlaceHit } from '../places/search.ts';
import {
  addBackup,
  addBlock,
  addPlace,
  clearTransport,
  deleteEvent,
  deletePlace,
  duplicateEvent,
  keepRoute,
  moveToDay,
  patchPlace,
  pickOnMap,
  schedulePlace,
  setBackupOf,
  useBackup,
} from '../store/actions.ts';
import { useCanEdit } from '../store/live.ts';
import { notify } from '../store/notify.ts';
import { useTrip } from '../store/trip.ts';
import { resolvedTheme, useUi } from '../store/ui.ts';
import type { MapScope } from '../store/ui.ts';
import { Capsule, PAINT_HEX, Readout, Segmented, SheetHeader } from '../ui/index.ts';
import { MapMenu } from './MapMenu.tsx';
import { mapMenu } from './mapMenu.ts';
import type { MenuAction } from './mapMenu.ts';
import { keepIfNamed, nameFromSpot } from './newPlace.ts';
import { CARD_GAP, CARD_WIDTH } from './seat.ts';

const paintVar = (paint: string | undefined) => (paint ? `var(--paint-${paint})` : 'var(--ink)');

/** The paint of a ride whose line has no colour of its own. */
const RIDE_PAINT = 'teal';

/** The pin for a search result being looked at. */
const PREVIEW = 'search-preview';

/** Candidates show with a day only when they are near it, so a far-off idea doesn't pull the view away. */
const NEAR_KM = 25;

/** A map at least this wide has room for the stop count beside the search box. */
const ROOMY = 530;
/** A map at least this wide still shows a strip of itself beside a menu, for the picked stop to be moved into. */
const CLEARABLE = 500;

function useThemeNow(): 'light' | 'dark' {
  const theme = useUi((s) => s.theme);
  const [, bump] = useState(0);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const on = () => bump((n) => n + 1);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return resolvedTheme(theme);
}

interface MapData {
  stops: MapStop[];
  lines: MapLine[];
  /** Numbered stops, for the readout. */
  count: number;
  /** Events on the day (or trip) that have no place on the map yet. */
  missing: number;
}

/** Which routes are drawn, and how: the paint of a ride with no colour of its own, and what the transport panel is looking at. */
type Routes = DayLinesOptions;

/** A block with no category is grey on the map, as it is in the plan. */
const NO_CATEGORY_PAINT = 'var(--rule-strong)';

function stayStop({ stay, place }: DayStay, detail: string): MapStop {
  return { id: `stay:${stay.id}`, lat: place.lat!, lng: place.lng!, title: stay.name, paint: paintVar(STAY_PAINT), n: null, state: 'placed', detail, label: `Stay: ${stay.name}` };
}

function dayData(state: TripState, date: DateStr, clock: '24' | '12', routes: Routes): MapData {
  const view = buildDay(state, date);
  const paintOf = (categoryId: string | null) => (categoryId ? paintVar(state.trip.categories.find((c) => c.id === categoryId)?.paint) : NO_CATEGORY_PAINT);
  // A backup shows the number of the stop it stands in for, so the two read as one stop, and
  // are one pin where they would overlap. It has none while that stop is not on the map.
  const numberOf = new Map(view.stops.filter((s) => !s.backup).map((s) => [s.event.id, s.n]));
  const stops: MapStop[] = view.stops.map(({ event, place, n, backup }) => ({
    id: event.id,
    lat: place.lat!,
    lng: place.lng!,
    title: nameOf(state, event),
    paint: paintOf(event.categoryId),
    n: backup ? (numberOf.get(event.backupOf ?? '') ?? null) : n,
    state: backup ? 'backup' : 'placed',
    detail: backup
      ? `Backup for ${state.events[event.backupOf!] ? nameOf(state, state.events[event.backupOf!]!) : 'another event'}`
      : event.start !== null
        ? `Stop ${n}, at ${formatTime(event.start, clock)}`
        : `Stop ${n}`,
  }));
  // The day starts and ends at a stay, so the stays are on its map.
  if (view.wake) stops.push(stayStop(view.wake, view.sleep?.stay.id === view.wake.stay.id ? 'Stay, this morning and tonight' : 'Stay, this morning'));
  if (view.sleep && view.sleep.stay.id !== view.wake?.stay.id) stops.push(stayStop(view.sleep, 'Stay, tonight'));
  const anchors = view.stops.map((s) => s.place);
  for (const place of candidatePlaces(state)) {
    if (place.lat === null || place.lng === null) continue;
    if (!anchors.some((a) => distanceKm(a, place) <= NEAR_KM)) continue;
    stops.push(candidateStop(place.id, place.name, place.lat, place.lng));
  }
  const planned = view.rows.filter((r) => r.kind === 'event' && r.main === null).length;
  return { stops, lines: dayLines(state, view, routes), count: view.stops.filter((s) => !s.backup).length, missing: planned - view.stops.filter((s) => !s.backup).length };
}

function candidateStop(id: string, name: string, lat: number, lng: number): MapStop {
  return { id: `place:${id}`, lat, lng, title: name, paint: 'var(--rule-strong)', n: null, state: 'candidate', detail: 'Not placed yet' };
}

/** The whole trip: every placed event numbered by its day, the stays, and each day's line one after the other. */
function tripData(state: TripState, routes: Routes): MapData {
  const dates = datesInRange(state.trip.startDate, state.trip.endDate);
  const stops: MapStop[] = [];
  const lines: MapLine[] = [];
  let missing = 0;
  dates.forEach((date, i) => {
    const view = buildDay(state, date);
    lines.push(...dayLines(state, view, routes));
    for (const { event, place, backup } of view.stops) {
      if (backup) continue;
      stops.push({
        id: event.id,
        lat: place.lat!,
        lng: place.lng!,
        title: nameOf(state, event),
        paint: event.categoryId ? paintVar(state.trip.categories.find((c) => c.id === event.categoryId)?.paint) : NO_CATEGORY_PAINT,
        n: i + 1,
        state: 'placed',
        detail: `Day ${i + 1}, ${shortDay(date)}`,
        label: `Day ${i + 1}: ${nameOf(state, event)}`,
      });
    }
    missing += view.count - view.stops.filter((s) => !s.backup).length;
  });
  for (const stay of Object.values(state.stays)) {
    const place = stay.placeId ? state.places[stay.placeId] : undefined;
    if (!place || place.lat === null || place.lng === null) continue;
    stops.push({
      id: `stay:${stay.id}`,
      lat: place.lat,
      lng: place.lng,
      title: stay.name,
      paint: paintVar(STAY_PAINT),
      n: null,
      state: 'placed',
      detail: `Stay, ${stay.nights} ${stay.nights === 1 ? 'night' : 'nights'} from ${shortDay(stay.checkIn)}`,
      label: `Stay: ${stay.name}`,
    });
  }
  for (const place of candidatePlaces(state)) {
    if (place.lat !== null && place.lng !== null) stops.push(candidateStop(place.id, place.name, place.lat, place.lng));
  }
  return { stops, lines, count: stops.filter((s) => s.state === 'placed' && s.n !== null).length, missing };
}

/**
 * The map with what floats over it: the search box, the stop count, and `menu`, the open menu
 * as a card on the map's left (the Split and Map layouts; see shell/seat.css). `floats` says
 * menus sit there, so a pin pressed on the map opens its block's menu like a press in the plan.
 */
export function MapPane({ state, menu = null, floats = false, besidePlan = false }: { state: TripState; menu?: ReactNode; floats?: boolean; besidePlan?: boolean }) {
  const [areaRef, areaWidth] = useWidth<HTMLDivElement>();
  const roomy = areaWidth === 0 || areaWidth >= ROOMY;
  const clearable = areaWidth === 0 || areaWidth >= CLEARABLE;
  const hasMenu = menu !== null;
  const day = useUi((s) => s.day);
  const scope = useUi((s) => s.mapScope);
  const clock = useUi((s) => s.clock);
  const selectedId = useUi((s) => s.selectedId);
  const panel = useUi((s) => s.panel);
  const setPrefs = useUi((s) => s.setPrefs);
  const pinFor = useUi((s) => s.pinFor);
  const setPinFor = useUi((s) => s.setPinFor);
  const routePreview = useUi((s) => s.routePreview);
  const routeHover = useUi((s) => s.routeHover);
  const liftStretch = useUi((s) => s.liftStretch);
  const setLiftStretch = useUi((s) => s.setLiftStretch);
  const mapFocus = useUi((s) => s.mapFocus);
  const autoTravel = useUi((s) => s.autoTravel);
  const entries = useTravel((s) => s.entries);
  const found = autoTravel ? entries : null;
  const theme = useThemeNow();
  const pinPlace = pinFor ? state.places[pinFor] : undefined;
  // On a shared trip that may only be looked at, the map is for looking: nothing is added from
  // it, carried off it or moved on it.
  const canEdit = useCanEdit();
  // A place left waiting for its spot when the trip stopped being one this person can change.
  useEffect(() => {
    if (!canEdit && pinFor) setPinFor(null);
  }, [canEdit, pinFor, setPinFor]);

  // The stretch whose transport panel is open is drawn in front, with the route open in the
  // panel in place of its own and the one under the pointer beside it.
  const choosing = panel?.kind === 'transport' ? panel.owner : null;
  const data = useMemo<MapData>(() => {
    // A ride whose timetable gives no line colour is drawn in the paint transport has always had.
    // The route under the pointer in the panel's list is drawn beside the open one, unless it is the open one.
    const pointed = routeHover && routeHover.key !== routePreview?.key ? routeHover : null;
    const routes: Routes = { open: routePreview, pointed, choosing, found, paint: PAINT_HEX[RIDE_PAINT][theme] };
    return scope === 'trip' || !day ? tripData(state, routes) : dayData(state, day, clock, routes);
  }, [state, scope, day, clock, routePreview, routeHover, choosing, theme, found]);
  // A route being looked at in the finder is brought into view, once for each one looked at;
  // so is a stretch of travel picked in the plan.
  const focus = useMemo(() => {
    const bounds = routePreview ? boundsOfLines(legLines(routePreview.legs)) : null;
    return routePreview && bounds ? { key: routePreview.key, bounds } : mapFocus;
  }, [routePreview, mapFocus]);
  const fallback = useMemo(() => boundsOf(Object.values(state.places)) ?? undefined, [state.places]);

  // The place whose panel is open is always on the map: as the pin of an event that uses it
  // when one is showing, otherwise as a pin of its own.
  const openPlace = panel?.kind === 'place' ? state.places[panel.id] : undefined;
  const { withPlace, placePin } = useMemo(() => {
    if (!openPlace) return { withPlace: data.stops, placePin: null };
    const own = `place:${openPlace.id}`;
    if (data.stops.some((s) => s.id === own)) return { withPlace: data.stops, placePin: own };
    const used = data.stops.find((s) => state.events[s.id]?.placeId === openPlace.id);
    if (used) return { withPlace: data.stops, placePin: used.id };
    if (openPlace.lat === null || openPlace.lng === null) return { withPlace: data.stops, placePin: null };
    return { withPlace: [...data.stops, candidateStop(openPlace.id, openPlace.name, openPlace.lat, openPlace.lng)], placePin: own };
  }, [data.stops, openPlace, state.events]);

  // A search result under the pointer or the arrow keys shows as a pin too, and the map moves to it.
  const [hovered, setHovered] = useState<PlaceHit | null>(null);
  // A result picked by someone who can't add it to the trip stays on the map as that pin, until
  // the map is clicked, another is picked, or the map shows something else.
  const [looked, setLooked] = useState<PlaceHit | null>(null);
  useEffect(() => setLooked(null), [scope, day, canEdit]);
  const preview = hovered ?? looked;
  // With the plan beside the map, the pin of a place can be carried onto it to become an event
  // there, as its chip in the tray can. Not while a pin is being set: a press then sets it.
  const carries = canEdit && besidePlan && !pinFor;
  const stops = useMemo<MapStop[]>(() => {
    const own = carries ? withPlace.map((s) => (s.id.startsWith('place:') ? { ...s, carry: true } : s)) : withPlace;
    return preview
      ? [...own, { id: PREVIEW, lat: preview.lat, lng: preview.lng, title: preview.name, paint: 'var(--rule-strong)', n: null, state: 'candidate', detail: preview.detail || 'Search result' }]
      : own;
  }, [withPlace, preview, carries]);
  const onPinCarry = (id: string, press: PointerEvent, pin: HTMLElement): boolean => {
    const place = id.startsWith('place:') ? state.places[id.slice(6)] : undefined;
    if (!place) return false;
    return dragStart(press, { kind: 'place', id: place.id }, { source: pin, ghost: () => placeChip(place.name) });
  };

  // ---- The right-click menu: what was asked about, and where. Null while there is none.
  const [ask, setAsk] = useState<MapMenuAsk | null>(null);

  // Escape gives up on placing a pin before it does anything else. Not while the right-click
  // menu is open: then the key closes the menu and the place goes on waiting for its spot.
  const menuOpen = ask !== null;
  useEffect(() => {
    if (!pinFor || menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      e.preventDefault();
      setPinFor(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [pinFor, menuOpen, setPinFor]);
  // "Search near here": the search leans towards that spot until something is picked from it
  // or the map shows another day.
  const [searchAt, setSearchAt] = useState<{ lat: number; lng: number } | null>(null);
  // "Fit the day on the map" asks for the fit again.
  const [refit, setRefit] = useState(0);
  const searchHolder = useRef<HTMLDivElement>(null);
  // The place the open menu is about: its own, or its event's or stay's.
  const openPlaceId = panel?.kind === 'place' ? panel.id : panel?.kind === 'event' ? (state.events[panel.id]?.placeId ?? null) : panel?.kind === 'stay' ? (state.stays[panel.id]?.placeId ?? null) : null;
  const menuModel = useMemo(() => {
    if (!ask) return null;
    // "Keep this route" is offered on a stretch whose line is a way that was found, and only then.
    const stretch = ask.spot.kind === 'route' ? ask.spot.stretch : null;
    const owner = stretch ? ownerOf(stretch) : null;
    const date = owner?.kind === 'day' ? owner.date : owner ? state.events[owner.id]?.date : undefined;
    const kept = stretch && owner && date && found && foundRoute(state, owner, date, found) ? [stretch] : [];
    return mapMenu({ state, day, scope, stops, pinFor, openPlace: openPlaceId, found: new Set(kept), readOnly: !canEdit }, ask.spot);
  }, [ask, state, day, scope, stops, pinFor, openPlaceId, found, canEdit]);
  // Nothing to offer any more (what it was about is gone), or the map has gone over to
  // setting a pin or back: the menu closes.
  useEffect(() => {
    if (ask && !menuModel) setAsk(null);
  }, [ask, menuModel]);
  useEffect(() => setAsk(null), [pinFor]);
  useEffect(() => setSearchAt(null), [scope, day]);

  const onAct = (action: MenuAction) => {
    const ui = useUi.getState();
    // Six decimals is about 10 cm: finer than a click can mean, and it keeps the saved numbers readable.
    const round = (v: number) => Math.round(v * 1e6) / 1e6;
    const linesOf = (stretch: string) => data.lines.filter((line) => line.stretch === stretch && line.strength !== 'preview');
    switch (action.do) {
      case 'addPlace': {
        // It starts with a spot and no name: its menu opens on the name, which is looked up
        // meanwhile, and the place goes again if it is left with neither a name nor a use.
        const id = addPlace({ name: '', lat: round(action.lat), lng: round(action.lng), located: 'manual' });
        ui.openPanel({ kind: 'place', id });
        keepIfNamed(id, nameFromSpot(id, action));
        return;
      }
      case 'addToDay': {
        // The place and its event go in as one step, as for a block typed into the day.
        const id = addBlock({ date: action.date, partId: null }, { name: '', lat: round(action.lat), lng: round(action.lng), located: 'manual' });
        const placeId = useTrip.getState().state?.events[id]?.placeId;
        ui.select(id, action.date);
        ui.openPanel({ kind: 'event', id });
        if (placeId) nameFromSpot(placeId, action);
        return;
      }
      case 'putHere':
        patchPlace(action.placeId, { lat: round(action.lat), lng: round(action.lng), located: 'manual' });
        if (pinFor) setPinFor(null);
        return;
      case 'cancelPin':
        setPinFor(null);
        return;
      case 'searchNear':
        setSearchAt({ lat: action.lat, lng: action.lng });
        searchHolder.current?.querySelector<HTMLInputElement>('input')?.focus();
        return;
      case 'fit':
        setRefit((n) => n + 1);
        return;
      case 'copy':
        void copyText(action.text).then((ok) => notify({ text: ok ? `Copied ${action.text}` : `The browser would not copy it. The spot is ${action.text}.` }));
        return;
      case 'schedule':
        // The map and the plan go to the day it was added to.
        if (schedulePlace(action.placeId, { date: action.date, partId: null })) ui.setDay(action.date);
        return;
      case 'openPlace':
        ui.openPanel({ kind: 'place', id: action.placeId });
        return;
      case 'movePin':
        pickOnMap(action.placeId);
        return;
      case 'deletePlace':
        deletePlace(action.placeId);
        return;
      case 'openEvent': {
        const ev = state.events[action.id];
        if (!ev) return;
        ui.select(action.id, ev.date);
        ui.openPanel({ kind: 'event', id: action.id });
        return;
      }
      case 'moveToDay':
        moveToDay(action.id, action.date);
        return;
      case 'addBackup':
        addBackup(action.id);
        return;
      case 'duplicate':
        duplicateEvent(action.id);
        return;
      case 'useBackup':
        useBackup(action.id);
        return;
      case 'freeBackup':
        setBackupOf(action.id, null);
        return;
      case 'deleteEvent':
        deleteEvent(action.id);
        return;
      case 'openStay':
        ui.openPanel({ kind: 'stay', id: action.id });
        return;
      case 'transport':
        openStretch(action.owner, action.date, linesOf(ownerKey(action.owner)));
        return;
      case 'keepRoute': {
        const owner = ownerOf(action.stretch);
        const date = owner?.kind === 'day' ? owner.date : owner ? state.events[owner.id]?.date : undefined;
        const route = owner && date && found ? foundRoute(state, owner, date, found) : null;
        if (route) keepRoute(route.owner, { start: route.start, end: route.end, legs: route.legs, date: route.date, from: route.from, to: route.to, keep: true });
        return;
      }
      case 'clearTransport':
        clearTransport(action.owner);
        return;
      case 'fitRoute': {
        const bounds = boundsOfLines(linesOf(action.stretch));
        if (bounds) ui.setMapFocus({ key: `${action.stretch}@${Date.now()}`, bounds });
        return;
      }
    }
  };

  // The spot marked on the map: where the menu was opened on the bare map (or anywhere, while
  // a place waits to be put somewhere), else the spot the search is leaning towards.
  const marked = ask ? (ask.spot.kind === 'map' || pinFor ? ask.spot : null) : searchAt;

  // A pin is an event, a stay or a candidate place; the id says which.
  const selected = preview ? PREVIEW : panel?.kind === 'place' ? placePin : panel?.kind === 'stay' ? `stay:${panel.id}` : selectedId;

  // Search leans towards what the map is about: the middle of the planned stops, else of the
  // trip's places. "Search near here" has it lean towards a spot picked on the map instead.
  const about = useMemo(() => {
    const planned = data.stops.filter((s) => s.state !== 'candidate');
    const box = boundsOf(planned) ?? fallback;
    return box ? { lat: (box[0][1] + box[1][1]) / 2, lng: (box[0][0] + box[1][0]) / 2 } : null;
  }, [data.stops, fallback]);
  const near = searchAt ?? about;

  const onPick = (hit: PlaceHit) => {
    setHovered(null);
    setLooked(null);
    setSearchAt(null);
    const located: Place['located'] = hit.source === 'coords' ? 'manual' : hit.source === 'link' ? 'link' : 'search';
    // Searching while a place waits for its spot gives that place the result's position.
    if (pinFor) {
      patchPlace(pinFor, { lat: hit.lat, lng: hit.lng, located });
      setPinFor(null);
      return;
    }
    // The same spot found again opens the place that is already there.
    const known = Object.values(state.places).find(
      (p) => p.lat !== null && p.lng !== null && distanceKm(p, hit) < 0.03 && p.name.trim().toLowerCase() === hit.name.trim().toLowerCase(),
    );
    if (!canEdit) {
      // Only looked for: the trip's own place when it is one, else a pin to look at.
      if (known) useUi.getState().openPanel({ kind: 'place', id: known.id });
      else setLooked(hit);
      return;
    }
    const id =
      known?.id ??
      addPlace({
        name: hit.name,
        nameLocal: hit.nameLocal,
        lat: hit.lat,
        lng: hit.lng,
        located,
        url: hit.url ?? '',
        // An address search names its result by the address itself.
        address: hit.source === 'gsi' ? hit.name : '',
      });
    useUi.getState().openPanel({ kind: 'place', id });
  };

  const onAddByName = (name: string) => {
    setHovered(null);
    setSearchAt(null);
    const id = addPlace({ name });
    useUi.getState().openPanel({ kind: 'place', id });
    pickOnMap(id);
  };

  const onMapClick = ({ lat, lng }: { lat: number; lng: number }) => {
    // A plain click on the map lets go of the spot the search was leaning towards, and of a result looked at.
    setSearchAt(null);
    setLooked(null);
    if (!pinFor) return;
    // Six decimals is about 10 cm: finer than a click can mean, and it keeps the saved numbers readable.
    const round = (v: number) => Math.round(v * 1e6) / 1e6;
    patchPlace(pinFor, { lat: round(lat), lng: round(lng), located: 'manual' });
    setPinFor(null);
  };

  const onSelect = (id: string | null) => {
    const ui = useUi.getState();
    // While a pin is being placed, a click on the map sets it and selects nothing.
    if (pinFor || id === PREVIEW) return;
    if (id === null) {
      ui.select(null);
      return;
    }
    if (id.startsWith('place:')) ui.openPanel({ kind: 'place', id: id.slice(6) });
    else if (id.startsWith('stay:')) ui.openPanel({ kind: 'stay', id: id.slice(5) });
    else {
      ui.select(id, state.events[id]?.date);
      if (floats && state.events[id]) ui.openPanel({ kind: 'event', id });
    }
  };

  // A stretch's route is pressed like a pin: it opens the stretch's transport menu, where the
  // menu floats beside the map. Pointing at it lifts its block in the plan.
  const onRoutePress = (stretch: string) => {
    const owner = ownerOf(stretch);
    const date = owner?.kind === 'day' ? owner.date : owner ? state.events[owner.id]?.date : undefined;
    if (!owner || !date) return;
    openStretch(
      owner,
      date,
      data.lines.filter((line) => line.stretch === stretch && line.strength !== 'preview'),
    );
  };
  const onRouteHover = (stretch: string | null) => setLiftStretch(pinFor ? null : stretch);

  // Pins keep clear of what floats over the map: the search box along the top (and the stop
  // count, when it has to sit under it), and the menu down the left while there is map beside it.
  const padding = useMemo(
    () => ({ top: roomy || hasMenu ? 64 : 116, left: hasMenu && clearable ? CARD_GAP + CARD_WIDTH + 24 : 24, right: 24, bottom: 24 }),
    [roomy, clearable, hasMenu],
  );

  return (
    <div className="flex h-full min-w-0 flex-col bg-canvas">
      <SheetHeader title="Map">
        <Segmented<MapScope>
          label="What the map shows"
          options={[
            { value: 'day', label: 'Day' },
            { value: 'trip', label: 'Trip' },
          ]}
          value={scope}
          onChange={(value) => setPrefs({ mapScope: value })}
          className="ml-auto"
        />
      </SheetHeader>
      <div ref={areaRef} className={`relative min-h-0 flex-1 ${pinFor ? 'map-picking' : ''}`}>
        <TripMap
          className="h-full w-full"
          onMapClick={onMapClick}
          stops={stops}
          lines={data.lines}
          lifted={liftStretch}
          onRouteHover={onRouteHover}
          onRoutePress={floats && !pinFor ? onRoutePress : undefined}
          focus={focus}
          selectedId={selected}
          onSelect={onSelect}
          onPinCarry={onPinCarry}
          onMenu={setAsk}
          spot={marked}
          fitKey={`${state.trip.id}:${scope}:${scope === 'day' ? day : ''}:${refit}`}
          fallbackBounds={fallback}
          padding={padding}
          // The menu floating beside the pin already says what it is.
          noTip={hasMenu && !preview && (panel?.kind === 'event' || panel?.kind === 'place' || panel?.kind === 'stay')}
          theme={theme}
        />
        {pinPlace && (
          <div className="absolute inset-x-3 bottom-3 z-10 flex flex-wrap items-center gap-3 border border-strip-edge bg-strip px-3 py-2 text-on-strip on-strip" role="status">
            <span className="min-w-0 flex-1 text-[13px]">Click the map where {pinPlace.name || 'this place'} is, or search for it above.</span>
            <Capsule variant="strip" onClick={() => setPinFor(null)}>
              Cancel
            </Capsule>
          </div>
        )}
        {/* The box positions its own list, so it sits in a holder that places it over the map. */}
        <div ref={searchHolder} className="no-print absolute top-3 right-3 left-3 z-20 max-w-[380px]">
          <PlaceSearchBox near={near} onPick={onPick} onPreview={setHovered} onAddByName={canEdit ? onAddByName : undefined} placeholder={searchAt ? 'Search near the marked spot' : undefined} />
        </div>
        {/* Beside the search box, so the map's left edge is left to the search box and the menu. On a
            narrow map it sits under the search box, and gives way while a menu is open. */}
        <div
          className={`pointer-events-none absolute flex flex-col items-start gap-2 ${roomy ? 'top-3 right-3 left-[404px]' : 'top-14 left-3'}`}
          hidden={!roomy && hasMenu}
        >
          <div className="border border-rule-strong bg-card px-2.5 py-1.5">
            <Readout label={scope === 'trip' ? 'Stops, whole trip' : day ? `Stops, ${shortDay(day)}` : 'Stops'} value={data.count} size="S" />
          </div>
          {data.missing > 0 && (
            <p className="max-w-56 border border-rule-strong bg-card px-2.5 py-1.5 text-[11.5px] leading-[1.35] text-text-2">
              {data.missing === 1 ? '1 event has' : `${data.missing} events have`} no place on the map yet.
            </p>
          )}
        </div>
        {menu && (
          <div className="menu-card" data-folded={pinFor ? '' : undefined}>
            {menu}
          </div>
        )}
        {ask && menuModel && (
          <MapMenu key={`${ask.spot.kind}:${ask.x}:${ask.y}`} model={menuModel} at={ask} gap={marked ? 12 : 0} keys={ask.keys} returnTo={ask.from} onAct={onAct} onClose={() => setAsk(null)} />
        )}
      </div>
    </div>
  );
}
