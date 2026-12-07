import { describe, expect, it } from 'vitest';
import { faceFrom, faceOf, nameOf, UNTITLED } from '../src/face.ts';
import type { Face } from '../src/face.ts';
import type { Place, TripEvent, TripState } from '../src/types.ts';
import { ev, place, stateWith } from './helpers.ts';

const MEAL = { id: 'meal', name: 'Meal', paint: 'rust' as const };

function named(id: string, name: string, nameLocal = ''): Place {
  return { ...place(id), name, nameLocal };
}

const ARAIYA = named('araiya', 'Araiya Honten', '荒井屋 本店');

/** A state holding `event` and the places it might point at. */
function with1(event: TripEvent, places: Place[] = [ARAIYA]): TripState {
  return stateWith([event], places);
}

function face(over: Partial<TripEvent>, places?: Place[]): Face {
  const e = ev('a', over);
  return faceOf(with1(e, places), e);
}

describe('faceOf: the title is the place, else the words, else the category', () => {
  type Row = [string, Partial<TripEvent>, Pick<Face, 'title' | 'by' | 'categoryUnder' | 'wordsUnder'>];
  const rows: Row[] = [
    ['place, words and category', { placeId: 'araiya', title: 'Dinner', categoryId: 'meal' }, { title: 'Araiya Honten', by: 'place', categoryUnder: MEAL, wordsUnder: 'Dinner' }],
    ['place and words', { placeId: 'araiya', title: 'Dinner', categoryId: null }, { title: 'Araiya Honten', by: 'place', categoryUnder: null, wordsUnder: 'Dinner' }],
    ['place and category', { placeId: 'araiya', title: '', categoryId: 'meal' }, { title: 'Araiya Honten', by: 'place', categoryUnder: MEAL, wordsUnder: '' }],
    ['place only', { placeId: 'araiya', title: '', categoryId: null }, { title: 'Araiya Honten', by: 'place', categoryUnder: null, wordsUnder: '' }],
    ['words and category', { placeId: null, title: 'Dinner', categoryId: 'meal' }, { title: 'Dinner', by: 'words', categoryUnder: MEAL, wordsUnder: '' }],
    ['words only', { placeId: null, title: 'Dinner', categoryId: null }, { title: 'Dinner', by: 'words', categoryUnder: null, wordsUnder: '' }],
    ['category only', { placeId: null, title: '', categoryId: 'meal' }, { title: 'Meal', by: 'category', categoryUnder: null, wordsUnder: '' }],
    ['none of them', { placeId: null, title: '', categoryId: null }, { title: '', by: 'none', categoryUnder: null, wordsUnder: '' }],
  ];

  it.each(rows)('with %s', (_name, over, want) => {
    const f = face(over);
    expect(f).toMatchObject(want);
    // The place and the category are given whatever the title is.
    expect(f.place).toEqual(over.placeId ? ARAIYA : null);
    expect(f.category).toEqual(over.categoryId ? MEAL : null);
    // The local name only follows a title that is the place.
    expect(f.local).toBe(want.by === 'place' ? '荒井屋 本店' : '');
  });

  it('never shows a thing twice: what is the title is not on the line under it', () => {
    for (const [, over] of rows) {
      const f = face(over);
      if (f.by === 'words') expect(f.wordsUnder).toBe('');
      if (f.by === 'category') expect(f.categoryUnder).toBeNull();
    }
  });
});

