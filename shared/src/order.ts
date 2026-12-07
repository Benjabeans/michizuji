/**
 * Order keys for events within a day.
 *
 * A key is a non-empty string over 0-9a-z that never ends in '0', read as a base-36 fraction
 * between 0 and 1 ("i" is a half). Keys compare as plain strings. There is always room for a
 * new key between two others, so moving one event never rewrites its neighbours, and two people
 * can reorder the same day at once.
 */

const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz';
const BASE = DIGITS.length;

export function isOrderKey(key: string): boolean {
  return /^[0-9a-z]+$/.test(key) && !key.endsWith('0');
}

/** Digits strictly between fractions `a` and `b`. `a` is '' for zero; `b` is null for one. Needs a < b. */
function midpoint(a: string, b: string | null): string {
  if (b !== null) {
    let n = 0;
    while ((a[n] ?? '0') === b[n]) n++;
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
  }
  const da = a ? DIGITS.indexOf(a[0]!) : 0;
  const db = b !== null ? DIGITS.indexOf(b[0]!) : BASE;
  if (db - da > 1) return DIGITS[Math.round((da + db) / 2)]!;
  // The first digits are neighbours: either b has more digits to stop at, or go one digit deeper under a.
  if (b !== null && b.length > 1) return b.slice(0, 1);
  return DIGITS[da]! + midpoint(a.slice(1), null);
}

/**
 * A key that sorts after `before` and ahead of `after`. Null means "no neighbour on that side".
 * If the two are out of order or equal (which can happen after two people edit at once), the
 * result sorts after `before`, so the caller still gets a usable key.
 */
export function keyBetween(before: string | null, after: string | null): string {
  const a = before && isOrderKey(before) ? before : '';
  const b = after && isOrderKey(after) ? after : null;
  if (b !== null && a >= b) return midpoint(a, null);
  return midpoint(a, b);
}

/** `count` ascending keys spread evenly, for laying out a fresh list. */
export function spreadKeys(count: number): string[] {
  if (count <= 0) return [];
  // Enough digits that count + 1 steps fit with room to spare between neighbours.
  let width = 2;
  while (BASE ** width < (count + 1) * 4) width++;
  const span = BASE ** width;
  const keys: string[] = [];
  for (let i = 1; i <= count; i++) {
    let value = Math.floor((i * span) / (count + 1));
    let key = '';
    for (let d = 0; d < width; d++) {
      key = DIGITS[value % BASE]! + key;
      value = Math.floor(value / BASE);
    }
    keys.push(key.replace(/0+$/, '') || DIGITS[1]!);
  }
  return keys;
}

/** Plain string comparison, the same in every runtime (not locale-aware). */
export function compareKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
