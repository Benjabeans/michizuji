import { memo, useId } from 'react';
import type { KeyboardEvent } from 'react';
import { Check, GripVertical } from 'lucide-react';
import { UNTITLED, dayOverflow, endOf, faceFrom, formatDuration, formatKm, formatTime, lengthOf } from '@shared';
import type { Category, Clock, DayRow, DaySection, Place } from '@shared';
import { XGlyph } from '../ui/index.ts';
import { deleteEvent, moveEvent, nudgeTime, setTimes } from '../store/actions.ts';
import { useCanEdit } from '../store/live.ts';
import { useUi } from '../store/ui.ts';
import { dragStart } from './drag.ts';
import { aboutLength, bookingLabel, costText } from './format.ts';
import { EVENT_OPEN, MAX_END, SNAP_MIN, dragEdge } from './timeline.ts';
import type { Fit } from './timeline.ts';

type EventRowData = Extract<DayRow, { kind: 'event' }>;

/** Longer events stand taller, gently: 44px up to three quarters of an hour, about 200px for a full day out. */
export function heightFor(minutes: number | null): number | undefined {
  if (minutes === null || minutes <= 45) return undefined;
  return Math.round(Math.min(200, 44 + (minutes - 45) * 0.35));
}

/** A distance worth mentioning: far enough that it isn't a short walk. */
const FAR_KM = 1.5;
/** How far the keyboard can take the foot of a block: the whole day, and on past midnight as far as the grid ever goes. */
const KEY_RANGE = { from: 0, to: MAX_END, px: 1 };

/**
 * One block in a day. Its title is its place, else the person's words, else its category;
 * what is left of those goes on the line under the title, before how long it takes and what
 * it costs (see face.ts in shared). A block with no category is grey where the colour would be.
 */
