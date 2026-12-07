import { describe, expect, it } from 'vitest';
import type { Category, DayPart } from '@shared';
import {
  amountText,
  canonicalZone,
  firstUnusedPaint,
  googleMapsLink,
  isShortMapsLink,
  nextPartStart,
  parseLatLng,
  readAmount,
  readLocation,
  readNights,
  zoneMatches,
} from './parse.ts';

describe('parseLatLng', () => {
  it('reads two numbers with a comma or a space', () => {
    expect(parseLatLng('35.6812, 139.7671')).toEqual({ lat: 35.6812, lng: 139.7671 });
    expect(parseLatLng('35.6812 139.7671')).toEqual({ lat: 35.6812, lng: 139.7671 });
    expect(parseLatLng('35.6812,139.7671')).toEqual({ lat: 35.6812, lng: 139.7671 });
    expect(parseLatLng('  -33.8568,   151.2153 ')).toEqual({ lat: -33.8568, lng: 151.2153 });
    expect(parseLatLng('(41.759, 140.704)')).toEqual({ lat: 41.759, lng: 140.704 });
  });

  it('reads full-width digits', () => {
    expect(parseLatLng('３５.６８１２，１３９.７６７１')).toEqual({ lat: 35.6812, lng: 139.7671 });
  });

  it('reads @lat,lng from a map URL', () => {
    expect(parseLatLng('https://www.google.com/maps/@35.6812,139.7671,15z')).toEqual({ lat: 35.6812, lng: 139.7671 });
  });

  it('prefers the !3d…!4d… pair over @…', () => {
    const url =
      'https://www.google.com/maps/place/Tokyo+Station/@35.6800,139.7600,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d35.6812362!4d139.7671248!16s%2Fm%2F01';
    expect(parseLatLng(url)).toEqual({ lat: 35.6812362, lng: 139.7671248 });
  });

  it('reads q= and query= parameters, encoded or not', () => {
    expect(parseLatLng('https://maps.google.com/?q=35.6812,139.7671')).toEqual({ lat: 35.6812, lng: 139.7671 });
    expect(parseLatLng('https://www.google.com/maps/search/?api=1&query=35.6812%2C139.7671')).toEqual({ lat: 35.6812, lng: 139.7671 });
    expect(parseLatLng('https://www.google.com/maps?q=41.759,+140.704&z=14')).toEqual({ lat: 41.759, lng: 140.704 });
  });

  it('reads a link pasted without https://', () => {
    expect(parseLatLng('google.com/maps/@41.759,140.704,14z')).toEqual({ lat: 41.759, lng: 140.704 });
  });

  it('rejects out-of-range values', () => {
    expect(parseLatLng('91, 10')).toBeNull();
    expect(parseLatLng('35, 181')).toBeNull();
    expect(parseLatLng('https://www.google.com/maps/@95.1,139.7,15z')).toBeNull();
  });

  it('rejects anything else', () => {
    expect(parseLatLng('')).toBeNull();
    expect(parseLatLng('35.6812')).toBeNull();
    expect(parseLatLng('Tokyo Station')).toBeNull();
    expect(parseLatLng('35.6812, 139.7671, 12')).toBeNull();
    expect(parseLatLng('https://www.google.com/maps/place/Tokyo+Station')).toBeNull();
    expect(parseLatLng('https://maps.app.goo.gl/abc123')).toBeNull();
  });
});

describe('readLocation', () => {
  it('marks links and bare numbers differently', () => {
    expect(readLocation('35.6812, 139.7671')).toEqual({ ok: true, value: { lat: 35.6812, lng: 139.7671, located: 'manual' } });
    expect(readLocation('https://www.google.com/maps/@35.6812,139.7671,15z')).toEqual({
      ok: true,
      value: { lat: 35.6812, lng: 139.7671, located: 'link' },
    });
  });

  it('asks for the long address when a short link is pasted', () => {
    const r = readLocation('https://maps.app.goo.gl/AbC123xyz');
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/copy the long address/);
    expect(isShortMapsLink('maps.app.goo.gl/AbC')).toBe(true);
    expect(isShortMapsLink('https://goo.gl/maps/AbC')).toBe(true);
    expect(isShortMapsLink('https://www.google.com/maps/@1,2,3z')).toBe(false);
  });

  it('is empty for blank text', () => {
    expect(readLocation('  ')).toEqual({ ok: true, value: null });
  });
});

