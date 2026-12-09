/**
 * The transport menu's sub-blocks, without React: what the Route face says about how a stretch
 * is covered now, and which sub-blocks are open.
 */
import { transportEnd, transportLength } from '@shared';
import type { Minutes, RouteLeg, Transport } from '@shared';
import type { Travel, TravelView } from '../../routes/travel.ts';

/** How a stretch is covered, as the Route face reads it. */
export interface Way {
  /** What is ridden, for a route: the chain is drawn from these. */
  legs: readonly RouteLeg[] | null;
  /** The person's own words for it ("Taxi"); '' when there are none. */
  title: string;
  /** When it leaves. Null when the clock times mean nothing, or there are none. */
  start: Minutes | null;
  /** When it gets in: its end, or its start and rough length. */
  end: Minutes | null;
  length: number | null;
  /** The length is a rough one ("about 30 min"). */
  rough: boolean;
  /** For a way found without being asked: the minutes it gets in after the next stop starts. */
  late: number;
  /** For a way found to arrive when the next stop starts: the minutes it leaves before the stop before is over. */
  early: number;
}

/** Saved transport: a kept route, or what was typed by hand. */
export function savedWay(t: Transport): Way {
  return {
    legs: t.route?.legs ?? null,
    title: t.title,
    start: t.start,
    end: transportEnd(t),
    length: transportLength(t),
    rough: t.start === null || t.end === null,
    late: 0,
    early: 0,
  };
}

/**
 * The way found for a stretch with nothing saved, as the plan's suggested block shows it. With
 * no time in the plan at either end (`rough`) the clock times found are only an example of the
 * day, so only the length is given. Timed to arrive when the next stop starts, it says how
 * long before the stop before is over it has to leave (`leaveAt`), when it does. Leaving when
 * the stop before ends, it says how late it gets in when that is after the next stop starts
 * (`arriveBy`).
 */
export function suggestedWay(travel: Travel, need: { rough: boolean; arriveBy: boolean }, arriveBy: Minutes | null, leaveAt: Minutes | null = null): Way {
  const length = travel.end - travel.start;
  if (need.rough) return { legs: travel.legs, title: '', start: null, end: null, length, rough: true, late: 0, early: 0 };
  const late = !need.arriveBy && arriveBy !== null ? Math.max(0, travel.end - arriveBy) : 0;
  const early = need.arriveBy && leaveAt !== null ? Math.max(0, leaveAt - travel.start) : 0;
  return { legs: travel.legs, title: '', start: travel.start, end: travel.end, length, rough: false, late, early };
}

/**
 * Why a stretch with nothing saved has no way to show, in a few words. `auto` is whether the
 * way between stops is looked up without being asked.
 */
export function nothingText(auto: boolean, state: TravelView['state']): string {
  if (!auto) return 'Nothing chosen';
  switch (state) {
    case 'waiting':
      return 'Finding the way …';
    case 'none':
      return 'No route found';
    case 'failed':
      return 'Not looked up yet';
    default:
      return 'Nothing chosen';
  }
}

// ---------------------------------------------------------------------------------------------
// Which sub-blocks are open, kept with the event menu's in the device's `menuOpen`
// ---------------------------------------------------------------------------------------------

export const ROUTE = 'tr-route';
/**
 * Route is open unless the person shut it: choosing how to get there is what the menu is
 * mostly for. So what is remembered for it is that it was shut.
 */
export const ROUTE_SHUT = 'tr-route-shut';

/** The two sub-blocks that share a row: opening one shuts the other, as there is one drawer a row. */
const BESIDE: Record<string, string> = { 'tr-booking': 'tr-cost', 'tr-cost': 'tr-booking' };

export function isOpenIn(list: readonly string[], id: string): boolean {
  return id === ROUTE ? !list.includes(ROUTE_SHUT) : list.includes(id);
}

/** The list of open sub-blocks once `id` is pressed: opened, or shut. */
export function toggledIn(list: readonly string[], id: string): string[] {
  if (id === ROUTE) return list.includes(ROUTE_SHUT) ? list.filter((x) => x !== ROUTE_SHUT) : [...list, ROUTE_SHUT];
  if (list.includes(id)) return list.filter((x) => x !== id);
  return [...list.filter((x) => x !== id && x !== BESIDE[id]), id];
}
