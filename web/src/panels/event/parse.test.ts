import { describe, expect, it } from 'vitest';
import type { Place } from '@shared';
import {
  currencyChoices,
  dueIso,
  dueParts,
  formatAmount,
  instantIn,
  matchPlaces,
  readAmount,
  readClockTime,
  readDuration,
  readEnd,
  readerTimes,
  readParty,
  readStart,
  sameNamePlace,
  webUrl,
} from './parse.ts';

const value = <T,>(r: { ok: true; value: T | null } | { ok: false }) => (r.ok ? r.value : 'error');

describe('readStart', () => {
  const none = { start: null, end: null };
  it('reads a single time', () => {
    expect(value(readStart('5pm', none))).toEqual({ start: 1020, end: null });
    expect(value(readStart('17', none))).toEqual({ start: 1020, end: null });
    expect(value(readStart('１７：３０', none))).toEqual({ start: 1050, end: null });
  });
  it('fills both ends from a range', () => {
    expect(value(readStart('17-19:30', none))).toEqual({ start: 1020, end: 1170 });
    expect(value(readStart('22-1', none))).toEqual({ start: 1320, end: 1500 });
  });
  it('keeps the length when only the start moves', () => {
    expect(value(readStart('18', { start: 1020, end: 1170 }))).toEqual({ start: 1080, end: 1230 });
    expect(value(readStart('18', { start: 1020, end: null }))).toEqual({ start: 1080, end: null });
  });
  it('clears on empty and fails on nonsense', () => {
    expect(value(readStart('  ', none))).toBeNull();
    expect(value(readStart('soon', none))).toBe('error');
    expect(value(readStart('25:00', none))).toBe('error');
  });
});

describe('readEnd', () => {
  it('reads a bare hour against the start', () => {
    expect(value(readEnd('7', 1020))).toBe(1140);
    expect(value(readEnd('19:30', 1020))).toBe(1170);
    expect(value(readEnd('7pm', 1020))).toBe(1140);
  });
  it('runs past midnight when at or before the start', () => {
    expect(value(readEnd('1', 1320))).toBe(1500);
    expect(value(readEnd('01:00', 1320))).toBe(1500);
    expect(value(readEnd('24:00', 1020))).toBe(1440);
    expect(value(readEnd('midnight', 1020))).toBe(1440);
    expect(value(readEnd('17:00', 1020))).toBe(2460);
    expect(value(readEnd('9', 600))).toBe(1260);
    expect(value(readEnd('09:00', 600))).toBe(1980);
  });
  it('reads against a start at noon or midnight', () => {
    expect(value(readEnd('1am', 720))).toBe(1500);
    expect(value(readEnd('1', 720))).toBe(780);
    expect(value(readEnd('2', 0))).toBe(120);
  });
  it('takes one time only', () => {
    expect(value(readEnd('', 1020))).toBeNull();
    expect(value(readEnd('18-19', 1020))).toBe('error');
    expect(value(readEnd('later', 1020))).toBe('error');
  });
});

describe('readClockTime, readDuration', () => {
  it('reads one time', () => {
    expect(value(readClockTime('9am'))).toBe(540);
    expect(value(readClockTime(''))).toBeNull();
    expect(value(readClockTime('9-10'))).toBe('error');
  });
  it('reads a length', () => {
    expect(value(readDuration('1 h 30'))).toBe(90);
    expect(value(readDuration('45 min'))).toBe(45);
    expect(value(readDuration(''))).toBeNull();
    expect(value(readDuration('a while'))).toBe('error');
  });
});

