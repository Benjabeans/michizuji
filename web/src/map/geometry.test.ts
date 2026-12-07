import { describe, expect, it } from 'vitest';
import {
  boundsOfLines,
  EDGE_MARGIN,
  FIT_INSET,
  SINGLE_STOP_ZOOM,
  boundsOfStops,
  fitPadding,
  googleMapsUrl,
  isOnScreen,
  linesEqual,
  needsReveal,
  pinLabel,
  pinZIndex,
  placeTooltip,
  planFit,
  resolvePadding,
  revealOffset,
  stopsToFit,
  tileLabel,
} from './geometry.ts';

const NO_PAD = { top: 0, right: 0, bottom: 0, left: 0 };

describe('googleMapsUrl', () => {
  it('builds a search link with lat,lng', () => {
    expect(googleMapsUrl(41.759, 140.704)).toBe('https://www.google.com/maps/search/?api=1&query=41.759,140.704');
  });
  it('trims long coordinates to 6 decimals', () => {
    expect(googleMapsUrl(35.68123456789, 139.76712345)).toBe(
      'https://www.google.com/maps/search/?api=1&query=35.681235,139.767123',
    );
  });
});

describe('pinLabel', () => {
  it('names placed stops by number', () => {
    expect(pinLabel({ title: 'Mount Hakodate', n: 9, state: 'placed' })).toBe('Stop 9: Mount Hakodate');
  });
  it('marks backups and candidates', () => {
    expect(pinLabel({ title: 'Soba Mitsuya', n: 4, state: 'backup' })).toBe('Stop 4, backup: Soba Mitsuya');
    expect(pinLabel({ title: 'Gundam Factory', n: null, state: 'candidate' })).toBe('Not placed yet: Gundam Factory');
  });
  it('never returns an empty name', () => {
    expect(pinLabel({ title: '  ', n: null, state: 'placed' })).toBe('Untitled place');
  });
});

describe('tileLabel', () => {
  it('names one stop as its pin always was', () => {
    expect(tileLabel([{ title: 'Mount Hakodate', n: 9, state: 'placed' }])).toBe('Stop 9: Mount Hakodate');
    expect(tileLabel([{ title: 'Lantern House', n: null, state: 'placed', label: 'Stay: Lantern House' }])).toBe('Stay: Lantern House');
  });
  it('counts and names the stops that share a pin, in order', () => {
    expect(
      tileLabel([
        { title: 'Lunch in Gion', n: 6, state: 'placed' },
        { title: 'Udon in Gion', n: 6, state: 'backup' },
      ]),
    ).toBe('2 stops in one pin: Stop 6: Lunch in Gion; Stop 6, backup: Udon in Gion');
  });
  it('names the first six and counts the rest', () => {
    const stops = Array.from({ length: 8 }, (_, i) => ({ title: `Place ${i + 1}`, n: 3, state: 'placed' as const, label: `Day 3: Place ${i + 1}` }));
    expect(tileLabel(stops)).toBe('8 stops in one pin: Day 3: Place 1; Day 3: Place 2; Day 3: Place 3; Day 3: Place 4; Day 3: Place 5; Day 3: Place 6; and 2 more');
  });
  it('never returns an empty name', () => {
    expect(tileLabel([])).toBe('Untitled place');
  });
});

describe('pinZIndex', () => {
  it('puts the selected pin above everything', () => {
    expect(pinZIndex({ n: 1, state: 'placed' }, true)).toBeGreaterThan(pinZIndex({ n: 1, state: 'placed' }, false));
    expect(pinZIndex({ n: null, state: 'candidate' }, true)).toBe(1000);
  });
  it('orders placed over backup over candidate', () => {
    const placed = pinZIndex({ n: 150, state: 'placed' }, false);
    const backup = pinZIndex({ n: 1, state: 'backup' }, false);
    const cand = pinZIndex({ n: null, state: 'candidate' }, false);
    expect(placed).toBeGreaterThan(backup);
    expect(backup).toBeGreaterThan(cand);
  });
  it('puts lower numbers on top within a group, and stays below hover (900)', () => {
    expect(pinZIndex({ n: 1, state: 'placed' }, false)).toBeGreaterThan(pinZIndex({ n: 2, state: 'placed' }, false));
    expect(pinZIndex({ n: 0, state: 'placed' }, false)).toBeLessThan(900);
    expect(pinZIndex({ n: 9999, state: 'placed' }, false)).toBeGreaterThanOrEqual(600);
  });
});