describe('faceOf: odd and empty values', () => {
  it('falls through to the words when the place has an empty name, and still gives the place', () => {
    for (const name of ['', '   ']) {
      const blank = named('blank', name, '函館朝市');
      const f = face({ placeId: 'blank', title: 'Breakfast', categoryId: 'meal' }, [blank]);
      expect(f).toMatchObject({ title: 'Breakfast', by: 'words', local: '', place: blank, category: MEAL, categoryUnder: MEAL, wordsUnder: '' });
    }
    expect(face({ placeId: 'blank', title: '', categoryId: 'meal' }, [named('blank', '')])).toMatchObject({ title: 'Meal', by: 'category' });
    expect(face({ placeId: 'blank', title: '', categoryId: null }, [named('blank', '')])).toMatchObject({ title: '', by: 'none' });
  });

  it('treats a place id that points at nothing as no place', () => {
    const f = face({ placeId: 'gone', title: 'Dinner', categoryId: 'meal' });
    expect(f).toEqual({ title: 'Dinner', by: 'words', local: '', place: null, category: MEAL, categoryUnder: MEAL, wordsUnder: '' });
    expect(face({ placeId: 'gone', title: '', categoryId: null })).toMatchObject({ title: '', by: 'none', place: null });
  });

  it('treats a category id that points at nothing as no category', () => {
    expect(face({ placeId: 'araiya', title: 'Dinner', categoryId: 'gone' })).toMatchObject({ title: 'Araiya Honten', category: null, categoryUnder: null });
    expect(face({ placeId: null, title: '', categoryId: 'gone' })).toEqual({
      title: '',
      by: 'none',
      local: '',
      place: null,
      category: null,
      categoryUnder: null,
      wordsUnder: '',
    });
  });

  it('works in a trip with no categories at all', () => {
    const e = ev('a', { title: '', categoryId: 'meal' });
    const s = stateWith([e], [], { categories: [] });
    expect(faceOf(s, e)).toMatchObject({ title: '', by: 'none', category: null });
  });

  it('leaves out a local name that is the same as the name, and trims both', () => {
    expect(face({ placeId: 'same' }, [named('same', '荒井屋 本店', '荒井屋 本店')])).toMatchObject({ title: '荒井屋 本店', local: '' });
    expect(face({ placeId: 'same' }, [named('same', ' 荒井屋 本店 ', '荒井屋 本店  ')])).toMatchObject({ title: '荒井屋 本店', local: '' });
    expect(face({ placeId: 'none' }, [named('none', 'Kajo Park', '')])).toMatchObject({ title: 'Kajo Park', local: '' });
    expect(face({ placeId: 'blank' }, [named('blank', 'Kajo Park', '   ')])).toMatchObject({ title: 'Kajo Park', local: '' });
    expect(face({ placeId: 'other' }, [named('other', '  Kajo Park ', ' 鹿城公園 ')])).toMatchObject({ title: 'Kajo Park', local: '鹿城公園' });
  });

  it('leaves out a local name that is the name in another case or width', () => {
    for (const local of ['KAJO PARK', 'kajo park', 'ＫＡＪＯ ＰＡＲＫ', 'Ｋａｊｏ　Ｐａｒｋ']) {
      expect(face({ placeId: 'p' }, [named('p', 'Kajo Park', local)]), local).toMatchObject({ title: 'Kajo Park', local: '' });
    }
    expect(face({ placeId: 'p' }, [named('p', 'ＡＲＡＩＹＡ', 'Araiya')])).toMatchObject({ title: 'ＡＲＡＩＹＡ', local: '' });
    // Another name altogether is still shown.
    expect(face({ placeId: 'p' }, [named('p', 'Kajo Park', 'Kajo Garden')])).toMatchObject({ local: 'Kajo Garden' });
  });

  it('treats whitespace-only words as none, and trims the words it shows', () => {
    expect(face({ placeId: null, title: '   ', categoryId: 'meal' })).toMatchObject({ title: 'Meal', by: 'category', wordsUnder: '' });
    expect(face({ placeId: null, title: ' \t\n', categoryId: null })).toMatchObject({ title: '', by: 'none', wordsUnder: '' });
    expect(face({ placeId: 'araiya', title: '   ', categoryId: null })).toMatchObject({ title: 'Araiya Honten', wordsUnder: '' });
    expect(face({ placeId: 'araiya', title: '  Dinner ', categoryId: null })).toMatchObject({ wordsUnder: 'Dinner' });
    expect(face({ placeId: null, title: '  Dinner ', categoryId: null })).toMatchObject({ title: 'Dinner', by: 'words' });
  });
});

