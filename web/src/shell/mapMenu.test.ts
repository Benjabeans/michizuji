import { describe, expect, it } from 'vitest';
import { DEFAULT_CATEGORIES, DEFAULT_PARTS, NO_BOOKING, TRAVEL_MIN_KM, buildDay, distanceKm, ownTransport } from '@shared';
import type { Place, Stay, TripEvent, TripState } from '@shared';
import type { MapMenuSpot, MapStop } from '../map/types.ts';
import { mapMenu } from './mapMenu.ts';
import type { MenuContext, MenuModel, MenuRow } from './mapMenu.ts';

// A made-up five days in Kyoto: a hotel from the first night to the fourth, two stops and a
// backup on the 2nd, one stop on the 1st (nothing to wake up in before it), one on the 3rd, and
// a place on the map that nothing is planned at.
const D1 = '2030-05-01';
const D2 = '2030-05-02';
const D3 = '2030-05-03';
const D4 = '2030-05-04';
const D5 = '2030-05-05';

const place = (id: string, name: string, lat: number | null, lng: number | null): Place => ({ id, name, nameLocal: '', lat, lng, address: '', url: '', notes: '', located: lat === null ? 'none' : 'search' });

const ev = (id: string, over: Partial<TripEvent>): TripEvent => ({
  id,
  date: D2,
  pos: 'm',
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
});

function trip(over: { events?: TripEvent[]; places?: Place[]; stays?: Stay[]; endDate?: string } = {}): TripState {
  const places = over.places ?? [
    place('hotel', 'Riverside Inn', 35.0, 135.76),
    place('p1', 'Moss Garden', 35.01, 135.7),
    place('p2', 'Tea House', 35.02, 135.72),
    place('p3', 'Rainy-day Museum', 35.03, 135.73),
    place('p4', 'Bamboo Path', 35.04, 135.67),
    place('cand', 'Sake Bar', 35.05, 135.77),
  ];
  const events = over.events ?? [
    ev('first', { date: D1, start: 900, end: 960, placeId: 'p4' }),
    ev('a', { pos: 'b', start: 600, end: 660, placeId: 'p1' }),
    ev('b', { pos: 'c', start: 780, end: 840, placeId: 'p2' }),
    ev('bk', { pos: 'd', placeId: 'p3', backupOf: 'b' }),
    ev('c', { date: D3, start: 600, end: 700, placeId: 'p1' }),
  ];
  const stays = over.stays ?? [{ id: 'h', name: 'Riverside Inn', placeId: 'hotel', checkIn: D1, nights: 4, cost: null, url: 'https://inn.example/booking', notes: '' }];
  return {
    trip: { id: 't', name: 'T', tz: 'Asia/Tokyo', startDate: D1, endDate: over.endDate ?? D5, currency: 'JPY', usesParts: true, parts: DEFAULT_PARTS, categories: DEFAULT_CATEGORIES },
    days: { [D3]: { date: D3, label: 'Uji', notes: '' } },
    events: Object.fromEntries(events.map((e) => [e.id, e])),
    places: Object.fromEntries(places.map((p) => [p.id, p])),
    stays: Object.fromEntries(stays.map((s) => [s.id, s])),
  };
}

const stop = (id: string, title: string, lat: number, lng: number, detail?: string): MapStop => ({ id, lat, lng, title, paint: '', n: null, state: 'placed', ...(detail === undefined ? null : { detail }) });

/** The pins on the map, as MapPane makes them. */
const STOPS: MapStop[] = [
  stop('first', 'Bamboo Path', 35.04, 135.67, 'Stop 1'),
  stop('a', 'Moss Garden', 35.01, 135.7, 'Stop 1, at 10:00'),
  stop('b', 'Tea House', 35.02, 135.72, 'Stop 2, at 13:00'),
  stop('bk', 'Rainy-day Museum', 35.03, 135.73, 'Backup for Tea House'),
  stop('c', 'Moss Garden', 35.01, 135.7),
  stop('stay:h', 'Riverside Inn', 35.0, 135.76, 'Stay, 4 nights'),
  stop('place:cand', 'Sake Bar', 35.05, 135.77, 'Not planned'),
];