describe('bounds and fit planning', () => {
  const a = { lat: 41.7665, lng: 140.7167 };
  const b = { lat: 41.7947, lng: 140.754 };
  it('skips invalid coordinates', () => {
    expect(boundsOfStops([a, { lat: Number.NaN, lng: 1 }, { lat: 95, lng: 1 }, b])).toEqual([
      [140.7167, 41.7665],
      [140.754, 41.7947],
    ]);
    expect(boundsOfStops([])).toBeNull();
  });
  it('fits bounds for several stops', () => {
    expect(planFit([a, b])).toEqual({ kind: 'bounds', bounds: [[140.7167, 41.7665], [140.754, 41.7947]] });
  });
  it('centres on a single stop', () => {
    expect(planFit([a])).toEqual({ kind: 'center', center: [140.7167, 41.7665], zoom: SINGLE_STOP_ZOOM });
    expect(planFit([a, { ...a }])).toMatchObject({ kind: 'center' });
  });
  it('uses the fallback when there are no stops, or does nothing', () => {
    const fb: [[number, number], [number, number]] = [
      [139, 41],
      [146, 45],
    ];
    expect(planFit([], fb)).toEqual({ kind: 'bounds', bounds: fb });
    expect(planFit([])).toEqual({ kind: 'none' });
  });
});

describe('padding', () => {
  it('cleans partial and bad values', () => {
    expect(resolvePadding({ left: 300, top: -4, right: Number.NaN })).toEqual({ top: 0, right: 0, bottom: 0, left: 300 });
    expect(resolvePadding()).toEqual(NO_PAD);
  });
  it('adds an inset around the stops when fitting', () => {
    expect(fitPadding({ ...NO_PAD, left: 300 }, { width: 1000, height: 800 })).toEqual({
      top: FIT_INSET,
      bottom: FIT_INSET,
      left: 300 + FIT_INSET,
      right: FIT_INSET,
    });
  });
  it('falls back to a plain inset when the host padding would leave no room', () => {
    const p = fitPadding({ ...NO_PAD, left: 380 }, { width: 390, height: 600 });
    expect(p.left + p.right).toBeLessThan(390);
    expect(p.left).toBe(p.right);
  });
});

describe('reveal', () => {
  const size = { width: 800, height: 600 };
  it('leaves a pin alone when it is well inside the view', () => {
    expect(needsReveal({ x: 400, y: 300 }, size, NO_PAD)).toBe(false);
  });
  it('moves to a pin near an edge or outside', () => {
    expect(needsReveal({ x: EDGE_MARGIN - 1, y: 300 }, size, NO_PAD)).toBe(true);
    expect(needsReveal({ x: 400, y: 600 - EDGE_MARGIN + 1 }, size, NO_PAD)).toBe(true);
    expect(needsReveal({ x: -50, y: 300 }, size, NO_PAD)).toBe(true);
    expect(needsReveal({ x: Number.NaN, y: 300 }, size, NO_PAD)).toBe(true);
  });
  it('counts padding as off view', () => {
    expect(needsReveal({ x: 300, y: 300 }, size, { ...NO_PAD, left: 320 })).toBe(true);
  });
  it('pans the pin to the centre of the padded view', () => {
    expect(revealOffset({ x: 100, y: 100 }, size, NO_PAD)).toEqual([-300, -200]);
    expect(revealOffset({ x: 560, y: 300 }, size, { ...NO_PAD, left: 320 })).toEqual([0, 0]);
  });
  it('knows when a point is on screen', () => {
    expect(isOnScreen({ x: 0, y: 0 }, size)).toBe(true);
    expect(isOnScreen({ x: 801, y: 10 }, size)).toBe(false);
  });
});

