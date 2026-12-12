import { useId, useMemo, useState } from 'react';
import { datesInRange, formatMoney } from '@shared';
import type { Stay, TripState } from '@shared';
import { PlaceFinder, type FinderPick } from '../places/PlaceFinder.tsx';
import { nearOf } from '../places/near.ts';
import { knownPlace, placeFromHit } from '../places/pick.ts';
import { dateSpan, longDay, monthDay } from '../plan/format.ts';
import { addPlaceForStay, deleteStay, patchStay, placeStay } from '../store/actions.ts';
import { useCanEdit } from '../store/live.ts';
import { AttrRow, Capsule, Checkbox, Field, Notice, SectionHeading, Select, SheetFrame, TextButton } from '../ui/index.ts';
import { ReadLink, ReadNotes, ReadRows, Row } from './event/bits.tsx';
import { sameNamePlace } from './event/parse.ts';
import { currencyChoices } from './settings/currency.ts';
import { checkOutOf, plural, stayOverlaps } from './settings/derive.ts';
import { BoundText, Line, Notes, useDraft, useRequired } from './settings/fields.tsx';
import { LinkField } from './settings/LinkField.tsx';
import { amountText, readAmount, readNights } from './settings/parse.ts';
import { PlaceEdit, placeNameId } from './settings/PlaceEdit.tsx';

/** Lodging: name, nights, cost per night, place, link and notes. On a trip that may only be looked at, to read. */
export function StayPanel({ state, id, onClose }: { state: TripState; id: string; onClose: () => void }) {
  const canEdit = useCanEdit();
  const stay = state.stays[id];
  if (!stay) return null;
  return canEdit ? <StaySheet key={id} state={state} stay={stay} onClose={onClose} /> : <StayReadSheet key={id} state={state} stay={stay} onClose={onClose} />;
}

function StayReadSheet({ state, stay, onClose }: { state: TripState; stay: Stay; onClose: () => void }) {
  const placeId = useId();
  const { trip } = state;
  const checkOut = checkOutOf(stay);
  const overlaps = stayOverlaps(state, stay);
  const place = stay.placeId ? state.places[stay.placeId] : undefined;
  const cost = stay.cost;
  return (
    <SheetFrame className="overflow-x-clip" kind="Stay" crumb={`${trip.name} / Stays`} title={stay.name || 'Untitled stay'} sub={`${dateSpan(stay.checkIn, checkOut)}, ${plural(stay.nights, 'night')}`} onClose={onClose}>
      <SectionHeading>Stay</SectionHeading>
      <ReadRows
        rows={[
          ['Check in', longDay(stay.checkIn)],
          ['Check out', longDay(checkOut)],
        ]}
      />
      {overlaps.length > 0 && (
        <Notice tone="warn" className="mt-2">
          {overlaps.map((o) => `Shares ${plural(o.nights.length, 'night')} with ${o.stay.name || 'another stay'} (${o.nights.map(monthDay).join(', ')}).`).join(' ')}
        </Notice>
      )}

      {cost && (
        <>
          <SectionHeading>Cost</SectionHeading>
          <ReadRows
            rows={[
              ['Per night', <span className="type-code">{formatMoney(cost.amount, cost.currency)}{cost.perPerson ? ' each' : ''}</span>],
              [
                `Total for ${plural(stay.nights, 'night')}`,
                <span className="type-code">{formatMoney(cost.amount * stay.nights, cost.currency)}{cost.perPerson ? ' each' : ''}</span>,
              ],
            ]}
          />
        </>
      )}

      {place && (
        <>
          <SectionHeading>Where</SectionHeading>
          <PlaceEdit state={state} place={place} uid={placeId} user={{ kind: 'stay', id: stay.id }} />
        </>
      )}

      {(stay.url.trim() || stay.notes.trim()) && (
        <>
          <SectionHeading>Link and notes</SectionHeading>
          <ReadRows rows={[['Link', stay.url.trim() && <ReadLink url={stay.url} />]]} />
          {stay.notes.trim() && <ReadNotes text={stay.notes} className={stay.url.trim() ? 'border-t border-dashed border-rule' : ''} />}
        </>
      )}
    </SheetFrame>
  );
}