function ctx(over: Partial<MenuContext> = {}): MenuContext {
  return { state: trip(), day: D2, scope: 'day', stops: STOPS, pinFor: null, openPlace: null, found: new Set(), ...over };
}

const HERE = { lat: 35.0123456, lng: 135.7678912 };
const bare: MapMenuSpot = { kind: 'map', ...HERE };
const pins = (...ids: string[]): MapMenuSpot => ({ kind: 'pins', ids, lat: 35.02, lng: 135.72 });
const route = (stretch: string): MapMenuSpot => ({ kind: 'route', stretch, lat: 35.015, lng: 135.71 });

/** Each row as a short line: its key and its words, or 'rule'. */
const shape = (menu: MenuModel | null) => menu!.rows.map((r) => (r.kind === 'rule' ? 'rule' : `${r.key} ${r.label}`));
const row = (menu: MenuModel | null, key: string) => menu!.rows.find((r) => r.kind !== 'rule' && r.key === key) as Exclude<MenuRow, { kind: 'rule' }> | undefined;
const inner = (menu: MenuModel | null, key: string): MenuModel => {
  const r = row(menu, key);
  if (r?.kind !== 'more') throw new Error(`${key} is not a step into another list`);
  return r.menu;
};

describe('on the bare map', () => {
  it('is headed by the spot, which the heading copies, and offers the day showing and the others a step in', () => {
    const menu = mapMenu(ctx(), bare);
    expect(menu).toMatchObject({ title: '35.01235, 135.76789', detail: '', copy: '35.01235, 135.76789' });
    expect(shape(menu)).toEqual([
      'add Add place here',
      'add:shown Add to Thu, May 2',
      'add:days Add to another day',
      'rule',
      'near Search near here',
      'fit Fit the day on the map',
      'here:maps Open in Google Maps',
    ]);
    // The actions carry the spot and nothing else of what was clicked.
    expect(row(menu, 'add')).toEqual({ kind: 'item', key: 'add', label: 'Add place here', action: { do: 'addPlace', ...HERE } });
    expect(row(menu, 'add:shown')).toEqual({ kind: 'item', key: 'add:shown', label: 'Add to Thu, May 2', action: { do: 'addToDay', ...HERE, date: D2 } });
    expect(row(menu, 'near')).toEqual({ kind: 'item', key: 'near', label: 'Search near here', action: { do: 'searchNear', ...HERE } });
    expect(row(menu, 'fit')).toMatchObject({ action: { do: 'fit' } });
    expect(row(menu, 'here:maps')).toEqual({ kind: 'link', key: 'here:maps', label: 'Open in Google Maps', href: 'https://www.google.com/maps/search/?api=1&query=35.012346,135.767891' });
    // The other days keep the spot as their heading, and add there.
    const others = inner(menu, 'add:days');
    expect(others).toMatchObject({ title: '35.01235, 135.76789', detail: '' });
    expect(others.rows.map((r) => r.kind === 'item' && r.action)).toEqual([D1, D3, D4, D5].map((date) => ({ do: 'addToDay', ...HERE, date })));
  });

  it('with the whole trip showing, offers every day a step in, and fits the trip', () => {
    for (const c of [ctx({ scope: 'trip' }), ctx({ scope: 'day', day: null })]) {
      const menu = mapMenu(c, bare);
      expect(shape(menu)).toEqual(['add Add place here', 'add:days Add to a day', 'rule', 'near Search near here', 'fit Fit the trip on the map', 'here:maps Open in Google Maps']);
      expect(inner(menu, 'add:days').rows).toHaveLength(5);
    }
  });

  it('has no other day to offer on a trip of one day', () => {
    const menu = mapMenu(ctx({ state: trip({ endDate: D1 }), day: D1 }), bare);
    expect(shape(menu).slice(0, 3)).toEqual(['add Add place here', 'add:shown Add to Wed, May 1', 'rule']);
  });

  describe('with a place open that is not on the map yet', () => {
    const withPlaces = (...extra: Place[]) => trip({ places: [...Object.values(trip().places), ...extra] });

    it('offers to put it here, after the rows that add', () => {
      const menu = mapMenu(ctx({ state: withPlaces(place('lost', 'Hidden Shrine', null, null)), openPlace: 'lost' }), bare);
      expect(shape(menu).slice(0, 5)).toEqual(['add Add place here', 'add:shown Add to Thu, May 2', 'add:days Add to another day', 'put Put "Hidden Shrine" here', 'rule']);
      expect(row(menu, 'put')).toEqual({ kind: 'item', key: 'put', label: 'Put "Hidden Shrine" here', action: { do: 'putHere', placeId: 'lost', ...HERE } });
      // Half a spot is no spot.
      expect(row(mapMenu(ctx({ state: withPlaces(place('half', 'Half', 35, null)), openPlace: 'half' }), bare), 'put')).toBeDefined();
    });

    it('cuts a long name so the row stays one line, and words a blank one', () => {
      const label = (name: string) => row(mapMenu(ctx({ state: withPlaces(place('lost', name, null, null)), openPlace: 'lost' }), bare), 'put')!.label;
      // 28 letters fit, spaces round them aside; past that the name is cut to 27 and ends with an ellipsis.
      expect(label('  Twenty-Eight Letters Exactly ')).toBe('Put "Twenty-Eight Letters Exactly" here');
      expect(label('Twenty-Eight Letters Exactly!')).toBe('Put "Twenty-Eight Letters Exactl…" here');
      // A cut that lands after a space does not leave the space before the ellipsis.
      expect(label('Kiyomizu Temple Main Halls and Stage')).toBe('Put "Kiyomizu Temple Main Halls…" here');
      expect(label('')).toBe('Put this place here');
      expect(label('   ')).toBe('Put this place here');
    });

    it('does not offer it for a place that is on the map, or one that is gone', () => {
      expect(row(mapMenu(ctx({ openPlace: 'p1' }), bare), 'put')).toBeUndefined();
      expect(row(mapMenu(ctx({ openPlace: 'gone' }), bare), 'put')).toBeUndefined();
    });
  });
});

