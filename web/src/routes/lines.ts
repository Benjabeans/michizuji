/** A day's routes as lines for the map (docs/plan.md §9, "Routes on the map"). */
import { decodePath, distanceKm, ownerKey, sameOwner } from '@shared';
import type { DayView, HopOwner, RouteLeg, TripState } from '@shared';
import type { MapLine } from '../map/types.ts';
import { hopNeed } from './travel.ts';
import type { Travel } from './travel.ts';

/** A ride that ends this far from where it started, as the crow flies, is between cities whatever it is. */
export const FAR_KM = 30;

/**
 * Whether a ride stays within a city. A Shinkansen and a flight never do. For the rest the
 * timetable is no help: it files a limited express and a commuter train under the same word,
 * and a highway coach with a city bus. So they are told apart by how far they go.
 */
export function isLocal(leg: Pick<RouteLeg, 'mode'>, coords: readonly [number, number][]): boolean {
  if (leg.mode === 'fast-rail' || leg.mode === 'air') return false;
  const a = coords[0];
  const b = coords[coords.length - 1];
  if (!a || !b) return true;
  return !(distanceKm({ lat: a[1], lng: a[0] }, { lat: b[1], lng: b[0] }) >= FAR_KM);
}

const sq = (a: readonly [number, number], b: readonly [number, number]): number => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;

/**
 * One line per leg, walks and rides apart. A ride is drawn in its railway line's own colour
 * (`paint` when the timetable gives none), knows the stations it runs between, and says
 * whether it stays within a city. `as` says what the lines are part of and how they are drawn.
 *
 * `from` is where the route starts, as [lng, lat]. Given it, every leg is drawn the way it is
 * travelled: each starts where the one before ended, and a path that was saved the other way
 * round is turned. (The route service gives a walk found by its arrival time backwards, and
 * the map's arrowheads follow the path.)
 */
export function legLines(legs: readonly RouteLeg[], paint: string | null = null, as: Partial<MapLine> = {}, from?: readonly [number, number]): MapLine[] {
  let at = from;
  return legs.map((leg): MapLine => {
    let coords = decodePath(leg.path).map(([lat, lng]): [number, number] => [lng, lat]);
    const first = coords[0];
    const last = coords[coords.length - 1];
    if (at && first && last) {
      if (sq(last, at) < sq(first, at)) coords = coords.reverse();
      at = coords[coords.length - 1];
    }
    if (leg.mode === 'walk') return { ...as, kind: 'walk', color: null, coords };
    return { ...as, kind: 'ride', color: leg.color ?? paint, coords, from: leg.from, to: leg.to, local: isLocal(leg, coords) };
  });
}

/** A route looked at in the transport panel, for the stretch that `owner` holds. */
interface Looked {
  owner: HopOwner;
  legs: readonly RouteLeg[];
}

export interface DayLinesOptions {
  /** The route open in the transport panel: drawn in place of its stretch's own. */
  open?: Looked | null;
  /** The route under the pointer in the transport panel: drawn faintly beside the open one. */
  pointed?: Looked | null;
  /** The stretch whose transport panel is open. The rest of the day steps back behind it. */
  choosing?: HopOwner | null;
  /** The travel found so far for the stretches nothing planned covers, by its key. Null when that is switched off. */
  found: Record<string, { travel: Travel | null }> | null;
  /** The colour of a ride whose line has none of its own. */
  paint: string | null;
}

/**
 * A day's line, from the stay it wakes up in to the one it ends in, stretch by stretch. Each
 * stretch is drawn where it really goes when that is known: along the route open in the
 * transport panel, else the route kept for it (while that still fits its two stops), else the
 * way looked up for it. What is left (transport typed by hand, a stretch still being looked up,
 * two stops a few steps apart) is a 'link', straight across.
 *
 * A route the person kept is solid. One that is only suggested is faint, until its panel is
 * open: the stretch being chosen is always solid and in front, with the rest stepped back.
 */
export function dayLines(state: TripState, view: DayView, o: DayLinesOptions): MapLine[] {
  const lines: MapLine[] = [];
  for (const hop of view.hops) {
    const stretch = ownerKey(hop.owner);
    const chosen = sameOwner(o.choosing, hop.owner);
    const part: Partial<MapLine> = { stretch, back: !!o.choosing && !chosen, front: chosen };
    const open = o.open && sameOwner(o.open.owner, hop.owner) ? o.open.legs : undefined;
    let legs = open ?? (hop.transport?.route && hop.fits ? hop.transport.route.legs : undefined);
    let suggested = false;
    if (!legs && o.found) {
      const need = hopNeed(state, hop, view.date);
      legs = need ? o.found[need.key]?.travel?.legs : undefined;
      suggested = legs !== undefined;
    }
    if (legs) lines.push(...legLines(legs, o.paint, { ...part, strength: suggested && !chosen ? 'faint' : 'solid' }, hop.from));
    else lines.push({ ...part, kind: 'link', coords: [hop.from, hop.to] });
    if (o.pointed && sameOwner(o.pointed.owner, hop.owner)) lines.push(...legLines(o.pointed.legs, o.paint, { stretch, strength: 'preview' }, hop.from));
  }
  return lines;
}

/** The owner a stretch's key names (see ownerKey), or null for anything else. */
export function ownerOf(stretch: string): HopOwner | null {
  const at = stretch.indexOf(':');
  const rest = stretch.slice(at + 1);
  if (at < 0 || rest === '') return null;
  const kind = stretch.slice(0, at);
  return kind === 'event' ? { kind: 'event', id: rest } : kind === 'day' ? { kind: 'day', date: rest } : null;
}