describe('googleMapsLink', () => {
  it('puts the coordinates in the query', () => {
    expect(googleMapsLink(41.759, 140.704)).toBe('https://www.google.com/maps/search/?api=1&query=41.759,140.704');
  });
});

describe('readAmount', () => {
  it('reads plain, grouped and symbol amounts', () => {
    expect(readAmount('110')).toEqual({ ok: true, value: 110 });
    expect(readAmount('24,200')).toEqual({ ok: true, value: 24200 });
    expect(readAmount('$1,234.5')).toEqual({ ok: true, value: 1234.5 });
    expect(readAmount('¥ 24,200')).toEqual({ ok: true, value: 24200 });
    expect(readAmount('12,50')).toEqual({ ok: true, value: 12.5 });
    expect(readAmount('0')).toEqual({ ok: true, value: 0 });
  });

  it('is null when cleared', () => {
    expect(readAmount('')).toEqual({ ok: true, value: null });
  });

  it('refuses what is not an amount', () => {
    expect(readAmount('abc').ok).toBe(false);
    expect(readAmount('-5').ok).toBe(false);
    expect(readAmount('1,2,3').ok).toBe(false);
    expect(readAmount('12.3.4').ok).toBe(false);
  });

  it('shows amounts with grouping', () => {
    expect(amountText(24200)).toBe('24,200');
    expect(amountText(110.5)).toBe('110.50');
  });
});

describe('readNights', () => {
  it('takes whole numbers from 1', () => {
    expect(readNights('2')).toEqual({ ok: true, value: 2 });
    expect(readNights('3 nights')).toEqual({ ok: true, value: 3 });
    expect(readNights('0').ok).toBe(false);
    expect(readNights('1.5').ok).toBe(false);
    expect(readNights('').ok).toBe(false);
  });
});

describe('time zones', () => {
  it('spells a known zone the browser way', () => {
    expect(canonicalZone('Asia/Tokyo')).toBe('Asia/Tokyo');
    expect(canonicalZone('asia/tokyo')).toBe('Asia/Tokyo');
    expect(canonicalZone('America/Los Angeles')).toBe('America/Los_Angeles');
    expect(canonicalZone('Mars/Base')).toBeNull();
    expect(canonicalZone('')).toBeNull();
  });

  it('suggests zones by city', () => {
    const zones = ['Asia/Tokyo', 'Asia/Seoul', 'America/Los_Angeles', 'Europe/London'];
    expect(zoneMatches('tokyo', zones)).toEqual(['Asia/Tokyo']);
    expect(zoneMatches('los angeles', zones)).toEqual(['America/Los_Angeles']);
    expect(zoneMatches('a', zones)).toEqual([]);
  });
});

describe('nextPartStart', () => {
  const part = (id: string, from: number): DayPart => ({ id, name: id, from });

  it('starts at 6:00 with no parts', () => {
    expect(nextPartStart([])).toBe(360);
  });

  it('takes the hour after the last part', () => {
    expect(nextPartStart([part('a', 360), part('b', 1020)])).toBe(1080);
    expect(nextPartStart([part('a', 360), part('b', 1290)])).toBe(1320);
  });

  it('wraps to the first free hour late in the day', () => {
    expect(nextPartStart([part('a', 0), part('b', 1380)])).toBe(60);
  });
});

describe('firstUnusedPaint', () => {
  const cat = (id: string, paint: Category['paint']): Category => ({ id, name: id, paint });

  it('skips paints already used', () => {
    expect(firstUnusedPaint([cat('a', 'blue'), cat('b', 'rust')])).toBe('green');
  });

  it('takes the least used paint when all are used', () => {
    const all = (['blue', 'green', 'magenta', 'ochre', 'teal', 'rust', 'violet', 'olive', 'cerulean', 'rose'] as const).map((p) => cat(p, p));
    expect(firstUnusedPaint([...all, cat('x', 'blue')])).toBe('green');
  });
});
