/**
 * Putting route options in the order a traveller would want them. A route finder answers
 * with every option that is best in some way (leaves latest, arrives first, fewest changes),
 * in no useful order, and the open timetables know nothing of fares, so some of what comes
 * back nobody would take.
 */
import { decodePath, pathKm } from '@shared';
import type { RouteLeg } from '@shared';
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
 * The options worth showing, best first: those that leave on the event's own day, without
 * repeats or options another one beats outright. Leaving at a time, the earliest arrival comes
 * first; arriving by a time, the latest departure does. Odd options go to the end.
 */
export function rankOptions(options: readonly RouteOption[], query: Pick<RouteQuery, 'arriveBy'>): RankedOption[] {
  const seen = new Set<string>();
  const onDay = options.filter((o) => {
    if (!(o.start >= 0 && o.start < 1440 && o.end >= o.start)) return false;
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
  return time < 1440 ? { ...query, time, arriveBy: false } : null;
}

/** The time to ask about next, to see options before the ones showing: arriving a minute before the first arrival. */
export function earlierQuery(query: RouteQuery, shown: readonly Pick<RouteOption, 'start' | 'end'>[]): RouteQuery | null {
  if (shown.length === 0) return null;
  const time = Math.min(...shown.map((o) => o.end)) - 1;
  return time > 0 ? { ...query, time, arriveBy: true } : null;
}