describe('faceFrom', () => {
  it('gives what faceOf gives for the place and category it is handed', () => {
    const blocks: Partial<TripEvent>[] = [
      { placeId: 'araiya', title: 'Dinner', categoryId: 'meal' },
      { placeId: null, title: 'Dinner', categoryId: null },
      { placeId: null, title: '', categoryId: 'meal' },
      { placeId: null, title: '', categoryId: null },
    ];
    for (const over of blocks) {
      const e = ev('a', over);
      expect(faceFrom(e, over.placeId ? ARAIYA : null, over.categoryId ? MEAL : null)).toEqual(faceOf(with1(e), e));
    }
  });

  it('does not throw on a place with no local name, a place with no name, or a block with no title', () => {
    const bare = { ...ARAIYA } as Partial<Place>;
    delete bare.nameLocal;
    expect(faceFrom({ title: 'Dinner' }, bare as Place, MEAL)).toMatchObject({ title: 'Araiya Honten', by: 'place', local: '', wordsUnder: 'Dinner' });
    const nameless = { ...ARAIYA } as Partial<Place>;
    delete nameless.name;
    expect(faceFrom({ title: 'Dinner' }, nameless as Place, null)).toMatchObject({ title: 'Dinner', by: 'words', local: '' });
    expect(faceFrom({ title: 'Dinner' }, { ...ARAIYA, name: null } as unknown as Place, null)).toMatchObject({ title: 'Dinner', by: 'words' });
    expect(faceFrom({} as Pick<TripEvent, 'title'>, ARAIYA, MEAL)).toMatchObject({ title: 'Araiya Honten', wordsUnder: '' });
    expect(faceFrom({} as Pick<TripEvent, 'title'>, null, MEAL)).toMatchObject({ title: 'Meal', by: 'category' });
    expect(faceFrom({} as Pick<TripEvent, 'title'>, null, null)).toMatchObject({ title: '', by: 'none' });
  });

  it('does the same through faceOf and nameOf for a place with no local name', () => {
    const bare = { ...ARAIYA } as Partial<Place>;
    delete bare.nameLocal;
    const e = ev('a', { placeId: 'araiya', title: 'Dinner' });
    const s = stateWith([e], [bare as Place]);
    expect(faceOf(s, e)).toMatchObject({ title: 'Araiya Honten', local: '' });
    expect(nameOf(s, e)).toBe('Araiya Honten');
  });
});

describe('nameOf', () => {
  it('is the title of the face', () => {
    expect(nameOf(with1(ev('a', { placeId: 'araiya', title: 'Dinner' })), ev('a', { placeId: 'araiya', title: 'Dinner' }))).toBe('Araiya Honten');
    expect(nameOf(with1(ev('a', { title: 'Dinner' })), ev('a', { title: 'Dinner' }))).toBe('Dinner');
    expect(nameOf(with1(ev('a', { title: '', categoryId: 'meal' })), ev('a', { title: '', categoryId: 'meal' }))).toBe('Meal');
  });

  it('is never empty: a block with nothing to go by is Untitled', () => {
    expect(UNTITLED).toBe('Untitled');
    const blanks: Partial<TripEvent>[] = [
      { title: '', categoryId: null, placeId: null },
      { title: '   ', categoryId: null, placeId: null },
      { title: '', categoryId: 'gone', placeId: 'gone' },
      { title: ' ', categoryId: null, placeId: 'blank' },
    ];
    for (const over of blanks) {
      const e = ev('a', over);
      expect(nameOf(stateWith([e], [named('blank', ' ')]), e), JSON.stringify(over)).toBe(UNTITLED);
    }
    for (const title of ['', ' ', 'Dinner']) {
      for (const categoryId of [null, 'meal', 'gone']) {
        for (const placeId of [null, 'araiya', 'gone']) {
          const e = ev('a', { title, categoryId, placeId });
          expect(nameOf(with1(e), e).trim()).not.toBe('');
        }
      }
    }
  });
});
