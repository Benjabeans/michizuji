import { describe, expect, it } from 'vitest';
import { seatFor } from './seat.ts';

describe('seatFor: where a menu sits', () => {
  it('floats on the map wherever there is a map wide enough for the card', () => {
    expect(seatFor('split', 1440, 0.62)).toBe('card');
    expect(seatFor('map', 1440, 0.62)).toBe('card');
    expect(seatFor('map', 404, 0.62)).toBe('card');
    // Split at its narrowest keeps 320px for the map: the card would hide all of it.
    expect(seatFor('split', 800, 0.6)).toBe('over');
    expect(seatFor('split', 1100, 0.62)).toBe('card');
  });

  it('has its own column in the Plan layout, while the window can spare it', () => {
    expect(seatFor('plan', 1280, 0.62)).toBe('column');
    expect(seatFor('plan', 900, 0.62)).toBe('column');
    expect(seatFor('plan', 899, 0.62)).toBe('over');
  });

  it('covers the screen on a phone, in every layout', () => {
    expect(seatFor('plan', 390, 0.62)).toBe('over');
    expect(seatFor('map', 390, 0.62)).toBe('over');
    expect(seatFor('map', 403, 0.62)).toBe('over');
  });

  it('takes a window not measured yet to be roomy', () => {
    expect(seatFor('plan', 0, 0.62)).toBe('column');
    expect(seatFor('split', 0, 0.62)).toBe('card');
    expect(seatFor('map', 0, 0.62)).toBe('card');
  });
});
