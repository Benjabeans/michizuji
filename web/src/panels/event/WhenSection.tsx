import { datesInRange, dayOverflow, formatDuration, formatTime, isBackup, localZone, partOf } from '@shared';
import type { Clock, TripEvent, TripState } from '@shared';
import { moveToDay, patchEvent, setFlexible, setWhen } from '../../store/actions.ts';
import { useCanEdit } from '../../store/live.ts';
import { useUi } from '../../store/ui.ts';
import { aboutLength, longDay } from '../../plan/format.ts';
import { Checkbox, Chip, Select } from '../../ui/index.ts';
import { DraftInput, FieldError, Hint, ReadRows, Row } from './bits.tsx';
import { readDuration, readEnd, readerTimes, readStart } from './parse.ts';
import { Vr } from './SubBlock.tsx';
import { useDraft } from './useDraft.ts';

const START_ERROR = 'Type a time such as "17", "5pm" or "17:00-19:30".';
const END_ERROR = 'Type one time, such as "19:30" or "7pm".';
const LENGTH_ERROR = 'Type a length such as "45 min", "1 h 30" or "1:30".';

/** When, at a glance: the time (or the part of the day) in large type, how long, and the day. */
export function WhenFace({ state, ev, clock }: { state: TripState; ev: TripEvent; clock: Clock }) {
  const day = longDay(isBackup(state, ev) ? state.events[ev.backupOf!]!.date : ev.date);
  if (ev.start !== null) {
    const over = ev.end !== null ? dayOverflow(ev.end) : 0;
    return (
      <>
        {ev.flexible && <span className="sb-sm">around&nbsp;</span>}
        <span className="sb-big">{formatTime(ev.start, clock)}</span>
        {ev.end !== null && (
          <>
            <span className="sb-sm">
              &nbsp;to {formatTime(ev.end, clock)}
              {over > 0 && <sup className="cal-plus">+{over}</sup>}
            </span>
            <Vr />
            <span>{formatDuration(ev.end - ev.start)}</span>
          </>
        )}
        {ev.end === null && ev.estMin !== null && (
          <>
            <Vr />
            <span>{aboutLength(ev.estMin)}</span>
          </>
        )}
        <Vr />
        <span className="sb-sm">{day}</span>
      </>
    );
  }
  return (
    <>
      <span className="sb-big">{partOf(state, ev)?.name ?? 'Any time'}</span>
      {ev.estMin !== null && (
        <>
          <Vr />
          <span>{aboutLength(ev.estMin)}</span>
        </>
      )}
      <Vr />
      <span className="sb-sm">{day}</span>
    </>
  );
}

type WhenProps = { state: TripState; ev: TripEvent; uid: string };

/**
 * The day, then the time: type one, or press a part of the day for no set time. With no time
 * there is how long it takes; with one, the same moment where the reader is. On a trip that may
 * only be looked at, the same as text.
 */
export function WhenFields(props: WhenProps) {
  return useCanEdit() ? <WhenEdit {...props} /> : <WhenRead {...props} />;
}

function WhenRead({ state, ev }: WhenProps) {
  const clock = useUi((s) => s.clock);
  const { trip } = state;
  const main = isBackup(state, ev) ? state.events[ev.backupOf!]! : ev;
  const span = ev.start !== null && ev.end !== null ? ev.end - ev.start : null;
  const over = ev.end !== null ? dayOverflow(ev.end) : 0;
  const readerTz = localZone();
  const reader = ev.start !== null && readerTz !== trip.tz ? readerTimes(ev, trip.tz, readerTz, clock) : null;
  const part = partOf(state, ev)?.name;
  const time =
    ev.start !== null ? (
      <>
        {ev.flexible ? 'Around ' : ''}
        {formatTime(ev.start, clock)}
        {ev.end !== null && ` to ${formatTime(ev.end, clock)}${over === 1 ? ' the next day' : over > 1 ? `, ${over} days later` : ''}`}
        {span !== null && <span className="type-code ml-2 text-text-2">{formatDuration(span)}</span>}
      </>
    ) : part ? (
      `${part}, no set time`
    ) : (
      'Any time'
    );
  return (
    <>
      <ReadRows
        rows={[
          ['Day', longDay(main.date)],
          ['Time', time],
          ['Takes about', span === null && ev.estMin !== null && formatDuration(ev.estMin)],
          [`In your time (${reader?.zone ?? ''})`, reader?.text],
        ]}
      />
      {ev.start !== null && ev.flexible && <Hint>The time is a guide, not an appointment.</Hint>}
    </>
  );
}

