import { describe, expect, it } from 'vitest';
import { BLOCK_MAX, JOIN_GAP, PIN, TILE, TILE_TOUCH, colsFor, faceOf, latOf, layoutMarks, lngOf, shapeOf, toSpot } from './marks.ts';
import type { Mark, Spot } from './marks.ts';
import { mercX, mercY } from './routes.ts';

/** How many px one unit of Mercator is at this zoom. */
const world = (zoom: number) => 512 * 2 ** zoom;
/** A stop `x`, `y` px from a corner at zoom 12, so the tests can think in px. */
const Z = 12;
const at = (id: string, x: number, y: number, face = id): Spot => ({ id, x: 0.4 + x / world(Z), y: 0.4 + y / world(Z), face });
const shape = (marks: Mark[]) => marks.map((m) => m.tiles.map((t) => t.ids.join('+')).join(' ') + (m.more ? ` +${m.more.count}` : ''));
/** A mark's box on screen at a zoom: [left, top, right, bottom]. */
const boxOf = (m: Mark, zoom: number) => [m.x * world(zoom) - m.w / 2, m.y * world(zoom) - m.h / 2, m.x * world(zoom) + m.w / 2, m.y * world(zoom) + m.h / 2] as const;

describe('what a pin shows', () => {
  it('is its number, so a stop and its backup show the same', () => {
    expect(faceOf({ n: 6, state: 'placed' })).toBe(faceOf({ n: 6, state: 'backup' }));
    expect(faceOf({ n: 6, state: 'placed' })).not.toBe(faceOf({ n: 7, state: 'placed' }));
  });
  it('is its kind when it has no number', () => {
    expect(faceOf({ n: null, state: 'placed' })).toBe('blank');
    expect(faceOf({ n: null, state: 'candidate' })).toBe('candidate');
    // A candidate is never one with a numbered stop, whatever number it carries.
    expect(faceOf({ n: 3, state: 'candidate' })).toBe('candidate');
  });
});

describe('the shape of a block', () => {
  it('puts up to four in a row, then three or four, whichever leaves fewer places empty', () => {
    expect([1, 2, 3, 4].map(colsFor)).toEqual([1, 2, 3, 4]);
    expect([5, 6, 7, 8, 9, 10, 11, 12].map(colsFor)).toEqual([3, 3, 4, 4, 3, 4, 4, 4]);
  });
  it('is a pin for one tile, and tiles edge to edge inside an ink edge for more', () => {
    expect(shapeOf(1)).toEqual({ cols: 1, rows: 1, w: PIN, h: PIN });
    expect(shapeOf(2)).toEqual({ cols: 2, rows: 1, w: 46, h: 24 });
    expect(shapeOf(9)).toEqual({ cols: 3, rows: 3, w: 68, h: 68 });
    expect(shapeOf(12)).toEqual({ cols: 4, rows: 3, w: 90, h: 68 });
  });
  it('never grows past its twelve places', () => {
    expect(shapeOf(40)).toEqual(shapeOf(BLOCK_MAX));
  });
  it('is an even number of px each way, so its middle falls on a px and its lines stay sharp', () => {
    for (const size of [TILE, TILE_TOUCH]) {
      for (let n = 1; n <= 14; n++) {
        const { w, h } = shapeOf(n, size);
        expect(w % 2).toBe(0);
        expect(h % 2).toBe(0);
      }
    }
  });
  it('has larger tiles on a touch screen', () => {
    expect(shapeOf(2, TILE_TOUCH)).toEqual({ cols: 2, rows: 1, w: 62, h: 32 });
  });
});

