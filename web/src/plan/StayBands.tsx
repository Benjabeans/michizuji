import { addDays, daysBetween } from '@shared';
import type { DateStr, Stay } from '@shared';
import { useUi } from '../store/ui.ts';
import { monthDay } from './format.ts';

/** Stays are always this paint, so lodging reads the same on every trip. */
export const STAY_PAINT = 'violet';

interface Band {
  stay: Stay;
  /** 1-based grid column, and how many columns it covers. */
  col: number;
  span: number;
  /** The stay carries on beyond the days on screen. */
  before: boolean;
  after: boolean;
}

export function bandsFor(stays: Stay[], dates: DateStr[]): Band[] {
  const first = dates[0];
  if (!first) return [];
  const bands: Band[] = [];
  for (const stay of stays) {
    // A stay covers the date of each of its nights.
    const from = daysBetween(first, stay.checkIn);
    const to = from + stay.nights - 1;
    const a = Math.max(0, from);
    const b = Math.min(dates.length - 1, to);
    if (a > b) continue;
    bands.push({ stay, col: a + 1, span: b - a + 1, before: from < 0, after: to > dates.length - 1 });
  }
  return bands.sort((x, y) => x.col - y.col || (x.stay.id < y.stay.id ? -1 : 1));
}

/**
 * One painted band per stay across its nights, lined up with the day columns. `inset` is the
 * room left of the first day, in px, and `column` the width of a day as a grid track. Each band
 * stands a little inside its days, so the columns are exactly the days' and a band slides with
 * them (pan.ts).
 */
export function StayBands({ stays, dates, inset = 0, column = 'minmax(0, 1fr)' }: { stays: Stay[]; dates: DateStr[]; inset?: number; column?: string }) {
  const bands = bandsFor(stays, dates);
  const openPanel = useUi((s) => s.openPanel);
  if (bands.length === 0) return null;
  return (
    <div
      className="relative grid gap-y-1 border-b border-rule bg-card py-1"
      style={{ gridTemplateColumns: `repeat(${dates.length}, ${column})`, gridAutoFlow: 'row dense', paddingLeft: inset > 0 ? inset : undefined }}
    >
      {/* Over the bands as they slide past the column of hours. */}
      {inset > 0 && <span className="absolute inset-y-0 left-0 z-[1] bg-card" style={{ width: inset }} aria-hidden />}
      {bands.map(({ stay, col, span, before, after }) => {
        const last = addDays(stay.checkIn, stay.nights);
        return (
          <button
            key={stay.id}
            type="button"
            className="cal-band pan tap mx-0.5 text-left text-[13px] hover:outline-[1.5px] hover:-outline-offset-[1.5px] hover:outline-ink"
            data-color={STAY_PAINT}
            style={{ gridColumn: `${col} / span ${span}` }}
            aria-label={`Stay: ${stay.name}, ${stay.nights} ${stay.nights === 1 ? 'night' : 'nights'}, check out ${monthDay(last)}`}
            onClick={() => openPanel({ kind: 'stay', id: stay.id })}
          >
            <span className="micro text-text-2">{before ? 'Stay, continued' : 'Stay'}</span>
            <span className="min-w-0 truncate font-medium">{stay.name}</span>
            <span className="ml-auto shrink-0 text-[11.5px] text-text-2">
              {stay.nights} {stay.nights === 1 ? 'night' : 'nights'}
              {after ? ', continues' : ''}
            </span>
          </button>
        );
      })}
    </div>
  );
}
