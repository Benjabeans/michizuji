import { distanceKm } from '@shared';
import type { Id, Place } from '@shared';
import type { PlaceHit } from './search.ts';

/** A map result that is one of the trip's places: the same name on the same spot. */
export function sameSpot(place: Place, hit: PlaceHit): boolean {
  if (place.lat === null || place.lng === null) return false;
  return distanceKm({ lat: place.lat, lng: place.lng }, hit) < 0.05 && place.name.trim().toLowerCase() === hit.name.trim().toLowerCase();
}

/** The trip's place a map result is, when the trip already has it. */
export function knownPlace(places: Record<Id, Place>, hit: PlaceHit): Place | undefined {
  return Object.values(places).find((p) => sameSpot(p, hit));
}

/** A map result as the fields of a new place. */
export function placeFromHit(hit: PlaceHit): Partial<Place> & { name: string } {
  return {
    name: hit.name,
    nameLocal: hit.nameLocal,
    lat: hit.lat,
    lng: hit.lng,
    located: hit.source === 'coords' ? 'manual' : hit.source === 'link' ? 'link' : 'search',
    url: hit.url ?? '',
    // An address search names its result by the address itself.
    address: hit.source === 'gsi' ? hit.name : '',
  };
}