describe('which pins join', () => {
  it('leaves pins that are clear of each other alone, each where its stop is', () => {
    const marks = layoutMarks([at('a', 0, 0), at('b', 60, 0), at('c', 0, 60)], Z);
    expect(shape(marks)).toEqual(['a', 'b', 'c']);
    for (const m of marks) expect([m.w, m.h, m.cols, m.more, m.empty]).toEqual([PIN, PIN, 1, null, 0]);
    expect(marks[1]!.x).toBeCloseTo(0.4 + 60 / world(Z), 12);
  });

  it('joins two pins that would overlap into one block, in the order they were given', () => {
    const [m, ...rest] = layoutMarks([at('b', 10, 0), at('a', 0, 4)], Z);
    expect(rest).toEqual([]);
    expect(m!.ids).toEqual(['b', 'a']);
    expect(shape([m!])).toEqual(['b a']);
    expect([m!.w, m!.h, m!.cols]).toEqual([46, 24, 2]);
    // In the middle of its stops.
    expect(m!.x).toBeCloseTo(0.4 + 5 / world(Z), 12);
    expect(m!.y).toBeCloseTo(0.4 + 2 / world(Z), 12);
  });

  it('joins pins that would only just not touch: marks keep a gap between them', () => {
    expect(layoutMarks([at('a', 0, 0), at('b', PIN + JOIN_GAP - 0.5, 0)], Z)).toHaveLength(1);
    expect(layoutMarks([at('a', 0, 0), at('b', PIN + JOIN_GAP + 0.5, 0)], Z)).toHaveLength(2);
  });

  it('joins a chain: a mark that grew can reach one that neither of its parts did', () => {
    // a and c are 44 px apart, clear of each other, until b joins them both.
    expect(shape(layoutMarks([at('a', 0, 0), at('c', 44, 0)], Z))).toEqual(['a', 'c']);
    expect(shape(layoutMarks([at('a', 0, 0), at('b', 22, 0), at('c', 44, 0)], Z))).toEqual(['a b c']);
  });

  it('makes one tile of the pins that show the same thing', () => {
    const marks = layoutMarks([at('lunch', 0, 0, 'n6'), at('walk', 12, 0, 'n7'), at('udon', 6, 8, 'n6')], Z);
    expect(shape(marks)).toEqual(['lunch+udon walk']);
    expect(marks[0]!.ids).toEqual(['lunch', 'walk', 'udon']);
  });

  it('draws a mark of one tile as a pin, however many stops are in it', () => {
    const [m, ...rest] = layoutMarks([at('a', 0, 0, 'n3'), at('b', 8, 0, 'n3'), at('c', 4, 9, 'n3')], Z);
    expect(rest).toEqual([]);
    expect(shape([m!])).toEqual(['a+b+c']);
    expect([m!.w, m!.h, m!.cols, m!.empty]).toEqual([PIN, PIN, 1, 0]);
    expect(m!.tiles[0]).toMatchObject({ x: 0, y: 0 });
  });

  it('only joins pins of one number when they overlap', () => {
    expect(shape(layoutMarks([at('a', 0, 0, 'n3'), at('b', 200, 0, 'n3')], Z))).toEqual(['a', 'b']);
  });

  it('takes less room for stops that share tiles, so it reaches less far', () => {
    // Three different pins in a row make a block wide enough to touch d; with two of them one tile, it is not.
    const row = (faces: [string, string, string]) => layoutMarks([at('a', 0, 0, faces[0]), at('b', 14, 0, faces[1]), at('c', 28, 0, faces[2]), at('d', 60, 0)], Z);
    expect(shape(row(['n1', 'n2', 'n3']))).toEqual(['a b c d']);
    expect(shape(row(['n1', 'n1', 'n2']))).toEqual(['a+b c', 'd']);
  });

  it('comes apart as the map is zoomed in, and joins as it is zoomed out', () => {
    const spots = [at('a', 0, 0), at('b', 16, 0), at('c', 300, 0)];
    expect(shape(layoutMarks(spots, Z))).toEqual(['a b', 'c']);
    expect(shape(layoutMarks(spots, Z + 1))).toEqual(['a', 'b', 'c']);
    expect(shape(layoutMarks(spots, Z - 4))).toEqual(['a b c']);
  });

  it('gives the marks in the map order of their first stops', () => {
    const marks = layoutMarks([at('a', 0, 0), at('b', 300, 0), at('c', 8, 0), at('d', 600, 0), at('e', 304, 4)], Z);
    expect(shape(marks)).toEqual(['a c', 'b e', 'd']);
  });

  it('leaves no two marks touching, wherever the stops are', () => {
    let seed = 11;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (const zoom of [9, 11, 12, 13, 15]) {
      const spots = Array.from({ length: 70 }, (_, i) => at(`s${i}`, rnd() * 500, rnd() * 400, `n${i % 9}`));
      const marks = layoutMarks(spots, zoom);
      // Every stop is in exactly one mark.
      expect(marks.flatMap((m) => m.ids).sort()).toEqual(spots.map((s) => s.id).sort());
      const boxes = marks.map((m) => boxOf(m, zoom));
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const [a, b] = [boxes[i]!, boxes[j]!];
          const apart = a[0] >= b[2] + JOIN_GAP - 1e-6 || b[0] >= a[2] + JOIN_GAP - 1e-6 || a[1] >= b[3] + JOIN_GAP - 1e-6 || b[1] >= a[3] + JOIN_GAP - 1e-6;
          expect(apart).toBe(true);
        }
      }
    }
  });

  it('does not depend on where the map is slid to: only on the zoom', () => {
    const spots = [at('a', 0, 0), at('b', 16, 0), at('c', 40, 30)];
    const again = layoutMarks(spots, 11.37);
    expect(layoutMarks(spots, 11.37)).toEqual(again);
  });
});

