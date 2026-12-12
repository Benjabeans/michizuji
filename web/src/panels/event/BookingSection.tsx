import { useState } from 'react';
import { Check } from 'lucide-react';
import { formatMoney, formatTime, isDateStr, localZone } from '@shared';
import type { Booking, BookingStatus, Clock, Minutes, Money, TripEvent, TripState } from '@shared';
import { patchEvent } from '../../store/actions.ts';
import { useCanEdit } from '../../store/live.ts';
import { useUi } from '../../store/ui.ts';
import { bookingLabel } from '../../plan/format.ts';
import { Checkbox, Field, Select } from '../../ui/index.ts';
import { patchBooking } from '../../store/actions.ts';
import { DraftInput, FieldError, ReadRows, Row } from './bits.tsx';
import { Vr } from './SubBlock.tsx';
import { BOOKING_STATUS, currencyChoices, dueIso, dueParts, formatAmount, instantIn, readAmount, readClockTime, readParty } from './parse.ts';
import { useDraft } from './useDraft.ts';

const TIME_ERROR = 'Type a time such as "9", "9am" or "21:00".';
const PARTY_ERROR = 'Type a whole number, such as 4.';
const AMOUNT_ERROR = 'Type a number, such as 24,200.';

/** How the booking and cost of the thing being edited are changed: an event's, or a stretch's transport. */
export interface BookingEdits {
  booking: (patch: Partial<Booking>, field?: keyof Booking) => void;
  cost: (cost: Money | null) => void;
}

/** How an event's booking and cost are changed. */
export function eventEdits(ev: TripEvent): BookingEdits {
  return {
    booking: (patch, field) => patchBooking(ev.id, patch, field),
    cost: (cost) => patchEvent(ev.id, { cost }),
  };
}

/** True when a booking holds nothing at all. */
export function noBooking(b: Booking): boolean {
  return b.status === 'none' && b.ref === '' && b.party === null && b.note === '';
}

/** The booking at a glance, for the face of its sub-block: its tag, then the party and the reference. */
export function BookingFace({ booking: b }: { booking: Booking }) {
  const label = bookingLabel(b);
  return (
    <>
      {label ? (
        <span className="tag" data-kind={label.kind === 'outline' ? undefined : label.kind}>
          {label.text}
          {label.kind === 'solid' && <Check aria-hidden strokeWidth={3} />}
        </span>
      ) : (
        <span className="sb-sm">No booking needed</span>
      )}
      {(b.party !== null || b.ref !== '') && (
        <span className="sb-sm sb-wide flex flex-wrap items-center">
          {b.party !== null && <span>{b.party === 1 ? '1 person' : `${b.party} people`}</span>}
          {b.party !== null && b.ref !== '' && <Vr />}
          {b.ref !== '' && <span className="font-mono [overflow-wrap:anywhere]">{b.ref}</span>}
        </span>
      )}
    </>
  );
}

/** The cost in large type, for the face of its sub-block. Nothing when there is none. */
export function CostFace({ cost }: { cost: Money | null }) {
  if (!cost) return null;
  return (
    <>
      <span className="sb-big">{formatMoney(cost.amount, cost.currency)}</span>
      {cost.perPerson && <span className="sb-sm">&nbsp;each</span>}
    </>
  );
}

type BookingRowsProps = { state: TripState; booking: Booking; edits: BookingEdits; uid: string; last?: boolean };

/**
 * Booking status, its deadline or opening, reference, party and note. `last` drops the rule under
 * the last row. On a trip that may only be looked at, the same as text.
 */
export function BookingRows(props: BookingRowsProps) {
  return useCanEdit() ? <BookingFields {...props} /> : <BookingRead state={props.state} booking={props.booking} />;
}

