import { describe, expect, it } from 'vitest';
import { MARK, arrowhead, cameraFrom, clipSpan, contrast, distanceTo, endsBeside, legible, lengthOf, marksAlong, mercX, mercY, toScreen } from './routes.ts';

const near = (a: readonly number[], b: readonly number[]) => {
  expect(a).toHaveLength(b.length);
  a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 6));
};

describe('the camera', () => {
  it('puts the two spots it was made from where the map said they are, and everything else in line with them', () => {
    const cam = cameraFrom({ lng: 135.7, lat: 35.05, x: 0, y: 0 }, { lng: 135.8, lat: 34.95, x: 900, y: 700 });
    near(toScreen([mercX(135.7), mercY(35.05), mercX(135.8), mercY(34.95)], cam), [0, 0, 900, 700]);
    // Halfway east is halfway across. North is up.
    const [x, y] = toScreen([mercX(135.75), mercY(35.04)], cam);
    expect(x).toBeCloseTo(450, 6);
    expect(y).toBeGreaterThan(0);
    expect(y).toBeLessThan(350);
  });

  it('leaves out points that land on top of the one before, but never an end', () => {
    const cam = { sx: 1000, tx: 0, sy: 1000, ty: 0 };
    const pts = toScreen([0, 0, 0.0002, 0, 0.0004, 0, 0.01, 0, 0.0101, 0], cam);
    expect(pts).toEqual([0, 0, 10, 0, 10.1, 0]);
  });

  it('fills the array it is given', () => {
    const cam = { sx: 1000, tx: 0, sy: 1000, ty: 0 };
    const into = [9, 9, 9, 9, 9, 9, 9, 9];
    const out = toScreen([0, 0, 0.01, 0], cam, 0.75, into);
    expect(out).toBe(into);
    expect(out).toEqual([0, 0, 10, 0]);
  });

  it('keeps the same points however the map is slid', () => {
    const merc = [0.1, 0.2, 0.10004, 0.2, 0.10009, 0.2, 0.1002, 0.2001, 0.2, 0.3];
    const a = toScreen(merc, { sx: 10000, tx: 3.3, sy: 10000, ty: -7.9 });
    const b = toScreen(merc, { sx: 10000, tx: -412.25, sy: 10000, ty: 96.5 });
    expect(a).toHaveLength(b.length);
    near(
      a.map((v, i) => v - (i % 2 === 0 ? 3.3 : -7.9)),
      b.map((v, i) => v - (i % 2 === 0 ? -412.25 : 96.5)),
    );
  });
});

describe('marks along a path', () => {
  it('are evenly spaced and centred, and point the way the path runs', () => {
    const marks = marksAlong([0, 0, 100, 0], 8);
    const xs = marks.filter((_, i) => i % 4 === 0);
    expect(xs.length).toBe(12);
    for (let i = 1; i < xs.length; i++) expect(xs[i]! - xs[i - 1]!).toBeCloseTo(8, 6);
    expect(xs[0]!).toBeCloseTo(100 - xs.at(-1)!, 6);
    for (let i = 0; i < marks.length; i += 4) expect(marks.slice(i + 1, i + 4)).toEqual([0, 1, 0]);
  });

  it('turn with the path', () => {
    // East for 40, then south for 40.
    const marks = marksAlong([0, 0, 40, 0, 40, 40], 10);
    const dirs = [];
    for (let i = 0; i < marks.length; i += 4) dirs.push(`${marks[i + 2]},${marks[i + 3]}`);
    expect(dirs.filter((d) => d === '1,0').length).toBeGreaterThan(2);
    expect(dirs.filter((d) => d === '0,1').length).toBeGreaterThan(2);
    expect(new Set(dirs).size).toBe(2);
    expect(lengthOf([0, 0, 40, 0, 40, 40])).toBe(80);
  });

  it('sit to the left of the way the path runs when given a side', () => {
    // Heading east, left is up the screen (north); heading north, left is west.
    expect(marksAlong([0, 0, 20, 0], 8, 4).filter((_, i) => i % 4 === 1)).toEqual([-4, -4]);
    const north = marksAlong([50, 20, 50, 0], 8, 4);
    expect(north[0]).toBeCloseTo(46, 6);
    expect(north.slice(2, 4)).toEqual([0, -1]);
  });

  it('gives a short path one mark in its middle, and a path too short to point none', () => {
    near(marksAlong([0, 0, 6, 0], 8), [3, 0, 1, 0]);
    expect(marksAlong([0, 0, 3, 0], 8)).toEqual([]);
    expect(marksAlong([5, 5], 8)).toEqual([]);
    expect(marksAlong([], 8)).toEqual([]);
  });

  it('never leaves the path, whatever its length', () => {
    for (const len of [5, 7.99, 8, 12.8, 13, 99.999, 100.001]) {
      const marks = marksAlong([0, 0, len, 0], 8);
      expect(marks.length).toBeGreaterThan(0);
      for (let i = 0; i < marks.length; i += 4) {
        expect(marks[i]!).toBeGreaterThanOrEqual(0);
        expect(marks[i]!).toBeLessThanOrEqual(len);
      }
    }
  });
});