describe('the days to choose from', () => {
  it('are numbered by their place in the trip, with the day showing left out, and carry their label and date', () => {
    const days = inner(mapMenu(ctx({ day: D3 }), bare), 'add:days').rows;
    expect(days.map((r) => (r.kind === 'item' ? [r.key, r.label, r.note] : r.kind))).toEqual([
      [`add:${D1}`, 'Day 1 · Wed, May 1', ''],
      [`add:${D2}`, 'Day 2 · Thu, May 2', ''],
      [`add:${D4}`, 'Day 4 · Sat, May 4', ''],
      [`add:${D5}`, 'Day 5 · Sun, May 5', ''],
    ]);
    const all = inner(mapMenu(ctx({ scope: 'trip' }), bare), 'add:days').rows;
    expect(all[2]).toMatchObject({ label: 'Day 3 · Fri, May 3', note: 'Uji', action: { date: D3 } });
  });
});

describe('on the pin of a place nothing is planned at', () => {
  it('offers to plan it, open it, move its pin, see it on Google Maps, and delete it', () => {
    const menu = mapMenu(ctx(), pins('place:cand'));
    expect(menu).toMatchObject({ title: 'Sake Bar', detail: 'Not planned' });
    expect(shape(menu)).toEqual([
      'add:shown Add to Thu, May 2',
      'add:days Add to another day',
      'open Open place',
      'move Move pin',
      'rule',
      'place:maps Open in Google Maps',
      'rule',
      'delete Delete place',
    ]);
    expect(row(menu, 'add:shown')).toMatchObject({ action: { do: 'schedule', placeId: 'cand', date: D2 } });
    expect(inner(menu, 'add:days')).toMatchObject({ title: 'Sake Bar', detail: 'Not planned', rows: [{ action: { do: 'schedule', placeId: 'cand', date: D1 } }, {}, {}, {}] });
    expect(row(menu, 'open')).toMatchObject({ action: { do: 'openPlace', placeId: 'cand' } });
    expect(row(menu, 'move')).toMatchObject({ action: { do: 'movePin', placeId: 'cand' } });
    expect(row(menu, 'place:maps')).toMatchObject({ href: 'https://www.google.com/maps/search/?api=1&query=35.05,135.77' });
    expect(row(menu, 'delete')).toMatchObject({ danger: true, action: { do: 'deletePlace', placeId: 'cand' } });
  });

  it('does not offer to delete a place an event or a stay uses', () => {
    const base = trip();
    const byEvent = { ...base, events: { ...base.events, z: ev('z', { date: D4, placeId: 'cand' }) } };
    const byBackup = { ...base, events: { ...base.events, z: ev('z', { placeId: 'cand', backupOf: 'a' }) } };
    const byStay = { ...base, stays: { ...base.stays, s2: { id: 's2', name: 'Second Inn', placeId: 'cand', checkIn: D5, nights: 1, cost: null, url: '', notes: '' } } };
    for (const state of [byEvent, byBackup, byStay]) {
      const menu = mapMenu(ctx({ state }), pins('place:cand'));
      expect(row(menu, 'delete')).toBeUndefined();
      expect(menu!.rows.at(-1)).toMatchObject({ kind: 'link', key: 'place:maps' });
    }
  });

  it('is headed "Untitled place" when the place has no name, with no second line when the pin has none', () => {
    const state = trip({ places: [...Object.values(trip().places).filter((p) => p.id !== 'cand'), place('cand', '  ', 35.05, 135.77)] });
    const stops = STOPS.map((s) => (s.id === 'place:cand' ? stop('place:cand', '', 35.05, 135.77) : s));
    expect(mapMenu(ctx({ state, stops }), pins('place:cand'))).toMatchObject({ title: 'Untitled place', detail: '' });
  });

  it('has no menu for a place that is gone, or a pin that is not on the map', () => {
    const state = trip({ places: Object.values(trip().places).filter((p) => p.id !== 'cand') });
    expect(mapMenu(ctx({ state }), pins('place:cand'))).toBeNull();
    expect(mapMenu(ctx({ stops: STOPS.filter((s) => s.id !== 'place:cand') }), pins('place:cand'))).toBeNull();
  });
});