function BookingRead({ state, booking: b }: { state: TripState; booking: Booking }) {
  const clock = useUi((s) => s.clock);
  const zone = localZone();
  const dated = (b.status === 'needed' || b.status === 'opens') && b.dueAt ? b.dueAt : null;
  const yours = dated ? instantIn(dated, zone, clock) : null;
  const trip = dated && zone !== state.trip.tz ? instantIn(dated, state.trip.tz, clock) : null;
  const due = b.status === 'needed' ? 'Book by' : 'Opens';
  return (
    <ReadRows
      rows={[
        ['Status', BOOKING_STATUS.find((s) => s.value === b.status)?.label ?? ''],
        [trip ? `${due} (your time)` : due, yours?.text],
        [`In trip time (${trip?.zone ?? ''})`, trip?.text],
        ['Reference', b.ref && <span className="font-mono">{b.ref}</span>],
        ['Party size', b.party !== null && (b.party === 1 ? '1 person' : `${b.party} people`)],
        ['Note', b.note],
      ]}
    />
  );
}

function BookingFields({ state, booking: b, edits, uid, last = false }: BookingRowsProps) {
  const clock = useUi((s) => s.clock);
  // Reference, party and note mean nothing without a booking, unless they already hold something.
  const details = b.status !== 'none' || b.ref !== '' || b.party !== null || b.note !== '';
  const party = useDraft(b.party !== null ? String(b.party) : '', (text) => {
    const r = readParty(text);
    if (!r.ok) return PARTY_ERROR;
    edits.booking({ party: r.value });
    return null;
  });
  const id = (s: string) => `${uid}-${s}`;

  const dated = b.status === 'needed' || b.status === 'opens';

  return (
    <>
      <Row label="Status" labelFor={id('status')} last={last && !details && !dated}>
        <Select id={id('status')} value={b.status} onChange={(e) => edits.booking({ status: e.target.value as BookingStatus })}>
          {BOOKING_STATUS.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </Select>
      </Row>
      {b.status === 'needed' && <DueRows key="needed" booking={b} edits={edits} label="Book by" endOfDay tripTz={state.trip.tz} clock={clock} id={id('due')} last={last && !details} />}
      {b.status === 'opens' && <DueRows key="opens" booking={b} edits={edits} label="Opens" tripTz={state.trip.tz} clock={clock} id={id('due')} last={last && !details} />}
      {details && (
        <>
          <Row label="Reference" labelFor={id('ref')} grow>
            <Field
              id={id('ref')}
              className="w-full text-left font-mono"
              autoComplete="off"
              spellCheck={false}
              value={b.ref}
              onChange={(e) => edits.booking({ ref: e.target.value }, 'ref')}
            />
          </Row>
          <Row label="Party size" labelFor={id('party')}>
            <DraftInput id={id('party')} draft={party} errorId={id('party-err')} inputMode="numeric" className="w-16" />
            <span className="text-text-2">people</span>
          </Row>
          <FieldError id={id('party-err')} error={party.error} />
          <Row label="Note" labelFor={id('note')} grow last={last}>
            <Field
              id={id('note')}
              className="w-full text-left"
              autoComplete="off"
              value={b.note}
              onChange={(e) => edits.booking({ note: e.target.value }, 'note')}
            />
          </Row>
        </>
      )}
    </>
  );
}

/**
 * When to book by, or when booking opens: a date and a time typed in the reader's own zone and
 * stored as an instant, with the same instant in the trip's zone underneath when they differ.
 * A date alone takes the end of the day for a deadline and the start of it for an opening.
 */
function DueRows({
  booking,
  edits,
  label,
  endOfDay = false,
  tripTz,
  clock,
  id,
  last = false,
}: {
  booking: Booking;
  edits: BookingEdits;
  label: string;
  endOfDay?: boolean;
  tripTz: string;
  clock: Clock;
  id: string;
  last?: boolean;
}) {
  const zone = localZone();
  const at = dueParts(booking.dueAt, zone);
  const fallback: Minutes = endOfDay ? 23 * 60 + 59 : 0;
  // A date being typed: the browser reports '' until it is whole.
  const [dateDraft, setDateDraft] = useState<string | null>(null);
  const time = useDraft(at ? formatTime(at.minutes, clock) : '', (text) => {
    const r = readClockTime(text);
    if (!r.ok) return TIME_ERROR;
    if (at) edits.booking({ dueAt: dueIso(at.date, r.value ?? fallback, zone) });
    return null;
  });
  const trip = booking.dueAt && zone !== tripTz ? instantIn(booking.dueAt, tripTz, clock) : null;

  return (
    <>
      <Row label={`${label} (your time)`} labelFor={`${id}-date`} wrap last={last && !trip}>
        <Field
          id={`${id}-date`}
          type="date"
          className="text-left"
          value={dateDraft ?? at?.date ?? ''}
          onChange={(e) => {
            const v = e.target.value;
            if (isDateStr(v)) {
              setDateDraft(null);
              edits.booking({ dueAt: dueIso(v, at?.minutes ?? fallback, zone) });
            } else setDateDraft(v);
          }}
          onBlur={(e) => {
            // Emptied on purpose clears it; half typed puts the stored date back.
            if (dateDraft === '' && !e.currentTarget.validity.badInput) edits.booking({ dueAt: null });
            setDateDraft(null);
          }}
        />
        <DraftInput
          aria-label={`${label}, time (your time)`}
          display
          draft={time}
          errorId={`${id}-err`}
          disabled={!at}
          className={clock === '12' ? 'w-[92px]' : 'w-[72px]'}
        />
      </Row>
      <FieldError id={`${id}-err`} error={time.error} />
      {trip && (
        <Row label={`In trip time (${trip.zone})`} last={last}>
          {trip.text}
        </Row>
      )}
    </>
  );
}

type CostRowsProps = { cost: Money | null; edits: BookingEdits; tripCurrency: string; id: string; split?: boolean };

/**
 * Amount, currency and "per person". Clearing the amount removes the cost. `split` gives the
 * amount a row of its own and "per person" the next, for a place where cost stands alone. On a
 * trip that may only be looked at, the same as text.
 */
export function CostRows(props: CostRowsProps) {
  if (useCanEdit()) return <CostFields {...props} />;
  const { cost } = props;
  return (
    <ReadRows
      rows={[
        ['Amount', cost && <span className="type-code">{formatMoney(cost.amount, cost.currency)}</span>],
        ['For', cost && (cost.perPerson ? 'Each person' : 'All together')],
      ]}
    />
  );
}

function CostFields({ cost, edits, tripCurrency, id, split = false }: CostRowsProps) {
  // Choices made before there is an amount, used once one is typed.
  const [currency, setCurrency] = useState(tripCurrency);
  const [perPerson, setPerPerson] = useState(false);
  const cur = cost?.currency ?? currency;
  const each = cost?.perPerson ?? perPerson;
  const amount = useDraft(cost ? formatAmount(cost.amount) : '', (text) => {
    const r = readAmount(text);
    if (!r.ok) return AMOUNT_ERROR;
    edits.cost(r.value === null ? null : { amount: r.value, currency: cur, perPerson: each });
    return null;
  });

  const perPersonBox = (
    <Checkbox
      label={split ? 'Each person' : 'Per person'}
      checked={each}
      onChange={(e) => (cost ? edits.cost({ ...cost, perPerson: e.target.checked }) : setPerPerson(e.target.checked))}
    />
  );

  return (
    <>
      <Row label={split ? 'Amount' : 'Cost'} labelFor={id} wrap last={!split}>
        <DraftInput id={id} display draft={amount} errorId={`${id}-err`} inputMode="decimal" className="w-[88px]" />
        <Select
          aria-label="Currency"
          value={cur}
          onChange={(e) => (cost ? edits.cost({ ...cost, currency: e.target.value }) : setCurrency(e.target.value))}
        >
          {currencyChoices(tripCurrency, cost?.currency).map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </Select>
        {!split && perPersonBox}
      </Row>
      <FieldError id={`${id}-err`} error={amount.error} />
      {split && (
        <Row label="For" last>
          {perPersonBox}
        </Row>
      )}
    </>
  );
}
