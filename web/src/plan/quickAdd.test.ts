import { describe, expect, it } from 'vitest';
import { parseQuickAdd } from './quickAdd.ts';

describe('parseQuickAdd', () => {
  it.each([
    ['Dinner', { title: 'Dinner', start: null, end: null }],
    ['  Kajo   Park ', { title: 'Kajo Park', start: null, end: null }],
    ['17:00 Dinner', { title: 'Dinner', start: 1020, end: null }],
    ['5pm Dinner at the hotel', { title: 'Dinner at the hotel', start: 1020, end: null }],
    ['5 pm Dinner', { title: 'Dinner', start: 1020, end: null }],
    ['17:00-19:30 Yakiniku', { title: 'Yakiniku', start: 1020, end: 1170 }],
    ['17:00 - 19:30 Yakiniku', { title: 'Yakiniku', start: 1020, end: 1170 }],
    ['9-10:15 Museum', { title: 'Museum', start: 540, end: 615 }],
    ['11pm-1am Countdown', { title: 'Countdown', start: 1380, end: 1500 }],
    // A bare number is not taken as a time: it is more often part of a name.
    ['7 Eleven run', { title: '7 Eleven run', start: null, end: null }],
    ['109 Shibuya', { title: '109 Shibuya', start: null, end: null }],
    ['2 pm', { title: '2 pm', start: null, end: null }],
    ['Check out 11:00', { title: 'Check out 11:00', start: null, end: null }],
  ])('%j', (text, want) => {
    expect(parseQuickAdd(text)).toEqual(want);
  });

  it('is nothing for an empty line', () => {
    expect(parseQuickAdd('   ')).toBeNull();
  });
});
