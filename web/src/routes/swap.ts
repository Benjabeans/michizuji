/**
 * Taking another train on one ride of a route. The ride is replaced by the train picked from
 * the timetable, and the rest of the route is moved to fit: walks slide along with it, a ride
 * before or after it stays when it still connects, and is found again when it doesn't.
 */
import type { Minutes, RouteLeg } from '@shared';
import { rankOptions } from './rank.ts';
import type { Train } from './timetable.ts';
import type { LegDetail, RouteOption, RouteQuery, StopTime } from './types.ts';

/** A route's legs with what the timetable says about each, where that is known. */
export interface Stepped {
  legs: RouteLeg[];
  /** Same length and order as `legs`; null where the timetable behind a leg isn't known. */
  detail: (LegDetail | null)[];
}

export interface Swapped extends Stepped {
  start: Minutes;
  end: Minutes;
  transfers: number;
}

export interface SwapArgs {
  route: Stepped;
  /** Which leg is swapped. It must be a ride. */
  index: number;
  /** The train to take in its place, between the same two stations. */
  train: Train;
  /** The two ends of the whole route and its day. */
  query: Pick<RouteQuery, 'from' | 'to' | 'date' | 'tz'>;
  find: (query: RouteQuery, signal?: AbortSignal) => Promise<RouteOption[]>;
  signal?: AbortSignal;
}

/** Minutes left between one vehicle and the search for the next, where the rest of a route is found again. */
export const CHANGE_MIN = 2;

const isWalk = (leg: RouteLeg): boolean => leg.mode === 'walk';

function shift(part: Stepped, by: number): Stepped {
  if (by === 0) return part;
  const move = (t: Minutes | null) => (t === null ? null : t + by);
  return {
    legs: part.legs.map((leg) => ({ ...leg, start: leg.start + by, end: leg.end + by })),
    detail: part.detail.map((d) =>
      d === null
        ? null
        : {
            ...d,
            from: { ...d.from, arrive: move(d.from.arrive), depart: move(d.from.depart) },
            to: { ...d.to, arrive: move(d.to.arrive), depart: move(d.to.depart) },
            between: d.between.map((s) => ({ ...s, arrive: move(s.arrive), depart: move(s.depart) })),
          },
    ),
  };
}

const stepped = (option: RouteOption): Stepped => ({ legs: option.legs, detail: option.legs.map((_, i) => option.detail?.[i] ?? null) });

/** True when no leg starts before the one before it ends. */
function inOrder(legs: readonly RouteLeg[]): boolean {
  return legs.every((leg, i) => leg.end >= leg.start && (i === 0 || leg.start >= legs[i - 1]!.end));
}

/**
 * The options whose legs run in order, with start and end read from the legs themselves. Done
 * before ranking: an option that doesn't hold together must not push out one that does.
 */
function sound(options: readonly RouteOption[]): RouteOption[] {
  return options.filter((o) => o.legs.length > 0 && inOrder(o.legs)).map((o) => ({ ...o, start: o.legs[0]!.start, end: o.legs.at(-1)!.end }));
}

/** `place` named as `stop` when it is one of the search's own ends, which have no name or id. */
const named = (place: StopTime, stop: StopTime): StopTime => (place.name === '' && place.stopId === '' ? { ...place, name: stop.name, stopId: stop.stopId } : place);

/** A way found to the train, its last walk ending at the train's stop by name. */
function endingAt(part: Stepped, train: Train): Stepped {
  const i = part.legs.length - 1;
  const leg = part.legs[i];
  if (!leg) return part;
  const d = part.detail[i] ?? null;
  return {
    legs: [...part.legs.slice(0, i), leg.to === '' ? { ...leg, to: train.leg.from } : leg],
    detail: [...part.detail.slice(0, i), d && { ...d, to: named(d.to, train.detail.from) }],
  };
}

/** A way found on from the train, its first walk starting at the train's stop by name. */
function startingAt(part: Stepped, train: Train): Stepped {
  const leg = part.legs[0];
  if (!leg) return part;
  const d = part.detail[0] ?? null;
  return {
    legs: [leg.from === '' ? { ...leg, from: train.leg.to } : leg, ...part.legs.slice(1)],
    detail: [d && { ...d, from: named(d.from, train.detail.to) }, ...part.detail.slice(1)],
  };
}

/**
 * The route with the leg at `index` replaced by `train`. Null when that leg isn't a ride, or
 * when no way was found to reach the train or to go on from it (a way whose legs overlap, or
 * overlap the train, is no way).
 */
export async function swapTrain({ route, index, train, query, find, signal }: SwapArgs): Promise<Swapped | null> {
  const old = route.legs[index];
  if (!old || isWalk(old)) return null;
  const before: Stepped = { legs: route.legs.slice(0, index), detail: route.detail.slice(0, index) };
  const after: Stepped = { legs: route.legs.slice(index + 1), detail: route.detail.slice(index + 1) };

  // Getting to the train. Walks alone keep their wait and slide with it. A ride that still
  // arrives in time stays, with a longer wait. Otherwise the way there is found again.
  let head: Stepped;
  const reached = before.legs.at(-1)?.end ?? null;
  if (before.legs.every(isWalk)) head = shift(before, train.leg.start - old.start);
  else if (reached !== null && reached <= train.leg.start) head = before;
  else {
    const stop = train.detail.from;
    const ask: RouteQuery = { from: query.from, to: { lat: stop.lat, lng: stop.lng }, date: query.date, time: train.leg.start - CHANGE_MIN, arriveBy: true, tz: query.tz };
    const best = rankOptions(sound(await find(ask, signal)).filter((o) => o.end <= train.leg.start), ask)[0];
    if (!best) return null;
    head = endingAt(stepped(best), train);
  }

  // Going on from it. The walks straight after the train slide to follow it; a ride after
  // them stays when the train still gets there in time, and is found again when it doesn't.
  let tail: Stepped;
  const next = after.legs.findIndex((leg) => !isWalk(leg));
  if (next < 0) tail = shift(after, train.leg.end - old.end);
  else {
    const walks: Stepped = { legs: after.legs.slice(0, next), detail: after.detail.slice(0, next) };
    // Where the walks end once slid, wait and all: a walk need not start the moment the train arrives.
    const moved = shift(walks, train.leg.end - old.end);
    if ((moved.legs.at(-1)?.end ?? train.leg.end) <= after.legs[next]!.start) {
      tail = { legs: [...moved.legs, ...after.legs.slice(next)], detail: [...moved.detail, ...after.detail.slice(next)] };
    } else {
      const stop = train.detail.to;
      const ask: RouteQuery = { from: { lat: stop.lat, lng: stop.lng }, to: query.to, date: query.date, time: train.leg.end + CHANGE_MIN, arriveBy: false, tz: query.tz };
      const best = rankOptions(sound(await find(ask, signal)).filter((o) => o.start >= train.leg.end), ask)[0];
      if (!best) return null;
      tail = startingAt(stepped(best), train);
    }
  }

  const legs = [...head.legs, train.leg, ...tail.legs];
  // Never hand back a route whose legs overlap, whatever the parts kept or found.
  if (!inOrder(legs)) return null;
  return {
    legs,
    detail: [...head.detail, train.detail, ...tail.detail],
    start: legs[0]!.start,
    end: legs.at(-1)!.end,
    transfers: Math.max(0, legs.filter((leg) => !isWalk(leg)).length - 1),
  };
}