describe('marks inside a box', () => {
  // A long path with a corner in it, and a box over part of each arm.
  const path = [0, 0, 1000, 0, 1000, 800];
  const spots = (marks: readonly number[]) => {
    const out: string[] = [];
    for (let i = 0; i < marks.length; i += 4) out.push(`${marks[i]!.toFixed(3)},${marks[i + 1]!.toFixed(3)}`);
    return out;
  };

  it('are the very marks the whole path has there, and no others', () => {
    for (const box of [[300, -20, 420, 20], [900, -50, 1100, 200], [990, 700, 1010, 900], [-50, -50, 2000, 2000]] as const) {
      const all = marksAlong(path, 8, 4);
      const inside = marksAlong(path, 8, 4, box);
      // Judged by where the mark is on the path, before it is moved to the side.
      const expected: number[] = [];
      for (let i = 0; i < all.length; i += 4) {
        const x = all[i]! - all[i + 3]! * 4;
        const y = all[i + 1]! + all[i + 2]! * 4;
        if (x >= box[0] - 1e-6 && x <= box[2] + 1e-6 && y >= box[1] - 1e-6 && y <= box[3] + 1e-6) expected.push(...all.slice(i, i + 4));
      }
      expect(spots(inside)).toEqual(spots(expected));
      expect(inside.length).toBeGreaterThan(0);
    }
  });

  it('are none when the path misses the box', () => {
    expect(marksAlong(path, 8, 4, [100, 100, 900, 700])).toEqual([]);
    expect(marksAlong(path, 8, 4, [-500, -500, -100, -100])).toEqual([]);
  });

  it('cost what is in the box, not what the path is long', () => {
    // Ten million px of path, and a box a thousand px wide: about 125 marks, not a million.
    const marks = marksAlong([0, 0, 1e7, 0], 8, 0, [5e6, -10, 5e6 + 1000, 10]);
    expect(marks.length / 4).toBeGreaterThan(120);
    expect(marks.length / 4).toBeLessThan(130);
  });

  it('never makes a mark twice where two stretches meet', () => {
    // Every corner of this path is a whole number of pitches along it.
    const marks = marksAlong([4, 0, 12, 0, 20, 0, 28, 0, 36, 0, 40, 0], 8, 0, [-10, -10, 100, 10]);
    const xs = marks.filter((_, i) => i % 4 === 0);
    expect(new Set(xs).size).toBe(xs.length);
    expect(xs).toEqual(marksAlong([4, 0, 40, 0], 8).filter((_, i) => i % 4 === 0));
  });
});

describe('the part of a stretch inside a box', () => {
  const box = [0, 0, 100, 100] as const;
  it('is all of it, a cut of it, or none', () => {
    expect(clipSpan(10, 10, 90, 90, box)).toEqual([0, 1]);
    expect(clipSpan(-100, 50, 300, 50, box)).toEqual([0.25, 0.5]);
    expect(clipSpan(50, 200, 50, -100, box)).toEqual([1 / 3, 2 / 3]);
    expect(clipSpan(-10, -10, -5, 300, box)).toBeNull();
    expect(clipSpan(150, -10, 300, 50, box)).toBeNull();
    // A stretch of no length is in or out with its one point.
    expect(clipSpan(50, 50, 50, 50, box)).toEqual([0, 1]);
    expect(clipSpan(500, 50, 500, 50, box)).toBeNull();
  });
});

describe('the ends of a path, beside it', () => {
  it('are moved to the left of the way the path runs at each end', () => {
    // East, then south: left of east is up the screen, left of south is east.
    near(endsBeside([0, 0, 50, 0, 50, 50], 4), [0, -4, 54, 50]);
    near(endsBeside([0, 0, 50, 0, 50, 50], 0), [0, 0, 50, 50]);
  });

  it('look past a doubled point for the way the path runs', () => {
    near(endsBeside([0, 0, 0, 0, 10, 0, 10, 0], 4), [0, -4, 10, -4]);
    expect(endsBeside([7, 9], 4)).toEqual([7, 9, 7, 9]);
  });
});

describe('an arrowhead', () => {
  it('has its tip ahead and a tail to each side', () => {
    expect(arrowhead(10, 10, 1, 0)).toEqual([8.5, 7, 11.5, 10, 8.5, 13]);
    // Pointing up the screen.
    expect(arrowhead(0, 0, 0, -1)).toEqual([-3, 1.5, 0, -1.5, 3, 1.5]);
    expect(MARK.height).toBeGreaterThan(MARK.depth);
  });
});

describe('how far a spot is from a path', () => {
  it('measures to the nearest stretch, ends included', () => {
    const path = [0, 0, 100, 0, 100, 100];
    expect(distanceTo(path, 50, 6)).toBe(6);
    expect(distanceTo(path, 104, 50)).toBe(4);
    expect(distanceTo(path, -3, -4)).toBe(5);
    expect(distanceTo([], 0, 0)).toBe(Infinity);
    expect(distanceTo([7, 7], 7, 10)).toBe(3);
  });

  it('measures to where the path is drawn, when it is drawn to one side', () => {
    // Heading east, the marks are 4 px up the screen; the same street the other way, 4 px down.
    expect(distanceTo([0, 0, 100, 0], 50, -4, 4)).toBe(0);
    expect(distanceTo([100, 0, 0, 0], 50, -4, 4)).toBe(8);
    expect(distanceTo([100, 0, 0, 0], 50, 4, 4)).toBe(0);
  });
});

describe('a line colour on the land', () => {
  const land = '#ececec';
  const ink = '#191919';
  it('is left alone when it already stands out', () => {
    expect(legible('#3cb371', land, ink)).toBe('#3cb371');
    expect(legible('#e8612c', land, ink)).toBe('#e8612c');
  });

  it('is darkened on the light map when it is pale, and lightened on the dark map when it is deep', () => {
    const yellow = legible('#ffd400', land, ink);
    expect(yellow).not.toBe('#ffd400');
    expect(contrast(yellow, land)).toBeGreaterThanOrEqual(1.9);
    const navy = legible('#0b1f5c', '#151515', '#ededed');
    expect(navy).not.toBe('#0b1f5c');
    expect(contrast(navy, '#151515')).toBeGreaterThanOrEqual(1.9);
  });

  it('passes through what it cannot read', () => {
    expect(legible('teal', land, ink)).toBe('teal');
  });
});
