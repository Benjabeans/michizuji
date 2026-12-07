import { dateParts, dayOverflow, epochMsToZoned, formatDuration, formatMoney, formatTime, localZone } from '@shared';
import type { Booking, Clock, DateStr, Minutes, Money } from '@shared';

/** "09:57", or "00:22 +1" for a time past midnight on the day after. */
export function clockText(min: Minutes, clock: Clock): string {
  const days = dayOverflow(min);
  return days > 0 ? `${formatTime(min, clock)} +${days}` : formatTime(min, clock);
}

/** "Sun 27" */
export function shortDay(date: DateStr): string {
  const p = dateParts(date);
  return `${p.weekday} ${p.day}`;
}

/** "Dec 27" */
export function monthDay(date: DateStr): string {
  const p = dateParts(date);
  return `${p.month} ${p.day}`;
}

/** "Sun, Dec 27" */
export function longDay(date: DateStr): string {
  const p = dateParts(date);
  return `${p.weekday}, ${p.month} ${p.day}`;
}

/** "Dec 22 to Jan 4" */
export function dateSpan(start: DateStr, end: DateStr): string {
  return start === end ? monthDay(start) : `${monthDay(start)} to ${monthDay(end)}`;
}

/** "$140 each", "$40" */
export function costText(cost: Money): string {
  return `${formatMoney(cost.amount, cost.currency)}${cost.perPerson ? ' each' : ''}`;
}

/** "about 1 h 30" */
export function aboutLength(min: number): string {
  return `about ${formatDuration(min)}`;
}

/** The date of an instant where the reader is, "Dec 10". */
export function localMonthDay(iso: string): string | null {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? monthDay(epochMsToZoned(ms, localZone()).date) : null;
}

export interface BookingLabel {
  text: string;
  kind: 'solid' | 'warning' | 'outline';
}

/** What a block's booking tag says. Null when there is nothing to book. */
export function bookingLabel(booking: Booking): BookingLabel | null {
  const when = booking.dueAt ? localMonthDay(booking.dueAt) : null;
  switch (booking.status) {
    case 'booked':
      return { text: 'Booked', kind: 'solid' };
    case 'needed':
      return { text: when ? `Book by ${when}` : 'Needs booking', kind: 'warning' };
    case 'opens':
      return { text: when ? `Booking opens ${when}` : 'Booking not open yet', kind: 'outline' };
    default:
      return null;
  }
}
