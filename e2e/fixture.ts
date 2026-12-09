/**
 * A small made-up trip for the browser tests: four days in Kyoto, built in code and typed
 * against the app's own types, so a change to the data model shows up in `tsc -p e2e`.
 *
 * The landmarks and their coordinates are real public places; the plan, the stays and their
 * names are invented. The dates are in the past on purpose: "today" can never fall inside the
 * trip, so the planner always opens on its first day.
 */
import type { Booking, Category, DayPart, Place, Stay, TripEvent, TripFile, TripState } from '@shared';

export const TRIP_NAME = 'Kyoto test trip';
export const TRIP_ID = 'tr-e2e-kyoto';

/** Mon 7 to Thu 10 April 2025. */
export const DAYS = ['2025-04-07', '2025-04-08', '2025-04-09', '2025-04-10'] as const;
export const [DAY1, DAY2, DAY3, DAY4] = DAYS;

/** The same parts and categories a new trip starts with (shared/src/types.ts). */
const PARTS: DayPart[] = [
  { id: 'morning', name: 'Morning', from: 6 * 60 },
  { id: 'midday', name: 'Midday', from: 11 * 60 },
  { id: 'afternoon', name: 'Afternoon', from: 14 * 60 },
  { id: 'evening', name: 'Evening', from: 17 * 60 },
  { id: 'night', name: 'Night', from: 21 * 60 },
];

const CATEGORIES: Category[] = [
  { id: 'activity', name: 'Activity', paint: 'blue' },
  { id: 'meal', name: 'Meal', paint: 'rust' },
];

const NO_BOOKING: Booking = { status: 'none', dueAt: null, ref: '', party: null, note: '' };

function place(id: string, name: string, nameLocal: string, at: [number, number] | null): Place {
  return {
    id,
    name,
    nameLocal,
    lat: at ? at[0] : null,
    lng: at ? at[1] : null,
    address: '',
    url: '',
    notes: '',
    located: at ? 'manual' : 'none',
  };
}

export const PLACE = {
  station: place('pl-station', 'Kyoto Station', '京都駅', [34.9858, 135.7588]),
  nijo: place('pl-nijo', 'Nijo Castle', '二条城', [35.0142, 135.7481]),
  kiyomizu: place('pl-kiyomizu', 'Kiyomizu-dera', '清水寺', [34.9949, 135.785]),
  nishiki: place('pl-nishiki', 'Nishiki Market', '錦市場', [35.005, 135.7649]),
  gion: place('pl-gion', 'Gion', '祇園', [35.0037, 135.7785]),
  inari: place('pl-inari', 'Fushimi Inari Taisha', '伏見稲荷大社', [34.9671, 135.7727]),
  bamboo: place('pl-bamboo', 'Arashiyama Bamboo Grove', '', [35.017, 135.6713]),
  lantern: place('pl-lantern', 'Lantern House', '', [34.9875, 135.7598]),
  /** Candidate with coordinates: a pin on the map, a chip in the tray. */
  path: place('pl-path', "Philosopher's Path", '哲学の道', [35.0268, 135.7953]),
  /** Candidate without coordinates. */
  kurama: place('pl-kurama', 'Kurama-dera', '鞍馬寺', null),
} satisfies Record<string, Place>;

function event(init: Partial<TripEvent> & Pick<TripEvent, 'id' | 'date' | 'pos' | 'title' | 'categoryId'>): TripEvent {
  return {
    partId: null,
    start: null,
    end: null,
    estMin: null,
    placeId: null,
    backupOf: null,
    cost: null,
    booking: NO_BOOKING,
    url: '',
    notes: '',
    ...init,
  };
}

const h = (hours: number, minutes = 0) => hours * 60 + minutes;

/**
 * A block is called by its place; `title` holds a few words of the person's own, which are
 * the block's title only while it has no place.
 */
