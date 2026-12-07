import { describe, expect, it } from 'vitest';
import { compareKeys, isOrderKey, keyBetween, spreadKeys } from '../src/order.ts';

describe('keyBetween', () => {
  it('gives a first key, and keys on either side of it', () => {
    const first = keyBetween(null, null);
    expect(isOrderKey(first)).toBe(true);
    expect(keyBetween(null, first) < first).toBe(true);
    expect(keyBetween(first, null) > first).toBe(true);
  });

  it.each([
    ['a', 'b'],
    ['a', 'a1'],
    ['a', 'a01'],
    ['az', 'b'],
    ['ab', 'ac'],
    ['1', '2'],
    ['zz', null],
    [null, '1'],
    [null, '01'],
    ['a', 'b5'],
  ] as const)('lands strictly between %s and %s', (a, b) => {
    const k = keyBetween(a, b);
    expect(isOrderKey(k)).toBe(true);
    if (a !== null) expect(k > a).toBe(true);
    if (b !== null) expect(k < b).toBe(true);
  });

  it('still gives a key after `before` when the neighbours are equal or out of order', () => {
    expect(keyBetween('m', 'm') > 'm').toBe(true);
    expect(keyBetween('m', 'c') > 'm').toBe(true);
  });

  it('ignores neighbours that are not order keys', () => {
    expect(isOrderKey(keyBetween('A!', 'b0'))).toBe(true);
  });

  it('keeps a list sorted through many inserts at random places', () => {
    // A fixed pseudo-random sequence, so a failure can be replayed.
    let seed = 12345;
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const keys: string[] = [];
    for (let i = 0; i < 2000; i++) {
      const at = Math.floor(rand() * (keys.length + 1));
      const k = keyBetween(keys[at - 1] ?? null, keys[at] ?? null);
      expect(isOrderKey(k)).toBe(true);
      keys.splice(at, 0, k);
    }
    expect([...keys].sort(compareKeys)).toEqual(keys);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('stays short when always adding at the end, and bounded when always adding at the front', () => {
    let last: string | null = null;
    let first: string | null = null;
    for (let i = 0; i < 200; i++) {
      last = keyBetween(last, null);
      first = keyBetween(null, first);
    }
    expect(last!.length).toBeLessThan(50);
    expect(first!.length).toBeLessThan(50);
  });
});

describe('spreadKeys', () => {
  it.each([0, 1, 2, 9, 35, 36, 200, 5000])('gives %i distinct ascending keys', (n) => {
    const keys = spreadKeys(n);
    expect(keys).toHaveLength(n);
    expect(keys.every(isOrderKey)).toBe(true);
    expect([...keys].sort(compareKeys)).toEqual(keys);
    expect(new Set(keys).size).toBe(n);
  });

  it('leaves room before, after and between', () => {
    const keys = spreadKeys(3);
    expect(keyBetween(null, keys[0]!) < keys[0]!).toBe(true);
    expect(keyBetween(keys[0]!, keys[1]!) > keys[0]!).toBe(true);
    expect(keyBetween(keys[2]!, null) > keys[2]!).toBe(true);
  });
});