describe("on an event's pin", () => {
  it('offers its transport, the other days, a backup, a copy, Google Maps, and taking it off the plan last', () => {
    const menu = mapMenu(ctx(), pins('b'));
    expect(menu).toMatchObject({ title: 'Tea House', detail: 'Stop 2, at 13:00' });
    expect(shape(menu)).toEqual([
      'open Open event',
      'transport Transport to here',
      'move Move to another day',
      'backup Add a backup',
      'copy Duplicate',
      'rule',
      'event:maps Open in Google Maps',
      'rule',
      'delete Take off the plan',
    ]);
    expect(row(menu, 'open')).toMatchObject({ action: { do: 'openEvent', id: 'b' } });
    expect(row(menu, 'transport')).toMatchObject({ action: { do: 'transport', owner: { kind: 'event', id: 'b' }, date: D2 } });
    expect(row(menu, 'backup')).toMatchObject({ action: { do: 'addBackup', id: 'b' } });
    expect(row(menu, 'copy')).toMatchObject({ action: { do: 'duplicate', id: 'b' } });
    expect(menu!.rows.at(-1)).toMatchObject({ kind: 'item', danger: true, action: { do: 'deleteEvent', id: 'b' } });
  });

  it('moves to any day but its own, whatever day the map is showing', () => {
    const moves = inner(mapMenu(ctx({ day: D4 }), pins('b')), 'move');
    expect(moves.title).toBe('Tea House');
    expect(moves.rows.map((r) => r.kind === 'item' && [r.label, r.action])).toEqual([
      ['Day 1 · Wed, May 1', { do: 'moveToDay', id: 'b', date: D1 }],
      ['Day 3 · Fri, May 3', { do: 'moveToDay', id: 'b', date: D3 }],
      ['Day 4 · Sat, May 4', { do: 'moveToDay', id: 'b', date: D4 }],
      ['Day 5 · Sun, May 5', { do: 'moveToDay', id: 'b', date: D5 }],
    ]);
  });

  it('offers transport to the first stop of a day from the stay it wakes in, and none where nothing comes before', () => {
    expect(row(mapMenu(ctx(), pins('a')), 'transport')).toMatchObject({ action: { owner: { kind: 'event', id: 'a' }, date: D2 } });
    // The 1st has no night before it in the trip: its first stop is where the day starts.
    expect(row(mapMenu(ctx({ day: D1 }), pins('first')), 'transport')).toBeUndefined();
  });

  it('for a backup, offers to use it instead or make it its own, and neither a move nor transport', () => {
    const menu = mapMenu(ctx(), pins('bk'));
    expect(menu).toMatchObject({ title: 'Rainy-day Museum', detail: 'Backup for Tea House' });
    expect(shape(menu)).toEqual([
      'open Open event',
      'use Use this instead',
      'free Make it its own event',
      'backup Add a backup',
      'copy Duplicate',
      'rule',
      'event:maps Open in Google Maps',
      'rule',
      'delete Take off the plan',
    ]);
    expect(row(menu, 'use')).toMatchObject({ action: { do: 'useBackup', id: 'bk' } });
    expect(row(menu, 'free')).toMatchObject({ action: { do: 'freeBackup', id: 'bk' } });
  });

  describe('offers transport to here where the plan has a row for it', () => {
    // Two stops on a day of their own: the second where `at` says, the first at a fixed spot.
    const FROM = { lat: 35, lng: 135.7 };
    function twoStops(at: { lat: number; lng: number }, saved = false): MenuContext {
      const state = trip({
        endDate: D1,
        places: [place('x', 'Noodle Shop', FROM.lat, FROM.lng), place('y', 'Sweet Shop', at.lat, at.lng)],
        events: [ev('x', { date: D1, pos: 'b', start: 720, end: 780, placeId: 'x' }), ev('y', { date: D1, pos: 'c', start: 800, end: 830, placeId: 'y', ...(saved ? { inbound: ownTransport('Walk') } : null) })],
        stays: [],
      });
      return ctx({ state, day: D1, stops: [stop('y', 'Sweet Shop', at.lat, at.lng)] });
    }
    const offered = (c: MenuContext) => row(mapMenu(c, pins('y')), 'transport') !== undefined;
    /** Whether the plan's day has a transport row. */
    const planned = (c: MenuContext) => buildDay(c.state, D1).sections.some((s) => s.entries.some((e) => e.rows.some((r) => r.kind === 'transport')));
    const km = (lat: number) => distanceKm(FROM, { lat, lng: FROM.lng });
    // The two latitudes north of FROM either side of TRAVEL_MIN_KM: as close to it as numbers go.
    let under = FROM.lat;
    let over = FROM.lat + 0.01;
    for (let mid = (under + over) / 2; mid !== under && mid !== over; mid = (under + over) / 2) {
      if (km(mid) >= TRAVEL_MIN_KM) over = mid;
      else under = mid;
    }

    it('the stretch reaches as far as the plan needs transport for', () => {
      expect(km(under)).toBeLessThan(TRAVEL_MIN_KM);
      expect(km(over)).toBeGreaterThanOrEqual(TRAVEL_MIN_KM);
      expect(km(over) - TRAVEL_MIN_KM).toBeLessThan(1e-9);
    });

    it('not for a step from the stop before at the same place, or less than the least the plan counts', () => {
      for (const at of [FROM, { lat: under, lng: FROM.lng }]) {
        const c = twoStops(at);
        expect(offered(c), `${km(at.lat)} km`).toBe(false);
        expect(planned(c)).toBe(false);
        // The stretch is there all the same: only the row is left out.
        expect(buildDay(c.state, D1).hops.map((h) => h.owner)).toEqual([{ kind: 'event', id: 'y' }]);
      }
    });

    it('for a stretch of that far or more', () => {
      for (const at of [{ lat: over, lng: FROM.lng }, { lat: 35.01, lng: FROM.lng }]) {
        const c = twoStops(at);
        expect(offered(c), `${km(at.lat)} km`).toBe(true);
        expect(planned(c)).toBe(true);
      }
    });

    it('for a short stretch with transport saved for it', () => {
      for (const at of [FROM, { lat: under, lng: FROM.lng }]) {
        const c = twoStops(at, true);
        expect(row(mapMenu(c, pins('y')), 'transport'), `${km(at.lat)} km`).toMatchObject({ action: { do: 'transport', owner: { kind: 'event', id: 'y' }, date: D1 } });
        expect(planned(c)).toBe(true);
      }
    });
  });

  it('has nowhere to move on a trip of one day, and is "Untitled place" when its pin has no title', () => {
    const state = trip({ endDate: D1, events: [ev('a', { date: D1, placeId: 'p1' })] });
    const menu = mapMenu(ctx({ state, stops: [stop('a', ' ', 35.01, 135.7)] }), pins('a'));
    expect(menu).toMatchObject({ title: 'Untitled place', detail: '' });
    expect(row(menu, 'move')).toBeUndefined();
  });

  it('has no menu for an event that is gone, or for a pin that is no event (a search result)', () => {
    const state = trip({ events: Object.values(trip().events).filter((e) => e.id !== 'b') });
    expect(mapMenu(ctx({ state }), pins('b'))).toBeNull();
    const result = stop('search:0', 'Golden Pavilion', 35.04, 135.73);
    expect(mapMenu(ctx({ stops: [...STOPS, result] }), pins('search:0'))).toBeNull();
    expect(mapMenu(ctx(), pins('nowhere'))).toBeNull();
  });
});

