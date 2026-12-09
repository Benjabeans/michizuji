import { describe, expect, it } from 'vitest';
import { orderDay } from '../src/day.ts';
import { isOrderKey } from '../src/order.ts';
import { encodePath } from '../src/route.ts';
import { DEFAULT_PARTS, NO_BOOKING } from '../src/types.ts';
import type { Category, DayPart, DayV3, EventRoute, Place, Stay, Transport, TripEventV1, TripEventV2, TripFile, TripFileV2, TripFileV3, TripStateV1, TripStateV2 } from '../src/types.ts';
import { readTripFile, upgradeState } from '../src/upgrade.ts';
import { validateState } from '../src/validate.ts';
import type { UpgradeNote } from '../src/upgrade.ts';

// ---------------------------------------------------------------------------------------------
// Small builders for version-1 trips (kept here on purpose: the shared helpers follow the new model).
// upgradeState brings a trip to version 2; readTripFile goes on to version 3 (see rename.test.ts) and then 4 (see arrive.test.ts).
// ---------------------------------------------------------------------------------------------

const PREV = '2030-05-01';
const DAY = '2030-05-02';
const NEXT = '2030-05-03';

const CATEGORIES: Category[] = [
  { id: 'activity', name: 'Activity', paint: 'blue' },
  { id: 'meal', name: 'Meal', paint: 'rust' },
  { id: 'transit', name: 'Transit', paint: 'teal' },
  { id: 'flight', name: 'Flight', paint: 'violet' },
];

function place(id: string, lat: number | null, lng: number | null, name = id, nameLocal = ''): Place {
  return { id, name, nameLocal, lat, lng, address: '', url: '', notes: '', located: lat === null ? 'none' : 'search' };
}

// Real spots, so distances are what they look like. "Near" is under 150 m.
const SHINJUKU_HOTEL = place('shinjuku-hotel', 35.6895, 139.6917, 'Shinjuku Hotel');
const SHINJUKU_CAFE = place('shinjuku-cafe', 35.6897, 139.6919, 'Cafe next door'); // ~30 m from the hotel
const TOKYO_ST = place('tokyo-st', 35.6812, 139.7671, 'Tokyo Station', '東京駅');
const MARUNOUCHI = place('marunouchi', 35.6815, 139.7668, 'Marunouchi Exit'); // ~40 m from Tokyo Station
const RAMEN = place('ramen', 35.6852, 139.7528, 'Ramen Street'); // ~1.4 km from Tokyo Station
const SENDAI_ST = place('sendai-st', 38.2601, 140.8822, 'Sendai Station');
const SENDAI_EXIT = place('sendai-exit', 38.2603, 140.8824, 'Sendai Station West Exit'); // ~30 m from Sendai Station
const GYUTAN = place('gyutan', 38.265, 140.87, 'Gyutan Lunch'); // ~1.2 km from Sendai Station
const SENDAI_HOTEL = place('sendai-hotel', 38.2629, 140.8796, 'Sendai Hotel');
const YAMAGATA_ST = place('yamagata-st', 38.2486, 140.3276, 'Yamagata Station');
const ZAO_ONSEN = place('zao-onsen', 38.1667, 140.4, 'Zao Onsen');
const NOWHERE = place('nowhere', null, null, 'Kyoto Station'); // not on the map yet
const NOWHERE_TO = place('nowhere-to', null, null, 'Osaka');

const ALL_PLACES = [SHINJUKU_HOTEL, SHINJUKU_CAFE, TOKYO_ST, MARUNOUCHI, RAMEN, SENDAI_ST, SENDAI_EXIT, GYUTAN, SENDAI_HOTEL, YAMAGATA_ST, ZAO_ONSEN, NOWHERE, NOWHERE_TO];

function ev(id: string, over: Partial<TripEventV1> = {}): TripEventV1 {
  return {
    id,
    date: DAY,
    pos: 'i',
    partId: null,
    start: null,
    end: null,
    estMin: null,
    title: id,
    titleLocal: '',
    categoryId: 'activity',
    placeId: null,
    toPlaceId: null,
    backupOf: null,
    cost: null,
    booking: NO_BOOKING,
    url: '',
    notes: '',
    ...over,
  };
}

/** A transit event. */
function leg(id: string, over: Partial<TripEventV1> = {}): TripEventV1 {
  return ev(id, { categoryId: 'transit', ...over });
}

function stay(id: string, placeId: string | null, checkIn: string, nights = 1): Stay {
  return { id, name: '', placeId, checkIn, nights, cost: null, url: '', notes: '' };
}

/** Wakes up in Shinjuku on DAY (the night before is there). */
const WAKE_SHINJUKU = stay('stay-shinjuku', SHINJUKU_HOTEL.id, PREV);
/** Sleeps in Sendai on DAY. */
const SLEEP_SENDAI = stay('stay-sendai', SENDAI_HOTEL.id, DAY);

function v1(events: TripEventV1[], stays: Stay[] = [], trip: Partial<TripStateV1['trip']> = {}, days: TripStateV1['days'] = {}): TripStateV1 {
  return {
    trip: {
      id: 't1',
      name: 'Test trip',
      tz: 'Asia/Tokyo',
      startDate: '2030-05-01',
      endDate: '2030-05-05',
      currency: 'JPY',
      usesParts: true,
      parts: DEFAULT_PARTS,
      categories: CATEGORIES,
      ...trip,
    },
    days,
    events: Object.fromEntries(events.map((e) => [e.id, e])),
    places: Object.fromEntries(ALL_PLACES.map((p) => [p.id, p])),
    stays: Object.fromEntries(stays.map((s) => [s.id, s])),
  };
}

const HM = (h: number, m = 0) => h * 60 + m;

/** Event ids of a day of the result, in display order (mains only). */
function order(state: TripStateV2, date = DAY): string[] {
  return orderDay(state, date).flatMap((g) => g.items.map((it) => it.event.id));
}

function onwardOf(state: TripStateV2, id: string): Transport | undefined {
  return state.events[id]?.onward;
}

function whats(notes: UpgradeNote[]): string[] {
  return notes.map((n) => n.what);
}

function transport(over: Partial<Transport> = {}): Transport {
  return { kind: 'own', title: '', start: null, end: null, estMin: null, route: null, cost: null, booking: NO_BOOKING, notes: '', ...over };
}

function savedRoute(from: Place, to: Place, date = DAY): EventRoute {
  return {
    source: 'transitous',
    date,
    from: { lat: from.lat!, lng: from.lng! },
    to: { lat: to.lat!, lng: to.lng! },
    legs: [
      {
        mode: 'fast-rail',
        line: 'Tohoku Shinkansen',
        code: '',
        toward: 'Sendai',
        operator: 'JR East',
        from: 'Tokyo',
        to: 'Sendai',
        start: HM(9),
        end: HM(11),
        stops: 2,
        color: null,
        path: encodePath([
          [from.lat!, from.lng!],
          [to.lat!, to.lng!],
        ]),
      },
    ],
  };
}

const EVENT_KEYS = ['id', 'date', 'pos', 'partId', 'start', 'end', 'estMin', 'title', 'titleLocal', 'categoryId', 'placeId', 'onward', 'backupOf', 'cost', 'booking', 'url', 'notes'];
const DAY_KEYS = ['date', 'label', 'notes', 'onward'];

