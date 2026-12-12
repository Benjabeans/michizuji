import { useMemo } from 'react';
import { buildDay, isBackup } from '@shared';
import type { Paint, Place, TripEvent, TripState } from '@shared';
import { PlaceFinder, type FinderPick } from '../../places/PlaceFinder.tsx';
import { knownPlace, placeFromHit } from '../../places/pick.ts';
import { nearOf } from '../../places/near.ts';
import { patchEvent, placeEvent } from '../../store/actions.ts';
import { useCanEdit } from '../../store/live.ts';
import { Pin, TextButton } from '../../ui/index.ts';
import { PlaceEdit, placeNameId } from '../settings/PlaceEdit.tsx';
import { Row } from './bits.tsx';
import { sameNamePlace } from './parse.ts';

/** The block's number among the day's stops, when it has one. */
export function useStop(state: TripState, ev: TripEvent): number | null {
  return useMemo(() => {
    const row = buildDay(state, ev.date).rows.find((r) => r.kind === 'event' && r.event.id === ev.id);
    return row?.kind === 'event' ? row.stop : null;
  }, [state, ev.date, ev.id]);
}

/** Where, at a glance: the stop's number and the address. Never the name: that is the menu's title. */
export function WhereFace({ place, stop, paint, backup }: { place: Place; stop: number | null; paint?: Paint; backup: boolean }) {
  if (place.lat === null || place.lng === null) return <span className="sb-sm">Not on the map yet</span>;
  return (
    <>
      <Pin n={stop ?? undefined} paint={paint} selected={stop !== null} backup={backup} className="mr-2" />
      {stop !== null && <span className="sr-only">Stop {stop}, </span>}
      <span className="min-w-0 [overflow-wrap:anywhere]">{place.address.trim() || 'On the map'}</span>
    </>
  );
}

/**
 * Which place the event is at, and under it that place's own details, edited right here: its
 * names, address, link and notes, and where it is on the map. A place the trip doesn't have yet
 * is added here too, by picking it from the map's results, by its name alone, or blank to be
 * filled in. An event has one place: getting from it to the next one is the transport between
 * them, which has its own block in the plan. On a trip that may only be looked at, the place's
 * details are there to read, and nothing to pick.
 */
export function WhereFields({ state, ev, uid, stop, open = true }: { state: TripState; ev: TripEvent; uid: string; stop: number | null; open?: boolean }) {
  const paint = state.trip.categories.find((c) => c.id === ev.categoryId)?.paint;
  const backup = isBackup(state, ev);
  const place = ev.placeId ? state.places[ev.placeId] : undefined;
  const near = useMemo(() => nearOf(state, ev.date), [state, ev.date]);
  const all = useMemo(() => Object.values(state.places), [state.places]);
  const canEdit = useCanEdit();

  /** A place of its own, blank but for a name to type over, with the person started in that name. */
  const addNew = () => {
    placeEvent(ev.id, { name: 'New place' });
    requestAnimationFrame(() => {
      const field = document.getElementById(placeNameId(uid));
      if (!(field instanceof HTMLInputElement)) return;
      field.focus();
      field.select();
    });
  };
  const pin =
    stop !== null ? (
      <>
        <Pin n={stop} paint={paint} selected />
        <span className="sr-only">Stop {stop}</span>
      </>
    ) : backup ? (
      <Pin paint={paint} backup />
    ) : undefined;

  const pick = (choice: FinderPick, text: string) => {
    if (choice.kind === 'place') {
      if (choice.place.id !== ev.placeId) patchEvent(ev.id, { placeId: choice.place.id });
    } else if (choice.kind === 'hit') {
      // The same spot found again is the place the trip already has.
      const known = knownPlace(state.places, choice.hit);
      if (known) patchEvent(ev.id, { placeId: known.id });
      else placeEvent(ev.id, placeFromHit(choice.hit));
    } else if (text.trim()) placeEvent(ev.id, { name: text.trim() });
  };

  return (
    <>
      {canEdit && (
        <Row label="Place" labelFor={`${uid}-place`} grow last={!place}>
          <PlaceFinder
            id={`${uid}-place`}
            places={state.places}
            near={near}
            value={ev.placeId}
            openOnFocus
            placeholder="Find a place"
            textRow={(text) => (text.trim() && !sameNamePlace(all, text) ? `Add "${text.trim()}" as a new place, not on the map yet` : null)}
            onPick={pick}
            onLeave={(text) => {
              // Emptied on purpose: the block has no place again.
              if (text !== null && text.trim() === '' && ev.placeId) patchEvent(ev.id, { placeId: null });
            }}
            onClear={() => patchEvent(ev.id, { placeId: null })}
            clearLabel="Clear the place"
          />
        </Row>
      )}
      {canEdit && !place && (
        <p className="pt-1 pb-1 text-[11.5px] leading-[1.35] text-text-2">
          Type to find it among the trip's places or on the map, or{' '}
          <TextButton className="align-baseline" onClick={addNew}>
            add a new place
          </TextButton>{' '}
          and fill it in here.
        </p>
      )}
      {place && <PlaceEdit state={state} place={place} uid={uid} user={{ kind: 'event', id: ev.id }} lead={pin} open={open} />}
    </>
  );
}