describe("on a stay's pin", () => {
  const withStay = (over: Partial<Stay>) => trip({ stays: [{ id: 'h', name: 'Riverside Inn', placeId: 'hotel', checkIn: D1, nights: 4, cost: null, url: '', notes: '', ...over }] });

  it('opens the stay and its link, and moves its pin', () => {
    const menu = mapMenu(ctx(), pins('stay:h'));
    expect(menu).toMatchObject({ title: 'Riverside Inn', detail: 'Stay, 4 nights' });
    expect(shape(menu)).toEqual(['open Open stay', "link Open the stay's link", 'move Move pin', 'rule', 'stay:maps Open in Google Maps']);
    expect(row(menu, 'open')).toMatchObject({ action: { do: 'openStay', id: 'h' } });
    expect(row(menu, 'link')).toMatchObject({ kind: 'link', href: 'https://inn.example/booking' });
    expect(row(menu, 'move')).toMatchObject({ action: { do: 'movePin', placeId: 'hotel' } });
  });

  it('offers the link only when it is a web address', () => {
    expect(row(mapMenu(ctx({ state: withStay({ url: '  HTTP://inn.example ' }) }), pins('stay:h')), 'link')).toMatchObject({ href: 'http://inn.example/' });
    for (const url of ['', 'inn.example/booking', 'javascript:alert(1)', 'ftp://inn.example', 'call the front desk']) {
      expect(row(mapMenu(ctx({ state: withStay({ url }) }), pins('stay:h')), 'link'), url).toBeUndefined();
    }
  });

  it('offers to move the pin only when the stay has a place that is there', () => {
    expect(row(mapMenu(ctx({ state: withStay({ placeId: null }) }), pins('stay:h')), 'move')).toBeUndefined();
    expect(row(mapMenu(ctx({ state: withStay({ placeId: 'gone' }) }), pins('stay:h')), 'move')).toBeUndefined();
  });

  it('is headed "Stay" when it has no name, and has no menu once it is gone', () => {
    expect(mapMenu(ctx({ state: withStay({ name: ' ' }) }), pins('stay:h'))!.title).toBe('Stay');
    expect(mapMenu(ctx({ state: trip({ stays: [] }) }), pins('stay:h'))).toBeNull();
  });
});

