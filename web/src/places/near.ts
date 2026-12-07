import { stayOn } from '@shared';
import type { DateStr, Place, TripState } from '@shared';

function middle(places: readonly Place[]): { lat: number; lng: number } | null {
  const on = places.filter((p) => p.lat !== null && p.lng !== null);
  if (on.length === 0) return null;
  return { lat: on.reduce((s, p) => s + p.lat!, 0) / on.length, lng: on.reduce((s, p) => s + p.lng!, 0) / on.length };
}

/**
 * Where a place search for one day should look first: the middle of that day's places and its
 * night's stay, else of all the trip's places. Null when nothing is on the map yet.
 */
export function nearOf(state: TripState, date: DateStr): { lat: number; lng: number } | null {
  const ids = new Set<string>();
  for (const ev of Object.values(state.events)) if (ev.date === date && ev.placeId) ids.add(ev.placeId);
  const today = [...ids].flatMap((id) => (state.places[id] ? [state.places[id]] : []));
  const stay = stayOn(state, date);
  if (stay) today.push(stay.place);
  return middle(today) ?? middle(Object.values(state.places));
}