/** What makes a version-2 state (what upgradeState gives) hold together; an empty list when it does. */
function problems(s: TripStateV2): string[] {
  const out: string[] = [];
  const cats = new Set(s.trip.categories.map((c) => c.id));
  if (cats.size === 0) out.push('no categories');
  if (cats.has('transit') || cats.has('flight')) out.push('old categories left');
  const keys = new Map<string, Set<string>>();
  for (const [id, e] of Object.entries(s.events)) {
    if (e.id !== id) out.push(`${id}: stored under another id`);
    for (const k of Object.keys(e)) if (!EVENT_KEYS.includes(k)) out.push(`${id}: has ${k}`);
    if (!cats.has(e.categoryId)) out.push(`${id}: category ${e.categoryId}`);
    if (e.placeId !== null && !s.places[e.placeId]) out.push(`${id}: place ${e.placeId}`);
    if (!isOrderKey(e.pos)) out.push(`${id}: pos ${e.pos}`);
    const seen = keys.get(e.date) ?? new Set<string>();
    if (seen.has(e.pos)) out.push(`${id}: pos ${e.pos} used twice on ${e.date}`);
    seen.add(e.pos);
    keys.set(e.date, seen);
    if (e.backupOf !== null) {
      const main = s.events[e.backupOf];
      if (!main) out.push(`${id}: backs up missing ${e.backupOf}`);
      else if (main.backupOf !== null || main.date !== e.date) out.push(`${id}: backs up ${e.backupOf}, not a main of its day`);
    }
  }
  for (const [date, d] of Object.entries(s.days)) {
    if (d.date !== date) out.push(`day ${date}: says ${d.date}`);
    for (const k of Object.keys(d)) if (!DAY_KEYS.includes(k)) out.push(`day ${date}: has ${k}`);
  }
  return out;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

// ---------------------------------------------------------------------------------------------

describe('upgradeState: errands', () => {
  it('turns a transit event at a place with no destination and no length into an ordinary stop', () => {
    const { state, report } = upgradeState(
      v1([leg('bags', { title: 'Store luggage at Tokyo Station', placeId: TOKYO_ST.id, partId: 'morning' })], [WAKE_SHINJUKU]),
    );
    const bags = state.events.bags!;
    expect(bags.categoryId).toBe('activity');
    expect(bags.placeId).toBe(TOKYO_ST.id);
    expect(bags.onward).toBeUndefined();
    expect(state.days[DAY]).toBeUndefined();
    expect(report.notes).toEqual([
      {
        date: DAY,
        title: 'Store luggage at Tokyo Station',
        what: 'stop',
        text: 'Store luggage at Tokyo Station is now an ordinary stop at Tokyo Station: it is something done there, not a way of getting somewhere.',
      },
    ]);
  });

  it('counts an untimed one with a rough length as an errand too (no known end)', () => {
    const { state, report } = upgradeState(v1([leg('walk', { placeId: TOKYO_ST.id, estMin: 20, partId: 'morning' })], [WAKE_SHINJUKU]));
    expect(state.events.walk!.categoryId).toBe('activity');
    expect(whats(report.notes)).toEqual(['stop']);
  });

  it('treats a timed one at a place as a ride, not an errand', () => {
    const { state, report } = upgradeState(v1([leg('train', { placeId: TOKYO_ST.id, start: HM(9), end: HM(10) })], [WAKE_SHINJUKU]));
    expect(state.events.train).toBeUndefined();
    expect(onwardOf(state, 'train-from')?.title).toBe('train');
    expect(whats(report.notes)).toEqual(['waypoint', 'transport']);
  });

  it('makes an errand the point the next ride leaves from', () => {
    const { state } = upgradeState(
      v1(
        [
          leg('bags', { placeId: TOKYO_ST.id, start: null, partId: 'morning', pos: 'a' }),
          leg('train', { title: 'Shinkansen', start: HM(12), end: HM(14) }),
        ],
        [WAKE_SHINJUKU],
      ),
    );
    expect(onwardOf(state, 'bags')?.title).toBe('Shinkansen');
    expect(state.days[DAY]).toBeUndefined();
  });
});

describe('upgradeState: where a ride leaves from', () => {
  it('attaches to the previous stop when its From is there', () => {
    const { state, report } = upgradeState(
      v1([
        ev('museum', { placeId: MARUNOUCHI.id, start: HM(8), end: HM(9), pos: 'a' }),
        leg('shink', { title: 'Shinkansen', placeId: TOKYO_ST.id, start: HM(9, 30), end: HM(11), pos: 'i' }),
        ev('lunch', { placeId: GYUTAN.id, start: HM(12), pos: 'r' }),
      ]),
    );
    expect(state.events.shink).toBeUndefined();
    expect(state.events['shink-from']).toBeUndefined();
    expect(onwardOf(state, 'museum')).toMatchObject({ kind: 'own', title: 'Shinkansen', start: HM(9, 30), end: HM(11) });
    expect(report.notes).toEqual([{ date: DAY, title: 'Shinkansen', what: 'transport', text: 'Shinkansen is now the transport from Marunouchi Exit to Gyutan Lunch.' }]);
  });

  it("attaches to the day when its From is the morning's stay, creating the day entry", () => {
    const { state, report } = upgradeState(
      v1([leg('taxi', { title: 'Taxi', placeId: SHINJUKU_CAFE.id, start: HM(8), end: HM(8, 30) }), ev('museum', { placeId: TOKYO_ST.id, start: HM(9) })], [WAKE_SHINJUKU]),
    );
    expect(state.days[DAY]).toEqual({ date: DAY, label: '', notes: '', onward: expect.objectContaining({ title: 'Taxi', start: HM(8) }) });
    expect(state.events['taxi-from']).toBeUndefined();
    expect(report.notes.map((n) => n.text)).toEqual(['Taxi is now the transport from Shinjuku Hotel to Tokyo Station.']);
  });

  it('keeps what a day entry already has when giving it a transport', () => {
    const { state } = upgradeState(
      v1([leg('taxi', { title: 'Taxi', start: HM(8), end: HM(8, 30) })], [WAKE_SHINJUKU], {}, { [DAY]: { date: DAY, label: 'Tokyo → Sendai', notes: 'Early start' } }),
    );
    expect(state.days[DAY]).toEqual({ date: DAY, label: 'Tokyo → Sendai', notes: 'Early start', onward: expect.objectContaining({ title: 'Taxi' }) });
  });

  it('adds a stop at its From, in its slot, when the day is somewhere else', () => {
    const { state, report } = upgradeState(
      v1(
        [
          ev('breakfast', { placeId: SHINJUKU_CAFE.id, start: HM(7), end: HM(8), pos: 'a' }),
          leg('shink', { title: 'Shinkansen', placeId: TOKYO_ST.id, start: HM(9), end: HM(11), pos: 'i', partId: 'morning' }),
          ev('lunch', { placeId: SENDAI_ST.id, start: HM(11, 30), pos: 'r' }),
        ],
        [WAKE_SHINJUKU],
      ),
    );
    const from = state.events['shink-from']!;
    expect(from).toEqual({
      id: 'shink-from',
      date: DAY,
      pos: 'i',
      partId: 'morning',
      start: HM(9),
      end: null,
      estMin: null,
      title: 'Tokyo Station',
      titleLocal: '',
      categoryId: 'activity',
      placeId: TOKYO_ST.id,
      onward: expect.objectContaining({ title: 'Shinkansen' }),
      backupOf: null,
      cost: null,
      booking: NO_BOOKING,
      url: '',
      notes: '',
    });
    expect(onwardOf(state, 'breakfast')).toBeUndefined();
    expect(order(state)).toEqual(['breakfast', 'shink-from', 'lunch']);
    expect(report.notes).toEqual([
      { date: DAY, title: 'Shinkansen', what: 'waypoint', text: 'Tokyo Station was added as a stop so that Shinkansen has somewhere to leave from.' },
      { date: DAY, title: 'Shinkansen', what: 'transport', text: 'Shinkansen is now the transport from Tokyo Station to Sendai Station.' },
    ]);
  });

  it('adds a stop at its From when nothing comes before it (no stay, first event)', () => {
    const { state } = upgradeState(v1([leg('shink', { placeId: TOKYO_ST.id, start: HM(9), end: HM(11) })]));
    expect(state.events['shink-from']!.placeId).toBe(TOKYO_ST.id);
    expect(onwardOf(state, 'shink-from')?.title).toBe('shink');
    expect(state.days[DAY]).toBeUndefined();
  });

  it('attaches a ride with no places to the stay of the night before', () => {
    const { state, report } = upgradeState(v1([leg('taxi', { title: 'Taxi', start: HM(8), end: HM(8, 30) })], [WAKE_SHINJUKU]));
    expect(state.days[DAY]!.onward).toMatchObject({ title: 'Taxi' });
    expect(Object.keys(state.events)).toEqual([]);
    expect(report.notes[0]!.text).toBe('Taxi is now the transport leaving Shinjuku Hotel.');
  });

  it('names a stay by its own name when it has one', () => {
    const named = { ...WAKE_SHINJUKU, name: 'Hotel Gracery' };
    const { report } = upgradeState(v1([leg('taxi', { title: 'Taxi', start: HM(8), end: HM(8, 30) })], [named, SLEEP_SENDAI]));
    expect(report.notes[0]!.text).toBe('Taxi is now the transport from Hotel Gracery to Sendai Hotel.');
  });
});

describe('upgradeState: where a ride arrives', () => {
  it('adds nothing when the next stop is at its To', () => {
    const { state, report } = upgradeState(
      v1(
        [
          leg('shink', { title: 'Shinkansen', placeId: SHINJUKU_HOTEL.id, toPlaceId: SENDAI_ST.id, start: HM(9), end: HM(11), pos: 'i' }),
          ev('meet', { placeId: SENDAI_EXIT.id, start: HM(11, 15), pos: 'r' }),
        ],
        [WAKE_SHINJUKU],
      ),
    );
    expect(state.days[DAY]!.onward!.title).toBe('Shinkansen');
    expect(Object.keys(state.events)).toEqual(['meet']);
    expect(whats(report.notes)).toEqual(['transport']);
    expect(report.notes[0]!.text).toBe('Shinkansen is now the transport from Shinjuku Hotel to Sendai Station West Exit.');
  });

  it("adds nothing when nothing follows and the night's stay is at its To", () => {
    const { state, report } = upgradeState(
      v1([leg('shink', { title: 'Shinkansen', toPlaceId: SENDAI_HOTEL.id, start: HM(9), end: HM(11) })], [WAKE_SHINJUKU, SLEEP_SENDAI]),
    );
    expect(Object.keys(state.events)).toEqual([]);
    expect(state.days[DAY]!.onward!.title).toBe('Shinkansen');
    expect(report.notes[0]!.text).toBe('Shinkansen is now the transport from Shinjuku Hotel to Sendai Hotel.');
  });

  it("adds a stop at its To, in its slot and at its arrival time, when neither the next stop nor the night's stay is there", () => {
    const { state, report } = upgradeState(
      v1(
        [
          leg('shink', { title: 'Shinkansen', toPlaceId: SENDAI_ST.id, start: HM(9), end: HM(11), pos: 'i' }),
          ev('lunch', { placeId: GYUTAN.id, start: HM(12), pos: 'r' }),
        ],
        [WAKE_SHINJUKU, SLEEP_SENDAI],
      ),
    );
    const to = state.events['shink-to']!;
    expect(to).toMatchObject({ date: DAY, pos: 'i', start: HM(11), end: null, placeId: SENDAI_ST.id, title: 'Sendai Station', categoryId: 'activity', partId: 'morning' });
    expect(to.onward).toBeUndefined();
    expect(state.days[DAY]!.onward!.title).toBe('Shinkansen');
    expect(order(state)).toEqual(['shink-to', 'lunch']);
    expect(report.notes).toEqual([
      { date: DAY, title: 'Shinkansen', what: 'transport', text: 'Shinkansen is now the transport from Shinjuku Hotel to Sendai Station.' },
      { date: DAY, title: 'Shinkansen', what: 'waypoint', text: 'Sendai Station was added as a stop so that Shinkansen has somewhere to arrive.' },
    ]);
  });

  it('adds stops at both ends, the To one straight after the From one', () => {
    const { state, report } = upgradeState(
      v1(
        [
          ev('breakfast', { placeId: SHINJUKU_CAFE.id, start: HM(7), pos: 'a' }),
          leg('shink', { title: 'Shinkansen', placeId: TOKYO_ST.id, toPlaceId: SENDAI_ST.id, start: HM(9), end: HM(11), pos: 'i' }),
          ev('lunch', { placeId: GYUTAN.id, start: HM(12), pos: 'j' }),
        ],
        [WAKE_SHINJUKU],
      ),
    );
    const from = state.events['shink-from']!;
    const to = state.events['shink-to']!;
    expect(from.pos).toBe('i');
    expect(to.pos > 'i' && to.pos < 'j').toBe(true);
    expect(order(state)).toEqual(['breakfast', 'shink-from', 'shink-to', 'lunch']);
    expect(from.onward!.title).toBe('Shinkansen');
    expect(whats(report.notes)).toEqual(['waypoint', 'transport', 'waypoint']);
    expect(problems(state)).toEqual([]);
  });

  it('gives the To stop no time when the ride has none or arrives after midnight', () => {
    const untimed = upgradeState(v1([leg('bus', { toPlaceId: SENDAI_ST.id, partId: 'evening', estMin: 300 })], [WAKE_SHINJUKU]));
    expect(untimed.state.events['bus-to']).toMatchObject({ start: null, partId: 'evening' });

    const overnight = upgradeState(v1([leg('night-bus', { toPlaceId: SENDAI_ST.id, start: HM(23), end: HM(23) + 360 })], [WAKE_SHINJUKU]));
    expect(overnight.state.events['night-bus-to']).toMatchObject({ start: null, partId: 'night' });
    expect(order(overnight.state)).toEqual(['night-bus-to']);
  });

  it('uses a rough length for the arrival time when there is no end', () => {
    const { state } = upgradeState(v1([leg('bus', { toPlaceId: SENDAI_ST.id, start: HM(9), estMin: 90 })], [WAKE_SHINJUKU]));
    expect(state.events['bus-to']!.start).toBe(HM(10, 30));
  });

  it('looks past a later ride for the next stop, so a change of trains makes one stop', () => {
    const { state, report } = upgradeState(
      v1(
        [
          leg('taxi', { title: 'Taxi', toPlaceId: TOKYO_ST.id, start: HM(8), end: HM(8, 30), pos: 'a' }),
          leg('shink', { title: 'Shinkansen', placeId: MARUNOUCHI.id, toPlaceId: SENDAI_ST.id, start: HM(9), end: HM(11), pos: 'i' }),
          ev('lunch', { placeId: GYUTAN.id, start: HM(12), pos: 'r' }),
        ],
        [WAKE_SHINJUKU],
      ),
    );
    expect(state.days[DAY]!.onward!.title).toBe('Taxi');
    expect(onwardOf(state, 'taxi-to')!.title).toBe('Shinkansen');
    expect(state.events['shink-from']).toBeUndefined();
    expect(order(state)).toEqual(['taxi-to', 'shink-to', 'lunch']);
    expect(report.notes.map((n) => n.text)).toEqual([
      'Taxi is now the transport from Shinjuku Hotel to Tokyo Station.',
      'Tokyo Station was added as a stop so that Taxi has somewhere to arrive.',
      'Shinkansen is now the transport from Tokyo Station to Sendai Station.',
      'Sendai Station was added as a stop so that Shinkansen has somewhere to arrive.',
    ]);
  });

  it('counts an errand after the ride as the next stop', () => {
    const { state } = upgradeState(
      v1(
        [
          leg('shink', { toPlaceId: SENDAI_ST.id, start: HM(9), end: HM(11), pos: 'i' }),
          leg('lockers', { placeId: SENDAI_EXIT.id, partId: 'midday', pos: 'r' }),
        ],
        [WAKE_SHINJUKU],
      ),
    );
    expect(state.events['shink-to']).toBeUndefined();
    expect(state.events.lockers!.categoryId).toBe('activity');
  });
});

describe('upgradeState: rides that no stretch can take', () => {
  it('keeps a ride as a plain event when its stretch already had a transport in the file, saying why', () => {
    const days = { [DAY]: { date: DAY, label: '', notes: '', onward: transport({ title: 'Taxi' }) } as Omit<DayV3, 'onward'> };
    const { state, report } = upgradeState(
      v1(
        [leg('shink', { title: 'Shinkansen', start: HM(9), end: HM(11), pos: 'i' }), ev('lunch', { placeId: GYUTAN.id, start: HM(12), pos: 'r' })],
        [WAKE_SHINJUKU],
        {},
        days,
      ),
    );
    expect(state.days[DAY]!.onward).toEqual(transport({ title: 'Taxi' }));
    expect(state.events.shink).toMatchObject({ categoryId: 'activity', start: HM(9), end: HM(11), title: 'Shinkansen' });
    expect(state.events.shink!.onward).toBeUndefined();
    expect(report.notes).toEqual([
      {
        date: DAY,
        title: 'Shinkansen',
        what: 'kept',
        text: 'Shinkansen is kept as a plain event: the stretch leaving Shinjuku Hotel already has Taxi as its transport.',
      },
    ]);
  });

  it('keeps such a ride with its From as a stop there, so the next ride leaves from it', () => {
    const days = { [DAY]: { date: DAY, label: '', notes: '', onward: transport({ title: 'Taxi' }) } as Omit<DayV3, 'onward'> };
    const { state } = upgradeState(
      v1(
        [
          leg('walk', { title: 'Walk', placeId: SHINJUKU_CAFE.id, start: HM(8, 40), end: HM(8, 50), pos: 'i' }),
          leg('bus', { title: 'Bus', start: HM(9), end: HM(10), pos: 'r' }),
        ],
        [WAKE_SHINJUKU],
        {},
        days,
      ),
    );
    expect(state.events.walk).toMatchObject({ placeId: SHINJUKU_CAFE.id, categoryId: 'activity' });
    expect(onwardOf(state, 'walk')!.title).toBe('Bus');
  });

  it('keeps a ride with no places when nothing on the map comes before it', () => {
    const { state, report } = upgradeState(v1([leg('flight', { title: 'Flight to Tokyo', categoryId: 'flight', start: HM(10), end: HM(14) })]));
    expect(state.events.flight).toMatchObject({ categoryId: 'activity', start: HM(10), end: HM(14) });
    expect(report.notes).toEqual([
      {
        date: DAY,
        title: 'Flight to Tokyo',
        what: 'kept',
        text: 'Flight to Tokyo is kept as a plain event: nothing on the map comes before it that day, so it has nowhere to leave from.',
      },
    ]);
  });

  it('still puts the To of a kept ride on the line, so the next ride has somewhere to leave from', () => {
    const { state, report } = upgradeState(
      v1([
        leg('flight', { title: 'Flight to Tokyo', categoryId: 'flight', toPlaceId: TOKYO_ST.id, start: HM(10), end: HM(14), pos: 'i' }),
        leg('nex', { title: "N'EX", start: HM(15), end: HM(16), pos: 'r' }),
      ]),
    );
    expect(state.events.flight).toMatchObject({ categoryId: 'activity', pos: 'i' });
    const arrival = state.events['flight-to']!;
    expect(arrival).toMatchObject({ placeId: TOKYO_ST.id, start: HM(14) });
    expect(arrival.pos > 'i' && arrival.pos < 'r').toBe(true);
    expect(arrival.onward!.title).toBe("N'EX");
    expect(whats(report.notes)).toEqual(['kept', 'waypoint', 'transport']);
    expect(problems(state)).toEqual([]);
  });

  it('keeps a ride with nothing located on a day without a stay', () => {
    const { state, report } = upgradeState(v1([leg('bus', { start: HM(9), end: HM(10) })]));
    expect(state.events.bus!.categoryId).toBe('activity');
    expect(whats(report.notes)).toEqual(['kept']);
  });
});

describe('upgradeState: rides back to back', () => {
  const lunch = ev('lunch', { placeId: GYUTAN.id, start: HM(12), pos: 'r' });

  it('joins the second ride into the transport the first one made', () => {
    const { state, report } = upgradeState(
      v1(
        [
          leg('taxi', { title: 'Taxi', start: HM(8), end: HM(8, 30), pos: 'a' }),
          leg('shink', { title: 'Shinkansen', start: HM(9), end: HM(11), pos: 'i' }),
          lunch,
        ],
        [WAKE_SHINJUKU],
      ),
    );
    expect(state.days[DAY]!.onward).toEqual(transport({ title: 'Taxi, then Shinkansen', start: HM(8), end: HM(11) }));
    expect(Object.keys(state.events)).toEqual(['lunch']);
    expect(report.notes).toEqual([
      { date: DAY, title: 'Taxi', what: 'transport', text: 'Taxi is now the transport from Shinjuku Hotel to Gyutan Lunch.' },
      { date: DAY, title: 'Shinkansen', what: 'transport', text: 'Shinkansen was joined to Taxi: together they are the transport from Shinjuku Hotel to Gyutan Lunch.' },
    ]);
  });

  it('joins a ride whose From is where the day already is', () => {
    const { state } = upgradeState(
      v1(
        [
          leg('taxi', { title: 'Taxi', start: HM(8), end: HM(8, 30), pos: 'a' }),
          leg('walk', { title: 'Walk', placeId: SHINJUKU_CAFE.id, start: HM(8, 40), end: HM(8, 50), pos: 'i' }),
          lunch,
        ],
        [WAKE_SHINJUKU],
      ),
    );
    expect(state.days[DAY]!.onward!.title).toBe('Taxi, then Walk');
    expect(state.events.walk).toBeUndefined();
  });

  it('joins three in a row, one note each', () => {
    const { state, report } = upgradeState(
      v1(
        [
          leg('a', { title: 'Taxi', start: HM(8), end: HM(8, 30), pos: 'a' }),
          leg('b', { title: 'Shinkansen', start: HM(9), end: HM(11), pos: 'b' }),
          leg('c', { title: 'Bus', start: HM(11, 10), end: HM(11, 40), pos: 'c' }),
          lunch,
        ],
        [WAKE_SHINJUKU],
      ),
    );
    expect(state.days[DAY]!.onward).toMatchObject({ title: 'Taxi, then Shinkansen, then Bus', start: HM(8), end: HM(11, 40) });
    expect(report.notes.map((n) => n.text)).toEqual([
      'Taxi is now the transport from Shinjuku Hotel to Gyutan Lunch.',
      'Shinkansen was joined to Taxi: together they are the transport from Shinjuku Hotel to Gyutan Lunch.',
      'Bus was joined to Taxi, then Shinkansen: together they are the transport from Shinjuku Hotel to Gyutan Lunch.',
    ]);
  });

  it("keeps the first ride's end when the second has none after the start, and the first's rough length", () => {
    const noEnd = upgradeState(v1([leg('a', { title: 'Taxi', start: HM(8), estMin: 30, pos: 'a' }), leg('b', { title: 'Train', partId: 'morning', pos: 'b' })], [WAKE_SHINJUKU]));
    expect(noEnd.state.days[DAY]!.onward).toMatchObject({ start: HM(8), end: null, estMin: 30 });

    const roughEnd = upgradeState(v1([leg('a', { title: 'Taxi', start: HM(8), end: HM(8, 30), pos: 'a' }), leg('b', { title: 'Train', start: HM(9), estMin: 45, pos: 'b' })], [WAKE_SHINJUKU]));
    expect(roughEnd.state.days[DAY]!.onward).toMatchObject({ start: HM(8), end: HM(9, 45), estMin: null });

    const untimedFirst = upgradeState(
      v1([leg('a', { title: 'Taxi', partId: 'morning', estMin: 20, pos: 'a' }), leg('b', { title: 'Train', start: HM(9), end: HM(10), pos: 'b' })], [WAKE_SHINJUKU]),
    );
    expect(untimedFirst.state.days[DAY]!.onward).toMatchObject({ title: 'Taxi, then Train', start: null, end: null, estMin: 20 });
  });

  it('leaves an empty title out of the joined one', () => {
    const { state, report } = upgradeState(v1([leg('a', { title: '', start: HM(8), pos: 'a' }), leg('b', { title: 'Train', start: HM(9), pos: 'b' })], [WAKE_SHINJUKU]));
    expect(state.days[DAY]!.onward!.title).toBe('Train');
    expect(report.notes[1]!.text).toBe('Train was joined to a ride with no title: together they are the transport leaving Shinjuku Hotel.');
  });

  it("takes the second's cost and booking where the first has none", () => {
    const cost = { amount: 1200, currency: 'JPY', perPerson: true };
    const booking = { status: 'booked' as const, dueAt: null, ref: 'ABC', party: 2, note: '' };
    const { state } = upgradeState(v1([leg('a', { title: 'Taxi', start: HM(8), pos: 'a' }), leg('b', { title: 'Train', start: HM(9), cost, booking, pos: 'b' })], [WAKE_SHINJUKU]));
    expect(state.days[DAY]!.onward).toMatchObject({ cost, booking, notes: '' });
  });

  it("keeps the first's cost and booking, and writes the second's into the notes", () => {
    const { state } = upgradeState(
      v1(
        [
          leg('a', { title: 'Taxi', start: HM(8), pos: 'a', notes: 'Ask for a van', cost: { amount: 3000, currency: 'JPY', perPerson: false }, booking: { ...NO_BOOKING, status: 'needed' } }),
          leg('b', {
            title: 'JR train to Yamagata Station',
            start: HM(9),
            pos: 'b',
            notes: 'Car 3',
            url: 'https://example.com/jr',
            cost: { amount: 1200, currency: 'JPY', perPerson: true },
            booking: { status: 'booked', dueAt: null, ref: 'XY12', party: null, note: 'window' },
          }),
        ],
        [WAKE_SHINJUKU],
      ),
    );
    const t = state.days[DAY]!.onward!;
    expect(t.cost).toEqual({ amount: 3000, currency: 'JPY', perPerson: false });
    expect(t.booking).toEqual({ ...NO_BOOKING, status: 'needed' });
    expect(t.notes).toBe('Ask for a van\nJR train to Yamagata Station: Car 3\nJR train to Yamagata Station: ¥1,200 each, booked, ref XY12, window\nhttps://example.com/jr');
  });

  it("keeps what was typed beside the first's booking of 'none' when the second's replaces it", () => {
    const { state } = upgradeState(
      v1(
        [
          leg('a', { title: 'Taxi', start: HM(8), pos: 'a', booking: { ...NO_BOOKING, ref: 'cab 7' } }),
          leg('b', { title: 'Train', start: HM(9), pos: 'b', booking: { ...NO_BOOKING, status: 'booked' } }),
        ],
        [WAKE_SHINJUKU],
      ),
    );
    expect(state.days[DAY]!.onward).toMatchObject({ booking: { ...NO_BOOKING, status: 'booked' }, notes: 'Taxi: ref cab 7' });
  });

  it('never keeps a saved route on a joined transport, and says so once', () => {
    const { state, report } = upgradeState(
      v1([
        ev('museum', { placeId: TOKYO_ST.id, start: HM(8), pos: 'a' }),
        leg('shink', { title: 'Shinkansen', start: HM(9), end: HM(11), pos: 'i', route: savedRoute(TOKYO_ST, SENDAI_ST) }),
        leg('bus', { title: 'Bus', start: HM(11, 10), end: HM(11, 30), pos: 'j' }),
        ev('lunch', { placeId: SENDAI_ST.id, start: HM(12), pos: 'r' }),
      ]),
    );
    expect(onwardOf(state, 'museum')).toMatchObject({ kind: 'own', route: null, title: 'Shinkansen, then Bus' });
    expect(report.notes.map((n) => n.text)).toEqual([
      'Shinkansen is now the transport from Tokyo Station to Sendai Station.',
      'Bus was joined to Shinkansen: together they are the transport from Tokyo Station to Sendai Station. A saved route could not be kept, since the rides are now one transport.',
    ]);
  });

  it("frees the second ride's backups", () => {
    const { state, report } = upgradeState(
      v1(
        [leg('a', { title: 'Taxi', start: HM(8), pos: 'a' }), leg('b', { title: 'Train', start: HM(9), pos: 'b' }), ev('alt', { title: 'Bus', backupOf: 'b', pos: 'c' })],
        [WAKE_SHINJUKU],
      ),
    );
    expect(state.events.alt!.backupOf).toBeNull();
    expect(report.notes[1]!.text).toBe('Train was joined to Taxi: together they are the transport leaving Shinjuku Hotel. Its backup Bus is now a plain event.');
  });

  it("adds the second ride's To as a stop at the joined arrival time", () => {
    const { state, report } = upgradeState(
      v1(
        [
          leg('a', { title: 'Check out, head to the station', placeId: SHINJUKU_CAFE.id, start: HM(10, 15), end: HM(10, 45), pos: 'a' }),
          leg('b', { title: 'JR train', toPlaceId: TOKYO_ST.id, start: HM(10, 55), end: HM(11, 25), pos: 'b' }),
          lunch,
        ],
        [WAKE_SHINJUKU],
      ),
    );
    expect(state.days[DAY]!.onward).toMatchObject({ title: 'Check out, head to the station, then JR train', start: HM(10, 15), end: HM(11, 25) });
    expect(state.events['b-to']).toMatchObject({ placeId: TOKYO_ST.id, start: HM(11, 25), pos: 'b' });
    expect(order(state)).toEqual(['b-to', 'lunch']);
    expect(report.notes.map((n) => n.text)).toEqual([
      'Check out, head to the station is now the transport from Shinjuku Hotel to Tokyo Station.',
      'JR train was joined to Check out, head to the station: together they are the transport from Shinjuku Hotel to Tokyo Station.',
      'Tokyo Station was added as a stop so that JR train has somewhere to arrive.',
    ]);
  });

  it('does not join across a stop: the ride after it leaves from that stop', () => {
    const { state } = upgradeState(
      v1([leg('a', { title: 'Taxi', start: HM(8), pos: 'a' }), ev('museum', { placeId: TOKYO_ST.id, start: HM(9), pos: 'b' }), leg('b', { title: 'Train', start: HM(10), pos: 'c' })], [WAKE_SHINJUKU]),
    );
    expect(state.days[DAY]!.onward!.title).toBe('Taxi');
    expect(onwardOf(state, 'museum')!.title).toBe('Train');
  });
});

describe('upgradeState: errands under "any time" at a stop the day passes through', () => {
  // Shinjuku hotel → Tokyo Station (where the Shinkansen leaves) → Gyutan in Sendai, with luggage under "any time".
  const tokyoDay = (extra: TripEventV1[] = [], trip: Partial<TripStateV1['trip']> = {}) =>
    v1(
      [
        leg('taxi', { title: 'Taxi', toPlaceId: TOKYO_ST.id, start: HM(9), end: HM(9, 30), pos: 'a' }),
        leg('shink', { title: 'Shinkansen', placeId: TOKYO_ST.id, start: HM(12), end: HM(14), pos: 'm' }),
        ev('dinner', { placeId: GYUTAN.id, start: HM(18), pos: 's' }),
        ...extra,
      ],
      [WAKE_SHINJUKU],
      trip,
    );
  const bags = (id = 'bags', over: Partial<TripEventV1> = {}) => leg(id, { title: 'Store luggage at Tokyo Station', placeId: MARUNOUCHI.id, pos: 'z', ...over });

  it('moves it straight after the first stop there and hands it that stop\'s transport', () => {
    const { state, report } = upgradeState(tokyoDay([bags()]));
    expect(order(state)).toEqual(['taxi-to', 'bags', 'dinner']);
    const moved = state.events.bags!;
    expect(moved).toMatchObject({ partId: 'morning', start: null, categoryId: 'activity' });
    expect(moved.pos > 'a' && moved.pos < 'm').toBe(true);
    expect(moved.onward!.title).toBe('Shinkansen');
    expect(onwardOf(state, 'taxi-to')).toBeUndefined();
    expect(report.notes.map((n) => [n.what, n.text])).toEqual([
      ['transport', 'Taxi is now the transport from Shinjuku Hotel to Tokyo Station.'],
      ['waypoint', 'Tokyo Station was added as a stop so that Taxi has somewhere to arrive.'],
      ['transport', 'Shinkansen is now the transport from Marunouchi Exit to Gyutan Lunch.'],
      ['stop', 'Store luggage at Tokyo Station is now an ordinary stop at Marunouchi Exit, placed after Tokyo Station where the day passes through.'],
    ]);
    expect(problems(state)).toEqual([]);
  });

  it('moves two at the same stop in their order, the transport ending on the last', () => {
    const { state } = upgradeState(tokyoDay([bags('bags', { pos: 'x' }), bags('coins', { title: 'Coin lockers', pos: 'y' })]));
    expect(order(state)).toEqual(['taxi-to', 'bags', 'coins', 'dinner']);
    expect(onwardOf(state, 'coins')!.title).toBe('Shinkansen');
    expect(onwardOf(state, 'bags')).toBeUndefined();
    expect(problems(state)).toEqual([]);
  });

  it("leaves it where it is when only the morning's or the night's stay is there", () => {
    const morning = upgradeState(v1([ev('museum', { placeId: TOKYO_ST.id, start: HM(10), pos: 'a' }), leg('bags', { placeId: SHINJUKU_CAFE.id, pos: 'z' })], [WAKE_SHINJUKU]));
    expect(morning.state.events.bags).toMatchObject({ partId: null, pos: 'z' });
    expect(morning.report.notes[0]!.text).toBe('bags is now an ordinary stop at Cafe next door: it is something done there, not a way of getting somewhere.');

    const night = upgradeState(v1([ev('museum', { placeId: TOKYO_ST.id, start: HM(10), pos: 'a' }), leg('bags', { placeId: SENDAI_HOTEL.id, pos: 'z' })], [SLEEP_SENDAI]));
    expect(night.state.events.bags).toMatchObject({ partId: null, pos: 'z' });
  });

  it('moves it after a stop that is itself under "any time"', () => {
    const { state } = upgradeState(
      v1([leg('bags', { placeId: MARUNOUCHI.id, pos: 'b' }), ev('shop', { placeId: TOKYO_ST.id, pos: 'm' }), ev('cafe', { placeId: RAMEN.id, pos: 't' })], [WAKE_SHINJUKU]),
    );
    expect(order(state)).toEqual(['shop', 'bags', 'cafe']);
    expect(state.events.bags).toMatchObject({ partId: null, start: null });
    expect(state.events.bags!.pos > 'm' && state.events.bags!.pos < 't').toBe(true);
  });

  it('never moves one with a time or a part of the day', () => {
    const timed = upgradeState(tokyoDay([bags('bags', { start: HM(20) })]));
    expect(timed.state.events.bags).toMatchObject({ start: HM(20), pos: 'z' });
    const withPart = upgradeState(tokyoDay([bags('bags', { partId: 'night' })]));
    expect(withPart.state.events.bags).toMatchObject({ partId: 'night', pos: 'z' });
    expect(onwardOf(withPart.state, 'taxi-to')!.title).toBe('Shinkansen');
  });

  it('never moves one in a trip without parts', () => {
    const { state } = upgradeState(tokyoDay([bags()], { usesParts: false }));
    expect(state.events.bags).toMatchObject({ partId: null, pos: 'z' });
  });

  it('puts it right after the stop as shown, even when the clock orders timed events against their keys', () => {
    // Keys say ramen (a) before the station stop (m), the clock says the station (9:00) first.
    const { state } = upgradeState(
      v1([ev('ramen', { placeId: RAMEN.id, start: HM(10), pos: 'a' }), ev('station', { placeId: TOKYO_ST.id, start: HM(9), pos: 'm' }), bags()], [WAKE_SHINJUKU]),
    );
    expect(order(state)).toEqual(['station', 'bags', 'ramen']);
  });

  it('leaves one that a ride arrives at where it is', () => {
    const { state } = upgradeState(
      v1(
        [
          ev('museum', { placeId: TOKYO_ST.id, start: HM(9), pos: 'a' }),
          ev('lunch', { placeId: RAMEN.id, start: HM(12), pos: 'b' }),
          leg('back', { title: 'Back to the station', toPlaceId: TOKYO_ST.id, start: HM(15), end: HM(15, 20), pos: 'c' }),
          bags(),
        ],
        [WAKE_SHINJUKU],
      ),
    );
    expect(state.events['back-to']).toBeUndefined();
    expect(state.events.bags).toMatchObject({ partId: null, pos: 'z' });
    expect(order(state)).toEqual(['museum', 'lunch', 'bags']);
  });

  it('leaves one that a ride leaves from where it is', () => {
    const { state } = upgradeState(
      v1([ev('museum', { placeId: TOKYO_ST.id, start: HM(9), pos: 'a' }), bags('bags', { pos: 'x' }), leg('shink', { title: 'Shinkansen', toPlaceId: SENDAI_ST.id, pos: 'y' })], [WAKE_SHINJUKU]),
    );
    expect(onwardOf(state, 'bags')!.title).toBe('Shinkansen');
    expect(state.events.bags).toMatchObject({ partId: null, pos: 'x' });
  });
});

describe('upgradeState: rides with no spot in the day (adrift)', () => {
  // Shinjuku hotel → Ramen (~5 km) → Gyutan in Sendai (~300 km) → Sendai hotel (~1 km).
  const day = [ev('ramen', { placeId: RAMEN.id, start: HM(12), pos: 'a' }), ev('dinner', { placeId: GYUTAN.id, start: HM(19), pos: 'r' })];

  it('gives one to the longest stretch of the day that is a journey', () => {
    const { state, report } = upgradeState(v1([...day, leg('shink', { title: 'Shinkansen to Sendai', pos: 'z' })], [WAKE_SHINJUKU, SLEEP_SENDAI]));
    expect(state.events.shink).toBeUndefined();
    expect(onwardOf(state, 'ramen')).toEqual(transport({ title: 'Shinkansen to Sendai' }));
    expect(state.days[DAY]).toBeUndefined();
    expect(report.notes).toEqual([
      {
        date: DAY,
        title: 'Shinkansen to Sendai',
        what: 'transport',
        text: 'Shinkansen to Sendai is now the transport from Ramen Street to Gyutan Lunch. It had no time or place of its own, so it was given the longest stretch of the day.',
      },
    ]);
  });

  it('can give the stretch from the morning stay (to the day)', () => {
    const { state } = upgradeState(v1([leg('shink', { title: 'Shinkansen' })], [WAKE_SHINJUKU, SLEEP_SENDAI]));
    expect(state.days[DAY]!.onward!.title).toBe('Shinkansen');
  });

  it('gives two of them the two longest free stretches, in display order', () => {
    // Shinjuku → Yamagata (~280 km) → Zao Onsen (~10.5 km) → Sendai hotel (~45 km)
    const { state, report } = upgradeState(
      v1(
        [
          ev('lunch', { placeId: YAMAGATA_ST.id, start: HM(12), pos: 'a' }),
          ev('onsen', { placeId: ZAO_ONSEN.id, start: HM(15), pos: 'b' }),
          leg('shink', { title: 'Shinkansen', pos: 'x' }),
          leg('bus', { title: 'Bus', pos: 'y' }),
        ],
        [WAKE_SHINJUKU, SLEEP_SENDAI],
      ),
    );
    expect(state.days[DAY]!.onward!.title).toBe('Shinkansen');
    expect(onwardOf(state, 'onsen')!.title).toBe('Bus');
    expect(onwardOf(state, 'lunch')).toBeUndefined();
    expect(whats(report.notes)).toEqual(['transport', 'transport']);
  });

  it('skips a stretch that already has a transport', () => {
    const { state } = upgradeState(
      v1([...day, leg('timed', { title: 'Hayabusa', start: HM(14), end: HM(16), pos: 'm' }), leg('shink', { title: 'Shinkansen', pos: 'z' })], [WAKE_SHINJUKU, SLEEP_SENDAI]),
    );
    expect(onwardOf(state, 'ramen')!.title).toBe('Hayabusa');
    // Nothing else left is 10 km or more.
    expect(state.events.shink!.categoryId).toBe('activity');
  });

  it('keeps one as a plain event when no free stretch is long enough', () => {
    const { state, report } = upgradeState(
      v1([ev('ramen', { placeId: RAMEN.id, start: HM(12) }), leg('metro', { title: 'Metro' })], [WAKE_SHINJUKU]),
    );
    expect(state.events.metro).toMatchObject({ categoryId: 'activity', partId: null, start: null });
    expect(report.notes).toEqual([
      {
        date: DAY,
        title: 'Metro',
        what: 'kept',
        text: 'Metro is kept as a plain event: it has no time or place, and no stretch of the day that is still free is 10 km or longer.',
      },
    ]);
  });

  it('places a ride with no time but a part of the day by plain order, not as adrift', () => {
    const { state } = upgradeState(v1([...day, leg('shink', { title: 'Shinkansen', partId: 'morning', pos: 'a' })], [WAKE_SHINJUKU, SLEEP_SENDAI]));
    // Under Morning it comes before the 12:00 ramen, so it leaves from the hotel (adrift would have taken Ramen → Gyutan).
    expect(state.days[DAY]!.onward!.title).toBe('Shinkansen');
    expect(onwardOf(state, 'ramen')).toBeUndefined();
  });

  it('has no adrift case in a trip without parts: the plain order decides', () => {
    const events = [ev('a', { placeId: RAMEN.id, pos: 'a' }), leg('shink', { title: 'Shinkansen', pos: '5' }), ev('b', { placeId: GYUTAN.id, pos: 't' })];
    const noParts = upgradeState(v1(events, [WAKE_SHINJUKU, SLEEP_SENDAI], { usesParts: false }));
    expect(noParts.state.days[DAY]!.onward!.title).toBe('Shinkansen');
    expect(onwardOf(noParts.state, 'a')).toBeUndefined();
    expect(noParts.report.notes[0]!.text).toBe('Shinkansen is now the transport from Shinjuku Hotel to Ramen Street.');

    // The same with parts switched on but none set.
    const emptyParts = upgradeState(v1(events, [WAKE_SHINJUKU, SLEEP_SENDAI], { parts: [] }));
    expect(emptyParts.state.days[DAY]!.onward!.title).toBe('Shinkansen');
  });

  it('takes an untimed placeless ride with parts on as adrift even if its plain order would say otherwise', () => {
    const events = [ev('a', { placeId: RAMEN.id, partId: 'morning', pos: 'a' }), ev('b', { placeId: GYUTAN.id, partId: 'evening', pos: 't' }), leg('walk', { title: 'Walk' })];
    // Ramen → Gyutan is the only journey; the walk is under "any time", after everything.
    const { state } = upgradeState(v1(events, [WAKE_SHINJUKU]));
    expect(onwardOf(state, 'a')!.title).toBe('Walk');
  });
});

describe('upgradeState: saved routes', () => {
  const base = (route: unknown, from = TOKYO_ST, to = SENDAI_ST) =>
    v1([
      ev('museum', { placeId: from.id, start: HM(8), pos: 'a' }),
      leg('shink', { title: 'Shinkansen', start: HM(9), end: HM(11), pos: 'i', route: route as EventRoute }),
      ev('lunch', { placeId: to.id, start: HM(12), pos: 'r' }),
    ]);

  it('keeps a well-formed route for this day that fits the stretch', () => {
    const route = savedRoute(TOKYO_ST, SENDAI_ST);
    const { state, report } = upgradeState(base(route));
    expect(onwardOf(state, 'museum')).toMatchObject({ kind: 'route', route, title: 'Shinkansen' });
    expect(report.notes[0]!.text).toBe('Shinkansen is now the transport from Tokyo Station to Sendai Station.');
  });

  it('keeps it when it runs between the two stops added for the ride', () => {
    const route = savedRoute(TOKYO_ST, SENDAI_ST);
    const { state } = upgradeState(
      v1([leg('shink', { placeId: TOKYO_ST.id, toPlaceId: SENDAI_ST.id, start: HM(9), end: HM(11), route }), ev('lunch', { placeId: GYUTAN.id, start: HM(12), pos: 'r' })], [WAKE_SHINJUKU]),
    );
    expect(onwardOf(state, 'shink-from')).toMatchObject({ kind: 'route', route });
  });

  it("drops one that doesn't fit the stretch, and says so", () => {
    const { state, report } = upgradeState(base(savedRoute(TOKYO_ST, YAMAGATA_ST)));
    expect(onwardOf(state, 'museum')).toMatchObject({ kind: 'own', route: null });
    expect(report.notes[0]!.text).toBe('Shinkansen is now the transport from Tokyo Station to Sendai Station. Its saved route could not be kept for this stretch.');
  });

  it('drops one found for another day', () => {
    const { state } = upgradeState(base(savedRoute(TOKYO_ST, SENDAI_ST, NEXT)));
    expect(onwardOf(state, 'museum')).toMatchObject({ kind: 'own', route: null });
  });

  it('drops a malformed one', () => {
    const broken = { ...savedRoute(TOKYO_ST, SENDAI_ST), legs: [{ mode: 'teleport' }] };
    const { state } = upgradeState(base(broken));
    expect(onwardOf(state, 'museum')).toMatchObject({ kind: 'own', route: null });
    expect(problems(state)).toEqual([]);
  });

  it('never keeps a route for a ride that went adrift', () => {
    const { state } = upgradeState(
      v1([ev('museum', { placeId: TOKYO_ST.id, start: HM(8) }), ev('lunch', { placeId: SENDAI_ST.id, start: HM(12) }), leg('shink', { route: savedRoute(TOKYO_ST, SENDAI_ST) })]),
    );
    expect(onwardOf(state, 'museum')).toMatchObject({ kind: 'own', route: null });
  });
});

describe('upgradeState: backups', () => {
  it("makes a ride's backups plain events and says so", () => {
    const { state, report } = upgradeState(
      v1(
        [
          leg('shink', { title: 'Shinkansen', start: HM(9), end: HM(11), pos: 'i' }),
          leg('bus', { title: 'Highway bus', backupOf: 'shink', pos: 'j', toPlaceId: SENDAI_ST.id }),
          ev('plane', { title: 'Plane', backupOf: 'shink', pos: 'k' }),
        ],
        [WAKE_SHINJUKU, SLEEP_SENDAI],
      ),
    );
    expect(state.events.bus).toMatchObject({ backupOf: null, categoryId: 'activity', notes: 'To: Sendai Station' });
    expect(state.events.plane).toMatchObject({ backupOf: null, categoryId: 'activity' });
    expect(report.notes[0]!.text).toBe('Shinkansen is now the transport from Shinjuku Hotel to Sendai Hotel. Its backups Highway bus and Plane are now plain events.');
    expect(problems(state)).toEqual([]);
  });

  it('leaves a transit backup of an ordinary event as a backup in the fallback category', () => {
    const { state, report } = upgradeState(
      v1([ev('museum', { placeId: TOKYO_ST.id, start: HM(10) }), leg('taxi', { backupOf: 'museum', toPlaceId: SENDAI_ST.id, pos: 'j', notes: 'If it rains' })], [WAKE_SHINJUKU]),
    );
    expect(state.events.taxi).toMatchObject({ backupOf: 'museum', categoryId: 'activity', notes: 'If it rains\nTo: Sendai Station' });
    expect(state.events.taxi).not.toHaveProperty('toPlaceId');
    expect(report.notes).toEqual([]);
  });

  it('keeps the backups of a ride that is kept as a plain event', () => {
    const { state } = upgradeState(v1([leg('bus', { start: HM(9), end: HM(10) }), ev('walk', { backupOf: 'bus', pos: 'j' })]));
    expect(state.events.walk!.backupOf).toBe('bus');
    expect(problems(state)).toEqual([]);
  });

  it('frees only real backups; an event of another day pointing at the ride keeps its category', () => {
    const { state } = upgradeState(
      v1(
        [
          leg('shink', { start: HM(9), end: HM(11) }),
          leg('other', { date: NEXT, backupOf: 'shink', start: HM(9), end: HM(10) }), // a main of its own day
        ],
        [WAKE_SHINJUKU, stay('stay-sendai-2', SENDAI_HOTEL.id, DAY, 2)],
      ),
    );
    expect(state.events.other).toBeUndefined(); // converted on its own day, as a ride
    expect(state.days[NEXT]!.onward).toBeDefined();
  });
});

describe('upgradeState: what a transport carries', () => {
  it('copies times, cost, booking and notes', () => {
    const cost = { amount: 11210, currency: 'JPY', perPerson: true };
    const booking = { status: 'booked' as const, dueAt: null, ref: 'ABC123', party: 2, note: 'Car 5' };
    const { state } = upgradeState(
      v1([leg('shink', { title: 'Hayabusa 5', start: HM(9), end: HM(11), estMin: 120, cost, booking, notes: 'Window seats' })], [WAKE_SHINJUKU]),
    );
    expect(state.days[DAY]!.onward).toEqual({
      kind: 'own',
      title: 'Hayabusa 5',
      start: HM(9),
      end: HM(11),
      estMin: 120,
      route: null,
      cost,
      booking,
      notes: 'Window seats',
    });
  });

  it('folds a url into the notes on its own line', () => {
    const withNotes = upgradeState(v1([leg('a', { start: HM(9), notes: 'Seats 5A', url: 'https://example.com/ticket' })], [WAKE_SHINJUKU]));
    expect(withNotes.state.days[DAY]!.onward!.notes).toBe('Seats 5A\nhttps://example.com/ticket');
    const without = upgradeState(v1([leg('a', { start: HM(9), url: 'https://example.com/ticket' })], [WAKE_SHINJUKU]));
    expect(without.state.days[DAY]!.onward!.notes).toBe('https://example.com/ticket');
    const already = upgradeState(v1([leg('a', { start: HM(9), notes: 'See https://example.com/ticket', url: 'https://example.com/ticket' })], [WAKE_SHINJUKU]));
    expect(already.state.days[DAY]!.onward!.notes).toBe('See https://example.com/ticket');
  });

  it('keeps the local title, and places that are not on the map yet, in the notes', () => {
    const { state } = upgradeState(
      v1([leg('a', { title: 'Tsubasa 133', titleLocal: 'つばさ133号', placeId: NOWHERE.id, toPlaceId: NOWHERE_TO.id, start: HM(9), notes: 'Car 5' })], [WAKE_SHINJUKU]),
    );
    expect(state.days[DAY]!.onward!.notes).toBe('Car 5\nつばさ133号\nFrom: Kyoto Station\nTo: Osaka');
  });

  it('keeps a destination that is not on the map in the notes of a kept ride', () => {
    const { state } = upgradeState(v1([leg('bus', { toPlaceId: NOWHERE_TO.id, start: HM(9), end: HM(10) })]));
    expect(state.events.bus!.notes).toBe('To: Osaka');
    expect(state.events.bus!.placeId).toBeNull();
  });
});

describe('upgradeState: categories and leftovers', () => {
  it('removes the transit and flight categories and the old fields', () => {
    const { state } = upgradeState(
      v1(
        [ev('museum', { placeId: TOKYO_ST.id, toPlaceId: SENDAI_ST.id, route: null, start: HM(9), pos: 'a' }), leg('bags', { placeId: TOKYO_ST.id, partId: 'midday', route: null, pos: 'b' })],
        [WAKE_SHINJUKU],
      ),
    );
    expect(state.trip.categories.map((c) => c.id)).toEqual(['activity', 'meal']);
    for (const e of Object.values(state.events)) {
      expect(e).not.toHaveProperty('toPlaceId');
      expect(e).not.toHaveProperty('route');
    }
    expect(problems(state)).toEqual([]);
  });

  it('uses the first other category for what is left', () => {
    const cats: Category[] = [CATEGORIES[2]!, { id: 'sight', name: 'Sight', paint: 'green' }, CATEGORIES[0]!];
    const { state } = upgradeState(v1([leg('bags', { placeId: TOKYO_ST.id }), leg('bus', { start: HM(9) })], [], { categories: cats }));
    expect(state.trip.categories.map((c) => c.id)).toEqual(['sight', 'activity']);
    expect(state.events.bags!.categoryId).toBe('sight');
    expect(state.events['bus-from']).toBeUndefined();
    expect(state.events.bus!.categoryId).toBe('sight');
  });

  it('adds an Activity category to a trip whose only categories were transit and flight', () => {
    const cats: Category[] = [CATEGORIES[2]!, CATEGORIES[3]!];
    const { state } = upgradeState(v1([leg('shink', { placeId: TOKYO_ST.id, start: HM(9), end: HM(11) })], [], { categories: cats }));
    expect(state.trip.categories).toEqual([{ id: 'activity', name: 'Activity', paint: 'blue' }]);
    expect(state.events['shink-from']!.categoryId).toBe('activity');
    expect(problems(state)).toEqual([]);
  });

  it('drops fields the current model does not know from events and days', () => {
    const odd = { ...ev('museum', { placeId: TOKYO_ST.id }), legacy: true } as TripEventV1;
    const days = { [DAY]: { date: DAY, label: 'x', notes: '', colour: 'red' } as Omit<DayV3, 'onward'> };
    const { state } = upgradeState(v1([odd], [], {}, days));
    expect(problems(state)).toEqual([]);
    expect(state.days[DAY]).toEqual({ date: DAY, label: 'x', notes: '' });
  });
});

describe('upgradeState: ids, order keys and soundness', () => {
  it('numbers a new id when the plain one is taken', () => {
    const { state } = upgradeState(
      v1([
        leg('shink', { placeId: TOKYO_ST.id, toPlaceId: SENDAI_ST.id, start: HM(9), end: HM(11), pos: 'i' }),
        ev('shink-from', { title: 'Already here', date: NEXT }),
        ev('shink-to', { title: 'Here too', date: NEXT }),
        ev('shink-to-2', { title: 'And here', date: NEXT }),
      ]),
    );
    expect(state.events['shink-from-2']!.placeId).toBe(TOKYO_ST.id);
    expect(state.events['shink-to-3']!.placeId).toBe(SENDAI_ST.id);
    expect(state.events['shink-from']!.title).toBe('Already here');
  });

  it('gives a new stop a fresh key when the ride shares its key with another event', () => {
    const { state } = upgradeState(
      v1([ev('museum', { placeId: SHINJUKU_CAFE.id, pos: 'i', partId: 'morning' }), leg('shink', { placeId: TOKYO_ST.id, start: HM(9), end: HM(11), pos: 'i' })]),
    );
    expect(state.events['shink-from']!.pos).not.toBe('i');
    expect(problems(state)).toEqual([]);
  });

  it('gives the same result for the same input', () => {
    const input = busyTrip();
    expect(upgradeState(input)).toEqual(upgradeState(input));
    expect(readTripFile({ version: 1, state: input })).toEqual(readTripFile({ version: 1, state: busyTrip() }));
  });

  it('does not change its input', () => {
    const input = busyTrip();
    const copy = structuredClone(input);
    expect(() => upgradeState(deepFreeze(input))).not.toThrow();
    expect(input).toEqual(copy);
  });

  it('leaves a busy trip self-consistent', () => {
    const { state, report } = upgradeState(busyTrip());
    expect(problems(state)).toEqual([]);
    expect(onwardOf(state, 'lockers-any')!.title).toBe('Hayabusa');
    expect(state.days[NEXT]!.onward!.title).toBe('Taxi, then Limited express');
    expect(Object.values(state.events).some((e) => e.categoryId === 'transit' || e.categoryId === 'flight')).toBe(false);
    expect(report.notes.length).toBeGreaterThan(0);
  });

  it('lists notes in date order, then in the order things were met', () => {
    const { report } = upgradeState(
      v1(
        [
          leg('late', { date: NEXT, title: 'Second day ride', start: HM(9) }),
          leg('b', { title: 'Second', start: HM(10), end: HM(11), pos: 'r' }),
          leg('a', { title: 'First', start: HM(8), end: HM(9), pos: 'z' }),
        ],
        [WAKE_SHINJUKU],
      ),
    );
    expect(report.notes.map((n) => [n.date, n.title])).toEqual([
      [DAY, 'First'],
      [DAY, 'Second'],
      [NEXT, 'Second day ride'],
    ]);
  });
});

describe('upgradeState: odd data', () => {
  it('treats a place that does not exist as no place', () => {
    const { state, report } = upgradeState(v1([leg('bus', { placeId: 'ghost', toPlaceId: 'ghost-2', start: HM(9) })], [WAKE_SHINJUKU]));
    expect(state.days[DAY]!.onward!.title).toBe('bus');
    expect(whats(report.notes)).toEqual(['transport']);
  });

  it('does not throw on a stay or an event with a date that is not one', () => {
    const input = v1(
      [leg('bus', { start: HM(9) }), leg('odd', { date: 'someday', start: HM(9) })],
      [WAKE_SHINJUKU, stay('broken', SENDAI_HOTEL.id, 'not-a-date')],
    );
    expect(() => upgradeState(input)).not.toThrow();
    expect(problems(upgradeState(input).state).filter((p) => !p.includes('someday'))).toEqual([]);
  });

  it('keeps the rides of a day it cannot convert as plain events, and still converts the others', () => {
    const input = v1(
      [leg('bus', { start: HM(9), title: 'Bus' }), leg('train', { date: NEXT, start: HM(9), title: 'Train' })],
      [WAKE_SHINJUKU, stay('stay-sendai-2', SENDAI_HOTEL.id, DAY, 2)],
      {},
      { [DAY]: 'not a day' as unknown as DayV3 },
    );
    const { state, report } = upgradeState(input);
    expect(state.events.bus).toMatchObject({ categoryId: 'activity', title: 'Bus' });
    expect(state.days[NEXT]!.onward!.title).toBe('Train');
    expect(report.notes).toEqual([
      { date: DAY, title: 'Bus', what: 'kept', text: 'Bus is kept as a plain event: this day could not be converted.' },
      expect.objectContaining({ date: NEXT, what: 'transport' }),
    ]);
  });

  it('does not throw when parts are broken', () => {
    const input = v1([leg('bus', { start: HM(9) }), ev('a', { placeId: TOKYO_ST.id })], [WAKE_SHINJUKU], { parts: [null as unknown as DayPart] });
    expect(() => upgradeState(input)).not.toThrow();
    const { state } = upgradeState(input);
    expect(Object.values(state.events).every((e) => e.categoryId === 'activity')).toBe(true);
  });

  it('calls a ride with no title something readable', () => {
    const { report } = upgradeState(v1([leg('x', { title: '', start: HM(9) })], [WAKE_SHINJUKU]));
    expect(report.notes[0]!.text).toBe('A ride with no title is now the transport leaving Shinjuku Hotel.');
  });
});

describe('readTripFile', () => {
  /** A version-2 event: the version-1 one without its To and route. */
  const ev2 = (id: string, over: Partial<TripEventV2> = {}): TripEventV2 => {
    const { toPlaceId: _t, route: _r, ...rest } = ev(id);
    return { ...rest, ...over };
  };
  /** A version-2 trip: no transit or flight categories, transport kept on stops and days. */
  const v2 = (events: TripEventV2[] = [ev2('a')], places: Place[] = [], trip: Partial<TripStateV2['trip']> = {}): TripFileV2 => ({
    version: 2,
    state: {
      trip: { ...v1([]).trip, categories: CATEGORIES.slice(0, 2), ...trip },
      days: { [DAY]: { date: DAY, label: '', notes: '', onward: transport({ title: 'Taxi' }) } },
      events: Object.fromEntries(events.map((e) => [e.id, e])),
      places: Object.fromEntries(places.map((p) => [p.id, p])),
      stays: {},
    },
  });

  /** A version-3 trip: blocks called by their place, transport still kept on the stop it leaves from. */
  const v3 = (): TripFileV3 => {
    const { titleLocal: _l, ...shop } = ev2('shop', { title: 'Lunch', placeId: RAMEN.id, pos: 'j', onward: transport({ title: 'Bus' }) });
    const { titleLocal: _m, ...station } = ev2('station', { title: '', placeId: TOKYO_ST.id, pos: 'i', onward: transport({ title: 'Walk' }) });
    const { titleLocal: _n, ...gyutan } = ev2('gyutan', { title: '', placeId: GYUTAN.id, pos: 'k', onward: transport({ title: 'Last train' }) });
    return {
      version: 3,
      state: {
        trip: { ...v1([]).trip, categories: CATEGORIES.slice(0, 2) },
        days: { [DAY]: { date: DAY, label: 'Tokyo', notes: '', onward: transport({ title: 'Taxi' }) } },
        events: { station, shop, gyutan },
        places: { [TOKYO_ST.id]: TOKYO_ST, [RAMEN.id]: RAMEN, [GYUTAN.id]: GYUTAN },
        stays: {},
      },
    };
  };

  it('returns a version-4 file as it is, with no report', () => {
    const v4: TripFile = readTripFile(v2())!.file;
    expect(v4.version).toBe(4);
    const read = readTripFile(v4);
    expect(read).not.toBeNull();
    expect(read!.file).toBe(v4);
    expect(read!.report).toBeNull();
  });

  it('converts a version-3 file, moving each transport to the stop it arrives at, with no report', () => {
    const input = v3();
    const copy = structuredClone(input);
    const read = readTripFile(input)!;
    expect(read.file.version).toBe(4);
    // Nothing a person would notice changes, so there is nothing to tell.
    expect(read.report).toBeNull();
    const { events, days } = read.file.state;
    // The way out of the morning goes to the first stop, each stop's to the next, and the
    // last stop's (with no stay to end in, the way out of the plan) to the day.
    expect(events.station!.inbound).toEqual(transport({ title: 'Taxi' }));
    expect(events.shop!.inbound).toEqual(transport({ title: 'Walk' }));
    expect(events.gyutan!.inbound).toEqual(transport({ title: 'Bus' }));
    expect(days[DAY]).toEqual({ date: DAY, label: 'Tokyo', notes: '', outbound: transport({ title: 'Last train' }) });
    expect(JSON.stringify(read.file)).not.toContain('onward');
    // A version-3 block is already called by its place: its title is left alone.
    expect(events.shop!.title).toBe('Lunch');
    expect(validateState(read.file.state)).toEqual([]);
    expect(input).toEqual(copy);
    // What it produced is read as it is.
    expect(readTripFile(read.file)!.file).toBe(read.file);
  });

  it('brings a file of every older version to version 4, with no transport left on the stop it leaves', () => {
    const files: [string, unknown][] = [
      ['version 1', { version: 1, state: busyTrip() }],
      ['version 2', v2([ev2('a', { placeId: TOKYO_ST.id, onward: transport({ title: 'Walk' }) }), ev2('b', { placeId: RAMEN.id, pos: 'j' })], [TOKYO_ST, RAMEN])],
      ['version 3', v3()],
    ];
    for (const [name, file] of files) {
      const read = readTripFile(file)!;
      expect(read.file.version, name).toBe(4);
      expect(JSON.stringify(read.file), name).not.toContain('onward');
      expect(JSON.stringify(read.file), name).toContain('inbound');
      expect(validateState(read.file.state), name).toEqual([]);
    }
  });

  it('converts a version-2 file to version 4, with no report when no block reads differently', () => {
    const input = v2([ev2('a', { title: 'Walk', titleLocal: '散歩' }), ev2('b', { title: 'Tokyo Station', placeId: TOKYO_ST.id, categoryId: 'meal', pos: 'j' })], [TOKYO_ST]);
    const copy = structuredClone(input);
    const read = readTripFile(input)!;
    expect(read.file.version).toBe(4);
    expect(read.report).toBeNull();
    expect(read.file.state.events.a).toEqual({ ...(({ titleLocal: _l, ...rest }) => rest)(input.state.events.a!), title: 'Walk 散歩' });
    // The day's transport out of the morning is now held by the stop it arrives at, the first
    // one on the map; the day entry said nothing else, so it is gone.
    expect(read.file.state.events.b).toMatchObject({ title: '', placeId: TOKYO_ST.id, categoryId: 'meal', inbound: transport({ title: 'Taxi' }) });
    expect(read.file.state.events.a).not.toHaveProperty('inbound');
    for (const e of Object.values(read.file.state.events)) expect(e).not.toHaveProperty('titleLocal');
    expect(read.file.state.days).toEqual({});
    expect(read.file.state.trip).toEqual(input.state.trip);
    expect(input).toEqual(copy);
  });

  it('converts a version-2 file and reports the blocks now called by their place', () => {
    const read = readTripFile(v2([ev2('bags', { title: 'Store luggage at Tokyo Station', placeId: TOKYO_ST.id })], [TOKYO_ST]))!;
    expect(read.file.version).toBe(4);
    expect(read.file.state.events.bags!.title).toBe('Store luggage');
    expect(read.file.state.events.bags!.inbound).toEqual(transport({ title: 'Taxi' }));
    expect(read.report!.notes).toEqual([
      {
        date: DAY,
        title: 'Store luggage at Tokyo Station',
        what: 'named',
        text: '"Store luggage at Tokyo Station" is now called by its place, Tokyo Station, with "Store luggage" under it.',
      },
    ]);
  });

  it('converts a version-1 file and reports what it did', () => {
    const read = readTripFile({ version: 1, state: v1([leg('taxi', { title: 'Taxi', start: HM(8) })], [WAKE_SHINJUKU]) });
    expect(read!.file.version).toBe(4);
    // The ride out of the morning's stay was the day's; with no stop to arrive at, it stays the day's.
    expect(read!.file.state.days[DAY]!.outbound!.title).toBe('Taxi');
    expect(read!.report!.notes).toHaveLength(1);
  });

  it('converts a version-1 file with no rides without a report', () => {
    const read = readTripFile({ version: 1, state: v1([ev('a', { toPlaceId: TOKYO_ST.id, route: null }), leg('b', { backupOf: 'a', pos: 'j' })]) });
    expect(read!.file.version).toBe(4);
    expect(read!.report).toBeNull();
    expect(read!.file.state.trip.categories.map((c) => c.id)).toEqual(['activity', 'meal']);
    expect(read!.file.state.events.a).not.toHaveProperty('toPlaceId');
    expect(read!.file.state.events.a).not.toHaveProperty('titleLocal');
    expect(read!.file.state.events.b!.categoryId).toBe('activity');
  });

  it('reports the notes of both steps for a version-1 file', () => {
    const read = readTripFile({
      version: 1,
      state: v1([ev('lunch', { title: 'Lunch at Ramen Street', placeId: RAMEN.id, start: HM(12) }), leg('taxi', { date: NEXT, title: 'Taxi', start: HM(8) })], [stay('s', SHINJUKU_HOTEL.id, PREV, 3)]),
    })!;
    expect(read.file.state.events.lunch!.title).toBe('Lunch');
    expect(read.file.state.days[NEXT]!.outbound!.title).toBe('Taxi');
    // By date, whichever step a note came from.
    expect(read.report!.notes).toEqual([
      { date: DAY, title: 'Lunch at Ramen Street', what: 'named', text: '"Lunch at Ramen Street" is now called by its place, Ramen Street, with "Lunch" under it.' },
      expect.objectContaining({ date: NEXT, title: 'Taxi', what: 'transport' }),
    ]);
  });

  it("lists the notes of both steps by date, each day's in the order its steps made them", () => {
    const read = readTripFile({
      version: 1,
      state: v1(
        [
          leg('taxi', { date: NEXT, title: 'Taxi', start: HM(8) }),
          ev('lunch', { title: 'Lunch at Ramen Street', placeId: RAMEN.id, start: HM(12), pos: 'r' }),
          leg('bus', { title: 'Bus', start: HM(9), pos: 'a' }),
          ev('coffee', { date: PREV, title: 'Coffee at Cafe next door', placeId: SHINJUKU_CAFE.id, start: HM(16) }),
          ev('dinner', { date: NEXT, title: 'Dinner at Gyutan Lunch', placeId: GYUTAN.id, start: HM(19), pos: 'z' }),
        ],
        [stay('s', SHINJUKU_HOTEL.id, PREV, 3)],
      ),
    })!;
    expect(read.report!.notes.map((n) => [n.date, n.what, n.title])).toEqual([
      [PREV, 'named', 'Coffee at Cafe next door'],
      [DAY, 'transport', 'Bus'],
      [DAY, 'named', 'Lunch at Ramen Street'],
      [NEXT, 'transport', 'Taxi'],
      [NEXT, 'named', 'Dinner at Gyutan Lunch'],
    ]);
  });

  it('leaves a busy version-1 trip sound and with no local titles', () => {
    const read = readTripFile({ version: 1, state: busyTrip() })!;
    for (const e of Object.values(read.file.state.events)) expect(e).not.toHaveProperty('titleLocal');
    expect(validateState(read.file.state)).toEqual([]);
    // Each ride ends up with the stop it arrives at (see 'leaves a busy trip self-consistent'
    // for where upgradeState first put them): the Shinkansen from the lockers with the stop
    // at Sendai Station, the adrift ride from dinner with the day (on to the night's stay), the
    // joined rides out of the morning with the first stop, and a flight on a day with no
    // stops stays the day's.
    const { events, days } = read.file.state;
    expect(events['shink-to']!.inbound!.title).toBe('Hayabusa');
    expect(events['lockers-any']).not.toHaveProperty('inbound');
    expect(days[DAY]!.outbound!.title).toBe('Local train');
    expect(events.dinner).not.toHaveProperty('inbound');
    expect(events.lockers!.inbound!.title).toBe('Taxi, then Limited express');
    expect(days[NEXT]).toBeUndefined();
    expect(days['2030-05-04']!.outbound!.title).toBe('Flight home');
  });

  it('calls a stop the version-1 conversion added by its place, without a note that it was renamed', () => {
    const read = readTripFile({ version: 1, state: v1([leg('shink', { title: 'Shinkansen', placeId: TOKYO_ST.id, start: HM(9), end: HM(11) })]) })!;
    // upgradeState titled it with the place's name, which now only says the place again.
    expect(read.file.state.events['shink-from']).toMatchObject({ placeId: TOKYO_ST.id, title: '' });
    expect(read.file.state.places[TOKYO_ST.id]).toEqual(TOKYO_ST);
    expect(whats(read.report!.notes)).toEqual(['waypoint', 'transport']);
  });

  it('keeps the words of a version-1 errand that is now an ordinary stop, and says both things', () => {
    const read = readTripFile({ version: 1, state: v1([leg('bags', { title: 'Store luggage at Tokyo Station', placeId: TOKYO_ST.id, partId: 'morning' })], [WAKE_SHINJUKU]) })!;
    expect(read.file.state.events.bags).toMatchObject({ title: 'Store luggage', placeId: TOKYO_ST.id, categoryId: 'activity' });
    expect(whats(read.report!.notes)).toEqual(['stop', 'named']);
  });

  it('is idempotent: reading what it produced returns it as it is', () => {
    const first = readTripFile({ version: 1, state: busyTrip() })!;
    const same = readTripFile(first.file)!;
    expect(same.file).toBe(first.file);
    expect(same.report).toBeNull();
    const again = readTripFile(structuredClone(first.file))!;
    expect(again.file).toEqual(first.file);
    expect(again.report).toBeNull();
    // Reading a converted version-2 file once more is the same too.
    const fromV2 = readTripFile(v2([ev2('bags', { title: 'Store luggage at Tokyo Station', titleLocal: '荷物', placeId: TOKYO_ST.id })], [TOKYO_ST]))!;
    expect(readTripFile(fromV2.file)!.file).toBe(fromV2.file);
  });

  it('reads a file whose trip has no categories', () => {
    // Version 1: what is left of its events needs one, so the conversion adds Activity, as it does for a trip with only transit and flight.
    const fromV1 = readTripFile({ version: 1, state: v1([ev('a')], [], { categories: [] }) });
    expect(fromV1).not.toBeNull();
    expect(fromV1!.file.version).toBe(4);
    expect(fromV1!.file.state.trip.categories).toEqual([{ id: 'activity', name: 'Activity', paint: 'blue' }]);
    expect(fromV1!.file.state.events.a!.categoryId).toBe('activity');
    expect(fromV1!.report).toBeNull();
    // Version 2: the trip keeps none, and its blocks are left with none.
    const fromV2 = readTripFile(v2([ev2('a', { categoryId: 'activity' }), ev2('b', { categoryId: 'meal', pos: 'j' })], [], { categories: [] }));
    expect(fromV2).not.toBeNull();
    expect(fromV2!.file.state.trip.categories).toEqual([]);
    expect(fromV2!.file.state.events.a!.categoryId).toBeNull();
    expect(fromV2!.file.state.events.b!.categoryId).toBeNull();
    expect(fromV2!.report).toBeNull();
    expect(validateState(fromV2!.file.state)).toEqual([]);
    // Version 3: the transport moves, and the trip still has none.
    const old = v3();
    old.state.trip.categories = [];
    const fromV3 = readTripFile(old);
    expect(fromV3).not.toBeNull();
    expect(fromV3!.file.state.trip.categories).toEqual([]);
    expect(fromV3!.file.state.events.station!.categoryId).toBe('activity');
    expect(fromV3!.report).toBeNull();
    // Version 4: as it is.
    const v4: TripFile = { version: 4, state: { ...fromV2!.file.state, trip: { ...fromV2!.file.state.trip, categories: [] } } };
    expect(readTripFile(v4)!.file).toBe(v4);
  });

  it('reads a version-2 file with odd data in it rather than giving up on it', () => {
    const bare = { ...TOKYO_ST } as Partial<Place>;
    delete bare.nameLocal;
    const nameless = { ...RAMEN, name: null } as unknown as Place;
    const file = v2(
      [
        ev2('bags', { title: 'Store luggage at Tokyo Station', titleLocal: '荷物', placeId: TOKYO_ST.id }),
        ev2('ramen', { title: 'Ramen', placeId: RAMEN.id, pos: 'j' }),
        ev2('walk', { title: 'Walk', categoryId: 'meal', pos: 'k' }),
      ],
      [bare as Place, nameless],
      { categories: [null, CATEGORIES[1]!] as unknown as Category[] },
    );
    (file.state.events as Record<string, unknown>).broken = null;
    const read = readTripFile(file);
    expect(read).not.toBeNull();
    expect(read!.file.version).toBe(4);
    const { events } = read!.file.state;
    expect(Object.keys(events)).toEqual(['bags', 'ramen', 'walk']);
    expect(events.bags).toMatchObject({ title: 'Store luggage 荷物', categoryId: null });
    expect(events.ramen).toMatchObject({ title: 'Ramen', categoryId: null });
    expect(events.walk).toMatchObject({ title: 'Walk', categoryId: 'meal' });
    expect(read!.report!.notes.map((n) => n.title)).toEqual(['Store luggage at Tokyo Station']);
  });

  it('reads each kind of odd data in a version-2 file on its own', () => {
    const bare = { ...TOKYO_ST } as Partial<Place>;
    delete bare.nameLocal;
    const files: [string, TripFileV2][] = [
      ['a place with no local name', v2([ev2('a', { title: 'Tokyo Station', titleLocal: 'とうきょう', placeId: TOKYO_ST.id })], [bare as Place])],
      ['a place whose name is null', v2([ev2('a', { placeId: RAMEN.id })], [{ ...RAMEN, name: null } as unknown as Place])],
      ['an event that is null', v2([ev2('a')])],
      ['a category that is null', v2([ev2('a')], [], { categories: [null] as unknown as Category[] })],
    ];
    (files[2]![1].state.events as Record<string, unknown>).b = null;
    for (const [name, file] of files) {
      const read = readTripFile(file);
      expect(read, name).not.toBeNull();
      expect(read!.file.version, name).toBe(4);
      expect(read!.file.state.events.a, name).toBeDefined();
    }
  });

  it('returns null for anything that is not a trip file', () => {
    const good = v1([]);
    const bad: unknown[] = [
      null,
      undefined,
      42,
      'trip',
      [],
      {},
      { version: 0, state: good },
      { version: 5, state: good },
      { version: '1', state: good },
      { version: '3', state: good },
      { version: '4', state: good },
      { version: 1 },
      { version: 3 },
      { version: 4 },
      { version: 1, state: null },
      { version: 1, state: { ...good, trip: null } },
      { version: 1, state: { ...good, trip: { ...good.trip, id: 7 } } },
      { version: 1, state: { ...good, trip: { ...good.trip, startDate: undefined } } },
      { version: 1, state: { ...good, trip: { ...good.trip, parts: 'morning' } } },
      { version: 2, state: { ...good, trip: { ...good.trip, categories: undefined } } },
      { version: 3, state: { ...good, trip: { ...good.trip, categories: 'activity' } } },
      { version: 1, state: { ...good, events: null } },
      { version: 2, state: { ...good, places: undefined } },
      { version: 2, state: { ...good, stays: 'none' } },
      { version: 3, state: { ...good, stays: 'none' } },
      { version: 4, state: { ...good, events: [] } },
      { version: 4, state: { ...good, trip: { ...good.trip, categories: 'activity' } } },
      { version: 1, state: { ...good, days: [] } },
    ];
    for (const value of bad) expect(readTripFile(value), JSON.stringify(value)?.slice(0, 120)).toBeNull();
  });
});

/** A trip with a bit of everything over three days. */
function busyTrip(): TripStateV1 {
  return v1(
    [
      // Day 1: luggage, a Shinkansen with both ends, lunch, an adrift ride and a backup.
      leg('bags', { title: 'Store luggage', placeId: TOKYO_ST.id, partId: 'morning', pos: 'a' }),
      leg('shink', {
        title: 'Hayabusa',
        placeId: TOKYO_ST.id,
        toPlaceId: SENDAI_ST.id,
        start: HM(9),
        end: HM(11),
        pos: 'i',
        url: 'https://example.com',
        route: savedRoute(TOKYO_ST, SENDAI_ST),
      }),
      leg('bus-alt', { title: 'Bus instead', backupOf: 'shink', pos: 'j' }),
      ev('lunch', { placeId: GYUTAN.id, start: HM(12), pos: 'r' }),
      ev('dinner', { placeId: ZAO_ONSEN.id, start: HM(19), pos: 's' }),
      leg('drift', { title: 'Local train' }),
      leg('lockers-any', { title: 'Coin lockers', placeId: MARUNOUCHI.id, pos: 'w' }), // goes after 'bags', with its transport
      // Day 2: two rides in one stretch (joined), and an errand.
      leg('taxi', { date: NEXT, title: 'Taxi', start: HM(8), end: HM(8, 20), pos: 'a' }),
      leg('limited', { date: NEXT, title: 'Limited express', start: HM(9), end: HM(10), pos: 'b' }),
      leg('lockers', { date: NEXT, title: 'Lockers', placeId: YAMAGATA_ST.id, partId: 'midday', pos: 'c' }),
      ev('museum', { date: NEXT, placeId: YAMAGATA_ST.id, start: HM(15), pos: 'd' }),
      // Day 3: a flight with nowhere to leave from.
      leg('home', { date: '2030-05-04', title: 'Flight home', categoryId: 'flight', start: HM(18), end: HM(20) }),
    ],
    [WAKE_SHINJUKU, stay('stay-sendai-2', SENDAI_HOTEL.id, DAY, 2)],
  );
}