describe('on a pin that stands for several', () => {
  it('first asks which, each holding its own menu', () => {
    const menu = mapMenu(ctx(), pins('a', 'stay:h', 'place:cand'));
    expect(menu).toMatchObject({ title: '3 pins here', detail: '' });
    expect(menu!.rows.map((r) => r.kind === 'more' && [r.key, r.label, r.note])).toEqual([
      ['pin:a', 'Moss Garden', 'Stop 1, at 10:00'],
      ['pin:stay:h', 'Riverside Inn', 'Stay, 4 nights'],
      ['pin:place:cand', 'Sake Bar', 'Not planned'],
    ]);
    for (const id of ['a', 'stay:h', 'place:cand']) expect(inner(menu, `pin:${id}`)).toEqual(mapMenu(ctx(), pins(id)));
  });

  it('leaves out the pins with no menu: with one left it is that menu, with none there is no menu', () => {
    expect(mapMenu(ctx(), pins('a', 'ghost', 'stay:none'))).toEqual(mapMenu(ctx(), pins('a')));
    expect(mapMenu(ctx(), pins('ghost', 'a', 'place:gone'))).toEqual(mapMenu(ctx(), pins('a')));
    expect(mapMenu(ctx(), pins('ghost', 'place:gone', 'stay:none'))).toBeNull();
    expect(mapMenu(ctx(), pins())).toBeNull();
  });
});

