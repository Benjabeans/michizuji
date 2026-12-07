/** How routes are put into words, shared by the transport panel and the plan's transport blocks. */
import type { RouteLeg, RouteMode } from '@shared';

export const MODE_NAME: Record<RouteMode, string> = {
  walk: 'Walk',
  rail: 'Train',
  'fast-rail': 'High-speed train',
  subway: 'Subway',
  tram: 'Tram',
  bus: 'Bus',
  ferry: 'Ferry',
  air: 'Flight',
  other: 'Ride',
};

/** What a ride is called: its line, or failing that what kind of vehicle it is. */
export function rideName(leg: RouteLeg): string {
  return leg.line || MODE_NAME[leg.mode];
}

export function changesText(n: number): string {
  return n === 0 ? 'no changes' : n === 1 ? '1 change' : `${n} changes`;
}

/** A line's name is used as a short label up to this many characters; a longer one gives way to its code or its kind of vehicle. */
const SHORT_NAME = 22;
/** A walk between two rides shorter than this is the change itself, and isn't named in the chain. */
const CHANGE_WALK_MIN = 5;

/** A short label for a ride: its line's code ("JY"), else its name when that is short, else what kind of vehicle it is. */
export function rideLabel(leg: RouteLeg): string {
  if (leg.code) return leg.code;
  return leg.line && leg.line.length <= SHORT_NAME ? leg.line : MODE_NAME[leg.mode];
}

/** One link of a route's chain: a walk, or a ride on one line. */
export type ChainItem =
  | { kind: 'walk'; minutes: number }
  | { kind: 'ride'; minutes: number; label: string; name: string; mode: RouteMode; color: string | null };

/**
 * A route as the chain it is titled by: "Walk → G → JY → Walk". Walks next to each other
 * are one walk; a short walk between two rides is the change, and is left out. `strip` keeps
 * every minute of walking, for drawing the route to scale.
 */
export function chainOf(legs: readonly RouteLeg[], strip = false): ChainItem[] {
  const items: ChainItem[] = [];
  legs.forEach((leg, i) => {
    const minutes = Math.max(0, leg.end - leg.start);
    if (leg.mode !== 'walk') {
      items.push({ kind: 'ride', minutes, label: rideLabel(leg), name: rideName(leg), mode: leg.mode, color: leg.color });
      return;
    }
    const last = items.at(-1);
    if (last?.kind === 'walk') {
      last.minutes += minutes;
      return;
    }
    const between = i > 0 && i < legs.length - 1;
    if (!strip && between && minutes < CHANGE_WALK_MIN) return;
    if (minutes > 0 || !between) items.push({ kind: 'walk', minutes });
  });
  // A walk of no length at either end is the engine's way of saying "you are at the station".
  while (items.length > 1 && items[0]!.kind === 'walk' && items[0]!.minutes === 0) items.shift();
  while (items.length > 1 && items.at(-1)!.kind === 'walk' && items.at(-1)!.minutes === 0) items.pop();
  return items;
}

/** The chain in words, for a title and for screen readers. */
export function chainText(legs: readonly RouteLeg[]): string {
  return chainOf(legs)
    .map((item) => (item.kind === 'walk' ? 'Walk' : item.label))
    .join(' → ');
}

/** How many times a route changes from one vehicle to another. */
export function changesOf(legs: readonly RouteLeg[]): number {
  return Math.max(0, legs.filter((l) => l.mode !== 'walk').length - 1);
}
