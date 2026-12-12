import { useLayoutEffect, useRef, type ReactNode } from 'react';
import type { Id, Place, TripState } from '@shared';
import { patchPlace } from '../../store/actions.ts';
import { useCanEdit } from '../../store/live.ts';
import { useUi } from '../../store/ui.ts';
import { Field, TextArea, TextButton } from '../../ui/index.ts';
import { ReadLink, ReadNotes, ReadRows, Row } from '../event/bits.tsx';
import { webUrl } from '../event/parse.ts';
import { placeUses, plural } from './derive.ts';
import { BoundText, Line, useRequired } from './fields.tsx';
import { PlaceMap } from './PlaceMap.tsx';

/** The id of the Name field, so whoever adds a place can start the person in it. */
export const placeNameId = (uid: string): string => `${uid}-pl-name`;

interface PlaceEditProps {
  state: TripState;
  place: Place;
  uid: string;
  /** What these fields are shown in, so it is not counted among the others that use the place. */
  user: { kind: 'event' | 'stay'; id: Id };
  /** Goes in front of the map links: the stop's pin. */
  lead?: ReactNode;
  /** False while the fields are folded away: the notes are measured again when they open. */
  open?: boolean;
}

/** What else uses the place, in words: "2 other events and 1 stay". '' for nothing. */
function othersOf(state: TripState, place: Place, user: PlaceEditProps['user']): string {
  const uses = placeUses(state, place.id);
  const events = uses.events.filter((e) => !(user.kind === 'event' && e.id === user.id)).length;
  const stays = uses.stays.filter((s) => !(user.kind === 'stay' && s.id === user.id)).length;
  return [events ? plural(events, user.kind === 'event' ? 'other event' : 'event') : '', stays ? plural(stays, user.kind === 'stay' ? 'other stay' : 'stay') : '']
    .filter(Boolean)
    .join(' and ');
}

/**
 * A place's own details, edited where the place is used: under the place picked in the Where
 * block of an event's menu and of a stay's. Every change applies at once, as everywhere.
 *
 * A place can be used by more than one event (and by a stay), so what is typed here changes it
 * for all of them. The heading says so when there are others, and the last line goes to the
 * place's own panel, which lists them and is where the place is deleted. On a trip that may
 * only be looked at, the same details are there to read.
 */
export function PlaceEdit(props: PlaceEditProps) {
  return useCanEdit() ? <PlaceFields {...props} /> : <PlaceRead {...props} />;
}

function PlaceRead({ state, place, user, lead }: PlaceEditProps) {
  const others = othersOf(state, place, user);
  const called = place.name || 'the place';
  const alone = others ? 'See what uses it' : 'Open the place on its own';
  return (
    <div role="group" aria-label="This place" data-place-edit>
      <p className="pt-2 pb-0.5 text-[10.5px] leading-[1.2] font-semibold tracking-[0.06em] text-text-2 uppercase">This place</p>
      {others && <p className="pb-1 text-[11.5px] leading-[1.35] text-text-2">Also used by {others}.</p>}
      <ReadRows
        rows={[
          ['Name', place.name || 'Untitled place'],
          ['Local name', place.nameLocal],
          ['Address', place.address],
          ['On the map', <PlaceMap place={place} compact lead={lead} />],
          ['Link', place.url.trim() && <ReadLink url={place.url} />],
        ]}
      />
      {place.notes.trim() && <ReadNotes text={place.notes} className="border-t border-dashed border-rule" />}
      <p className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 pt-1.5 pb-0.5 text-[11.5px] leading-[1.35] text-text-2">
        <TextButton onClick={() => useUi.getState().openPanel({ kind: 'place', id: place.id })} aria-label={`${alone}: ${called}`}>
          {alone}
        </TextButton>
      </p>
    </div>
  );
}

function PlaceFields({ state, place, uid, user, lead, open = true }: PlaceEditProps) {
  const name = useRequired();
  const notes = useRef<HTMLTextAreaElement>(null);
  // Sized again when it opens: shut, it has no height to measure.
  useLayoutEffect(() => {
    const el = notes.current;
    if (!el) return;
    el.style.height = 'auto';
    // scrollHeight leaves out the 1px border top and bottom.
    el.style.height = `${Math.max(48, el.scrollHeight + 2)}px`;
  }, [place.notes, open]);

  const edit = (patch: Partial<Omit<Place, 'id'>>, field: string) => patchPlace(place.id, patch, field);
  const others = othersOf(state, place, user);
  const href = webUrl(place.url);
  const called = place.name || 'the place';
  const alone = others ? 'See what uses it, or delete it' : 'Open the place on its own';

  return (
    <div role="group" aria-label="This place" data-place-edit>
      <p className="pt-2 pb-0.5 text-[10.5px] leading-[1.2] font-semibold tracking-[0.06em] text-text-2 uppercase">This place</p>
      {others && <p className="pb-1 text-[11.5px] leading-[1.35] text-text-2">Also used by {others}. A change here changes it there too.</p>}
      <Row label="Name" labelFor={placeNameId(uid)} grow>
        <BoundText id={placeNameId(uid)} value={place.name} onValue={(v) => edit({ name: v }, 'name')} {...name.bind} autoComplete="off" className="w-full text-left" />
      </Row>
      {name.blank && (
        <Line tone="error" id={name.errorId}>
          Give the place a name.
        </Line>
      )}
      <Row label="Local name" labelFor={`${uid}-pl-local`} grow>
        <Field
          id={`${uid}-pl-local`}
          autoComplete="off"
          placeholder="As it is written there"
          value={place.nameLocal}
          onChange={(e) => edit({ nameLocal: e.target.value }, 'nameLocal')}
          className="w-full text-left"
        />
      </Row>
      <Row label="Address" labelFor={`${uid}-pl-address`} grow>
        <Field id={`${uid}-pl-address`} autoComplete="off" value={place.address} onChange={(e) => edit({ address: e.target.value }, 'address')} className="w-full text-left" />
      </Row>
      <Row label="On the map" grow className="items-start [&>:first-child]:pt-1">
        <PlaceMap place={place} compact lead={lead} />
      </Row>
      <Row label="Link" labelFor={`${uid}-pl-url`} grow>
        <Field
          id={`${uid}-pl-url`}
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="https://"
          className="w-full text-left"
          value={place.url}
          onChange={(e) => edit({ url: e.target.value }, 'url')}
        />
        {href && (
          <a className="link shrink-0" href={href} target="_blank" rel="noopener">
            Open<span className="sr-only"> the place's link</span>
          </a>
        )}
      </Row>
      <div className="rule-dash pt-1.5 pb-2">
        <TextArea
          ref={notes}
          aria-label="Notes about the place"
          placeholder="About the place: opening hours, which entrance"
          className="block w-full resize-none overflow-hidden py-1.5"
          value={place.notes}
          onChange={(e) => edit({ notes: e.target.value }, 'notes')}
        />
      </div>
      <p className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 pt-1.5 pb-0.5 text-[11.5px] leading-[1.35] text-text-2">
        <TextButton onClick={() => useUi.getState().openPanel({ kind: 'place', id: place.id })} aria-label={`${alone}: ${called}`}>
          {alone}
        </TextButton>
      </p>
    </div>
  );
}