describe("on a stretch's line", () => {
  it('is headed by the two ends, and offers to keep a way that was found for it', () => {
    const menu = mapMenu(ctx({ found: new Set(['event:b']) }), route('event:b'));
    expect(menu).toMatchObject({ title: 'To Tea House', detail: 'From Moss Garden' });
    expect(shape(menu)).toEqual(['open Open transport', 'keep Keep this route', 'rule', 'fit Fit route on the map']);
    expect(row(menu, 'open')).toMatchObject({ action: { do: 'transport', owner: { kind: 'event', id: 'b' }, date: D2 } });
    expect(row(menu, 'keep')).toMatchObject({ action: { do: 'keepRoute', stretch: 'event:b' } });
    expect(row(menu, 'fit')).toMatchObject({ action: { do: 'fitRoute', stretch: 'event:b' } });
  });

  it('offers neither keeping nor removing when nothing is saved and nothing was found', () => {
    // A way found for another stretch is not this one's.
    expect(shape(mapMenu(ctx({ found: new Set(['event:a']) }), route('event:b')))).toEqual(['open Open transport', 'rule', 'fit Fit route on the map']);
  });

  it('offers to remove the transport saved for it, found way or not', () => {
    const base = trip();
    const state = { ...base, events: { ...base.events, b: { ...base.events.b!, inbound: ownTransport('Taxi') } } };
    const menu = mapMenu(ctx({ state, found: new Set(['event:b']) }), route('event:b'));
    expect(shape(menu)).toEqual(['open Open transport', 'clear Remove transport', 'rule', 'fit Fit route on the map']);
    expect(row(menu, 'clear')).toMatchObject({ action: { do: 'clearTransport', owner: { kind: 'event', id: 'b' } } });
  });

  it("works for the day's own stretch, to the night's stay", () => {
    const menu = mapMenu(ctx({ found: new Set([`day:${D2}`]) }), route(`day:${D2}`));
    expect(menu).toMatchObject({ title: 'To Riverside Inn', detail: 'From Tea House' });
    expect(row(menu, 'open')).toMatchObject({ action: { do: 'transport', owner: { kind: 'day', date: D2 }, date: D2 } });
    expect(row(menu, 'keep')).toBeDefined();
  });

  it('calls an end with no name what its stop is called on the map: its category, else "Untitled"', () => {
    const state = trip({
      places: [place('x', '', 35.0, 135.7), place('y', '', 35.1, 135.8)],
      events: [ev('x', { title: '', start: 600, placeId: 'x' }), ev('y', { pos: 'n', title: '', categoryId: null, start: 700, placeId: 'y' })],
      stays: [],
    });
    expect(mapMenu(ctx({ state }), route('event:y'))).toMatchObject({ title: 'To Untitled', detail: 'From Activity' });
  });

  it('has no menu for a stretch that is not in the trip', () => {
    for (const stretch of ['event:ghost', 'event:first', 'day:2031-01-01', 'stay:h', 'nonsense', '']) expect(mapMenu(ctx(), route(stretch)), stretch).toBeNull();
  });
});

describe('while a place waits to be put on the map', () => {
  const waiting = trip({ places: [...Object.values(trip().places), place('lost', 'Hidden Shrine', null, null)] });

  it('offers only to put it where the menu was asked for, or to give up, wherever that was', () => {
    for (const spot of [bare, pins('b'), pins('ghost'), route('event:b'), route('nonsense')]) {
      const menu = mapMenu(ctx({ state: waiting, pinFor: 'lost' }), spot);
      expect(menu, spot.kind).toEqual({
        title: 'Hidden Shrine',
        detail: 'Not on the map yet',
        rows: [
          { kind: 'item', key: 'put', label: 'Put "Hidden Shrine" here', action: { do: 'putHere', placeId: 'lost', lat: spot.lat, lng: spot.lng } },
          { kind: 'item', key: 'cancel', label: 'Cancel', action: { do: 'cancelPin' } },
        ],
      });
    }
  });

  it('is "Untitled place" with no name, and moves a pin that is already on the map the same way', () => {
    const blank = trip({ places: [...Object.values(trip().places), place('lost', '', null, null)] });
    expect(mapMenu(ctx({ state: blank, pinFor: 'lost' }), bare)).toMatchObject({ title: 'Untitled place', rows: [{ label: 'Put this place here' }, {}] });
    expect(mapMenu(ctx({ pinFor: 'p1' }), bare)).toMatchObject({ title: 'Moss Garden', rows: [{ action: { do: 'putHere', placeId: 'p1' } }, {}] });
  });

  it('gives the usual menu when the place it waited for is gone', () => {
    expect(mapMenu(ctx({ pinFor: 'gone' }), bare)).toEqual(mapMenu(ctx(), bare));
  });
});

