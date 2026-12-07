import { encodePath } from '../src/route.ts';
import { DEFAULT_CATEGORIES, DEFAULT_PARTS, NO_BOOKING } from '../src/types.ts';
import type { DateStr, Day, EventRoute, Place, Stay, Transport, TripEvent, TripState } from '../src/types.ts';

export const DAY = '2030-05-02';

export function emptyState(over: Partial<TripState['trip']> = {}): TripState {
  return {
    trip: {
      id: 't1',
      name: 'Test trip',
      tz: 'Asia/Tokyo',
      startDate: '2030-05-01',
      endDate: '2030-05-05',
      currency: 'USD',
      usesParts: true,
      parts: DEFAULT_PARTS,
      categories: DEFAULT_CATEGORIES,
      ...over,
    },
    days: {},
    events: {},
    places: {},
    stays: {},
  };
}

export function ev(id: string, over: Partial<TripEvent> = {}): TripEvent {
  return {
    id,
    date: DAY,
    pos: 'i',
    partId: null,
    start: null,
    end: null,
    estMin: null,
    title: id,
    categoryId: 'activity',
    placeId: null,
    backupOf: null,
    cost: null,
    booking: NO_BOOKING,
    url: '',
    notes: '',
    ...over,
  };
}

export function place(id: string, lat: number | null = null, lng: number | null = null): Place {
  return { id, name: id, nameLocal: '', lat, lng, address: '', url: '', notes: '', located: lat === null ? 'none' : 'search' };
}

export function stay(id: string, over: Partial<Stay> = {}): Stay {
  return { id, name: id, placeId: null, checkIn: DAY, nights: 1, cost: null, url: '', notes: '', ...over };
}

/** A day entry, with nothing said unless `over` says it. */
export function day(over: Partial<Day> = {}, date: DateStr = DAY): Day {
  return { date, label: '', notes: '', ...over };
}

/**
 * A transport exactly as `tidyTransport` writes it (same fields, same order), so a state built
 * with it passes `validateState`. Typed by hand unless it is given a route.
 */
export function transport(over: Partial<Transport> = {}): Transport {
  return { kind: over.route ? 'route' : 'own', title: '', start: null, end: null, estMin: null, route: null, cost: null, booking: NO_BOOKING, notes: '', ...over };
}

type Spot = Pick<Place, 'lat' | 'lng'>;

/**
 * A well-formed route found between two spots on `date` (a short walk to the station, then one
 * train), exactly as `tidyRoute` writes it.
 */
export function route(from: Spot, to: Spot, date: DateStr = DAY): EventRoute {
  if (from.lat === null || from.lng === null || to.lat === null || to.lng === null) throw new Error('a route needs two spots on the map');
  const a = { lat: from.lat, lng: from.lng };
  const b = { lat: to.lat, lng: to.lng };
  return {
    source: 'transitous',
    date,
    from: a,
    to: b,
    legs: [
      { mode: 'walk', line: '', code: '', toward: '', operator: '', from: '', to: 'Station', start: 595, end: 600, stops: 0, color: null, path: encodePath([[a.lat, a.lng], [a.lat, a.lng]]) },
      { mode: 'rail', line: 'Loop Line', code: 'L', toward: 'Harbour', operator: 'City Rail', from: 'Station', to: '', start: 600, end: 630, stops: 3, color: '#80c747', path: encodePath([[a.lat, a.lng], [b.lat, b.lng]]) },
    ],
  };
}

/** A state holding the given events (and places), added directly without going through ops. */
export function stateWith(events: TripEvent[], places: Place[] = [], over: Partial<TripState['trip']> = {}): TripState {
  const s = emptyState(over);
  for (const e of events) s.events[e.id] = e;
  for (const p of places) s.places[p.id] = p;
  return s;
}