describe('readAmount, readParty, formatAmount', () => {
  it('reads amounts with grouping and symbols', () => {
    expect(value(readAmount('24,200'))).toBe(24200);
    expect(value(readAmount('¥24,200'))).toBe(24200);
    expect(value(readAmount('3000円'))).toBe(3000);
    expect(value(readAmount('12.505'))).toBe(12.51);
    expect(value(readAmount('0'))).toBe(0);
    expect(value(readAmount(''))).toBeNull();
    expect(value(readAmount('-5'))).toBe('error');
    expect(value(readAmount('twelve'))).toBe('error');
  });
  it('reads a party size', () => {
    expect(value(readParty('4'))).toBe(4);
    expect(value(readParty('4 people'))).toBe(4);
    expect(value(readParty(''))).toBeNull();
    expect(value(readParty('0'))).toBe('error');
    expect(value(readParty('2.5'))).toBe('error');
  });
  it('formats amounts for the field', () => {
    expect(formatAmount(24200)).toBe('24,200');
    expect(formatAmount(12.5)).toBe('12.50');
  });
});

describe('webUrl, currencyChoices', () => {
  it('accepts http(s) only', () => {
    expect(webUrl('https://example.com/a')).toBe('https://example.com/a');
    expect(webUrl(' http://example.com ')).toBe('http://example.com/');
    expect(webUrl('example.com')).toBeNull();
    expect(webUrl('javascript:alert(1)')).toBeNull();
  });
  it('puts the trip currency first and keeps the current one', () => {
    expect(currencyChoices('USD')).toEqual(['USD', 'JPY', 'EUR']);
    expect(currencyChoices('GBP', 'cad')).toEqual(['GBP', 'JPY', 'USD', 'EUR', 'CAD']);
  });
});

describe('matchPlaces', () => {
  const place = (id: string, name: string, nameLocal = ''): Place => ({
    id,
    name,
    nameLocal,
    lat: null,
    lng: null,
    address: '',
    url: '',
    notes: '',
    located: 'none',
  });
  const places = [place('a', 'Morning Market', '函館朝市'), place('b', 'Hakodate Station'), place('c', 'Mount Hakodate'), place('d', 'Red Brick')];
  it('lists everything by name for an empty query', () => {
    expect(matchPlaces(places, '').map((p) => p.id)).toEqual(['b', 'a', 'c', 'd']);
  });
  it('puts word starts before other matches', () => {
    expect(matchPlaces(places, 'hako').map((p) => p.id)).toEqual(['b', 'c']);
    expect(matchPlaces(places, 'ar').map((p) => p.id)).toEqual(['a']);
    expect(matchPlaces(places, '朝市').map((p) => p.id)).toEqual(['a']);
  });
  it('finds a place with the same name', () => {
    expect(sameNamePlace(places, ' mount hakodate ')?.id).toBe('c');
    expect(sameNamePlace(places, '函館朝市')?.id).toBe('a');
    expect(sameNamePlace(places, 'Mount')).toBeUndefined();
  });
});

describe('zones', () => {
  const tokyo = 'Asia/Tokyo';
  const la = 'America/Los_Angeles';
  it('shows a fixed time in the reader zone, with weekdays only where the date moves', () => {
    expect(readerTimes({ date: '2026-12-30', start: 1020, end: 1170 }, tokyo, la, '24')).toEqual({ text: '00:00 to 02:30', zone: 'PST' });
    expect(readerTimes({ date: '2026-12-30', start: 600, end: 720 }, tokyo, la, '24')?.text).toBe('Tue 17:00 to 19:00');
    expect(readerTimes({ date: '2026-12-30', start: 960, end: 1080 }, tokyo, la, '12')?.text).toBe('Tue 11:00 pm to Wed 1:00 am');
    expect(readerTimes({ date: '2026-12-30', start: 600, end: null }, tokyo, la, '24')?.text).toBe('Tue 17:00');
    expect(readerTimes({ date: '2026-12-30', start: null, end: null }, tokyo, la, '24')).toBeNull();
  });
  it('round-trips a booking instant through the reader zone', () => {
    const iso = dueIso('2026-11-30', 540, la);
    expect(iso).toBe('2026-11-30T17:00:00.000Z');
    expect(dueParts(iso, la)).toEqual({ date: '2026-11-30', minutes: 540 });
    expect(instantIn(iso, tokyo, '24')).toEqual({ text: 'Tue, Dec 1, 02:00', zone: 'JST' });
    expect(dueParts(null, la)).toBeNull();
    expect(dueParts('soon', la)).toBeNull();
  });
});
