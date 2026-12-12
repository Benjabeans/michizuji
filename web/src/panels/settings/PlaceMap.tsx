import { useEffect, useId, useRef, type ReactNode } from 'react';
import { ArrowUpRight, MapPin } from 'lucide-react';
import type { Place } from '@shared';
import { patchPlace, pickOnMap } from '../../store/actions.ts';
import { useCanEdit } from '../../store/live.ts';
import { AttrRow, Capsule, Field, TextButton } from '../../ui/index.ts';
import { Line, useDraft } from './fields.tsx';
import { googleMapsLink, parseLatLng, readLocation } from './parse.ts';

const HOW: Record<Place['located'], string> = {
  search: 'Found by search',
  link: 'From a link',
  manual: 'Set by hand',
  none: 'Not set',
};

/**
 * Where the place is: its coordinates and a Google Maps link, or a field to paste them into.
 * `compact` is the same without the coordinates, for a menu's Where block; `lead` goes in front
 * of its links (the stop's pin). On a trip that may only be looked at, where it is and the link,
 * with no way to move it.
 */
export function PlaceMap({ place, compact = false, lead }: { place: Place; compact?: boolean; lead?: ReactNode }) {
  const canEdit = useCanEdit();
  const fieldId = useId();
  const openRef = useRef<HTMLAnchorElement>(null);
  const placed = useRef(false);
  const located = place.lat !== null && place.lng !== null;

  const paste = useDraft({
    shown: '',
    read: readLocation,
    commit: (at) => {
      if (!at) return;
      placed.current = true;
      patchPlace(place.id, { lat: at.lat, lng: at.lng, located: at.located });
    },
  });
  const fromLink = !located ? parseLatLng(place.url) : null;

  // After a paste puts the place on the map, focus moves to the link that opens it.
  useEffect(() => {
    if (located && placed.current) openRef.current?.focus();
    placed.current = false;
  }, [located]);

  if (located && compact) {
    return (
      <div aria-live="polite" className="flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-1">
        <span className="inline-flex items-center gap-2">
          {lead}
          <a ref={openRef} className="link" href={googleMapsLink(place.lat!, place.lng!)} target="_blank" rel="noopener">
            Open<span className="sr-only"> {place.name}</span> in Google Maps
          </a>
        </span>
        {/* The two that change the pin stay together when the row wraps. */}
        {canEdit && (
          <span className="inline-flex items-center gap-3">
            <TextButton onClick={() => pickOnMap(place.id)} aria-label={`Move the pin of ${place.name || 'the place'}`}>
              Move the pin
            </TextButton>
            <TextButton onClick={() => patchPlace(place.id, { lat: null, lng: null, located: 'none' })} aria-label={`Remove ${place.name || 'the place'} from the map`}>
              Remove
            </TextButton>
          </span>
        )}
      </div>
    );
  }

  if (!located && !canEdit) return compact ? <span className="text-text-2">Not on the map yet</span> : <p className="text-text-2">Not on the map yet.</p>;

  if (compact) {
    return (
      <div aria-live="polite" className="min-w-0 flex-1 text-left">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <span className="text-text-2">Not on the map yet</span>
          <TextButton onClick={() => pickOnMap(place.id)} aria-label={`Pick on the map where ${place.name || 'the place'} is`}>
            <MapPin className="size-3.5" aria-hidden />
            Pick on the map
          </TextButton>
        </div>
        <Field
          id={fieldId}
          {...paste.input}
          aria-label="Coordinates or a Google Maps link"
          autoComplete="off"
          spellCheck={false}
          placeholder="Or paste coordinates or a Google Maps link"
          className="mt-1.5 w-full text-left"
        />
        {paste.error ? (
          <Line tone="error" id={paste.errorId}>
            {paste.error}
          </Line>
        ) : (
          paste.draft !== null && <Line>Press Enter to place it.</Line>
        )}
        {fromLink && (
          <TextButton className="mt-1" onClick={() => patchPlace(place.id, { ...fromLink, located: 'link' })}>
            Use the coordinates in its link
          </TextButton>
        )}
      </div>
    );
  }

  if (located) {
    return (
      <div aria-live="polite">
        <AttrRow label="Latitude">
          {place.lat}
        </AttrRow>
        <AttrRow label="Longitude">
          {place.lng}
        </AttrRow>
        <AttrRow label="How it was set" last>
          {HOW[place.located]}
        </AttrRow>
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Capsule ref={openRef} href={googleMapsLink(place.lat!, place.lng!)} target="_blank" rel="noopener" icon={<ArrowUpRight />}>
            Open in Google Maps
          </Capsule>
          {canEdit && (
            <>
              <TextButton onClick={() => pickOnMap(place.id)}>Move the pin</TextButton>
              <TextButton onClick={() => patchPlace(place.id, { lat: null, lng: null, located: 'none' })}>Remove from the map</TextButton>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div aria-live="polite">
      <p className="text-text-2">Not on the map yet.</p>
      <Capsule className="mt-2" icon={<MapPin />} onClick={() => pickOnMap(place.id)}>
        Pick on the map
      </Capsule>
      <label htmlFor={fieldId} className="mt-3 mb-1.5 block">
        Or paste coordinates or a Google Maps link
      </label>
      <Field id={fieldId} {...paste.input} autoComplete="off" spellCheck={false} placeholder="35.6812, 139.7671" className="w-full" />
      {paste.error ? (
        <Line tone="error" id={paste.errorId}>
          {paste.error}
        </Line>
      ) : (
        <Line>Press Enter to place it.</Line>
      )}
      {fromLink && (
        <TextButton className="mt-1" onClick={() => patchPlace(place.id, { ...fromLink, located: 'link' })}>
          Use the coordinates in the link above
        </TextButton>
      )}
    </div>
  );
}
