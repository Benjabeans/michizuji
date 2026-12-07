import { useMemo } from 'react';
import { buildDay, isBackup } from '@shared';
import type { Paint, Place, TripEvent, TripState } from '@shared';
import { PlaceFinder, type FinderPick } from '../../places/PlaceFinder.tsx';
import { knownPlace, placeFromHit } from '../../places/pick.ts';
import { nearOf } from '../../places/near.ts';
import { patchEvent, placeEvent } from '../../store/actions.ts';
import { useUi } from '../../store/ui.ts';
import { Pin, TextButton } from '../../ui/index.ts';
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
 * The place, where it is on the map, and the way to the place's own panel. An event has one
 * place: getting from it to the next one is the transport between them, which has its own
 * block in the plan.
 */
export function WhereFields({ state, ev, uid, stop }: { state: TripState; ev: TripEvent; uid: string; stop: number | null }) {
  const paint = state.trip.categories.find((c) => c.id === ev.categoryId)?.paint;
  const backup = isBackup(state, ev);
  const place = ev.placeId ? state.places[ev.placeId] : undefined;
  const near = useMemo(() => nearOf(state, ev.date), [state, ev.date]);
  const all = useMemo(() => Object.values(state.places), [state.places]);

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
      {place && <MapRow place={place} stop={stop} paint={paint} backup={backup} />}
      {place && (
        <Row label="This place" last>
          <TextButton onClick={() => useUi.getState().openPanel({ kind: 'place', id: place.id })}>Rename it or move its pin</TextButton>
        </Row>
      )}
    </>
  );
}

/** Its stop number and a Google Maps link, or a way to find a place that has no pin yet. */
function MapRow({ place, stop, paint, backup = false }: { place: Place; stop: number | null; paint?: Paint; backup?: boolean }) {
  if (place.lat === null || place.lng === null) {
    return (
      <Row label="On the map">
        <span className="text-text-2">Not on the map yet</span>
        <TextButton aria-label={`Find ${place.name || 'the place'} on the map`} onClick={() => useUi.getState().openPanel({ kind: 'place', id: place.id })}>
          Find it
        </TextButton>
      </Row>
    );
  }
  const href = `https://www.google.com/maps/search/?api=1&query=${place.lat},${place.lng}`;
  return (
    <Row label="On the map">
      {stop !== null && (
        <>
          <Pin n={stop} paint={paint} selected />
          <span className="sr-only">Stop {stop}</span>
        </>
      )}
      {stop === null && backup && <Pin paint={paint} backup />}
      <a className="link" href={href} target="_blank" rel="noopener">
        Open<span className="sr-only"> {place.name}</span> in Google Maps
      </a>
    </Row>
  );
}
