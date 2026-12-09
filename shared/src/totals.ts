import { isBackup } from './day.ts';
import type { Money, Transport, TripState } from './types.ts';

export interface Totals {
  /** Amounts for each traveller, summed per currency. */
  perPerson: Record<string, number>;
  /** Amounts for the whole group, summed per currency. */
  shared: Record<string, number>;
  /** Events and transport that need a booking at all, and how many of those are booked. Backups are left out. */
  bookable: number;
  booked: number;
}

function add(into: Record<string, number>, money: Money | null, times = 1): void {
  if (!money || !Number.isFinite(money.amount)) return;
  into[money.currency] = (into[money.currency] ?? 0) + money.amount * times;
}

/** What the plan costs as it stands: stays for each night, events that are not backups, and the transport between them. */
export function totals(state: TripState): Totals {
  const out: Totals = { perPerson: {}, shared: {}, bookable: 0, booked: 0 };
  const count = (item: Pick<Transport, 'cost' | 'booking'>) => {
    add(item.cost?.perPerson ? out.perPerson : out.shared, item.cost);
    if (item.booking.status !== 'none') out.bookable += 1;
    if (item.booking.status === 'booked') out.booked += 1;
  };
  for (const stay of Object.values(state.stays)) {
    add(stay.cost?.perPerson ? out.perPerson : out.shared, stay.cost, stay.nights);
  }
  for (const ev of Object.values(state.events)) {
    if (isBackup(state, ev)) continue;
    count(ev);
    if (ev.inbound) count(ev.inbound);
  }
  for (const day of Object.values(state.days)) if (day.outbound) count(day.outbound);
  return out;
}

/** "$2,986", "¥24,200", "€12.50". Whole amounts show no decimals. */
export function formatMoney(amount: number, currency: string): string {
  const whole = Math.abs(amount - Math.round(amount)) < 0.005;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      currencyDisplay: 'narrowSymbol',
      minimumFractionDigits: whole ? 0 : undefined,
      maximumFractionDigits: whole ? 0 : undefined,
    }).format(amount);
  } catch {
    // Not a currency code Intl knows: show it as written.
    return `${whole ? Math.round(amount) : amount.toFixed(2)} ${currency}`;
  }
}
