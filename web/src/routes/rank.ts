/**
 * Putting route options in the order a traveller would want them. A route finder answers
 * with every option that is best in some way (leaves latest, arrives first, fewest changes),
 * in no useful order, and the open timetables know nothing of fares, so some of what comes
 * back nobody would take.
 */
import { decodePath, pathKm } from '@shared';
import type { RouteLeg } from '@shared';
import { NIGHT_END } from './types.ts';
import type { RouteOption, RouteQuery } from './types.ts';

/** How many options the finder shows at once. */
export const MAX_OPTIONS = 8;
/** A high-speed ride shorter than this is a hop within one city: minutes saved for a second ticket. */
const SHORT_FAST_KM = 15;

export interface RankedOption extends RouteOption {
  /** Why this option is listed last, when something about it is odd. */
  caution: string | null;
}

function legKm(leg: RouteLeg): number {
  return pathKm(decodePath(leg.path));
}

/** What a traveller should know before picking this one, or null. */
export function cautionFor(option: RouteOption): string | null {
  const hop = option.legs.find((leg) => leg.mode === 'fast-rail' && legKm(leg) < SHORT_FAST_KM);
  return hop ? 'Takes a high-speed train for one short hop, which needs its own ticket.' : null;
}

const key = (o: RouteOption) => `${o.start}|${o.end}|${o.legs.map((l) => `${l.mode}:${l.line}:${l.from}:${l.to}`).join('>')}`;

/** True when `b` is at least as good as `a` in every way and better in one. */
function beats(b: RouteOption, a: RouteOption): boolean {
  const noWorse = b.start >= a.start && b.end <= a.end && b.transfers <= a.transfers;
  return noWorse && (b.start > a.start || b.end < a.end || b.transfers < a.transfers);
}

/**
 * A search that asks to leave late in the evening or after midnight also takes what leaves
 * within this long of the time asked about. Anything later is the next morning's first train.
 */
export const NIGHT_SLACK = 180;

/**
 * The options worth showing, best first: those that leave on the event's own day (or, asked
 * to leave near or after midnight, soon after the time asked about; asked to arrive by a time
 * after midnight, before it), without repeats or options another one beats outright, and
 * never after the night is over (`NIGHT_END`). Leaving at a time, the earliest arrival comes
 * first; arriving by a time, the latest departure does. Odd options go to the end.
 */
export function rankOptions(options: readonly RouteOption[], query: Pick<RouteQuery, 'arriveBy'> & Partial<Pick<RouteQuery, 'time'>>): RankedOption[] {
  const seen = new Set<string>();
  const lastStart = query.time === undefined ? 1440 : Math.min(NIGHT_END, Math.max(1440, query.arriveBy ? query.time + 1 : query.time + NIGHT_SLACK));
  const onDay = options.filter((o) => {
    if (!(o.start >= 0 && o.start < lastStart && o.end >= o.start)) return false;
    const k = key(o);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const kept = onDay.filter((a) => !onDay.some((b) => b !== a && beats(b, a)));
  const ranked = kept.map((o) => ({ ...o, caution: cautionFor(o) }));
  const order = query.arriveBy
    ? (a: RouteOption, b: RouteOption) => b.start - a.start || a.end - b.end || a.transfers - b.transfers
    : (a: RouteOption, b: RouteOption) => a.end - b.end || b.start - a.start || a.transfers - b.transfers;
  ranked.sort((a, b) => Number(a.caution !== null) - Number(b.caution !== null) || order(a, b) || (a.id < b.id ? -1 : 1));
  return ranked.slice(0, MAX_OPTIONS);
}

/** The time to ask about next, to see options after the ones showing: a minute past the last departure. */
export function laterQuery(query: RouteQuery, shown: readonly Pick<RouteOption, 'start' | 'end'>[]): RouteQuery | null {
  if (shown.length === 0) return null;
  const time = Math.max(...shown.map((o) => o.start)) + 1;
  return time < NIGHT_END ? { ...query, time, arriveBy: false } : null;
}

/**
 * A time typed over the one a search asks about. Where the search is for the night after the
 * day (its stop ran past midnight), a small hour typed there stays in that night: 00:30 is
 * half past midnight after the stop, not before the day began.
 */
export function typedTime(typed: number, was: number): number {
  return was >= 1440 && typed + 1440 < NIGHT_END ? typed + 1440 : typed;
}

/** The time to ask about next, to see options before the ones showing: arriving a minute before the first arrival. */
export function earlierQuery(query: RouteQuery, shown: readonly Pick<RouteOption, 'start' | 'end'>[]): RouteQuery | null {
  if (shown.length === 0) return null;
  const time = Math.min(...shown.map((o) => o.end)) - 1;
  return time > 0 ? { ...query, time, arriveBy: true } : null;
}
