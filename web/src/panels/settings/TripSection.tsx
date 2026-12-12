import { useId, useMemo } from 'react';
import { daysBetween, isDateStr, zoneAbbrev } from '@shared';
import type { DateStr, TripState } from '@shared';
import { AttrRow, Field, SectionHeading, Select, TextButton } from '../../ui/index.ts';
import { currencyChoices } from './currency.ts';
import { outsideDates, plural } from './derive.ts';
import { BoundText, Line, useDraft, useRequired } from './fields.tsx';
import { canonicalZone, zoneMatches, type Read } from './parse.ts';
import { patchTrip } from '../../store/actions.ts';
import { useCanChangeTrip, useCanEdit } from '../../store/live.ts';
import { longDay } from '../../plan/format.ts';

const MAX_DAYS = 366;

function allZones(): string[] {
  try {
    return Intl.supportedValuesOf('timeZone');
  } catch {
    return [];
  }
}

/**
 * Name, dates, time zone and currency. On a shared trip only its owner changes the first three,
 * and only those who can change the plan the currency; the rest read them.
 */
export function TripSection({ state }: { state: TripState }) {
  const canChange = useCanChangeTrip();
  const canEdit = useCanEdit();
  const { trip } = state;
  const nameId = useId();
  const startId = useId();
  const endId = useId();
  const tzId = useId();
  const curId = useId();
  const name = useRequired();
  const zones = useMemo(allZones, []);

  const readDate = (other: DateStr, side: 'start' | 'end') => (text: string): Read<DateStr> => {
    if (!isDateStr(text)) return { ok: false, error: 'Pick a date, or type it as month, day and year.' };
    const [a, b] = side === 'start' ? [text, other] : [other, text];
    if (b < a) return { ok: false, error: 'The last day can’t be before the first day.' };
    if (daysBetween(a, b) + 1 > MAX_DAYS) return { ok: false, error: `A trip can be up to ${MAX_DAYS} days long.` };
    return { ok: true, value: text };
  };
  const start = useDraft({ shown: trip.startDate, read: readDate(trip.endDate, 'start'), commit: (startDate) => patchTrip({ startDate }) });
  const end = useDraft({ shown: trip.endDate, read: readDate(trip.startDate, 'end'), commit: (endDate) => patchTrip({ endDate }) });

  const tz = useDraft<string>({
    shown: trip.tz,
    read: (text) => {
      const zone = canonicalZone(text);
      return zone ? { ok: true, value: zone } : { ok: false, error: 'Use a zone name such as Asia/Tokyo or America/Los_Angeles.' };
    },
    commit: (zone) => patchTrip({ tz: zone }),
  });
  const suggestions = tz.error ? zoneMatches(tz.draft ?? '', zones) : [];

  // Counted against the dates being typed when they read, so the warning comes before the change.
  const s = start.draft && isDateStr(start.draft) ? start.draft : trip.startDate;
  const e = end.draft && isDateStr(end.draft) ? end.draft : trip.endDate;
  const outside = s <= e ? outsideDates(state, s, e) : { events: 0, stays: 0 };
  const outsideText = [outside.events ? plural(outside.events, 'event') : '', outside.stays ? plural(outside.stays, 'stay') : '']
    .filter(Boolean)
    .join(' and ');

  const currency = currencyChoices(trip.currency).find((c) => c.code === trip.currency);
  return (
    <>
      <SectionHeading>Trip</SectionHeading>
      {canChange ? (
        <>
          <AttrRow label="Name" labelFor={nameId}>
            <BoundText id={nameId} value={trip.name} onValue={(v) => patchTrip({ name: v }, 'name')} {...name.bind} className="w-56" />
          </AttrRow>
          {name.blank && (
            <Line tone="error" id={name.errorId}>
              The trip needs a name.
            </Line>
          )}
          <AttrRow label="First day" labelFor={startId}>
            <Field id={startId} type="date" {...start.input} className="w-40" />
          </AttrRow>
          {start.error && (
            <Line tone="error" id={start.errorId}>
              {start.error}
            </Line>
          )}
          <AttrRow label="Last day" labelFor={endId}>
            <Field id={endId} type="date" min={trip.startDate} {...end.input} className="w-40" />
          </AttrRow>
          {end.error && (
            <Line tone="error" id={end.errorId}>
              {end.error}
            </Line>
          )}
          {outsideText && (
            <Line tone="warn">
              {outsideText} {outside.events + outside.stays === 1 ? 'falls' : 'fall'} outside these dates. They are kept, and show again when the
              dates cover them.
            </Line>
          )}
          <AttrRow label="Time zone" labelFor={tzId}>
            <span className="text-text-2" aria-hidden>
              {zoneAbbrev(Date.now(), trip.tz)}
            </span>
            <Field id={tzId} {...tz.input} autoComplete="off" spellCheck={false} className="w-48" />
          </AttrRow>
          {tz.error && (
            <Line tone="error" id={tz.errorId}>
              {tz.error}
            </Line>
          )}
          {suggestions.length > 0 && (
            <p className="mb-1 flex flex-wrap items-center gap-x-3 text-[11.5px] text-text-2">
              Did you mean
              {suggestions.map((z) => (
                <TextButton key={z} className="text-[12px] text-ink" onMouseDown={(ev) => ev.preventDefault()} onClick={() => tz.choose(z)}>
                  {z}
                </TextButton>
              ))}
            </p>
          )}
          {tz.draft !== null && !tz.error && <Line>Times already on the plan stay as written.</Line>}
        </>
      ) : (
        <>
          <AttrRow label="Name">
            <span className="[overflow-wrap:anywhere]">{trip.name}</span>
          </AttrRow>
          <AttrRow label="First day">{longDay(trip.startDate)}</AttrRow>
          <AttrRow label="Last day">{longDay(trip.endDate)}</AttrRow>
          <AttrRow label="Time zone">
            <span className="text-text-2">{zoneAbbrev(Date.now(), trip.tz)}</span>
            {trip.tz}
          </AttrRow>
        </>
      )}
      <AttrRow label="Currency" labelFor={canEdit ? curId : undefined} last>
        {canEdit ? (
          <Select id={curId} value={trip.currency} onChange={(ev) => patchTrip({ currency: ev.target.value })}>
            {currencyChoices(trip.currency).map((c) => (
              <option key={c.code} value={c.code}>
                <span className="font-semibold">{c.code}</span>
                {c.name && <span className="ml-2 text-text-2">{c.name}</span>}
              </option>
            ))}
          </Select>
        ) : (
          <span>
            <span className="font-semibold">{trip.currency}</span>
            {currency?.name && <span className="ml-2 text-text-2">{currency.name}</span>}
          </span>
        )}
      </AttrRow>
      {canEdit && <Line>New costs start in this currency.</Line>}
      {canEdit && !canChange && <Line>Only the trip's owner can change its name, dates and time zone.</Line>}
    </>
  );
}