function EventRowInner({
  row,
  category,
  place,
  mainName,
  selected,
  clock,
  section,
  index,
  fit,
  loose,
  openEnd,
}: {
  row: EventRowData;
  category: Category | undefined;
  place: Place | undefined;
  /** On a backup: what the event it would replace is called. */
  mainName: string | null;
  selected: boolean;
  clock: Clock;
  /** Where the row sits, for moving it with the keyboard. */
  section: DaySection;
  index: number;
  /**
   * On the timeline: the block fills the box it is given, and shows as much as fits in it.
   * Left out in the list, where a block is as tall as its words (and a little taller for a
   * long event).
   */
  fit?: Fit;
  /** On the timeline's grid with no clock time: it sits in order under its part of the day. */
  loose?: boolean;
  /** On the timeline with a start and no known end. */
  openEnd?: boolean;
}) {
  const ev = row.event;
  // On a shared trip that may only be looked at, a block opens and nothing more: no drag, no keys that change it.
  const canEdit = useCanEdit();
  const backup = row.main !== null;
  const length = lengthOf(ev);
  const booking = bookingLabel(ev.booking);
  const face = faceFrom(ev, place ?? null, category ?? null);
  const title = face.title || UNTITLED;

  const facts: string[] = [];
  if (ev.start !== null && ev.end !== null) facts.push(formatDuration(ev.end - ev.start));
  else if (ev.estMin !== null) facts.push(aboutLength(ev.estMin));
  if (ev.cost) facts.push(costText(ev.cost));
  if (row.kmFromPrev !== null && row.kmFromPrev >= FAR_KM) facts.push(`${formatKm(row.kmFromPrev)} from the last stop`);
  if (row.clash) facts.push('Overlaps another event');
  // Said once, quietly, where the place would be.
  if (face.by === 'none') facts.push('nothing set yet');
  else if (face.by !== 'place') facts.push('no place yet');
  const note = ev.notes.split('\n')[0]?.trim() ?? '';

  const open = () => {
    const ui = useUi.getState();
    ui.setDay(ev.date);
    ui.openPanel({ kind: 'event', id: ev.id });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      deleteEvent(ev.id);
      return;
    }
    if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    // On the timeline, with Shift, it is the foot that moves: the block gets shorter or longer by a step.
    if (fit && e.shiftKey) {
      if (ev.start === null && !loose) return;
      e.preventDefault();
      const by = e.key === 'ArrowUp' ? -SNAP_MIN : SNAP_MIN;
      const from = ev.start ?? 0;
      const length = ev.start !== null ? (endOf(ev) ?? ev.start + EVENT_OPEN) - ev.start : (ev.estMin ?? 0);
      const times = dragEdge(ev, 'end', from + length + by, KEY_RANGE, from);
      if (times) setTimes(ev.id, times);
      return;
    }
    // On the timeline a block with a time moves along the clock, a step at a time.
    if (fit && ev.start !== null) {
      e.preventDefault();
      nudgeTime(ev.id, e.key === 'ArrowUp' ? -SNAP_MIN : SNAP_MIN);
      return;
    }
    if (backup) return;
    e.preventDefault();
    const partId = section.part?.id ?? null;
    // `index` counts the other entries, so "one down" is the slot after the next neighbour.
    const to = e.key === 'ArrowUp' ? index - 1 : index + 1;
    if (to < 0 || to > section.entries.length - 1) return;
    moveEvent(ev.id, { date: ev.date, partId, index: to });
  };

  // The name says what and when; the rest of the line under the title is the description.
  const uid = useId();
  const offMap = !backup && row.stop === null && face.by === 'place';
  const described = [...facts.map((_, i) => `${uid}-f${i}`), ...(offMap ? [`${uid}-n`] : [])].join(' ');

  const label = [
    title,
    face.categoryUnder?.name ?? '',
    face.wordsUnder,
    backup ? `backup for ${mainName ?? UNTITLED}` : '',
    ev.start !== null ? `${ev.flexible ? 'around' : 'at'} ${formatTime(ev.start, clock)}` : '',
    row.stop !== null ? `stop ${row.stop}` : '',
    booking?.text ?? '',
    row.clash ? 'overlaps another event' : '',
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <button
      type="button"
      className="cal-block"
      data-color={category?.paint}
      data-plain={category ? undefined : face.by === 'none' ? 'blank' : 'none'}
      data-selected={selected || undefined}
      data-status={backup ? 'backup' : undefined}
      data-event-id={ev.id}
      data-fit={fit}
      data-loose={loose || undefined}
      data-open-end={openEnd || undefined}
      data-flexible={ev.flexible || undefined}
      data-drags={canEdit || undefined}
      aria-pressed={selected}
      aria-label={label}
      aria-describedby={described || undefined}
      style={fit ? undefined : { minHeight: heightFor(backup ? null : length) }}
      onClick={open}
      onKeyDown={canEdit ? onKeyDown : undefined}
      onPointerDown={canEdit ? (e) => dragStart(e, { kind: 'event', id: ev.id }) : undefined}
    >
      <span className={backup ? 'cal-time cal-or' : 'cal-time'}>
        {backup && ev.start === null ? (
          'or'
        ) : ev.start !== null ? (
          <>
            {backup && <small>or</small>}
            {formatTime(ev.start, clock)}
            {ev.end !== null && (
              <small>
                {formatTime(ev.end, clock)}
                {dayOverflow(ev.end) > 0 && <sup>+{dayOverflow(ev.end)}</sup>}
              </small>
            )}
          </>
        ) : null}
      </span>
      <span className="cal-body">
        <span className="cal-title">
          {row.clash && <XGlyph className="cal-alert" />}
          {title}
          {face.local && (
            <>
              {' '}
              <span className="cal-local" lang="ja">
                {face.local}
              </span>
            </>
          )}
        </span>
        {(face.categoryUnder || face.wordsUnder || facts.length > 0) && (
          <span className="cal-sub">
            <span>
              {face.categoryUnder && (
                <span className="cal-cat">
                  <i data-color={face.categoryUnder.paint} aria-hidden />
                  <span>{face.categoryUnder.name}</span>
                </span>
              )}
              {face.wordsUnder && <span className="cal-words">{face.wordsUnder}</span>}
              {facts.map((f, i) => (
                <span key={f} id={`${uid}-f${i}`} className="cal-fact">
                  {f}
                </span>
              ))}
            </span>
          </span>
        )}
        {note && <span className="cal-meta line-clamp-1">{note}</span>}
        {booking && (
          <span className="tag" data-kind={booking.kind === 'outline' ? undefined : booking.kind}>
            {booking.text}
            {booking.kind === 'solid' && <Check aria-hidden strokeWidth={3} />}
          </span>
        )}
      </span>
      {row.stop !== null ? (
        <span className="cal-num">{row.stop}</span>
      ) : (
        // Where the stop number would be: an empty box for a block that is not on the map.
        !backup && (
          <>
            <span className="cal-num" data-none title="Not on the map" aria-hidden />
            {offMap && (
              <span id={`${uid}-n`} className="sr-only">
                not on the map
              </span>
            )}
          </>
        )
      )}
      {canEdit && (
        <span className="cal-grip" data-drag-handle aria-hidden>
          <GripVertical />
        </span>
      )}
      <span className="cal-brk" aria-hidden />
    </button>
  );
}

export const EventRow = memo(EventRowInner);
