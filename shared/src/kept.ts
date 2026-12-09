/**
 * Kept routes that a change to the plan has left behind.
 *
 * A route that was found and kept is for one stretch at one time: between two spots, timed for
 * the stop it arrives at. When that stop is moved (to another time, another place, another
 * spot in the day's line or another day), or the stop before it is no longer the one the route
 * leaves from, the route is not the way any more. It is then taken away, so the stretch goes
 * back to the fastest way found for the plan as it now stands.
 *
 * Only what can be found again is taken away. Transport typed by hand (a flight, a taxi) stays
 * with its stop, and so does a route with a booking, a cost or notes typed on it: those say
 * what is wrong with them instead (hopIssue in day.ts).
 */
import { buildDay, hopOf, sameOwner, transportOf } from './day.ts';
import type { DayHop, HopOwner } from './day.ts';
import type { DateStr, Transport, TripState } from './types.ts';
import { sameJson } from './validate.ts';

/** A kept route the change left behind: who holds it, and the stop (or stay) it led to. */
export interface LeftBehind {
  owner: HopOwner;
  name: string;
}

/** True for transport that would be found again: a kept route with nothing typed on it, no booking, cost or notes. */
function foundAgain(t: Transport | null | undefined): t is Transport {
  return !!t && t.route !== null && t.booking.status === 'none' && t.cost === null && t.notes.trim() === '';
}

/**
 * The time a stretch's route was picked for: when the stop it arrives at starts, or for the
 * one to the night's stay, when the stop it leaves is over.
 */
const anchor = (hop: DayHop) => (hop.owner.kind === 'event' ? hop.arriveBy : hop.leaveAt);

/**
 * The kept routes that fitted the plan in `before` and no longer do in `after`. One the change
 * itself saved or edited is not among them, nor one that was already out of place before.
 */
export function leftBehind(before: TripState, after: TripState): LeftBehind[] {
  // Only what a day's line is built from can leave a route behind.
  if (before.events === after.events && before.days === after.days && before.places === after.places && before.stays === after.stays && before.trip === after.trip) return [];
  const held: { owner: HopOwner; date: DateStr; transport: Transport }[] = [];
  for (const ev of Object.values(after.events)) if (foundAgain(ev.inbound)) held.push({ owner: { kind: 'event', id: ev.id }, date: ev.date, transport: ev.inbound });
  for (const day of Object.values(after.days)) if (foundAgain(day.outbound)) held.push({ owner: { kind: 'day', date: day.date }, date: day.date, transport: day.outbound });
  if (held.length === 0) return [];

  const views = new Map<string, ReturnType<typeof buildDay>>();
  const view = (state: TripState, tag: string, date: DateStr) => {
    const key = `${tag}${date}`;
    let found = views.get(key);
    if (!found) views.set(key, (found = buildDay(state, date)));
    return found;
  };

  /** The owner's stretch on the owner's day, as the state has it. */
  const stretch = (state: TripState, tag: string, owner: HopOwner): DayHop | null => {
    const on = owner.kind === 'day' ? owner.date : state.events[owner.id]?.date;
    return on ? (view(state, tag, on).hops.find((h) => sameOwner(h.owner, owner)) ?? null) : null;
  };

  const out: LeftBehind[] = [];
  for (const { owner, date, transport } of held) {
    // Where the same route was before: on the same owner, or (when another event has taken its
    // slot) on the day's line.
    const prior = sameJson(transportOf(before, owner), transport)
      ? stretch(before, 'b', owner)
      : (view(before, 'b', date).hops.find((h) => h.transport !== null && sameJson(h.transport, transport)) ?? null);
    // New with this change, or already out of place: not this change's doing.
    if (!prior || !prior.fits) continue;
    const now = stretch(after, 'a', owner);
    if (now && now.fits && anchor(now) === anchor(prior)) continue;
    out.push({ owner, name: prior.toName });
  }
  return out;
}

/**
 * Kept routes that `after` has and `before` did not, and that do not fit the plan in `after`:
 * their stretch is gone, or it runs between other spots or on another day. A change put right
 * after later edits (the Undo on a message about it) can bring back a route whose stop has been
 * moved again since. It is not the way any more, so it is not to come back.
 */
export function misfits(before: TripState, after: TripState): HopOwner[] {
  const out: HopOwner[] = [];
  const check = (owner: HopOwner, t: Transport | undefined): void => {
    if (!foundAgain(t) || sameJson(transportOf(before, owner), t)) return;
    if (!hopOf(after, owner)?.hop.fits) out.push(owner);
  };
  for (const ev of Object.values(after.events)) check({ kind: 'event', id: ev.id }, ev.inbound);
  for (const day of Object.values(after.days)) check({ kind: 'day', date: day.date }, day.outbound);
  return out;
}
