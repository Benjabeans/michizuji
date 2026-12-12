import { useId } from 'react';
import type { Place, TripState } from '@shared';
import { deletePlace, patchPlace } from '../store/actions.ts';
import { useCanEdit } from '../store/live.ts';
import { AttrRow, Capsule, Field, SectionHeading, SheetFrame } from '../ui/index.ts';
import { ReadLink, ReadNotes, ReadRows } from './event/bits.tsx';
import { placeUses, plural } from './settings/derive.ts';
import { BoundText, Line, Notes, useRequired } from './settings/fields.tsx';
import { LinkField } from './settings/LinkField.tsx';
import { PlaceMap } from './settings/PlaceMap.tsx';
import { PlaceUses } from './settings/PlaceUses.tsx';

/** A place: its names and address, where it is on the map, and what uses it. On a trip that may only be looked at, to read. */
export function PlacePanel({ state, id, onClose }: { state: TripState; id: string; onClose: () => void }) {
  const canEdit = useCanEdit();
  const place = state.places[id];
  if (!place) return null;
  return canEdit ? <PlaceSheet key={id} state={state} place={place} onClose={onClose} /> : <PlaceReadSheet key={id} state={state} place={place} onClose={onClose} />;
}

function PlaceReadSheet({ state, place, onClose }: { state: TripState; place: Place; onClose: () => void }) {
  const about = place.address.trim() || place.url.trim() || place.notes.trim();
  return (
    <SheetFrame className="overflow-x-clip" kind="Place" crumb={`${state.trip.name} / Places`} title={place.name || 'Untitled place'} sub={place.nameLocal || undefined} onClose={onClose}>
      {about && (
        <>
          <SectionHeading>Place</SectionHeading>
          <ReadRows
            rows={[
              ['Address', place.address],
              ['Link', place.url.trim() && <ReadLink url={place.url} />],
            ]}
          />
          {place.notes.trim() && <ReadNotes text={place.notes} className={place.address.trim() || place.url.trim() ? 'border-t border-dashed border-rule' : ''} />}
        </>
      )}

      <SectionHeading>On the map</SectionHeading>
      <PlaceMap place={place} />

      <SectionHeading>Used by</SectionHeading>
      <PlaceUses state={state} place={place} />
    </SheetFrame>
  );
}

function PlaceSheet({ state, place, onClose }: { state: TripState; place: Place; onClose: () => void }) {
  const ids = { name: useId(), local: useId(), address: useId(), link: useId(), notes: useId() };
  const name = useRequired();
  const edit = (patch: Partial<Omit<Place, 'id'>>, field: string) => patchPlace(place.id, patch, field);
  const uses = placeUses(state, place.id);
  const losing = [uses.events.length ? plural(uses.events.length, 'event') : '', uses.stays.length ? plural(uses.stays.length, 'stay') : '']
    .filter(Boolean)
    .join(' and ');

  return (
    <SheetFrame
      className="overflow-x-clip"
      kind="Place"
      crumb={`${state.trip.name} / Places`}
      title={place.name || 'Untitled place'}
      sub={place.nameLocal || undefined}
      onClose={onClose}
      actions={
        <>
          <Capsule variant="danger" onClick={() => deletePlace(place.id)}>
            Delete place
          </Capsule>
          {losing && (
            <span className="min-w-0 flex-1 basis-40 text-[11.5px] text-text-2">
              {losing} will lose {uses.events.length + uses.stays.length === 1 ? 'its' : 'their'} place.
            </span>
          )}
        </>
      }
    >
      <SectionHeading>Place</SectionHeading>
      <AttrRow label="Name" labelFor={ids.name}>
        {/* A place that has no name yet (one just put on the map) opens ready to be given one. */}
        <BoundText id={ids.name} value={place.name} onValue={(v) => edit({ name: v }, 'name')} {...name.bind} autoFocus={place.name === ''} className="w-56" />
      </AttrRow>
      {name.blank && (
        <Line tone="error" id={name.errorId}>
          Give the place a name.
        </Line>
      )}
      <AttrRow label="Local name" labelFor={ids.local}>
        <Field id={ids.local} value={place.nameLocal} onChange={(e) => edit({ nameLocal: e.target.value }, 'nameLocal')} className="w-56" />
      </AttrRow>
      <AttrRow label="Address" labelFor={ids.address}>
        <Field id={ids.address} value={place.address} onChange={(e) => edit({ address: e.target.value }, 'address')} className="w-56" />
      </AttrRow>
      <LinkField id={ids.link} value={place.url} onValue={(url) => edit({ url }, 'url')} />
      <label htmlFor={ids.notes} className="mt-2 mb-1.5 block text-text-2">
        Notes
      </label>
      <Notes id={ids.notes} value={place.notes} onValue={(notes) => edit({ notes }, 'notes')} />

      <SectionHeading>On the map</SectionHeading>
      <PlaceMap place={place} />

      <SectionHeading>Used by</SectionHeading>
      <PlaceUses state={state} place={place} />
    </SheetFrame>
  );
}
