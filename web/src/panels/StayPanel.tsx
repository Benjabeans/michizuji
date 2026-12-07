import { useId, useState } from 'react';
import { datesInRange, formatMoney } from '@shared';
import type { Stay, TripState } from '@shared';
import { dateSpan, longDay, monthDay } from '../plan/format.ts';
import { addPlaceForStay, deleteStay, patchStay } from '../store/actions.ts';
import { useUi } from '../store/ui.ts';
import { AttrRow, Capsule, Checkbox, Field, Notice, SectionHeading, Select, SheetFrame, TextButton } from '../ui/index.ts';
import { currencyChoices } from './settings/currency.ts';
import { checkOutOf, plural, stayOverlaps } from './settings/derive.ts';
import { BoundText, Line, Notes, useDraft, useRequired } from './settings/fields.tsx';
import { LinkField } from './settings/LinkField.tsx';
import { amountText, readAmount, readNights } from './settings/parse.ts';

/** Lodging: name, nights, cost per night, place, link and notes. */
export function StayPanel({ state, id, onClose }: { state: TripState; id: string; onClose: () => void }) {
  const stay = state.stays[id];
  if (!stay) return null;
  return <StaySheet key={id} state={state} stay={stay} onClose={onClose} />;
}

const NEW_PLACE = '__new';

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
  const places = Object.values(state.places).sort((a, b) => a.name.localeCompare(b.name, 'en'));
  const overlaps = stayOverlaps(state, stay);

  const pickPlace = (value: string) => {
    if (value === NEW_PLACE) addPlaceForStay(stay.id);
    else edit({ placeId: value || null });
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
      <AttrRow label="Place" labelFor={ids.place}>
        <Select id={ids.place} value={stay.placeId ?? ''} onChange={(e) => pickPlace(e.target.value)} className="min-w-0">
          <option value="">No place</option>
          {places.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name || 'Untitled place'}
            </option>
          ))}
          {stay.name.trim() && <option value={NEW_PLACE}>Add a new place with this name</option>}
        </Select>
        {stay.placeId && state.places[stay.placeId] && (
          <TextButton onClick={() => useUi.getState().openPanel({ kind: 'place', id: stay.placeId! })} aria-label={`Open ${state.places[stay.placeId]!.name || 'the place'}`}>
            Open
          </TextButton>
        )}
      </AttrRow>
      <LinkField id={ids.link} value={stay.url} onValue={(url) => edit({ url }, 'url')} />
      <label htmlFor={ids.notes} className="mt-2 mb-1.5 block text-text-2">
        Notes
      </label>
      <Notes id={ids.notes} value={stay.notes} onValue={(notes) => edit({ notes }, 'notes')} />
    </SheetFrame>
  );
}
