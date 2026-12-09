import { describe, expect, it } from 'vitest';
import { ownTransport } from '@shared';
import type { RouteLeg, Transport } from '@shared';
import { ROUTE, ROUTE_SHUT, isOpenIn, nothingText, savedWay, suggestedWay, toggledIn } from './menu.ts';

const leg = (mode: RouteLeg['mode'], start: number, end: number): RouteLeg => ({
  mode,
  line: mode === 'walk' ? '' : 'Karasuma Line',
  code: mode === 'walk' ? '' : 'K',
  toward: '',
  operator: '',
  from: '',
  to: '',
  start,
  end,
  stops: 0,
  color: null,
  path: '',
});
const legs = [leg('walk', 634, 638), leg('subway', 639, 659), leg('walk', 659, 663)];
const kept: Transport = {
  ...ownTransport(''),
  kind: 'route',
  start: 634,
  end: 663,
  route: { source: 'transitous', date: '2025-04-07', from: { lat: 0, lng: 0 }, to: { lat: 0, lng: 0 }, legs },
};

describe('savedWay', () => {
  it('reads a kept route by its legs and its own times', () => {
    expect(savedWay(kept)).toEqual({ legs, title: '', start: 634, end: 663, length: 29, rough: false, late: 0, early: 0 });
  });

  it('reads transport typed by hand by its words, with a rough length when it has no end', () => {
    expect(savedWay({ ...ownTransport('Taxi'), start: 790, estMin: 30 })).toMatchObject({ legs: null, title: 'Taxi', start: 790, end: 820, length: 30, rough: true });
    expect(savedWay({ ...ownTransport('Taxi'), estMin: 30 })).toMatchObject({ start: null, end: null, length: 30, rough: true });
    expect(savedWay(ownTransport('Nozomi 7'))).toMatchObject({ title: 'Nozomi 7', start: null, end: null, length: null });
  });
});

describe('suggestedWay', () => {
  const travel = { start: 634, end: 663, transfers: 0, legs };

  it('gives the times found, and how late it gets in after the next stop starts', () => {
    expect(suggestedWay(travel, { rough: false, arriveBy: false }, 840)).toMatchObject({ start: 634, end: 663, length: 29, rough: false, late: 0, early: 0 });
    expect(suggestedWay(travel, { rough: false, arriveBy: false }, 650)).toMatchObject({ late: 13 });
  });

  it('is never late when it was asked to arrive by the next stop', () => {
    expect(suggestedWay(travel, { rough: false, arriveBy: true }, 650).late).toBe(0);
  });

  it('says how long before the stop before is over it has to leave, when it was asked to arrive', () => {
    expect(suggestedWay(travel, { rough: false, arriveBy: true }, 663, 650)).toMatchObject({ start: 634, end: 663, late: 0, early: 16 });
    expect(suggestedWay(travel, { rough: false, arriveBy: true }, 663, 634).early).toBe(0);
    expect(suggestedWay(travel, { rough: false, arriveBy: true }, 663, 600).early).toBe(0);
    // Nothing to leave by.
    expect(suggestedWay(travel, { rough: false, arriveBy: true }, 663, null).early).toBe(0);
    expect(suggestedWay(travel, { rough: false, arriveBy: true }, 663).early).toBe(0);
    // Asked to leave when the stop before ends, it never leaves early.
    expect(suggestedWay(travel, { rough: false, arriveBy: false }, 663, 650).early).toBe(0);
  });

  it('gives only the length when the plan has no time at either end', () => {
    expect(suggestedWay(travel, { rough: true, arriveBy: false }, null)).toMatchObject({ start: null, end: null, length: 29, rough: true, late: 0, early: 0 });
    expect(suggestedWay(travel, { rough: true, arriveBy: true }, 650, 650)).toMatchObject({ late: 0, early: 0 });
  });
});

describe('nothingText', () => {
  it('says why there is no way to show', () => {
    expect(nothingText(false, 'idle')).toBe('Nothing chosen');
    expect(nothingText(true, 'waiting')).toBe('Finding the way …');
    expect(nothingText(true, 'none')).toBe('No route found');
    expect(nothingText(true, 'failed')).toBe('Not looked up yet');
  });
});

describe('which sub-blocks are open', () => {
  it('has Route open until it is shut, and remembers it shut', () => {
    expect(isOpenIn([], ROUTE)).toBe(true);
    const shut = toggledIn(['when'], ROUTE);
    expect(shut).toEqual(['when', ROUTE_SHUT]);
    expect(isOpenIn(shut, ROUTE)).toBe(false);
    expect(toggledIn(shut, ROUTE)).toEqual(['when']);
  });

  it('opens one of Booking and Cost at a time, and leaves the event menu its own', () => {
    const booking = toggledIn(['booking'], 'tr-booking');
    expect(booking).toEqual(['booking', 'tr-booking']);
    expect(toggledIn(booking, 'tr-cost')).toEqual(['booking', 'tr-cost']);
    expect(toggledIn(['tr-cost', 'tr-notes'], 'tr-cost')).toEqual(['tr-notes']);
  });
});