describe('placeTooltip', () => {
  const view = { width: 800, height: 600 };
  const tip = { w: 200, h: 70 };
  const base = { pinHalf: 13, tip, view, pad: NO_PAD, gap: 6, margin: 8 };
  const covers = (p: { x: number; y: number }, a: { x: number; y: number }) =>
    p.x < a.x + 13 && p.x + tip.w > a.x - 13 && p.y < a.y + 13 && p.y + tip.h > a.y - 13;

  it('prefers the right side, top-aligned with the pin', () => {
    expect(placeTooltip({ ...base, anchor: { x: 300, y: 300 } })).toEqual({ side: 'right', x: 319, y: 287 });
  });
  it('flips left near the right edge', () => {
    const p = placeTooltip({ ...base, anchor: { x: 700, y: 300 } });
    expect(p.side).toBe('left');
    expect(p.x + tip.w).toBeLessThanOrEqual(700 - 13);
  });
  it('stays inside the map vertically', () => {
    const p = placeTooltip({ ...base, anchor: { x: 300, y: 590 } });
    expect(p.y + tip.h).toBeLessThanOrEqual(600 - 8);
    expect(covers(p, { x: 300, y: 590 })).toBe(false);
  });
  it('keeps clear of a mark that is wider than it is tall', () => {
    // A block of four tiles in a row: 90 px wide, 24 px tall.
    const wide = { ...base, pinHalf: 45, pinHalfY: 12 };
    expect(placeTooltip({ ...wide, anchor: { x: 300, y: 300 } })).toEqual({ side: 'right', x: 351, y: 288 });
    const narrow = { width: 240, height: 600 };
    expect(placeTooltip({ ...wide, view: narrow, anchor: { x: 120, y: 100 } })).toMatchObject({ side: 'below', y: 118 });
    expect(placeTooltip({ ...wide, view: narrow, anchor: { x: 120, y: 560 } })).toMatchObject({ side: 'above', y: 560 - 12 - 6 - tip.h });
  });
  it('goes below or above in a narrow map', () => {
    const narrow = { width: 240, height: 600 };
    const p = placeTooltip({ ...base, view: narrow, anchor: { x: 120, y: 100 } });
    expect(p.side).toBe('below');
    expect(p.x).toBeGreaterThanOrEqual(8);
    expect(p.x + tip.w).toBeLessThanOrEqual(240 - 8);
    const q = placeTooltip({ ...base, view: narrow, anchor: { x: 120, y: 560 } });
    expect(q.side).toBe('above');
    expect(covers(q, { x: 120, y: 560 })).toBe(false);
  });
  it('keeps clear of host padding when it can', () => {
    const p = placeTooltip({ ...base, pad: { ...NO_PAD, right: 300 }, anchor: { x: 400, y: 300 } });
    expect(p.side).toBe('left');
  });
  it('clamps inside a map too small for any side', () => {
    const tiny = { width: 150, height: 90 };
    const p = placeTooltip({ ...base, view: tiny, anchor: { x: 75, y: 45 } });
    expect(p.x).toBeGreaterThanOrEqual(0);
    expect(p.y).toBeGreaterThanOrEqual(0);
  });
});

describe('lines', () => {
  it('compares lines by value', () => {
    const a = [{ kind: 'ride' as const, color: '#80c747', coords: [[1, 2] as [number, number]] }];
    expect(linesEqual(a, [{ kind: 'ride', color: '#80c747', coords: [[1, 2]] }])).toBe(true);
    expect(linesEqual(a, [{ kind: 'ride', color: '#80c747', coords: [[1, 3]] }])).toBe(false);
    expect(linesEqual(a, [{ kind: 'walk', color: '#80c747', coords: [[1, 2]] }])).toBe(false);
    expect(linesEqual(a, [{ kind: 'ride', coords: [[1, 2]] }])).toBe(false);
    expect(linesEqual([{ kind: 'link', coords: [] }], [{ kind: 'link', color: null, coords: [] }])).toBe(true);
    expect(linesEqual([], a)).toBe(false);
  });

  it('tells apart lines that differ only in how they are drawn', () => {
    const base = { kind: 'ride' as const, coords: [[1, 2] as [number, number], [3, 4] as [number, number]] };
    expect(linesEqual([base], [{ ...base, strength: 'solid' }])).toBe(true);
    expect(linesEqual([base], [{ ...base, back: false, front: false, from: '', to: '', local: false }])).toBe(true);
    for (const change of [{ strength: 'faint' as const }, { strength: 'preview' as const }, { back: true }, { front: true }, { stretch: 'event:a' }, { from: 'Kyoto' }, { to: 'Nijo' }, { local: true }]) {
      expect(linesEqual([base], [{ ...base, ...change }])).toBe(false);
    }
  });

  it('finds the box around some lines', () => {
    expect(boundsOfLines([{ kind: 'link', coords: [[139, 35], [140, 36]] }, { kind: 'walk', coords: [[138.5, 35.5]] }])).toEqual([
      [138.5, 35],
      [140, 36],
    ]);
    expect(boundsOfLines([])).toBeNull();
    expect(boundsOfLines([{ kind: 'link', coords: [] }])).toBeNull();
  });
});