describe('a block', () => {
  const nine = Array.from({ length: 9 }, (_, i) => at(`s${i + 1}`, (i % 3) * 6, Math.floor(i / 3) * 6));

  it('seats its tiles in rows, left to right and top to bottom, around its middle', () => {
    const [m] = layoutMarks(nine, Z);
    expect([m!.cols, m!.w, m!.h, m!.empty]).toEqual([3, 68, 68, 0]);
    expect(m!.tiles.map((t) => [t.x, t.y])).toEqual([
      [-22, -22], [0, -22], [22, -22],
      [-22, 0], [0, 0], [22, 0],
      [-22, 22], [0, 22], [22, 22],
    ]);
  });

  it('knows where each stop really is, from its middle', () => {
    const [m] = layoutMarks([at('a', 0, 0), at('b', 10, 4)], Z);
    expect(m!.tiles[0]!.at[0]).toBeCloseTo(-5, 6);
    expect(m!.tiles[0]!.at[1]).toBeCloseTo(-2, 6);
    expect(m!.tiles[1]!.at[0]).toBeCloseTo(5, 6);
    expect(m!.tiles[1]!.at[1]).toBeCloseTo(2, 6);
    // One tile for two stops knows both.
    const [one] = layoutMarks([at('a', 0, 0, 'n1'), at('b', 10, 4, 'n1')], Z);
    expect(one!.tiles[0]!.at.map((v) => Math.round(v))).toEqual([-5, -2, 5, 2]);
  });

  it('counts the places in its last row that nothing fills', () => {
    const five = nine.slice(0, 5);
    const [m] = layoutMarks(five, Z);
    expect([m!.cols, m!.tiles.length, m!.empty]).toEqual([3, 5, 1]);
    const [seven] = layoutMarks(nine.slice(0, 7), Z);
    expect([seven!.cols, seven!.empty]).toEqual([4, 1]);
  });

  it('with more tiles than places, gives its last place to the ones left out', () => {
    const many = Array.from({ length: 15 }, (_, i) => at(`s${i + 1}`, (i % 5) * 3, Math.floor(i / 5) * 3));
    const [m, ...rest] = layoutMarks(many, Z);
    expect(rest).toEqual([]);
    expect(m!.tiles.map((t) => t.ids[0])).toEqual(many.slice(0, 11).map((s) => s.id));
    expect(m!.more).toMatchObject({ count: 4, ids: ['s12', 's13', 's14', 's15'], x: 33, y: 22 });
    expect(m!.more!.at).toHaveLength(8);
    expect([m!.cols, m!.w, m!.h, m!.empty]).toEqual([4, 90, 68, 0]);
    expect(m!.ids).toHaveLength(15);
  });

  it('counts tiles, not stops, towards its twelve places', () => {
    // Thirty stops over six numbers are six tiles: nothing is left out.
    const many = Array.from({ length: 30 }, (_, i) => at(`s${i}`, (i % 6) * 3, Math.floor(i / 6) * 3, `n${i % 6}`));
    const [m] = layoutMarks(many, Z);
    expect(m!.tiles).toHaveLength(6);
    expect(m!.more).toBeNull();
    expect(m!.tiles[0]!.ids).toEqual(['s0', 's6', 's12', 's18', 's24']);
  });
});

describe('a mark’s key', () => {
  it('is the same for the same stops in the same tiles, at any zoom', () => {
    const spots = [at('a', 0, 0), at('b', 4, 0)];
    expect(layoutMarks(spots, 10)[0]!.key).toBe(layoutMarks(spots, 11)[0]!.key);
  });
  it('changes when a stop joins, leaves, or shares a tile differently', () => {
    const key = (spots: Spot[]) => layoutMarks(spots, Z)[0]!.key;
    const base = key([at('a', 0, 0), at('b', 4, 0)]);
    expect(key([at('a', 0, 0), at('b', 4, 0), at('c', 8, 0)])).not.toBe(base);
    expect(key([at('a', 0, 0)])).not.toBe(base);
    expect(key([at('a', 0, 0, 'n1'), at('b', 4, 0, 'n1')])).not.toBe(base);
  });
});

describe('Mercator and back', () => {
  it('returns to the degrees it came from', () => {
    for (const [lng, lat] of [[135.7745, 35.0005], [140.7262, 41.7718], [-73.98, 40.75], [0, 0]] as const) {
      expect(lngOf(mercX(lng))).toBeCloseTo(lng, 9);
      expect(latOf(mercY(lat))).toBeCloseTo(lat, 9);
    }
  });
  it('places a stop by its degrees', () => {
    expect(toSpot('a', 135.7745, 35.0005, 'n1')).toEqual({ id: 'a', x: mercX(135.7745), y: mercY(35.0005), face: 'n1' });
  });
});