describe('on a trip that may only be looked at', () => {
  const look = (over: Partial<MenuContext> = {}) => ctx({ readOnly: true, ...over });
  /** Every action a menu and the lists it steps into offer. */
  const actions = (menu: MenuModel | null): string[] =>
    (menu?.rows ?? []).flatMap((r) => (r.kind === 'item' ? [r.action.do] : r.kind === 'more' ? actions(r.menu) : []));
  const CHANGES = new Set(['addPlace', 'addToDay', 'putHere', 'schedule', 'movePin', 'deletePlace', 'moveToDay', 'addBackup', 'duplicate', 'useBackup', 'freeBackup', 'deleteEvent', 'keepRoute', 'clearTransport']);

  it('offers on the bare map only what changes nothing: search, fit, the link out', () => {
    expect(shape(mapMenu(look(), bare))).toEqual(['near Search near here', 'fit Fit the day on the map', 'here:maps Open in Google Maps']);
    expect(mapMenu(look(), bare)).toMatchObject({ copy: '35.01235, 135.76789' });
    // Not even for a place that is open and not on the map yet.
    const lost = trip({ places: [...Object.values(trip().places), place('lost', 'Hidden Shrine', null, null)] });
    expect(row(mapMenu(look({ state: lost, openPlace: 'lost' }), bare), 'put')).toBeUndefined();
  });

  it("opens a pin's event, place or stay, and its transport, and links out", () => {
    expect(shape(mapMenu(look(), pins('place:cand')))).toEqual(['open Open place', 'rule', 'place:maps Open in Google Maps']);
    expect(shape(mapMenu(look(), pins('b')))).toEqual(['open Open event', 'transport Transport to here', 'rule', 'event:maps Open in Google Maps']);
    expect(shape(mapMenu(look(), pins('bk')))).toEqual(['open Open event', 'rule', 'event:maps Open in Google Maps']);
    expect(shape(mapMenu(look(), pins('stay:h')))).toEqual(['open Open stay', "link Open the stay's link", 'rule', 'stay:maps Open in Google Maps']);
  });

  it('opens and fits a route, with nothing to keep or take away', () => {
    const base = trip();
    const saved = { ...base, events: { ...base.events, b: { ...base.events.b!, inbound: ownTransport('Taxi') } } };
    expect(shape(mapMenu(look({ found: new Set(['event:b']) }), route('event:b')))).toEqual(['open Open transport', 'rule', 'fit Fit route on the map']);
    expect(shape(mapMenu(look({ state: saved }), route('event:b')))).toEqual(['open Open transport', 'rule', 'fit Fit route on the map']);
  });

  it('never offers a change, wherever it is asked for, even with a place waiting for its spot', () => {
    const waiting = trip({ places: [...Object.values(trip().places), place('lost', 'Hidden Shrine', null, null)] });
    for (const c of [look(), look({ scope: 'trip' }), look({ state: waiting, pinFor: 'lost', openPlace: 'lost' }), look({ found: new Set(['event:b', `day:${D2}`]) })]) {
      for (const spot of [bare, pins('a'), pins('b'), pins('bk'), pins('stay:h'), pins('place:cand'), pins('a', 'c'), route('event:b'), route(`day:${D2}`)]) {
        const offered = actions(mapMenu(c, spot));
        expect(offered.filter((a) => CHANGES.has(a)), `${spot.kind} ${JSON.stringify(spot)}`).toEqual([]);
      }
    }
  });
});
