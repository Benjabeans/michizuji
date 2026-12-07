import { useEffect, useId, useRef } from 'react';
import { ArrowUpRight, MapPin } from 'lucide-react';
import type { Place } from '@shared';
import { patchPlace, pickOnMap } from '../../store/actions.ts';
import { AttrRow, Capsule, Field, TextButton } from '../../ui/index.ts';
import { Line, useDraft } from './fields.tsx';
import { googleMapsLink, parseLatLng, readLocation } from './parse.ts';

const HOW: Record<Place['located'], string> = {
  search: 'Found by search',
  link: 'From a link',
  manual: 'Set by hand',
  none: 'Not set',
};

/** Where the place is: its coordinates and a Google Maps link, or a field to paste them into. */
export function PlaceMap({ place }: { place: Place }) {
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
          <TextButton onClick={() => pickOnMap(place.id)}>Move the pin</TextButton>
          <TextButton onClick={() => patchPlace(place.id, { lat: null, lng: null, located: 'none' })}>Remove from the map</TextButton>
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
