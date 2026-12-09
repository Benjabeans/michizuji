import { describe, expect, it } from 'vitest';
import { renameByPlace } from '../src/rename.ts';
import type { Place, TripEventV2, TripFile, TripFileV3, TripStateV2 } from '../src/types.ts';
import { readTripFile } from '../src/upgrade.ts';
import type { UpgradeNote } from '../src/upgrade.ts';
import { validateState } from '../src/validate.ts';
import { DAY, emptyState, ev, place, transport } from './helpers.ts';

const PREV = '2030-05-01';
const NEXT = '2030-05-03';

function named(id: string, name: string, nameLocal = ''): Place {
  return { ...place(id), name, nameLocal };
}

const KAJO = named('kajo', 'Kajo Park');
const KIKUNOI = named('kikunoi', 'Kikunoi');
const TOKYO_ST = named('tokyo-st', 'Tokyo Station', '東京駅');
/** Known by its Japanese name only. */
const ARAIYA = named('araiya', '荒井屋 本店');
/** Known by both. */
const ARAIYA_EN = named('araiya-en', 'Araiya Honten', '荒井屋 本店');
const CPP = named('cpp', 'C++ Bar');
const MARY = named('mary', "St. Mary's");
const PLACES = [KAJO, KIKUNOI, TOKYO_ST, ARAIYA, ARAIYA_EN, CPP, MARY];

/** A version-2 event: a title and a local title of its own, and always a category. */
function ev2(id: string, over: Partial<TripEventV2> = {}): TripEventV2 {
  return { ...ev(id), titleLocal: '', categoryId: 'activity', ...over };
}

function v2(events: TripEventV2[], places: Place[] = [], trip: Partial<TripStateV2['trip']> = {}): TripStateV2 {
  return {
    ...emptyState(trip),
    events: Object.fromEntries(events.map((e) => [e.id, e])),
    places: Object.fromEntries(places.map((p) => [p.id, p])),
  };
}

