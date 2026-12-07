import { describe, expect, it } from 'vitest';
import type { Place, Stay, TripEvent, TripState } from '@shared';
import { DEFAULT_CATEGORIES, DEFAULT_PARTS, NO_BOOKING } from '@shared';
import { nearOf } from './near.ts';
import { knownPlace, placeFromHit, sameSpot } from './pick.ts';
import type { PlaceHit } from './search.ts';

const place = (id: string, name: string, lat: number | null, lng: number | null): Place => ({ id, name, nameLocal: '', lat, lng, address: '', url: '', notes: '', located: lat === null ? 'none' : 'search' });
const hit = (name: string, lat: number, lng: number, over: Partial<PlaceHit> = {}): PlaceHit => ({ id: 'h', name, nameLocal: '', detail: '', lat, lng, source: 'photon', km: null, ...over });
const event = (id: string, date: string, placeId: string | null): TripEvent => ({
  id,
  date,
  pos: 'i',
  partId: null,
  start: null,
  end: null,
  estMin: null,
  title: '',
  categoryId: null,
  placeId,
  backupOf: null,
  cost: null,
  booking: NO_BOOKING,
  url: '',
  notes: '',
});

function trip(places: Place[], events: TripEvent[], stays: Stay[] = []): TripState {
  return {
    trip: { id: 't', name: 'T', tz: 'Asia/Tokyo', startDate: '2030-05-01', endDate: '2030-05-05', currency: 'JPY', usesParts: true, parts: DEFAULT_PARTS, categories: DEFAULT_CATEGORIES },
    days: {},
    events: Object.fromEntries(events.map((e) => [e.id, e])),
    places: Object.fromEntries(places.map((p) => [p.id, p])),
    stays: Object.fromEntries(stays.map((s) => [s.id, s])),
  };
}

describe('sameSpot and knownPlace', () => {
  const tower = place('a', 'Kyoto Tower', 34.9875, 135.7592);

  it('takes the same name on the same spot as the trip\'s own place, whatever the case', () => {
    expect(sameSpot(tower, hit('kyoto tower ', 34.9876, 135.7593))).toBe(true);
    expect(knownPlace({ a: tower }, hit('Kyoto Tower', 34.9875, 135.7592))).toBe(tower);
  });

  it('does not take another name on the spot, the same name elsewhere, or a place with no position', () => {
    expect(sameSpot(tower, hit('Kyoto Tower Hotel', 34.9875, 135.7592))).toBe(false);
    expect(sameSpot(tower, hit('Kyoto Tower', 35.01, 135.7592))).toBe(false);
    expect(sameSpot(place('b', 'Kyoto Tower', null, null), hit('Kyoto Tower', 34.9875, 135.7592))).toBe(false);
    expect(knownPlace({ a: tower }, hit('Nijo Castle', 35.0142, 135.7481))).toBeUndefined();
  });
});

describe('placeFromHit', () => {
  it('keeps the names and the position, and says how it was found', () => {
    expect(placeFromHit(hit('Nijo Castle', 35.0142, 135.7481, { nameLocal: '二条城' }))).toEqual({ name: 'Nijo Castle', nameLocal: '二条城', lat: 35.0142, lng: 135.7481, located: 'search', url: '', address: '' });
    expect(placeFromHit(hit('35.0142, 135.7481', 35.0142, 135.7481, { source: 'coords' })).located).toBe('manual');
    expect(placeFromHit(hit('Somewhere', 35, 135, { source: 'link', url: 'https://maps.example/x' }))).toMatchObject({ located: 'link', url: 'https://maps.example/x' });
  });

  it('keeps an address search\'s result as the address too', () => {
    expect(placeFromHit(hit('京都府京都市中京区二条城町541', 35.0142, 135.7481, { source: 'gsi' })).address).toBe('京都府京都市中京区二条城町541');
  });
});

describe('nearOf', () => {
  const a = place('a', 'A', 35, 135);
  const b = place('b', 'B', 36, 137);
  const far = place('c', 'C', 43, 141);
  const nowhere = place('d', 'D', null, null);

  it('is the middle of the day\'s own places', () => {
    const state = trip([a, b, far, nowhere], [event('1', '2030-05-02', 'a'), event('2', '2030-05-02', 'b'), event('3', '2030-05-02', 'd'), event('4', '2030-05-03', 'c')]);
    expect(nearOf(state, '2030-05-02')).toEqual({ lat: 35.5, lng: 136 });
  });

  it('counts the night\'s stay', () => {
    const stay: Stay = { id: 's', name: 'Inn', checkIn: '2030-05-02', nights: 1, placeId: 'b', cost: null, booking: NO_BOOKING, url: '', notes: '' } as Stay;
    const state = trip([a, b], [event('1', '2030-05-02', 'a')], [stay]);
    expect(nearOf(state, '2030-05-02')).toEqual({ lat: 35.5, lng: 136 });
  });

  it('falls back to all the trip\'s places on a day with none, and to nothing with none on the map', () => {
    const state = trip([a, b, nowhere], [event('1', '2030-05-02', 'd')]);
    expect(nearOf(state, '2030-05-02')).toEqual({ lat: 35.5, lng: 136 });
    expect(nearOf(trip([nowhere], []), '2030-05-02')).toBeNull();
  });
});