export const EVENT = {
  // Day 1: fixed times in two parts, and a part-of-day dinner with no place.
  arrive: event({ id: 'ev-arrive', date: DAY1, pos: 'a', title: 'Arrive', categoryId: 'activity', start: h(10), end: h(10, 30), placeId: PLACE.station.id }),
  nijo: event({
    id: 'ev-nijo',
    date: DAY1,
    pos: 'i',
    title: '',
    categoryId: 'activity',
    start: h(14),
    end: h(16),
    placeId: PLACE.nijo.id,
    cost: { amount: 1300, currency: 'JPY', perPerson: true },
  }),
  pontocho: event({ id: 'ev-pontocho', date: DAY1, pos: 'q', title: 'Dinner in Pontocho', categoryId: 'meal', partId: 'evening' }),

  // Day 2: two part-of-day events in one part, a fixed lunch with a backup, a booking to make.
  kiyomizu: event({ id: 'ev-kiyomizu', date: DAY2, pos: 'c', title: '', categoryId: 'activity', partId: 'morning', estMin: 90, placeId: PLACE.kiyomizu.id }),
  sannenzaka: event({ id: 'ev-sannenzaka', date: DAY2, pos: 'g', title: 'Sannenzaka stroll', categoryId: 'activity', partId: 'morning' }),
  nishiki: event({ id: 'ev-nishiki', date: DAY2, pos: 'm', title: 'Lunch', categoryId: 'meal', start: h(12), end: h(13), placeId: PLACE.nishiki.id }),
  udon: event({ id: 'ev-udon', date: DAY2, pos: 'n', title: 'Udon in Gion', categoryId: 'meal', backupOf: 'ev-nishiki' }),
  tea: event({
    id: 'ev-tea',
    date: DAY2,
    pos: 's',
    title: 'Tea ceremony',
    categoryId: 'activity',
    start: h(15),
    end: h(16),
    placeId: PLACE.gion.id,
    cost: { amount: 4500, currency: 'JPY', perPerson: true },
    // Midday UTC, so the date reads Mar 20 in any zone from UTC-11 to UTC+11.
    booking: { status: 'needed', dueAt: '2025-03-20T12:00:00.000Z', ref: '', party: 2, note: '' },
  }),

  // Day 3: an early fixed start, a part-of-day event, and an open one.
  inari: event({ id: 'ev-inari', date: DAY3, pos: 'e', title: 'Hike', categoryId: 'activity', start: h(7, 30), end: h(9, 30), placeId: PLACE.inari.id }),
  bamboo: event({ id: 'ev-bamboo', date: DAY3, pos: 'k', title: '', categoryId: 'activity', partId: 'afternoon', placeId: PLACE.bamboo.id }),
  souvenirs: event({ id: 'ev-souvenirs', date: DAY3, pos: 'u', title: 'Souvenir shopping', categoryId: 'activity' }),

  // Day 4: a start with no end.
  depart: event({ id: 'ev-depart', date: DAY4, pos: 'i', title: 'Shinkansen to Tokyo', categoryId: 'activity', start: h(11, 30), placeId: PLACE.station.id }),
} satisfies Record<string, TripEvent>;

/**
 * What each block is called in the plan, the menu, the map and the messages: its place's name,
 * else its words, else its category's name. Kyoto Station is the name of two blocks, on the first
 * day and the last, so a test looking for either keeps to its day.
 */
export const NAME = {
  arrive: PLACE.station.name,
  nijo: PLACE.nijo.name,
  pontocho: EVENT.pontocho.title,
  kiyomizu: PLACE.kiyomizu.name,
  sannenzaka: EVENT.sannenzaka.title,
  nishiki: PLACE.nishiki.name,
  udon: EVENT.udon.title,
  tea: PLACE.gion.name,
  inari: PLACE.inari.name,
  bamboo: PLACE.bamboo.name,
  souvenirs: EVENT.souvenirs.title,
  depart: PLACE.station.name,
} satisfies Record<keyof typeof EVENT, string>;

/** A block's title as its row reads it: the name, then the place's name in local script when it has one. */
export const TITLE = Object.fromEntries(
  Object.entries(EVENT).map(([key, ev]) => {
    const local = ev.placeId ? Object.values(PLACE).find((p) => p.id === ev.placeId)!.nameLocal : '';
    return [key, local ? `${NAME[key as keyof typeof EVENT]} ${local}` : NAME[key as keyof typeof EVENT]];
  }),
) as Record<keyof typeof EVENT, string>;

export const STAY = {
  lantern: {
    id: 'stay-lantern',
    name: 'Lantern House',
    placeId: PLACE.lantern.id,
    checkIn: DAY1,
    nights: 2,
    cost: { amount: 12000, currency: 'JPY', perPerson: false },
    url: '',
    notes: '',
  },
  willow: { id: 'stay-willow', name: 'Willow Machiya', placeId: null, checkIn: DAY3, nights: 1, cost: null, url: '', notes: '' },
} satisfies Record<string, Stay>;

const byId = <T extends { id: string }>(items: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.values(items).map((item) => [item.id, item]));

/** A fresh copy of the trip's state each call, so a test can change it freely. */
export function tripState(): TripState {
  const state: TripState = {
    trip: {
      id: TRIP_ID,
      name: TRIP_NAME,
      tz: 'Asia/Tokyo',
      startDate: DAY1,
      endDate: DAY4,
      currency: 'JPY',
      usesParts: true,
      parts: PARTS,
      categories: CATEGORIES,
    },
    days: {
      [DAY1]: { date: DAY1, label: 'Arrival', notes: '' },
      [DAY2]: { date: DAY2, label: 'Higashiyama', notes: '' },
      [DAY3]: { date: DAY3, label: 'Fushimi and Arashiyama', notes: '' },
      [DAY4]: { date: DAY4, label: 'Departure', notes: '' },
    },
    events: byId(EVENT),
    places: byId(PLACE),
    stays: byId(STAY),
  };
  return structuredClone(state);
}

export function tripFile(): TripFile {
  return { version: 4, state: tripState() };
}