/** Renames one block titled `title` at `at` and gives its new words, its place after, and the notes. */
function renamed(title: string, at: Place | null, titleLocal = ''): { words: string; place: Place | undefined; notes: UpgradeNote[] } {
  const { state, notes } = renameByPlace(v2([ev2('a', { title, titleLocal, placeId: at?.id ?? null })], at ? [at] : []));
  return { words: state.events.a!.title, place: at ? state.places[at.id] : undefined, notes };
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

describe('renameByPlace: a title that only says the place', () => {
  it.each([
    ['nothing else', 'Kajo Park'],
    ['another case', 'kajo park'],
    ['all capitals', 'KAJO PARK'],
    ['more spacing', '  Kajo   Park '],
    ['a tab between', 'Kajo\tPark'],
    ['a hyphen between', 'Kajo-Park'],
    ['punctuation after', 'Kajo Park!'],
    ['quotes around', '"Kajo Park"'],
    ['full-width letters and space', 'ＫＡＪＯ　ＰＡＲＫ'],
    ['an @ before', '@ Kajo Park'],
    ['an @ right against it', '@Kajo Park'],
    ['the space left out', 'KajoPark'],
  ])('is dropped, with no note, with %s: %j', (_how, title) => {
    expect(renamed(title, KAJO)).toEqual({ words: '', place: KAJO, notes: [] });
  });

  it.each([
    ['nothing else', '荒井屋 本店'],
    ['an ideographic space', '荒井屋　本店'],
    ['more spacing', '荒井屋   本店'],
    ['corner brackets around', '「荒井屋 本店」'],
    ['a full stop after', '荒井屋 本店。'],
    ['the space left out', '荒井屋本店'],
    ['@ right against it', '@荒井屋本店'],
  ])('is dropped for a Japanese name too, with %s: %j', (_how, title) => {
    expect(renamed(title, ARAIYA)).toEqual({ words: '', place: ARAIYA, notes: [] });
  });

  it("is dropped, with no note, when it is the place's local name", () => {
    expect(renamed('荒井屋 本店', ARAIYA_EN)).toEqual({ words: '', place: ARAIYA_EN, notes: [] });
    expect(renamed('東京駅', TOKYO_ST)).toEqual({ words: '', place: TOKYO_ST, notes: [] });
    // With the space left out of it too.
    expect(renamed('荒井屋本店', ARAIYA_EN)).toEqual({ words: '', place: ARAIYA_EN, notes: [] });
  });

  it('is dropped, with no note, when it has a space the name does not', () => {
    const tight = named('tight', '荒井屋本店');
    expect(renamed('荒井屋 本店', tight)).toEqual({ words: '', place: tight, notes: [] });
    expect(renamed('荒井屋　本店', tight)).toEqual({ words: '', place: tight, notes: [] });
  });

  it("is dropped when it is the first words of the place's name, and that is told", () => {
    for (const title of ['Kajo', 'kajo', ' KAJO ']) {
      expect(renamed(title, KAJO)).toEqual({
        words: '',
        place: KAJO,
        notes: [{ date: DAY, title: title.trim(), what: 'named', text: `"${title.trim()}" is now called by its place, Kajo Park.` }],
      });
    }
    // The first words of the local name count the same.
    expect(renamed('荒井屋', ARAIYA_EN)).toMatchObject({ words: '', notes: [{ text: '"荒井屋" is now called by its place, Araiya Honten.' }] });
  });

  it('is kept whole when it only shares the first letters of the name, not whole words', () => {
    expect(renamed('Kaj', KAJO)).toEqual({
      words: 'Kaj',
      place: KAJO,
      notes: [{ date: DAY, title: 'Kaj', what: 'named', text: '"Kaj" is now called by its place, Kajo Park, with "Kaj" under it.' }],
    });
    expect(renamed('Kajo Pa', KAJO).words).toBe('Kajo Pa');
    expect(renamed('Kajo Parks', KAJO).words).toBe('Kajo Parks');
    expect(renamed('Supper at Kikunoir', KIKUNOI).words).toBe('Supper at Kikunoir');
  });
});

describe('renameByPlace: a title that says more than the place', () => {
  it.each([
    ['Dinner at Kikunoi', KIKUNOI.name, 'Dinner'],
    ['Dinner at the Kikunoi', KIKUNOI.name, 'Dinner'],
    ['dinner AT kikunoi', KIKUNOI.name, 'dinner'],
    ['Dinner @ Kikunoi', KIKUNOI.name, 'Dinner'],
    ['Dinner - Kikunoi', KIKUNOI.name, 'Dinner'],
    ['Store luggage at Tokyo Station for the day', TOKYO_ST.name, 'Store luggage for the day'],
    ['Store luggage at Tokyo  Station', TOKYO_ST.name, 'Store luggage'],
    ['Tokyo Station: lockers', TOKYO_ST.name, 'lockers'],
    ['Tokyo Station (白い恋人)', TOKYO_ST.name, '白い恋人'],
    ['Tokyo Station（白い恋人）', TOKYO_ST.name, '白い恋人'],
    ['Lunch in Kajo Park', KAJO.name, 'Lunch'],
    ['Kajo Park, picnic', KAJO.name, 'picnic'],
    ['Kajo Park Zoo', KAJO.name, 'Zoo'],
    ['Lunch at 東京駅', TOKYO_ST.name, 'Lunch'],
    ['荒井屋 本店 (夕食)', ARAIYA.name, '夕食'],
    ['荒井屋 本店：夕食', ARAIYA.name, '夕食'],
    ['夕食 @ 荒井屋 本店', ARAIYA.name, '夕食'],
    ['Dinner at 荒井屋 本店', ARAIYA_EN.name, 'Dinner'],
    ['Dinner at Araiya Honten', ARAIYA_EN.name, 'Dinner'],
    ['Lunch at C++ Bar', CPP.name, 'Lunch'],
    ["Mass at St. Mary's", MARY.name, 'Mass'],
    // The name with its space left out, or one more.
    ['Dinner at 荒井屋本店', ARAIYA.name, 'Dinner'],
    ['Dinner at 荒井屋　本店', ARAIYA.name, 'Dinner'],
    ['Dinner at KajoPark', KAJO.name, 'Dinner'],
    ['Picnic in Kajo  Park', KAJO.name, 'Picnic'],
    // "@" right against the name.
    ['Dinner @Kikunoi', KIKUNOI.name, 'Dinner'],
    ['夕食@荒井屋 本店', ARAIYA.name, '夕食'],
    // The name in full-width letters.
    ['Dinner at ＫＩＫＵＮＯＩ', KIKUNOI.name, 'Dinner'],
    ['ＫＩＫＵＮＯＩ: dinner', KIKUNOI.name, 'dinner'],
  ])('%j at %s keeps %j, and tells it', (title, name, words) => {
    const at = PLACES.find((p) => p.name === name)!;
    expect(renamed(title, at)).toEqual({
      words,
      place: at,
      notes: [{ date: DAY, title, what: 'named', text: `"${title}" is now called by its place, ${name}, with "${words}" under it.` }],
    });
  });

  it('takes out the name only as whole words', () => {
    // "in" inside a word is not the "in" before a place.
    expect(renamed('Checkin Kikunoi', KIKUNOI).words).toBe('Checkin');
    expect(renamed('Kikunoi-ya dinner', named('ya', 'Kikunoi-ya')).words).toBe('dinner');
    // "at" must be a word of its own; "@" need not be.
    expect(renamed('Dinner atKikunoi', KIKUNOI).words).toBe('Dinner atKikunoi');
    expect(renamed('Dinner @Kikunoi', KIKUNOI).words).toBe('Dinner');
  });

  it('keeps whole a Japanese title where a particle follows the name straight away', () => {
    expect(renamed('荒井屋 本店で夕食', ARAIYA)).toEqual({
      words: '荒井屋 本店で夕食',
      place: ARAIYA,
      notes: [{ date: DAY, title: '荒井屋 本店で夕食', what: 'named', text: '"荒井屋 本店で夕食" is now called by its place, 荒井屋 本店, with "荒井屋 本店で夕食" under it.' }],
    });
  });

  it('keeps the words it leaves as they were typed when the name is found as typed', () => {
    expect(renamed('ＤＩＮＮＥＲ at Kikunoi', KIKUNOI).words).toBe('ＤＩＮＮＥＲ');
  });

  it('is kept whole, and told, when it does not mention the place', () => {
    expect(renamed('Train', TOKYO_ST)).toEqual({
      words: 'Train',
      place: TOKYO_ST,
      notes: [{ date: DAY, title: 'Train', what: 'named', text: '"Train" is now called by its place, Tokyo Station, with "Train" under it.' }],
    });
    expect(renamed('夕食', ARAIYA)).toEqual({
      words: '夕食',
      place: ARAIYA,
      notes: [{ date: DAY, title: '夕食', what: 'named', text: '"夕食" is now called by its place, 荒井屋 本店, with "夕食" under it.' }],
    });
  });

  it('trims what it keeps, and says the trimmed title and place name in the note', () => {
    const at = named('k', '  Kikunoi ');
    expect(renamed('  Dinner at Kikunoi  ', at)).toEqual({
      words: 'Dinner',
      place: at,
      notes: [{ date: DAY, title: 'Dinner at Kikunoi', what: 'named', text: '"Dinner at Kikunoi" is now called by its place, Kikunoi, with "Dinner" under it.' }],
    });
  });
});

describe('renameByPlace: brackets left around the words', () => {
  it.each([
    ['Tokyo Station (白い恋人)', '白い恋人'],
    ['Tokyo Station（白い恋人）', '白い恋人'],
    ['Tokyo Station [B2]', 'B2'],
    ['Tokyo Station ［B2］', 'B2'],
    ['Tokyo Station 「白い恋人」', '白い恋人'],
    ['Tokyo Station 『白い恋人』', '白い恋人'],
    ['Tokyo Station ( lockers )', 'lockers'],
  ])('come off when one pair wraps all that is left: %j keeps %j', (title, words) => {
    expect(renamed(title, TOKYO_ST).words).toBe(words);
  });

  it.each([
    ['two pairs', 'Tokyo Station (lunch) (dinner)', '(lunch) (dinner)'],
    ['a pair inside the pair', 'Tokyo Station (a (b) c)', '(a (b) c)'],
    ['a pair doubled', 'Tokyo Station ((lockers))', '((lockers))'],
    ['a pair that does not match', 'Tokyo Station (白い恋人」', '(白い恋人」'],
    ['another pair that does not match', 'Tokyo Station 「白い恋人)', '「白い恋人)'],
    ['words after the pair', 'Tokyo Station [B2] lockers', '[B2] lockers'],
    ['words before the pair', 'Tokyo Station lockers (B2)', 'lockers (B2)'],
  ])('stay with %s: %j keeps %j', (_how, title, words) => {
    const r = renamed(title, TOKYO_ST);
    expect(r.words).toBe(words);
    expect(r.notes).toEqual([{ date: DAY, title, what: 'named', text: `"${title}" is now called by its place, Tokyo Station, with "${words}" under it.` }]);
  });

  it('are left alone on a title that never had the place in it', () => {
    expect(renamed('(lunch)', TOKYO_ST).words).toBe('(lunch)');
    expect(renamed('(lunch)', null).words).toBe('(lunch)');
  });
});

describe('renameByPlace: a block with no named place', () => {
  it('keeps the title, joins the local title to it, and tells nothing', () => {
    expect(renamed('Walk', null)).toEqual({ words: 'Walk', place: undefined, notes: [] });
    expect(renamed('  Walk ', null).words).toBe('Walk');
    expect(renamed('Walk', null, '散歩')).toEqual({ words: 'Walk 散歩', place: undefined, notes: [] });
    expect(renamed('', null, '散歩').words).toBe('散歩');
    expect(renamed('', null, '  ').words).toBe('');
    // Not said twice.
    expect(renamed('Walk 散歩', null, '散歩').words).toBe('Walk 散歩');
  });

  it('treats a place with an empty name the same, and leaves the place alone', () => {
    for (const name of ['', '   ']) {
      const blank = named('blank', name);
      expect(renamed('Kajo Park', blank, '鹿城公園')).toEqual({ words: 'Kajo Park 鹿城公園', place: blank, notes: [] });
    }
    // Its local name is no name to be called by either.
    const localOnly = named('local-only', '', '荒井屋 本店');
    expect(renamed('荒井屋 本店', localOnly)).toEqual({ words: '荒井屋 本店', place: localOnly, notes: [] });
  });

  it('treats a place id that points at nothing as no place, and keeps the id', () => {
    const { state, notes } = renameByPlace(v2([ev2('a', { title: 'Kajo Park', titleLocal: '鹿城公園', placeId: 'gone' })]));
    expect(state.events.a).toMatchObject({ title: 'Kajo Park 鹿城公園', placeId: 'gone' });
    expect(state.places).toEqual({});
    expect(notes).toEqual([]);
  });
});

describe('renameByPlace: the local title', () => {
  it("is dropped when it is the place's local name", () => {
    expect(renamed('Tokyo Station', TOKYO_ST, '東京駅')).toEqual({ words: '', place: TOKYO_ST, notes: [] });
    expect(renamed('Tokyo Station', TOKYO_ST, ' 東京駅 ')).toEqual({ words: '', place: TOKYO_ST, notes: [] });
    expect(renamed('Araiya Honten', ARAIYA_EN, '荒井屋　本店')).toEqual({ words: '', place: ARAIYA_EN, notes: [] });
    // Also beside words of the person's own.
    expect(renamed('Lunch at Tokyo Station', TOKYO_ST, '東京駅').words).toBe('Lunch');
  });

  it("is dropped when it is the place's name", () => {
    expect(renamed('Kajo Park', KAJO, 'KAJO PARK')).toEqual({ words: '', place: KAJO, notes: [] });
    expect(renamed('荒井屋 本店', ARAIYA, '荒井屋 本店')).toEqual({ words: '', place: ARAIYA, notes: [] });
  });

  it('is dropped when it is a name of the place with a space more or less', () => {
    expect(renamed('Araiya Honten', ARAIYA_EN, '荒井屋本店')).toEqual({ words: '', place: ARAIYA_EN, notes: [] });
    expect(renamed('荒井屋 本店', ARAIYA, '荒井屋本店')).toEqual({ words: '', place: ARAIYA, notes: [] });
    expect(renamed('Dinner at Kikunoi', KIKUNOI, 'Kiku noi').words).toBe('Dinner');
  });

  it('becomes the local name of a place that has none, when the title was the place', () => {
    const { words, place: after, notes } = renamed('Kajo Park', KAJO, '鹿城公園');
    expect(words).toBe('');
    expect(after).toEqual({ ...KAJO, nameLocal: '鹿城公園' });
    expect(notes).toEqual([]);
    // Trimmed on the way.
    expect(renamed('Kajo Park', KAJO, '  鹿城公園 ').place!.nameLocal).toBe('鹿城公園');
  });

  it('is the words, and leaves the place alone, when there was no title beside it', () => {
    for (const title of ['', '   ']) {
      expect(renamed(title, KAJO, '夕食')).toEqual({ words: '夕食', place: KAJO, notes: [] });
      expect(renamed(title, TOKYO_ST, 'とうきょうえき')).toEqual({ words: 'とうきょうえき', place: TOKYO_ST, notes: [] });
      // Still dropped when it is the place's name or local name.
      expect(renamed(title, TOKYO_ST, '東京駅')).toEqual({ words: '', place: TOKYO_ST, notes: [] });
      expect(renamed(title, KAJO, 'Kajo Park')).toEqual({ words: '', place: KAJO, notes: [] });
    }
  });

  it('becomes the local name when the title was the first words of the place, which is told', () => {
    const { words, place: after, notes } = renamed('Kajo', KAJO, '鹿城公園');
    expect(words).toBe('');
    expect(after!.nameLocal).toBe('鹿城公園');
    expect(notes).toEqual([{ date: DAY, title: 'Kajo', what: 'named', text: '"Kajo" is now called by its place, Kajo Park.' }]);
  });

  it('joins the words when the place has a local name of its own', () => {
    expect(renamed('Tokyo Station', TOKYO_ST, 'とうきょうえき')).toEqual({ words: 'とうきょうえき', place: TOKYO_ST, notes: [] });
    expect(renamed('Lunch at Tokyo Station', TOKYO_ST, '昼食')).toMatchObject({
      words: 'Lunch 昼食',
      place: TOKYO_ST,
      notes: [{ text: '"Lunch at Tokyo Station" is now called by its place, Tokyo Station, with "Lunch 昼食" under it.' }],
    });
  });

  it('joins the words, and leaves the place alone, when the title said more than the place', () => {
    expect(renamed('Dinner at Kikunoi', KIKUNOI, '夕食')).toMatchObject({ words: 'Dinner 夕食', place: KIKUNOI });
    expect(renamed('Train', KIKUNOI, '電車')).toMatchObject({ words: 'Train 電車', place: KIKUNOI });
    // Not said twice.
    expect(renamed('Dinner 夕食 at Kikunoi', KIKUNOI, '夕食')).toMatchObject({ words: 'Dinner 夕食', place: KIKUNOI });
    expect(renamed('Dinner at Kikunoi', KIKUNOI, 'DINNER')).toMatchObject({ words: 'Dinner', place: KIKUNOI });
  });

  it('names the place once: a later block there with another local title keeps it as words', () => {
    const { state } = renameByPlace(
      v2(
        [ev2('a', { title: 'Kajo Park', titleLocal: '鹿城公園', placeId: KAJO.id }), ev2('b', { title: 'Kajo Park', titleLocal: '鹿城', placeId: KAJO.id, pos: 'j' })],
        [KAJO],
      ),
    );
    expect(state.places[KAJO.id]!.nameLocal).toBe('鹿城公園');
    expect(state.events.a!.title).toBe('');
    expect(state.events.b!.title).toBe('鹿城');
  });

  it('is no local title when it is blank or not text', () => {
    expect(renamed('Kajo Park', KAJO, '   ')).toEqual({ words: '', place: KAJO, notes: [] });
    const odd = { ...ev2('a', { title: 'Walk' }), titleLocal: 42 } as unknown as TripEventV2;
    expect(renameByPlace(v2([odd])).state.events.a!.title).toBe('Walk');
  });
});

describe('renameByPlace: the rest of the trip', () => {
  it('takes the titleLocal key off every event, whatever it held', () => {
    const missing = ev2('missing', { pos: 'd' }) as Partial<TripEventV2>;
    delete missing.titleLocal;
    const { state } = renameByPlace(
      v2(
        [
          ev2('a', { title: 'Kajo Park', titleLocal: '鹿城公園', placeId: KAJO.id }),
          ev2('b', { title: 'Train', titleLocal: '電車', placeId: TOKYO_ST.id, pos: 'b' }),
          ev2('c', { title: 'Walk', titleLocal: '', pos: 'c' }),
          missing as TripEventV2,
          { ...ev2('odd', { pos: 'e' }), titleLocal: null } as unknown as TripEventV2,
        ],
        [KAJO, TOKYO_ST],
      ),
    );
    expect(Object.keys(state.events)).toEqual(['a', 'b', 'c', 'missing', 'odd']);
    for (const e of Object.values(state.events)) expect(Object.keys(e)).not.toContain('titleLocal');
  });

  it('keeps every other field of an event as it was', () => {
    const onward = transport({ title: 'Taxi', estMin: 15 });
    const was = ev2('a', {
      title: 'Dinner at Kikunoi',
      titleLocal: '夕食',
      placeId: KIKUNOI.id,
      categoryId: 'meal',
      start: 1080,
      end: 1200,
      partId: 'evening',
      cost: { amount: 30000, currency: 'JPY', perPerson: true },
      url: 'https://example.com',
      notes: 'Jacket',
      onward,
    });
    const { state } = renameByPlace(v2([was], [KIKUNOI]));
    const { titleLocal: _gone, ...rest } = was;
    expect(state.events.a).toEqual({ ...rest, title: 'Dinner 夕食' });
  });

  it('leaves a block with no category when its category is not in the trip', () => {
    const { state } = renameByPlace(
      v2([
        ev2('known', { categoryId: 'meal' }),
        ev2('gone', { categoryId: 'transit', pos: 'j' }),
        ev2('blank', { categoryId: '', pos: 'k' }),
        { ...ev2('odd', { pos: 'l' }), categoryId: 7 } as unknown as TripEventV2,
      ]),
    );
    expect(state.events.known!.categoryId).toBe('meal');
    expect(state.events.gone!.categoryId).toBeNull();
    expect(state.events.blank!.categoryId).toBeNull();
    expect(state.events.odd!.categoryId).toBeNull();
    expect(state.trip.categories).toEqual(emptyState().trip.categories);
  });

  it('leaves every block with no category in a trip that has none', () => {
    const { state } = renameByPlace(v2([ev2('a', { categoryId: 'activity' }), ev2('b', { categoryId: 'meal', pos: 'j' })], [], { categories: [] }));
    expect(state.trip.categories).toEqual([]);
    expect(Object.values(state.events).map((e) => e.categoryId)).toEqual([null, null]);
    expect(validateState(state)).toEqual([]);
  });

  it('keeps the trip, the days, the stays and the places it does not name', () => {
    const input = v2([ev2('a', { title: 'Kajo Park', titleLocal: '鹿城公園', placeId: KAJO.id })], [KAJO, KIKUNOI]);
    input.days[DAY] = { date: DAY, label: 'Kyoto', notes: '', onward: transport({ title: 'Taxi' }) };
    input.stays.s = { id: 's', name: 'Ryokan', placeId: KIKUNOI.id, checkIn: DAY, nights: 2, cost: null, url: '', notes: '' };
    const { state } = renameByPlace(input);
    expect(state.trip).toEqual(input.trip);
    expect(state.days).toEqual(input.days);
    expect(state.stays).toEqual(input.stays);
    expect(state.places).toEqual({ [KAJO.id]: { ...KAJO, nameLocal: '鹿城公園' }, [KIKUNOI.id]: KIKUNOI });
    expect(validateState(state)).toEqual([]);
  });

  it('does not change its input', () => {
    const input = v2(
      [
        ev2('a', { title: 'Kajo Park', titleLocal: '鹿城公園', placeId: KAJO.id }),
        ev2('b', { title: 'Dinner at Kikunoi', titleLocal: '夕食', placeId: KIKUNOI.id, categoryId: 'gone', pos: 'j' }),
        ev2('c', { title: 'Walk', titleLocal: '散歩', pos: 'k' }),
      ],
      [KAJO, KIKUNOI],
    );
    const copy = structuredClone(input);
    expect(() => renameByPlace(deepFreeze(input))).not.toThrow();
    expect(input).toEqual(copy);
  });

  it('gives the same result for the same input', () => {
    const input = () => v2([ev2('a', { title: 'Dinner at Kikunoi', titleLocal: '夕食', placeId: KIKUNOI.id }), ev2('b', { title: 'Kajo Park', titleLocal: '鹿城公園', placeId: KAJO.id, pos: 'j' })], [KAJO, KIKUNOI]);
    expect(renameByPlace(input())).toEqual(renameByPlace(input()));
  });
});

describe('renameByPlace: odd data', () => {
  it('reads a place with no local name field like one with an empty local name', () => {
    const bare = named('bare', 'Kajo Park') as Partial<Place>;
    delete bare.nameLocal;
    const input = v2(
      [
        ev2('a', { title: 'Picnic in Kajo Park', titleLocal: 'ピクニック', placeId: 'bare' }),
        ev2('b', { title: 'Kajo Park', placeId: 'bare', pos: 'j' }),
        ev2('c', { title: 'Kajo Park', titleLocal: '鹿城公園', placeId: 'bare', pos: 'k' }),
      ],
      [bare as Place],
    );
    let out: ReturnType<typeof renameByPlace> | undefined;
    expect(() => (out = renameByPlace(input))).not.toThrow();
    expect(out!.state.events.a!.title).toBe('Picnic ピクニック');
    expect(out!.state.events.b!.title).toBe('');
    expect(out!.state.events.c!.title).toBe('');
    expect(out!.state.places.bare!.nameLocal).toBe('鹿城公園');
    expect(out!.notes.map((n) => n.title)).toEqual(['Picnic in Kajo Park']);
  });

  it('treats a place whose name is not text as a place with no name', () => {
    const odd = { ...named('odd', 'x'), name: null } as unknown as Place;
    const { state, notes } = renameByPlace(v2([ev2('a', { title: 'Kajo Park', titleLocal: '鹿城公園', placeId: 'odd' })], [odd]));
    expect(state.events.a!.title).toBe('Kajo Park 鹿城公園');
    expect(state.places.odd).toEqual(odd);
    expect(notes).toEqual([]);
  });

  it('drops an event that is not an event, and keeps the others', () => {
    const input = v2([ev2('a', { title: 'Walk' })]);
    const events = input.events as Record<string, unknown>;
    events.gone = null;
    events.number = 42;
    events.text = 'Lunch';
    let out: ReturnType<typeof renameByPlace> | undefined;
    expect(() => (out = renameByPlace(input))).not.toThrow();
    expect(Object.keys(out!.state.events)).toEqual(['a']);
    expect(out!.state.events.a!.title).toBe('Walk');
  });

  it('keeps the categories it can read when the list holds something else', () => {
    const categories = [null, { id: 'meal', name: 'Meal', paint: 'rust' }] as unknown as TripStateV2['trip']['categories'];
    const input = v2([ev2('a', { categoryId: 'meal' }), ev2('b', { categoryId: 'activity', pos: 'j' })], [], { categories });
    let out: ReturnType<typeof renameByPlace> | undefined;
    expect(() => (out = renameByPlace(input))).not.toThrow();
    expect(out!.state.events.a!.categoryId).toBe('meal');
    expect(out!.state.events.b!.categoryId).toBeNull();
  });

  it('leaves every block with no category when the categories are not a list', () => {
    const input = v2([ev2('a', { categoryId: 'meal' })], [], { categories: 'meal' as never });
    let out: ReturnType<typeof renameByPlace> | undefined;
    expect(() => (out = renameByPlace(input))).not.toThrow();
    expect(out!.state.events.a!.categoryId).toBeNull();
  });

  it('writes a local name under the key the place is stored under, even when its id says otherwise', () => {
    const misfiled = { ...named('q', 'Kajo Park') };
    const input: TripStateV2 = { ...v2([ev2('a', { title: 'Kajo Park', titleLocal: '鹿城公園', placeId: 'p' })]), places: { p: misfiled } };
    const { state } = renameByPlace(input);
    expect(Object.keys(state.places)).toEqual(['p']);
    expect(state.places.p).toEqual({ ...misfiled, nameLocal: '鹿城公園' });
    expect(state.events.a!.title).toBe('');
  });
});

describe('renameByPlace: notes', () => {
  it('tells only of blocks whose title was not just the place', () => {
    const { notes } = renameByPlace(
      v2(
        [
          ev2('same', { title: 'Tokyo Station', placeId: TOKYO_ST.id }),
          ev2('local', { title: '東京駅', placeId: TOKYO_ST.id, pos: 'b' }),
          ev2('blank', { title: '  ', titleLocal: '東京駅', placeId: TOKYO_ST.id, pos: 'c' }),
          ev2('unplaced', { title: 'Walk', pos: 'd' }),
          ev2('more', { title: 'Lunch at Tokyo Station', placeId: TOKYO_ST.id, pos: 'e' }),
          ev2('other', { title: 'Train', placeId: TOKYO_ST.id, pos: 'f' }),
        ],
        [TOKYO_ST],
      ),
    );
    expect(notes.map((n) => n.title)).toEqual(['Lunch at Tokyo Station', 'Train']);
    expect(notes.every((n) => n.what === 'named')).toBe(true);
  });

  it('lists them by date, and in the order of the events within a day', () => {
    const { notes } = renameByPlace(
      v2(
        [
          ev2('c', { date: NEXT, title: 'Picnic in Kajo Park', placeId: KAJO.id }),
          ev2('a', { date: DAY, title: 'Dinner at Kikunoi', placeId: KIKUNOI.id }),
          ev2('d', { date: PREV, title: 'Train', placeId: TOKYO_ST.id }),
          ev2('b', { date: DAY, title: 'Tea', placeId: KIKUNOI.id, pos: 'j' }),
        ],
        [KAJO, KIKUNOI, TOKYO_ST],
      ),
    );
    expect(notes.map((n) => [n.date, n.title])).toEqual([
      [PREV, 'Train'],
      [DAY, 'Dinner at Kikunoi'],
      [DAY, 'Tea'],
      [NEXT, 'Picnic in Kajo Park'],
    ]);
  });

  it('words a note with the words kept, or without them when none are', () => {
    const { notes } = renameByPlace(
      v2(
        [ev2('a', { title: 'Dinner at 荒井屋 本店', placeId: ARAIYA.id }), ev2('b', { title: 'Kajo', titleLocal: '鹿城公園', placeId: KAJO.id, pos: 'j' })],
        [ARAIYA, KAJO],
      ),
    );
    expect(notes).toEqual([
      { date: DAY, title: 'Dinner at 荒井屋 本店', what: 'named', text: '"Dinner at 荒井屋 本店" is now called by its place, 荒井屋 本店, with "Dinner" under it.' },
      { date: DAY, title: 'Kajo', what: 'named', text: '"Kajo" is now called by its place, Kajo Park.' },
    ]);
  });
});

describe('readTripFile after renameByPlace', () => {
  it('returns a file it already brought to the current version as it is', () => {
    const first = readTripFile({
      version: 2,
      state: v2(
        [
          ev2('a', { title: 'Dinner at 荒井屋 本店', titleLocal: '夕食', placeId: ARAIYA.id, categoryId: 'meal' }),
          ev2('b', { title: 'Kajo Park', titleLocal: '鹿城公園', placeId: KAJO.id, categoryId: 'gone', pos: 'j' }),
          ev2('c', { title: 'Walk', titleLocal: '散歩', pos: 'k' }),
        ],
        [ARAIYA, KAJO],
      ),
    })!;
    expect(first.file.version).toBe(4);
    expect(first.file.state.events.a).toMatchObject({ title: 'Dinner 夕食', categoryId: 'meal' });
    expect(first.file.state.events.b).toMatchObject({ title: '', categoryId: null });
    expect(first.file.state.events.c).toMatchObject({ title: 'Walk 散歩' });
    expect(first.file.state.places[KAJO.id]!.nameLocal).toBe('鹿城公園');
    expect(first.report!.notes).toHaveLength(1);

    const again = readTripFile(first.file)!;
    expect(again.file).toBe(first.file);
    expect(again.report).toBeNull();
    // A copy, as from a saved file, reads the same.
    const fromDisk = readTripFile(JSON.parse(JSON.stringify(first.file)) as unknown)!;
    expect(fromDisk.file).toEqual(first.file);
    expect(fromDisk.report).toBeNull();
  });

  it('does not rename the blocks of a version-3 file even when renaming them again would change them', () => {
    // Words that happen to be the place's name are the person's own once the file is version 3.
    const state = { ...v2([], [KAJO]), events: { a: { ...ev('a'), title: 'Kajo Park', placeId: KAJO.id } } };
    const file: TripFileV3 = { version: 3, state };
    const read = readTripFile(file)!;
    // Only the transport moves on from version 3 (see arrive.test.ts); there is none here.
    expect(read.file.version).toBe(4);
    expect(read.file.state.events).toEqual(state.events);
    expect(read.file.state.events.a!.title).toBe('Kajo Park');
    expect(read.report).toBeNull();
    // Nor those of a version-4 file, which is returned as it is.
    const current: TripFile = { version: 4, state: read.file.state };
    expect(readTripFile(current)!.file).toBe(current);
    expect(current.state.events.a!.title).toBe('Kajo Park');
  });
});