function StaySheet({ state, stay, onClose }: { state: TripState; stay: Stay; onClose: () => void }) {
  const { trip } = state;
  const ids = { name: useId(), checkIn: useId(), nights: useId(), amount: useId(), currency: useId(), place: useId(), link: useId(), notes: useId() };
  const name = useRequired();
  const edit = (patch: Partial<Omit<Stay, 'id'>>, field?: string) => patchStay(stay.id, patch, field);

  // Currency and "per person" picked before there is an amount are held here until one is typed.
  const [pending, setPending] = useState({ currency: trip.currency, perPerson: true });
  const currency = stay.cost?.currency ?? pending.currency;
  const perPerson = stay.cost?.perPerson ?? pending.perPerson;

  const nights = useDraft({ shown: String(stay.nights), read: readNights, commit: (n) => edit({ nights: n }) });
  const amount = useDraft({
    shown: stay.cost ? amountText(stay.cost.amount) : '',
    read: readAmount,
    commit: (n) => edit({ cost: n === null ? null : { amount: n, currency, perPerson } }),
  });
  const setCurrency = (c: string) => (stay.cost ? edit({ cost: { ...stay.cost, currency: c } }) : setPending({ ...pending, currency: c }));
  const setPerPerson = (b: boolean) => (stay.cost ? edit({ cost: { ...stay.cost, perPerson: b } }) : setPending({ ...pending, perPerson: b }));

  const checkOut = checkOutOf(stay);
  const days = datesInRange(trip.startDate, trip.endDate);
  if (!days.includes(stay.checkIn)) days.unshift(stay.checkIn);
  const overlaps = stayOverlaps(state, stay);

  // Where: the place is found, added and edited right here, as in an event's menu.
  const place = stay.placeId ? state.places[stay.placeId] : undefined;
  const near = useMemo(() => nearOf(state, stay.checkIn), [state, stay.checkIn]);
  const all = useMemo(() => Object.values(state.places), [state.places]);
  const pick = (choice: FinderPick, text: string) => {
    if (choice.kind === 'place') {
      if (choice.place.id !== stay.placeId) edit({ placeId: choice.place.id });
    } else if (choice.kind === 'hit') {
      // The same spot found again is the place the trip already has.
      const known = knownPlace(state.places, choice.hit);
      if (known) edit({ placeId: known.id });
      else placeStay(stay.id, placeFromHit(choice.hit));
    } else if (text.trim()) placeStay(stay.id, { name: text.trim() });
  };
  /** A place of its own, named after the stay, with the person started in that name. */
  const addNew = () => {
    addPlaceForStay(stay.id);
    requestAnimationFrame(() => {
      const field = document.getElementById(placeNameId(ids.place));
      if (!(field instanceof HTMLInputElement)) return;
      field.focus();
      field.select();
    });
  };

  return (
    <SheetFrame
      className="overflow-x-clip"
      kind="Stay"
      crumb={`${trip.name} / Stays`}
      title={stay.name || 'Untitled stay'}
      sub={`${dateSpan(stay.checkIn, checkOut)}, ${plural(stay.nights, 'night')}`}
      onClose={onClose}
      actions={
        <Capsule variant="danger" onClick={() => deleteStay(stay.id)}>
          Delete stay
        </Capsule>
      }
    >
      <SectionHeading>Stay</SectionHeading>
      <AttrRow label="Name" labelFor={ids.name}>
        <BoundText id={ids.name} value={stay.name} onValue={(v) => edit({ name: v }, 'name')} {...name.bind} className="w-56" />
      </AttrRow>
      {name.blank && (
        <Line tone="error" id={name.errorId}>
          Give the stay a name.
        </Line>
      )}
      <AttrRow label="Check in" labelFor={ids.checkIn}>
        <Select id={ids.checkIn} value={stay.checkIn} onChange={(e) => edit({ checkIn: e.target.value })}>
          {days.map((d) => (
            <option key={d} value={d}>
              {longDay(d)}
            </option>
          ))}
        </Select>
      </AttrRow>
      <AttrRow label="Nights" labelFor={ids.nights}>
        <span className="text-text-2">Check out {longDay(checkOut)}</span>
        <Field id={ids.nights} display inputMode="numeric" autoComplete="off" {...nights.input} className="w-16" />
      </AttrRow>
      {nights.error && (
        <Line tone="error" id={nights.errorId}>
          {nights.error}
        </Line>
      )}
      {overlaps.length > 0 && (
        <Notice tone="warn" className="mt-2">
          {overlaps.map((o) => `Shares ${plural(o.nights.length, 'night')} with ${o.stay.name || 'another stay'} (${o.nights.map(monthDay).join(', ')}).`).join(' ')}
        </Notice>
      )}

      <SectionHeading>Cost</SectionHeading>
      <AttrRow label="Per night" labelFor={ids.amount}>
        <Field id={ids.amount} display inputMode="decimal" autoComplete="off" placeholder="None" {...amount.input} className="w-28" />
        <Select aria-label="Currency" value={currency} onChange={(e) => setCurrency(e.target.value)}>
          {currencyChoices(currency, trip.currency).map((c) => (
            <option key={c.code} value={c.code}>
              {c.code}
            </option>
          ))}
        </Select>
      </AttrRow>
      {amount.error && (
        <Line tone="error" id={amount.errorId}>
          {amount.error}
        </Line>
      )}
      <div className="rule-dash flex justify-end">
        <Checkbox label="Per person" checked={perPerson} onChange={(e) => setPerPerson(e.target.checked)} />
      </div>
      <AttrRow label={`Total for ${plural(stay.nights, 'night')}`} last>
        {stay.cost ? (
          <span>
            <span className="type-code">{formatMoney(stay.cost.amount * stay.nights, stay.cost.currency)}</span>
            {stay.cost.perPerson ? ' each' : ''}
          </span>
        ) : (
          <span className="text-text-2">No cost yet</span>
        )}
      </AttrRow>

      <SectionHeading>Where</SectionHeading>
      <Row label="Place" labelFor={ids.place} grow last={!place}>
        <PlaceFinder
          id={ids.place}
          places={state.places}
          near={near}
          value={place ? place.id : null}
          openOnFocus
          placeholder="Find a place"
          textRow={(text) => (text.trim() && !sameNamePlace(all, text) ? `Add "${text.trim()}" as a new place, not on the map yet` : null)}
          onPick={pick}
          onLeave={(text) => {
            // Emptied on purpose: the stay has no place again.
            if (text !== null && text.trim() === '' && stay.placeId) edit({ placeId: null });
          }}
          onClear={() => edit({ placeId: null })}
          clearLabel="Clear the place"
        />
      </Row>
      {!place && (
        <p className="pt-1 pb-1 text-[11.5px] leading-[1.35] text-text-2">
          Type to find it among the trip's places or on the map, or{' '}
          <TextButton className="align-baseline" onClick={addNew}>
            add a new place
          </TextButton>{' '}
          {stay.name.trim() ? 'with the stay\'s name' : ''} and fill it in here.
        </p>
      )}
      {place && <PlaceEdit state={state} place={place} uid={ids.place} user={{ kind: 'stay', id: stay.id }} />}

      <SectionHeading>Link and notes</SectionHeading>
      <LinkField id={ids.link} value={stay.url} onValue={(url) => edit({ url }, 'url')} />
      <label htmlFor={ids.notes} className="mt-2 mb-1.5 block text-text-2">
        Notes
      </label>
      <Notes id={ids.notes} value={stay.notes} onValue={(notes) => edit({ notes }, 'notes')} />
    </SheetFrame>
  );
}