function WhenEdit({ state, ev, uid }: WhenProps) {
  const clock = useUi((s) => s.clock);
  const { trip } = state;
  const parts = trip.usesParts ? trip.parts : [];
  const fixed = ev.start !== null;
  const partId = fixed ? undefined : (partOf(state, ev)?.id ?? null);

  const start = useDraft(ev.start !== null ? formatTime(ev.start, clock) : '', (text) => {
    const r = readStart(text, ev);
    if (!r.ok) return START_ERROR;
    if (r.value === null) {
      // Cleared: back under the part its time was in.
      if (ev.start !== null) {
        const under = partOf(state, ev)?.id;
        setWhen(ev.id, under ? { kind: 'part', partId: under } : { kind: 'open' });
      }
      return null;
    }
    setWhen(ev.id, { kind: 'fixed', ...r.value });
    return null;
  });

  const end = useDraft(ev.end !== null ? formatTime(ev.end, clock) : '', (text) => {
    if (ev.start === null) return null;
    const r = readEnd(text, ev.start);
    if (!r.ok) return END_ERROR;
    setWhen(ev.id, { kind: 'fixed', start: ev.start, end: r.value });
    return null;
  });

  const length = useDraft(ev.estMin !== null ? formatDuration(ev.estMin) : '', (text) => {
    const r = readDuration(text);
    if (!r.ok) return LENGTH_ERROR;
    patchEvent(ev.id, { estMin: r.value });
    return null;
  });

  const id = (s: string) => `${uid}-${s}`;
  const timeWidth = clock === '12' ? 'w-[96px]' : 'w-[76px]';
  const readerTz = localZone();
  const reader = fixed && readerTz !== trip.tz ? readerTimes(ev, trip.tz, readerTz, clock) : null;
  const span = ev.start !== null && ev.end !== null ? ev.end - ev.start : null;
  const daysOn = ev.end !== null ? dayOverflow(ev.end) : 0;

  return (
    <>
      <DayRow state={state} ev={ev} id={id('day')} />

      <Row label="Time" wrap>
        <DraftInput aria-label="Start" id={id('start')} display draft={start} errorId={id('start-err')} hintId={id('hint')} className={timeWidth} />
        <span className="text-text-2" aria-hidden>
          to
        </span>
        <span className="relative inline-flex">
          <DraftInput
            aria-label={daysOn === 1 ? 'End, the next day' : daysOn > 1 ? `End, ${daysOn} days later` : 'End'}
            display
            draft={end}
            errorId={id('end-err')}
            hintId={id('hint')}
            disabled={ev.start === null}
            className={`${timeWidth} ${daysOn > 0 ? 'pr-5' : ''}`}
          />
          {daysOn > 0 && (
            <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-full text-[10px] leading-none font-semibold" aria-hidden>
              +{daysOn}
            </span>
          )}
        </span>
        {span !== null && <span className="type-code text-text-2">{formatDuration(span)}</span>}
      </Row>
      <FieldError id={id('start-err')} error={start.error} />
      <FieldError id={id('end-err')} error={end.error} />

      {fixed && (
        <div className="rule-dash pb-1.5">
          <Checkbox label="Flexible" checked={ev.flexible === true} onChange={(e) => setFlexible(ev.id, e.target.checked)} aria-describedby={id('flex')} />
          <p id={id('flex')} className="-mt-1 pl-6 text-[11.5px] leading-[1.35] text-text-2">
            {ev.flexible
              ? 'The time is a guide. The event can be put anywhere in the list, and lets the time go where it no longer fits.'
              : 'The time is fixed. The event stays in the order of the clock.'}
          </p>
        </div>
      )}

      <div className={`py-2 ${span === null || reader ? 'rule-dash' : ''}`}>
        <p id={id('or')} className="mb-1.5 text-text-2">
          {fixed ? 'Or no set time, some time in the' : parts.length > 0 ? 'No set time, some time in the' : 'No set time'}
        </p>
        <div className="sb-keys" role="group" aria-labelledby={id('or')}>
          {parts.map((p) => (
            <Chip key={p.id} on={partId === p.id} onClick={() => setWhen(ev.id, { kind: 'part', partId: p.id })}>
              <span className="truncate">{p.name}</span>
            </Chip>
          ))}
          <Chip on={partId === null} onClick={() => setWhen(ev.id, { kind: 'open' })}>
            <span className="truncate">Any time</span>
          </Chip>
        </div>
      </div>

      {span === null && (
        <>
          <Row label="Takes about" labelFor={id('length')} last={!reader}>
            <DraftInput id={id('length')} display draft={length} errorId={id('length-err')} className="w-[92px]" />
          </Row>
          <FieldError id={id('length-err')} error={length.error} />
        </>
      )}

      {reader && (
        <Row label={`In your time (${reader.zone})`} last>
          {reader.text}
        </Row>
      )}

      <Hint id={id('hint')}>Type any time: "17", "5pm", "17:00-19:30".</Hint>
    </>
  );
}

/** The day: a choice of the trip's days, or for a backup its main event's day. */
function DayRow({ state, ev, id }: { state: TripState; ev: TripEvent; id: string }) {
  if (isBackup(state, ev)) {
    const main = state.events[ev.backupOf!]!;
    return (
      <Row label="Day">
        <span className="flex flex-col items-end">
          <span>{longDay(main.date)}</span>
          <span className="text-[11.5px] leading-[1.35] text-text-2">A backup stays on its event's day.</span>
        </span>
      </Row>
    );
  }
  const dates = datesInRange(state.trip.startDate, state.trip.endDate);
  if (!dates.includes(ev.date)) dates.push(ev.date);
  dates.sort();
  return (
    <Row label="Day" labelFor={id}>
      <Select id={id} value={ev.date} onChange={(e) => moveToDay(ev.id, e.target.value)}>
        {dates.map((d) => (
          <option key={d} value={d}>
            {longDay(d)}
          </option>
        ))}
      </Select>
    </Row>
  );
}
