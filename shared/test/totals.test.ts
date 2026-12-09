import { describe, expect, it } from 'vitest';
import { formatMoney, totals } from '../src/totals.ts';
import { NO_BOOKING } from '../src/types.ts';
import { DAY, day, ev, stateWith, stay, transport } from './helpers.ts';

describe('totals', () => {
  it('adds stays per night and events, per currency, leaving backups out', () => {
    const s = stateWith([
      ev('a', { cost: { amount: 80, currency: 'USD', perPerson: true }, booking: { ...NO_BOOKING, status: 'booked' } }),
      ev('b', { cost: { amount: 24200, currency: 'JPY', perPerson: true }, booking: { ...NO_BOOKING, status: 'needed' } }),
      ev('alt', { backupOf: 'a', cost: { amount: 999, currency: 'USD', perPerson: true }, booking: { ...NO_BOOKING, status: 'needed' } }),
      ev('taxi', { cost: { amount: 40, currency: 'USD', perPerson: false } }),
    ]);
    s.stays.s1 = stay('s1', { nights: 3, cost: { amount: 175, currency: 'USD', perPerson: true } });
    s.stays.s2 = stay('s2', { nights: 2 });
    expect(totals(s)).toEqual({
      perPerson: { USD: 80 + 175 * 3, JPY: 24200 },
      shared: { USD: 40 },
      bookable: 2,
      booked: 1,
    });
  });
});

describe('totals of transport', () => {
  const booked = { ...NO_BOOKING, status: 'booked' as const };
  const needed = { ...NO_BOOKING, status: 'needed' as const };

  it("counts the cost and booking of every saved transport: to events, and days' to their stays", () => {
    const s = stateWith([
      ev('a', { pos: 'b', inbound: transport({ title: 'Shinkansen', cost: { amount: 11000, currency: 'JPY', perPerson: true }, booking: booked }) }),
      ev('b', { pos: 'c', cost: { amount: 20, currency: 'USD', perPerson: true }, inbound: transport({ title: 'Taxi', cost: { amount: 3000, currency: 'JPY', perPerson: false } }) }),
    ]);
    s.days[DAY] = day({ outbound: transport({ title: 'Ferry', cost: { amount: 15, currency: 'USD', perPerson: true }, booking: needed }) });
    s.days['2030-05-03'] = day({ outbound: transport({ title: 'Opens soon', booking: { ...NO_BOOKING, status: 'opens' } }) }, '2030-05-03');
    expect(totals(s)).toEqual({
      perPerson: { JPY: 11000, USD: 20 + 15 },
      shared: { JPY: 3000 },
      bookable: 3,
      booked: 1,
    });
  });

  it('counts transport and its event as two things to book', () => {
    const s = stateWith([ev('a', { booking: booked, inbound: transport({ booking: needed }) })]);
    expect(totals(s)).toMatchObject({ bookable: 2, booked: 1 });
  });

  it('leaves out what a backup holds, but not what an orphan holds', () => {
    const s = stateWith([
      ev('main', { pos: 'b' }),
      // A backup never keeps transport; even when a file has one, it is not counted.
      ev('alt', { pos: 'c', backupOf: 'main', inbound: transport({ cost: { amount: 99, currency: 'USD', perPerson: false }, booking: booked }) }),
      ev('orphan', { pos: 'd', backupOf: 'gone', inbound: transport({ cost: { amount: 7, currency: 'USD', perPerson: false }, booking: needed }) }),
    ]);
    expect(totals(s)).toEqual({ perPerson: {}, shared: { USD: 7 }, bookable: 1, booked: 0 });
  });

  it('counts nothing for transport with no cost and no booking', () => {
    const s = stateWith([ev('a', { inbound: transport({ title: 'Walk' }) })]);
    s.days[DAY] = day({ outbound: transport() });
    expect(totals(s)).toEqual({ perPerson: {}, shared: {}, bookable: 0, booked: 0 });
  });
});

describe('formatMoney', () => {
  it.each([
    [2986, 'USD', '$2,986'],
    [24200, 'JPY', '¥24,200'],
    [12.5, 'EUR', '€12.50'],
    [30, 'points', '30 points'],
  ])('%d %s reads %s', (amount, currency, want) => {
    expect(formatMoney(amount, currency)).toBe(want);
  });
});
